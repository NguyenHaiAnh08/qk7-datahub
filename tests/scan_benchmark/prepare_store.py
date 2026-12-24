"""Build a throw-away ingestion store for the scan benchmark / Dựng kho nạp tạm cho bộ đo tài liệu quét.

  python tests/scan_benchmark/prepare_store.py WORKDIR scan1.pdf scan2.pdf ...

Steps: write a config whose data folder is WORKDIR/data, queue the PDFs, run ingestion. Documents with open cards stay
NEEDS_REVIEW, as in the product. It never touches the project's data/ folder. Cards are answered only when asked:
  --reference FILE.json     a simulated careful person types what the hand-checked reference says (repeatable);
Approving the best-scored reading was removed: the highest score is not verification. --legacy-top-score is only refused.
Các bước: tạo config có thư mục dữ liệu là WORKDIR/data, xếp PDF vào hàng đợi, nạp. Tài liệu còn thẻ giữ nguyên NEEDS_REVIEW
như trong sản phẩm. Không bao giờ đụng tới thư mục data/ của dự án. Chỉ trả lời thẻ khi được yêu cầu:
  --reference TỆP.json      người duyệt mô phỏng gõ đúng theo bản chuẩn chép tay (dùng nhiều lần được);
Đã bỏ cách duyệt theo bản điểm cao nhất: điểm cao nhất không phải là xác minh. --legacy-top-score chỉ còn để từ chối.
"""
import argparse
import json
import subprocess
import sys
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT), str(ROOT / "Luong2_Truy_Van")]


def write_config(workdir):
    """Copy the project config, with absolute paths and the data folder inside WORKDIR. / Sao chép config dự án với đường dẫn tuyệt đối và thư mục dữ liệu trong WORKDIR."""
    source = ROOT / "Luong1_Nap_Tai_Lieu" / "config.json"
    config = json.loads(source.read_text(encoding="utf-8"))
    # tessdata stays relative: the pipeline joins it to the models folder, not to the config folder. / tessdata giữ đường dẫn tương đối: chương trình ghép nó với thư mục models, không phải thư mục config.
    for key in ("models", "tesseract"):
        config[key] = str((source.parent / config[key]).resolve())
    config["data"] = "../data"
    (workdir / "cfg").mkdir(parents=True)
    path = workdir / "cfg" / "config.json"
    path.write_text(json.dumps(config, ensure_ascii=False, indent=1), encoding="utf-8")
    return path


def ingest(config, *args):
    """Run one Luồng 1 command and return its output. `run` exits non-zero when a document waits for review, which is expected here.
    Chạy một lệnh Luồng 1 và trả đầu ra. `run` thoát mã khác 0 khi có tài liệu chờ duyệt, ở đây là điều bình thường."""
    done = subprocess.run([sys.executable, "-X", "utf8", "-B", "-m", "Luong1_Nap_Tai_Lieu", "--config", str(config), *args],
                          cwd=ROOT, capture_output=True, text=True, encoding="utf-8")
    output = done.stdout + done.stderr
    if (done.returncode and args[0] != "run") or " FAILED" in output:
        raise RuntimeError(f"{' '.join(args[:2])} failed: {output[-400:]}")
    return done.stdout


REFUSED = ("Approving cards by the highest score was removed; use --reference or a person. / "
           "Đã bỏ duyệt thẻ theo điểm cao nhất; hãy dùng --reference hoặc người duyệt.")


def accept_machine_readings(workdir):
    """Old name kept only to refuse before anything is opened or written. / Giữ tên cũ chỉ để từ chối trước khi mở hay ghi bất cứ thứ gì."""
    raise RuntimeError(REFUSED)


def references(paths):
    """Reference pages by file hash: {sha: {page: text}}. / Trang chuẩn theo mã băm tệp."""
    found = {}
    for path in paths:
        for sha, pages in json.loads(Path(path).read_text(encoding="utf-8"))["ocr"].items():
            found[sha] = {int(k): v["text"] for k, v in pages.items()}
    return found


def main():
    """Build the throw-away store; refuses a non-empty folder. / Dựng kho tạm; từ chối thư mục không rỗng."""
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("workdir", type=Path)
    p.add_argument("pdfs", nargs="+", type=Path)
    p.add_argument("--reference", type=Path, action="append", default=[])
    p.add_argument("--legacy-top-score", action="store_true", help=argparse.SUPPRESS)
    a = p.parse_args()
    if a.legacy_top_score:
        p.error(REFUSED)
    # A non-empty folder could be a real store; refuse so the project's data/ can never be targeted. / Thư mục không rỗng có thể là kho thật; từ chối để không bao giờ trúng data/ của dự án.
    if a.workdir.exists() and any(a.workdir.iterdir()):
        sys.exit(f"{a.workdir} is not empty; give a new folder / thư mục không rỗng, hãy đưa thư mục mới")
    a.workdir.mkdir(parents=True, exist_ok=True)
    config = write_config(a.workdir.resolve())
    for number, pdf in enumerate(a.pdfs, 1):
        print(ingest(config, "add", str(pdf.resolve()), "--doc", f"{number:02d}-{pdf.stem}", "--acl", "bench").strip())
    ingest(config, "run")
    if a.reference:
        sys.path.insert(0, str(Path(__file__).parent))
        from reference_align import review_all
        truth = references(a.reference)
        print("simulated reviewer (version, new version, cards):", review_all(a.workdir.resolve() / "data", lambda sha, name: truth.get(sha)))
        ingest(config, "run")
    print("config:", config)


if __name__ == "__main__":
    main()
