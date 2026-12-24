"""Guard invalid publication / Ngăn xuất bản dữ liệu sai."""
import pytest
from Luong1_Nap_Tai_Lieu.index import local_connect


def test_orphan_and_duplicate_core(tmp_path):
    from Luong1_Nap_Tai_Lieu.structure_validation import validate_members
    db=local_connect(tmp_path)
    try:
        db.execute("INSERT INTO chunks(id,version) VALUES(1,9)")
        db.executemany("INSERT INTO passages(id,version,text) VALUES(?,9,'x')",[(2,),(3,)])
        with pytest.raises(ValueError):
            validate_members(db,9)
        db.executemany("INSERT INTO passage_members VALUES(1,?,1)",[(2,),(3,)])
        with pytest.raises(ValueError):
            validate_members(db,9)
    finally:
        db.close()


def test_mixed_versions_and_dimensions(tmp_path):
    from contextlib import closing
    from Luong1_Nap_Tai_Lieu.structure_validation import validate_members
    with closing(local_connect(tmp_path)) as db, db:
        db.execute("INSERT INTO chunks(id,version,vec) VALUES(1,1,zeroblob(8))")
        db.execute("INSERT INTO passages(id,version,text,vec) VALUES(1,2,'a',zeroblob(4))")
        db.execute("INSERT INTO passage_members VALUES(1,1,1)")
        with pytest.raises(ValueError):
            validate_members(db,1)
        db.execute("UPDATE passages SET version=1")
        with pytest.raises(ValueError):
            validate_members(db,1)
        db.execute("UPDATE passages SET vec=zeroblob(8)")
        validate_members(db,1)
