"""Track the authorized corpus revision without holding SQLite open for inference. / Theo dõi revision kho được phép, không giữ giao dịch SQLite khi suy luận."""
from dataclasses import dataclass


def revision(scope):
    # A metadata or ACL edit under the same version changes the revision as well. / Sửa metadata hoặc ACL trong cùng phiên bản cũng đổi revision.
    return tuple((vid, row.get("doc"), row.get("sha"), row.get("original"),
                  row.get("acl"), row.get("metadata")) for vid, row in sorted(scope.items()))


@dataclass(frozen=True)
class CorpusSnapshot:
    revision: tuple

    @classmethod
    def capture(cls, scope):
        return cls(revision(scope))

    def is_current(self, kho):
        return self.revision == revision(kho.scope())

    def rows_are_current(self, kho, ids, rows):
        # Re-read cited rows under one short SQLite read transaction when available. / Đọc lại các hàng được dẫn trong một giao dịch SQLite ngắn nếu có.
        if hasattr(kho, "snapshot"):
            current, fresh = kho.snapshot(ids)
        else:
            current = kho.scope()
            fresh = kho.chunks(ids, current)
        # Only cited versions must be unchanged; another document finishing ingest meanwhile is fine.
        # Chỉ các phiên bản được dẫn phải còn nguyên; tài liệu khác nạp xong trong lúc đó không sao.
        cited = {row.get("version") for cid, row in rows.items() if cid in ids}
        before = tuple(entry for entry in self.revision if entry[0] in cited)
        return before == revision({vid: row for vid, row in current.items() if vid in cited}) and all(
            cid in fresh and fresh[cid] == rows.get(cid) for cid in ids
        )
