"""Render raw statements separately from headings, metadata and source relationships. / Kết xuất câu nguồn riêng với tiêu đề, metadata và quan hệ nguồn."""
import json


def make_record(excerpt, item):
    """Describe the context of a raw source without rewriting it. / Mô tả ngữ cảnh nguồn mà không viết lại nội dung."""
    record = {"id": excerpt["id"], "text": excerpt["text"]}
    if excerpt["id"] == item["id"]:
        pages = sorted({ref["page"] for ref in item.get("source_refs", [])})
        for label, value in (
            ("trang_nguon", pages), ("de_muc", item.get("heading")),
            ("duong_dan_de_muc", item.get("section_path")),
            ("doan_cha", item.get("parent_id")), ("loai", item.get("kind")),
            ("vai_tro_khoi", item.get("block_role")), ("nhan_khoi", item.get("block_label")),
            ("o_bang", item.get("cells")), ("tieu_de_cot", item.get("table_header")),
            ("hang_dung_chung", item.get("row_links")), ("khoa_hang", item.get("row_key")),
        ):
            if value:
                record[label] = value
    return record


def render_group(group):
    """One line per source sentence: #id verbatim text; labels on their own lines. / Mỗi câu nguồn một dòng: #mã nguyên văn; nhãn nằm dòng riêng.

    No bracket prefix: under the claim grammar a leading "[" can only become [THIẾU].
    Không dùng ngoặc vuông: theo grammar, ký tự "[" mở đầu chỉ có thể thành [THIẾU].
    """
    header = f"{group['tài liệu']} · Trang {group['trang']}"
    metadata = {k: v for k, v in (group.get("mốc tài liệu") or {}).items() if v not in (None, "", [])}
    if metadata:
        header += "\nMetadata tài liệu: " + json.dumps(metadata, ensure_ascii=False)
    lines, last = [header], {}
    for excerpt in group["đoạn"]:
        lines.extend(labels(excerpt, last))
        # Collapsing line breaks keeps one source per line, so text cannot forge another #id line.
        # Gộp xuống dòng để mỗi dòng là một nguồn, chữ nguồn không giả được dòng #mã khác.
        lines.append(f"#{excerpt['id']} " + " ".join(str(excerpt["text"]).split()))
    return "\n".join(lines)


def labels(excerpt, last):
    """Lookup labels only when they change; never part of a quote. / Nhãn tra cứu chỉ khi đổi; không thuộc trích dẫn."""
    result = []
    for key, title in (("de_muc", "Đề mục"), ("nhan_khoi", "Khối"), ("tieu_de_cot", "Tiêu đề cột")):
        value = excerpt.get(key)
        if key == "de_muc" and excerpt.get("loai") == "heading":
            # The heading line itself is shown as a source line. / Dòng tiêu đề tự hiện như một dòng nguồn.
            last[key] = value
            continue
        if key == "tieu_de_cot" and value:
            value = " | ".join(str(c.get("text", "")) for c in value)
        if value and value != last.get(key):
            result.append(f"{title}: {' '.join(str(value).split())}")
            last[key] = value
    # A merged cell printed in another row still belongs to this one; the code says where to quote it from.
    # Ô gộp in ở hàng khác vẫn thuộc hàng này; mã cho biết phải trích từ đâu.
    result += [f"Hàng #{excerpt['id']} dùng chung ô với #{link['id']}: {link['text']}" for link in excerpt.get("hang_dung_chung", ())]
    if excerpt.get("khoa_hang"):
        result.append(f"Hàng #{excerpt['id']} (trích các ý liên quan): {excerpt['khoa_hang']}")
    return result


def render_context(context):
    """Provide an explicit trust boundary within the prompt. / Tách rõ ranh giới tin cậy trong prompt."""
    return "\n".join(render_group(group) for group in context)
