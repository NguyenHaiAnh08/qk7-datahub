"""Evaluate against user labels without extra model calls. / Đánh giá theo nhãn chuẩn do người dùng cung cấp, không gọi thêm model."""
from collections import defaultdict, deque
from itertools import zip_longest
from functools import lru_cache
from math import log2
import json
import os
from pathlib import Path
import re
import unicodedata


def normalize(text):
    """Normalize Unicode and collapse whitespace for comparisons. / Chuẩn hóa Unicode và khoảng trắng để so sánh."""
    return " ".join(unicodedata.normalize("NFC", text).split())


def distance(reference, prediction):
    """Bit-vector Levenshtein for characters or word tokens. / Levenshtein bit-vector, dùng được cho ký tự lẫn token từ."""
    if not reference:
        return len(prediction)
    masks = {}
    for index, token in enumerate(reference):
        masks[token] = masks.get(token, 0) | (1 << index)
    positive, negative = ~0, 0
    score, top = len(reference), 1 << (len(reference) - 1)
    for token in prediction:
        equal = masks.get(token, 0)
        vertical = equal | negative
        horizontal = (((equal & positive) + positive) ^ positive) | equal
        increase = negative | ~(horizontal | positive)
        decrease = positive & horizontal
        score += bool(increase & top) - bool(decrease & top)
        increase, decrease = (increase << 1) | 1, decrease << 1
        positive, negative = decrease | ~(vertical | increase), increase & vertical
    return score


def cell_map(rows):
    """Normalize cell position, merged spans and text. / Chuẩn dạng vị trí đầu, kích thước vùng gộp và nội dung ô."""
    return {(cell["row"], cell["column"]): (
        (cell.get("row_end") or cell["row"]+1)-cell["row"],
        (cell.get("column_end") or cell["column"]+1)-cell["column"],
        normalize(cell["text"]),
    ) for cell in rows}


def table_nodes(cells):
    """Bảng chuẩn hóa thành cây có thứ tự table / tr / td."""
    rows = defaultdict(list)
    for (row, _), value in sorted(cells.items()):
        rows[row].append(value)
    nodes, left = [None], [0]
    for row in range(max(rows, default=-1)+1):
        start = len(nodes)
        for cell in rows[row]:
            left.append(len(nodes))
            nodes.append(cell)
        nodes.append("tr")
        left.append(start)
    nodes.append("table")
    left.append(1)
    return nodes, left


def teds(gold, actual):
    """Ordered Zhang–Shasha tree distance with TEDS cell costs. / Khoảng cách cây có thứ tự Zhang–Shasha với chi phí ô của TEDS."""
    if not actual or not gold:
        return float(not actual and not gold)
    if any(len(cells)+max(row for row,_ in cells)>500 for cells in (gold,actual)):
        return None
    a, al = table_nodes(gold)
    b, bl = table_nodes(actual)
    distances = [[0.0]*len(b) for _ in a]

    def keyroots(left):
        """Find the last tree node for each leftmost descendant. / Tìm nút cây cuối cho từng hậu duệ ngoài cùng bên trái."""
        return sorted({start: i for i, start in enumerate(left) if i}.values())

    @lru_cache(maxsize=4096)
    def replace(x, y):
        """Compute the edit cost for structural nodes or cells. / Tính chi phí sửa cho nút cấu trúc hoặc ô bảng."""
        if isinstance(x, str) or isinstance(y, str):
            return float(x != y)
        if x[:2] != y[:2]:
            return 1.0
        return distance(x[2], y[2]) / max(len(x[2]), len(y[2]), 1)

    for i in keyroots(al):
        for j in keyroots(bl):
            start_a, start_b = al[i]-1, bl[j]-1
            forest = [[0.0]*(j-start_b+1) for _ in range(i-start_a+1)]
            for y in range(1, j-start_b+1):
                forest[0][y] = y
            for x in range(1, i-start_a+1):
                forest[x][0] = x
                ai = x+start_a
                for y in range(1, j-start_b+1):
                    bj = y+start_b
                    change = min(forest[x-1][y], forest[x][y-1])+1
                    if al[ai] == al[i] and bl[bj] == bl[j]:
                        forest[x][y] = distances[ai][bj] = min(
                            change, forest[x-1][y-1]+replace(a[ai], b[bj]))
                    else:
                        forest[x][y] = min(change,
                            forest[al[ai]-start_a-1][bl[bj]-start_b-1]+distances[ai][bj])
    return max(0.0, 1 - distances[-1][-1]/max(len(a)-1,len(b)-1))


def predicted_table(region):
    """Recover cell coordinates from structured rows or Markdown. / Khôi phục tọa độ ô từ hàng có cấu trúc hoặc Markdown."""
    if region.get("cells"):
        return cell_map(region["cells"])
    # Score Markdown grids without inferring merged cells. / Các model trả bảng Markdown có thể chấm theo lưới ô, không suy ra ô gộp.
    lines = [re.split(r"(?<!\\)\|", line.strip().strip("|")) for line in region["text"].splitlines()
             if line.strip().startswith("|") and line.strip().endswith("|")]
    if len(lines) < 2 or not all(re.fullmatch(r"\s*:?-+:?\s*", cell) for cell in lines[1]):
        return None
    return {(r,c):(1,1,normalize(text.replace(r"\|","|"))) for r,line in enumerate(lines[:1]+lines[2:])
            for c,text in enumerate(line)}


class OcrScores:
    def __init__(self):
        """Initialize OCR, layout and table quality counters. / Khởi tạo bộ đếm chất lượng OCR, bố cục và bảng."""
        self.text_pages = self.exact = self.chars = self.words = self.char_errors = self.word_errors = 0
        self.correct_cells = self.cells = self.tables = self.unscored_tables = 0
        self.table_score = 0.0
        self.inversions = self.pairs = self.missing_blocks = 0

    def add(self, reference, regions):
        """Accumulate page-level OCR and structure comparisons. / Cộng dồn so sánh OCR và cấu trúc theo trang."""
        if "text" in reference:
            gold = normalize(reference["text"])
            actual = normalize(" ".join(region["text"] for region in regions))
            words = gold.split()
            self.text_pages += 1
            self.exact += gold == actual
            self.chars += len(gold)
            self.words += len(words)
            self.char_errors += distance(gold, actual)
            self.word_errors += distance(words, actual.split())
        if "tables" in reference:
            actual = [predicted_table(region) for region in regions if region.get("kind") == "table"]
            for gold, pred in zip_longest(reference["tables"], actual, fillvalue=()):
                if pred is None:
                    self.unscored_tables += 1
                    continue
                gold = cell_map(gold)
                pred = pred or {}
                keys = gold.keys() | pred.keys()
                self.cells += len(keys)
                self.correct_cells += sum(gold.get(key) == pred.get(key) for key in keys)
                score = teds(gold, pred)
                if score is None:
                    self.unscored_tables += 1
                else:
                    self.table_score += score
                    self.tables += 1
        if "order" in reference:
            positions = defaultdict(deque)
            for i, region in enumerate(regions):
                positions[normalize(region["text"])].append(i)
            matched = []
            for block in reference["order"]:
                queue = positions[normalize(block)]
                if queue:
                    matched.append(queue.popleft())
                else:
                    self.missing_blocks += 1
            self.pairs += len(matched)*(len(matched)-1)//2
            self.inversions += sum(a>b for i,a in enumerate(matched) for b in matched[i+1:])

    def values(self):
        """Summarize accumulated measurements with their denominators. / Tổng hợp số đo cùng mẫu số tương ứng."""
        def ratio(a, b):
            """Avoid reporting a score when the denominator is empty. / Không báo điểm khi mẫu số bằng không."""
            return a/b if b else None
        return {"CER":ratio(self.char_errors,self.chars),"WER":ratio(self.word_errors,self.words),
                "Exact Match":ratio(self.exact,self.text_pages),"Trang có văn bản chuẩn":self.text_pages,
                "Độ đúng ô bảng":ratio(self.correct_cells,self.cells),"TEDS ↑":ratio(self.table_score,self.tables),
                "Bảng đã chấm TEDS":self.tables,"Bảng chưa chấm TEDS":self.unscored_tables,
                "Lỗi thứ tự đọc":ratio(self.inversions,self.pairs),"Cặp khối đối chiếu":self.pairs,
                "Khối chuẩn chưa tìm thấy":self.missing_blocks}


def rank_scores(ranked, references, k):
    """Score unique retrieved pages against graded source labels. / Chấm trang truy xuất duy nhất theo nhãn nguồn có mức liên quan."""
    relevance = {(item["doc"],item["page"]):item["grade"] for item in references if item["grade"]>0}
    if not relevance:
        return None
    ranked = list(dict.fromkeys(ranked))
    top = ranked[:k]
    hits = [i for i,key in enumerate(top,1) if key in relevance]

    def dcg(grades):
        """Discount graded relevance by result position. / Giảm trọng số mức liên quan theo vị trí kết quả."""
        return sum((2**grade-1)/log2(i+2) for i,grade in enumerate(grades))

    return {f"Recall@{k}":len(hits)/len(relevance),f"Precision@{k}":len(hits)/k,
            "nDCG@10":dcg(relevance.get(key,0) for key in ranked[:10]) /
                       dcg(sorted(relevance.values(),reverse=True)[:10]),
            f"RR@{k}":1/hits[0] if hits else 0.0,
            f"Đủ nguồn trong Top {k}":int(len(hits)==len(relevance)),
            "Nguồn liên quan trong bản chuẩn":len(relevance),"Nguồn trả về":len(ranked)}


def read_reference():
    """Load the optional reference set for evaluation. / Đọc bộ nhãn tham chiếu tùy chọn để đánh giá."""
    value = os.getenv("RAG_EVAL_REFERENCE")
    if value:
        try:
            return validate(json.loads(Path(value).read_text(encoding="utf-8-sig")))
        except FileNotFoundError:
            pass
    return {"k":10,"ocr":{},"retrieval":{}}


def validate(value):
    """Validate reference labels before computing scores. / Kiểm tra nhãn tham chiếu trước khi tính điểm."""
    def require(condition, label):
        """Reject an invalid reference with its field label. / Báo nhãn trường khi từ chối tham chiếu không hợp lệ."""
        if not condition:
            raise ValueError("Bản chuẩn không hợp lệ: "+label)

    require(isinstance(value,dict), "cần đối tượng JSON.")
    k = value.get("k",10)
    require(type(k) is int and 1<=k<=100, "k phải là số nguyên 1–100.")
    ocr, retrieval = value.get("ocr",{}), value.get("retrieval",{})
    require(isinstance(ocr,dict) and isinstance(retrieval,dict), "ocr và retrieval phải là đối tượng.")
    for pages in ocr.values():
        require(isinstance(pages,dict), "mỗi tài liệu cần đối tượng các trang.")
        for page, ref in pages.items():
            require(re.fullmatch(r"[1-9][0-9]*",page) and isinstance(ref,dict), "trang bắt đầu từ 1.")
            require("text" not in ref or isinstance(ref["text"],str), "text phải là chuỗi.")
            if "order" in ref:
                require(isinstance(ref["order"],list) and all(isinstance(x,str) for x in ref["order"]),
                        "order cần danh sách chuỗi.")
            if "tables" in ref:
                require(isinstance(ref["tables"],list), "tables cần danh sách bảng.")
                for table in ref["tables"]:
                    require(isinstance(table,list), "mỗi bảng cần danh sách ô.")
                    for cell in table:
                        require(isinstance(cell,dict) and isinstance(cell.get("text"),str), "ô cần text.")
                        for axis in ("row","column"):
                            start = cell.get(axis)
                            finish = cell.get(axis+"_end",start+1 if type(start) is int else None)
                            require(type(start) is int and type(finish) is int and 0<=start<finish<=10000,
                                    "tọa độ ô bắt đầu từ 0 và chỉ số cuối là cận trên.")
                    require(len(cell_map(table))==len(table), "mỗi vị trí ô phải duy nhất.")
    for question, sources in retrieval.items():
        require(bool(normalize(question)) and isinstance(sources,list), "câu hỏi cần danh sách nguồn.")
        for item in sources:
            require(isinstance(item,dict) and isinstance(item.get("doc"),str)
                    and type(item.get("page")) is int and item["page"]>0
                    and type(item.get("grade")) is int and 0<=item["grade"]<=10,
                    "nguồn cần doc, page từ 1 và grade từ 0 đến 10.")
        require(len({(r["doc"],r["page"]) for r in sources})==len(sources), "nguồn trong câu hỏi bị trùng.")
    return {"k":k,"ocr":ocr,"retrieval":{normalize(q):refs for q,refs in retrieval.items()}}
