"""Let a reworded sentence stand when it keeps the source's meaning, instead of forcing the source's exact words.
Giữ câu diễn đạt lại khi nó đúng nghĩa nguồn, thay vì ép dùng đúng nguyên văn.

fact_check decides everything a rule can decide: figures, dates, names, negation, opposite words. Only a sentence whose
sole difference is its wording gets here, and the local model is asked one yes/no question about it. Any doubt, error or
"no" keeps the safe path: the verbatim source quote.
fact_check quyết định mọi điều luật xét được: số liệu, ngày tháng, tên riêng, phủ định, từ trái nghĩa. Chỉ câu khác mỗi
lời văn mới tới đây và model cục bộ được hỏi một câu đúng/sai. Còn nghi ngờ, lỗi hoặc "sai" thì đi đường an toàn: nguyên văn nguồn.
"""
import re

from ingestion_services.flow_metrics import report, stage

TIMEOUT = 45
JUDGED, REWORDED = 20, 6   # Sentences per answer. / Số câu cho mỗi câu trả lời.
WRITING = """Dựa vào NGUỒN, viết một hoặc hai câu văn trả lời CÂU HỎI bằng lời của bạn.
Giữ đúng số liệu, đơn vị, ngày tháng, tên riêng và từ phủ định của NGUỒN; giữ đủ các ý chính; không thêm điều NGUỒN không nói.
Không chào hỏi, không nhắc tới "nguồn" hay "câu hỏi". Chỉ viết câu trả lời.

CÂU HỎI: {question}
NGUỒN: {quote}"""
BRIEF = """Viết gọn Ý thành một câu dưới 25 từ bằng lời của bạn, không đánh số thứ tự.
Giữ đúng số liệu, ngày tháng, tên riêng, từ phủ định; không thêm điều Ý không nói. Chỉ viết câu đó.

Ý: {quote}"""
GRAMMAR = 'root ::= "ĐÚNG" | "SAI"'
RULES = """So sánh CÂU với NGUỒN và chỉ trả lời một từ: ĐÚNG hoặc SAI.
ĐÚNG: mọi điều CÂU khẳng định đều có trong NGUỒN; được dùng từ đồng nghĩa, rút gọn, đổi trật tự, bỏ bớt chi tiết.
SAI: CÂU đổi chủ thể, đối tượng, địa điểm, điều kiện hoặc mức độ sang thứ khác; đảo nghĩa; hoặc thêm điều NGUỒN không nói.
Ví dụ
NGUỒN: Trường học tổ chức khám sức khỏe định kỳ cho học sinh. CÂU: Học sinh được nhà trường khám sức khỏe định kỳ. → ĐÚNG
NGUỒN: Trường học tổ chức khám sức khỏe định kỳ cho học sinh. CÂU: Giáo viên được nhà trường khám sức khỏe định kỳ. → SAI
NGUỒN: Người dân được vay vốn khi có hợp đồng lao động. CÂU: Người dân được vay vốn khi có tài sản thế chấp. → SAI
NGUỒN: Xe buýt là phương tiện đi lại chính của thành phố. CÂU: Xe buýt chỉ là phương tiện đi lại thứ yếu của thành phố. → SAI"""

# A salutation, then clauses that only talk about answering. / Lời thưa, rồi các vế chỉ nói về việc trả lời.
SALUTE = re.compile(r"^\s*(?:thưa\s+)?đồng chí\s*[,:]\s*", re.I)
ABOUT = re.compile(r"^(?:theo|dựa (?:trên|vào|theo)|căn cứ|để trả lời|qua)\b[^,:\d]{0,140}?\b(?:nguồn|tài liệu|câu hỏi|yêu cầu|người hỏi|thông tin|dữ liệu)\b"
                   r"[^,:\d]{0,140}[,:]\s*", re.I)
REPORTING = re.compile(r"^tôi (?:xin|xin được|được)?\s*(?:báo cáo|báo|thông tin|trả lời|cho biết|nêu)\s*(?:rằng|là|như sau)?\s*[,:]?\s*", re.I)


def plain(text):
    """The sentence without its salutation and talk about answering; unchanged when nothing would be left.
    Câu bỏ lời thưa và phần nói về việc trả lời; giữ nguyên khi bỏ xong không còn gì."""
    body = SALUTE.sub("", text)
    for pattern in (ABOUT, REPORTING):
        match = pattern.match(body)
        # A clause naming something (a document, a body) is a fact and stays. / Vế có tên riêng là dữ kiện nên giữ lại.
        if match and not re.search(r"\s[A-ZĐ]", match.group()):
            body = body[match.end():]
    return body[:1].upper() + body[1:] if len(body.split()) >= 3 else text


def _ask(client, url, prompt, tokens, grammar=None):
    """One short deterministic reply of the resident model. / Một câu trả lời ngắn, tất định của model thường trú."""
    body = {"messages": [{"role": "user", "content": prompt}], "temperature": 0, "max_tokens": tokens, "stream": False,
            "cache_prompt": True, "chat_template_kwargs": {"enable_thinking": False}}
    from model_services import generation_usage
    # Its tokens count in the turn's metrics. / Số token của lần gọi này tính vào số đo lượt.
    with generation_usage.call() as usage:
        response = client.post(url + "/v1/chat/completions", json=dict(body, grammar=grammar) if grammar else body, timeout=TIMEOUT)
        response.raise_for_status()
        choice = usage.see(response.json())["choices"][0]
    # A cut-off sentence is no sentence. / Câu bị cắt dở không tính là câu.
    return "" if choice.get("finish_reason") == "length" and not grammar else (choice["message"].get("content") or "").strip()


class Editor:
    """The local model as judge of a reworded sentence and as writer of a replacement for a rejected one.
    Model cục bộ trong vai người xét câu diễn đạt lại và người viết câu thay cho câu bị loại."""

    def __init__(self, root, name, budget):
        """Same model and context as the answer, so no reload. / Cùng model và ngữ cảnh với câu trả lời nên không nạp lại."""
        self.root, self.name, self.budget = root, name, budget

    def _each(self, label, pairs, ask):
        """ask(client, url, key, value) for each pair, or None when the model fails. / Hỏi từng cặp, None khi model lỗi."""
        from model_services import llama_runtime

        with stage(label):
            try:
                with llama_runtime.service(self.root, self.name, self.budget) as (client, url):
                    return {key: ask(client, url, key, value) for key, value in pairs}
            except Exception as exc:  # The source quote still answers. / Vẫn còn trích dẫn nguồn để trả lời.
                report(label, {"Lỗi": llama_runtime.error_reason(exc)})
                return None

    def judge(self, pairs):
        """Set of keys true to their source, None without a verdict; `pairs` maps a sentence, or (sentence, source ids),
        to the source text. Tập khóa đúng với nguồn, None khi không có kết luận; `pairs` ánh xạ câu, hoặc (câu, mã nguồn),
        sang chữ nguồn."""
        answers = self._each("Xét nghĩa câu diễn đạt lại", list(pairs.items())[:JUDGED], lambda client, url, key, source: _ask(
            client, url, f"{RULES}\n\nNGUỒN: {source}\nCÂU: {key[0] if isinstance(key, tuple) else key}\n→", 6, GRAMMAR))
        if answers is None:
            return None
        kept = {text for text, answer in answers.items() if answer == "ĐÚNG"}
        report("Xét nghĩa", {"Câu cần xét": len(pairs), "Giữ lời văn": len(kept)})
        return kept

    def reword(self, question, quotes, brief=False):
        """One sentence answering the question from each quote, or a shorter listed point when brief; failures are left out.
        Một câu trả lời câu hỏi từ mỗi trích dẫn, hoặc một ý liệt kê gọn hơn khi brief; câu không viết được thì bỏ qua."""
        answers = self._each("Viết lại câu bị loại", [(quote, None) for quote in quotes[:REWORDED]], lambda client, url, quote, _: _ask(
            client, url, (BRIEF if brief else WRITING).format(question=question, quote=quote), 220))
        return {quote: plain(" ".join(text.split())) for quote, text in (answers or {}).items() if text}
