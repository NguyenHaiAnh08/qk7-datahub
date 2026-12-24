"""Durable extraction checkpoints and revision-bound ingestion plans. / Checkpoint trích bền vững và kế hoạch nạp gắn với revision."""
import hashlib
import json

PIPELINE_REVISION='source-fusion-v5-cell-ownership:grammar-v5.2-rag:sentence-v10-field-evidence:passage-v4-balanced:image-layers-v2:scan-screen-v1:line-reread-v1'


def legacy_names(content):
    """Spell llama.cpp settings as their Ollama-era names, so runs started before the switch can resume.
    Viết lại cấu hình llama.cpp theo tên thời Ollama để tài liệu nạp dở trước khi chuyển vẫn chạy tiếp được."""
    if "gguf_embedding" in content:
        content["ollama_embedding"]=content.pop("gguf_embedding")
    review=content.get("language_review")
    if isinstance(review,dict):
        review=dict(review)
        for key in ("mode","spelling_model","missing_model"):
            if review.get(key)=="llm": review[key]="ollama"
        # "auto" runs the bundled qwen3.5:4b, the model these runs used. / "auto" chạy qwen3.5:4b đóng gói, đúng model các lượt cũ đã dùng.
        if review.get("grammar_model")=="auto": review["grammar_model"]="qwen3.5:4b"
        content["language_review"]=review
    return content


def signature(config, dictionary=((),())):
    """Bind content-affecting settings to a run; performance knobs may change. / Gắn cấu hình ảnh hưởng nội dung vào lượt chạy; cho phép đổi tham số hiệu năng."""
    excluded={'data','cpu_workers','prefetch_pages','prefetch_bytes','embedding_batch','ocr_page_workers','parallel_source_budget_mb','active_documents','embedding_microbatch','embedding_cache_entries','embedding_queue_wait_ms','embedding_queue_chunks','early_quality_gate','embedding_token_budget','persistent_embedding_cache','embedding_cache_mb','circuit_failure_threshold','circuit_cooldown_seconds','global_page_workers','stream_assembly','auto_source_review'}
    # Thread budgets do not change source content / Ngân sách luồng không đổi nội dung nguồn.
    excluded.add('model_cpu_threads')
    # Scheduling and device choice do not change source text. / Lập lịch và chọn thiết bị không đổi nội dung nguồn.
    excluded.update({'cpu_model_slots','serial_embedding','embedding_gpu','vl_timeout_seconds'})
    # The experimental LLM check applies from the next page on; no restart. / Kiểm tra LLM thử nghiệm áp dụng từ trang kế tiếp, không chạy lại.
    excluded.update({'llm_source_review','vote_source_review','defer_source_review','llm_question_intent'})
    content=legacy_names({k:v for k,v in config.items() if k not in excluded})
    if isinstance(content.get('dev_models'),dict):
        content['dev_models']={k:v for k,v in content['dev_models'].items() if k not in ('verify','intent')}
    # Explicit default affects canonical text / Mặc định ảnh hưởng nguyên văn.
    content["auto_source_review"] = config.get("auto_source_review", True)
    content["source_retry"] = config.get("source_retry", {})
    return hashlib.sha256(json.dumps([PIPELINE_REVISION,content,dictionary],ensure_ascii=False,
                                    sort_keys=True,default=str).encode()).hexdigest()


def initialize(db):
    """Extend the original SQLite schema without changing legacy chunk columns. / Mở rộng schema SQLite mà không đổi cột đoạn dữ liệu cũ."""
    db.executescript('''
    CREATE TABLE IF NOT EXISTS embedding_runs(version INTEGER PRIMARY KEY, fingerprint TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS resume_vectors(
        version INTEGER, fingerprint TEXT, normalized TEXT, vec BLOB NOT NULL,
        PRIMARY KEY(version, fingerprint, normalized));
    CREATE TRIGGER IF NOT EXISTS clear_resume_status AFTER UPDATE OF status ON versions
    WHEN NEW.status IN ('DELETED','READY') BEGIN DELETE FROM resume_vectors WHERE version=NEW.id; END;
    CREATE TRIGGER IF NOT EXISTS clear_resume_deleted AFTER DELETE ON versions
    BEGIN DELETE FROM resume_vectors WHERE version=OLD.id; END;
    CREATE TABLE IF NOT EXISTS review_choices(
        version INTEGER NOT NULL, page INTEGER NOT NULL, review_index INTEGER NOT NULL,
        signature TEXT NOT NULL, decision TEXT NOT NULL,
        PRIMARY KEY(version,page,review_index));
    CREATE TABLE IF NOT EXISTS ingestion_runs(
        version INTEGER PRIMARY KEY, signature TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS extraction_pages(
        version INTEGER NOT NULL, page INTEGER NOT NULL,
        regions TEXT NOT NULL, reviews TEXT NOT NULL,
        PRIMARY KEY(version,page));
    CREATE TABLE IF NOT EXISTS paragraph_records(
        version INTEGER NOT NULL, parent_id TEXT NOT NULL,
        page INTEGER NOT NULL, record TEXT NOT NULL,
        PRIMARY KEY(version,parent_id));
    CREATE TRIGGER IF NOT EXISTS cleanup_review_choices_deleted AFTER UPDATE OF status ON versions
    WHEN NEW.status='DELETED' BEGIN DELETE FROM review_choices WHERE version=NEW.id; END;
    CREATE TRIGGER IF NOT EXISTS cleanup_review_choices_removed AFTER DELETE ON versions
    BEGIN DELETE FROM review_choices WHERE version=OLD.id; END;
    CREATE INDEX IF NOT EXISTS sentence_parent ON chunks(version,json_extract(evidence,'$.parent_id'));
    CREATE UNIQUE INDEX IF NOT EXISTS sentence_unit ON chunks(version,json_extract(evidence,'$.unit_id'))
        WHERE json_extract(evidence,'$.unit_id') IS NOT NULL;
    CREATE TRIGGER IF NOT EXISTS cleanup_new_ingestion_deleted AFTER UPDATE OF status ON versions
    WHEN NEW.status='DELETED' BEGIN
        DELETE FROM review_choices WHERE version=NEW.id;
        DELETE FROM extraction_pages WHERE version=NEW.id;
        DELETE FROM ingestion_runs WHERE version=NEW.id;
        DELETE FROM paragraph_records WHERE version=NEW.id;
    END;
    CREATE TRIGGER IF NOT EXISTS cleanup_new_ingestion_removed AFTER DELETE ON versions BEGIN
        DELETE FROM review_choices WHERE version=OLD.id;
        DELETE FROM extraction_pages WHERE version=OLD.id;
        DELETE FROM ingestion_runs WHERE version=OLD.id;
        DELETE FROM paragraph_records WHERE version=OLD.id;
    END;
    CREATE TRIGGER IF NOT EXISTS cleanup_embedding_tombstone AFTER UPDATE OF status ON versions
    WHEN NEW.status='DELETED' BEGIN
        DELETE FROM embedding_runs WHERE version=NEW.id;
    END;
    CREATE TRIGGER IF NOT EXISTS cleanup_embedding_removed AFTER DELETE ON versions BEGIN
        DELETE FROM embedding_runs WHERE version=OLD.id;
    END;
    ''')


def bind_run(db, version, config, dictionary):
    """Reject old or mixed extraction/chunk revisions before creating new checkpoints. / Từ chối revision trích/đoạn cũ hoặc pha trộn trước khi tạo checkpoint mới."""
    meta=json.loads(version['metadata'])
    value=signature(config,dictionary)
    if meta.get('ingestion_revision')!=PIPELINE_REVISION:
        raise ValueError('INGESTION_REVISION_MISMATCH: create a new version with reindex')
    # Recognize only the transition from implicit retry settings to the shipped defaults.
    # Chỉ chuyển tiếp cấu hình trước khi bổ sung hai giá trị mặc định cho OCR.
    retry = config.get('source_retry', {})
    legacy = None
    if retry.get('dpi') == 300 and retry.get('max_pixels') == 12_000_000:
        old = {k:v for k,v in retry.items() if k not in ('dpi','max_pixels')}
        legacy = signature(dict(config, source_retry=old), dictionary)
    bound = meta.get('ingestion_signature', value)
    if bound != value and (not legacy or bound != legacy):
        raise ValueError('INGESTION_CONFIG_MISMATCH: reindex using the current configuration')
    with db:
        db.execute('BEGIN IMMEDIATE')
        state=db.execute('SELECT status FROM versions WHERE id=?',(version['id'],)).fetchone()
        if not state or state[0] in ('DELETED','READY'):
            raise ValueError('INGESTION_VERSION_NOT_WRITABLE')
        db.execute('INSERT OR IGNORE INTO ingestion_runs VALUES(?,?)',(version['id'],value))
        stored=db.execute('SELECT signature FROM ingestion_runs WHERE version=?',(version['id'],)).fetchone()[0]
        if stored != value and stored != legacy:
            raise ValueError('CHECKPOINT_CONFIG_MISMATCH: create a new version')
        if stored == legacy or bound == legacy:
            vid = version['id']
            # Never invalidate existing decisions. Refresh unreviewed extraction as a unit.
            # Giữ nguyên lựa chọn đã lưu. Trích lại toàn bộ nếu chưa có xác minh.
            reviewed = meta.get('corrections') or meta.get('language_approvals') or db.execute(
                'SELECT 1 FROM review_choices WHERE version=? LIMIT 1', (vid,)).fetchone()
            if not reviewed:
                db.execute('DELETE FROM search WHERE rowid IN (SELECT id FROM chunks WHERE version=?)', (vid,))
                for table in ('chunks','pages','page_reads','paragraph_records','extraction_pages'):
                    db.execute(f'DELETE FROM {table} WHERE version=?', (vid,))
            db.execute('UPDATE ingestion_runs SET signature=? WHERE version=?', (value,vid))
            if bound == legacy:
                db.execute("UPDATE versions SET metadata=json_set(metadata,'$.ingestion_signature',?) WHERE id=?", (value,vid))


def store_extraction(db,version,page,regions,reviews):
    """Persist phase A atomically; a crash cannot mark half a page complete. / Lưu pha A nguyên tử; sự cố không thể đánh dấu hoàn tất nửa trang."""
    with db:
        db.execute('BEGIN IMMEDIATE')
        state=db.execute('SELECT status FROM versions WHERE id=?',(version,)).fetchone()
        if not state or state[0]!='RUNNING':
            from ingestion_services.ingestion_control import ReadingPaused
            raise ReadingPaused()
        db.execute('INSERT INTO extraction_pages VALUES(?,?,?,?)',
                   (version,page,json.dumps(regions,ensure_ascii=False),json.dumps(reviews,ensure_ascii=False)))


def extracted_pages(db,version):
    """Read one page at a time, preserving physical page order. / Đọc từng trang theo đúng thứ tự vật lý."""
    page = 0
    while True:
        cursor = db.execute('SELECT page,regions,reviews FROM extraction_pages WHERE version=? AND page>? ORDER BY page LIMIT 1',(version,page))
        try:
            row = cursor.fetchone()
        finally:
            cursor.close()
        if row is None:
            return
        page, regions, reviews = row
        yield page,json.loads(regions),json.loads(reviews)


def reindex(db, version_id, config, dictionary):
    """Clone a source version; keep the current READY version untouched. / Sao chép phiên bản nguồn, giữ nguyên bản READY đang phục vụ."""
    from model_services.llama_embedding import embedding_revision
    with db:
        db.execute('BEGIN IMMEDIATE')
        row=db.execute("SELECT * FROM versions WHERE id=? AND status<>'DELETED'",(version_id,)).fetchone()
        if row is None or not row['original']:
            raise ValueError('SOURCE_VERSION_NOT_FOUND')
        from pathlib import Path
        source=Path(row['original'])
        with source.open('rb') as stream:
            if hashlib.file_digest(stream,'sha256').hexdigest()!=row['sha']:
                raise ValueError('SOURCE_SHA_MISMATCH')
        meta=json.loads(row['metadata'])
        meta.update(embedding=embedding_revision(config),ingestion_revision=PIPELINE_REVISION,
                    ingestion_signature=signature(config,dictionary),reindex_from=version_id)
        # Preserve prior human approvals; never silently discard confirmed source readings. / Giữ phê duyệt thủ công cũ, không âm thầm bỏ bản đọc đã xác nhận.
        metadata=json.dumps(meta,ensure_ascii=False,sort_keys=True)
        args=(row['doc'],row['sha'],row['acl'],metadata)
        db.execute('''INSERT OR IGNORE INTO versions(id,doc,sha,acl,metadata,original,name)
                       VALUES(1+max(COALESCE((SELECT max(id) FROM versions),0),
                       COALESCE((SELECT value FROM database_state WHERE key='retired_version'),0)),?,?,?,?,?,?)''',
                   (*args,row['original'],row['name']))
        return dict(db.execute('SELECT id,status FROM versions WHERE doc=? AND sha=? AND acl=? AND metadata=?',args).fetchone())
