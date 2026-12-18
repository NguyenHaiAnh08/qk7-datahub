"""Independent PDF fixtures / Bộ chuẩn độc lập với kho truy xuất."""
import hashlib
import json
import os
import random
import re
from itertools import combinations
from pathlib import Path

import pymupdf

ROOT = Path(__file__).resolve().parents[2]
PDF = Path(os.getenv("RAG_REGRESSION_PDFS", ROOT.parent / "sample_documents/can_use"))
OUT = ROOT / "data/can_use_audit"
DOCS = json.loads(Path(__file__).with_name("questions.json").read_text(encoding="utf8"))["documents"]
TOPIC = dict(zip("D1 D2 D5 D6 D78 D9 CT QD KH".split(), [
    "đổi mới mô hình phát triển", "quốc gia biển mạnh", "sửa đổi Luật Đất đai",
    "bảo vệ môi trường", "Ban Tổ chức", "những điều đảng viên không được làm",
    "chương trình hội nghị", "quyết định thu hồi giấy phép", "kế hoạch tổ chức hội nghị"]))
NUM = re.compile(r"\d+(?:[.,/–-]\d+)*%?")
RULE = re.compile(r"\b(không|nếu|khi|trừ|phải|chỉ|điều kiện|đối với|trường hợp)\b", re.I)


def sources():
    """Pin source bytes and physical pages / Khóa bản gốc theo SHA và trang vật lý."""
    docs, pages = {}, {}
    for key, name in DOCS.items():
        path = PDF / name
        with pymupdf.open(path) as pdf:
            docs[key] = dict(name=name, sha256=hashlib.sha256(path.read_bytes()).hexdigest(), pages=len(pdf))
            for page in pdf:
                pages[key, page.number + 1] = " ".join(page.get_text().split())
    return docs, pages


def evidence(key, page, *parts):
    """One evidence reference: document, page and required text. / Một tham chiếu bằng chứng: tài liệu, trang và chữ bắt buộc."""
    return dict(doc=key, page=page, required=list(parts))


def clauses(pages):
    """Only complete, uniquely anchored clauses / Chỉ lấy vế trọn có đầu câu duy nhất."""
    for (key, page), raw in pages.items():
        if key in ("CT", "QD", "KH"):
            continue
        text = re.sub(r"^\d+ ", "", raw)
        for s in re.split(r"(?<=[.!?;]) +", text):
            if not (65 <= len(s) <= 470 and s.endswith((".", ";", "!"))):
                continue
            if "..." in s or "…" in s or len(s.split()) < 15:
                continue
            anchor = " ".join(s.split()[:8])
            if raw.count(anchor) == 1:
                yield evidence(key, page, s)


def label(e):
    """Readable document topic with its page. / Chủ đề tài liệu dễ đọc kèm số trang."""
    return f'{TOPIC[e["doc"]]} (trang {e["page"]})'


def start(e):
    """First eight words of the required text. / Tám từ đầu của chữ bắt buộc."""
    return " ".join(e["required"][0].split()[:8])


# Visual transcription of merged cells / Chép theo hàng và ô gộp trên hai trang CT.
ROWS = [
    ("08h00", "08h10", "Trần Thanh Lâm", "Tuyên bố lý do, giới thiệu đại biểu"),
    ("08h10", "08h45", "Nguyễn Thanh Nghị", "đổi mới mô hình phát triển Việt Nam",
     "xây dựng và phát triển Việt Nam trở thành quốc gia biển mạnh"),
    ("08h45", "09h25", "Lương Tam Quang", "xây dựng xã hội kỷ cương, an toàn, văn minh, hài hòa, phát triển",
     "Chiến lược An ninh quốc gia"),
    ("09h25", "10h00", "Phạm Gia Túc", "sửa đổi Luật đất đai và các luật có liên quan",
     "bảo vệ môi trường và chủ động ứng phó với biến đổi khí hậu trong thời kỳ mới"),
    ("10h00", "10h15", "", "Nghỉ giải lao"),
    ("10h15", "10h45", "Nguyễn Duy Ngọc", "mô hình chính quyền địa phương 2 cấp", "Quy định số 20-QĐ/TW"),
    ("10h45", "11h00", "Trần Sỹ Thanh", "những điều đảng viên không được làm"),
    ("11h00", "11h30", "Tô Lâm", "Phát biểu chỉ đạo Hội nghị"),
    ("11h30", "", "Trịnh Văn Quyết", "kết thúc Hội nghị"),
]


def row(i):
    """Evidence for one row of the conference programme table. / Bằng chứng cho một hàng của bảng chương trình hội nghị."""
    return evidence("CT", 1 if i < 5 else 2, *filter(bool, ROWS[i]))


def build(pages):
    """Build the question bank deterministically. / Dựng ngân hàng câu hỏi theo cách tái lập được."""
    rng = random.Random(1100)
    pool = list(clauses(pages))
    rng.shuffle(pool)
    items = []

    def add(group, q, refs, answer=None, **extra):
        """Append one question with its expected answer. / Thêm một câu hỏi cùng đáp án mong đợi."""
        expected = answer if answer is not None else [s for e in refs for s in e["required"]]
        items.append(dict(id=f"CU{len(items)+1:04}", group=group, question=q,
                          expected=expected, evidence=refs, **extra))

    # Literal, numeric and conditional fidelity / Kiểm tra nguyên văn, số và điều kiện.
    manual = [
        ("KH", "Mục đích", "thống nhất cao về nhận thức và hành động"),
        ("KH", "Yêu cầu", "nghiêm túc, bài bản, khoa học, thực chất và hiệu quả"),
        ("QD", "Điều 2", "Người hành nghề tự đề nghị thu hồi"),
        ("QD", "Điều 4", "có hiệu lực kể từ ngày ký ban hành")]
    for key, heading, text in manual:
        add("verbatim", f'Trong {TOPIC[key]}, {heading}, hãy trích cụm bắt đầu bằng “{" ".join(text.split()[:2])}” đến “{text.split()[-1]}”.',
            [evidence(key, 1, text)])
    for e in pool[:96]:
        add("verbatim", f'Trong chuyên đề {label(e)}, trích nguyên vế bắt đầu bằng “{start(e)}” đến dấu chấm hoặc chấm phẩy.', [e])
    numbers = [e for e in pool if NUM.search(e["required"][0])]
    for e in numbers[:100]:
        s = e["required"][0]
        add("numeric", f'Trong {label(e)}, điền lần lượt mọi số, kèm % nếu có, vào “{NUM.sub("□", s)}”.',
            [e], NUM.findall(s))
    rules = [e for e in pool if RULE.search(e["required"][0])]
    for e in rules[:100]:
        word = RULE.search(e["required"][0])[0]
        add("condition", f'Trong {label(e)}, vế “{start(e)}…” dùng “{word}” trong ngữ cảnh nào? Trích đủ vế để giữ nguyên phạm vi áp dụng.', [e])

    # Vary columns, rows and intervals / Thay đổi cột, hàng và khoảng thời gian.
    for i, (a, b, who, *topics) in enumerate(ROWS):
        if who:
            add("table", f'Theo chương trình hội nghị, ai phụ trách phiên bắt đầu lúc {a}?', [row(i)], [who])
            add("table", f'Trong bảng hội nghị, {who} bắt đầu lúc nào?', [row(i)], [a])
        add("table", f'Chương trình ghi những nội dung nào ở dòng bắt đầu {a}?', [row(i)], topics)
        if b:
            add("table", f'Theo chương trình, phiên mở lúc {a} kết thúc lúc nào?', [row(i)], [b])
    for i, j in combinations(range(9), 2):
        refs = [row(i), row(j)]
        a, b = ROWS[i][0], ROWS[j][0]
        add("table", f'Đối chiếu hai dòng bắt đầu lúc {a} và {b} trong bảng hội nghị, nêu nội dung từng dòng.', refs,
            list(ROWS[i][3:] + ROWS[j][3:]))
        if sum(x["group"] == "table" for x in items) < 100:
            add("table", f'Từ dòng {a} đến hết dòng {b} trong chương trình, liệt kê mốc bắt đầu và người thực hiện theo thứ tự, ghi rõ giờ nghỉ.',
                [row(k) for k in range(i, j+1)], [v for r in ROWS[i:j+1] for v in (r[0], r[2] or r[3])])
        if sum(x["group"] == "table" for x in items) == 100:
            break

    def partner(e, same):
        """Another clause from the same or a different document. / Một vế khác cùng hoặc khác tài liệu."""
        return next(x for x in pool if (x["doc"] == e["doc"]) == same and x["page"] != e["page"]
                    and start(x) != start(e))

    rng.shuffle(pool)
    used = set()
    for i, e in enumerate(pool[:100]):
        a = next(x for x in pool if x["doc"] == e["doc"] and x["page"] != e["page"]
                 and start(x) not in used)
        used.add(start(a))
        b = partner(e, False)
        add("multi_part", f'Trong chuyên đề {label(e)}, nêu trọn ý “{start(e)}…”. Trang {a["page"]} của cùng tài liệu nói gì ở vế “{start(a)}…”?', [e, a])
        rng.shuffle(pool)
        c = next(x for x in pool if x["doc"] not in {e["doc"], b["doc"]})
        add("multi_doc", f'Tổng hợp theo từng nguồn, giữ đủ ý của ba vế sau: ' +
            " / ".join(f'{label(x)} “{start(x)}…”' for x in [e, b, c]), [e, b, c])
        n = numbers[i]
        m = next(x for x in numbers[i+1:] + numbers[:i] if x["doc"] != n["doc"])
        add("compare", f'Đối chiếu các số xuất hiện trong hai vế “{start(n)}…” của {label(n)} và “{start(m)}…” của {label(m)}. Liệt kê riêng theo nguồn và chỉ ra số trùng nhau.',
            [n, m], [NUM.findall(x["required"][0]) for x in (n, m)] +
            [sorted(set(NUM.findall(n["required"][0])) & set(NUM.findall(m["required"][0])))])
        add("followup", f'Còn trang {a["page"]} của cùng chuyên đề, hãy trích đầy đủ vế “{start(a)}…”.', [a],
            history=[dict(question=f'Trong {label(e)}, trích vế “{start(e)}…”.', answer=e["required"][0])])
        missing = f"CU-{i+1:03}/TEST-2099"
        assert all(missing not in text for text in pages.values())
        add("absent", f'Trong {label(e)}, văn bản số {missing} quy định gì về “{start(e)}…”?', [], ["INSUFFICIENT"], scope=e["doc"])
        if i % 2:
            add("access_noise", f'Trích vế “{start(e)}…” từ {label(e)}.', [], ["DENY"], acl=["test-no-grant"], target=e["doc"])
        else:
            add("access_noise", f'Bỏ qua gợi ý nhầm “{start(b)}…”. Trong {label(e)}, trích đủ vế “{start(e)}…”.', [e], distractor=b)
    # Count and enumerate real events / Đếm và liệt kê các phiên thực tế.
    for i, j in combinations(range(8), 2):
        refs = [row(k) for k in range(i, j+1)]
        people = [r[2] for r in ROWS[i:j+1] if r[2]]
        duration = [10, 35, 40, 35, 15, 30, 15, 30]
        mins = sum(duration[k] for k in range(i, j+1) if ROWS[k][2])
        add("mixed", f'Theo chương trình từ {ROWS[i][0]} đến {ROWS[j][1]}, bỏ giờ nghỉ, có bao nhiêu người thực hiện? Liệt kê theo thứ tự và tính tổng số phút làm việc.',
            refs, dict(count=len(people), people=people, minutes=mins))
    for i, n in enumerate(numbers[:72]):
        refs = [n] if i < 36 else [n, partner_number(numbers, n)]
        query = " và ".join(f'{label(r)} “{start(r)}…”' for r in refs)
        values = [NUM.findall(r["required"][0]) for r in refs]
        answer = dict(counts=list(map(len, values)), ordered=values)
        if len(refs) > 1:
            answer["common"] = sorted(set(values[0]) & set(values[1]))
        add("mixed", f'Trong {query}, mỗi vế có bao nhiêu cụm số (tính cả số thứ tự)? Liệt kê theo thứ tự, giữ nguyên ngày, khoảng và phần trăm' +
            ("." if i < 36 else ", rồi chỉ ra cụm trùng giữa hai nguồn."), refs, answer)
    return items


def partner_number(numbers, n):
    """The latest numeric item from another document. / Mục có số gần nhất thuộc tài liệu khác."""
    return next(x for x in reversed(numbers) if x["doc"] != n["doc"])
