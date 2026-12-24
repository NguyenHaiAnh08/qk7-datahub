"""Coordinate extraction and indexing / Điều phối trích trang và lập chỉ mục."""

import json
import os
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager, ExitStack

from model_services.llama_embedding import embed, embedding_model, embedding_revision

from ingestion_services.ingestion_control import ReadingPaused
from .assembly_window import pending_pages
from .index import checkpoint, publish
from .ingestion_state import bind_run
from .incremental_vectors import encode_missing, matching_vectors, prepare_revision
from .section_path import annotate
from .sentence_chunker import page_paragraphs, assembled_pages, chunk_paragraphs, validate_coverage
from ingestion_services.flow_metrics import stage, progress, position
from .quality_gate import NeedsReview, pending_count

from .document_io import IMAGE_EXTENSIONS, open_document


def normalize(regions, heading, replacements, *, paragraphs=None, target_chars=1200):
    """Build sentences with source coverage / Tạo câu có đầy đủ tham chiếu nguồn."""
    # Arbitrary dictionary replacement is unsafe in a source-grounded index. The V5 dictionary is used only for review suggestions, never as a rewrite rule. / Từ điển V5 chỉ tạo gợi ý rà soát, không thay chữ tùy ý trong chỉ mục gắn nguồn.

    paragraphs = page_paragraphs(regions) if paragraphs is None else paragraphs
    chunks, heading = chunk_paragraphs(paragraphs, heading, target_chars=target_chars)
    validate_coverage(paragraphs, chunks)
    return chunks, heading


class Embedder:
    """Reuse the encoder with bounded batches / Dùng lại encoder, giới hạn từng lô."""

    def __init__(self, model, config):
        """Load local weights only / Chỉ nạp trọng số cục bộ."""
        self.compact_context = False
        self.batch = config["embedding_batch"]
        self.cache_scope=""
        self.path = model
        self.revision = embedding_revision(config)
        self.microbatch = max(1,min(self.batch,int(config.get("embedding_microbatch",8))))
        self.gguf_model = embedding_model(config)
        # A GGUF encoder runs on llama-server and receives text in batches. / Encoder GGUF chạy trên llama-server, nhận văn bản theo từng lô.
        if self.gguf_model:
            return

        from model_services.model_client import available
        from model_services.model_loaders import encoder

        if not model.is_dir():
            raise FileNotFoundError(model)
        self.device = config["embedding_device"]
        if not available():
            # Standalone CLI uses the same budget / CLI độc lập dùng cùng ngân sách.
            from runtime_support.threads import configure
            configure(config)
        self.model = None if available() else encoder(model, self.device)

    def fingerprint(self):
        """Fingerprint the embedding backend / Định danh trọng số, tokenizer và dạng vector."""
        from model_services.model_client import call
        from storage.vector_store import checkpoint_fingerprint, embedding_fingerprint

        try:
            if self.gguf_model:
                from model_services.llama_embedding import identity as gguf_identity
                identity = gguf_identity(self.path.parent, self.gguf_model)
            else:
                identity = (call("embedding_identity", [], timeout=35) if self.model is None
                            else checkpoint_fingerprint(self.path))
            return embedding_fingerprint(self.revision, identity)
        except (OSError, RuntimeError, ValueError):
            pass
        return None

    def encode(self, chunks):
        """Normalize vectors for cosine search / Chuẩn hóa L2 để tìm kiếm cosine."""
        import numpy as np

        if not chunks:
            return []
        # The second chunk field is normalized embedding input. / Trường thứ hai của mỗi đoạn là văn bản chuẩn hóa dùng để mã hóa.
        texts = [item[1] for item in chunks]
        if self.compact_context:
            from .passage_context import dense_text
            texts = [dense_text(text) for text in texts]
        vectors = []
        for start in range(0,len(texts),self.microbatch):
            group = texts[start:start+self.microbatch]
            with position(batch=start//self.microbatch+1, batches=(len(texts)+self.microbatch-1)//self.microbatch):
                with stage('Embedding microbatch'):
                    if self.gguf_model:
                        output = embed(self.path.parent, self.gguf_model, group)
                    elif self.model is None:
                        from model_services.model_client import call
                        output = call("embedding", group, self.batch, self.device, scope=self.cache_scope)
                    else:
                        from model_services.model_loaders import validate_embedding_texts
                        validate_embedding_texts(self.model, group)
                        output = self.model.encode(group, batch_size=self.batch,
                            normalize_embeddings=True, show_progress_bar=False)
                vectors.extend(output)
                progress('embedding_batch',len(vectors),len(texts),unit='chunk')
        # Use little-endian float32 before serializing vectors. / Thống nhất dạng float32 little-endian trước khi ghi vector thành byte.
        array = np.asarray(vectors, dtype="<f4")
        if array.ndim != 2 or array.shape[0] != len(texts) or not np.isfinite(array).all():
            raise ValueError("Embedding sai kích thước hoặc chứa giá trị không hữu hạn")
        # Normalize every backend consistently; reject invalid zero vectors. / Chuẩn hóa nhất quán mọi backend, từ chối vector có chuẩn bằng 0 hoặc không hợp lệ.
        norms = np.linalg.norm(array, axis=1, keepdims=True)
        if not np.isfinite(norms).all() or (norms <= 1e-12).any():
            raise ValueError('INVALID_EMBEDDING_NORM')
        return np.asarray(array / norms, dtype='<f4')


from .ingestion_locks import worker_lock


def batches(pages, max_pages, max_bytes):
    """Bound pages and bytes per batch / Giới hạn trang và byte trước khi embedding."""
    batch = []
    used = 0
    for entry in pages:
        # Yield the current batch before another page exceeds either limit. / Trả lô hiện tại trước khi thêm trang có thể vượt một trong hai giới hạn.
        if batch and (len(batch) >= max_pages or used + entry[3] > max_bytes):
            yield batch
            batch, used = [], 0
        batch.append(entry)
        used += entry[3]
    if batch:
        yield batch


def run_version(db, root, version, config, vision, embedder):
    """Resume verified pages in order / Tiếp tục xử lý trang đã xác minh theo thứ tự."""
    from runtime_support.resource_locks import gpu_slot, embedding_slot
    from language_core.review_pipeline import LanguageReview, dictionary_snapshot
    from .language_approval import apply_language_approvals

    identifier=version['id']
    meta=json.loads(version['metadata'])
    if meta['embedding'] != embedding_revision(config):
        raise ValueError('EMBEDDING_REVISION_MISMATCH')
    dictionary=dictionary_snapshot(config.get('language_review',{}).get('dictionary_path'))
    if isinstance(embedder,Embedder):
        from .source_fusion import stable_id
        from .ingestion_state import PIPELINE_REVISION
        embedder.cache_scope=stable_id(sorted(json.loads(version['acl'])),PIPELINE_REVISION,embedding_revision(config))
    bind_run(db,version,config,dictionary)
    folder=root/'versions'/str(identifier)
    folder.mkdir(parents=True,exist_ok=True)
    # Choices made while the previous run was busy are applied first. / Áp dụng trước các lựa chọn ghi nhận khi lượt trước đang chạy.
    from .review_queue import has_queued, take_queued
    take_queued(db,identifier,config)
    completed={r[0] for r in db.execute('SELECT page FROM pages WHERE version=?',(identifier,))}
    predecessor = None
    if isinstance(embedder, Embedder):
        from storage.vector_store import COMPACT_INPUT
        fingerprint = embedder.fingerprint()
        # Resume legacy runs with their original input format. / Tiếp tục phiên cũ theo định dạng ban đầu.
        prior = db.execute("SELECT fingerprint FROM embedding_runs WHERE version=?", (identifier,)).fetchone()
        embedder.compact_context = bool(fingerprint and embedder.gguf_model and
                                        (prior[0].startswith(COMPACT_INPUT) if prior else not completed))
        if embedder.compact_context:
            fingerprint = COMPACT_INPUT + fingerprint
        predecessor = prepare_revision(db, version, fingerprint, bool(completed))
    extracted={r[0] for r in db.execute('SELECT page FROM extraction_pages WHERE version=?',(identifier,))}
    if not completed <= extracted:
        raise ValueError('INCONSISTENT_CHECKPOINT')
    with db:
        if not db.execute("UPDATE versions SET status='RUNNING',error=NULL WHERE id=? AND status NOT IN ('PAUSED','DELETED','READY')",(identifier,)).rowcount:
            raise ReadingPaused()

    def check_pause():
        with closing(sqlite3.connect((root/'index.sqlite3').as_uri()+'?mode=ro',uri=True)) as control:
            status=control.execute('SELECT status FROM versions WHERE id=?',(identifier,)).fetchone()
        if not status or status[0] != 'RUNNING':
            raise ReadingPaused()

    # Only read the page count here. The producer owns a separate PDF and DB handle. / Ở đây chỉ đọc số trang; producer tự mở PDF và kết nối DB riêng.
    from .assembly_window import streaming_pages
    from contextvars import copy_context
    with open_document(version['original'],os.path.splitext(version['original'])[1]) as doc:
        total=doc.page_count
    progress('extraction',len(extracted),total,version=identifier,unit='page')
    progress('index',len(completed),total,version=identifier,unit='page')
    # A completed prefix can be reused after a pause; final publication still gates all pages. / Dùng lại phần đầu hoàn tất sau tạm dừng; công bố cuối vẫn kiểm mọi trang.
    strict = config.get('block_pending_review',True) and config.get('early_quality_gate',True)
    blocked = False
    quality_done = 0
    first_batch = True
    reviewer=LanguageReview(config,vision.models,dictionary)
    heading=''
    section_stack = []
    from .source_layout.document_identity import identify
    identity={}
    approvals=meta.get('language_approvals',[])
    seen_approvals=set()
    prepared=[]
    byte_count=0
    max_pages=max(1,int(config['prefetch_pages']))
    max_bytes=int(config['prefetch_bytes'])
    reviewed=0
    progress('review',0,total,version=identifier,unit='page')
    progress('embedding',len(completed),total,version=identifier,unit='page')

    @contextmanager
    def encoder_turn(finishing=False):
        # Measure admission separately from inference. / Đo thời gian chờ riêng với suy luận.
        with ExitStack() as locks:
            with stage('Embedding queue wait'):
                if config['embedding_device'] != 'cpu' and not embedding_model(config):
                    locks.enter_context(gpu_slot(root))
                if config.get('serial_embedding', True):
                    locks.enter_context(embedding_slot(root, finishing=finishing))
            yield

    def encode_turns(items, final=False):
        """Yield between bounded GGUF calls. / Nhường lượt sau mỗi lô GGUF giới hạn."""
        if not (isinstance(embedder, Embedder) and embedder.gguf_model and config.get('serial_embedding', True)):
            with encoder_turn():
                return embedder.encode(items)
        import numpy as np
        from .passage_context import dense_text
        # Estimate work only, never truncate input. / Chỉ ước lượng tải, không cắt văn bản.
        budget = max(128, int(config.get('embedding_token_budget', 4096)))
        groups = []
        group = []
        size = 0
        for item in items:
            text = dense_text(item[1]) if embedder.compact_context else item[1]
            cost = max(1, len(text.encode('utf8')) // 3)
            if group and (len(group) >= min(8, embedder.microbatch) or size + cost > budget):
                groups.append(group)
                group, size = [], 0
            group.append(item)
            size += cost
        if group:
            groups.append(group)
        vectors = []
        for index, group in enumerate(groups):
            check_pause()
            with encoder_turn(final and index == len(groups)-1):
                vectors.append(embedder.encode(group))
        return np.concatenate(vectors) if vectors else []

    def encode_batch(batch, chunks, reused):
        # Only this thread invokes the document encoder. DB work stays on the owner thread. / Chỉ luồng này gọi encoder tài liệu; thao tác DB ở luồng sở hữu.
        with position(version=identifier,page=batch[0][0],page_end=batch[-1][0],pages_total=total,base_pages=len(completed),batch_pages=len(batch)):
            return encode_missing(chunks, reused, encode_turns) if reused else encode_turns(chunks)

    def commit_batch(batch, future):
        vectors=future.result()
        cursor=0
        for page,regions,reviews,paragraphs,chunks in batch:
            with position(version=identifier,page=page,pages_total=total):
                check_pause()
                end=cursor+len(chunks)
                progress('embedding',len(completed)+1,total,unit='page')
                checkpoint(db,identifier,page,chunks,vectors[cursor:end],reviews,regions,paragraphs=paragraphs)
                cursor=end
                completed.add(page)
                progress('index',len(completed),total,unit='page')

    # One outstanding embedding batch bounds memory and overlaps V5/assembly with encoding. / Giữ tối đa một lô embedding đang chờ để giới hạn RAM và chạy chồng V5/ghép đoạn.
    pending_batch=None
    with streaming_pages(db,root,version,config,vision,folder,extracted,total,check_pause) as source, \
            ThreadPoolExecutor(max_workers=1,thread_name_prefix='rag-embedding') as pool:
        def submit_batch(batch):
            nonlocal pending_batch
            if not batch:
                return
            if pending_batch:
                commit_batch(*pending_batch)
            check_pause()
            chunks = [chunk for _, _, _, _, items in batch for chunk in items]
            reused = matching_vectors(db, predecessor, chunks)
            if isinstance(embedder, Embedder) and fingerprint and meta.get('corrections'):
                inputs = json.dumps([item[1] for item in chunks], ensure_ascii=False)
                reused.update(db.execute("""SELECT normalized,vec FROM resume_vectors
                    WHERE version=? AND fingerprint=? AND normalized IN (SELECT value FROM json_each(?))""",
                    (identifier, fingerprint, inputs)).fetchall())
            pending_batch=(batch,pool.submit(copy_context().run,encode_batch,batch,chunks,reused))

        for page,regions,reviews,paragraphs in assembled_pages(source,cross_page=config.get('cross_page',True)):
            with position(version=identifier,page=page,pages_total=total):
                check_pause()
                quality_done+=1
                page_pending=sum(r.get('status')=='PENDING' and r.get('blocking',True) for r in reviews)
                progress('quality',quality_done,total,unit='page')
                if strict and page_pending:
                    blocked=True
                    # Commit verified pages independently / Lưu trang đã xác minh riêng.
                    submit_batch(prepared)
                    prepared=[]; byte_count=0
                    continue
                apply_language_approvals(paragraphs,approvals,seen_approvals)
                if page==1:
                    identity=identify(paragraphs)
                    # A centered document title must not also open a section.
                    # Tên văn bản căn giữa không đồng thời mở một mục.
                    title_refs=identity.get('source_refs',{}).get('title')
                    if title_refs:
                        for p in paragraphs:
                            if p['source_refs']==title_refs:
                                p.update(kind='administrative_block',block_role='document_title',
                                         block_label='Tên tài liệu',heading=None)
                                break
                elif any(p.get('block_role') in ('signature_name','signed_at') for p in paragraphs):
                    signature_fields=identify(paragraphs)
                    for field in ('signer','signed_at'):
                        if field in signature_fields and field not in identity:
                            identity[field]=signature_fields[field]
                            identity.setdefault('source_refs',{})[field]=signature_fields['source_refs'][field]
                if identity.get('title'):
                    for p in paragraphs:
                        if not p.get('block_role'): p['document_title']=identity['title']
                annotate(paragraphs, section_stack)
                if page in completed:
                    heading=section_stack[-1][1] if section_stack else ''
                    reviewed+=1
                    progress('review',reviewed,total,unit='page')
                    continue
                with stage('Sentence assembly and review'):
                    reviewer.review(paragraphs)
                    chunks,heading=normalize(regions,heading,config.get('dictionary',{}),paragraphs=paragraphs,
                                             target_chars=config.get('sentence_target_chars',1200))
                reviewed+=1
                progress('review',reviewed,total,unit='page')
                size=len(json.dumps([regions,reviews,chunks],ensure_ascii=False).encode())
                if size>max_bytes:
                    raise ValueError('INDEX_PAGE_EXCEEDS_PREFETCH_BYTES')
                if prepared and (len(prepared)>=max_pages or byte_count+size>max_bytes):
                    submit_batch(prepared)
                    prepared=[]
                    byte_count=0
                prepared.append((page,regions,reviews,paragraphs,chunks))
                byte_count+=size
                # Submit a full batch immediately rather than after reviewing another page. / Gửi ngay khi lô đầy, không chờ rà thêm trang.
                if len(prepared)>=max_pages or (first_batch and config.get('stream_assembly',True) and not source.extraction_complete()):
                    submit_batch(prepared)
                    first_batch=False
                    prepared=[]
                    byte_count=0
        submit_batch(prepared)
        if pending_batch:
            commit_batch(*pending_batch)
    pending=pending_count(db,identifier)
    if strict and pending and has_queued(db,identifier):
        # Cards answered during this run: finish here with the loaded models instead of starting a second worker.
        # Thẻ được trả lời trong lượt này: làm nốt ngay với model đã nạp, không mở worker thứ hai.
        check_pause()
        take_queued(db,identifier,config,statuses=('RUNNING',))
        pending=pending_count(db,identifier)
        if not pending:
            version=db.execute('SELECT * FROM versions WHERE id=?',(identifier,)).fetchone()
            return run_version(db,root,version,config,vision,embedder)
    progress('quality',total,total,version=identifier,pending_reviews=pending,unit='page')
    if strict and pending:
        raise NeedsReview(pending)
    if seen_approvals!={a['issue_id'] for a in approvals}:
        raise ValueError('UNMATCHED_LANGUAGE_APPROVAL: re-review the changed source')
    check_pause()
    if isinstance(embedder,Embedder):
        # Passages span pages, so they are built once every page is indexed. / Passage vắt qua trang nên dựng khi mọi trang đã lập chỉ mục.
        from .passage_builder import store_passages
        def encode_passages(items):
            return encode_turns(items, final=True)
        store_passages(db, identifier, encode_passages)
    with position(version=identifier,pages_total=total):
        if not publish(db,version,folder,total,block_pending=config.get('block_pending_review',True),identity=identity):
            raise ReadingPaused()
        # Keep the new version in RAM for the first questions. / Giữ phiên bản mới trong RAM cho các câu hỏi đầu.
        from Luong2_Truy_Van.recent_documents import warm_later
        warm_later(identifier)
        progress('publication',1,1,unit='version')
