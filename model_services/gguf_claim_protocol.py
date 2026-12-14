"""Constrain Qwen output to source claims / Giới hạn đầu ra Qwen thành ý có nguồn."""
import json


# Each line: the model's own sentence plus at most three source quotes proving it, so a cut-off answer loses one line.
# Mỗi dòng: câu model tự viết kèm tối đa ba trích dẫn nguồn chứng minh, để khi bị cắt chỉ mất một dòng.
GRAMMAR = r'''
root ::= item ("\n" item)* "\n"?
item ::= claim | "[THIẾU]"
claim ::= "{\"text\":" space string space ",\"sources\":" space "[" space ref (space "," space ref){0,2} space "]}"
ref ::= "{\"id\":" space integer space ",\"quote\":" space string space "}"
integer ::= [1-9] [0-9]{0,17}
string ::= "\"" ([^"\\\x00-\x1F] | "\\" ["\\/bfnrt])* "\""
space ::= " "*
'''


CLAIM_NOTE = ('\nViết text bằng lời của mình, ngắn gọn, đúng trọng tâm câu hỏi; giữ nguyên số liệu, đơn vị, ngày tháng, '
              'tên riêng và từ phủ định như nguồn. Không chào hỏi, không thêm số hiệu, ngày tháng, tên văn bản '
              'hay chi tiết không có trong quote. quote chép nguyên văn trọn câu nguồn chứng minh ý, không rút gọn, '
              'không dùng "...". Câu hỏi nhiều vế: mỗi vế một dòng. Câu hỏi liệt kê, tóm tắt: không viết câu dẫn '
              'chung chung; mỗi nội dung là một dòng riêng có quote. Ví dụ {"text":"Hạn nộp hồ sơ là thứ Hai.",'
              '"sources":[{"id":42,"quote":"Hồ sơ phải nộp trước thứ Hai."}]}.')


def stream_claims(client, url, prompt, output):
    """Prefill thinking completion before claims / Đóng phần thinking trước khi sinh ý có nguồn."""
    safe_prompt = prompt.replace("<|", "＜|").replace("<think>", "＜think>").replace("</think>", "＜/think>")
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
            stop = frame.get("stop_type")
            yield frame.get("content") or "", ("length" if stop == "limit" else stop) if frame.get("stop") else None
