"""Validate publication invariants. / Kiểm tra điều kiện công bố."""


def validate_members(db,version):
    """Require exactly one core per chunk and a core in each passage.
    Mỗi chunk thuộc đúng một lõi và mỗi Passage phải có lõi.
    """
    bad=db.execute("""
        SELECT c.id FROM chunks c LEFT JOIN passage_members m ON m.chunk=c.id
        LEFT JOIN passages p ON p.id=m.passage WHERE c.version=?
        GROUP BY c.id HAVING sum(m.core IS 1)<>1 OR sum(p.version IS NOT c.version)>0
        UNION ALL
        SELECT p.id FROM passages p LEFT JOIN passage_members m ON p.id=m.passage
        LEFT JOIN chunks c ON c.id=m.chunk WHERE p.version=?
        GROUP BY p.id HAVING sum(m.core IS 1)=0 OR sum(c.version IS NOT p.version)>0
            OR sum(m.core NOT IN (0,1))>0
            OR sum(c.vec IS NOT NULL AND length(p.vec) IS NOT length(c.vec))>0
        LIMIT 1""",(version,version)).fetchone()
    if bad:
        raise ValueError("INVALID_PASSAGE_MEMBERS")


def validate_fields(db,version):
    """Check final FTS values before switching active. / Đối chiếu FTS trước khi đổi bản hoạt động."""
    if db.execute("""
        SELECT 1 FROM chunks c JOIN chunk_search_fields f ON f.id=c.id
        LEFT JOIN search_fields s ON s.rowid=c.id WHERE c.version=? AND
        (s.rowid IS NULL OR s.body IS NOT f.body OR s.heading IS NOT f.heading OR s.title IS NOT f.title)
        LIMIT 1""",(version,)).fetchone():
        raise ValueError("INVALID_SEARCH_FIELDS")
