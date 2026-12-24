"""CLI for ingestion, queue processing and output checks. / Cung cấp lệnh nạp, xử lý hàng đợi và kiểm tra đầu ra của Luồng 1."""

import argparse
import json
import os
from contextlib import closing
from pathlib import Path

from model_services.llama_embedding import embedding_revision
from dev_mode.stage_models import load as load_model_config

from .index import connect, enqueue, search
from .pipeline import Embedder, ReadingPaused, run_version, worker_lock
from .ingestion_state import signature, reindex, PIPELINE_REVISION
from .ingestion_locks import version_lock
from .quality_gate import NeedsReview
from ingestion_services.flow_metrics import position, event
from language_core.review_pipeline import dictionary_snapshot

# Seconds a run waits for a review save on the same version; a real duplicate worker still fails after it.
# Số giây một lượt nạp chờ lần lưu xác minh cùng phiên bản; worker chạy trùng thật vẫn thất bại sau thời gian này.
REVIEW_LOCK_WAIT = 30


def main():
    """Dispatch CLI commands using a shared data format. / Điều phối các lệnh CLI trên cùng định dạng dữ liệu để dễ tích hợp."""
    parser = argparse.ArgumentParser(description=__doc__)
    # Prefer working-directory config.json unless --config is supplied. / Ưu tiên config.json ở thư mục làm việc khi người dùng chưa truyền --config.
    local_config = Path("config.json")
    parser.add_argument("--config", type=Path, default=(
        local_config if local_config.is_file() else Path(__file__).with_name("config.json")
    ))
    commands = parser.add_subparsers(dest="command", required=True)
    add = commands.add_parser("add")
    add.add_argument("source", type=Path)
    add.add_argument("--doc", required=True, help="Khóa ổn định của tài liệu qua các bản")
    # Each repeated --acl grants another reader group. / Mỗi lần lặp --acl thêm một nhóm có quyền đọc phiên bản này.
    add.add_argument("--acl", action="append", required=True)
    add.add_argument("--number")
    add.add_argument("--date")
    add.add_argument("--registry", type=Path, help="Reviewed document metadata (local JSON file)")
    run = commands.add_parser("run")
    run.add_argument("--version", type=int)
    commands.add_parser("status")
    rebuild = commands.add_parser("reindex")
    rebuild.add_argument("version", type=int)
    # Re-chunk from stored page reads (no OCR); all stale active versions when no ID. / Chia đoạn lại từ bản đọc đã lưu (không OCR); mọi bản cũ khi không nêu ID.
    rechunk_cmd = commands.add_parser("rechunk")
    rechunk_cmd.add_argument("version", type=int, nargs="?")
    linguistic = commands.add_parser("language-issues")
    linguistic.add_argument("version", type=int)
    approve_l=commands.add_parser("approve-language")
    approve_l.add_argument("version",type=int)
    approve_l.add_argument("issue_id")
    approve_l.add_argument("--confirm-source",action="store_true")
    review = commands.add_parser("reviews")
    review.add_argument("version", type=int)
    approve = commands.add_parser("approve")
    # Three numbers select version, one-based page and zero-based review region. / Ba số xác định phiên bản, số trang (từ 1) và vị trí vùng chờ duyệt (từ 0).
    for field in ("version","page","index"):
        approve.add_argument(field,type=int)
    approve.add_argument("text")
    table_approval=commands.add_parser('approve-table')
    image_approval=commands.add_parser('approve-image')
    for cmd in (table_approval,image_approval):
        for field in ('version','page','index'): cmd.add_argument(field,type=int)
        cmd.add_argument('--confirm-source',action='store_true',required=True)
    table_approval.add_argument('cells',type=Path)
    find = commands.add_parser("search")
    find.add_argument("query")
    find.add_argument("--principal", action="append", required=True)
    args = parser.parse_args()

    # Set environment variables before model libraries import configuration. / Các thư viện model đọc cấu hình khi import, nên đặt biến môi trường trước.
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1",
                      PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK="True", FLAGS_use_mkldnn="0")
    path = args.config.resolve()
    config = load_model_config(path)
    tesseract = Path(config["tesseract"])
    # Resolve simple commands through PATH and relative paths from the config file. / Tên lệnh đơn được tìm qua PATH. Đường dẫn có thư mục được tính từ tệp cấu hình.
    if tesseract.parent != Path(".") or config["tesseract"].startswith(("./", ".\\")):
        config["tesseract"] = str((path.parent / tesseract).resolve())
    # A relative V5 dictionary path is relative to the ingestion configuration. / Đường dẫn từ điển V5 tương đối được tính từ cấu hình nạp.
    options = dict(config.get('language_review',{}))
    if options.get('dictionary_path'):
        options['dictionary_path'] = str((path.parent / options['dictionary_path']).resolve())
    config['language_review'] = options
    os.environ["RAG_V5_REQUEST_TIMEOUT"] = str(options.get("request_timeout",90))
    os.environ["RAG_OPTIONAL_MODEL_TIMEOUT"] = str(config.get("optional_model_timeout",45))
    root = (path.parent / config["data"]).resolve()
    models = (path.parent / config["models"]).resolve()
    with closing(connect(root)) as db:
        if args.command == "add":
            # Reject oversized files before copying them into the document store. / Chặn tệp quá lớn trước khi sao chép vào kho.
            limit = int(config.get("max_upload_mb", 250)) * 1024**2
            if limit <= 0 or args.source.stat().st_size > limit:
                raise ValueError("SOURCE_SIZE_LIMIT")
            # Store encoder identity when queued to detect changes on resume. / Ghi nhãn encoder ngay từ lúc xếp hàng để phát hiện đổi model khi chạy tiếp.
            metadata = dict(number=args.number, date=args.date,
                            embedding=embedding_revision(config),
                            ingestion_revision=PIPELINE_REVISION,
                            ingestion_signature=signature(config,dictionary_snapshot(options.get('dictionary_path'))))
            if args.registry:
                from Luong2_Truy_Van.document_registry import registry_values

                metadata.update(registry_values(json.loads(args.registry.read_text(encoding="utf-8-sig"))))
            print(json.dumps(dict(enqueue(db, root, args.source, args.doc, args.acl, metadata))))
        elif args.command == "reindex":
            with version_lock(root,args.version):
                print(json.dumps(reindex(db,args.version,config,dictionary_snapshot(options.get('dictionary_path'))),ensure_ascii=False))
        elif args.command == "rechunk":
            from .rechunk import clone_reads, stale_versions
            dictionary = dictionary_snapshot(options.get('dictionary_path'))
            for source in ([args.version] if args.version else stale_versions(db)):
                with version_lock(root,source):
                    created = clone_reads(db,source,config,dictionary)
                print(json.dumps({'from':source,'version':created}),flush=True)
                process(db,root,models,config,created)
        elif args.command == "language-issues":
            # This is an administrative local CLI, like the existing reviews command. / Đây là CLI quản trị cục bộ, tương tự lệnh reviews hiện có.
            records = (json.loads(row[0]) for row in db.execute(
                'SELECT record FROM paragraph_records WHERE version=? ORDER BY page,parent_id',(args.version,)))
            print(json.dumps([{'parent_id':p['id'],'review_status':p.get('review_status'),
                               'text':p['text'],'source_refs':p['source_refs'],'issues':p.get('linguistic_issues',[])} for p in records
                              if p.get('linguistic_issues') or p.get('review_status')=='REVIEW_DEGRADED'],ensure_ascii=False,indent=2))
        elif args.command == "approve-language":
            from .language_approval import approve_language
            with version_lock(root,args.version):
                print(approve_language(db,args.version,args.issue_id,confirmed=args.confirm_source))
        elif args.command == "approve":
            from .duyet import approve
            with version_lock(root,args.version):
                print(approve(db,args.version,args.page,args.index,args.text))
        elif args.command in ('approve-table','approve-image'):
            from .duyet import approve
            with version_lock(root,args.version):
                if args.command=='approve-table':
                    cells=json.loads(args.cells.read_text(encoding='utf-8'))
                    print(approve(db,args.version,args.page,args.index,cells=cells))
                else:
                    print(approve(db,args.version,args.page,args.index,image_only=True))
        elif args.command == "run":
            return process(db, root, models, config, args.version)
        elif args.command == "status":
            rows = db.execute("SELECT id,doc,name,status,error FROM versions WHERE status<>'DELETED' ORDER BY id")
            print(json.dumps([dict(r) for r in rows], ensure_ascii=False, indent=2))
        elif args.command == "reviews":
            rows = db.execute("SELECT page,reviews FROM extraction_pages WHERE version=? ORDER BY page",
                              (args.version,))
            results = [dict(page=r["page"], reviews=json.loads(r["reviews"])) for r in rows
                       if r["reviews"] != "[]"]
            print(json.dumps(results, ensure_ascii=False, indent=2))
        else:
            # Quote FTS5 phrases and double embedded quotation marks. / Bao cụm từ bằng dấu nháy kép và nhân đôi nháy bên trong theo cú pháp FTS5.
            phrase = '"' + args.query.replace('"', '""') + '"'
            results = [dict(r) for r in search(db, phrase, args.principal, 20)]
            print(json.dumps(results, ensure_ascii=False, indent=2))
    return 0


def process(db, root, models, config, selected):
    """Process versions sequentially and persist errors for checkpoint resume. / Chạy từng phiên bản, lưu lỗi để lần sau tiếp tục từ trang đã ghi."""
    from .vision import Vision

    # Sơ đồ 01 · Bước 2 · Hàng đợi tài liệu bền vững.
    # Lệnh add ghi QUEUED; run lấy các bản chưa READY và dùng checkpoint trang khi thử lại.
    # A version awaiting review runs only when named, i.e. resumed after review. / Bản chờ xác minh chỉ chạy khi gọi đúng mã, tức là chạy tiếp sau xác minh.
    versions = db.execute("""SELECT * FROM versions WHERE status NOT IN ('READY','DELETED','PAUSED')
                             AND (? IS NULL AND status<>'NEEDS_REVIEW' OR id=?) ORDER BY id""",(selected,selected)).fetchall()
    if not versions:
        return 0
    engine = Vision(config, models)
    embedder = Embedder(models / config["embedding"], config)
    failed = False
    needs_review = False
    for version in versions:
        identifier=version['id']
        with position(version=identifier):
            try:
                # A review save holds this lock for about a second; wait for it rather than fail the run.
                # Lần lưu xác minh giữ khóa này khoảng một giây; chờ thay vì làm lượt nạp thất bại.
                with version_lock(root,identifier,wait=REVIEW_LOCK_WAIT):
                    try:
                        run_version(db, root, version, config, engine, embedder)
                        print(f'{identifier} READY')
                    except NeedsReview as exc:
                        needs_review=True
                        with db:
                            changed=db.execute("UPDATE versions SET status='NEEDS_REVIEW',error=? WHERE id=? AND status='RUNNING'",(str(exc),identifier)).rowcount
                        if changed:
                            event('outcome',status='needs_review',pending_reviews=exc.count)
                            print(f'{identifier} NEEDS_REVIEW: {exc.count} regions')
                        else:
                            print(f'{identifier} PAUSED')
                    except ReadingPaused:
                        print(f'{identifier} PAUSED')
                    except Exception as error:
                        failed=True
                        details=str(error)
                        if hasattr(error,'sqlite_errorname'):
                            details=f'{error.sqlite_errorname} ({error.sqlite_errorcode}): {details}'
                        with db:
                            db.execute("UPDATE versions SET status='FAILED',error=? WHERE id=? AND status NOT IN ('PAUSED','DELETED','READY')",(details,identifier))
                        event('outcome',status='failed',error=details)
                        print(f'{identifier} FAILED: {details}')
            except Exception as error:
                # An already-owned version must not be marked failed by another worker. / Worker khác không được đánh dấu thất bại phiên bản đang có chủ xử lý.
                failed=True
                print(f'{identifier} LOCK_OR_WORKER_ERROR: {error}')
    return 1 if failed else 3 if needs_review else 0


if __name__ == "__main__":
    raise SystemExit(main())
