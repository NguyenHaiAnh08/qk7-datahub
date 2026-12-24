"""Constrain Qwen output to source claims / Giới hạn đầu ra Qwen thành ý có nguồn."""
import json
import re


# Each line: the model's own sentence plus at most three source quotes proving it, so a cut-off answer loses one line.
# Mỗi dòng: câu model tự viết kèm tối đa ba trích dẫn nguồn chứng minh, để khi bị cắt chỉ mất một dòng.
GRAMMAR = r'''
root ::= item ("\n" item)* "\n"?
item ::= claim | "[THIẾU]"
claim ::= "{\"text\":" space text space ",\"sources\":" space "[" space ref (space "," space ref){0,2} space "]}"
ref ::= "{\"id\":" space integer space ",\"quote\":" space string space "}"
integer ::= [1-9] [0-9]{0,17}
string ::= "\"" ([^"\\\x00-\x1F] | "\\" ["\\/bfnrt])* "\""
text ::= "\"" ([^"\\\x00-\x1F] | "\\" ["\\/bfnrt])* [.!?…:;)”»’] "\""
space ::= " "?
'''
# The model's own sentence closes only after closing punctuation: a straight quote it writes mid-sentence cannot end
# the string early and cut the sentence (Q073: "…không tiếp tục cách làm "). Quotes copied from sources may end anyhow.
# Câu model tự viết chỉ được đóng sau dấu kết câu: ngoặc thẳng model viết giữa câu không thể đóng chuỗi sớm và làm
# cụt câu (Q073). Trích dẫn chép từ nguồn được kết thúc tùy ý.
# At most one space between tokens: an unbounded space rule let the model pad forever after a string closed early,
# until the output cap (Q073: 251 s). / Tối đa một dấu cách giữa các ký hiệu: quy tắc không giới hạn cho model chèn
# dấu cách mãi sau khi chuỗi bị đóng sớm, tới trần token ra (Q073: 251 giây).

# Characters a copied source cannot carry inside a JSON string without escaping: a straight double quote ends the
# string early, a control character is not allowed at all. Curly quotes read the same to the verifier (QUOTES folds
# every quote mark), so copying stays verbatim. / Ký tự mà nguồn được chép không thể nằm trong chuỗi JSON nếu không
# thoát: ngoặc kép thẳng đóng chuỗi sớm, ký tự điều khiển bị cấm. Ngoặc cong được bộ kiểm chứng coi như nhau (QUOTES
# gộp mọi kiểu ngoặc), nên chép vẫn là nguyên văn.
OPENING = re.compile(r'(^|[\s(\[{\-–—/:;,])"', re.M)
CONTROL = re.compile(r"[\x00-\x09\x0b-\x1f\x7f]")


def json_safe(text):
    """Text whose every character a model can copy into a JSON string as is.
    Văn bản mà mọi ký tự đều chép thẳng được vào chuỗi JSON."""
    text = CONTROL.sub(" ", text)
    return OPENING.sub(lambda m: m[1] + "\u201c", text).replace('"', "\u201d")


CLAIM_NOTE = ('\nViết text bằng lời của mình, ngắn gọn, đúng trọng tâm câu hỏi; giữ nguyên số liệu, đơn vị, ngày tháng, '
              'tên riêng và từ phủ định như nguồn. Trong text và quote, dùng ngoặc kép cong “ ” thay cho ngoặc kép '
              'thẳng. text nêu thẳng đáp án, không viết kiểu “tôi xin trích dẫn”. Không chào hỏi, không thêm số hiệu, '
              'ngày tháng, tên văn bản hay chi tiết không có trong quote. quote chép nguyên văn trọn câu nguồn chứng '
              'minh ý, không rút gọn, không dùng “...”. Câu hỏi nhiều vế: mỗi vế một dòng. Câu hỏi liệt kê, tóm tắt: '
              'không viết câu dẫn chung chung; mỗi nội dung là một dòng riêng có quote. Ví dụ {"text":"Hạn nộp hồ sơ '
              'là thứ Hai.","sources":[{"id":42,"quote":"Hồ sơ phải nộp trước thứ Hai."}]}.')


def stream_claims(client, url, prompt, output, see=None):
    """Prefill thinking completion before claims; `see` receives each frame for token timings.
    Đóng phần thinking trước khi sinh ý có nguồn; `see` nhận từng khung để lấy số token, thời gian."""
    safe_prompt = json_safe(prompt).replace("<|", "＜|").replace("<think>", "＜think>").replace("</think>", "＜/think>")
    safe_prompt += CLAIM_NOTE
    chat = ("<|im_start|>user\n" + safe_prompt + "<|im_end|>\n"
            "<|im_start|>assistant\n<think>\n\n</think>\n\n")
    request = {"prompt": chat, "grammar": GRAMMAR, "n_predict": output,
               "temperature": 0, "stream": True, "cache_prompt": True,
               "stop": ["<|im_end|>"]}
    with client.stream("POST", url + "/completion", json=request) as response:
        response.raise_for_status()
        for line in response.iter_lines():
            if not line.startswith("data: ") or line == "data: [DONE]":
                continue
            frame = json.loads(line[6:])
            if see:
                see(frame)
            stop = frame.get("stop_type")
            yield frame.get("content") or "", ("length" if stop == "limit" else stop) if frame.get("stop") else None
