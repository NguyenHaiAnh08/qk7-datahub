"""Turn local model output into Vietnamese proofreading suggestions. / Chuyển đầu ra model cục bộ thành gợi ý rà soát tiếng Việt."""

from collections import OrderedDict, defaultdict
from dataclasses import replace
from functools import partial
import json
import re
from time import monotonic
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

from .document_types import Part
from .word_mapping import clean
from .model_names import BARTPHO_MODEL
from .word_mapping import occurrences, verified_offset, resolve_target
from .grammar_checks import (POLICY_VERSION, LOG, reject, validate_grammar, expand_insertion,
                            paragraph_edit, tokens, context_hints)
from .grammar_review import review_candidates

from .engine_edits import (
    DEFAULT_MODEL,
    KINDS,
    VALID_SPELLING_CONTEXT,
    PROPERTIES,
    SCHEMA,
    SPELL_REVIEW_SCHEMA,
    SPELL_REVIEW_SYSTEM,
    SYSTEM,
    SENTENCE_END,
    BARTPHO_TONES,
    BARTPHO_TONE_PATTERN,
    BARTPHO_PUNCTUATION,
    MISSING_SYSTEM,
    added_word_spans,
    correction_preview,
    without_marks,
    Edit,
    bartpho_tone,
    spelling_context_allows,
    looks_like_typo,
    spelling_edits,
    vit5_sentence,
    missing_edits,
    sentence_spans
)

class OllamaUnavailable(RuntimeError):
    pass

def request_ollama(endpoint, payload=None, timeout=8):
    """Send a local-only HTTP request to Ollama. / Gửi yêu cầu HTTP chỉ tới Ollama cục bộ."""
    data = None if payload is None else json.dumps(payload, ensure_ascii=False).encode("utf-8")
    request = Request(
        "http://127.0.0.1:11434" + endpoint, data=data,
        headers={"Content-Type": "application/json"},
    )
    opener = build_opener(ProxyHandler({}), NoRedirect())
    try:
        with opener.open(request, timeout=timeout) as response:
            return json.load(response)
    except HTTPError as exc:
        body = exc.read(4096).decode("utf-8", errors="replace")
        if exc.code == 404:
            raise OllamaUnavailable(f"Ollama báo lỗi {exc.code}. {body}") from exc
        raise RuntimeError(f"Ollama báo lỗi {exc.code}. {body}") from exc
    except (URLError, TimeoutError, OSError) as exc:
        raise OllamaUnavailable(
            "Không nhận được phản hồi từ Ollama trên máy. Hãy mở Ollama hoặc chạy "
            "ollama serve. Nếu đang tải mô hình, hãy chờ rồi rà lại."
        ) from exc

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

def local_models():
    return tuple(
        item["name"] for item in request_ollama("/api/tags").get("models", [])
        if isinstance(item.get("name"), str) and "cloud" not in item["name"].lower()
        and "embed" not in item["name"].lower()
    )

def check_model(name):
    if name not in local_models():
        raise OllamaUnavailable(f"Chưa thấy mô hình cục bộ {name!r}. Để cài, chạy ollama pull {DEFAULT_MODEL}.")
    info = request_ollama("/api/show", {"model": name})
    if info.get("remote_host") or info.get("remote_model") or re.search(
        r"(?im)^FROM\s+https?://", info.get("modelfile", "")
    ):
        raise RuntimeError("Hãy chọn một mô hình được lưu và chạy trên máy.")
    if "embedding" in info.get("capabilities", []) and "completion" not in info["capabilities"]:
        raise RuntimeError("Hãy chọn mô hình có khả năng sinh văn bản.")

def spelling_needs_review(text, edit):
    """Prioritize isolated words that can be valid spoken forms. / Ưu tiên kiểm định những từ đứng riêng có thể đọc thành tiếng hợp lệ."""
    if edit.kind != "chinh_ta" or edit.start is None or edit.original.casefold() == edit.suggestion.casefold():
        return False
    end = edit.start + len(edit.original)
    corrected = text[:edit.start] + edit.suggestion + text[end:]
    if any(match.start() < edit.start + len(edit.suggestion) and match.end() > edit.start
           for match in VALID_SPELLING_CONTEXT.finditer(corrected)):
        return False
    words = re.findall(r"\w+", without_marks(edit.original.casefold()))
    return bool(words) and all(re.search(r"[aeiouy]", word) for word in words)

def review_spelling(model, texts, groups):
    """Review meaning-changing alternatives with local Ollama. / Đối chiếu các phương án có thể đổi nghĩa bằng Ollama cục bộ."""
    items, candidates = [], {}
    for index, (text, edits) in enumerate(zip(texts, groups, strict=True)):
        for edit in edits:
            if not spelling_needs_review(text, edit):
                continue
            identifier = len(items) + 1
            for start, sentence in sentence_spans(text):
                if start <= edit.start < start + len(sentence):
                    break
            else:
                start, sentence = 0, text
            offset = edit.start - start
            if offset + len(edit.original) > len(sentence):
                start, sentence, offset = 0, text, edit.start
            items.append({"id": identifier, "ngữ_cảnh": text, "câu_gốc": sentence,
                          "gốc": edit.original, "sửa": edit.suggestion,
                          "câu_sửa": sentence[:offset] + edit.suggestion + sentence[offset + len(edit.original):]})
            candidates[index, edit] = identifier
    if not items:
        return groups
    allowed = set()
    # Split large error batches while retaining context. / Chia nhỏ để giữ đủ ngữ cảnh khi có nhiều lỗi trong một lô.
    for start in range(0, len(items), 8):
        answer = request_ollama("/api/generate", {
            "model": model, "system": SPELL_REVIEW_SYSTEM, "think": False, "stream": False,
            "prompt": json.dumps(items[start:start + 8], ensure_ascii=False), "format": SPELL_REVIEW_SCHEMA,
            "options": {"temperature": 0, "num_ctx": 8192, "num_predict": 256},
        }, timeout=25)
        if answer.get("done_reason") == "length":
            raise ValueError("Ollama trả kết quả kiểm định chưa đầy đủ.")
        confirmed = json.loads(answer["response"])["xac_nhan"]
        if not isinstance(confirmed, list) or any(type(identifier) is not int for identifier in confirmed):
            raise ValueError("Ollama trả kết quả kiểm định sai định dạng.")
        allowed.update(identifier for identifier in confirmed if start < identifier <= min(start + 8, len(items)))
    return [tuple(edit for edit in edits if (index, edit) not in candidates or candidates[index, edit] in allowed)
            for index, edits in enumerate(groups)]

def scan_batch(model, texts, hints=None, accepted=None, missing_only=False, spelling_only=False, contexts=None):
    """Validate structured model output against exact source occurrences. / Kiểm tra đầu ra có cấu trúc theo đúng vị trí xuất hiện trong nguồn."""
    items = []
    for index, text in enumerate(texts, 1):
        item = {"id": index, "van_ban": text}
        if contexts and any(contexts.get(text, ())):
            item["ngu_canh_lien_ke"] = contexts[text]
        if hints and hints[text]:
            item["tu_dien_ca_nhan"] = [{"goc": old, "sua": new} for old, new in hints[text]]
        if accepted and accepted[text]:
            item["giu_nguyen"] = accepted[text]
        items.append(item)
    request_text = json.dumps(items, ensure_ascii=False)
    answer = request_ollama("/api/generate", {
        "model": model,
        "system": (MISSING_SYSTEM if missing_only else SYSTEM) + "\nVới mỗi lỗi, trả thêm context_before và context_after: trích nguyên văn tối đa 40 ký tự ngay trước và sau lỗi, hoặc chuỗi rỗng ở đầu/cuối mục. Giữ nguyên khoảng trắng.",
        "prompt": ("Rà đúng các mục văn bản sau. Nếu có tu_dien_ca_nhan, đây là các cặp "
                   "đã được người dùng sửa trước đó. Chỉ gợi ý dùng cặp phù hợp ngữ cảnh hiện tại. "
                   "Giữ nguyên cách viết chính xác của các mục trong giu_nguyen, vẫn rà lỗi ở phần còn lại. Dùng ngu_canh_lien_ke (trước, sau) chỉ để hiểu câu; goc phải nằm hoàn toàn trong van_ban.\n"
                   + request_text),
        "think": False,
        "stream": False,
        "format": SCHEMA,
        "options": {"temperature": 0, "num_ctx": 8192, "num_predict": 2048},
    }, timeout=max(10,min(240,int(__import__("os").getenv("RAG_V5_REQUEST_TIMEOUT","90")))))
    if answer.get("done_reason") == "length":
        if len(texts) > 1:
            pivot = len(texts) // 2
            return (scan_batch(model, texts[:pivot], hints, accepted, missing_only, spelling_only, contexts)
                    + scan_batch(model, texts[pivot:], hints, accepted, missing_only, spelling_only, contexts))
        raise RuntimeError("Mô hình trả lời quá dài. Hãy thử lại với một mô hình khác.")
    try:
        errors = json.loads(answer["response"])["loi"]
        if not isinstance(errors, list):
            raise TypeError
    except (KeyError, TypeError, ValueError) as exc:
        raise RuntimeError("Mô hình trả kết quả sai định dạng. Hãy thử lại hoặc đổi mô hình.") from exc
    grouped = [[] for _ in texts]
    for item in errors:
        if not isinstance(item, dict):
            continue
        index = item.get("id")
        if type(index) is not int or not 1 <= index <= len(texts):
            continue
        kind = item.get("loai")
        if (missing_only and kind == "chinh_ta") or (spelling_only and kind != "chinh_ta"):
            continue
        fields = [item.get(key) for key in ("goc", "sua", "ly_do")]
        if not isinstance(kind, str) or kind not in KINDS or not all(isinstance(x, str) for x in fields):
            continue
        original, suggestion, reason = map(clean, fields)
        if not original or not suggestion or original == suggestion or original not in texts[index - 1]:
            continue
        excerpt = texts[index - 1]
        occurrences = list(re.finditer(r"(?<!\w)" + re.escape(original) + r"(?!\w)", excerpt))
        if len(occurrences) != 1:
            before, after = item.get('context_before'), item.get('context_after')
            if not isinstance(before, str) or not isinstance(after, str) or not (before or after):
                continue
            occurrences = [m for m in occurrences
                           if (excerpt[:m.start()].endswith(before) if before else m.start() == 0)
                           and (excerpt[m.end():].startswith(after) if after else m.end() == len(excerpt))]
            if len(occurrences) != 1:
                continue
        start = occurrences[0].start()
        if kind == "chinh_ta":
            if not spelling_context_allows(excerpt, start, original, suggestion):
                continue
            old_words = re.findall(r"\w+", original)
            new_words = re.findall(r"\w+", suggestion)
            if old_words == new_words or (len(new_words) != len(old_words)
                                         and "".join(new_words).casefold() != "".join(old_words).casefold()):
                continue
            if original.casefold() == suggestion.casefold():
                reason = "Sửa cách viết hoa."
            elif without_marks(original) == without_marks(suggestion):
                reason = "Sửa dấu trong cụm từ."
        edit = Edit(kind, original, suggestion, reason, start)
        if kind in {"thieu_tu", "thua_tu"}:
            if not validate_grammar(excerpt, edit):
                continue
            edit = expand_insertion(excerpt, edit)
            if edit is None:
                continue
        else:
            # Spelling may not rewrite unrelated words, punctuation or numbers. / Sửa chính tả không được đổi từ, dấu câu hoặc số không liên quan.
            old_tokens = [m.group() for m in tokens(original)]
            new_tokens = [m.group() for m in tokens(suggestion)]
            if ([x for x in old_tokens if not x.isalpha()] !=
                    [x for x in new_tokens if not x.isalpha()]):
                reject("SPELL_PROTECTED_TOKEN", edit)
                continue
            if len(old_words) == len(new_words) and any(
                a != b and not looks_like_typo(a, b) for a, b in zip(old_words, new_words)
            ):
                reject("SPELL_LEXICAL_REWRITE", edit)
                continue
        original, suggestion, start = edit.original, edit.suggestion, edit.start
        if not any((old.kind, old.original, old.suggestion, old.start) == (kind, original, suggestion, start)
                   for old in grouped[index - 1]):
            grouped[index - 1].append(edit)
    return tuple(tuple(edits) for edits in grouped)

def segments(parts, target=240, limit=420):
    """Split text while preserving original paragraph offsets. / Tách chữ nhưng giữ offset đoạn gốc."""
    for part in parts:
        remaining = part.text
        offset = part.offset
        while len(remaining) > target:
            sentence_ends = list(SENTENCE_END.finditer(remaining, 0, limit))
            nearby = [item.end() for item in sentence_ends if target // 2 <= item.end() <= target]
            if nearby:
                cut = nearby[-1]
            elif later := next((item.end() for item in sentence_ends if item.end() > target), None):
                cut = later
            elif len(remaining) <= limit:
                break
            else:
                cut = remaining.rfind(" ", target, limit)
                if cut < 0:
                    cut = limit
            yield replace(part, text=remaining[:cut].strip(), offset=offset)
            rest = remaining[cut:]
            remaining = rest.lstrip()
            offset += cut + len(rest) - len(remaining)
        if remaining:
            yield replace(part, text=remaining, offset=offset)

def relocate_edits(rows, previous, current, old_document=None, new_document=None):
    """Remap through full paragraphs, never reconstruct offsets with invented spaces. / Ánh xạ qua toàn đoạn, không dựng offset bằng khoảng trắng tự thêm."""
    if old_document is None or new_document is None:
        return
    old_groups, new_groups = defaultdict(list), defaultdict(list)
    for part in old_document.parts:
        old_groups[part.filepath].append(part)
    for part in new_document.parts:
        new_groups[part.filepath].append(part)
    new_segments = defaultdict(list)
    for part in current:
        new_segments[(part.filepath, part.location)].append(part)
    for part, edit in rows:
        start = verified_offset(part.text, edit.original, edit.start)
        if start is None:
            continue
        old = old_groups[part.filepath]
        new = new_groups[part.filepath]
        i = next((i for i, item in enumerate(old) if item.location == part.location), None)
        if i is None:
            continue
        # PDF locations are page-based; do not move errors across pages. / Vị trí PDF theo trang; không chuyển lỗi sang trang khác.
        if part.page is not None or part.paragraph is None:
            if part in current:
                yield part, edit, part, edit
            continue
        resolved = resolve_target([x.text for x in old], [x.text for x in new],
                                  (i+1, part.offset+start, edit.original, old[i].text))
        if not resolved:
            continue
        j, offset, original, _ = resolved
        destination = new[j-1]
        # Grammar decisions depend on the entire paragraph, not only the surviving span. / Quyết định ngữ pháp dựa trên toàn đoạn, không chỉ phần còn khớp.
        if edit.kind != "chinh_ta" and old[i].text != destination.text:
            continue
        for segment in new_segments[(destination.filepath, destination.location)]:
            relative = offset - segment.offset
            if verified_offset(segment.text, original, relative) is not None:
                yield part, edit, segment, replace(edit, start=relative)
                break

class Scanner:
    def __init__(self):
        self.cache = OrderedDict()
        self.sentences = OrderedDict()
        self.last_review_degraded = False

    def correct_sentences(self, corrector, model, sentences, cancelled):
        """Reuse local inference for identical sentence inputs. / Dùng lại suy luận cục bộ cho câu đầu vào giống nhau."""
        results = {}
        unique = dict.fromkeys(sentences)
        for sentence in unique:
            key = model, sentence
            if key in self.sentences:
                self.sentences.move_to_end(key)
                results[sentence] = self.sentences[key]
        pending = [sentence for sentence in unique if sentence not in results]
        if pending:
            corrected = corrector.correct(model, pending, cancelled)
            if corrected is None:
                return None
            if len(corrected) != len(pending):
                raise RuntimeError("Mô hình trả về sai số lượng câu.")
            for sentence, text in zip(pending, corrected, strict=True):
                results[sentence] = self.sentences[model, sentence] = text
                if len(self.sentences) > 1200:
                    self.sentences.popitem(last=False)
        return [results[sentence] for sentence in sentences]

    def scan(self, document, model, cancelled, publish, glossary=(), accepted=(), *,
             missing_only=False, spelling_only=False, corrector=None, priority=(), spelling_reviewer=None):
        """Review batches and cache validated model edits. / Rà soát theo lô và cache sửa đổi đã kiểm tra."""
        self.last_review_degraded = False
        if cancelled.is_set():
            return
        if corrector is None:
            check_model(model)
            if not missing_only:
                spelling_reviewer = model
        reviewer_checked = corrector is None
        reviewer_failed = False
        parts = list(segments(document.parts))
        texts = dict.fromkeys(part.text for part in parts)
        patterns = [(re.compile(r"(?<!\w)" + re.escape(old) + r"(?!\w)", re.I), (old, new))
                    for old, new in glossary if old not in accepted]
        hints = {text: tuple(pair for pattern, pair in patterns if pattern.search(text))[:12]
                 for text in texts}
        protected = [(re.compile(r"(?<!\w)" + re.escape(term) + r"(?!\w)"), term) for term in accepted]
        keep = {text: tuple(term for pattern, term in protected if pattern.search(text))[:24] for text in texts}
        parents = {(p.filepath, p.location, p.paragraph): p.text for p in document.parts}
        contexts = context_hints(parts, parents)
        keys = {text: (POLICY_VERSION, model, missing_only, spelling_only, spelling_reviewer, text, hints[text], keep[text], contexts[text])
                for text in texts}
        results = {text: self.cache[key] for text, key in keys.items() if key in self.cache}
        pending = [text for text in texts if text not in results]
        pending.sort(key=lambda text: text not in priority)
        total = len(pending)

        # Segment caches contain candidates only. Review each occurrence in its own paragraph. / Cache đoạn con chỉ giữ ứng viên; rà từng lần xuất hiện trong ngữ cảnh riêng.
        decisions, review_state = {}, {}
        grammar_model = model if corrector is None else None

        def report(processed):
            rows, pending_review = [], {}
            for part in parts:
                for edit in results.get(part.text, ()):
                    if edit.kind == "chinh_ta":
                        rows.append((part, edit))
                        continue
                    parent = parents.get((part.filepath, part.location, part.paragraph), "")
                    absolute = paragraph_edit(part, parent, edit)
                    if absolute is None:
                        continue
                    key = (parent, absolute)
                    if key not in decisions:
                        pending_review[key] = (parent, absolute)
                    rows.append((part, edit, key))
            if pending_review and not cancelled.is_set():
                keys_to_review = list(pending_review)
                allowed = review_candidates(request_ollama, grammar_model,
                                            list(pending_review.values()), cancelled, review_state)
                decisions.update((key, i in allowed) for i, key in enumerate(keys_to_review))
                if review_state.get('unavailable'):
                    self.last_review_degraded = True
            if not cancelled.is_set():
                visible = [(r[0], r[1]) for r in rows if len(r) == 2 or decisions.get(r[2], False)]
                publish(processed, total, visible, results.keys())

        report(0)
        processed = 0
        last_report = None
        while processed < total and not cancelled.is_set():
            batch = [pending[processed]]
            size = len(batch[0])
            batch_size = 2 if corrector else 6
            for text in pending[processed + 1:processed + batch_size]:
                if size + len(text) > 1350:
                    break
                batch.append(text)
                size += len(text)
            if corrector:
                groups = [list(sentence_spans(text)) for text in batch]
                if missing_only:
                    groups = [[(start, sentence) for start, sentence in group if vit5_sentence(sentence)]
                              for group in groups]
                sentences = [sentence for group in groups for _, sentence in group]
                if model == BARTPHO_MODEL:
                    sentences = [bartpho_tone(text.translate(BARTPHO_PUNCTUATION)) for text in sentences]
                corrected = self.correct_sentences(corrector, model, sentences, cancelled)
                if corrected is None:
                    return
                outputs = iter(corrected)
                extract = missing_edits if missing_only else partial(spelling_edits, bartpho=model == BARTPHO_MODEL)
                scanned = [tuple(edit for start, sentence in group
                                 for edit in extract(sentence, next(outputs), start)) for group in groups]
            elif missing_only:
                scanned = scan_batch(model, batch, hints, keep, missing_only=True, contexts=contexts)
            elif spelling_only:
                scanned = scan_batch(model, batch, hints, keep, spelling_only=True, contexts=contexts)
            else:
                scanned = scan_batch(model, batch, hints, keep, contexts=contexts)
            if cancelled.is_set():
                return
            LOG.info("SCAN_BATCH model=%s segments=%s candidates=%s", model, len(batch), sum(map(len, scanned)))
            needs_review = spelling_reviewer and any(spelling_needs_review(text, edit)
                                                     for text, edits in zip(batch, scanned) for edit in edits)
            if needs_review and not reviewer_failed:
                try:
                    if not reviewer_checked:
                        check_model(spelling_reviewer)
                        reviewer_checked = True
                    scanned = review_spelling(spelling_reviewer, batch, scanned)
                except (RuntimeError, KeyError, TypeError, ValueError):
                    # Keep the existing conservative filters when the reviewer is unavailable. / Giữ bộ lọc thận trọng hiện có khi bộ rà soát không khả dụng.
                    reviewer_failed = True
                    self.last_review_degraded = True
            if (not spelling_reviewer or reviewer_failed) and not missing_only:
                scanned = [tuple(replace(edit, reason=edit.reason + " Chưa kiểm định ngữ cảnh.")
                                 if spelling_needs_review(text, edit) else edit for edit in edits)
                           for text, edits in zip(batch, scanned, strict=True)]
            for text, edits in zip(batch, scanned, strict=True):
                results[text] = edits
                if not (needs_review and reviewer_failed):
                    self.cache[keys[text]] = edits
                    if len(self.cache) > 3000:
                        self.cache.popitem(last=False)
            processed += len(batch)
            now = monotonic()
            if not cancelled.is_set() and (processed == total or last_report is None or now - last_report >= 0.2):
                report(processed)
                last_report = monotonic()
