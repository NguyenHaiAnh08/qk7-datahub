"""The claim grammar always ends and every source character can be copied into it (Q073 #538).
Grammar ý luôn có điểm dừng và mọi ký tự nguồn đều chép được vào đó (Q073 #538)."""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Luong2_Truy_Van"))
sys.path.insert(0, str(ROOT))

from model_services import gguf_claim_protocol as protocol  # noqa: E402
from claim_support import canonical  # noqa: E402

SOURCE = ('Quan điểm thứ tư - Nhận diện đầy đủ các yếu tố bảo đảm tính "bền vững" trong xây dựng và phát '
          'triển Việt Nam trở thành quốc gia biển mạnh:')


def rules():
    return dict(line.split(" ::= ", 1) for line in protocol.GRAMMAR.strip().splitlines())


def test_no_filler_rule_repeats_without_bound():
    # Only string characters (content) may repeat freely; spaces between tokens are bounded.
    # Chỉ ký tự trong chuỗi (nội dung) được lặp tự do; dấu cách giữa các ký hiệu có giới hạn.
    assert rules()["space"] == '" "?'
    for name, body in rules().items():
        if name not in ("string", "text"):
            assert not re.search(r'\)\*|"\*|\]\*', body.replace('("\\n" item)*', "")), name


def test_own_sentence_closes_only_after_closing_punctuation():
    # A straight quote the model writes mid-sentence cannot end its sentence (Q073); source quotes stay free.
    # Ngoặc thẳng model viết giữa câu không thể kết thúc câu (Q073); trích dẫn nguồn vẫn tự do.
    grammar = rules()
    assert " text " in grammar["claim"] and " string " not in grammar["claim"]
    assert " string " in grammar["ref"]
    body = grammar["text"]
    assert body.startswith(grammar["string"][:-4]) and body.endswith('[.!?…:;)”»’] "\\""')
    closing = body[body.rindex("[") + 1:body.rindex("]")]
    for mark in ".!?…:;)”»’":
        assert mark in closing
    assert " " not in closing and '"' not in closing


def test_every_source_character_fits_a_json_string():
    text = protocol.json_safe(SOURCE + ' Kết luận "mở" (“đóng”)\x0c tab\tvà "cuối"\nDòng sau "x".')
    assert '"' not in text
    assert not re.search(r"[\x00-\x09\x0b-\x1f]", text)
    assert text.count("\n") == 1   # Line structure kept. / Giữ cấu trúc dòng.
    # Copied as is, the text makes a valid JSON string. / Chép nguyên văn thì vẫn là chuỗi JSON hợp lệ.
    for line in text.split("\n"):
        assert json.loads('"' + line + '"') == line


def test_opening_and_closing_marks_follow_the_words():
    assert protocol.json_safe('tính "bền vững" và ("mở")') == "tính “bền vững” và (“mở”)"


def test_a_copied_quote_still_matches_the_raw_source():
    # The verifier folds quote styles, so the curly copy is verbatim. / Bộ kiểm chứng gộp kiểu ngoặc nên bản cong vẫn nguyên văn.
    assert canonical(protocol.json_safe(SOURCE)) == canonical(SOURCE)


def test_both_generation_paths_send_the_safe_prompt(monkeypatch):
    sent = {}

    class Response:
        def raise_for_status(self):
            pass

        def iter_lines(self):
            return iter(["data: " + json.dumps({"content": "[THIẾU]", "stop": True, "stop_type": "eos"})])

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

    class Client:
        def stream(self, method, url, json):
            sent.update(json)
            return Response()

    list(protocol.stream_claims(Client(), "http://x", "#538 " + SOURCE, 10))
    source_part = sent["prompt"].split(protocol.CLAIM_NOTE)[0]
    assert '"' not in source_part and "“bền vững”" in source_part
    assert sent["grammar"] == protocol.GRAMMAR
    # The chat path builds its message from the same helper. / Đường chat dựng tin nhắn từ cùng hàm.
    runtime = (ROOT / "model_services" / "llama_runtime.py").read_text(encoding="utf-8")
    assert "json_safe(prompt) + CLAIM_NOTE" in runtime
