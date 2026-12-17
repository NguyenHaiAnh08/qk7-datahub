"""Deterministic answers computed from source text before any retrieval: cited passages, their numbers,
and programme-table rows. / Câu trả lời tất định tính từ nguyên văn trước khi truy xuất chung:
vế được dẫn, số trong vế, và hàng bảng chương trình."""
from agenda_rows import agenda_facts
from passage_numbers import number_facts
from passage_quotes import cited_sources, passage_facts  # cited_sources re-exported / dùng lại ở hoi.py


def source_facts(kho, scope, question, rows=None):
    """The first route that answers; [] keeps the general path. / Đường đầu tiên trả lời được; [] thì dùng luồng chung."""
    return (number_facts(kho, scope, question, rows) or passage_facts(kho, scope, question, rows)
            or agenda_facts(kho, scope, question, rows))
