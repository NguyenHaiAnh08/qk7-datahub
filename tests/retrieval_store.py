"""A small real SQLite library for retrieval tests. / Thư viện SQLite nhỏ, thật, cho các bài test truy xuất."""
import json
import sqlite3
import sys
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "Luong2_Truy_Van")]

from Luong1_Nap_Tai_Lieu.search_fields import initialize_fields, initialize_trigram  # noqa: E402
from Luong2_Truy_Van.kho import Kho  # noqa: E402


def cell(row, column, text, row_end=None):
    return dict(row=row, row_end=row_end or row + 1, column=column, column_end=column + 1, text=text)


def table_row(number, cells, *, page=1, inherited=(), header=(), candidate="", is_header=False):
    """(raw, evidence) of a table row as ingestion stores it. / (raw, evidence) của một hàng bảng như Luồng 1 lưu."""
    return " | ".join(c["text"] for c in cells), dict(
        kind="table_row", row=number, cells=cells, inherited_cells=list(inherited), table_header=list(header),
        is_header=is_header, parent_id=f"t{page}", table_id="bang", source_refs=[dict(candidate_id=candidate or f"c{page}", page=page)])


def shared(row, column, text, *, page=1, candidate=""):
    return dict(row=row, column=column, column_end=column + 1, text=text, page=page, candidate_id=candidate or f"c{page}")


def library(documents, *, acl=("doc",), indexes=True, **filters):
    """documents: [(name, acl, [(page, raw, evidence or None)])]; chunk IDs run from 1. / ID đoạn chạy từ 1."""
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript("""CREATE TABLE versions(id INTEGER PRIMARY KEY,doc,name,metadata,status,acl,original);
        CREATE TABLE active(doc,version);
        CREATE TABLE chunks(id INTEGER PRIMARY KEY,version,page,raw,normalized,evidence);
        CREATE VIRTUAL TABLE search USING fts5(normalized,content='chunks',content_rowid='id',tokenize='unicode61 remove_diacritics 2');""")
    for vid, (name, labels, chunks) in enumerate(documents, 1):
        db.execute("INSERT INTO versions VALUES(?,?,?,'{}','READY',?,'')", (vid, name, name, json.dumps(list(labels))))
        db.execute("INSERT INTO active VALUES(?,?)", (name, vid))
        for page, raw, evidence in chunks:
            db.execute("INSERT INTO chunks(version,page,raw,normalized,evidence) VALUES(?,?,?,?,?)",
                       (vid, page, raw, raw, json.dumps(evidence or dict(kind="sentence", parent_id=f"p{page}"), ensure_ascii=False)))
    db.execute("INSERT INTO search(search) VALUES('rebuild')")
    db.commit()
    if indexes:
        initialize_fields(db)
        initialize_trigram(db)
    kho = Kho.__new__(Kho)
    kho.db, kho.root, kho.revision, kho.embedding = db, None, "current", "current"
    names = {row[0] for row in db.execute("SELECT name FROM sqlite_master")}
    kho.field_search, kho.trigram_search = "search_fields" in names, "search_trigram" in names
    kho.args = SimpleNamespace(**{**dict(acl=list(acl), doc=None, date=None, number=None, question=None), **filters})
    kho.filtered_doc, kho._listed_in = kho.args.doc, {}
    return kho


def ids(rows):
    return [row["id"] for row in rows]
