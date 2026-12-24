"""Signer and recipient questions point at the original page region. / Câu hỏi người ký, nơi nhận chỉ tới vùng trang gốc."""
import json
import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "Luong2_Truy_Van"))

from block_regions import block_answer, block_question


def store():
    db = sqlite3.connect(":memory:")
    db.execute("CREATE TABLE paragraph_records(version, parent_id, page, record)")
    db.execute("CREATE TABLE pages(version, page, reviews)")
    def add(page, role, box):
        db.execute("INSERT INTO paragraph_records VALUES(7,?,?,?)", (role, page, json.dumps(
            {"block_role": role, "source_refs": [{"page": page, "box": box}]})))
    add(3, "recipients", [.08, .70, .45, .85])
    add(3, "signature", [.60, .70, .85, .72])
    add(3, "signature_name", [.62, .82, .84, .84])
    db.execute("INSERT INTO pages VALUES(7,3,?)", (json.dumps(
        [{"status": "IMAGE_MARK", "kind": "seal", "box": [.55, .68, .75, .80]}]),))
    return db


def test_question_kinds():
    assert block_question("Ai ký văn bản?") == "signer"
    assert block_question("Quyết định được ký bởi ai") == "signer"
    assert block_question("Văn bản gửi cho ai?") == "recipient"
    assert block_question("Nơi nhận gồm những đơn vị nào") == "recipient"
    assert block_question("Chuyên đề 3 do ai truyền đạt?") is None


def test_answer_has_page_region_with_seal():
    scope = {7: {"id": 7, "doc": "qd.pdf", "name": "qd.pdf", "metadata": "{}"}}
    answer = block_answer(store(), scope, "Ai ký văn bản?")
    line = answer.splitlines()[-1]
    assert line.startswith("[1] qd.pdf · phiên bản 7 · trang 3 · vùng ")
    x0, y0, x1, y1 = map(float, line.rsplit(" ", 1)[1].split(","))
    # Signature, name and the seal over them form one region. / Chữ ký, họ tên và dấu đè lên thành một vùng.
    assert x0 < .56 and y0 < .68 and x1 > .84 and y1 > .84
    recipients = block_answer(store(), scope, "Văn bản gửi cho ai?").splitlines()[-1]
    assert recipients.endswith("vùng 0.0700,0.6900,0.4600,0.8600")


def test_no_block_recorded():
    db = sqlite3.connect(":memory:")
    db.execute("CREATE TABLE paragraph_records(version, parent_id, page, record)")
    assert block_answer(db, {1: {"id": 1, "doc": "a", "metadata": "{}"}}, "Ai ký?") is None
