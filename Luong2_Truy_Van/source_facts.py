"""Deterministic answers computed from source text before any retrieval: cited passages, their numbers, numbered
items, programme-table rows and labelled lists. / Câu trả lời tất định tính từ nguyên văn trước khi truy xuất chung:
vế được dẫn, số trong vế, giờ của mục có số, hàng bảng chương trình và danh sách dưới trường có nhãn."""
from agenda_items import item_facts
from agenda_rows import agenda_facts
from field_lists import field_facts
from passage_numbers import number_facts
from passage_quotes import cited_sources, passage_facts  # cited_sources re-exported / dùng lại ở hoi.py


def source_facts(kho, scope, question, rows=None):
    """The first route that answers; [] keeps the general path. / Đường đầu tiên trả lời được; [] thì dùng luồng chung."""
    return (number_facts(kho, scope, question, rows) or item_facts(kho, scope, question, rows)
            or passage_facts(kho, scope, question, rows) or agenda_facts(kho, scope, question, rows)
            or field_facts(kho, scope, question, rows))
