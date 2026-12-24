"""Names a question or a cited passage gives: bodies, proper names, document numbers. Split from query_plan so each
module stays small; query_plan uses them to tell the asked subject from a sibling one.
Tên mà câu hỏi hoặc đoạn được dẫn nêu: cơ quan, tên riêng, số hiệu văn bản. Tách khỏi query_plan cho mỗi mô-đun gọn;
query_plan dùng chúng để phân biệt chủ thể được hỏi với chủ thể cùng loại khác."""
import re

from query_helpers import document_words

# Offices held by one person; an office alone answers "who" (Bộ trưởng Bộ Công an), but not inside a body's
# name (Ban Bí thư).
# Chức danh của một người; chỉ nêu chức danh cũng trả lời được "ai" (Bộ trưởng Bộ Công an), trừ khi nằm trong tên
# cơ quan (Ban Bí thư).
TITLE = re.compile(r"\b(?:bo truong|thu truong|chu tich|pho chu tich|thu tuong|pho thu tuong|tong bi thu|bi thu"
                   r"|pho bi thu|uy vien|truong ban|pho truong ban|giam doc|pho giam doc|tong cuc truong|cuc truong"
                   r"|chanh van phong|dai tuong|thuong tuong|trung tuong|thieu tuong|dai ta|chu nhiem|vien truong)\b")
# A capitalised run names a body when it opens with a word that only ever heads a body (Bộ, Ban, Cục), with a
# two-word body noun (Ngân hàng, Văn phòng, Trung tâm), or holds an abbreviation (UBND, TP). A word that can also be
# a surname (Ngân, Văn, Trung) heads a body only through such a pair, so "Ngân Thị Hoa" stays a person.
# Cụm viết hoa là tên cơ quan khi mở bằng từ chỉ dùng cho cơ quan (Bộ, Ban, Cục), bằng danh từ cơ quan hai chữ
# (Ngân hàng, Văn phòng, Trung tâm), hoặc chứa chữ viết tắt (UBND, TP). Từ có thể là họ (Ngân, Văn, Trung) chỉ mở tên
# cơ quan qua cặp như vậy, nên "Ngân Thị Hoa" vẫn là người.
BODY_WORD = {"bo", "ban", "cuc", "so", "uy", "dang", "hoi", "vien", "toa", "dai", "bao"}
BODY_PAIR = {("van", "phong"), ("tong", "cuc"), ("tong", "cong"), ("truong", "dai"), ("hoc", "vien"), ("quan", "doi"),
             ("quan", "khu"), ("mat", "tran"), ("kiem", "toan"), ("kiem", "sat"), ("thanh", "tra"), ("ngan", "hang"),
             ("cong", "an"), ("cong", "ty"), ("chinh", "phu"), ("quoc", "hoi"), ("trung", "tam"), ("trung", "uong"),
             ("nha", "may"), ("nha", "xuat"), ("tinh", "uy"), ("thanh", "uy"), ("huyen", "uy"), ("thanh", "pho")}

# One Vietnamese syllable (initial, vowels, final). An all-capital word that is not one (UBND, TP, HĐND, BQP) is an
# abbreviation; one that is (NGUYỄN, VĂN, AN in a signature block) is a word written in capitals.
# Một âm tiết tiếng Việt (phụ âm đầu, nguyên âm, phụ âm cuối). Từ viết hoa toàn bộ không phải âm tiết (UBND, TP,
# HĐND, BQP) là chữ viết tắt; từ là âm tiết (NGUYỄN, VĂN, AN ở khối ký) chỉ là chữ viết hoa.
SYLLABLE = re.compile(r"^(?:ngh|ng|nh|ch|gh|gi|kh|ph|qu|th|tr|[bcdghklmnprstvx])?[aeiouy]+(?:ng|nh|ch|[cmnpt])?$")


CODE = re.compile(r"\b\d+(?:\s*[-/]\s*[^\W\d_]+)+")


def _codes(question):
    """Document numbers the question names, folded (99-NQ/TW -> "99 nq tw"). / Số hiệu văn bản câu hỏi nêu, đã chuẩn hóa."""
    return {document_words(code) for code in CODE.findall(question)}


# Words that never extend a lone capitalised word into a name (Đảng trước, Biển Đông được), and article words, which
# unnamed_articles checks on its own.
# Từ không bao giờ nối một chữ viết hoa đứng riêng thành tên (Đảng trước, Biển Đông được), và từ chỉ điều khoản, vốn
# được unnamed_articles kiểm riêng.
LINKING = {"duoc", "truoc", "sau", "va", "cua", "la", "co", "trong", "tai", "ve", "cho", "voi", "khi", "nao", "gi",
           "hien", "da", "se", "dang", "bi", "thi", "ma", "nhu", "de", "o", "nay", "do", "cung", "con", "moi"}
ARTICLE_WORD = {"dieu", "khoan", "muc", "chuong", "phan", "diem"}


def _tokens(text):
    """Words and clause breaks ("|"), as (word, folded). / Từ và dấu ngắt mệnh đề ("|"), dạng (từ, đã chuẩn hóa)."""
    found = re.findall(r"[^\W_]+|[,;:.?!()]", CODE.sub(" ", text))
    return [(word, document_words(word) if word[0].isalnum() else "|") for word in found]


# Words ending a body's name; words before or after a lower-case "bộ", "cục", "sở" that make it part of another
# word (cán bộ, đồng bộ, cơ sở, bổ sung, bộ phận) rather than a body.
# Từ kết thúc tên cơ quan; từ đứng trước hoặc sau "bộ", "cục", "sở" viết thường khiến nó thuộc từ khác (cán bộ, đồng
# bộ, cơ sở, bổ sung, bộ phận) chứ không phải cơ quan.
NAME_END = (LINKING - {"va"}) | {"|", "ai", "nao", "gi", "bao", "nhieu", "may", "dau", "theo"}
COMPOUND_BEFORE = {"can", "dang", "toan", "co", "mot", "nhieu", "dong", "thanh", "kho"}
COMPOUND_AFTER = {"sung", "phan", "may", "luat", "tri", "nhiem", "doi", "dang", "bien", "chinh"}
KIND_BEFORE = {"cac", "nhung", "moi"}


def _uncased(words):
    """Whether capitals tell nothing: all lower case after the first word, or all capitals (AI LÀ BỘ TRƯỞNG…).
    Chữ hoa không cho biết gì: viết thường sau chữ đầu, hoặc viết hoa toàn bộ (AI LÀ BỘ TRƯỞNG…)."""
    letters = [word for word in words if word[:1].isalpha()]
    return not any(word[:1].isupper() for word in letters[1:]) or all(word.isupper() for word in letters)


def _abbreviation(word):
    """A folded word that is no Vietnamese syllable (ubnd, hdnd, tw). / Từ đã chuẩn hóa không phải âm tiết (ubnd, tw)."""
    return len(word) > 1 and word.isalpha() and not SYLLABLE.match(word)


def _place_at(folded, k):
    """Length of the local-unit word at k (tỉnh, thành phố, TP…), 0 if none. / Độ dài từ chỉ đơn vị tại k, 0 nếu không."""
    return next((len(mark) for mark in PLACE_FOLD if tuple(folded[k:k + len(mark)]) == mark), 0)


def _body_names(text):
    """Bodies the text names, folded, from the body word to the next linking word or break, title left out: "Bộ trưởng
    Bộ Giáo dục và Đào tạo?" gives "bo giao duc va dao tao". Capitals, tone marks and the question mark do not matter:
    a text written all in lower case ("ai là bộ trưởng bộ giáo dục…", "bo giao duc…") is read the same way; in a
    text that capitalises names a lower-case "bộ" (cán bộ, bộ phận) opens nothing. Returns the names and the token
    positions they hold.
    Cơ quan văn bản nêu, đã chuẩn hóa, từ từ chỉ cơ quan tới từ nối hoặc dấu ngắt kế tiếp, bỏ chức danh: "Bộ trưởng
    Bộ Giáo dục và Đào tạo?" cho "bo giao duc va dao tao". Không phụ thuộc chữ hoa, dấu thanh hay dấu hỏi: văn bản
    viết thường toàn bộ ("ai là bộ trưởng bộ giáo dục…", "bo giao duc…") được đọc như nhau; ở văn bản có viết hoa tên
    riêng, "bộ" viết thường (cán bộ, bộ phận) không mở tên nào. Trả tên và vị trí từ chúng chiếm."""
    folded, spans, _ = _body_spans(text)
    names = [" ".join(folded[i:end]) for i, end in spans]
    return names, {k for i, end in spans for k in range(i, end)}


def _body_spans(text):
    """Token spans of the bodies _body_names reads, with the folded words and whether capitals tell nothing. Right
    after a title (Giám đốc, Chủ tịch) a body word or an abbreviation opens a body in any writing (giam doc so…, Chủ
    tịch UBND…), since a title names the body it belongs to; elsewhere "so" may be "số" or "so sánh".
    Vị trí các cơ quan _body_names đọc, kèm từ đã chuẩn hóa và cờ chữ hoa không cho biết gì. Ngay sau chức danh (Giám
    đốc, Chủ tịch) từ chỉ cơ quan hoặc chữ viết tắt mở tên cơ quan ở mọi cách viết (giam doc so…, Chủ tịch UBND…), vì
    chức danh nêu cơ quan nó thuộc về; ở chỗ khác "so" có thể là "số" hay "so sánh"."""
    tokens = _tokens(text)
    words = [word for word, _ in tokens]
    folded = [fold for _, fold in tokens]
    casual = _uncased(words)
    marked = any(document_words(word) != word.lower() for word in words if word[:1].isalpha())
    capital = [word[:1].isupper() for word in words]
    spans, i, titled = [], 0, -1
    while i < len(tokens):
        title = TITLE.match(" ".join(folded[i:i + 4]))
        if title and title.start() == 0:
            # A title (Bộ trưởng) is not the body it belongs to. / Chức danh (Bộ trưởng) không phải cơ quan.
            i += len(title.group().split())
            titled = i
            continue
        pair = tuple(folded[i:i + 2]) in BODY_PAIR | {("uy", "ban")}
        after = folded[i + 1] if i + 1 < len(tokens) else "|"
        if casual:
            # Capitals tell nothing: a body word opens a name unless it is part of a compound word.
            # Chữ hoa không cho biết gì: từ chỉ cơ quan mở tên trừ khi thuộc một từ ghép.
            single = (words[i].lower() in ({"bộ", "cục", "sở"} if marked else {"bo", "cuc"})
                      and (i == 0 or folded[i - 1] not in COMPOUND_BEFORE) and after not in COMPOUND_AFTER)
            # After "các", "những", "mọi" a body word names a kind (các công ty nông, lâm nghiệp), not one body.
            # Sau "các", "những", "mọi" từ chỉ cơ quan nêu một loại (các công ty nông, lâm nghiệp), không phải một cơ quan.
            if i and folded[i - 1] in KIND_BEFORE:
                pair = single = False
        else:
            # Names are capitalised: a lone body word needs a capitalised word after it (Bộ Y, not Đảng gồm).
            # Tên riêng được viết hoa: từ chỉ cơ quan đứng riêng cần chữ viết hoa theo sau (Bộ Y, không phải Đảng gồm).
            pair = pair and capital[i]
            single = capital[i] and folded[i] in BODY_WORD and i + 1 < len(tokens) and capital[i + 1]
        single = single or (titled == i and (folded[i] in BODY_WORD or _abbreviation(folded[i])))
        if not (pair or single):
            i += 1
            continue
        end = i + (2 if pair else 1)
        if casual:
            while end < len(tokens) and end - i < 14 and folded[end] not in NAME_END:
                end += 1
        else:
            # Capitalised words, lower-case ones bridging to the next capital (dục và Đào), then up to three
            # lower-case syllables closing the name (tạo, thông vận tải).
            # Chữ viết hoa, chữ thường nối tới chữ hoa kế tiếp (dục và Đào), rồi tối đa ba âm tiết thường khép tên
            # (tạo, thông vận tải).
            # A local-unit word before a capital also bridges (nhân dân tỉnh Bắc Ninh).
            # Từ chỉ đơn vị hành chính trước chữ hoa cũng nối tiếp (nhân dân tỉnh Bắc Ninh).
            def opens(k):
                size = _place_at(folded, k)
                return capital[k] or bool(size) and k + size < len(tokens) and capital[k + size]

            while end < len(tokens) and folded[end] != "|" and (capital[end] or any(
                    opens(k) for k in range(end + 1, min(end + 3, len(tokens))) if folded[k] != "|")):
                end += 1
            tail = end
            while end < len(tokens) and end - tail < 3 and not capital[end] and folded[end] not in NAME_END:
                end += 1
        while end > i + 1 and folded[end - 1] == "va":
            end -= 1
        if end - i > 1:
            spans.append((i, end))
        i = end
    return folded, spans, (casual, capital)


def _body_places(text):
    """Each body as (core, places): the name up to its first local-unit word, and the units it is tied to. "Sở Giáo
    dục và Đào tạo tỉnh Bắc Giang, đến thăm tỉnh Bắc Ninh" ties the Sở to Bắc Giang only: a place outside the body's
    own phrase (where it went) is not where it sits. "Tỉnh ủy Bắc Ninh" keeps "tinh uy" in its core.
    Mỗi cơ quan dạng (lõi, địa bàn): tên tới từ chỉ đơn vị đầu tiên, và các đơn vị gắn với nó. "Sở Giáo dục và Đào tạo
    tỉnh Bắc Giang, đến thăm tỉnh Bắc Ninh" chỉ gắn Sở với Bắc Giang: địa danh ngoài cụm của cơ quan (nơi đến) không
    phải nơi cơ quan đóng. "Tỉnh ủy Bắc Ninh" giữ "tinh uy" trong lõi."""
    folded, spans, (casual, capital) = _body_spans(text)
    found = []
    for i, end in spans:
        k = next((k for k in range(i, end) if _place_at(folded, k)), end)
        core = folded[i:k]
        places = set()
        while k < end and _place_at(folded, k):
            start = k + _place_at(folded, k)
            if start < end and folded[start] == "uy":
                start += 1
            if folded[start - 1] == "uy":
                # Tỉnh ủy / Thành ủy are bodies; the place follows. / Tỉnh ủy là cơ quan; địa danh theo sau.
                core = core or folded[k:start]
            stop = start
            while stop < end and not _place_at(folded, stop) and folded[stop] != "va" and (
                    capital[stop] if not casual else stop - start < 3 and folded[stop] not in NAME_END):
                stop += 1
            if stop > start:
                places.add(" ".join(folded[start:stop]))
            # Only a list (và, another unit word) carries on; any other word ends the body's phrase.
            # Chỉ phép liệt kê (và, từ chỉ đơn vị khác) nối tiếp; từ khác kết thúc cụm của cơ quan.
            k = stop + (1 if stop < end and folded[stop] == "va" else 0)
        found.append((tuple(core), places))
    return found


def _shared(one, other):
    """Leading words two cores share, an abbreviation standing for the words it spells (ubnd = uy ban nhan dan).
    Số từ đầu hai lõi trùng nhau, chữ viết tắt thay cho các từ nó viết tắt (ubnd = uy ban nhan dan)."""
    i = j = count = 0
    while i < len(one) and j < len(other):
        if one[i] == other[j]:
            i, j, count = i + 1, j + 1, count + _spelled(one[i:i + 1])
        elif _abbreviation(one[i]) and "".join(w[0] for w in other[j:j + len(one[i])]) == one[i]:
            i, j, count = i + 1, j + len(one[i]), count + len(one[i])
        elif _abbreviation(other[j]) and "".join(w[0] for w in one[i:i + len(other[j])]) == other[j]:
            i, j, count = i + len(other[j]), j + 1, count + len(other[j])
        else:
            break
    return count


def _spelled(core):
    """Word count with abbreviations spelled out. / Số từ khi viết đầy đủ chữ viết tắt."""
    return sum(len(word) if _abbreviation(word) else 1 for word in core)


def _same_core(one, other):
    """Two body cores are one body when they agree on three words, or all of the shorter: "bo giao duc va dao tao" is
    not "bo giao thong van tai", but "bo cong an trinh bay" is "bo cong an" and "ubnd" is "uy ban nhan dan".
    Hai lõi là một cơ quan khi trùng ba từ, hoặc hết lõi ngắn hơn: "bo giao duc va dao tao" khác "bo giao thong van
    tai", còn "bo cong an trinh bay" là "bo cong an" và "ubnd" là "uy ban nhan dan"."""
    if not one or not other:
        return one == other
    return _shared(one, other) >= min(3, _spelled(one), _spelled(other))


def _places_agree(one, other):
    """Places agree when either side names none, or one name starts the other (bac ninh, bac ninh nam).
    Địa bàn khớp khi một bên không nêu, hoặc tên này là phần đầu tên kia (bac ninh, bac ninh nam)."""
    return not one or not other or any(f"{a} ".startswith(f"{b} ") or f"{b} ".startswith(f"{a} ")
                                       for a in one for b in other)


def same_body(one, other):
    """One body in one place: cores agree and so do their places. / Cùng cơ quan cùng địa bàn: lõi và địa bàn khớp."""
    return _same_core(one[0], other[0]) and _places_agree(one[1], other[1])


def _proper_names(question):
    """Proper names the question gives besides its bodies (_body_names), folded: a run of capitalised words,
    a lone one with the content word after it, or a lone one by itself (Đảng, USD, QY230262). A lone first word,
    a bare title (Bộ trưởng), article words and document numbers are left out.
    Tên riêng câu hỏi nêu ngoài các cơ quan (_body_names), đã chuẩn hóa: cụm chữ viết hoa, một chữ viết hoa
    kèm từ nội dung sau nó, hoặc đứng riêng (Đảng, USD, QY230262). Bỏ chữ đầu câu đứng riêng, chức danh trơn (Bộ
    trưởng), từ chỉ điều khoản và số hiệu văn bản."""
    bodies, held = _body_names(question)
    tokens = _tokens(question)
    words = [word for word, _ in tokens]
    folded = [fold for _, fold in tokens]
    names, i = set(), 0
    if _uncased(words):
        return names
    while i < len(words):
        if i in held or not words[i][:1].isupper() or folded[i] in ARTICLE_WORD:
            i += 1
            continue
        end = i + 1
        while end < len(words) and end not in held and words[end][:1].isupper() and folded[end] not in ARTICLE_WORD:
            end += 1
        # Abbreviations (UBND, TP) are left out of a longer name so its spelled-out form (Ủy ban nhân dân thành phố
        # Hà Nội) still matches.
        # Bỏ chữ viết tắt (UBND, TP) khỏi tên dài để dạng viết đầy đủ (Ủy ban nhân dân thành phố Hà Nội) vẫn khớp.
        spelled = [folded[k] for k in range(i, end) if not (len(words[k]) > 1 and words[k].isupper()
                                                            and not SYLLABLE.match(folded[k]))]
        if end - i > 1 and spelled:
            name = " ".join(spelled)
        elif end - i > 1:
            name = " ".join(folded[i:end])
        elif i > 0 and words[i].isupper() or any(c.isdigit() for c in words[i]):
            name = folded[i]
        elif i > 0 and end < len(words) and end not in held and folded[end] not in LINKING | {"|"} \
                and not words[end].isdigit():
            name = f"{folded[i]} {folded[end]}"
        elif i > 0:
            name = folded[i]
        else:
            name = ""
        if name and not TITLE.fullmatch(name):
            names.add(name)
        i = end
    return names


# Words opening a local unit's name (tỉnh Bắc Ninh, TP Hà Nội, Tỉnh ủy Bắc Giang), kept with tone marks. Only the
# unambiguous ones are read in a question written without capitals: "xã" (xã hội) and "quận" (quân) are left out there,
# and so are words that make "tỉnh" part of another word (tình hình, tinh thần).
# Từ mở tên đơn vị hành chính (tỉnh Bắc Ninh, TP Hà Nội, Tỉnh ủy Bắc Giang), giữ dấu. Câu hỏi không viết hoa chỉ đọc các
# từ không nhập nhằng: bỏ "xã" (xã hội), "quận" (quân), và các từ khiến "tỉnh" thuộc từ khác (tình hình, tinh thần).
PLACE_MARK = (("thành", "phố"), ("thành", "ủy"), ("thị", "xã"), ("thị", "trấn"), ("tỉnh",), ("huyện",), ("quận",), ("xã",),
              ("phường",), ("tp",))
LOOSE_MARK = {("thanh", "pho"), ("thanh", "uy"), ("thi", "xa"), ("thi", "tran"), ("tinh",), ("huyen",), ("phuong",), ("tp",)}
# Local-unit words in folded form, for body phrases, where "tinh" after a body name can only be a province.
# Từ chỉ đơn vị hành chính đã chuẩn hóa, dùng trong cụm cơ quan, nơi "tinh" sau tên cơ quan chỉ có thể là tỉnh.
PLACE_FOLD = (("thanh", "pho"), ("thanh", "uy"), ("thi", "xa"), ("thi", "tran"), ("tinh",), ("huyen",), ("quan",),
              ("xa",), ("phuong",), ("tp",))
NOT_PLACE = {"hinh", "than", "chat", "trang", "thuc", "cam", "toan", "yeu", "huong", "nang", "thue", "te", "gon",
             "khiet", "tu", "tien", "hoa", "tao", "ly", "ky", "anh", "ban", "the", "do", "luong", "dien", "tuy"}


def _places(text, loose=False):
    """Local units the text names, folded, without the unit word: "UBND tỉnh Bắc Ninh" gives "bac ninh". A text that
    capitalises names needs a capitalised name after the unit word; an all-capitals text is read up to a break or a
    linking word; a text written only in lower case is read so only when loose (a question), never as evidence.
    Đơn vị hành chính văn bản nêu, đã chuẩn hóa, bỏ từ chỉ đơn vị: "UBND tỉnh Bắc Ninh" cho "bac ninh". Văn bản có viết
    hoa tên riêng cần tên viết hoa sau từ chỉ đơn vị; văn bản viết hoa toàn bộ được đọc tới dấu ngắt hoặc từ nối; văn
    bản chỉ viết thường chỉ được đọc như vậy khi loose (câu hỏi), không bao giờ khi là bằng chứng."""
    tokens = _tokens(text)
    words = [word for word, _ in tokens]
    folded = [fold for _, fold in tokens]
    letters = [word for word in words if word[:1].isalpha()]
    shouting = bool(letters) and all(word.isupper() for word in letters)
    lower = not shouting and _uncased(words)
    if lower and not loose:
        return set()
    marked = any(document_words(word) != word.lower() for word in letters)
    if not marked:
        marks, seen = LOOSE_MARK, folded
    else:
        marks = PLACE_MARK if not lower else set(PLACE_MARK) - {("xã",), ("quận",)}
        seen = [word.lower() for word in words]
    places, i = set(), 0
    while i < len(tokens):
        size = next((len(mark) for mark in marks if tuple(seen[i:i + len(mark)]) == mark), 0)
        if not size:
            i += 1
            continue
        start = i + size
        # Tỉnh ủy / Thành ủy / Huyện ủy name the place after "ủy"; "TP." keeps its dot.
        # Tỉnh ủy / Thành ủy / Huyện ủy nêu địa danh sau "ủy"; "TP." giữ dấu chấm.
        while start < len(tokens) and (folded[start] == "uy" or (words[start] == "." and folded[i] == "tp")):
            start += 1
        end = start
        if lower or shouting:
            while end < len(tokens) and end - start < 4 and folded[end] not in NAME_END:
                end += 1
            if end > start and folded[start] in NOT_PLACE:
                end = start
        else:
            while end < len(tokens) and folded[end] != "|" and words[end][:1].isupper():
                end += 1
        if end > start:
            places.add(" ".join(folded[start:end]))
        i = max(end, i + 1)
    return places


def places_conflict(question, cited):
    """Whether the question asks about a local unit the cited text clearly contradicts: the text names local units, none
    of them the asked one. A text naming no unit (a short rewording) never conflicts.
    Câu hỏi nêu đơn vị hành chính mà văn bản được dẫn mâu thuẫn rõ: văn bản có nêu đơn vị, không đơn vị nào là đơn vị
    được hỏi. Văn bản không nêu đơn vị nào (diễn đạt ngắn) không bao giờ mâu thuẫn."""
    asked = _places(question, loose=True)
    told = _places(cited)
    if not asked or not told:
        return False
    said = f" {document_words(cited)} "
    # Names read up to a linking word may run on (bac ninh nam): one being the start of the other is a match.
    # Tên đọc tới từ nối có thể dài thêm (bac ninh nam): tên này là phần đầu của tên kia là khớp.
    return not any(f" {one} " in said or any(f"{one} ".startswith(f"{other} ") or f"{other} ".startswith(f"{one} ")
                                             for other in told) for one in asked)


# A body's name broken by a PDF line right after its head word ("… của Bộ" | "Chính trị thực hiện…") gets that head
# word back, so the name check sees the body the cited line names (Q007). Only the head word of a broken name is
# carried, never a whole name of the line before: that line may name other bodies or people, and which one the cited
# line is about would be a guess. "Đảng" is a whole name by itself.
# Tên cơ quan bị ngắt dòng PDF ngay sau chữ đầu ("… của Bộ" | "Chính trị thực hiện…") được trả lại chữ đầu đó, để phép
# kiểm tên thấy đúng cơ quan dòng được dẫn nêu (Q007). Chỉ mang theo chữ đầu của tên bị ngắt, không bao giờ mượn trọn
# một tên ở dòng trước: dòng đó có thể nêu cơ quan hay người khác, và đoán dòng được dẫn nói về ai là không chắc.
# "Đảng" tự nó là một tên trọn vẹn.
HEADS = BODY_WORD - {"dang"}
# Pairs that name a whole body on their own. / Cặp tự nêu trọn một cơ quan.
WHOLE_NAMES = {("trung", "uong"), ("chinh", "phu"), ("quoc", "hoi"), ("cong", "an"), ("quan", "doi")}


def name_head(before, line):
    """The head word(s) of a body's name `before` ends with when `line` goes on with the rest of that name; "" otherwise.
    Chữ đầu tên cơ quan mà `before` kết thúc khi `line` viết tiếp phần còn lại của tên đó; ngược lại "". """
    from claim_support import TERMINAL
    from list_markers import split_marker

    # A numbered heading ("2. Nhiệm vụ của Bộ") ends where it ends; only running text breaks inside a name.
    # Đề mục có số thứ tự ("2. Nhiệm vụ của Bộ") kết thúc tại chỗ của nó; chỉ câu văn mới bị ngắt giữa tên.
    before, line = before.rstrip(), line.lstrip(" “\"'(")
    if not line[:1].isupper() or before.endswith((*TERMINAL, ",")) or split_marker(before.lstrip())[0]:
        return ""
    words = re.findall(r"[^\W_]+", before[-40:])
    if not words:
        return ""
    if words[-1][:1].isupper() and document_words(words[-1]) in HEADS:
        return words[-1]
    # A two-word head capitalises its first word only (Văn phòng). A pair that is a whole name by itself (Trung ương,
    # Chính phủ) may end a line that is not broken, so it is never carried.
    # Chữ đầu hai từ chỉ viết hoa từ đầu (Văn phòng). Cặp tự là tên trọn vẹn (Trung ương, Chính phủ) có thể kết thúc
    # một dòng không bị ngắt, nên không bao giờ được mang sang.
    pair = tuple(document_words(word) for word in words[-2:])
    return (" ".join(words[-2:]) if len(words) > 1 and words[-2][:1].isupper() and pair in BODY_PAIR - WHOLE_NAMES
            else "")


def broken_names(kho, rows, ids):
    """{cited id: head word carried from the line before}, same document, same or previous page.
    {mã đoạn được dẫn: chữ đầu mang từ dòng trước}, cùng tài liệu, cùng trang hoặc trang trước."""
    found, db = {}, getattr(kho, "db", None)
    if db is None:
        return found   # No store to read the line before from. / Không có kho để đọc dòng trước.
    for cid in dict.fromkeys(ids):
        row = rows.get(cid)
        if not row:
            continue
        # First row of any iterable result (sqlite cursor or list). / Hàng đầu của kết quả lặp được (cursor hay list).
        before = next(iter(db.execute("SELECT raw, page FROM chunks WHERE version=? AND id=?",
                                      (row["version"], cid - 1))), None)
        if before and row["page"] - 1 <= before[1] <= row["page"] and (head := name_head(before[0], row["raw"])):
            found[cid] = head
    return found
