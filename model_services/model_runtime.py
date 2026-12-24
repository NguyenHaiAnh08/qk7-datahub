"""Share resident models across workers / Chia sẻ model thường dùng giữa các worker."""

import json
from multiprocessing.connection import Listener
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
from runtime_support.listener_accept import accepted_links


def start(config, root, library=None):
    """Start the authenticated local model service / Khởi động dịch vụ model cục bộ có xác thực."""
    from runtime_support.threads import configure
    from runtime_support.resources import ResourceSampler
    thread_policy=configure(config)
    sampler=ResourceSampler()
    key = secrets.token_bytes(32)
    listener = Listener(("127.0.0.1", 0), authkey=key)
    from model_services.llama_runtime import ResidentGenerator

    from model_services.llama_embedding import close_all, embedding_model, resident

    # One 4B server with two slots answers and verifies sources. / Một server 4B hai suất vừa trả lời vừa xác minh nguồn.
    generator = ResidentGenerator(root)
    # Experimental RAM cache for query vectors and rerank scores, at most 500 MB. / Cache RAM thử nghiệm cho vector câu hỏi và điểm xếp hạng, tối đa 500 MB.
    from runtime_support.ram_cache import ByteLRU, cached_scores, cached_vectors, key as cache_key
    retrieval_cache = ByteLRU(int(config.get("retrieval_cache_mb", 500)) * 1024 * 1024)
    # Just-ingested documents share the same 500 MB budget. / Tài liệu vừa nạp dùng chung ngân sách 500 MB.
    from Luong2_Truy_Van.recent_documents import RecentDocuments
    documents = RecentDocuments(Path(library), retrieval_cache) if library is not None else None

    def close_generator():
        """Stop all llama-servers on exit. / Dừng mọi llama-server khi thoát."""
        generator.close()
        close_all(root)
        with locks["vl"]:
            vl_worker.close()

    listener.close_generator = close_generator
    os.environ.update(RAG_MODEL_PORT=str(listener.address[1]), RAG_MODEL_KEY=key.hex())
    paths = {"embedding": root / config["embedding"], "rank": root / "bge-reranker-v2-m3",
             "protonx": root / config.get("protonx_model", "protonx-tc-v1.4")}
    locks = {name: Lock() for name in (*paths, "layout", "vl", "oxr")}
    from Luong1_Nap_Tai_Lieu.vision import Vision

    vision = Vision(config, root, shared=False)
    from ingestion_services.embedding_scheduler import EmbeddingScheduler
    from model_services.model_circuit_breaker import CircuitBreaker
    from storage.vector_store import PersistentVectors,checkpoint_fingerprint
    from model_services.vl_worker import VLWorker
    vl_worker = VLWorker(config, root)
    heavy=Lock()
    # Reserve CPU capacity across model roles / Chia ngân sách CPU giữa các vai trò model.
    cpu_slots=BoundedSemaphore(thread_policy["cpu_model_slots"])
    persistent=None
    identity=(str(paths['embedding'].resolve()),config.get('embedding_revision',''),'l2-float32-v2')
    # Persistent vectors are sensitive; enable only on a protected offline data volume. / Vector lưu bền vững là dữ liệu nhạy cảm; chỉ bật trên ổ offline được bảo vệ.
    if config.get('persistent_embedding_cache',False) and library is not None and not embedding_model(config):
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
        for name in ("protonx","layout","vl","oxr"):
            if time.time()-last_used.get(name,0)<idle or not locks[name].acquire(blocking=False):
                continue
            try:
                if name=="protonx" and protonx.cache_info().currsize:
                    protonx.cache_clear(); freed.append(name)
                elif name=="layout" and vision.layout.__dict__.pop("converter",None) is not None:
                    freed.append(name)
                elif name=="vl" and vl_worker.close():
                    freed.append(name)
                elif name=="oxr" and local_model.cache_info().currsize:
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
            timing = {}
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
                    # Evict only when a server must (re)start and RAM is short; a running server needs nothing.
                    # Chỉ nhả khi phải khởi động server và thiếu RAM; server đang chạy thì không nhả gì.
                    if path and not generator.running(*values) and psutil.virtual_memory().available < ram_needed(path,values[2]):
                        release_ingestion()
                        # Free the document lane; the small query lane stays for the next question. / Nhả làn tài liệu; làn câu hỏi nhỏ được giữ cho câu sau.
                        close_all(root, ("document",))
                        retrieval_cache.clear()
                        # The reranker (~0.6 GB, 10 s to reload) goes only if still short. / Model xếp hạng (~0,6 GB, nạp lại 10 giây) chỉ nhả khi vẫn thiếu.
                        release_retrieval(keep_ranker=psutil.virtual_memory().available >= ram_needed(path,values[2]))
                    value = generator.endpoint(*values)
                    link.send_bytes(json.dumps({"value": value}).encode())
                    return
                if operation == "verifier_endpoint":
                    # Reuse the running answer model; start the 4B only when none runs. / Dùng lại model trả lời đang chạy; chỉ khởi động 4B khi chưa có.
                    value = generator.endpoint("current", 4096, str(values[0]))
                    link.send_bytes(json.dumps({"value": value}).encode())
                    return
                if operation in ("warm_document", "recent_rows"):
                    if documents is None:
                        raise ValueError("NO_LIBRARY")
                    if operation == "warm_document":
                        value = documents.warm(int(values[0]))
                    else:
                        kind, ids, versions = values
                        if kind not in ("chunks", "passages", "core") or len(ids) > 4096:
                            raise ValueError("INVALID_RECENT_REQUEST")
                        found = documents.lookup(kind, [int(i) for i in ids],
                                                 None if versions is None else [int(v) for v in versions])
                        value = [[key, row] for key, row in found.items()]
                    link.send_bytes(json.dumps({"value": value}).encode())
                    return
                if operation == "gguf_embedding":
                    lane = str(values[2]) if len(values) > 2 else "document"
                    texts = [str(text) for text in values[1]]
                    encoder = resident(root, lane)
                    # A repeated question reuses its vector. / Câu hỏi lặp lại dùng lại vector đã có.
                    value = (cached_vectors(retrieval_cache, str(values[0]), texts, lambda t: encoder.embed(str(values[0]), t))
                             if lane == "query" else encoder.embed(str(values[0]), texts))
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
                if operation == "rank" and values:
                    # All pairs scored before: answer without waiting for the reranker. / Mọi cặp đã có điểm: trả ngay, không chờ bộ xếp hạng.
                    known = [retrieval_cache.get(cache_key("rank", q, p)) for q, p in values]
                    if None not in known:
                        link.send_bytes(json.dumps({"value": known}).encode())
                        return
                circuit=circuits.get(operation)
                if circuit is not None:
                    circuit.enter();entered=True
                queued_at = time.monotonic()
                lock=locks[operation]
                if not lock.acquire(timeout=max(0,min(5 if operation=='rank' else 480,expires-time.time()))):
                    raise TimeoutError(f'{operation}: MODEL_BUSY')
                got_heavy=False
                got_cpu=False
                try:
                    got_cpu=cpu_slots.acquire(timeout=max(0,expires-time.time()))
                    if not got_cpu: raise TimeoutError('MODEL_CPU_BUSY')
                    if operation in ('layout','vl','oxr'):
                        got_heavy=heavy.acquire(timeout=max(0,expires-time.time()-1))
                        if not got_heavy: raise TimeoutError('MODEL_GPU_BUSY')
                    if expires<=time.time(): raise TimeoutError('MODEL_DEADLINE_EXPIRED')
                    inference_at = time.monotonic()
                    timing["wait_s"] = inference_at - queued_at
                    path = paths.get(operation)
                    if operation == "rank":
                        from torch.nn import Sigmoid

                        result = cached_scores(retrieval_cache, values,
                                               lambda pairs: ranker(path).predict(pairs, activation_fn=Sigmoid()).tolist())
                    elif operation == "protonx":
                        result = corrected(path, values)
                    else:
                        image = Path(values[0]).resolve()
                        if library is None or not image.is_relative_to(library.resolve()):
                            raise ValueError("Ảnh không thuộc kho tài liệu")
                        if operation == "oxr":
                            from Luong1_Nap_Tai_Lieu.special import local_read
                            result = local_read(operation, root, image)
                            if result:
                                model_health[operation] = (True, 'Đã xử lý ảnh bằng checkpoint cục bộ')
                        else:
                            result = vision.layout.read(image) if operation == "layout" else vl_worker.read(image, expires)
                finally:
                    if timing:
                        timing["inference_s"] = time.monotonic() - inference_at
                    if got_heavy: heavy.release()
                    if got_cpu: cpu_slots.release()
                    lock.release()
                last_used[operation]=time.time()
                if expires<=time.time(): raise TimeoutError('MODEL_DEADLINE_EXPIRED')
                if entered:circuit.success();entered=False
                link.send_bytes(json.dumps({"value": result, "model_timing":timing}).encode())
            except Exception as exc:
                if entered:
                    if any(code in str(exc) for code in ('MODEL_BUSY','MODEL_GPU_BUSY','MODEL_CPU_BUSY','MODEL_DEADLINE_EXPIRED')):circuit.abandon()
                    else:circuit.failure()
                if 'operation' in locals() and operation == 'oxr':
                    model_health[operation] = (False, str(exc).partition("\n")[0][:220])
                try:
                    response={"error":str(exc), "model_timing":timing}
                    if hasattr(exc,"broker_trace"):
                        response["broker"]=dict(exc.broker_trace,thread_policy=thread_policy)
                    link.send_bytes(json.dumps(response).encode())
                except OSError:
                    pass

    def serve():
        """Bound concurrent model requests / Giới hạn yêu cầu model chạy đồng thời."""
        for link in accepted_links(listener, "model-runtime"):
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
            if operation == "embedding" and embedding_model(config):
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
                        continue  # Lazy isolated VL. / VL tách riêng, chỉ nạp khi cần.
            except Exception as exc:
                print(f"Không nạp sẵn được {operation}: {exc}", flush=True)

    Thread(target=serve,daemon=True).start()
    Thread(target=reap,daemon=True).start()
    listener.release_ingestion=release_ingestion
    if os.getenv("RAG_PREWARM") == "1":
        Thread(target=warm,daemon=True).start()
    return listener
