"""Binary + rescore vector index: 1 bit per dimension in RAM, float32 rows read from disk only for candidates.
Chỉ mục vector nhị phân + chấm lại: RAM giữ 1 bit mỗi chiều, chỉ đọc hàng float32 của ứng viên từ đĩa."""
import os
from pathlib import Path

MULTIPLIER = 4   # Binary candidates per wanted hit; 4x kept float32 top-10 at 98% / Số ứng viên nhị phân cho mỗi kết quả; 4 lần giữ 98% top-10 float32.


def paths(folder, name):
    """Binary index and float32 rescore file for a logical graph name such as 'vectors.faiss'.
    Tệp chỉ mục nhị phân và tệp float32 để chấm lại cho tên đồ thị logic như 'vectors.faiss'."""
    stem = Path(name).stem
    return Path(folder) / f"{stem}.binary", Path(folder) / f"{stem}.f32"


def _replace(temporary, target):
    """fsync then atomically swap a finished file into place. / fsync rồi thay tệp đã ghi xong vào vị trí một cách nguyên tử."""
    with open(temporary, "rb+") as stream:
        os.fsync(stream.fileno())
    os.replace(temporary, target)


def write(folder, name, ids, matrix):
    """Write the binary index plus raw float32 rows in the same order as ids (ascending).
    Ghi chỉ mục nhị phân và các hàng float32 thô theo đúng thứ tự ID (tăng dần)."""
    import faiss
    import numpy as np

    ids = np.asarray(ids, dtype=np.int64)
    matrix = np.ascontiguousarray(matrix, dtype="<f4")
    if matrix.ndim != 2 or len(ids) != len(matrix) or not len(ids):
        raise ValueError("Vector thiếu hoặc không đồng nhất kích thước")
    if np.any(np.diff(ids) <= 0):
        raise ValueError("ID vector phải tăng dần")  # Rescore finds rows by binary search / Chấm lại tìm hàng bằng tìm kiếm nhị phân.
    binary, floats = paths(folder, name)
    # Sign bits: positive -> 1. packbits pads to whole bytes. / Bit dấu: dương -> 1; packbits đệm đủ byte.
    index = faiss.IndexBinaryIDMap2(faiss.IndexBinaryFlat(8 * -(-matrix.shape[1] // 8)))
    index.add_with_ids(np.packbits(matrix > 0, axis=1), ids)
    floats_tmp, binary_tmp = floats.with_suffix(".f32tmp"), binary.with_suffix(".bintmp")
    matrix.tofile(floats_tmp)
    _replace(floats_tmp, floats)
    faiss.write_index_binary(index, str(binary_tmp))
    _replace(binary_tmp, binary)
    # Reopen and compare IDs with the source rows. / Mở lại và so ID với dữ liệu nguồn.
    restored = faiss.read_index_binary(str(binary))
    if restored.ntotal != len(ids) or not np.array_equal(faiss.vector_to_array(restored.id_map), ids) \
            or floats.stat().st_size != matrix.nbytes:
        raise RuntimeError("Chỉ mục nhị phân không khớp tập vector")
    # The old HNSW graph of this name is now stale. / Đồ thị HNSW cũ cùng tên giờ đã lỗi thời.
    (Path(folder) / name).unlink(missing_ok=True)
    return len(ids)


class Searcher:
    """Hamming search for candidates, then exact float32 inner product on those rows only.
    Tìm ứng viên theo khoảng cách Hamming, rồi tính tích vô hướng float32 chính xác chỉ trên các hàng đó."""

    def __init__(self, binary, floats):
        import faiss
        self.index = faiss.read_index_binary(str(binary))
        self.ids = faiss.vector_to_array(self.index.id_map)
        self.floats = Path(floats)
        size = self.floats.stat().st_size
        if not self.index.ntotal or size % (4 * self.index.ntotal):
            raise RuntimeError("Tệp float32 không khớp chỉ mục nhị phân")
        self.d = size // (4 * self.index.ntotal)

    def search(self, vector, limit, multiplier=MULTIPLIER):
        """Return (scores, ids) shaped (1, k) like a FAISS float index. / Trả (điểm, ID) dạng (1, k) như chỉ mục FAISS float."""
        import numpy as np

        query = np.asarray(vector, dtype="float32").reshape(1, -1)
        _, found = self.index.search(np.packbits(query > 0, axis=1), min(limit * multiplier, self.index.ntotal))
        found = found[0][found[0] >= 0]
        rows = np.sort(np.searchsorted(self.ids, found))
        row_bytes = 4 * self.d
        # Short-lived handle: no mapped file blocks a later rebuild on Windows. / Mở ngắn: không giữ ánh xạ tệp gây chặn dựng lại trên Windows.
        with self.floats.open("rb") as stream:
            block = np.empty((len(rows), self.d), dtype="<f4")
            for i, row in enumerate(rows):
                stream.seek(int(row) * row_bytes)
                block[i] = np.frombuffer(stream.read(row_bytes), dtype="<f4")
        scores = block @ query[0]
        order = np.argsort(-scores)[:limit]
        return scores[order][None, :], self.ids[rows][order][None, :]
