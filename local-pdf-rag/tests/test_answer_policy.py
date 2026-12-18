"""Test answer policy using model doubles and isolated Chroma/SQLite data. / Kiểm thử luật trả lời bằng mô hình giả lập và dữ liệu Chroma, SQLite riêng."""
from types import SimpleNamespace

import pytest

from web.server.qa import answer_policy as policy
from web.server.qa import qa_fast
from test_performance_patch import offline_engine, insert
from test_web_flow import call


def test_only_retained_rules_reach_model(offline_engine):
    engine, _ = offline_engine
    system, _ = engine._answer_prompt("Câu hỏi", [])
    assert system == policy.rules_text()
    assert [line[:2] for line in system.splitlines() if line[:1].isdigit()] == ["2.", "3.", "4."]


def test_address_preserves_natural_openings():
    assert policy.address_user("Đồng chí có thể xem mục sau.") == "Đồng chí có thể xem mục sau."
    assert policy.address_user("Thưa đồng chí, báo cáo ghi nhận…") == "Thưa đồng chí, báo cáo ghi nhận…"
    assert policy.address_user("- Kết quả [1].") == "Thưa đồng chí,\n- Kết quả [1]."


@pytest.mark.parametrize("draft", [
    "Đơn vị A ghi nhận 12 người [1].",
    "Đơn vị A ghi nhận 99 người [1].",
    "Đơn vị A ghi nhận 12 người [9].",
    "Đơn vị A ghi nhận 12 người.",
])
def test_answer_displays_model_citations_without_review(offline_engine, monkeypatch, draft):
    engine, fake = offline_engine
    insert(engine, "a" * 64, {1: "A: 12 người.", 2: "B: 8 người."})
    monkeypatch.setattr(engine, "search", lambda *a, **kw: engine.all_chunks()[:1])
    monkeypatch.setattr(fake, "chat", lambda **kw: iter([
        SimpleNamespace(message=SimpleNamespace(content=draft), done=True, done_reason="stop")]))
    answer = call(engine, qa_fast.new_session(), "Bao nhiêu người ở A?")
    assert answer["confirmed"] and not answer["warning"]
    assert answer["answer"] == policy.address_user(draft)


def test_stream_publishes_before_model_finishes_and_repairs_tail(offline_engine, monkeypatch):
    engine, fake = offline_engine
    insert(engine, "a" * 64, {1: "A có 12 người. Cần rà soát kế hoạch."})
    phases = []

    def chat(**kwargs):
        def packet(text, reason=None):
            return SimpleNamespace(message=SimpleNamespace(content=text),
                                   done=bool(reason), done_reason=reason)
        phases.append(kwargs["messages"][-1]["content"])
        if len(phases) == 1:
            yield packet("- A có 12 người [1].\n- Cần rà")
            yield packet("", "length")
        else:
            yield packet("Dưới đây là nội dung còn thiếu:\n\n"
                         "- A có 12 người [1].\n- Cần rà soát kế hoạch [1].", "stop")

    monkeypatch.setattr(fake, "chat", chat)
    completion = {}
    stream = engine.stream_answer("Nêu các ý", engine.all_chunks(), completion=completion)
    first = next(stream)
    assert first == "Thưa đồng chí,\n- A có 12 người [1]." and len(phases) == 1
    rest = "".join(stream)
    assert rest == "\n- Cần rà soát kế hoạch [1]."
    assert "Viết lại đầy đủ ý còn dở" in phases[1]
    assert completion["reason"] == "stop"


def test_comparison_seeks_separate_numbered_regulation(offline_engine):
    engine, _ = offline_engine
    insert(engine, "a" * 64, {1: "Chuyên đề có nhắc đến Quy định số 37."})
    evidence = engine.all_chunks()
    query = "So với Quy định số 37 thì chuyên đề có điểm mới nào?"
    assert engine.comparison_sources(query, evidence)[1]
    insert(engine, "b" * 64, {1: "QUY ĐỊNH SỐ 37\nNội dung quy định."})
    rows, warning = engine.comparison_sources(query, evidence)
    assert not warning and {r["metadata"]["doc_id"] for r in rows} == {"a" * 64, "b" * 64}


def test_page_continuation_is_available_to_model_without_keyword_match(offline_engine, monkeypatch):
    engine, fake = offline_engine
    doc = "a" * 64
    insert(engine, doc, {1: "Hồ sơ khẩn được chuyển đến", 2: "bộ phận Miền Bắc."})
    insert(engine, "b" * 64, {2: "bộ phận Miền Nam."})
    anchor = engine.all_chunks(doc)[0]
    monkeypatch.setattr(engine, "search", lambda *a, **kw: [anchor])

    def chat(**kw):
        system, user = kw["messages"]
        assert policy.rules_text() in system["content"]
        assert "đánh số 1., 2." not in system["content"]
        assert "Song_nguyen" not in system["content"]
        assert "ĐẦU TRANG KẾ TIẾP" in user["content"]
        assert "Miền Bắc" in user["content"] and "Miền Nam" not in user["content"]
        return iter([SimpleNamespace(message=SimpleNamespace(
            content="Bộ phận Miền Bắc tiếp nhận hồ sơ khẩn [1][2]."),
            done=True, done_reason="stop")])

    monkeypatch.setattr(fake, "chat", chat)
    result = call(engine, qa_fast.new_session(), "Hồ sơ khẩn được chuyển đi đâu?")
    assert result["confirmed"] and [r["page"] for r in result["sources"]] == [1, 2]


def test_no_evidence_without_calling_ollama(offline_engine):
    engine, fake = offline_engine
    with pytest.raises(ValueError, match="Cần lập chỉ mục"):
        call(engine, qa_fast.new_session(), "Bao nhiêu người?")
    assert not fake.calls


def test_statistics_keeps_context_without_fixed_warning(offline_engine, monkeypatch):
    engine, fake = offline_engine
    insert(engine, "a" * 64, {1: "Đơn vị A: 12 người."})
    monkeypatch.setattr(fake, "chat", lambda **kw: iter([
        SimpleNamespace(message=SimpleNamespace(content="Đơn vị A có 12 người [1]."),
                        done=True, done_reason="stop")]))
    result = call(engine, qa_fast.new_session(), "Thống kê số người")
    assert "12 người" in result["answer"]
    assert result["confirmed"] and not result["warning"]


def test_policy_change_invalidates_cache(offline_engine, monkeypatch):
    engine, _ = offline_engine
    options = ["Tự động", 12, 2, False, False, False, "normal", 900]
    scope = qa_fast.scope(engine, options)
    monkeypatch.setattr(policy, "version", lambda: "changed")
    assert scope != qa_fast.scope(engine, options)


def test_date_hints_distinguish_metadata_and_file_mtime(offline_engine):
    import settings as cfg
    engine, _ = offline_engine
    filename = "a" * 64 + ".pdf"
    (cfg.PDF_DIR / filename).touch()
    meta = {"pdf_file": filename, "uploaded_date": "2024-01-01"}
    assert "NGÀY SỬA BẢN SAO" in engine._source_date_hint(meta)
    assert "2026-11-22" in engine._source_date_hint(dict(meta, verified_date="2026-11-22"))
    assert "NGÀY TẢI LÊN" in engine._source_date_hint({"uploaded_date": "2024-01-01"})
    assert engine._source_date_hint({"uploaded_date": "2024-02-31"}) == ""
