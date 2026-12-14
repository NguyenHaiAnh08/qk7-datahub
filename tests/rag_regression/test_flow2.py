"""Offline regression cases and a page-level lexical baseline on the PDF samples. / Hồi quy offline và mốc truy xuất từ khóa theo trang trên PDF mẫu."""
import csv
import itertools
import json
import os
import statistics
import subprocess
import sys
from contextlib import closing
from pathlib import Path
from time import perf_counter
from types import SimpleNamespace
import unicodedata

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "Luong2_Truy_Van"))

from Luong1_Nap_Tai_Lieu.index import connect
from kho import Kho
from query_helpers import inventory_answer, verified_prose

SAMPLES = Path(os.getenv("RAG_REGRESSION_PDFS", ROOT.parent / "sample_documents" / "can_use"))
with Path(__file__).with_name("questions.tsv").open(encoding="utf-8", newline="") as stream:
    CASES = list(csv.DictReader(stream, delimiter="\t"))


def words(text):
    """Normalize PDF line breaks without changing punctuation or diacritics. / Chuẩn hóa xuống dòng PDF, không đổi dấu câu hay dấu tiếng Việt."""
    return " ".join(unicodedata.normalize("NFC", text).casefold().split())


@pytest.fixture(scope="module")
def sample_pages(tmp_path_factory):
    """Read every page natively and OCR the gold page of the scanned PDF. / Đọc lớp chữ mọi trang và OCR trang chuẩn của PDF quét."""
    import pymupdf

    scratch = tmp_path_factory.mktemp("scan")
    tess = Path(os.getenv("RAG_REGRESSION_TESSERACT", ROOT.parent / "tools" / "tesseract" / "tesseract.exe"))
    pages = {}
    for name in dict.fromkeys(case["file"] for case in CASES):
        with pymupdf.open(SAMPLES / name) as doc:
            for index, page in enumerate(doc, 1):
                raw = page.get_text(sort=True)
                if not raw.strip() and any(
                    case["file"] == name and int(case["page"]) == index for case in CASES
                ):
                    path = scratch / f"page-{index}.png"
                    page.get_pixmap(dpi=220).save(path)
                    raw = subprocess.check_output(
                        [str(tess), str(path), "stdout", "-l", "vie", "--tessdata-dir",
                         str(tess.parent / "tessdata")], encoding="utf-8", timeout=120,
                    )
                if raw.strip():
                    pages[name, index] = raw
    return pages


@pytest.mark.parametrize("case", CASES, ids=[case["id"] for case in CASES])
def test_expected_answer_is_on_the_cited_pdf_page(case, sample_pages):
    """Match the human-authored gold phrase to the specified physical page. / Đối chiếu cụm đáp án chuẩn với đúng trang vật lý đã chỉ định."""
    assert words(case["expected"]) in words(sample_pages[case["file"], int(case["page"])])


@pytest.fixture(scope="module")
def sample_store(tmp_path_factory, sample_pages):
    """Build a disposable page index with production FTS and ACL queries. / Tạo chỉ mục trang tạm bằng FTS và truy vấn ACL của ứng dụng."""
    root = tmp_path_factory.mktemp("corpus")
    cfg = root / "config.json"
    cfg.write_text(json.dumps({"data": ".", "embedding": "test", "embedding_revision": "test"}))
    ids = {}
    with closing(connect(root)) as db, db:
        for name, rows in itertools.groupby(sample_pages, key=lambda key: key[0]):
            version = db.execute(
                "INSERT INTO versions(doc,name,acl,metadata,status) VALUES(?,?,?,?,'READY')",
                (name, name, '["regression"]', "{}"),
            ).lastrowid
            db.execute("INSERT INTO active VALUES(?,?)", (name, version))
            for _, page in rows:
                raw = sample_pages[name, page]
                cid = db.execute(
                    "INSERT INTO chunks(version,page,raw,normalized,evidence) VALUES(?,?,?,?,?)",
                    (version, page, raw, words(raw), "{}"),
                ).lastrowid
                db.execute("INSERT INTO search(rowid,normalized) VALUES(?,?)", (cid, words(raw)))
                ids[name, page] = cid
    args = SimpleNamespace(acl=["regression"], doc=None, date=None, number=None)
    store = Kho(cfg, args)
    with closing(store.db):
        yield store, ids


def test_retrieval_quality_baseline(sample_store):
    """Measure lexical retrieval without using filenames to limit the query. / Đo truy xuất từ khóa, không dùng tên tệp để thu hẹp câu hỏi."""
    store, ids = sample_store
    scope = store.scope()
    ranks, durations = [], []
    from app_server.evaluation import rank_scores
    labels = {cid: place for place, cid in ids.items()}
    metrics = []
    for case in CASES:
        gold = ids[case["file"], int(case["page"])]
        started = perf_counter()
        found = [row["id"] for row in store.lexical(case["question"], scope, 8)]
        durations.append((perf_counter() - started) * 1000)
        ranks.append(found.index(gold) + 1 if gold in found else 0)
        metrics.append(rank_scores([labels[cid] for cid in found],
                                   [{"doc": case["file"], "page": int(case["page"]), "grade": 1}], 8))
    recall = sum(bool(rank) for rank in ranks) / len(ranks)
    mrr = sum(1 / rank for rank in ranks if rank) / len(ranks)
    p95 = statistics.quantiles(durations, n=20, method="inclusive")[-1]
    print(f"Lexical page benchmark n={len(ranks)} Recall@8={recall:.3f} MRR@8={mrr:.3f} P95={p95:.2f}ms")
    print(f"Precision@8={statistics.mean(row['Precision@8'] for row in metrics):.3f}")
    assert recall >= .69 and mrr >= .51
    assert not store.chunks(ids.values(), {})


@pytest.mark.parametrize(("raw", "claim"), [
    ("Đơn vị A không được phép triển khai nhiệm vụ.", "Đơn vị A được phép triển khai nhiệm vụ."),
    ("Đơn vị A có 10 người, đơn vị B có 20 người.", "Đơn vị A có 20 người."),
    ("Kinh phí thực hiện là 2,5 triệu đồng.", "Kinh phí thực hiện là 5,2 triệu đồng."),
    ("Kinh phí thực hiện là 2,5 triệu đồng.", "Kinh phí thực hiện là 2,5 tỷ đồng."),
    ("Chỉ được hành nghề khi cơ quan có thẩm quyền cho phép.", "Được hành nghề."),
])
def test_rejects_unsupported_claims(raw, claim):
    """A wrong relation must fail even when it names a valid chunk. / Quan hệ sai vẫn phải bị loại dù dẫn một đoạn hợp lệ."""
    scope = {1: {"doc": "fixture"}}
    rows = {42: {"version": 1, "page": 1, "raw": raw, "evidence": "{}"}}
    assert not verified_prose(claim + " [42]", object(), None, {42}, (scope, rows))
    assert verified_prose(raw + " [42]", object(), None, {42}, (scope, rows))


def test_image_without_verified_crop_fails_closed():
    """Do not accept a plain image label as evidence. / Không chấp nhận nhãn ảnh đơn thuần làm bằng chứng."""
    assert not verified_prose("Đã phê duyệt [IMG]", None, Path("unknown.png"))


def test_inventory_includes_current_review_and_pausing_statuses():
    """Count both current non-ready application states. / Đếm cả hai trạng thái hiện tại chưa sẵn sàng của ứng dụng."""
    rows = [
        {"id": index, "doc": status, "name": status + ".pdf", "status": status}
        for index, status in enumerate(("READY", "PAUSING", "NEEDS_REVIEW"), 1)
    ]
    assert "Có 2 tài liệu chưa READY" in inventory_answer("Đếm tài liệu chưa READY", rows)
