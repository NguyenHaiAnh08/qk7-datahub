"""Maintain a field-weighted FTS index alongside the original body index. / Duy trì FTS có trọng số theo trường bên cạnh chỉ mục nội dung gốc."""


def initialize_fields(db):
    """Install and backfill atomically while the caller owns the schema lock. / Cài đặt và điền dữ liệu nguyên tử khi bên gọi giữ khóa schema."""
    # The view makes backfill and incremental writes use identical fields. / View giúp dữ liệu điền lại và ghi tăng dần dùng cùng tập trường.
    db.executescript("""
        BEGIN IMMEDIATE;
        CREATE VIEW IF NOT EXISTS chunk_search_fields AS
        SELECT c.id, coalesce(c.normalized,c.raw,'') AS body,
               json_extract(c.evidence,'$.heading') AS heading,
               coalesce(v.name,'') || ' ' ||
               coalesce(json_extract(v.metadata,'$.document_number'),
                        json_extract(v.metadata,'$.number'),'') || ' ' ||
               coalesce((SELECT group_concat(value,' ') FROM json_each(v.metadata,'$.aliases')),'') AS title
        FROM chunks c JOIN versions v ON v.id=c.version;
        CREATE VIRTUAL TABLE IF NOT EXISTS search_fields USING fts5(
            body, heading, title, tokenize='unicode61 remove_diacritics 2');
        CREATE TRIGGER IF NOT EXISTS search_fields_add AFTER INSERT ON chunks BEGIN
            INSERT INTO search_fields(rowid,body,heading,title)
            SELECT * FROM chunk_search_fields WHERE id=new.id;
        END;
        CREATE TRIGGER IF NOT EXISTS search_fields_remove AFTER DELETE ON chunks BEGIN
            DELETE FROM search_fields WHERE rowid=old.id;
        END;
        CREATE TRIGGER IF NOT EXISTS search_fields_edit AFTER UPDATE OF normalized,raw,evidence,version ON chunks BEGIN
            DELETE FROM search_fields WHERE rowid=old.id;
            INSERT INTO search_fields(rowid,body,heading,title)
            SELECT * FROM chunk_search_fields WHERE id=new.id;
        END;
        CREATE TRIGGER IF NOT EXISTS search_fields_document AFTER UPDATE OF name,metadata ON versions
        WHEN old.name IS NOT new.name OR old.metadata IS NOT new.metadata BEGIN
            DELETE FROM search_fields WHERE rowid IN (SELECT id FROM chunks WHERE version=new.id);
            INSERT INTO search_fields(rowid,body,heading,title)
            SELECT f.* FROM chunk_search_fields f JOIN chunks c ON c.id=f.id WHERE c.version=new.id;
        END;
        INSERT INTO search_fields(rowid,body,heading,title)
        SELECT f.* FROM chunk_search_fields f WHERE NOT EXISTS
            (SELECT 1 FROM search_fields WHERE rowid=f.id);
        COMMIT;
    """)
