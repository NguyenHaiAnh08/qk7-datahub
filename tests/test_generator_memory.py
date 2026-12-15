"""Generator memory admission and GPU offload. / Kiểm tra RAM và phần đẩy lên GPU của model sinh câu."""


def test_gpu_layers_fit_vram_when_supported(monkeypatch):
    from model_services import llama_runtime
    monkeypatch.setattr(llama_runtime, "help_output", lambda exe, rev: "-fit, --fit [on|off]")
    assert llama_runtime.gpu_layers("light", "x", 1) == "auto"
    assert llama_runtime.gpu_layers("balanced", "x", 1) == "auto"
    assert llama_runtime.gpu_layers("cpu", "x", 1) == "0"


def test_gpu_layers_legacy_build(monkeypatch):
    from model_services import llama_runtime
    monkeypatch.setattr(llama_runtime, "help_output", lambda exe, rev: "")
    assert llama_runtime.gpu_layers("light", "x", 1) == "0"
    assert llama_runtime.gpu_layers("balanced", "x", 1) == "99"


def test_ram_needed_counts_only_cpu_layers(monkeypatch, tmp_path):
    from model_services import llama_runtime
    model = tmp_path / "m.gguf"
    with model.open("wb") as stream:
        stream.truncate(3 * 1024**3)
    monkeypatch.setattr(llama_runtime, "free_vram_mib", lambda: 2560)
    gib = 1024**3
    # CPU: half of the file-mapped weights plus 1 GiB. / CPU: nửa trọng số ánh xạ từ tệp cộng 1 GiB.
    assert llama_runtime.ram_needed(model, "cpu") == 2.5 * gib
    # 2 GiB of the 3 GiB model fits in VRAM after the 512 MiB margin. / 2 GiB vừa VRAM sau khi chừa 512 MiB.
    assert llama_runtime.ram_needed(model, "light") == 2 * gib
    monkeypatch.setattr(llama_runtime, "free_vram_mib", lambda: None)
    assert llama_runtime.ram_needed(model, "light") == 4 * gib


def _claims():
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "Luong2_Truy_Van"))
    import claim_support
    return claim_support


def test_truncated_line_keeps_complete_quotes():
    """A cut-off answer keeps finished quotes. / Dòng bị cắt vẫn giữ trích dẫn đã trọn vẹn."""
    cs = _claims()
    line = '{"sources": [{"id": 8,"quote": "Câu một."}, {"id": 92,"quote": "Câu hai."}, {"id": 95,"quote": "Câu ba bị'
    body, refs = cs.parse_claim(line)
    assert [r["id"] for r in refs] == [8, 92] and body == "Câu một. Câu hai."
    assert cs.parse_claim('{"sources": [{"id": 8,"quote": "Câu') is None


def test_unrelated_quotes_become_separate_claims():
    """Non-adjacent sources are verified one by one. / Nguồn không liền nhau được kiểm từng cái."""
    import json
    cs = _claims()
    mixed = '{"sources": [{"id": 8,"quote": "A."}, {"id": 92,"quote": "B."}]}'
    joined = '{"sources": [{"id": 8,"quote": "A"}, {"id": 9,"quote": "tiếp."}]}'
    written = '{"text": "A và B.", "sources": [{"id": 8,"quote": "A."}, {"id": 92,"quote": "B."}]}'
    out = cs.split_claims([mixed, joined, written, "[THIẾU]"])
    assert [json.loads(x)["sources"][0]["id"] for x in out[:2]] == [8, 92]
    assert out[2:] == [joined, written, "[THIẾU]"]
