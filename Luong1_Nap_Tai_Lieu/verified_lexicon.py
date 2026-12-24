"""Remember user-verified source words for reuse and retraining. / Ghi nhớ từ nguồn người dùng đã xác minh để dùng lại và huấn luyện lại."""
import json
import sqlite3
import sys
import time
import unicodedata
from contextlib import closing
from pathlib import Path

# One row per verified decision; never stores the whole document. / Mỗi dòng là một quyết định đã xác minh, không lưu cả tài liệu.
SCHEMA = """
CREATE TABLE IF NOT EXISTS verified_words(
    id INTEGER PRIMARY KEY,
    created REAL NOT NULL,
    source TEXT NOT NULL,
    kind TEXT NOT NULL,
    pattern TEXT NOT NULL,
    chosen TEXT NOT NULL,
    before TEXT NOT NULL DEFAULT '',
    after TEXT NOT NULL DEFAULT '',
    variants TEXT NOT NULL,
    document_sha TEXT,
    document_name TEXT,
    version INTEGER,
    page INTEGER,
    box TEXT
);
CREATE INDEX IF NOT EXISTS verified_words_pattern ON verified_words(pattern, kind);
"""
# Reuse a word without asking only after two agreeing checks or the same context. / Chỉ tự dùng lại khi đã có hai lần xác minh trùng nhau hoặc cùng ngữ cảnh.
AUTO_COUNT = 2


def normalize(text):
    """Compare words the way Vietnamese text is stored. / So sánh từ theo dạng chuẩn NFC của tiếng Việt."""
    return unicodedata.normalize("NFC", " ".join(str(text or "").split()))


def pattern(texts):
    """Order-free key of the competing readings. / Khóa không phụ thuộc thứ tự của các bản đọc tranh chấp."""
    return json.dumps(sorted({normalize(t) for t in texts}), ensure_ascii=False)


def connect(root):
    """Open the library-wide lexicon beside index.sqlite3. / Mở kho từ đã xác minh dùng chung cạnh index.sqlite3."""
    db = sqlite3.connect(Path(root) / "verified_words.sqlite3", timeout=30)
    db.executescript(SCHEMA)
    return db


def library_root(db):
    """Find the data folder of an open index connection. / Tìm thư mục dữ liệu từ kết nối index đang mở."""
    for _, name, file in db.execute("PRAGMA database_list"):
        if name == "main" and file:
            return Path(file).parent
    return None


def suggestion(lexicon, hunk, document_sha=None):
    """Earlier user choice for the same readings, if all agree. / Lựa chọn trước đây cho cùng các bản đọc, nếu thống nhất.
    One check inside the same document is enough: the same scan misreads the same word the same way.
    Một lần xác minh trong cùng tài liệu là đủ: cùng bản quét đọc sai cùng một từ theo cùng một kiểu."""
    texts = [v.get("text", "") for v in hunk.get("variants", [])]
    if len(texts) < 2:
        return None
    rows = lexicon.execute("SELECT id, chosen, before, after, document_sha FROM verified_words WHERE kind='word' "
                           "AND source='user' AND pattern=?", (pattern(texts),)).fetchall()
    choices = {normalize(row[1]) for row in rows}
    if len(choices) != 1:
        return None  # Never seen, or users disagreed: keep asking. / Chưa gặp hoặc từng chọn khác nhau: vẫn hỏi.
    first = hunk["variants"][0]
    same_context = any(normalize(b) == normalize(first.get("before")) and normalize(a) == normalize(first.get("after"))
                       for _, _, b, a, _ in rows)
    same_document = bool(document_sha) and any(sha == document_sha for *_, sha in rows)
    return dict(text=rows[0][1], count=len(rows), same_context=same_context, same_document=same_document,
                ids=[row[0] for row in rows], automatic=same_context or same_document or len(rows) >= AUTO_COUNT)


def compose(hunks, edits):
    """Rebuild region text from per-word edits (same rule as the UI). / Dựng lại chữ cả vùng từ từng từ đã sửa (cùng quy tắc giao diện)."""
    return "".join(h.get("fixed_before", "") + ((h.get("prefix") or "") + e + (h.get("suffix") or "") if e else "")
                   + (h.get("fixed_after") or "") for h, e in zip(hunks, edits))


def memory_choice(lexicon, focus, document_sha=None):
    """Resolve a card when every disputed word was verified before. / Tự giải thẻ khi mọi từ nghi vấn đều đã được xác minh."""
    hunks = focus.get("hunks") or []
    if not hunks or not focus.get("hunks_editable"):
        return None
    found = [suggestion(lexicon, h, document_sha) for h in hunks]
    if not all(s and s["automatic"] for s in found):
        return None
    text = compose(hunks, [s["text"] for s in found])
    return dict(text=text, memory=sorted({i for s in found for i in s["ids"]})) if text.strip() else None


def record(db, version, page, review, focus, options, decision, source="user"):
    """Store each verified word, cell or region for reuse and training. / Lưu từng từ, ô hoặc vùng đã xác minh để dùng lại và huấn luyện."""
    root = library_root(db)
    if root is None:
        return 0
    row = db.execute("SELECT sha, name FROM versions WHERE id=?", (version,)).fetchone() or (None, None)
    rows, now = [], time.time()
    readings = [dict(text=o["text"], engine=o.get("engine"), score=o.get("score")) for o in options]
    words = {int(w["hunk"]): str(w["text"]) for w in decision.get("words") or []
             if isinstance(w, dict) and str(w.get("hunk", "")).isdigit()}
    hunks = (focus or {}).get("hunks") or []
    for i, hunk in enumerate(hunks):
        if i not in words or not words[i].strip() or len(words[i]) > 120:
            continue
        variants = [dict(v, engine=readings[j]["engine"] if j < len(readings) else None)
                    for j, v in enumerate(hunk.get("variants", []))]
        first = variants[0] if variants else {}
        rows.append(("word", [v["text"] for v in variants], words[i], first.get("before", ""), first.get("after", ""),
                     variants, (hunk.get("boxes") or [review.get("box")])[0]))
    if not rows and decision.get("text") and readings:
        rows.append(("region", [r["text"] for r in readings], decision["text"], "", "", readings, review.get("box")))
    for cell in decision.get("cells") or []:
        original = next((c for c in (focus or {}).get("cells", []) if c.get("row") == cell.get("row")
                         and c.get("column") == cell.get("column")), None)
        if original and normalize(original.get("text")) != normalize(cell.get("text")):
            rows.append(("cell", [original.get("text", "")], cell.get("text", ""), "", "", [original], original.get("box")))
    if not rows:
        return 0
    with closing(connect(root)) as lexicon, lexicon:
        lexicon.executemany(
            "INSERT INTO verified_words(created,source,kind,pattern,chosen,before,after,variants,document_sha,"
            "document_name,version,page,box) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [(now, source, kind, pattern(texts + ([chosen] if kind != "word" else [])), chosen, before, after,
              json.dumps(variants, ensure_ascii=False), row[0], row[1], version, page, json.dumps(box))
             for kind, texts, chosen, before, after, variants, box in rows])
    return len(rows)


def export_jsonl(root, output):
    """Write the lexicon as JSON lines for OCR/ProtonX retraining. / Xuất kho từ dạng JSONL để huấn luyện lại OCR/ProtonX."""
    with closing(connect(root)) as lexicon, open(output, "w", encoding="utf-8") as stream:
        lexicon.row_factory = sqlite3.Row
        count = 0
        for row in lexicon.execute("SELECT * FROM verified_words ORDER BY id"):
            item = dict(row)
            item["variants"], item["box"] = json.loads(item["variants"]), json.loads(item["box"] or "null")
            item.pop("pattern")
            stream.write(json.dumps(item, ensure_ascii=False) + "\n")
            count += 1
    return count


if __name__ == "__main__":
    # python -m Luong1_Nap_Tai_Lieu.verified_lexicon <data folder> <output.jsonl>
    print(export_jsonl(sys.argv[1], sys.argv[2]), "dòng đã xuất")
