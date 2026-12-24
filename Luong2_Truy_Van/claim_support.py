"""Check complete source statements and resolve structured evidence references. / Kiểm tra câu nguồn đầy đủ và xác định tham chiếu bằng chứng có cấu trúc."""
import json
import re
import unicodedata

CLOCK = re.compile(r"\b(\d{1,2})\s*(?:h\s*(\d{2})?|:\s*(\d{2})|giờ(?:\s*(\d{1,2})\s*phút)?)\b", re.I)
DATE = re.compile(r"\b(\d{1,2})\s*(?:[/.-]|tháng)\s*(\d{1,2})\s*(?:[/.-]|năm)\s*(\d{4})\b", re.I)
CLAIM_FORMAT = (
    'Chỉ xuất JSON, mỗi ý một dòng. Trường text là câu văn xuôi trả lời trực tiếp câu hỏi, viết bằng lời của bạn; '
    'quote là câu nguồn đầy đủ chứng minh ý, không phải nội dung hiển thị. '
    'Ví dụ: {"text":"Hồ sơ có hạn nộp vào thứ Hai.","sources":[{"id":42,"quote":"Hạn nộp hồ sơ là thứ Hai."}]}. '
    'Giữ đúng chủ thể, số liệu, đơn vị, phủ định và điều kiện. Không thêm kết luận chưa có nguồn. '
    'Với ảnh, dùng {"id":"IMG","quote":"...","bbox":[0.1,0.2,0.8,0.4]} '
    'với tọa độ tỷ lệ ảnh; text phải khớp nguyên văn ảnh. Nếu không đủ chứng cứ, ghi [THIẾU] trên dòng riêng.'
)
STATEMENTS = re.compile(r"(?<=[.!?…])\s+(?=[A-ZÀ-ỸĐ#•])")
LIST_MARK = re.compile(r"^\s*(?:[-*+•]|\d+[.)]|[a-z][.)])\s+")


# Models type straight quotes for the PDF's curly ones; only typography differs. / Model gõ ngoặc thẳng thay ngoặc cong của PDF; chỉ khác kiểu chữ.
QUOTE_MARKS = "\"'“”„‟″«»‘’‚‛′"
# Models swap single, double and curly quotes freely. / Model dùng lẫn ngoặc đơn, kép và cong.
QUOTES = str.maketrans({c: '"' for c in QUOTE_MARKS})
BRACKETS = re.compile(r'["()\[\]]')


def canonical(text):
    # Keep internal punctuation, minus signs, decimal ordering and Vietnamese diacritics. / Giữ dấu câu bên trong, dấu trừ, thứ tự thập phân và dấu tiếng Việt.
    value = unicodedata.normalize("NFC", text).translate(QUOTES).casefold()
    value = DATE.sub(lambda m: f" {m[3]}-{int(m[2]):02d}-{int(m[1]):02d} ", value)
    value = CLOCK.sub(lambda m: f" {int(m[1]):02d}:{int(m[2] or m[3] or m[4] or 0):02d} ", value)
    value = LIST_MARK.sub("", value, count=1)
    return " ".join(value.split()).strip(" .!?…\"")


def statements(raw):
    # Require a full statement so an exact substring cannot drop a qualification. / Cần nguyên câu để trích đoạn con không làm mất điều kiện.
    chunks = STATEMENTS.split(" ".join(raw.split()))
    return {canonical(text) for text in chunks} | {canonical(raw)}


TERMINAL = (".", "!", "?", "…", ":", ";")


def continues(left, right):
    """A PDF line break inside one sentence. / Ngắt dòng PDF ở giữa một câu."""
    right = right.lstrip(" “\"'(")
    return bool(right) and not left.rstrip().endswith(TERMINAL) and right[0].islower()


def is_supported(body, rows, ids):
    if not ids:
        return False
    body = canonical(body)
    if not body:
        return False
    if len(ids) == 1:
        return body in statements(rows[ids[0]]["raw"])
    # A quote may continue across adjacent chunks of the same version. / Trích dẫn có thể nối qua các đoạn liền nhau trong cùng phiên bản.
    if any(right != left + 1 or rows[left]["version"] != rows[right]["version"]
           or rows[right]["page"] - rows[left]["page"] not in (0, 1)
           for left, right in zip(ids, ids[1:])):
        return False
    for left, right in zip(ids, ids[1:]):
        # A finished clause, or a heading ending in ':' followed by its item, may be quoted on.
        # Mệnh đề đã kết thúc, hoặc tiêu đề kết thúc bằng ':' và ý bên dưới, được trích nối tiếp.
        if rows[left]["raw"].rstrip().endswith(TERMINAL):
            continue
        previous = json.loads(rows[left].get("evidence") or "{}")
        following = json.loads(rows[right].get("evidence") or "{}")
        if continues(rows[left]["raw"], rows[right]["raw"]):
            continue
        if not previous.get("parent_id") or previous.get("parent_id") != following.get("parent_id"):
            return False
    joined = " ".join(rows[cid]["raw"] for cid in ids)
    # A whole sentence inside the joined chunks is also exact. / Một câu trọn vẹn trong các đoạn nối cũng là trích nguyên văn.
    return body == canonical(joined) or body in statements(joined)


def parse_claim(line):
    """Return a checked JSON shape, with source spans supplied as whole quotes. / Trả JSON đã kiểm tra, với vùng nguồn là trích dẫn nguyên vẹn."""
    try:
        try:
            obj = json.loads(line)
        except ValueError:
            obj = truncated_claim(line)
        refs = obj["sources"]
        if isinstance(refs, list):
            # An identical source repeated (e.g. after relabelling) counts once. / Nguồn trùng y hệt (ví dụ sau khi gắn lại mã) chỉ tính một lần.
            refs = obj["sources"] = [ref for index, ref in enumerate(refs) if ref not in refs[:index]]
        if not isinstance(refs, list) or not 1 <= len(refs) <= 8:
            return None
        ids = set()
        for ref in refs:
            if not isinstance(ref,dict): return None
            cid, quote = ref["id"], ref["quote"]
            if isinstance(cid, str) and re.fullmatch(r"S?[0-9]{1,18}", cid):
                cid = ref["id"] = int(cid.removeprefix("S"))
            if not ((type(cid) is int and cid > 0) or cid == "IMG") or cid in ids:
                return None
            if not isinstance(quote, str) or not quote.strip() or len(quote)>12000:
                return None
            ids.add(cid)
        # Extractive backends can leave text generation to the verifier. / Backend trích xuất có thể để bộ kiểm chứng tạo phần chữ trả lời.
        body = obj["text"] if "text" in obj else " ".join(" ".join(ref["quote"].split()) for ref in refs)
        if "text" in obj and isinstance(body, str):
            # A written answer may wrap lines; it is shown as one sentence run. / Câu trả lời tự viết có thể xuống dòng; hiển thị liền một đoạn.
            body = " ".join(body.split())
        if not isinstance(body, str) or not body.strip() or "\n" in body:
            return None
        return body, refs
    except (ValueError, TypeError, KeyError):
        return None


def split_claims(lines):
    """Give each unrelated quote its own claim line. / Tách mỗi trích dẫn không liền nhau thành một dòng ý riêng."""
    result = []
    for line in lines:
        parsed = parse_claim(line) if line.lstrip().startswith("{") else None
        refs = parsed[1] if parsed else []
        extractive = parsed and '"text"' not in line
        if not extractive or len(refs) < 2:
            result.append(line)
            continue
        # Consecutive ids may be one quote continuing across chunks. / ID liên tiếp có thể là một câu nối qua các đoạn.
        runs = [[refs[0]]]
        for ref in refs[1:]:
            previous = runs[-1][-1]["id"]
            if type(previous) is int and ref["id"] == previous + 1:
                runs[-1].append(ref)
            else:
                runs.append([ref])
        if len(runs) == 1:
            result.append(line)
            continue
        result.extend(json.dumps({"sources": run}, ensure_ascii=False) for run in runs)
    return result


BULLET = re.compile(r"[-–+•*]")


def _fold(word):
    """Compare words without diacritics or quote style. / So từ bỏ dấu và kiểu ngoặc."""
    value = unicodedata.normalize("NFD", word.translate(QUOTES).casefold())
    return "".join(c for c in value if not unicodedata.combining(c)).replace("đ", "d")


def statement_span(source, start, end):
    """Widen a span to the whole source statement(s) holding it. / Mở rộng vùng ra trọn câu nguồn chứa nó."""
    stops = [m.end() for m in re.finditer(r"[.!?…]+[\"”’»)\]]*(?=\s)", source)]
    begin = max([e for e in stops if e <= start], default=0)
    finish = min([e for e in stops if e >= end], default=len(source))
    return source[begin:finish].strip()


def snap_span(quote, source):
    """Offsets of a near-verbatim quote inside the source. / Vị trí của trích dẫn gần nguyên văn trong nguồn.

    Tolerates quote-style swaps, skipped list markers and up to 10% diacritic-level word
    changes; any other difference is rejected.
    Chấp nhận đổi kiểu ngoặc, bỏ ký hiệu đầu dòng và tối đa 10% từ khác dấu; khác biệt khác bị từ chối.
    """
    words, wanted = list(re.finditer(r"\S+", source)), quote.split()
    if not wanted:
        return None
    last = len(wanted) - 1
    for i in range(len(words)):
        changed, k = 0, i
        for j, word in enumerate(wanted):
            # Quote marks and brackets are typography wherever they sit, e.g. 'cực.' vs 'cực”.', '2045.' vs '2045].'.
            # Dấu ngoặc chỉ là kiểu chữ dù ở vị trí nào, ví dụ 'cực.' và 'cực”.', '2045.' và '2045].'.
            fits = (lambda a, b: (a := BRACKETS.sub("", a)) == (b := BRACKETS.sub("", b))
                    or (j == 0 and a.endswith(b)) or (j == last and a.startswith(b)))
            # A dropped list marker between joined lines is skipped. / Bỏ qua ký hiệu đầu dòng bị lược khi nối dòng.
            while k < len(words) and j and BULLET.fullmatch(words[k].group()) and not fits(_fold(words[k].group()), _fold(word)):
                k += 1
            if k >= len(words) or not fits(_fold(words[k].group()), _fold(word)):
                break
            # A quote-style swap is free; a diacritic change counts. / Đổi kiểu ngoặc không tính; đổi dấu thì tính.
            changed += not fits(_plain(words[k].group()), _plain(word))
            k += 1
        else:
            if changed <= max(1, len(wanted) // 10):
                return words[i].start(), words[k - 1].end()
    return None


def snap_quote(quote, source):
    """The whole source statement a near-verbatim quote came from; pieces joined by '...' must each be found.
    Trọn câu nguồn mà trích dẫn gần nguyên văn lấy ra; các mảnh nối bằng '...' đều phải tìm thấy."""
    pieces = [piece for piece in re.split(r"\s*(?:\.{3,}|…)\s*", quote) if piece.strip()]
    if len(pieces) > 1 and any(len(piece.split()) < 3 for piece in pieces):
        return None
    spans = [snap_span(piece, source) for piece in pieces]
    if not spans or None in spans:
        return None
    return statement_span(source, min(s[0] for s in spans), max(s[1] for s in spans))


def _plain(word):
    return unicodedata.normalize("NFC", word.translate(QUOTES).casefold())


def rebase_quotes(lines, nearby):
    """Re-cite a quote that runs across neighbouring chunks. / Gán lại nguồn cho trích dẫn chạy qua các đoạn kề nhau.

    nearby(cid) returns {id: raw} for chunks of the same version around cid, in id order.
    """
    result = []
    for line in lines:
        parsed = parse_claim(line) if line.lstrip().startswith("{") else None
        if not parsed:
            result.append(line)
            continue
        # A model-written sentence stays; only its quotes are re-anchored. / Câu model tự viết giữ nguyên; chỉ neo lại trích dẫn.
        written = {"text": parsed[0]} if '"text"' in line else {}
        refs, changed = [], False
        for ref in parsed[1]:
            window = nearby(ref["id"]) if type(ref["id"]) is int else {}
            source = window.get(ref["id"])
            if source is None:
                refs.append(ref)
                continue
            if not exact_quote(ref["quote"], source) or canonical(ref["quote"]) not in statements(source):
                # Partial or slightly retyped quote: cite the whole source statement instead.
                # Trích một vế hoặc gõ lại sai dấu: dẫn trọn câu nguồn thay thế.
                snapped = snap_quote(ref["quote"], source)
                if snapped and snapped != ref["quote"]:
                    refs.append(dict(ref, quote=snapped))
                    changed = True
                    continue
            match = exact_quote(ref["quote"], source)
            if match:
                # Show the source's own characters, e.g. its curly quotes. / Hiện đúng ký tự của nguồn, ví dụ ngoặc cong.
                refs.append(dict(ref, quote=match.group()))
                changed = changed or match.group() != ref["quote"]
                continue
            pieces = (spread(ref["quote"], window, ref["id"]) or by_line(ref["quote"], window)
                      or leading(ref["quote"], window, ref["id"]))
            refs.extend(pieces or [ref])
            changed = changed or bool(pieces)
        result.append(json.dumps(dict(written, sources=refs), ensure_ascii=False) if changed else line)
    return result


def spread(quote, window, cid):
    """Split one quote over the consecutive chunks that contain it. / Chia một trích dẫn theo các đoạn liên tiếp chứa nó."""
    ids = sorted(window)
    for size in (2, 3, 4):
        for start in range(len(ids) - size + 1):
            run = ids[start:start + size]
            if cid not in run or run != list(range(run[0], run[0] + size)):
                continue
            joined, offsets = "", []
            for i in run:
                offsets.append((i, len(joined) + (1 if joined else 0)))
                joined += (" " if joined else "") + window[i]
            match = exact_quote(quote, joined)
            bounds = (match.start(), match.end()) if match else snap_span(quote, joined)
            if not bounds:
                continue
            pieces = []
            for (i, begin), end in zip(offsets, [o for _, o in offsets[1:]] + [len(joined) + 1]):
                lo, hi = max(bounds[0], begin), min(bounds[1], end - 1)
                if joined[lo:hi].strip():
                    pieces.append({"id": i, "quote": joined[lo:hi].strip()})
            return pieces
    return []


def leading(quote, window, cid, least=4):
    """Keep the longest opening part of a quote that the source holds, when the model ran past it or mixed in other text.
    Giữ phần đầu dài nhất của trích dẫn có thật trong nguồn, khi model trích lố hoặc trộn câu khác vào đuôi."""
    run = [cid] if cid in window else []
    while run and run[0] - 1 in window and cid - run[0] < 3:
        run.insert(0, run[0] - 1)
    while run and run[-1] + 1 in window and run[-1] - cid < 3:
        run.append(run[-1] + 1)
    joined = " ".join(window[i] for i in run)
    words = quote.split()
    for n in range(len(words) - 1, least - 1, -1):
        prefix = " ".join(words[:n])
        match = exact_quote(prefix, window.get(cid, ""))
        pieces = [{"id": cid, "quote": match.group()}] if match else spread(prefix, window, cid)
        if not pieces:
            continue
        # Prefer the whole statement so no qualification is cut. / Ưu tiên trọn câu nguồn để không cắt mất điều kiện.
        found = exact_quote(prefix, joined)
        whole = statement_span(joined, found.start(), found.end()) if found else ""
        return (spread(whole, window, cid) if whole and whole != prefix else []) or pieces
    return []


def by_line(quote, window):
    """Cite each line of a multi-line quote to the nearby chunk that holds it, e.g. a signer's title and name.
    Dẫn từng dòng của trích dẫn nhiều dòng về đoạn lân cận chứa dòng đó, ví dụ chức danh và tên người ký."""
    pieces = []
    for text in (part.strip() for part in quote.splitlines()):
        found = next((cid for cid in sorted(window) if text and exact_quote(text, window[cid])), None) if text else None
        if text and found is None:
            return []
        pieces += [{"id": found, "quote": exact_quote(text, window[found]).group()}] if text else []
    return pieces if len(pieces) > 1 else []


def truncated_claim(line):
    """Keep complete quotes of a line cut by the token limit. / Giữ các trích dẫn đã trọn vẹn của dòng bị cắt do hết token."""
    decoder, written = json.JSONDecoder(), {}
    head = line.lstrip()
    if head.startswith('{"text":'):
        # Keep the finished sentence; quotes after it may be cut. / Giữ câu đã viết xong; trích dẫn phía sau có thể bị cắt.
        text, end = decoder.raw_decode(head, re.match(r'\{"text":\s*', head).end())
        written, line = {"text": text}, head[end:]
        if not line.lstrip(" ,").startswith('"sources":'):
            raise ValueError("NOT_A_CLAIM")
        line = "{" + line.lstrip(" ,")
    start = line.find("[")
    if not line.lstrip().startswith('{"sources":') or start < 0:
        raise ValueError("NOT_A_CLAIM")
    refs, position = [], start + 1
    while True:
        position = line.find("{", position)
        if position < 0:
            break
        try:
            ref, position = decoder.raw_decode(line, position)
        except ValueError:
            break
        refs.append(ref)
    if not refs:
        raise ValueError("NO_COMPLETE_QUOTE")
    return dict(written, sources=refs)


def exact_quote(quote, source):
    # Only whitespace may differ from the selected source span. / Chỉ cho phép khác khoảng trắng so với vùng nguồn đã chọn.
    if not quote.strip(): return None
    marks = "[" + re.escape(QUOTE_MARKS) + "]"
    pattern = r"\s+".join("".join(marks if c in QUOTE_MARKS else re.escape(c) for c in word) for word in quote.split())
    return re.search(r"(?<!\w)" + pattern + r"(?!\w)", source)


def resolve_span(ref, row):
    """Resolve a quote to an actual version and half-open offset / Kiểm phiên bản và offset thật."""
    if 'version' in ref and (type(ref['version']) is not int or ref['version']!=row['version']):
        return None
    if 'start' in ref or 'end' in ref:
        start,end=ref.get('start'),ref.get('end')
        if type(start) is not int or type(end) is not int or not 0<=start<end<=len(row['raw']):
            return None
        if ' '.join(row['raw'][start:end].split())!=' '.join(ref['quote'].split()):
            return None
        return start,end
    match=exact_quote(ref['quote'],row['raw'])
    return match.span() if match else None
