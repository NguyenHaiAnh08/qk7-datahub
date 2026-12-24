"""Shared search and embedding context. / Ngữ cảnh chung cho tìm kiếm và embedding."""


def structure(p):
    """Copy structural keys only. / Chỉ sao chép các khóa cấu trúc."""
    return {k:p[k] for k in ('document_title','section_id','parent_section_id','table_caption') if p.get(k)}


PASSAGE_BYTES=384*3


def contextual(body,evidence,*,budget=None):
    """Prefix once, leaving quotations unchanged. / Thêm ngữ cảnh một lần, giữ nguyên trích dẫn."""
    path=evidence.get('section_path') or [evidence.get('heading')]
    parts=[evidence.get('document_title'),*path,evidence.get('table_caption')]
    labels=list(dict.fromkeys(s for s in parts if s and not body.startswith(s)))
    # Remove broad hints first. Full paths remain in evidence.
    # Bỏ gợi ý rộng trước, đường dẫn đầy đủ vẫn còn trong bằng chứng.
    if budget is not None:
        available=budget-len(body.encode('utf-8'))
        while labels and len((' > '.join(labels)+'\n').encode('utf-8'))>available:
            labels.pop(0)
    prefix=' > '.join(labels)
    return prefix+'\n'+body if prefix else body


def dense_text(text):
    """Shorten nested search hints only for encoding. / Chỉ rút gọn gợi ý nhiều cấp khi mã hóa."""
    path, separator, body = text.partition("\n")
    if not separator or " > " not in path or len(path) <= 64:
        return text
    # Keep the nearest heading, never cut the body. / Giữ mục gần nhất, không cắt thân bài.
    leaf = path.rsplit(" > ", 1)[1]
    if len(leaf) > 64:
        leaf = leaf[:65].rsplit(" ", 1)[0]
    return leaf + separator + body


def bounded_spans(text,spans,paragraph):
    """Split at words with source offsets intact. / Chia ở ranh giới từ, giữ offset nguồn."""
    prefix=contextual('',paragraph)
    budget=max(PASSAGE_BYTES//2,PASSAGE_BYTES-len(prefix.encode('utf-8')))
    for start,end in spans:
        if paragraph['kind']=='heading' and len(text[start:end].encode('utf-8'))<=PASSAGE_BYTES:
            yield start,end
            continue
        cursor=start
        while cursor<end:
            # A codepoint is at least one byte. / Mỗi ký tự cần ít nhất một byte.
            segment=text[cursor:min(end,cursor+2*budget)].encode('utf-8')
            # Balance the last two parts instead of stranding a few words.
            # Cân hai phần cuối để tránh tách riêng vài từ cuối câu.
            take=len(segment)//2 if budget<len(segment)<budget+budget//4 else budget
            cut=cursor+len(segment[:take].decode('utf-8','ignore'))
            if cut<end and not text[cut].isspace():
                boundary=text.rfind(' ',cursor,cut)
                if boundary>cursor: cut=boundary
            yield cursor,cut
            cursor=cut
            while cursor<end and text[cursor].isspace(): cursor+=1
