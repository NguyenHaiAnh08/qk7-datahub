"""Share resident models across workers / Chia sẻ model thường dùng giữa các worker."""

import json
from multiprocessing.connection import Listener, AuthenticationError
import os
from pathlib import Path
import secrets
from threading import Lock, Thread, BoundedSemaphore
import time

import psutil

# Compatibility exports retain the shared caches and health dictionary. / Giữ export tương thích dùng cùng cache và bảng trạng thái model.
from model_services.model_client import available, call, model_health, OPTIONAL
from model_services.model_loaders import encoder, ranker, protonx, validate_embedding_texts
from language_core.spelling_worker import corrected


def start(config, root, library=None):
    """Start the authenticated local model service / Khởi động dịch vụ model cục bộ có xác thực."""
    from runtime_support.threads import configure
    from runtime_support.resources import ResourceSampler
    thread_policy=configure(config)
    sampler=ResourceSampler()
    key = secrets.token_bytes(32)
    listener = Listener(("127.0.0.1", 0), authkey=key)
    from model_services.llama_runtime import ResidentGenerator

    generator = ResidentGenerator(root)
    listener.close_generator = generator.close
    os.environ.update(RAG_MODEL_PORT=str(listener.address[1]), RAG_MODEL_KEY=key.hex())
    paths = {"embedding": root / config["embedding"], "rank": root / "bge-reranker-v2-m3",
             "protonx": root / config.get("protonx_model", "protonx-tc-v1.4")}
    locks = {name: Lock() for name in (*paths, "layout", "vl", "ovis", "oxr")}
    from Luong1_Nap_Tai_Lieu.vision import Vision

    vision = Vision(config, root, shared=False)
    from ingestion_services.embedding_scheduler import EmbeddingScheduler
    from model_services.model_circuit_breaker import CircuitBreaker
    from storage.vector_store import PersistentVectors,checkpoint_fingerprint
    heavy=Lock()
    # Reserve CPU capacity across model roles / Chia ngân sách CPU giữa các vai trò model.
    cpu_slots=BoundedSemaphore(thread_policy["cpu_model_slots"])
    persistent=None
    identity=(str(paths['embedding'].resolve()),config.get('embedding_revision',''),'l2-float32-v2')
    # Persistent vectors are sensitive; enable only on a protected offline data volume. / Vector lưu bền vững là dữ liệu nhạy cảm; chỉ bật trên ổ offline được bảo vệ.
    if config.get('persistent_embedding_cache',False) and library is not None and not config.get('ollama_embedding'):
        identity=(*identity,checkpoint_fingerprint(paths['embedding']))
        persistent=PersistentVectors(library/'embedding_cache.sqlite3',config.get('embedding_cache_mb',128))
    embedding_broker=EmbeddingScheduler(lambda device:encoder(paths['embedding'],device),validate_embedding_texts,
        identity,capacity=config.get('embedding_cache_entries',2048),
        wait_ms=config.get('embedding_queue_wait_ms',100),max_chunks=config.get('embedding_queue_chunks',32),
        max_tokens=config.get('embedding_token_budget',4096),persistent=persistent,gpu_lock=heavy,
        sampler=sampler,cpu_lock=cpu_slots)
    listener.resource_sampler=sampler
    listener.thread_policy=thread_policy
    admission=BoundedSemaphore(16)
    circuits={op:CircuitBreaker(config.get('circuit_failure_threshold',2),config.get('circuit_cooldown_seconds',60)) for op in OPTIONAL}

    last_used={}

    def release_ingestion(idle=0):
        """Drop Luồng 1 models that no request is using. / Nhả model Luồng 1 không có yêu cầu nào đang dùng."""
        import gc
        from Luong1_Nap_Tai_Lieu.special import local_model
        freed=[]
        for name in ("protonx","layout","vl","ovis","oxr"):
            if time.time()-last_used.get(name,0)<idle or not locks[name].acquire(blocking=False):
                continue
            try:
                if name=="protonx" and protonx.cache_info().currsize:
                    protonx.cache_clear(); freed.append(name)
                elif name=="layout" and vision.layout.__dict__.pop("converter",None) is not None:
                    freed.append(name)
                elif name=="vl" and any([vision.__dict__.pop(a,None) is not None for a in ("paddle_vl","paddle_vl_layout","ppocr")]):
                    freed.append(name)
                elif name in ("ovis","oxr") and local_model.cache_info().currsize:
                    local_model.cache_clear(); freed.append(name)
            finally:
                locks[name].release()
        if freed:
            print("Đã nhả model Luồng 1 không dùng:", ", ".join(freed), flush=True)
            gc.collect()
            try:
                import torch
                if torch.cuda.is_available(): torch.cuda.empty_cache()
            except ImportError:
                pass
        return freed

    def reap():
        """Free ingestion models after they sit idle. / Nhả model nạp tài liệu khi rảnh lâu."""
        idle=float(config.get("ingestion_model_idle_seconds",600))
        while idle>0:
            time.sleep(min(60,idle))
            release_ingestion(idle)

    def respond(link):
        """Dispatch authenticated inference / Điều phối yêu cầu suy luận đã xác thực."""
        with link:
            circuit=None; entered=False
            try:
                request=json.loads(link.recv_bytes(8*1024*1024))
                operation,values,batch,device=request[:4]
                expires=float(request[4]) if len(request)>=5 else time.time()+90
                scope=str(request[5]) if len(request)>=6 else ""
                if expires<=time.time(): raise TimeoutError('MODEL_DEADLINE_EXPIRED')
                if operation == "generator_endpoint":
                    from model_services.llama_runtime import model_path, ram_needed
                    from model_services.model_loaders import release_retrieval
                    path=model_path(root,values[0])
                    # Evict idle caches only under memory pressure / Nhả cache khi thiếu RAM.
                    if path and psutil.virtual_memory().available < ram_needed(path,values[2]):
                        release_ingestion()
                        release_retrieval()
                        # The query vector is already computed; the Ollama encoder reloads on the next batch. / Vector truy vấn đã tính xong; encoder Ollama tự nạp lại ở lô sau.
                        if config.get("ollama_embedding"):
                            from model_services.ollama_local import unload
                            unload(config["ollama_embedding"])
                    if path and values[2]!="cpu":
                        from model_services.ollama_local import release_vram
                        released=release_vram(path.stat().st_size//2**20+512)
                        if released: print("Đã nhả VRAM của Ollama cho model trả lời:", ", ".join(released), flush=True)
                    value = generator.endpoint(*values)
                    link.send_bytes(json.dumps({"value": value}).encode())
                    return
                if operation == "embedding_identity":
                    identity = checkpoint_fingerprint(paths["embedding"])
                    link.send_bytes(json.dumps({"value": identity}).encode())
                    return
                if operation in {"embedding", "embedding_query"}:
                    result, metrics=embedding_broker.submit(values,batch,device,expires,scope,
                        query=operation=="embedding_query",telemetry=True)
                    metrics["thread_policy"]=thread_policy
                    link.send_bytes(json.dumps({'value':result,'broker':metrics}).encode())
                    return
                if operation == "dense":
                    import numpy as np
                    from Luong2_Truy_Van.resident_indexes import search

                    versions, vector, limit, *graph = values
                    # Only the two known graph files may be opened. / Chỉ mở hai tệp đồ thị đã biết.
                    graph = graph[0] if graph else "vectors.faiss"
                    if (library is None or not all(type(vid) is int and vid > 0 for vid in versions)
                            or not 1 <= limit <= 128 or graph not in ("vectors.faiss", "passages.faiss")):
                        raise ValueError("INVALID_DENSE_REQUEST")
                    vector = np.asarray(vector, dtype="float32")
                    if vector.ndim != 2 or vector.shape[0] != 1 or not np.isfinite(vector).all():
                        raise ValueError("INVALID_DENSE_VECTOR")
                    result = search(library, versions, vector, limit, graph)
                    link.send_bytes(json.dumps({"value": result}).encode())
                    return
                circuit=circuits.get(operation)
                if circuit is not None:
                    circuit.enter();entered=True
                lock=locks[operation]
                if not lock.acquire(timeout=max(0,min(5 if operation in OPTIONAL or operation=='rank' else 480,expires-time.time()))):
                    raise TimeoutError(f'{operation}: MODEL_BUSY')
                got_heavy=False
                got_cpu=False
                try:
                    got_cpu=cpu_slots.acquire(timeout=max(0,expires-time.time()))
                    if not got_cpu: raise TimeoutError('MODEL_CPU_BUSY')
                    if operation in ('layout','vl','ovis','oxr'):
                        got_heavy=heavy.acquire(timeout=max(0,min(5,expires-time.time())))
                        if not got_heavy: raise TimeoutError('MODEL_GPU_BUSY')
                    if expires<=time.time(): raise TimeoutError('MODEL_DEADLINE_EXPIRED')
                    path = paths.get(operation)
                    if operation == "rank":
                        from torch.nn import Sigmoid

                        result = ranker(path).predict(values, activation_fn=Sigmoid()).tolist()
                    elif operation == "protonx":
                        result = corrected(path, values)
                    else:
                        image = Path(values[0]).resolve()
                        if library is None or not image.is_relative_to(library.resolve()):
                            raise ValueError("Ảnh không thuộc kho tài liệu")
                        if operation in {"ovis", "oxr"}:
                            from Luong1_Nap_Tai_Lieu.special import local_read
                            result = local_read(operation, root, image)
                            if result:
                                model_health[operation] = (True, 'Đã xử lý ảnh bằng checkpoint cục bộ')
                        else:
                            result = vision.layout.read(image) if operation == "layout" else vision.read_vl(image)
                finally:
                    if got_heavy: heavy.release()
                    if got_cpu: cpu_slots.release()
                    lock.release()
                last_used[operation]=time.time()
                if expires<=time.time(): raise TimeoutError('MODEL_DEADLINE_EXPIRED')
                if entered:circuit.success();entered=False
                link.send_bytes(json.dumps({"value": result}).encode())
            except Exception as exc:
                if entered:
                    if any(code in str(exc) for code in ('MODEL_BUSY','MODEL_GPU_BUSY','MODEL_CPU_BUSY','MODEL_DEADLINE_EXPIRED')):circuit.abandon()
                    else:circuit.failure()
                if 'operation' in locals() and operation in {'ovis', 'oxr'}:
                    model_health[operation] = (False, str(exc).partition("\n")[0][:220])
                try:
                    response={"error":str(exc)}
                    if hasattr(exc,"broker_trace"):
                        response["broker"]=dict(exc.broker_trace,thread_policy=thread_policy)
                    link.send_bytes(json.dumps(response).encode())
                except OSError:
                    pass

    def serve():
        """Bound concurrent model requests / Giới hạn yêu cầu model chạy đồng thời."""
        while True:
            try:
                link = listener.accept()
            except AuthenticationError:
                continue
            except OSError:
                return
            if not admission.acquire(blocking=False):
                with link:
                    try: link.send_bytes(json.dumps({'error':'MODEL_QUEUE_FULL'}).encode())
                    except OSError: pass
                continue
            def admitted(connection):
                """Release the completed request slot / Trả lượt xử lý sau khi hoàn tất."""
                try: respond(connection)
                finally: admission.release()
            Thread(target=admitted,args=(link,),daemon=True).start()

    def warm():
        """Preload when resources allow / Nạp sẵn model khi đủ tài nguyên."""
        operations = ("protonx","embedding","rank","layout")
        try:
            import torch

            torch.set_num_threads(thread_policy["intra_op"])
        except ImportError:
            return
        for operation in operations:
            if operation == "embedding" and config.get("ollama_embedding"):
                continue
            runners = config.get("runners", {})
            if operation in {"layout", "vl"} and (library is None or {"layout":"docling","vl":"paddle_vl"}[operation] in runners):
                continue
            reserve = 8 if operation in {"layout","vl"} else 4
            if operation != "protonx" and psutil.virtual_memory().available < reserve*1024**3:
                continue
            try:
                with locks[operation], cpu_slots:
                    if operation == "protonx":
                        protonx(paths[operation])
                    elif operation == "embedding":
                        encoder(paths[operation],config["embedding_device"])
                        if config["embedding_device"]!="cpu":
                            encoder(paths[operation],"cpu")
                    elif operation == "rank":
                        ranker(paths[operation])
                    elif operation == "layout":
                        from docling.datamodel.base_models import InputFormat
                        vision.layout.converter.initialize_pipeline(InputFormat.IMAGE)
                    else:
                        _ = vision.paddle_vl
            except Exception as exc:
                print(f"Không nạp sẵn được {operation}: {exc}", flush=True)

    Thread(target=serve,daemon=True).start()
    Thread(target=reap,daemon=True).start()
    listener.release_ingestion=release_ingestion
    if os.getenv("RAG_PREWARM") == "1":
        Thread(target=warm,daemon=True).start()
    return listener
