"""Measure production chunks and the CLI on an isolated copy of the indexed samples. / Đo đoạn sản xuất và CLI trên bản sao chỉ mục mẫu cách ly."""
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import sqlite3
from statistics import quantiles
import subprocess
import sys
from time import perf_counter
from types import SimpleNamespace

import pytest

from test_flow2 import CASES, ROOT, SAMPLES, words
from kho import Kho


@pytest.mark.skipif(not os.getenv("RAG_INDEXED_SAMPLES"), reason="Requires an ingested copy of the nine sample PDFs")
def test_production_chunks_and_cli(tmp_path):
    """Compare page and verbatim-answer hits, then verify a real CLI citation. / So mức tìm đúng trang/đáp án nguyên văn, rồi kiểm tra dẫn nguồn CLI thật."""
    # SQLite backup captures the WAL and leaves the actual index and chat history untouched. / SQLite backup lấy cả WAL, giữ nguyên chỉ mục và lịch sử hội thoại thật.
    source = Path(os.environ["RAG_INDEXED_SAMPLES"]).resolve()
    with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as original:
        with closing(sqlite3.connect(tmp_path / "index.sqlite3")) as copy:
            original.backup(copy)
    config = tmp_path / "config.json"
    original_config = json.loads((ROOT / "Luong1_Nap_Tai_Lieu/config.json").read_text(encoding="utf-8"))
    config.write_text(json.dumps(dict(original_config, data=".", models=str(ROOT.parent / "models"))))
    args = SimpleNamespace(acl=["noi-bo"], doc=None, date=None, number=None)
    store = Kho(config, args)
    with closing(store.db):
        visible = store.scope()
        scope = {}
        for name in {case["file"] for case in CASES}:
            with (SAMPLES / name).open("rb") as stream:
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
            matches = [row for row in visible.values() if row["name"] == name and row["sha"] == digest]
            assert len(matches) == 1, name
            scope[matches[0]["id"]] = matches[0]
        hits = phrases = 0
        times = []
        for case in CASES:
            start = perf_counter()
            rows = store.lexical(case["question"], scope, 8)
            times.append(1000 * (perf_counter() - start))
            gold = [r for r in rows if scope[r["version"]]["name"] == case["file"] and r["page"] == int(case["page"])]
            hits += bool(gold)
            phrases += any(words(case["expected"]) in words(r["raw"]) for r in gold)
        print(f"Indexed samples n={len(CASES)} page_hits={hits} exact_answer_chunks={phrases} "
              f"P95={quantiles(times, n=20, method='inclusive')[-1]:.2f}ms")
        assert hits >= len(CASES) // 2
        doc = next(r["doc"] for r in scope.values() if r["name"] == "QD6256BQP.pdf")
    question = "Theo Điều 4, quyết định có hiệu lực kể từ khi nào?"
    run = subprocess.run([sys.executable, str(ROOT / "Luong2_Truy_Van/hoi.py"), question,
                          "--config", str(config), "--doc", doc, "--acl", "noi-bo"],
                         capture_output=True, encoding="utf-8", timeout=120, check=True,
                         env=dict(os.environ, PYTHONIOENCODING="utf-8", RAG_FLOW_HISTORY=str(tmp_path / "history.db")))
    assert "có hiệu lực kể từ ngày ký ban hành." in run.stdout
    assert "QD6256BQP.pdf" in run.stdout and "trang 1 · đoạn" in run.stdout
