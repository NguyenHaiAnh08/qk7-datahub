"""Passages must leave with their version. / Passage phải bị xóa cùng phiên bản của nó."""
from contextlib import closing

import pytest

from Luong1_Nap_Tai_Lieu.index import local_connect


def _add(db, version):
    db.execute("INSERT INTO versions(id,doc,status,acl,metadata) VALUES(?,?,'READY','[]','{}')",
               (version, f"d{version}"))
    db.execute("INSERT INTO passages(id,version,text) VALUES(?,?,'x')", (version, version))
    db.execute("INSERT INTO passage_members VALUES(?,?,1)", (version * 10, version))


def _left(db):
    return ([r[0] for r in db.execute("SELECT version FROM passages ORDER BY id")],
            [r[0] for r in db.execute("SELECT passage FROM passage_members ORDER BY passage")])


@pytest.mark.parametrize("remove", [
    "UPDATE versions SET status='DELETED' WHERE id=1",
    "DELETE FROM versions WHERE id=1",
])
def test_removing_a_version_removes_only_its_passages(tmp_path, remove):
    with closing(local_connect(tmp_path)) as db:
        with db:
            _add(db, 1)
            _add(db, 2)
            db.execute(remove)
        assert _left(db) == ([2], [2])


def test_opening_an_older_library_purges_leftover_passages(tmp_path):
    with closing(local_connect(tmp_path)) as db:
        # Recreate a library written before the cleanup existed. / Dựng lại thư viện tạo trước khi có bước dọn.
        for name, in db.execute("SELECT name FROM sqlite_master WHERE type='trigger' "
                                "AND name LIKE 'cleanup_passages%'").fetchall():
            db.execute(f"DROP TRIGGER {name}")
        with db:
            for version in (1, 2, 3):
                _add(db, version)
            db.execute("DELETE FROM versions WHERE id=1")
            db.execute("UPDATE versions SET status='DELETED' WHERE id=2")
            db.execute("INSERT INTO passage_members VALUES(99,99,1)")
        assert _left(db) == ([1, 2, 3], [1, 2, 3, 99])
    with closing(local_connect(tmp_path)) as db:
        assert _left(db) == ([3], [3])
