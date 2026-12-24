"""Retrieve evidence within token limits / Truy xuất bằng chứng trong ngân sách token."""
import json
import re
from ingestion_services.flow_metrics import ranked as report_ranking, report, stage
from storage.rag_cache import Cache, summary
from long_rows import excerpt, row_key
from table_relations import complete_rows, links


SECTION_HEADING = re.compile(
    r"^\s*(?:(?:NỘI DUNG THỨ\s+)?[IVXLCDM]+[.)]\s+|(?:CHƯƠNG|PHẦN)\s+(?:[IVXLCDM]+|\d+)\b)", re.I
)
PURPOSE_QUERY = re.compile(r"\b(?:mục đích|mục tiêu)\b", re.I)
PURPOSE_HEADING = re.compile(r"^\s*(?:\d+[.)]\s+)?(?:mục đích|mục tiêu)\s*[:.]?\s*$", re.I)
LEADING = 2   # Top hits whose merged cells are also followed downwards. / Số kết quả đầu được lần theo ô gộp xuống dưới.
NUMBERED_HEADING = re.compile(r"^\s*\d+(?:\.\d+)*[.)]\s+\S")


def purpose_section(kho, ranked, query):
    """Collect the adjacent purpose section / Lấy mục đích liền kề đoạn đã xếp hạng."""
    if not PURPOSE_QUERY.search(query):
        return []
    pages = {}
    for anchor in ranked[:3]:
        place = anchor["version"], anchor["page"]
        if place not in pages:
            pages[place] = list(kho.db.execute(
                "SELECT id,raw FROM chunks WHERE version=? AND page=? ORDER BY id", place
            ))
        page = pages[place]
        for pos, (heading_id, title) in enumerate(page):
            if not PURPOSE_HEADING.fullmatch(title):
                continue
            body = []
            for cid, text in page[pos+1:]:
                if NUMBERED_HEADING.match(text) or SECTION_HEADING.match(text):
                    break
                body.append(cid)
            # A section at the end of a page is still a valid source candidate.
            # Mục ở cuối trang vẫn là ứng viên nguồn hợp lệ.
            if (0 < len(body) <= 20
                    and (anchor["id"] in body or 0 <= heading_id-anchor["id"] <= 2)):
                return body
    return []


def check_evidence(kho, items):
    """Recheck evidence against READY sources / Đối chiếu lại bằng chứng với nguồn READY."""
    scope = kho.scope()
    source_ids = {item["id"] for item in items}
    source_ids.update(cell["id"] for item in items for cell in item.get("same_row", []))
    rows = kho.chunks(source_ids, scope)
    checked = []
    for item in items:
        row = rows.get(item["id"])
        # An excerpt of a long row must be that exact stretch of the stored text. / Phần trích của hàng dài phải đúng là dải đó trong chữ đã lưu.
        span = item.get("excerpt")
        shown = row["raw"][slice(*span)] if row and span else row and row["raw"]
        if not row or (row["version"], row["page"], shown) != (
            item["version"], item["page"], item["text"]
        ) or not shown.strip():
            continue
        source = scope[row["version"]]
        region = json.loads(row["evidence"])
        verified = dict(id=row["id"], doc=source["doc"], version=row["version"],
                        page=row["page"], text=shown, box=region.get("box"),
                        cells=region.get("cells", []), source_refs=region.get('source_refs',[]),
                        parent_id=region.get('parent_id'), heading=region.get('heading'),
                        section_path=region.get('section_path', []),
                        block_role=region.get('block_role'),block_label=region.get('block_label'),
                        evidence=row["evidence"],
                        kind=region.get('kind'), table_header=region.get('table_header',[]),
                        metadata={k:v for k,v in json.loads(source["metadata"] or "{}").items()
                                  if k in ("number", "date", "document_number", "issuer", "issued_at",
                                           "confirmed_at", "effective_from", "effective_to", "data_period",
                                           "authority", "scope", "relation_type", "target_document_id",
                                           "verification_status")})
        # The row that holds a merged cell is named beside every row using it. / Hàng giữ ô gộp được nêu cạnh mọi hàng dùng ô đó.
        shared = links(kho, scope, row)
        if shared:
            verified["row_links"] = shared
        if span:
            verified.update(excerpt=span, row_key=row_key(row, span))
        if item.get("purpose_ids"):
            verified["purpose_ids"] = item["purpose_ids"]
        cells = []
        for cell in item.get("same_row", []):
            peer = rows.get(cell["id"])
            if peer and (peer["version"], peer["page"], peer["raw"]) == (
                row["version"], row["page"], cell["text"]
            ):
                cells.append({"id": peer["id"], "text": peer["raw"]})
        if len(cells) > 1:
            verified["same_row"] = cells
        checked.append(verified)
    return checked, scope


def _rank_text(row):
    """Rank with structural context / Xếp hạng kèm ngữ cảnh cấu trúc."""
    region=json.loads(row.get('evidence') or '{}')
    context={k:region[k] for k in ('heading','section_path','block_label','table_header','cells') if region.get(k)}
    return json.dumps(context,ensure_ascii=False)+"\nNguyên văn: "+row['raw'] if context else row['raw']


def continuation_ids(kho, row, reach=3):
    """Rejoin a sentence split across PDF lines. / Nối lại câu bị tách qua các dòng PDF."""
    from claim_support import continues
    nearby = {cid: raw for cid, raw in kho.db.execute(
        "SELECT id, raw FROM chunks WHERE version=? AND page BETWEEN ? AND ? AND id BETWEEN ? AND ?",
        (row["version"], row["page"] - 1, row["page"] + 1, row["id"] - reach, row["id"] + reach))}
    ids, cid = [], row["id"]
    while cid - 1 in nearby and cid in nearby and continues(nearby[cid - 1], nearby[cid]) and len(ids) < reach:
        cid -= 1; ids.append(cid)
    cid = row["id"]
    while cid + 1 in nearby and cid in nearby and continues(nearby[cid], nearby[cid + 1]) and len(ids) < 2 * reach:
        cid += 1; ids.append(cid)
    return ids


def _extras(kho, scope, ranked, query, selected):
    """Add presenter titles and the purpose section ahead of ranked text. / Thêm dòng tên báo cáo viên và mục Mục đích trước đoạn đã xếp hạng."""
    # Presenter names may occupy separate title lines / Tên báo cáo viên có thể ở dòng tiêu đề riêng.
    if ranked and re.search(r'\bai\s+(?:trình bày|báo cáo)\b',query,re.I):
        anchor=ranked[0]
        title_ids=[r[0] for r in kho.db.execute(
            'SELECT id FROM chunks WHERE version=? AND page=1 ORDER BY id LIMIT 12',(anchor['version'],))]
        titles=kho.chunks(title_ids,scope)
        selected={**titles,**selected}
    purpose_ids = purpose_section(kho, ranked, query)
    if purpose_ids:
        body = kho.chunks(purpose_ids, scope)
        if len(body) == len(purpose_ids):
            selected = {**{cid: body[cid] for cid in purpose_ids}, **selected}
        else:
            purpose_ids = []
    return selected, purpose_ids


def gather(kho, models, scope, query, hints, limit, budget, vec, *, overview=False,
           found=None, rerank=None):
    """Rank and expand authorized evidence / Xếp hạng, bổ sung ngữ cảnh trong phạm vi được phép."""
    if found is None:
        found = kho.search(query, scope, vec, hints)
    if not found:
        report_ranking(query, [])
        return [], {}
    # Libraries with passages select whole token-bounded passages. / Thư viện có passage chọn trọn passage có giới hạn token.
    from passage_retrieval import select as select_passages
    picked = select_passages(kho, models, scope, query, found, vec, rerank, budget)
    if picked:
        selected, ranked, relevance = picked
        report_ranking(query, [(scope[row["version"]]["doc"], row["page"]) for row in ranked],
                       [doc["doc"] for doc in scope.values()])
        selected, purpose_ids = _extras(kho, scope, ranked, query, selected)
        selected = complete_rows(kho, scope, selected, {row["id"] for row in found[:LEADING]})
        return _pack(kho, scope, selected, purpose_ids, budget, overview, query), relevance
    # Sơ đồ 02 · Bước 6 · BGE-reranker-v2-m3 xếp hạng lại. Chấm từng cặp (vế câu hỏi, nguyên văn đoạn)
    # rồi giữ limit đoạn có điểm cao nhất cho vế này.
    ordered = found
    relevance = {}
    if rerank != 0 and getattr(models, "reranking", True):
        pool = found if rerank is None else found[:rerank]
        try:
            with stage("BGE · Xếp hạng lại"):
                scores = models.score([(query, _rank_text(r)) for r in pool])
            relevance = {r["id"]: float(s) for r, s in zip(pool, scores)}
            ordered = sorted(pool, key=lambda row: relevance[row["id"]], reverse=True) + found[len(pool):]
        except (ImportError, ValueError, OSError, RuntimeError) as exc:
            report("BGE", {"Kết quả": "Giữ thứ hạng truy xuất", "Lỗi": type(exc).__name__})
    report_ranking(query, [(scope[row["version"]]["doc"], row["page"]) for row in ordered],
                   [doc["doc"] for doc in scope.values()])
    ranked, per_page = [], {}
    for row in ordered:
        page = (row["version"], row["page"])
        if per_page.get(page, 0) < 2:
            ranked.append(row)
            per_page[page] = per_page.get(page, 0) + 1
        if len(ranked) == limit:
            break
    if len(ranked) < min(limit, len(ordered)):
        chosen = {row["id"] for row in ranked}
        ranked.extend([row for row in ordered if row["id"] not in chosen][:limit-len(ranked)])
    selected, purpose_ids = _extras(kho, scope, ranked, query, {r["id"]:r for r in ranked})
    # Sơ đồ 02 · Bước 7 · Lắp ghép bằng chứng. Với hai đoạn đầu, lấy tối đa hai đoạn cuối trang trước
    # và hai đoạn đầu trang sau trong cùng phiên bản. selected loại trùng theo ID đoạn.
    leading = [cid for cid in selected if cid not in {r["id"] for r in ranked}]
    context = {}
    with stage("Expand source context"):
        for index,r in enumerate(ranked):
            before = set(selected)
            selected.update(kho.chunks(continuation_ids(kho, r), scope))
            region=json.loads(r['evidence'])
            parent=region.get('parent_id')
            radius=3 if index<2 else 1
            if parent:
                # The SQL version predicate and kho.chunks recheck the ACL scope. / Điều kiện phiên bản SQL và kho.chunks kiểm tra lại phạm vi ACL.
                previous=kho.db.execute("""SELECT id FROM chunks WHERE version=?
                    AND json_extract(evidence,'$.parent_id')=? AND id<? ORDER BY id DESC LIMIT ?""",
                    (r['version'],parent,r['id'],radius)).fetchall()
                following=kho.db.execute("""SELECT id FROM chunks WHERE version=?
                    AND json_extract(evidence,'$.parent_id')=? AND id>? ORDER BY id LIMIT ?""",
                    (r['version'],parent,r['id'],radius)).fetchall()
                selected.update(kho.chunks([i[0] for i in previous+following],scope))
                if index < 2 and region.get("heading"):
                    section = kho.db.execute("""SELECT id FROM chunks WHERE version=?
                        AND page BETWEEN ? AND ? AND json_extract(evidence,'$.heading')=?
                        AND json_extract(evidence,'$.kind')='heading' ORDER BY id LIMIT 2""",
                        (r["version"], r["page"] - 2, r["page"] + 1, region["heading"])).fetchall()
                    selected.update(kho.chunks([item[0] for item in section], scope))
                context[r["id"]] = set(selected) - before
                continue
            # Old READY versions still use the original page-neighbor policy. / Bản READY cũ vẫn dùng chính sách trang lân cận ban đầu.
            neighbors=kho.db.execute('SELECT id FROM chunks WHERE version=? AND page=? AND id BETWEEN ? AND ? ORDER BY id',
                                     (r['version'],r['page'],r['id']-radius,r['id']+radius))
            selected.update(kho.chunks([row[0] for row in neighbors],scope))
            context[r["id"]] = set(selected) - before
        # Pack each hit with its own sentences before lower-ranked hits. / Ghép mỗi kết quả cùng các câu của nó trước kết quả hạng thấp hơn.
        order = list(leading)
        for r in ranked:
            order.extend(sorted({r["id"], *context.get(r["id"], ())} - set(order)))
        selected = {cid: selected[cid] for cid in [*order, *selected] if cid in selected}
        for r in ranked[:2]:
            if json.loads(r['evidence']).get('parent_id'):
                continue
            for delta,order in [(-1,'DESC'),(1,'ASC')]:
                boundary=kho.db.execute(
                    f"SELECT id FROM chunks WHERE version=? AND page=? ORDER BY id {('ASC' if delta<0 else 'DESC')} LIMIT 1",
                    (r['version'],r['page'])).fetchone()
                if not boundary or abs(boundary[0]-r['id'])>3:
                    continue
                adjacent=kho.db.execute('SELECT id FROM chunks WHERE version=? AND page=? ORDER BY id '+order+' LIMIT 2',
                                        (r['version'],r['page']+delta))
                selected.update(kho.chunks([i[0] for i in adjacent],scope))
    selected = complete_rows(kho, scope, selected, {row["id"] for row in ranked[:LEADING]})
    return _pack(kho, scope, selected, purpose_ids, budget, overview, query), {r["id"]: relevance.get(r["id"], 0) for r in ranked}


def _pack(kho, scope, selected, purpose_ids, budget, overview, query=""):
    """Turn selected rows into budgeted evidence items. / Chuyển câu đã chọn thành bằng chứng trong ngân sách."""
    if overview:
        with stage("Chọn đoạn đại diện theo trang"):
            version = next(iter(scope))
            anchor_ids = summary(kho.db, version, Cache(getattr(kho, "root", None)),
                                 revision=scope[version], is_heading=SECTION_HEADING.match)
            anchors = kho.chunks(anchor_ids, scope)
            selected = {**{cid: anchors[cid] for cid in anchor_ids if cid in anchors}, **selected}
    evidence, whole = [], budget
    by_page = {}
    for row in selected.values():
        region = json.loads(row["evidence"])
        by_page.setdefault((row["version"], row["page"]), []).append((row, region))
    with stage("Lắp ghép bằng chứng theo ngân sách token"):
        for r in selected.values():
            doc = scope[r["version"]]
            region = json.loads(r["evidence"])
            # Keep source IDs, version, page, dates, geometry and cells for claim citations. / Giữ ID nguồn, phiên bản, trang, số hiệu, ngày, tọa độ và ô bảng để model có căn cứ dẫn từng ý.
            item = dict(id=r["id"], doc=doc["doc"], version=r["version"], page=r["page"],
                        metadata={k:v for k,v in json.loads(doc["metadata"]).items() if k in ("number","date")}, text=r["raw"], box=region.get("box"),
                        cells=region.get("cells",[]),source_refs=region.get('source_refs',[]),
                        parent_id=region.get('parent_id'),heading=region.get('heading'),
                        kind=region.get('kind'),table_header=region.get('table_header',[]),
                        section_path=region.get('section_path',[]),block_role=region.get('block_role'),block_label=region.get('block_label'))
            if purpose_ids and r["id"] == purpose_ids[0]:
                item["purpose_ids"] = purpose_ids
            bounds = item["box"]
            if bounds and not region.get('parent_id'):
                # Legacy geometric row grouping; new table rows already own their cells.
                # Nhóm các ô cùng hàng theo tọa độ, giữ riêng ID để dẫn đúng ô giá trị.
                peers = []
                for other, other_region in by_page[(r["version"], r["page"])]:
                    box = other_region.get("box")
                    if box and abs(box[1]-bounds[1]) < .003 and abs(box[3]-bounds[3]) < .003:
                        peers.append((box[0], other["id"], other["raw"]))
                if len(peers) > 1:
                    item["same_row"] = [{"id": cid, "text": text} for _, cid, text in sorted(peers)]
            # Bound candidates by text length; count tokens after packing evidence into the prompt. / Giới hạn tập ứng viên bằng độ dài văn bản. Chỉ đếm token sau khi gom nguồn vào prompt.
            cost = max(1, len(item["text"].encode("utf-8")) // 3)
            if cost > min(budget, whole // 2) and (span := excerpt(r, query)):
                # A long row keeps its relevant points rather than crowding out others or vanishing. / Hàng dài giữ các ý liên quan thay vì chiếm chỗ hoặc biến mất.
                item.update(text=r["raw"][slice(*span)], excerpt=span)
                cost = max(1, len(item["text"].encode("utf-8")) // 3)
            if cost <= budget:
                evidence.append(item)
                budget -= cost
    return evidence
