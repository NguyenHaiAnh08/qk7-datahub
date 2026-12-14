"""Find repeated lexical runs; never remove them without source verification. / Tìm cụm từ lặp; không xóa khi chưa xác minh nguồn."""
import re
from .engine_edits import Edit
from .grammar_checks import validate_grammar


def repeated_edits(text, max_words=8):
    """Return bounded adjacent repetitions, preserving punctuation and offsets. / Trả cụm lặp liền kề có giới hạn, giữ dấu câu và offset."""
    tokens = list(re.finditer(r'[^\W\d_]+', text, re.UNICODE))
    values = [m.group().casefold() for m in tokens]
    # Prefer the longest matching run, avoiding nested duplicate suggestions. / Ưu tiên cụm khớp dài nhất để tránh gợi ý trùng lồng nhau.
    used = set()
    for i in range(len(tokens)):
        for k in range(min(max_words, (len(tokens)-i)//2), 0, -1):
            if values[i:i+k] != values[i+k:i+2*k]:
                continue
            if not all(text[tokens[j].end():tokens[j+1].start()].isspace() for j in range(i,i+2*k-1)):
                continue
            a,b=tokens[i].start(),tokens[i+2*k-1].end()
            if any(j in used for j in range(i,i+2*k)):
                continue
            edit=Edit('thua_tu',text[a:b],text[a:tokens[i+k-1].end()],
                      'Cụm từ lặp liền kề; cần đối chiếu nguồn.',a)
            if validate_grammar(text,edit):
                used.update(range(i,i+2*k))
                yield edit
                break
