"""Local query entry point / Điểm chạy truy vấn kho tài liệu cục bộ."""
import argparse
import json
import os
import re
import sqlite3
import sys
from dataclasses import replace
from time import perf_counter
from itertools import zip_longest
from pathlib import Path

BASE = Path(__file__).resolve().parent
if __package__ in (None, ""):
    sys.path.insert(0, str(BASE.parent))

from ingestion_services.flow_metrics import event, ranked, report, retrieved, stage
from evidence import PURPOSE_QUERY, check_evidence, gather
from facts import direct_facts
from source_facts import cited_sources, source_facts
from kiem import verify
from kho import Kho, open_source
from question_locate import locate_answer, locate_intent
from dev_mode.question_reader import form_rules, kinds_for, search_text as intent_search, understand
from models_local import Models
from runtime_support.rag_policy import budget as rag_budget, complex_question
from model_services import llama_runtime
from storage.rag_cache import Cache, key as cache_key
from claim_support import CLAIM_FORMAT, parse_claim, split_claims
from corpus_snapshot import CorpusSnapshot
from query_plan import QueryPlan, unanswered_parts, claim_relevant
from session_context import recall, remember, session_question
from query_prompt import build_prompt, pack_prompt
from question_types import LISTING, adapt_budget, classify
from fact_check import anchored, anchored_facts
from evidence_plan import document_named, plan_evidence, section_lead
from point_cover import cover_points
from ask_split import multi_ask
from section_evidence import attach_signers
from answer_composer import claim_item, compose, soften
from presenter_fact import presenter_fact
from numeric_answer import numeric_answer
from semantic_review import identity as verifier_identity
from storage.vector_store import embedding_fingerprint

from runtime_support.resource_paths import MODELS_DIR
from page_marks_answer import marks_question, marks_answer

from query_helpers import (
    SOURCE_CODE, CLOCK, DATE, GUIDANCE, arguments, digest, Citations, citation_snapshot,
    temporal_facts, numeric_facts, verified_prose, prompt_evidence, agenda_links, grounded_purpose,
    rebased, named_document, document_words, content_terms, strong_lexical, asks_about_named_file, presentation_heading,
    STATUS_NAMES, NOT_READY, NOT_READY_PATTERN, STATUS_PATTERNS, DOCUMENT_QUERY, inventory_answer,
)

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
    history_path = os.getenv("RAG_FLOW_HISTORY")
    if not history_path:
        data = Path(json.loads(a.config.read_text(encoding="utf-8"))["data"])
        folder = (a.config.resolve().parent / data).resolve()
        folder.mkdir(parents=True, exist_ok=True)
        history_path = folder / "phien.sqlite3"
    history = sqlite3.connect(history_path)
    history.execute("CREATE TABLE IF NOT EXISTS turns(owner,question,answer,sources)")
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
    spoken = False

    def with_address(value):
        nonlocal spoken
        if spoken:
            return value
        spoken = True
        if re.match(r"^\s*(?:thưa\s+)?đồng chí\b", value, re.IGNORECASE):
            return value
        if re.match(r"^\s*(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|[a-z][.)]\s)", value):
            return "Thưa đồng chí,\n\n" + value
        return "Thưa đồng chí, " + soften(value)

    # Sơ đồ 02 · Bước 4 · Đếm và lọc theo trạng thái phiên bản mới nhất có quyền xem.
    if mode == "count":
        with stage("Lọc và thống kê tài liệu"):
            answer = inventory_answer(q, kho.inventory())
    elif unresolved:
        answer = "Chưa xác định được tài liệu được hỏi. Đồng chí có thể cung cấp tên tệp đầy đủ hoặc số hiệu văn bản."
    elif kho and scope and mode == "search" and marks_question(q):
        answer = marks_answer(kho.db, scope, q)  # Seals and digital signatures from image layers / Dấu, chữ ký số từ lớp ảnh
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
        prefix = cache_key("rag-field-search-v10-cited-numbers-agenda", verifier_identity(), policy.profile, overview, sorted(a.acl),
                           corpus.revision, mode, a.doc,
                           a.date, a.number, identity, llama_runtime.external_host(), reranking, rules,
                           str(a.config.resolve()))
        key = cache_key(prefix, q)
        # Sơ đồ 02 · Bước 3 · Đáp án cache còn hợp lệ? Chỉ mode search tra khóa câu hỏi khớp chính xác.
        with stage("Tra cache chính xác"):
            hit = cache.get(1, key)
        output, accepted, missing = [], [], []
        emitted = set()
        citations = Citations()
        if hit:
            record = cache.get(5, hit) or {}
            # Replay cached answers only when every line still passes source, permission and numeric checks. / Nhánh cache hợp lệ yêu cầu mọi dòng còn qua được kiểm tra nguồn, quyền và số liệu trước khi phát lại.
            snapshot = citation_snapshot(kho, record.get("ids", []))
            values = [verified_prose(line, kho, None, snapshot=snapshot, question=q) for line in record.get("lines", [])]
            if values and all(values):
                items = [claim_item(value, citations.prose(*value), snapshot[1]) for value in values]
                output.extend(with_address(text) for text in compose(items, classify(q)))
                ids = record["ids"]
                publication_rows = snapshot[1]
        report("Cache RAG", {"Tầng": "L1/L5", "Kết quả": "Trúng" if output else "Tra cứu mới"})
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
            for part in ([] if packed or facts else parts):
                if not scope or part in evidence_by_part:
                    continue
                # Conversational references help retrieval without adding required subquestions. / Tham chiếu hội thoại giúp truy xuất, không thêm vế hỏi bắt buộc.
                search_text = intent_search(q, intent) if len(parts) == 1 else part
                pool_key = cache_key(prefix, "retrieval", search_text)
                cached_ids = cache.get(3, pool_key)
                cached_rows = kho.chunks(cached_ids, scope) if cached_ids else {}
                pool = [cached_rows[cid] for cid in cached_ids] if cached_ids and len(cached_rows) == len(cached_ids) else None
                if pool:
                    report("Cache RAG", {"Tầng": "L3", "Kết quả": "Trúng"})
                part_doc = named_document(part, scope) if plan.comparison else None
                part_scope = {vid: doc for vid, doc in scope.items() if not part_doc or doc["doc"] == part_doc}
                lexical = kho.lexical(search_text, part_scope, policy.candidates) if pool is None and hasattr(kho, "lexical") else None
                if lexical and mode == "search" and len(parts) == 1 and not overview and not a.rules and not multi_ask(q):
                    facts = presenter_fact(kho,scope,lexical,part) or numeric_answer(kho,scope,lexical,part)
                    if not facts and len(scope)==1:
                        facts = direct_facts(kho, scope, lexical, part, allow_focused=False)
                if facts:
                    evidence_by_part[part] = {}
                    ranked(part, [(scope[row["version"]]["doc"], row["page"]) for row in lexical],
                           [doc["doc"] for doc in scope.values()])
                    report("Tuyến RAG", {"Cấu hình": policy.profile, "Truy xuất": "FTS · dữ kiện rõ"})
                    break
                vec, hints = None, []
                fingerprint = None
                dense_needed = complex_query or len(scope) != 1 or not strong_lexical(search_text, lexical or [])
                if pool is None and dense_needed:
                    try:
                        fingerprint = embedding_fingerprint(getattr(kho, "revision", kho.embedding),
                                                            getattr(models, "encoder_identity", None))
                        vector_key = cache_key("embedding-query-v2", fingerprint, search_text)
                        cached_vector = cache.get(2, vector_key) if fingerprint else None
                        if cached_vector:
                            import numpy as np

                            vec = np.asarray(cached_vector, dtype="float32")
                            report("Cache RAG", {"Tầng": "L2", "Kết quả": "Trúng"})
                        else:
                            vec = models.vector(search_text)
                            if fingerprint:
                                cache.put(2, vector_key, vec.tolist())
                    except Exception as exc:
                        retrieval_complete = False
                        report("Embedding", {"Kết quả": "Tiếp tục với FTS", "Lỗi": type(exc).__name__})
                if lexical is None and pool is None:
                    found, scores = gather(kho, models, part_scope, search_text, hints, 8, policy.evidence, vec,
                                           overview=overview and len(scope) == 1)
                else:
                    if pool is None:
                        pool = kho.search(search_text, part_scope, vec, hints, lexical=lexical, limit=policy.candidates,
                                          fingerprint=fingerprint)
                        if vec is not None and getattr(kho, "dense_incomplete", False):
                            retrieval_complete = False
                        if pool and not dense_needed:
                            cache.put(3, pool_key, [row["id"] for row in pool])
                    rank_limit = policy.rerank or (6 if dense_needed and len(pool) > 4 else 0)
                    found, scores = gather(kho, models, part_scope, search_text, hints, 8 if complex_query else 6,
                                           policy.evidence * 2, vec, overview=overview and len(scope) == 1,
                                           found=pool, rerank=rank_limit)
                report("Tuyến RAG", {"Cấu hình": policy.profile, "Truy xuất": "Lai FTS/HNSW" if vec is not None else "FTS"})
                evidence_by_part[part] = {item["id"]:item for item in found}
                for cid, score in scores.items():
                    relevance[cid] = max(score, relevance.get(cid, 0))
                report("Truy xuất", {"Lượt": len(evidence_by_part), "Tài liệu trong phạm vi": len(scope),
                                     "Đoạn truy xuất": len(found), "ID đoạn": list(evidence_by_part[part])})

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
            partial = False
            generation_error = False
            generation_reason = ""
            if evidence or a.image or facts:
                # Reserve context for the model protocol and build from verified source records. / Chừa ngữ cảnh cho giao thức model và dựng từ bản ghi nguồn đã kiểm tra.
                source_name = (next(iter(scope.values())).get("name") or a.doc) if a.doc and scope else None
                prompt = build_prompt(rules, q, parts, context, source_name=source_name,
                                      overview=overview and len(scope) == 1, purpose=bool(purpose_ids))
                headings = []
                lines = []
                composed = []
                if not facts and not extract_section:
                    try:
                        if models.token_count(prompt)+policy.output+320+(768 if a.image else 0)>policy.context: raise ValueError("PROMPT_BUDGET_EXCEEDED")
                        for line in models.stream(prompt, a.image, hints):
                            lines.append(line)
                    except Exception as exc:
                        generation_error = True
                        generation_reason = llama_runtime.error_reason(exc)
                        partial = bool(lines)
                        report("Sinh câu", {"Kết quả": "Không có câu sinh đã xác minh", "Lỗi": llama_runtime.error_reason(exc)})
                    if getattr(models, "last_stop", None) == "length":
                        partial = True
                        if lines:
                            tail = SOURCE_CODE.sub("", lines[-1]).rstrip(" *_)”\"")
                            if not parse_claim(lines[-1]) and not tail.endswith((".", "!", "?", "…")):
                                lines.pop()
                with stage("Đối chiếu trích dẫn đầu ra"):
                    # Neighbours a prompt quote runs into may be cited too. / Đoạn kề mà trích dẫn trong prompt chạy sang cũng được dẫn.
                    lines, extra = rebased(kho, lines, allowed)
                    allowed = allowed | extra
                    snapshot = citation_snapshot(kho, [*hints, *sorted(extra)])
                    publication_rows = snapshot[1]
                    lines = split_claims(lines)
                    claims = anchored(q, [verified_prose(line, kho, a.image, allowed, snapshot, question=q) for line in lines], snapshot[1],
                                      lambda ids: section_lead(kho, ids),
                                      lambda ids, number: document_named(kho, ids, number))
                    if mode == "search" and not overview and not purpose_ids:
                        claims = [c if c and any(claim_relevant(part, c, snapshot[1]) for part in parts) else None for c in claims]
                    if purpose_ids:
                        claims = [claim if grounded_purpose(claim, purpose_ids, snapshot[1]) else None
                                  for claim in claims]
                    if mode == "search" and set(kinds) & LISTING:
                        # Every point after a lead-in gets an answer. / Mọi ý sau câu dẫn đều có câu trả lời.
                        lines, claims = cover_points(kho, hints, lines, claims, lambda line: verified_prose(
                            line, kho, a.image, allowed, snapshot, question=q), q)
                report("Đối chiếu trích dẫn", {
                    "Dòng có mã nguồn": sum(bool(parse_claim(line) or SOURCE_CODE.search(line)) for line in lines),
                    "Dòng có mã ngoài prompt": sum(
                        any(label != "IMG" and int(label) not in allowed for label in SOURCE_CODE.findall(line))
                        for line in lines),
                    "Dòng qua đối chiếu": sum(claim is not None for claim in claims),
                })
                for line, claim in zip(lines, claims):
                    stripped = line.strip()
                    if not stripped or re.fullmatch(r"(?:Thưa\s+)?đồng chí[,!:.\s]*", stripped, re.I):
                        continue
                    if "[THIẾU]" in stripped:
                        partial = True
                        continue
                    if not claim:
                        level = presentation_heading(line)
                        if level and not facts:
                            while headings and headings[-1][0] >= level:
                                headings.pop()
                            headings.append((level, SOURCE_CODE.sub("", line).rstrip()))
                        else:
                            clean = False
                            partial = partial or bool(SOURCE_CODE.search(line)) or stripped.startswith("{")
                        continue
                    signature = (SOURCE_CODE.sub("", claim[0]).strip().casefold(), tuple(claim[2]))
                    if signature in emitted:
                        continue
                    emitted.add(signature)
                    if headings:
                        heading = "\n".join(text for _, text in headings) + "\n"
                        line = heading + line
                        claim = (heading + claim[0], *claim[1:])
                        headings.clear()
                    observed.update(key[0] for key, _, _ in claim[1].values())
                    composed.append(claim_item(claim, citations.prose(*claim), publication_rows))
                    accepted.append(line)
                    support.append((SOURCE_CODE.sub("", claim[0]), claim[2]))
                    ids.extend(claim[2])
                output.extend(with_address(text) for text in compose(composed, kinds))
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
                if mode == "search" and not facts and not overview and not purpose_ids:
                    missing = unanswered_parts(parts, evidence_by_part, support)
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
            elif missing and len(parts)>1:
                output.append("Chưa xác định được: " + " / ".join(re.sub(r"\s*\([^()]*\)\?$", "?", m) for m in missing))
            if (retrieval_complete and clean and accepted and not missing and mode == "search" and not facts
                    and corpus.rows_are_current(kho, ids, publication_rows)):
                verified_key = cache_key(prefix, accepted, ids)
                cache.put(5, verified_key, {"lines": accepted, "ids": ids})
                cache.put(1, key, verified_key)
        report("Kết quả", {"Ý đã xác thực nguồn": len(accepted) if not hit or accepted else len(output),
                            "Tài liệu đã dẫn": len(citations.sources), "Vế còn thiếu": len(missing)})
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
        with history:
            history.execute("INSERT INTO turns VALUES(?,?,?,?)", (owner, a.question, answer, json.dumps(ids)))
            remember(history, owner, a.question, answer, ids,
                     versions={cid: row["version"] for cid, row in publication_rows.items() if cid in ids})
    history.close()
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
