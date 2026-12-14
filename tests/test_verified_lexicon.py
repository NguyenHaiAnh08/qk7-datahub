"""Verified-word memory: record, suggest, reuse and export. / Kho từ đã xác minh: lưu, gợi ý, dùng lại và xuất."""
import json
import sqlite3
from contextlib import closing

from Luong1_Nap_Tai_Lieu import verified_lexicon as vl


def _index(tmp_path):
    db = sqlite3.connect(tmp_path / "index.sqlite3")
    db.execute("CREATE TABLE versions(id INTEGER PRIMARY KEY, sha TEXT, name TEXT)")
    db.execute("INSERT INTO versions VALUES(7,'abc','qd.pdf')")
    return db


def _hunk(before="hành", after="phạm"):
    return dict(variants=[dict(text="vi", before=before, after=after), dict(text="vì", before=before, after=after)],
                boxes=[[.1, .2, .3, .4]], fixed_before="Hành ", fixed_after=" phạm.", prefix="", suffix="")


def _choose(db, hunk, text="vi"):
    options = [dict(text="Hành vi phạm.", engine="native", score=.9), dict(text="Hành vì phạm.", engine="ocr", score=.8)]
    return vl.record(db, 7, 2, {"box": [0, 0, 1, 1]}, {"hunks": [hunk]}, options,
                     {"text": "Hành vi phạm.", "words": [{"hunk": 0, "text": text}]})


def test_record_and_suggest(tmp_path):
    db = _index(tmp_path)
    assert _choose(db, _hunk()) == 1
    with closing(vl.connect(tmp_path)) as lexicon:
        same = vl.suggestion(lexicon, _hunk())
        other = vl.suggestion(lexicon, _hunk("không", "gì"))
        row = lexicon.execute("SELECT kind, chosen, document_sha, page, box FROM verified_words").fetchone()
    assert same["text"] == "vi" and same["automatic"] and same["same_context"]
    # One check in another context only suggests. / Một lần ở ngữ cảnh khác chỉ gợi ý.
    assert other["text"] == "vi" and not other["automatic"]
    assert row == ("word", "vi", "abc", 2, json.dumps([.1, .2, .3, .4]))


def test_disagreement_keeps_asking(tmp_path):
    db = _index(tmp_path)
    _choose(db, _hunk(), "vi")
    _choose(db, _hunk("lý", "do"), "vì")
    with closing(vl.connect(tmp_path)) as lexicon:
        assert vl.suggestion(lexicon, _hunk()) is None


def test_memory_choice_composes_text(tmp_path):
    db = _index(tmp_path)
    _choose(db, _hunk())
    with closing(vl.connect(tmp_path)) as lexicon:
        choice = vl.memory_choice(lexicon, {"hunks": [_hunk()], "hunks_editable": True})
        assert vl.memory_choice(lexicon, {"hunks": [_hunk()], "hunks_editable": False}) is None
    assert choice["text"] == "Hành vi phạm." and choice["memory"]


def test_export_for_training(tmp_path):
    db = _index(tmp_path)
    _choose(db, _hunk())
    out = tmp_path / "words.jsonl"
    assert vl.export_jsonl(tmp_path, out) == 1
    item = json.loads(out.read_text(encoding="utf-8"))
    assert item["chosen"] == "vi" and item["variants"][1]["engine"] == "ocr" and "pattern" not in item
