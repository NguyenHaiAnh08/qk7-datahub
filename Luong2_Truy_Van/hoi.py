"""Local query entry point / Điểm chạy truy vấn kho tài liệu cục bộ."""
import argparse
import os
import re
import sys
from dataclasses import replace
from time import perf_counter
from itertools import zip_longest
from pathlib import Path

BASE = Path(__file__).resolve().parent
if __package__ in (None, ""):
    sys.path.insert(0, str(BASE.parent))

from ingestion_services.flow_metrics import event, report, retrieved, stage
from evidence import PURPOSE_QUERY, check_evidence, gather
from facts import direct_facts
from source_facts import cited_sources, source_facts
from kiem import verify
from kho import Kho, open_source
from question_locate import locate_answer, locate_intent
from dev_mode.question_reader import form_rules, kinds_for, understand
from models_local import Models
from runtime_support.rag_policy import budget as rag_budget, complex_question
from model_services import llama_runtime
from storage.rag_cache import Cache, key as cache_key
from claim_support import CLAIM_FORMAT, parse_claim
from corpus_snapshot import CorpusSnapshot
from query_plan import QueryPlan, unanswered_parts, unnamed_articles
from session_context import open_history, recall, save_turn, session_question
from claim_verification import verify_lines
from cut_sentences import unfinished
from answer_review import review as review_answer
from part_retrieval import retrieve_parts
from query_prompt import build_prompt, pack_prompt
from question_types import LISTING, adapt_budget, classify
from fact_check import anchored_facts
from evidence_plan import plan_evidence
from evidence_gaps import fill_gaps
from ask_split import multi_ask
from section_evidence import attach_signers
from answer_composer import claim_item, compose
from answer_address import address
from semantic_review import identity as verifier_identity
from meaning_check import Editor
from missing_retry import cell_owners, open_parts, second_look, shared_cells
from runaway_guard import cut_short
from answer_code import fingerprint as answer_code
from role_binding import missing_asks
from answer_stream import collect, live_preview
from list_items import lists

from runtime_support.resource_paths import MODELS_DIR
from page_marks_answer import marks_question, marks_answer; from block_regions import block_answer, block_question

from query_helpers import (
    SOURCE_CODE, CLOCK, DATE, GUIDANCE, arguments, digest, Citations, citation_snapshot,
    temporal_facts, numeric_facts, verified_prose, prompt_evidence, agenda_links,
    named_document, document_words, content_terms, asks_about_named_file,
    STATUS_NAMES, NOT_READY, NOT_READY_PATTERN, STATUS_PATTERNS, DOCUMENT_QUERY, inventory_answer,
)

# Shown once, last, when the generation answering the question was cut short. / Hiện một lần, ở cuối, khi lượt sinh trả lời bị cắt.
TRUNCATED_NOTE = "Câu trả lời có thể chưa đầy đủ."

def execute(a):
    """Retrieve, verify and save answers / Truy xuất, xác minh và lưu câu trả lời."""
    started = perf_counter()
    first_verified = None
    with stage("Phân tích câu hỏi và chọn phạm vi"):
        q = a.question.strip()
        plan = QueryPlan.build(q, a.mode, a.image)
        mode = plan.mode
        a.as_of = plan.as_of
        if mode in ("image", "mixed") and not (a.image and a.image.is_file()):
            raise ValueError("Cần --image trỏ đến ảnh hiện có")
    # Sơ đồ 02 · Bước 2 · Tra kho, kết hợp ảnh với kho hoặc chỉ đọc ảnh đính kèm.
    # Nhánh image bỏ qua kho. Nhánh mixed giữ ảnh đến lúc sinh câu và kiểm chứng.
    kho = None if mode == "image" else Kho(a.config, a)
    scope = kho.scope() if kho and (mode != "count" or a.open is not None) else {}
    # Sơ đồ 02 · Bước 11 · Mở lại nguồn. Tra ID đoạn trong phạm vi hiện hành rồi mở đúng trang của bản gốc.
    if a.open is not None:
        return open_source(kho, scope, a.open)
    history = open_history(a)
    # Scope history by user, session and ACL; follow-ups reuse only turns in that scope. / Khóa lịch sử kết hợp người dùng, phiên và ACL. Câu hỏi nối tiếp chỉ lấy lượt trước trong cùng phạm vi này.
    owner = digest([a.user, a.session, sorted(a.acl)])
    last = recall(history, owner)
    plan = QueryPlan.build(q, mode, a.image, scope)
    rewritten = session_question(q, last, kho, scope)
    if rewritten != q:
        plan = replace(plan, question=rewritten, parts=(rewritten,))
    q = rewritten
    overview = plan.overview
    unresolved = False
    if mode == "search" and not a.doc and not plan.comparison and len(cited_sources(q, scope)) < 2:  # Openings cited from several sources keep them all / Trích đoạn nhiều nguồn giữ đủ nguồn
        a.doc = named_document(q, scope)
        if a.doc:
            scope = kho.scope()
        else:
            unresolved = bool(scope) and asks_about_named_file(q)
    # Apply the built-in guidance on every entry point, including the HTTP worker. / Áp dụng chỉ dẫn mặc định ở mọi điểm vào, kể cả worker HTTP.
    policy_file = BASE / "LUAT_TRA_LOI.txt"
    rules = GUIDANCE + "\n" + policy_file.read_text(encoding="utf-8-sig")
    if a.rules and a.rules.resolve() != policy_file.resolve():
        rules += "\n" + a.rules.read_text(encoding="utf-8-sig")
    # Dev option: the LLM reads the question first; otherwise rules spot place questions. / Tùy chọn Dev: LLM đọc câu hỏi trước; nếu không, luật nhận câu hỏi vị trí.
    intent = (understand(q, kho, a.models.resolve(), a.model or llama_runtime.DEFAULT_MODEL) or locate_intent(q)) if mode == "search" and scope else None
    rules += "\n" + form_rules(intent) if intent else ""
    corpus = CorpusSnapshot.capture(scope)
    publication_rows = {}
    ids = []
    spoken, lead = False, None  # lead: the model's lead-in line / câu dẫn của model

    def with_address(value):
        nonlocal spoken
        if spoken:
            return value
        spoken = True
        return address(value, q, lead)

    # Sơ đồ 02 · Bước 4 · Đếm và lọc theo trạng thái phiên bản mới nhất có quyền xem.
    if mode == "count":
        with stage("Lọc và thống kê tài liệu"):
            answer = inventory_answer(q, kho.inventory())
    elif unresolved:
        answer = "Chưa xác định được tài liệu được hỏi. Đồng chí có thể cung cấp tên tệp đầy đủ hoặc số hiệu văn bản."
    elif kho and scope and mode == "search" and (block_question(q) or marks_question(q)):  # Signer/recipient page region, then seals / Vùng ký, nơi nhận rồi dấu
        answer = block_answer(kho.db, scope, q) or (marks_answer(kho.db, scope, q) if marks_question(q) else "Chưa tìm thấy khối chữ ký hoặc nơi nhận trong tài liệu được hỏi.")
    elif (located := locate_answer(kho, scope, intent)):
        answer, publication_rows = located
        ids = list(publication_rows)
    elif kho and not scope and mode != "mixed":
        answer = ("Chưa tìm thấy tài liệu READY có hiệu lực đã xác minh tại thời điểm được hỏi."
                  if a.as_of else "Chưa tìm thấy tài liệu READY phù hợp với quyền và bộ lọc.")
    else:
        parts = plan.parts
        # Sơ đồ 02 · Bước 10 · Chọn model sinh. Dev dùng tag 4B; GX10 mặc định 9B, chọn 27B cho ảnh hoặc nhiều vế.
        # Tham số --model cho phép chỉ định trực tiếp.
        name = a.model or llama_runtime.DEFAULT_MODEL
        complex_query = complex_question(q, overview=overview, image=bool(a.image)) or len(parts) > 1
        policy = rag_budget(complex_query)
        # Output budget follows the question kind and sources found. / Ngân sách đầu ra theo dạng câu hỏi và số nguồn tìm được.
        kinds = kinds_for(intent, classify(q))
        reranking = getattr(kho, "reranking", True)
        models = Models(a.models.resolve(), kho.embedding if kho else "", name,
                        gguf_embedding=kho.gguf_embedding if kho else None, reranking=reranking)
        models.budget = policy
        # Scope caches by corpus, rules, model and user filters. / Phạm vi cache bao gồm kho, bản luật, mô hình và bộ lọc của người dùng.
        cache = Cache(getattr(kho, "root", None) if mode == "search" and not llama_runtime.external_host() else None)
        model = llama_runtime.model_path(a.models.resolve(), name)
        identity = (str(model), model.stat().st_mtime_ns, model.stat().st_size) if model else (name,)
        # The answer path's own code is in the key, so changed checks never replay an older answer.
        # Mã của luồng trả lời nằm trong khóa, nên luật kiểm đã đổi không bao giờ phát lại câu trả lời cũ.
        prefix = cache_key("rag-field-search-v19", answer_code(), verifier_identity(), policy.profile, overview, sorted(a.acl),
                           corpus.revision, mode, a.doc,
                           a.date, a.number, identity, llama_runtime.external_host(), reranking, rules,
                           str(a.config.resolve()))
        key = cache_key(prefix, q)
        # Sơ đồ 02 · Bước 3 · Đáp án cache còn hợp lệ? Chỉ mode search tra khóa câu hỏi khớp chính xác.
        with stage("Tra cache chính xác"):
            hit = cache.get(1, key)
        output, accepted, missing = [], [], []
        emitted = set()
        truncated = False   # Also on a cache hit, which is never a cut answer. / Cả khi trúng cache, vốn không phải câu bị cắt.
        citations = Citations()
        if hit:
            record = cache.get(5, hit) or {}
            # Replay cached answers only when every line still passes source, permission and numeric checks. / Nhánh cache hợp lệ yêu cầu mọi dòng còn qua được kiểm tra nguồn, quyền và số liệu trước khi phát lại.
            snapshot = citation_snapshot(kho, record.get("ids", []))
            # A meaning verdict is replayed only for the sentence and sources it was given on. / Kết luận nghĩa chỉ dùng lại cho đúng câu và nguồn đã xét.
            approved = {(text, tuple(cids)) for text, cids in record.get("approved", ()) if isinstance(cids, list)}
            values = [verified_prose(line, kho, None, snapshot=snapshot, question=q, approved=approved) for line in record.get("lines", [])]
            if values and all(values):
                items = [claim_item(value, citations.prose(*value), snapshot[1]) for value in values]
                output.extend(with_address(text) for text in compose(items, classify(q)))
                ids = record["ids"]
                publication_rows = snapshot[1]
        report("Cache RAG", {"Tầng": "L1/L5", "Kết quả": "Trúng" if output else "Tra cứu mới"})
        answer_level = "L0" if output else "L2"   # Cache replay is L0; anything else is generated. / Phát lại cache là L0; còn lại là sinh câu.
        clean = True
        retrieval_complete = True
        if not output:
            if a.image:
                from PIL import Image

                with stage("Kiểm tra ảnh trước khi sinh"):
                    with Image.open(a.image) as source_image:
                        source_image.verify()
            evidence_by_part = {}
            relevance = {}
            retrieval_start = perf_counter()
            # Cited openings (“…”) are located one by one, before any shared retrieval. / Đoạn mở đầu được dẫn định vị riêng từng đoạn.
            facts = passage = source_facts(kho, scope, q) if scope and mode == "search" and not overview and not a.rules else []
            packed = cache.get(4, key)
            if packed:
                _, active_rows = citation_snapshot(kho, packed["ids"])
                cached_text = {item["id"]: item["text"] for group in packed["context"] for item in group["đoạn"]}
                if (set(active_rows) != set(packed["ids"])
                        or any(cached_text.get(cid) != row["raw"] for cid, row in active_rows.items())):
                    packed = None
                else:
                    evidence_by_part = {part: dict.fromkeys(ids_) for part, ids_ in packed["parts"].items()}
                    report("Cache RAG", {"Tầng": "L4", "Kết quả": "Trúng"})
            # Per-part retrieval lives in part_retrieval.py; gather is passed so it stays patchable here.
            # Truy xuất theo vế nằm ở part_retrieval.py; truyền gather vào để vẫn patch được tại đây.
            facts, retrieval_complete = retrieve_parts(
                [] if packed or facts else parts, parts, kho=kho, models=models, a=a, q=q, plan=plan, intent=intent,
                scope=scope, mode=mode, overview=overview, complex_query=complex_query, policy=policy, prefix=prefix,
                cache=cache, evidence_by_part=evidence_by_part, relevance=relevance, facts=facts, gather=gather)

            # Bước 9 · Xen kẽ ứng viên từ các vế rồi kiểm tra cả tập hợp ngay trước khi tạo prompt.
            candidates = {}
            for group in zip_longest(*(items.values() for items in evidence_by_part.values())):
                for item in group:
                    if item is not None:
                        candidates.setdefault(item["id"], item)
            with stage("Kiểm tra bằng chứng trước khi sinh"):
                checked, scope = check_evidence(kho, candidates.values()) if candidates else ([], scope)
            with stage("Tổng hợp bằng chứng đã kiểm tra"):
                if not facts and checked and not overview and mode == "search" and not a.rules and len(parts) == 1 and not multi_ask(q):
                    facts = direct_facts(kho, scope, checked, q)
                if overview and len(scope) == 1:
                    checked.sort(key=lambda item: (item["page"], item["id"]))
                if len(parts) == 1 and PURPOSE_QUERY.match(q) and not overview and mode == "search":
                    section = next((item["purpose_ids"] for item in checked if item.get("purpose_ids")), [])
                    focused = [item for item in checked if item["id"] in section]
                    if section and len(focused) == len(section):
                        checked = focused
                facts = facts if passage and facts == passage else anchored_facts(q, facts)
                # Summary, list and figure questions get evidence shaped for them. / Câu tóm tắt, liệt kê, số liệu có bằng chứng theo dạng.
                checked = plan_evidence(kho, checked, kinds, q) if mode == "search" and not facts else checked
                if mode == "search" and not facts and not overview:
                    checked = fill_gaps(kho, models, checked, evidence_by_part, q, policy.evidence)
                attach_signers(evidence_by_part, checked)
                if facts:
                    evidence, context = [], []
                    hints = list(dict.fromkeys(cid for _, sources, _ in facts for cid in sources))
                else:
                    policy = adapt_budget(policy, checked, len(parts), models.token_count, bool(set(kinds) & LISTING))
                    models.budget = policy
                    evidence, context, hints = pack_prompt(checked, models, policy, rules, q, parts, source_name=(next(iter(scope.values())).get("name") or a.doc) if a.doc and scope else None, overview=overview and len(scope)==1, image=bool(a.image))
            if evidence_by_part and not packed:
                retrieved(a.question, retrieval_start, perf_counter())
            if packed:
                evidence, context, hints = packed["evidence"], packed["context"], packed["ids"]
                facts = packed["facts"]
                policy = adapt_budget(policy, evidence, len(parts), models.token_count, bool(set(kinds) & LISTING))
                models.budget = policy
            elif hints and retrieval_complete:
                cache.put(4, key, {"evidence": evidence, "context": context, "ids": hints, "facts": facts,
                                   "parts": {part: list(items) for part, items in evidence_by_part.items()}})
            report("Tổng hợp bằng chứng", {"Tài liệu trong phạm vi": len(scope),
                                           "Đoạn đưa vào prompt": len(hints), "ID đoạn": hints})
            allowed = set(hints)
            purpose = bool(PURPOSE_QUERY.search(q)) and len(parts) == 1
            purpose_ids = next((item["purpose_ids"] for item in evidence
                                if item.get("purpose_ids") and allowed.issuperset(item["purpose_ids"])), []) if purpose else []
            extract_section = (purpose_ids and PURPOSE_QUERY.match(q) and mode == "search" and not a.rules
                               and not re.search(r"\b(?:và|so sánh|giải thích|phân tích)\b", q, re.I))
            missing = [part for part in parts if mode == "search"
                       and not evidence_by_part.get(part, {}).keys() & allowed]
            if facts:
                missing = []
            observed = set()
            support = []
            partial = cut = False
            left_open = None   # Parts no kept claim answers, when checked. / Vế chưa có ý được giữ trả lời, khi đã kiểm.
            generation_error = False
            generation_reason = ""
            if evidence or a.image or facts:
                # Reserve context for the model protocol and build from verified source records. / Chừa ngữ cảnh cho giao thức model và dựng từ bản ghi nguồn đã kiểm tra.
                source_name = (next(iter(scope.values())).get("name") or a.doc) if a.doc and scope else None
                prompt = build_prompt(rules, q, parts, context, source_name=source_name,
                                      overview=overview and len(scope) == 1, purpose=bool(purpose_ids))
                lines = []
                if not facts and not extract_section:
                    # Claims that already pass every check on them are shown while the model still writes.
                    # Ý đã qua mọi phép kiểm áp lên nó được hiện ngay khi model còn đang viết.
                    preview = live_preview(lambda texts: verify_lines(
                        kho, texts, hints, allowed, a=a, q=q, mode=mode, overview=overview, purpose_ids=purpose_ids,
                        parts=parts, kinds=kinds, owners=cell_owners(context), cells=shared_cells(context)),
                        q, kinds) if mode == "search" and not a.image else None
                    try:
                        if models.token_count(prompt)+policy.output+320+(768 if a.image else 0)>policy.context: raise ValueError("PROMPT_BUDGET_EXCEEDED")
                        for line in models.stream(prompt, a.image, hints):
                            lines.append(line)
                            if preview:
                                preview.add(line)
                    except Exception as exc:
                        generation_error = True
                        generation_reason = llama_runtime.error_reason(exc)
                        partial = bool(lines)
                        report("Sinh câu", {"Kết quả": "Không có câu sinh đã xác minh", "Lỗi": llama_runtime.error_reason(exc)})
                    # Output cap or a cut loop: the answer may be incomplete. / Chạm trần hoặc bị cắt vì lặp: có thể thiếu.
                    cut = truncated = cut_short(models)
                    if cut:
                        partial = True
                        if lines:
                            tail = SOURCE_CODE.sub("", lines[-1]).rstrip(" *_)”\"")
                            if not parse_claim(lines[-1]) and not tail.endswith((".", "!", "?", "…")):
                                lines.pop()
                # Source/number checks live in claim_verification.py. / Đối chiếu nguồn và số liệu nằm ở claim_verification.py.
                editor = Editor(a.models.resolve(), name, policy)
                check = lambda texts, cited, allowed: verify_lines(
                    kho, texts, cited, allowed, a=a, q=q, mode=mode, overview=overview,
                    purpose_ids=purpose_ids, parts=parts, kinds=kinds, editor=editor, owners=cell_owners(context),
                    cells=shared_cells(context))
                lines, claims, allowed, snapshot = check(lines, hints, allowed)
                if mode == "search" and not facts and not extract_section and not generation_error and not a.image:
                    # [THIẾU] or a part left open, with an answering passage in the prompt, gets one narrowed, verified retry.
                    # Báo [THIẾU] hoặc còn vế mở trong khi prompt có đoạn trả lời thì được thử lại một lần trên ngữ cảnh thu hẹp,
                    # có kiểm chứng.
                    still_open = (lambda asked, found_by, found: unanswered_parts(asked, found_by, found)
                                  if not overview and not purpose_ids else asked)
                    retried = []
                    with stage("Thử lại vế còn thiếu"):
                        lines, claims, allowed, snapshot = second_look(
                            lines, claims, allowed, snapshot, parts=parts, evidence=evidence_by_part, context=context,
                            ask=lambda still, narrow, cited: retried.append(True) or list(models.stream(build_prompt(
                                rules, q, still, narrow, source_name=source_name, purpose=bool(purpose_ids)), None, cited)),
                            check=lambda texts, cited: check(texts, cited, set(cited)),
                            still_open=still_open, lists=lists(kho, hints))
                    if retried and (cut or cut_short(models)):
                        # After a retry, a cut pass marks the answer incomplete only while a part is still open:
                        # a retry that filled every part clears it, one cut with parts open keeps or sets it.
                        # Sau lượt hỏi lại, lượt bị cắt chỉ đánh dấu thiếu khi còn vế mở: hỏi lại đã bù đủ thì bỏ dấu,
                        # bị cắt mà còn vế mở thì giữ hoặc đặt dấu.
                        partial = bool(open_parts(parts, evidence_by_part, claims, still_open))
                    if retried:
                        # The answer may be cut short when the last pass was cut, or a cut first pass left a part
                        # the finished retry did not fill. / Câu trả lời có thể dở khi lượt cuối bị cắt, hoặc lượt
                        # đầu bị cắt để lại vế mà lượt hỏi lại đã xong vẫn không bù được.
                        truncated = cut_short(models) or cut and partial
                # A sentence cut back to its last whole clause leaves the answer unfinished (cut_sentences).
                # Câu bị lùi về vế trọn cuối khiến câu trả lời chưa đầy đủ (cut_sentences).
                truncated = truncated or any(claim and unfinished(claim[0]) for claim in claims)
                publication_rows = snapshot[1]
                # The same `collect` builds the live preview, so both read alike. / Cùng `collect` dựng bản xem trước nên hai bản đọc giống nhau.
                got = collect(lines, claims, q=q, facts=facts, rows=publication_rows, citations=citations,
                              emitted=emitted, opened=bool(accepted), lead=lead)
                lead, partial, clean = got.lead, partial or got.partial, clean and got.clean
                observed.update(got.observed)
                accepted.extend(got.accepted)
                support.extend(got.support)
                ids.extend(got.ids)
                output.extend(with_address(text) for text in compose(got.composed, kinds))
                if facts:
                    # Recompute deterministic answers on the rows checked for publication. / Tính lại câu trả lời tất định từ các hàng đã kiểm tra để công bố.
                    fresh = source_facts(kho, snapshot[0], q, publication_rows) or direct_facts(kho, snapshot[0], list(publication_rows.values()), q)
                    valid = {(text, tuple(sources)) for text, sources, _ in fresh}
                    for text, sources, _ in facts:
                        if (text, tuple(sources)) not in valid:
                            continue
                        line = text + " " + "".join(f"[{cid}]" for cid in sources)
                        claim = verified_prose(line, kho, None, allowed, snapshot, trusted_fact=True)
                        if claim:
                            output.append(with_address(citations.prose(*claim)))
                            accepted.append(line)
                            support.append((text, claim[2]))
                            ids.extend(claim[2])
                    partial = len(accepted) != len(facts)
                    report("Trả lời trực tiếp", {"Nguồn": "Dữ kiện có cấu trúc", "ID đoạn": ids})
                    answer_level = "L0"   # A deterministic fact needs no generation. / Dữ kiện tất định không cần sinh câu.
                if mode == "search" and not facts and not overview and not purpose_ids:
                    missing = left_open = unanswered_parts(parts, evidence_by_part, support)
                    # An asked article no cited passage holds is reported, not dropped silently; the rest still answers.
                    # Điều khoản được hỏi mà không đoạn dẫn nào chứa thì được báo, phần đã trả lời vẫn giữ.
                    gaps = unnamed_articles(q, [(text, {}, cids) for text, cids in support], *snapshot) if accepted else []
                    if gaps:
                        clean = False   # Never cached as a whole answer. / Không lưu cache như câu trả lời đủ.
                        output.append("Chưa xác định được nội dung " + ", ".join(f"Điều {n}" for n in gaps)
                                      + " trong các nguồn đã dẫn.")
            if not accepted or partial or (mode == "mixed" and observed != {"image", "document"}):
                missing = missing or parts
            if missing and purpose_ids and ("document" not in observed or partial and mode == "search"):
                _, rows = snapshot
                if all(cid in rows for cid in purpose_ids):
                    text = " ".join(rows[cid]["raw"].strip() for cid in purpose_ids)
                    lead = re.match(r"^Tổ chức.{0,240}?\bnhằm\s+", text, re.I)
                    if lead:
                        text = text[lead.end():]
                    source_codes = "".join(f"[{cid}]" for cid in purpose_ids)
                    claim = verified_prose("Mục đích nêu trong tài liệu: " + text + " " + source_codes,
                                           kho, a.image, allowed, snapshot, trusted_fact=True)
                    if claim:
                        if mode == "search" and output:
                            output.clear()
                            accepted.clear()
                            ids.clear()
                            citations = Citations()
                            spoken = False
                        output.append(with_address(citations.prose(*claim)))
                        ids.extend(purpose_ids)
                        if mode == "search":
                            missing = []
                        report("Trả lời trực tiếp" if extract_section else "Trả lời dự phòng",
                               {"Nguồn": "Đề mục mục đích", "ID đoạn": purpose_ids})
            # Never present an unrelated retrieved passage as an answer.
            # Không biến đoạn truy xuất chưa giải đáp thành câu trả lời.
            if missing and not output:
                msg = ("Chưa thể sinh câu trả lời đã xác minh (" + generation_reason + "). Đồng chí kiểm tra thông số Sinh câu."
                       if generation_error else "Chưa tìm thấy đủ bằng chứng để trả lời câu hỏi này.")
                output.append(with_address(msg))
            elif missing:
                # An object of "ai trình bày A và B" left without its presenter is named, even in a one-part question.
                # Đối tượng của "ai trình bày A và B" chưa có người trình bày được nêu, kể cả câu hỏi một vế.
                told = [text for text, _ in support]
                # A cut answer names only the parts no kept claim answers; the cut itself gets its own note below.
                # Câu trả lời bị cắt chỉ nêu các vế chưa có ý trả lời; việc bị cắt có lời báo riêng bên dưới.
                asks = missing_asks(left_open if truncated and left_open is not None else missing, told, len(parts) > 1)
                if asks:
                    output.append("Chưa xác định được: " + " / ".join(re.sub(r"\s*\([^()]*\)\?$", "?", m) for m in asks))
            if (retrieval_complete and clean and accepted and not missing and mode == "search" and not facts
                    and corpus.rows_are_current(kho, ids, publication_rows)):
                verified_key = cache_key(prefix, accepted, ids)
                cache.put(5, verified_key, {"lines": accepted, "ids": ids,
                                            "approved": [[text.rsplit("\n", 1)[-1].strip(), list(cids)] for text, cids in support]})
                cache.put(1, key, verified_key)
        report("Kết quả", {"Ý đã xác thực nguồn": len(accepted) if not hit or accepted else len(output),
                            "Tài liệu đã dẫn": len(citations.sources), "Vế còn thiếu": len(missing)})
        # Confidence gate on cited passages; re-reads doubtful OCR text when RAG_EVIDENCE_GATE=warn. / Cổng tin cậy trên đoạn được dẫn; đọc lại chữ OCR đáng ngờ khi RAG_EVIDENCE_GATE=warn.
        with stage("Rà soát độ tin cậy nguồn"):
            output = review_answer(output, ids, publication_rows or (kho.chunks(ids, scope) if kho and ids else {}),
                                   scope, history, a.config, a.models.resolve(), report, level=answer_level)
        if truncated and accepted:
            # Plain text after every check: never a claim, never cited; a cut answer is never cached (`missing`).
            # Chữ thường sau mọi phép kiểm: không phải ý, không dẫn nguồn; câu trả lời bị cắt không lưu cache (`missing`).
            output.append(TRUNCATED_NOTE)
        bibliography = citations.bibliography()
        if bibliography:
            output.append("\n" + bibliography)
        answer = "\n".join(output)
    if ids and not corpus.rows_are_current(kho, ids, publication_rows):
        ids = []
        answer = "Phạm vi tài liệu đã thay đổi trong lúc xử lý. Đồng chí vui lòng hỏi lại."
        spoken = False
    if not spoken:
        answer = with_address(answer)
    # Save completed turns with the original question, final answer and source IDs for follow-ups. / Lưu phiên hoàn tất để các lượt tiếp theo có thể tham chiếu câu hỏi cha. Ghi câu hỏi gốc, câu trả lời cuối cùng và các ID đoạn vào cùng một bản ghi lịch sử.

    with stage("Lưu lịch sử phiên"):
        save_turn(history, owner, a.question, answer, ids, publication_rows)
    print(answer, flush=True)
    if first_verified is None and ids:
        first_verified = perf_counter() - started
    report("Độ trễ hỏi đáp", {"Công bố có nguồn (giây)": first_verified,
                             "Tổng (giây)": perf_counter() - started})


if __name__ == "__main__":
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1")
    from contextlib import nullcontext
    from runtime_support.resource_locks import gpu_slot
    from dev_mode.stage_models import load as load_model_config
    args = arguments()
    gate = nullcontext()
    if args.config.is_file():
        cfg = load_model_config(args.config)
        if cfg["embedding_device"] != "cpu" and not cfg.get("gguf_embedding"):
            gate = gpu_slot((args.config.parent / cfg["data"]).resolve(),query=True)
    # Hold the GPU read lock throughout execute when configured. / Khi cấu hình yêu cầu khóa GPU, giữ khóa đọc trong suốt lượt execute.
    with gate:
        execute(args)
