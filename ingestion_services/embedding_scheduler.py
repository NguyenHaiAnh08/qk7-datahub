"""Schedule shared embedding batches / Điều phối lô embedding dùng chung giữa tài liệu."""
from collections import OrderedDict,deque
from concurrent.futures import Future, TimeoutError
from dataclasses import dataclass, field
import hashlib
from itertools import count
from queue import PriorityQueue,Empty,Full
from threading import Thread
import time
from runtime_support.broker_trace import BrokerTrace, phase, admitted

@dataclass
class Request:
    values: list
    batch: int
    device: str
    expires: float
    future: Future
    scope: str = ""
    query: bool = False
    trace: BrokerTrace = field(default_factory=BrokerTrace)
    telemetry: bool = False

class VectorCache:
    """Cache vectors by model identity / Cache vector theo định danh model, không lưu chữ nguồn."""
    def __init__(self,capacity=2048):
        """Bound vector cache capacity / Giới hạn dung lượng cache vector trong RAM."""
        self.capacity=max(0,min(int(capacity),16384))
        self.entries=OrderedDict()
        self.bytes=0
        self.max_bytes=64*1024*1024

    def get(self,key):
        """Read and refresh cached vectors / Đọc vector và cập nhật vị trí cache."""
        value=self.entries.get(key)
        if value is not None:
            self.entries.move_to_end(key)
        return value

    def put(self,key,value):
        """Store vectors within capacity / Lưu vector trong giới hạn cache."""
        if not self.capacity:
            return
        # float32 byte payload keeps accounting meaningful. / Payload float32 giúp tính dung lượng cache chính xác.
        import numpy as np
        raw=np.asarray(value,dtype='<f4').tobytes()
        previous=self.entries.pop(key,None)
        if previous is not None: self.bytes-=len(previous)
        self.entries[key]=raw
        self.bytes+=len(raw)
        while len(self.entries)>self.capacity or self.bytes>self.max_bytes:
            _,old=self.entries.popitem(last=False)
            self.bytes-=len(old)

class EmbeddingScheduler:
    def __init__(self,model,validate,identity,*,capacity=2048,wait_ms=100,max_chunks=32,max_tokens=4096,persistent=None,gpu_lock=None,sampler=None,cpu_lock=None):
        """Configure the shared embedding queue / Thiết lập hàng đợi, lô và hạn xử lý embedding."""
        self.model=model
        self.validate=validate
        self.identity=str(identity)
        self.cache=VectorCache(capacity)
        self.wait=max(0,min(float(wait_ms),250))/1000
        self.limit=max(1,min(int(max_chunks),64))
        self.max_tokens=max(128,int(max_tokens))
        self.persistent=persistent
        self.gpu_lock=gpu_lock
        self.cpu_lock=cpu_lock
        self.sampler=sampler
        self.queue=PriorityQueue(maxsize=32)
        self.sequence=count()
        self.thread=Thread(target=self._loop,daemon=True,name='rag-embedding-broker')
        self.thread.start()

    def submit(self,values,batch,device,expires,scope="",*,query=False,telemetry=False):
        """Prioritize queries and deadlines / Ưu tiên truy vấn và giữ hạn xử lý từng yêu cầu."""
        if not isinstance(values,list) or not values or len(values)>256 or not all(isinstance(v,str) for v in values):
            raise ValueError('INVALID_EMBEDDING_REQUEST')
        if sum(map(len,values))>512*1024:
            raise ValueError('EMBEDDING_REQUEST_TOO_LARGE')
        future=Future()
        request=Request(values,max(1,min(int(batch),64)),device,float(expires),future,str(scope),query)
        request.trace=BrokerTrace(query)
        request.telemetry=telemetry
        try:
            try:
                self.queue.put((not query,next(self.sequence),request),timeout=max(0,min(2,expires-time.time())))
            except Full as exc:
                raise TimeoutError('EMBEDDING_QUEUE_FULL') from exc
            return future.result(timeout=max(0,expires-time.time()))
        except Exception as exc:
            future.cancel()
            # Keep failed requests observable / Giữ số đo cho yêu cầu thất bại.
            if telemetry:
                exc.broker_trace=request.trace.finish(self.sampler)
                exc.broker_trace["incomplete"]=not future.done()
            raise

    def _loop(self):
        """Group compatible embedding requests / Gom các yêu cầu embedding tương thích."""
        deferred=deque()
        while True:
            if deferred:
                # A new query may pass requests deferred while forming an ingestion batch. / Truy vấn mới có thể vượt yêu cầu đang hoãn khi gom lô nạp.
                try:
                    waiting = self.queue.get_nowait()[2]
                except Empty:
                    waiting = None
                if waiting and waiting.query:
                    first = waiting
                else:
                    first = deferred.popleft()
                    if waiting:
                        deferred.append(waiting)
            else:
                first = self.queue.get()[2]
            group=[first]
            selected_at, selected_clock = time.time(), time.perf_counter()
            size=len(first.values)
            deadline=time.monotonic()+self.wait
            while not first.query and size<self.limit and time.monotonic()<deadline and not deferred:
                try:
                    other=self.queue.get(timeout=max(0,deadline-time.monotonic()))[2]
                except Empty:
                    break
                if other.query:
                    deferred.extend(group)
                    first=other
                    group=[first]
                    break
                if other.device!=first.device or size+len(other.values)>self.limit:
                    deferred.append(other)
                    break
                group.append(other)
                size+=len(other.values)
            live=[]
            for req in group:
                if req.future.cancelled(): continue
                if time.time()>=req.expires:
                    if req.future.set_running_or_notify_cancel(): req.future.set_exception(TimeoutError('EMBEDDING_DEADLINE'))
                elif req.future.set_running_or_notify_cancel():
                    live.append(req)
            if live:
                # Queue includes admission and preceding work / Hàng chờ gồm tiếp nhận và lô trước.
                for req in live:
                    req.trace.add("queue_wait", req.trace.created,
                                  max(0, selected_clock-req.trace.queued))
                    group_start=max(selected_at,req.trace.created)
                    req.trace.add("coalesce", group_start, max(0,time.time()-group_start))
                self._execute(live)

    def _execute(self,requests):
        """Reuse cached vectors and encode misses / Dùng vector có sẵn, mã hóa phần còn thiếu."""
        import numpy as np
        try:
            gpu_gate=self.gpu_lock if requests[0].device!="cpu" else None
            with admitted(requests,self.cpu_lock,gpu_gate):
                with phase(requests, "model_load"):
                    model=self.model(requests[0].device)
            # Keep model residency visible in broker diagnostics / Ghi rõ model thường trú trong chẩn đoán broker.
            parameters=list(model.parameters()) if callable(getattr(model,'parameters',None)) else []
            descriptor=dict(dtype=str(parameters[0].dtype) if parameters else None,
                            device=str(getattr(model,'device',requests[0].device)),
                            parameter_mib=sum(p.numel()*p.element_size() for p in parameters)/1048576 if parameters else None,
                            max_seq_length=getattr(model,'max_seq_length',None))
            for req in requests:req.trace.model=descriptor
        except Exception as exc:
            for req in requests: req.future.set_exception(exc)
            return
        good=[]
        for req in requests:
            try:
                with phase([req], "validate"):
                    self.validate(model,req.values)
                if time.time()>=req.expires: raise TimeoutError('EMBEDDING_DEADLINE')
                good.append(req)
            except Exception as exc:
                req.future.set_exception(exc)
        if not good: return
        def key(req,text):
            """Scope vectors to permissions and encoder / Gắn vector với quyền đọc và encoder."""
            return hashlib.sha256((self.identity+'\0'+req.device+'\0'+req.scope+'\0'+text).encode()).digest()
        result={};missing={};persist=[]
        try:
            for req in good:
                cache_at, cache_clock = time.time(), time.perf_counter()
                for text in req.values:
                    k=key(req,text)
                    if k in result or k in missing: continue
                    cached=self.cache.get(k)
                    if cached is None and self.persistent is not None and req.scope:
                        cached=self.persistent.get(k)
                    if cached is not None:
                        vector=np.frombuffer(cached,dtype='<f4') if len(cached)%4==0 else np.array([])
                        expected=getattr(model,'get_sentence_embedding_dimension',lambda:None)()
                        if vector.size and (expected is None or len(vector)==expected) and np.isfinite(vector).all() and abs(float(np.linalg.norm(vector))-1)<.001:
                            result[k]=vector.tolist();self.cache.put(k,vector);req.trace.cache_hits+=1;continue
                    missing[k]=(text,req.scope)
                    req.trace.misses+=1
                req.trace.add("cache_lookup",cache_at,time.perf_counter()-cache_clock)
            def complete():
                """Publish each ready request / Trả ngay từng yêu cầu đã đủ vector."""
                for req in good:
                    if req.future.done():
                        continue
                    if time.time()>=req.expires:
                        req.future.set_exception(TimeoutError('EMBEDDING_DEADLINE'))
                    elif all(key(req,text) in result for text in req.values):
                        with phase([req], "assemble_reply"):
                            value=[result[key(req,text)] for text in req.values]
                        if req.telemetry:
                            value=(value,req.trace.finish(self.sampler))
                        req.future.set_result(value)
            complete()
            # Use real tokenizer lengths and account for padding across the whole batch. / Dùng số token thật và tính phần đệm của cả lô.
            tokenizer=model.tokenizer
            with phase(good, "tokenize"):
                items=sorted([(k,text,scope,len(tokenizer.encode(text,add_special_tokens=True,truncation=False)))
                              for k,(text,scope) in missing.items()],key=lambda item:item[3])
            batch=min(req.batch for req in good)
            groups=[];group=[]
            for item in items:
                if group and (len(group)>=batch or item[3]*(len(group)+1)>self.max_tokens):
                    groups.append(group);group=[]
                group.append(item)
            if group:groups.append(group)
            for group in groups:
                if all(req.future.done() or time.time()>=req.expires for req in good):
                    complete()
                    break
                # Attribute inference only to its owners / Chỉ gán suy luận cho yêu cầu có đầu vào.
                keys={item[0] for item in group}
                owners=[req for req in good if any(key(req,text) in keys for text in req.values)]
                waiting=[req for req in good if req not in owners]
                # The inference thread retains gates until encode returns / Giữ quyền đến khi encode thực sự dừng.
                with admitted(good,self.cpu_lock,gpu_gate), phase(waiting, "service_wait"), phase(owners, "encode", batch_size=len(group), tokens=sum(i[3] for i in group),
                           padded_tokens=max(i[3] for i in group)*len(group)):
                    vectors=np.asarray(model.encode([text for _,text,_,_ in group],batch_size=len(group),
                        normalize_embeddings=True,show_progress_bar=False),dtype='<f4')
                with phase(good, "normalize"):
                    if vectors.ndim!=2 or len(vectors)!=len(group) or not np.isfinite(vectors).all():
                        raise ValueError('INVALID_EMBEDDING_OUTPUT')
                    norms=np.linalg.norm(vectors,axis=1,keepdims=True)
                    if (norms<=1e-12).any() or not np.isfinite(norms).all(): raise ValueError('INVALID_EMBEDDING_NORM')
                    for (k,_,scope,_),vector in zip(group,vectors/norms,strict=True):
                        self.cache.put(k,vector);result[k]=vector.tolist()
                        if scope:persist.append((k,vector.tobytes()))
                # Close cache writes before returning vectors / Đóng ghi cache trước khi trả vector.
                if self.persistent is not None:
                    with phase(good, "persist_cache"):
                        self.persistent.put_many(persist)
                    persist.clear()
                complete()
        except Exception as exc:
            for req in good:
                if not req.future.done(): req.future.set_exception(exc)
