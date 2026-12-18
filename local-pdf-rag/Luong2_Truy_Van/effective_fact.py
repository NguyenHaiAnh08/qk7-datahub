"""Extract a complete commencement clause from an explicitly numbered article. / Trích nguyên điều khoản hiệu lực trong điều được đánh số rõ ràng."""
import re


QUESTION = re.compile(
    r"(?:theo\s+)?điều\s+(\d+)\s*[,，:]?\s*(quyết định|nghị định|thông tư|nghị quyết)"
    r"(?: này)? có hiệu lực (?:kể )?từ (?:khi nào|ngày nào|thời điểm nào)\s*\??", re.I
)


def effective_fact(kho, scope, question):
    """Decline ambiguous articles, conditions, multiple clauses and other document types. / Từ chối điều mơ hồ, có điều kiện, nhiều mệnh đề hoặc sai loại văn bản."""
    match = QUESTION.fullmatch(" ".join(question.split()))
    if not match or len(scope) != 1:
        return []
    article, kind = match.groups()
    heading = f"Điều {article}."
    version, = scope
    rows = kho.db.execute("""SELECT id,raw FROM chunks WHERE version=?
        AND json_extract(evidence,'$.heading')=? ORDER BY id LIMIT 2""", (version, heading)).fetchall()
    if len(rows) != 1:
        return []
    cid, raw = rows[0]
    text = " ".join(raw.split())
    clause = (re.escape(heading) + r"\s+" + re.escape(kind)
              + r" này có hiệu lực (?:kể )?từ (?:ngày ký(?: ban hành)?|ngày \d{1,2} tháng \d{1,2} năm \d{4})\.")
    if not re.fullmatch(clause, text, re.I):
        return []
    return [(text, [cid], (text,))]
