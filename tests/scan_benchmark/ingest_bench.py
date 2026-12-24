"""Time and quality of real ingestion, stage by stage, in a throw-away store.
Thời gian và chất lượng nạp thật theo từng công đoạn, trong kho tạm.

  python tests/scan_benchmark/ingest_bench.py WORKDIR scan.pdf [--reference scan.reference.json] [--code OTHER_TREE]

--review then lets a simulated careful person answer the cards from the reference and ingests to READY; its figures are apart.
--review sau đó cho người duyệt mô phỏng trả lời thẻ theo bản chuẩn và nạp tới READY; số liệu được ghi riêng.
--code runs the same measurement against another checkout, so before and after share one ruler. Nobody approves cards here:
the time stops where a person must look, and the text measured is what the machine kept.
--code chạy cùng phép đo trên một bản mã khác để trước và sau dùng chung một thước. Không ai duyệt thẻ ở đây: thời gian dừng
tại chỗ cần người xem, và văn bản được đo là bản máy đang giữ.
"""
import argparse
import json
import os
import sys
from collections import defaultdict
from contextlib import closing, contextmanager
from pathlib import Path
from threading import Event, Lock, Thread
from time import perf_counter

HERE = Path(__file__).resolve().parent


class Stages:
    """Sum the wall time of every named stage; workers add up. / Cộng thời gian của từng công đoạn; nhiều luồng thì cộng dồn."""

    def __init__(self):
        """Start with empty totals. / Bắt đầu với tổng rỗng."""
        self.seconds, self.calls, self.reports, self.lock = defaultdict(float), defaultdict(int), [], Lock()

    @contextmanager
    def stage(self, label):
        """Time one stage. / Đo một công đoạn."""
        started = perf_counter()
        try:
            yield
        finally:
            with self.lock:
                self.seconds[label] += perf_counter() - started
                self.calls[label] += 1

    def report(self, label, values):
        """Keep what a stage reported. / Giữ nội dung công đoạn báo lại."""
        with self.lock:
            self.reports.append((label, values))


@contextmanager
def peak_memory():
    """Peak RSS of this process and its children, in MB. / RSS đỉnh của tiến trình này và tiến trình con, tính bằng MB."""
    import psutil
    found, stop, me = {"mb": 0}, Event(), psutil.Process()

    def watch():
        """Sample memory until told to stop. / Lấy mẫu bộ nhớ tới khi được báo dừng."""
        while not stop.wait(.5):
            total = 0
            for process in [me, *me.children(recursive=True)]:
                try:
                    total += process.memory_info().rss
                except psutil.Error:
                    pass
            found["mb"] = max(found["mb"], round(total / 1024 ** 2))
    thread = Thread(target=watch, daemon=True)
    thread.start()
    try:
        yield found
    finally:
        stop.set()
        thread.join()


def measure(workdir, pdf, reference, code, review=False, cells=None):
    """Ingest one PDF with the code tree `code`. / Nạp một PDF bằng cây mã `code`."""
    sys.path.insert(0, str(HERE))
    import prepare_store
    import pymupdf
    import ocr_bench
    # After prepare_store, which puts its own tree first. / Sau prepare_store, vì tệp đó đưa cây mã của nó lên đầu.
    sys.path[:0] = [str(code), str(code / "Luong2_Truy_Van")]
    from ingestion_services import flow_metrics
    from Luong1_Nap_Tai_Lieu import __main__ as cli
    assert Path(cli.__file__).resolve().is_relative_to(code), "wrong code tree / sai cây mã"
    config = prepare_store.write_config(workdir)
    os.environ["RAG_FLOW_HISTORY"] = str(workdir / "history.sqlite3")
    stages = Stages()
    flow_metrics.collector, flow_metrics.reporter = stages.stage, stages.report

    def command(*args):
        """Run one real CLI command in this process. / Chạy một lệnh CLI thật trong tiến trình này."""
        sys.argv = ["bench", "--config", str(config), *args]
        try:
            return cli.main()
        except SystemExit as stop:
            return stop.code
    command("add", str(pdf), "--doc", "bench", "--acl", "bench")
    started = perf_counter()
    with peak_memory() as memory:
        command("run")
    seconds = perf_counter() - started
    with closing(ocr_bench.connect(config)) as db:
        row = db.execute("SELECT id,sha,status,error FROM versions ORDER BY id DESC").fetchone()
        records = db.execute("SELECT page,regions,reviews FROM extraction_pages WHERE version=? ORDER BY page", (row["id"],)).fetchall()
        cards = [(r["page"], c) for r in records for c in json.loads(r["reviews"])]
        approved, pending = defaultdict(int), defaultdict(int)
        for _, card in cards:
            if card.get("status") == "APPROVED":
                approved[card.get("auto_policy") or card.get("confirmed_by")] += 1
            elif card.get("status") == "PENDING":
                pending[card.get("code")] += 1
        # Stored pages can be fewer: finished ones leave the checkpoint table. / Số trang trong kho có thể ít hơn: trang xong rời bảng điểm dừng.
        with pymupdf.open(pdf) as document:
            pages = max(1, len(document))
        # What the machine kept before any person looked; answering the cards removes it. / Bản máy giữ trước khi có người xem; trả lời thẻ sẽ làm mất nó.
        before = {}
        for table in ("page_reads", "extraction_pages"):
            for r in db.execute(f"SELECT page,regions FROM {table} WHERE version=? ORDER BY page", (row["id"],)):
                before.setdefault(r["page"], json.loads(r["regions"] or "[]"))
        (workdir / "before_review.json").write_text(json.dumps(before, ensure_ascii=False), encoding="utf-8")
        out = dict(pdf=pdf.name, pages=pages, status=row["status"], seconds=round(seconds, 1), seconds_per_page=round(seconds / pages, 1),
                   peak_rss_mb=memory["mb"], cards=sum(pending.values()), pending=dict(pending), machine_selected=dict(approved),
                   stages={k: dict(seconds=round(v, 1), calls=stages.calls[k]) for k, v in sorted(stages.seconds.items(), key=lambda x: -x[1])},
                   reports=[r for r in stages.reports if r[0] in ("Source targeted retry", "Image re-reading", "Page orientation")])
        if reference:
            references = json.loads(Path(reference).read_text(encoding="utf-8"))["ocr"]
            if row["sha"] not in references:
                raise ValueError("Reference SHA-256 does not match the ingested PDF")
            truth = references[row["sha"]]
            quality = ocr_bench.measure(db, row["id"], {k: v for k, v in truth.items() if int(k) <= pages})
            out.update({k: quality[k] for k in ("cer", "wer", "fields", "missing_pages", "text_source")}, by_page=[(p["page"], p["cer"], p["wer"]) for p in quality["pages"]])
    if review and reference:
        from reference_align import review_all
        pages_text = {int(k): v["text"] for k, v in truth.items()}
        started = perf_counter()
        grid = json.loads(Path(cells).read_text(encoding="utf-8")) if cells else None
        if cells and (not isinstance(grid, dict) or not isinstance(grid.get("pages"), dict)):
            raise ValueError("Expected {sha256, pages} for aligned table labels")
        skipped = []
        answered = review_all(workdir / "data", lambda sha, name: pages_text, cell_reference=grid, skipped=skipped)
        out["simulation"] = dict(table_mode="aligned_cells" if cells else "page_text", skipped_tables=skipped)
        command("run")
        with closing(ocr_bench.connect(config)) as db:
            row = db.execute("SELECT id,status,error FROM versions ORDER BY id DESC").fetchone()
            quality = ocr_bench.measure(db, row["id"], {k: v for k, v in truth.items() if int(k) <= pages})
        out["after_review"] = dict(status=row["status"], error=row["error"], cards_answered=sum(n for *_, n in answered),
                                   seconds_to_ready=round(perf_counter() - started, 1), **{k: quality[k] for k in ("cer", "wer", "fields")})
    return out


def main():
    """Run one measurement and save result.json beside the store. / Chạy một phép đo và lưu result.json cạnh kho."""
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("workdir", type=Path)
    p.add_argument("pdf", type=Path)
    p.add_argument("--reference", type=Path)
    p.add_argument("--review", action="store_true")
    p.add_argument("--cells", type=Path, help='Manually aligned / Đã gióng thủ công: {"sha256":"…","pages":{"1":[["…"]]}}')
    p.add_argument("--code", type=Path, default=HERE.parents[1])
    a = p.parse_args()
    if a.cells and not (a.reference and a.review):
        p.error("--cells requires --reference and --review")
    if a.workdir.exists() and any(a.workdir.iterdir()):
        sys.exit(f"{a.workdir} is not empty / không rỗng")
    a.workdir.mkdir(parents=True, exist_ok=True)
    result = measure(a.workdir.resolve(), a.pdf.resolve(), a.reference, a.code.resolve(), a.review, a.cells)
    text = json.dumps(result, ensure_ascii=False, indent=1)
    (a.workdir / "result.json").write_text(text, encoding="utf-8")
    print(text)


if __name__ == "__main__":
    main()
