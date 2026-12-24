"""Experimental LLM source check / Kiểm tra nguồn bằng LLM (thử nghiệm)."""
import json
from pathlib import Path

from Luong1_Nap_Tai_Lieu.llm_source_review import decide, review_page
from Luong1_Nap_Tai_Lieu.source_fusion import candidate, fuse_candidates

CONFIG = Path(__file__).resolve().parents[1] / "Luong1_Nap_Tai_Lieu" / "config.json"


def card(*texts):
    """One pending card with competing readings / Một thẻ chờ có các bản đọc khác nhau."""
    box = [.1, .1, .9, .2]
    items = [candidate(dict(text=t, box=box, score=.9 - i * .1), ("primary", "layout", "vl")[i], 1)
             for i, t in enumerate(texts)]
    regions, reviews = fuse_candidates(items, "SCAN")
    assert [r["status"] for r in reviews] == ["PENDING"]
    return regions, reviews


def test_decide_accepts_only_safe_exact_picks():
    texts = ["- Cổng TTĐT BQP;", "- Công TTĐT BQP;"]
    assert decide({"text": " - Cổng  TTĐT BQP; ", "certain": True}, texts) == "- Cổng TTĐT BQP;"
    assert decide({"text": "- Cổng TTĐT BQP;", "certain": False}, texts) is None
    # A rewrite no reader produced is never accepted. / Bản viết lại không có trong bản đọc thì không nhận.
    assert decide({"text": "- Cổng thông tin BQP;", "certain": True}, texts) is None
    # Digits disagree: the model cannot see the image. / Lệch chữ số: model không nhìn thấy ảnh.
    assert decide({"text": "Số 42/QĐ", "certain": True}, ["Số 42/QĐ", "Số 47/QĐ"]) is None
    # Suspiciously short pick. / Bản chọn ngắn bất thường.
    assert decide({"text": "TRƯỞNG", "certain": True}, ["TRƯỞNG", "TUQ. BỘ TRƯỞNG"]) is None
    assert decide({"text": "KẾ HOẠCH M4 - .^", "certain": True}, ["KẾ HOẠCH M4 - .^", "KẾ HOẠCH M4"]) is None
    assert decide({"text": "(Í)...... ngày 29 tháng 7", "certain": True}, ["(Í)...... ngày 29 tháng 7"]) is None
    assert decide(None, texts) is None


def test_text_only_model_suggests_but_never_settles():
    regions, reviews = card("Ban Chấp hành Trung ương Đảng", "Ban Chắp hành Trung ương Đảng")
    asked = []

    def ask(system, user):
        asked.append(user)
        return {"text": "Ban Chấp hành Trung ương Đảng", "certain": True}

    before = regions[0]["text"]
    review_page(regions, reviews, 1, ask=ask)
    assert "1. Ban Chấp hành" in asked[0]
    # It never saw the image, so its answer is only a hint on the card. / Model không nhìn ảnh nên câu trả lời chỉ là gợi ý trên thẻ.
    assert reviews[0]["status"] == "PENDING" and "confirmed_by" not in reviews[0]
    assert reviews[0]["machine_suggestion"]["text"] == "Ban Chấp hành Trung ương Đảng" and regions[0]["text"] == before


def test_review_page_leaves_doubtful_cards_and_stops_without_model():
    from language_core.llm_client import ModelUnavailable
    regions, reviews = card("Ban Chấp hành Trung ương Đảng", "Ban Chắp hành Trung ương Đảng")
    assert review_page(regions, reviews, 1, ask=lambda s, u: {"text": "Ban Chấp hành Trung ương Đảng",
                                                              "certain": False}) == 0
    assert reviews[0]["status"] == "PENDING"

    def down(system, user):
        raise ModelUnavailable("off")

    assert review_page(regions, reviews, 1, ask=down) == 0
    assert reviews[0]["status"] == "PENDING"


def test_dev_option_is_off_by_default_and_keeps_runs():
    from dev_mode.stage_models import apply
    from Luong1_Nap_Tai_Lieu.ingestion_state import signature

    base = json.loads(CONFIG.read_text(encoding="utf-8"))
    off, on = apply(base, {}), apply(base, {"verify": "llm"})
    assert off["llm_source_review"] is False and on["llm_source_review"] is True
    # Toggling it does not restart documents in progress. / Bật/tắt không làm chạy lại tài liệu đang nạp.
    assert signature(off) == signature(on)


def test_verifier_shares_the_4b_answer_server_and_2b_is_retired(tmp_path, monkeypatch):
    """Verification reuses the 4B answer server (two slots, one copy in RAM); the old 2B is not offered.
    Xác minh dùng lại server 4B trả lời (hai suất, một bản trong RAM); model 2B cũ không còn được đưa ra."""
    from contextlib import contextmanager
    from model_services import llama_runtime
    from runtime_support import threads
    import language_core.llm_client as client

    for name in ("qwen3.5-4b-Q4_K_M.gguf", "qwen3.5-2b-Q4_K_M.gguf"):
        (tmp_path / "gguf").mkdir(exist_ok=True)
        (tmp_path / "gguf" / name).write_bytes(b"GGUF" + b"\0" * 64)
    server = tmp_path / "llama-server.exe"
    server.write_bytes(b"MZ")
    commands = []

    @contextmanager
    def fake_launch(command, url, client_, stderr, env=None):
        commands.append(command)
        yield url

    monkeypatch.setattr(llama_runtime, "launch_process", fake_launch)
    monkeypatch.setattr(llama_runtime, "help_output", lambda exe, rev: "")
    monkeypatch.setattr(llama_runtime, "server_executable", lambda root: server)
    monkeypatch.setattr(threads, "llama_threads", lambda physical=None: 4)
    monkeypatch.setattr(llama_runtime, "ram_needed", lambda model, profile: 0)
    assert llama_runtime.VERIFIER_MODEL == "qwen3.5/4b"
    assert "qwen3.5/2b" not in llama_runtime.model_labels(tmp_path)
    monkeypatch.setattr(client, "MODELS_DIR", tmp_path)
    monkeypatch.setattr(client, "_STANDALONE", {})
    monkeypatch.setattr("model_services.model_client.available", lambda: False)
    client._endpoint(client.VERIFIER, 30)
    healthy = type("Client", (), {"get": lambda self, url, timeout: type("R", (), {"is_success": True})(),
                                  "close": lambda self: None})()
    client._STANDALONE["generator"].client = healthy  # The fake server answers health checks. / Server giả trả lời kiểm tra sức khỏe.
    client._endpoint("auto", 30)
    # One launch only: the answer reuses the server the verifier started. / Chỉ khởi động một lần: trả lời dùng lại server xác minh đã mở.
    assert len(commands) == 1
    value = lambda flag: commands[0][commands[0].index(flag) + 1]
    assert "qwen3.5-4b" in value("-m") and value("-np") == "2"
    client._STANDALONE["generator"].close()


def test_review_uses_verifier_model(monkeypatch):
    from Luong1_Nap_Tai_Lieu import llm_source_review
    import language_core.llm_client as client

    sent = []
    monkeypatch.setattr(client, "request_model", lambda endpoint, payload, timeout=8:
                        sent.append(payload["model"]) or {"response": '{"text": "x", "certain": false}'})
    llm_source_review.ask_model("s", "u")
    assert sent == ["verifier"]
