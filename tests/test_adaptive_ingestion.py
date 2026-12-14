"""Adaptive ingestion: CPU slots, device choice, layout and V5 gating. / Nạp tài liệu thích ứng: suất CPU, chọn thiết bị, bố cục và V5."""
from types import SimpleNamespace

import pytest


def _cpu(monkeypatch, physical=8):
    import psutil
    monkeypatch.setattr(psutil, "cpu_count", lambda logical=True: physical*2 if logical else physical)
    monkeypatch.setattr(psutil, "Process", lambda: SimpleNamespace(cpu_affinity=lambda: list(range(physical*2))))


def test_model_slots_follow_active_documents(monkeypatch):
    from runtime_support.threads import cpu_budget
    _cpu(monkeypatch)
    budget = cpu_budget({"model_cpu_threads": 6, "global_page_workers": 2, "active_documents": 3})
    assert budget["cpu_model_slots"] == 2 and budget["intra_op"] == 3
    assert budget["intra_op"]*budget["cpu_model_slots"]+budget["reserved_extraction_workers"] <= 8


def test_explicit_and_single_document_slots(monkeypatch):
    from runtime_support.threads import cpu_budget
    _cpu(monkeypatch)
    assert cpu_budget({"model_cpu_threads": 6, "global_page_workers": 2, "active_documents": 1})["cpu_model_slots"] == 1
    explicit = cpu_budget({"model_cpu_threads": 6, "global_page_workers": 2, "cpu_model_slots": 3})
    assert explicit["cpu_model_slots"] == 3 and explicit["intra_op"] == 2


def test_low_end_cpu_keeps_one_core_per_slot(monkeypatch):
    from runtime_support.threads import cpu_budget
    _cpu(monkeypatch, physical=2)
    budget = cpu_budget({"global_page_workers": 2, "active_documents": 3})
    assert budget["cpu_model_slots"] == 1 and budget["intra_op"] == 1


def test_embedding_device_hysteresis(monkeypatch):
    from model_services import ollama_local
    readings = iter([2000, 900, 400, 1000])
    monkeypatch.setattr(ollama_local, "free_vram_mib", lambda: next(readings))
    monkeypatch.setattr(ollama_local, "loaded_on_gpu", lambda model: None)
    monkeypatch.setattr(ollama_local, "GPU_RECHECK_SECONDS", 0)
    monkeypatch.setitem(ollama_local._DEVICE, "gpu", False)
    monkeypatch.setitem(ollama_local._DEVICE, "checked", 0.0)
    assert ollama_local.embedding_options("auto") is None          # 2000 MiB free: enter GPU
    assert ollama_local.embedding_options("auto") is None          # own weights resident: stay
    assert ollama_local.embedding_options("auto") == {"num_gpu": 0}  # real pressure: leave
    assert ollama_local.embedding_options("auto") == {"num_gpu": 0}  # below enter threshold: stay on CPU
    assert ollama_local.embedding_options("off") == {"num_gpu": 0}
    assert ollama_local.embedding_options("on") is None


def test_resident_placement_is_shared_across_processes(monkeypatch):
    from model_services import ollama_local
    monkeypatch.setattr(ollama_local, "GPU_RECHECK_SECONDS", 0)
    monkeypatch.setitem(ollama_local._DEVICE, "gpu", False)
    monkeypatch.setitem(ollama_local._DEVICE, "checked", 0.0)
    # Another worker loaded the model on GPU; free VRAM fell below the enter threshold. / Worker khác đã nạp model lên GPU; VRAM trống thấp hơn ngưỡng vào.
    monkeypatch.setattr(ollama_local, "free_vram_mib", lambda: 900)
    monkeypatch.setattr(ollama_local, "loaded_on_gpu", lambda model: True)
    assert ollama_local.embedding_options("auto", "qwen3-embedding:0.6b") is None
    monkeypatch.setattr(ollama_local, "loaded_on_gpu", lambda model: False)
    assert ollama_local.embedding_options("auto", "qwen3-embedding:0.6b") == {"num_gpu": 0}


def test_embedding_without_nvidia_uses_cpu(monkeypatch):
    from model_services import ollama_local
    monkeypatch.setattr(ollama_local, "free_vram_mib", lambda: None)
    monkeypatch.setitem(ollama_local._DEVICE, "checked", 0.0)
    monkeypatch.setitem(ollama_local._DEVICE, "gpu", True)
    assert ollama_local.embedding_options("auto") == {"num_gpu": 0}


def _line(x0, y, x1):
    return {"box": [x0, y, x1, y+.015]}


def test_header_and_signature_pairs_are_not_body_columns():
    from Luong1_Nap_Tai_Lieu.page_extract import body_columns
    header = [(_line(.1, .06, .45), _line(.55, .06, .9)), (_line(.1, .1, .3), _line(.55, .1, .9))]
    signature = [(_line(.1, .82, .3), _line(.6, .82, .9)), (_line(.1, .85, .3), _line(.6, .85, .9))]
    assert not body_columns(header) and not body_columns(header+signature)
    body = [(_line(.1, y, .45), _line(.55, y, .9)) for y in (.3, .4, .5, .6)]
    assert body_columns(header+body)


def _table(rows):
    return SimpleNamespace(row_count=len(rows), col_count=len(rows[0]), extract=lambda: rows)


def test_framed_text_is_not_a_data_table():
    from Luong1_Nap_Tai_Lieu.page_extract import structured_table
    framed = [["Quan điểm thứ hai", ""], ["", "- Việt Nam phải có"], ["", "- tiếp tục"], ["Ý ba", ""]]
    assert not structured_table(_table(framed))
    assert structured_table(_table([["Thời gian", "Nội dung", "Thực hiện"], ["8h", "Khai mạc", "Ban"]]))
    assert structured_table(_table([["Chỉ tiêu", "Giá trị"], ["Diện tích", "12 ha"], ["Dân số", "300"]]))
    assert not structured_table(_table([["Một ô"], ["Khung"]]))


def _paragraph(key, origin, score=1.0):
    return {"id": key, "kind": "paragraph", "text": "Người sử dụng đất của của mình.", "source_refs": [],
            "regions": [{"origin": origin, "score": score}]}


@pytest.mark.parametrize("scope,expected", [("ocr", ["scan"]), ("all", ["native", "scan"])])
def test_missing_word_llm_reads_only_recognized_text(monkeypatch, scope, expected):
    from language_core import review_pipeline
    config = {"processing_profile": "balanced",
              "language_review": {"mode": "auto", "spelling_model": "protonx", "missing_model": "ollama",
                                  "grammar_model": "qwen3.5:4b", "llm_scope": scope}}
    review = review_pipeline.LanguageReview(config, ".", dictionary=((), ()))
    calls = []
    def run(parts, model, *, missing_only=False, **_):
        calls.append((model, missing_only, sorted(p.location for p in parts)))
        return []
    monkeypatch.setattr(review, "_run", run)
    monkeypatch.setattr(review_pipeline, "needs_review", lambda *_: True)
    review.scanner.last_review_degraded = False
    review.review([_paragraph("native", "native"), _paragraph("scan", "primary", .7)])
    assert ("protonx", False, ["native", "scan"]) in calls
    assert ("qwen3.5:4b", True, expected) in calls


def test_unload_releases_resident_embedding_model(monkeypatch):
    """Low RAM before generation evicts the Ollama encoder. / Thiếu RAM trước khi sinh câu thì nhả encoder Ollama."""
    from model_services import ollama_local
    sent = []
    monkeypatch.setattr(ollama_local.httpx, "post", lambda url, json, **kw: sent.append((url, json)))
    ollama_local.unload("qwen3-embedding:0.6b")
    assert sent and sent[0][0].endswith("/api/generate")
    assert sent[0][1] == {"model": "qwen3-embedding:0.6b", "keep_alive": 0}
