"""Publish-time review of an answer's cited passages (confidence gate, then on-demand re-reading).
Rà soát ở bước công bố các đoạn được dẫn của câu trả lời (cổng tin cậy, rồi đọc lại khi cần).

RAG_EVIDENCE_GATE: off = skip; observe = only report; warn (default) = re-read doubtful OCR passages and add a notice.
RAG_EVIDENCE_GATE: off = bỏ qua; observe = chỉ ghi nhận; warn (mặc định) = đọc lại đoạn OCR đáng ngờ và thêm lưu ý.
"""
from time import perf_counter

import escalation
import evidence_confidence as gate
import source_recheck as recheck_module


def notice(result):
    """One Vietnamese sentence telling the user what the re-reading found. / Một câu cho người dùng biết kết quả đọc lại."""
    where = f"trang {result.page}"
    if result.status == recheck_module.DIFFERENT:
        return (f"Lưu ý: chữ quét ở {where} đọc lại cho kết quả khác ({result.reading.strip()[:160]}). "
                "Đồng chí vui lòng đối chiếu bản gốc trước khi dùng số liệu này.")
    return f"Lưu ý: số liệu ở {where} lấy từ bản quét và chưa kiểm chứng được. Đồng chí nên đối chiếu bản gốc."


def review(output, ids, rows, scope, history, config, models, report, *, level=escalation.BELOW):
    """Return `output` plus notices for doubtful cited passages; report the verdicts. / Trả `output` kèm lưu ý cho đoạn đáng ngờ; ghi nhận kết luận."""
    if gate.mode() == "off" or not ids or not rows:
        return output
    verdicts = gate.assess(rows, ids)
    decision = escalation.decide(verdicts, mode=gate.mode(), base=level)
    doubtful = decision.ids
    results, started = [], perf_counter()
    if decision.level == escalation.L3:
        from dev_mode.stage_models import load as load_model_config

        results = recheck_module.recheck(history, [rows[cid] for cid in doubtful], scope, load_model_config(config), models)
    notes = [notice(r) for r in results if r.status != recheck_module.MATCH]
    report("Độ tin cậy nguồn", {"Mức xử lý": decision.level, "Lý do": decision.reason, "Mức": gate.worst(verdicts), "Đoạn đáng ngờ": {cid: verdicts[cid].reason for cid in doubtful},
                                 "Đọc lại": {r.chunk_id: r.status for r in results},
                                 "Thời gian đọc lại (giây)": perf_counter() - started if results else 0,
                                 # A failed re-reading never hides the doubt: the answer carries an unverified notice.
                                 # Đọc lại thất bại không che nghi ngờ: câu trả lời kèm lưu ý chưa kiểm chứng.
                                 "Khi thất bại": "cảnh báo chưa kiểm chứng" if decision.level == escalation.L3 else ""})
    return [*output, *notes]
