"""Resolve overlapping physical text without deleting repetitions at other locations. / Giải quyết chữ chồng vị trí, không xóa lần lặp ở vị trí khác."""
import hashlib
import json
import math
import re
import unicodedata
from collections import defaultdict
from difflib import SequenceMatcher

from storage.source_records import (area, candidate, classify_page, clipped_box, compact, image_coverage, intersection, iom, iou, physical_order, protected, source_rank, stable_id, text_of, union_box, valid_box, words, _table_valid)

REVISION = 'source-fusion-v2-ocr2docx'


def _cell_conflicts(table, item):
    """Check an overlapping word against the cell at its own position. / Đối chiếu từ chồng lấp với ô tại đúng vị trí của nó."""
    cells = table['cells']
    tokens = item.get('word_boxes') or [{'text': item['text'], 'box': item['box']}]
    if compact(' '.join(w['text'] for w in tokens))!=compact(item['text']):
        return None
    conflicts=set()
    offsets={}
    for word in tokens:
        b = word.get('box')
        if not valid_box(b):
            return None
        matches = [c for c in cells if intersection(c['box'], b)/area(b) >= .70]
        if len(matches)!=1:
            return None
        # Never match repeated words to one occurrence. / Mỗi lần xuất hiện cần vị trí riêng.
        cell=matches[0]
        key=cell['row'],cell['column']
        phrase=unicodedata.normalize('NFC',' '.join(word['text'].split()))
        content=unicodedata.normalize('NFC',' '.join(cell['text'].split()))
        hit=re.compile(r'(?<!\w)'+re.escape(phrase)+r'(?!\w)').search(content,offsets.get(key,0))
        if hit:
            offsets[key]=hit.end()
        else:
            conflicts.add(key)
    return conflicts


def _distinct(regions):
    """Keep repeats at different positions. / Giữ chữ lặp ở các vị trí khác nhau."""
    result=[]
    for item in regions:
        if not any(compact(item['text'])==compact(k['text']) and iom(item['box'],k['box'])>=.85 for k in result):
            result.append(item)
    return result


def _table_differences(table, alternatives):
    """Separate grid disagreements from local text differences. / Tách sai lưới và sai chữ từng ô."""
    def grid(t):
        return {(c['row'],c['column']):(c.get('row_end',c['row']+1),c.get('column_end',c['column']+1),
                compact(c['text'])) for c in t['cells']}
    expected=grid(table)
    cells=set()
    structural=False
    for item in alternatives:
        if item.get('kind')=='table':
            if not _table_valid(item):
                structural=True
                continue
            actual=grid(item)
            if actual.keys()!=expected.keys() or any(v[:2]!=actual[k][:2] for k,v in expected.items()):
                structural=True
                continue
            cells.update(k for k,v in expected.items() if v!=actual[k])
        else:
            changed=_cell_conflicts(table,item)
            if changed is None:
                structural=True
            else:
                cells.update(changed)
    return structural,sorted(cells)


def _group_review(selected, alternatives, code, *, blocking=True):
    """Review the whole ownership group rather than an arbitrary overlapping line. / Xác minh cả nhóm chủ vùng thay vì chọn tùy ý một dòng chồng lấp."""
    all_items = selected + alternatives
    owner = stable_id(sorted(r['candidate_id'] for r in all_items))
    bounds = union_box(r['box'] for r in all_items)
    readings = []
    for origin in dict.fromkeys(r['origin'] for r in all_items):
        group=_distinct(r for r in all_items if r['origin']==origin)
        # Bind each selectable reading to its exact physical candidates.
        # Liên kết lựa chọn với đúng ứng viên vật lý.
        readings.append(dict(text=text_of(group),engine=origin,box=union_box(r['box'] for r in group),
                             score=min(r['score'] for r in group),candidate_ids=[r['candidate_id'] for r in group]))
    for r in selected:
        r.update(owner_id=owner, pending=True)
    # Include unresolved word/cell evidence in the revision-bound review signature. / Gắn bằng chứng từ/ô chưa rõ vào chữ ký xác minh của revision.
    for r in selected:
        for word in r.get('unresolved_words',[]):
            readings.append(dict(text=word.get('text',''),engine='ocr2docx-unresolved',
                                 box=word['box'],score=word.get('score',0.)))
    severity='S3' if code=='PROTECTED_CONFLICT' else 'S4' if code in ('CELL_OWNERSHIP_CONFLICT','INTRA_SOURCE_OVERLAP') else 'S2'
    result=dict(box=bounds, owner_id=owner, readings=readings, status='PENDING',code=code, blocking=blocking,severity=severity)
    if len(selected)==1 and selected[0].get('kind')=='table':
        result['table_cells']=[{k:c[k] for k in ('row','column','text','box')} for c in selected[0]['cells']]
        # The source signature also binds the grid, not just its flattened text. / Chữ ký nguồn ràng buộc cả lưới, không chỉ chuỗi chữ đã làm phẳng.
        readings.append(dict(engine='table-grid',text='',box=bounds,score=selected[0]['score'],cells=result['table_cells']))
    return result


def _annotate(selected, alternatives):
    owner = stable_id(sorted(r['candidate_id'] for r in selected+alternatives))
    for r in selected:
        r['owner_id'] = owner
    if selected and alternatives:
        # Retain alternate readings once, not one copy per selected word or chunk. / Giữ bản đọc thay thế một lần, không sao chép cho mỗi từ hoặc đoạn chọn.
        selected[0]['alternatives'] = alternatives
    return owner


def _components(items):
    """Sweep by vertical start; group only physically overlapping candidates. / Quét theo mép trên, chỉ gom ứng viên chồng nhau vật lý."""
    order = sorted(range(len(items)), key=lambda i: items[i]['box'][1])
    parent = list(range(len(items)))
    def root(i):
        while i != parent[i]:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    active = []
    for i in order:
        a = items[i]
        active = [j for j in active if items[j]['box'][3] > a['box'][1]]
        for j in active:
            b = items[j]
            if iom(a['box'], b['box']) >= .65:
                parent[root(i)] = root(j)
        active.append(i)
    groups = defaultdict(list)
    for i, r in enumerate(items):
        groups[root(i)].append(r)
    return list(groups.values())


def fuse_candidates(candidates, page_type):
    """Return selected readings and explicit conflicts; never rewrite source text. / Trả bản đọc đã chọn và xung đột rõ ràng, không viết lại nguồn."""
    unique = {}
    for r in candidates:
        if r['text'].strip():
            unique.setdefault(r['candidate_id'], dict(r))
    items = list(unique.values())
    selected, reviews = [], []
    # Structured tables own their cells, not every line elsewhere on the page. / Bảng có cấu trúc chỉ sở hữu các ô của nó, không mọi dòng khác trên trang.
    tables = sorted([r for r in items if r.get('kind') == 'table' and _table_valid(r)],
                    key=lambda r: (source_rank(r['origin'], page_type), -area(r['box'])))
    consumed = set()
    for table in tables:
        if table['candidate_id'] in consumed:
            continue
        others = [r for r in items if r['candidate_id'] not in consumed
                  and r['candidate_id'] != table['candidate_id'] and iom(r['box'], table['box']) >= .65]
        consumed.update(r['candidate_id'] for r in [table, *others])
        _annotate([table], others)
        # Exact PDF tables are checked only against the same PDF text. / Bảng PDF chính xác chỉ đối chiếu với chính lớp chữ PDF.
        exact = table.get('engine') == 'pdf-table'
        # A ruled OCR grid owns its geometry; a layout model's differently shaped table is cell evidence, not a conflict.
        # Lưới OCR theo đường kẻ quyết định hình dạng; bảng khác hình của mô hình bố cục là bằng chứng theo ô, không phải xung đột.
        if table.get('engine') == 'ocr2docx-grid':
            shaped = [r for r in others if r.get('kind') == 'table' and r['origin'].startswith('layout') and _table_valid(r)
                      and {(c['row'], c['column']) for c in r['cells']} != {(c['row'], c['column']) for c in table['cells']}]
            # A scanner's hidden text layer inside the grid is a reading per cell as well. / Lớp chữ ẩn của máy quét trong lưới cũng là bản đọc theo ô.
            hidden = [r for r in others if r['origin'].startswith('native') and r.get('native_hidden') and r.get('kind') != 'table']
            if shaped or hidden:
                from .table_layout.cell_vote import hidden_cells, layout_cells
                table['cell_alternatives'] = [a for r in shaped for a in layout_cells(table, r)] + hidden_cells(table, hidden)
                others = [r for r in others if r not in shaped and r not in hidden]
        structural,cells=_table_differences(table,(r for r in others if not exact or r['origin'].startswith('native')))
        conflict=structural or bool(cells)
        if conflict or table.get('pending') or table['score']<.55:
            review=_group_review([table], others, 'CELL_OWNERSHIP_CONFLICT' if conflict else 'UNVERIFIED_TABLE')
            review.update(grid_conflict=structural,conflict_cells=[list(k) for k in cells])
            reviews.append(review)
        selected.append(table)
    for group in _components([r for r in items if r['candidate_id'] not in consumed]):
        origins = defaultdict(list)
        for r in group:
            origins[r['origin']].append(r)
        # Hidden PDF text is evidence, not a preferred visible reading on mixed pages. / Chữ PDF ẩn là bằng chứng, không phải bản đọc nhìn thấy được ưu tiên trên trang hỗn hợp.
        hidden_native = bool(origins.get('native')) and all(r.get('native_hidden') for r in origins['native'])
        policy = 'SEARCHABLE_SCAN' if hidden_native else page_type
        primary_origin = min(origins, key=lambda o: (source_rank(o, policy), o))
        primary = origins[primary_origin]
        # Collapse identical overlapping reads inside one pass, but not legitimate repeated positions. / Gộp bản đọc trùng chồng nhau trong một lượt, vẫn giữ lặp ở vị trí thật khác.
        keep = _distinct(primary)
        alternatives = [r for r in group if r not in keep]
        _annotate(keep, alternatives)
        main = text_of(keep)
        # Apply identical duplicate rules on both sides. / Lọc trùng cùng vị trí ở cả hai phía.
        other_groups=[_distinct(rs) for origin,rs in origins.items() if origin!=primary_origin]
        conflict = any(compact(text_of(rs))!=compact(main) or protected(text_of(rs))!=protected(main) for rs in other_groups)
        intra=any(iom(a['box'],b['box'])>=.65 for i,a in enumerate(keep) for b in keep[i+1:])
        if intra:
            reviews.append(_group_review(keep,alternatives,'INTRA_SOURCE_OVERLAP'))
        elif conflict:
            code = ('PROTECTED_CONFLICT' if any(protected(main) != protected(text_of(rs)) for rs in other_groups)
                    else 'AMBIGUOUS_OVERLAP')
            reviews.append(_group_review(keep, alternatives, code))
            if code=='PROTECTED_CONFLICT':
                reviews[-1]['protected_tokens']=[list(protected(r['text'])) for r in reviews[-1]['readings']]
        elif (policy == 'SEARCHABLE_SCAN' and primary_origin == 'native') or any(
                r['score'] < .55 or r.get('pending') or r.get('kind') == 'table' for r in keep):
            reviews.append(_group_review(keep, alternatives, 'UNVERIFIED_READING'))
        selected.extend(keep)
    # A stable physical order is a fallback. Multi-column reading order is handled by Vision. / Thứ tự vật lý ổn định là dự phòng; Vision xử lý thứ tự nhiều cột.
    return physical_order(selected), reviews
