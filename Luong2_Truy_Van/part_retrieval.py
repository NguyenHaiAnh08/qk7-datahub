"""Retrieve evidence for each sub-question / Truy xuất bằng chứng cho từng vế câu hỏi.

Split out of hoi.py unchanged; callers pass `gather` in so tests can still patch hoi.gather.
Tách nguyên văn từ hoi.py; bên gọi truyền `gather` vào để test vẫn patch được hoi.gather.
"""
from ask_split import multi_ask
from dev_mode.question_reader import search_text as intent_search
from facts import direct_facts
from ingestion_services.flow_metrics import ranked, report
from named_target import admissible, resolve
from numeric_answer import numeric_answer
from presenter_fact import presenter_fact
from query_helpers import named_document, strong_lexical
from storage.rag_cache import key as cache_key
from storage.vector_store import embedding_fingerprint
from table_lookup import listed_rows


# Cached candidate lists of older ranking rules must not be reused. / Không dùng lại danh sách ứng viên của luật xếp hạng cũ.
RETRIEVAL = "retrieval-v2-repair-rows"


def retrieve_parts(todo, parts, *, kho, models, a, q, plan, intent, scope, mode, overview, complex_query,
                   policy, prefix, cache, evidence_by_part, relevance, facts, gather):
    """Fill evidence_by_part/relevance in place; return (facts, retrieval_complete).
    Điền evidence_by_part/relevance tại chỗ; trả (facts, retrieval_complete).
    `todo` are the parts still to search, `parts` is the full list. / `todo` là các vế còn phải tìm, `parts` là toàn bộ.
    kho.part_status[part] tells the answer step what became of the document a part names: none, present, lookalike, mentioned, absent.
    kho.part_status[part] cho bước trả lời biết tình trạng văn bản được gọi tên: none, present, lookalike, mentioned, absent."""
    retrieval_complete = True
    kho.part_status = {}
    for part in todo:
        if not scope or part in evidence_by_part:
            continue
        # Conversational references help retrieval without adding required subquestions. / Tham chiếu hội thoại giúp truy xuất, không thêm vế hỏi bắt buộc.
        search_text = intent_search(q, intent) if len(parts) == 1 else part
        # A document that is not here is reported as missing, never replaced by a neighbour. / Văn bản không có thì báo thiếu, không thay bằng văn bản gần chủ đề.
        target = resolve(kho, scope, part) if mode == "search" and not a.doc and hasattr(kho, "lexical") else None
        if target:
            kho.part_status[part] = {"status": target.status, "target": target.label}
            if target.status in ("lookalike", "mentioned", "absent"):
                report("Văn bản được hỏi", {"Tên": target.label, "Kết quả": target.status})
            if target.absent:
                evidence_by_part[part] = {}
                continue
        pool_key = cache_key(prefix, RETRIEVAL, search_text)
        part_doc = named_document(part, scope) if plan.comparison else None
        part_scope = {vid: doc for vid, doc in scope.items() if not part_doc or doc["doc"] == part_doc}
        # Always run, even when a list is cached: the route below follows from it. / Luôn chạy, kể cả khi đã có danh sách trong cache: tuyến bên dưới dựa vào nó.
        lexical = getattr(kho, "keyword", kho.lexical)(search_text, part_scope, policy.candidates) if hasattr(kho, "lexical") else None
        # Rows found by near spelling may not settle a fact on their own. / Đoạn tìm bằng cách viết gần không được tự chốt dữ kiện.
        near = bool(lexical) and hasattr(kho, "repaired") and kho.repaired(lexical)
        if lexical and not near and mode == "search" and len(parts) == 1 and not overview and not a.rules and not multi_ask(q):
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
        dense_needed = complex_query or len(scope) != 1 or near or not strong_lexical(search_text, lexical or [])
        # Only lists made without vectors are cached, so only that route looks for one. / Cache chỉ giữ danh sách lập khi không có vector, nên chỉ tuyến đó mới tra.
        cached_ids = None if dense_needed else cache.get(3, pool_key)
        cached_rows = kho.chunks(cached_ids, part_scope) if cached_ids else {}
        pool = [cached_rows[cid] for cid in cached_ids] if cached_ids and len(cached_rows) == len(cached_ids) else None
        if pool:
            report("Cache RAG", {"Tầng": "L3", "Kết quả": "Trúng"})
        if dense_needed:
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
                                  fingerprint=fingerprint, fuzzy=True)
                # A row listing the asked subject leads: it alone holds the person or time beside it. / Hàng nêu đúng chủ đề đứng đầu: chỉ nó có người hoặc giờ đi kèm.
                listed = listed_rows(kho, part_scope, search_text)
                pool = list({row["id"]: row for row in [*listed, *pool]}.values())[:policy.candidates]
                if vec is not None and getattr(kho, "dense_incomplete", False):
                    retrieval_complete = False
                if pool and not dense_needed:
                    cache.put(3, pool_key, [row["id"] for row in pool])
            rank_limit = policy.rerank or (6 if dense_needed and len(pool) > 4 else 0)
            found, scores = gather(kho, models, part_scope, search_text, hints, 8 if complex_query else 6,
                                   policy.evidence * 2, vec, overview=overview and len(scope) == 1,
                                   found=pool, rerank=rank_limit)
        report("Tuyến RAG", {"Cấu hình": policy.profile, "Truy xuất": "Lai FTS/HNSW" if vec is not None else "FTS"})
        if target:
            found = admissible(target, found)
        evidence_by_part[part] = {item["id"]:item for item in found}
        for cid, score in scores.items():
            relevance[cid] = max(score, relevance.get(cid, 0))
        report("Truy xuất", {"Lượt": len(evidence_by_part), "Tài liệu trong phạm vi": len(scope),
                             "Đoạn truy xuất": len(found), "ID đoạn": list(evidence_by_part[part])})
    return facts, retrieval_complete
