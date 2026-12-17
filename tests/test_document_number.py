"""Document numbers read at ingestion and matched in questions. / Số hiệu văn bản đọc khi nạp và khớp trong câu hỏi."""
import json
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "Luong2_Truy_Van")]

from Luong1_Nap_Tai_Lieu.document_number import BACKFILL_KEY, backfill, normalize, record_number  # noqa: E402
from query_helpers import named_document  # noqa: E402


def _library():
    """Two READY versions: one with a header number block, one without. / Hai phiên bản READY: một có khối số hiệu, một không."""
    db = sqlite3.connect(":memory:")
    db.executescript("""
        CREATE TABLE database_state(key TEXT PRIMARY KEY, value INTEGER NOT NULL);
        CREATE TABLE versions(id INTEGER PRIMARY KEY, doc TEXT, name TEXT, metadata TEXT, status TEXT);
        CREATE TABLE chunks(id INTEGER PRIMARY KEY, version INTEGER, page INTEGER, raw TEXT, evidence TEXT);
    """)
    db.execute("INSERT INTO versions VALUES(1,'qd','QD6256BQP.pdf','{\"number\": null}','READY')")
    db.execute("INSERT INTO versions VALUES(2,'cd','Chuyen de.pdf','{}','READY')")
    role = json.dumps({"block_role": "document_number"})
    db.execute("INSERT INTO chunks VALUES(10,1,1,'Số: 6256/QĐ-BQP',?)", (role,))
    db.execute("INSERT INTO chunks VALUES(11,1,1,'Điều 1. Thu hồi 04 giấy phép','{}')")
    db.execute("INSERT INTO chunks VALUES(20,2,1,'2',?)", (role,))
    return db


def test_header_codes_are_normalized_and_bare_numbers_rejected():
    assert normalize("Số: 6256/QĐ-BQP") == "6256/QĐ-BQP"
    assert normalize("Số 143 -  - KH/BTGDVTW") == "143-KH/BTGDVTW"
    assert normalize("Số: 37-QĐ/TW") == "37-QĐ/TW"
    assert normalize("2") is None and normalize("Số:") is None
    # A lowercase "số" inside a sentence cites another document. / "số" viết thường trong câu là nhắc văn bản khác.
    assert normalize("số 18-NQ/TW còn nguyên giá trị") is None


def test_backfill_records_the_number_once_and_keeps_explicit_numbers():
    db = _library()
    backfill(db)
    meta = json.loads(db.execute("SELECT metadata FROM versions WHERE id=1").fetchone()[0])
    assert meta["document_number"] == "6256/QĐ-BQP"
    assert "document_number" not in json.loads(db.execute("SELECT metadata FROM versions WHERE id=2").fetchone()[0])
    assert db.execute("SELECT 1 FROM database_state WHERE key=?", (BACKFILL_KEY,)).fetchone()
    db.execute("UPDATE versions SET metadata='{\"number\": \"99/QĐ\"}' WHERE id=1")
    assert record_number(db, 1) is None  # An explicit number wins. / Số hiệu nhập tay được giữ.


def test_a_question_with_the_number_names_the_document_even_with_a_mistyped_code():
    scope = {1: {"doc": "qd", "name": "QD6256BQP.pdf", "metadata": json.dumps({"document_number": "6256/QĐ-BQP"})},
             2: {"doc": "cd", "name": "1. Chuyen de ve dat dai.pdf", "metadata": "{}"}}
    assert named_document("Quyết định số 6256/QĐ-BQP thu hồi bao nhiêu giấy phép", scope) == "qd"
    assert named_document("Quyết định số 6256/QĐ-QBP thu hồi bao nhiêu giấy phép", scope) == "qd"
    assert named_document("Năm 6256 có gì?", scope) is None


def test_a_misread_handwritten_number_is_taken_from_the_file_name():
    # OCR read "Số: xS/QĐ-BQP"; the file name still carries 6256. / OCR đọc "xS"; tên tệp vẫn có 6256.
    from query_helpers import name_numbers, named_document
    assert name_numbers("QD6256BQP.pdf") == {"6256"} and "143" in name_numbers("143-KH_0001_dadongdau.pdf")
    scope = {"QD": dict(doc="QD", name="QD6256BQP.pdf", metadata="{}"),
             "KH": dict(doc="KH", name="143-KH_0001_dadongdau.pdf", metadata="{}")}
    assert named_document("Quyết định 6256/QĐ-BQP thu hồi bao nhiêu giấy phép?", scope) == "QD"
    assert named_document("Kế hoạch 143-KH/BTGDVTW giao nhiệm vụ gì?", scope) == "KH"
    assert named_document("Có bao nhiêu giấy phép bị thu hồi?", scope) is None
