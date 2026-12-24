"""Validate source ownership and character provenance before index publication. / Kiểm tra chủ vùng và nguồn từng ký tự trước khi công bố chỉ mục."""
from functools import lru_cache
import json
from .source_fusion import valid_box
from .source_layout.decorations import decorative_region
from .sentence_chunker import excluded_ornaments, allowed_gap


def _covers(slices):
    """Cell slices cover the cell once, gaps only whitespace. / Các đoạn phủ ô đúng một lần, khoảng hở chỉ là khoảng trắng."""
    last=0
    for a,b,text in sorted(slices):
        if a<last or text[last:a].strip():
            return False
        last=b
    return not text[last:].strip()


def verify_index_provenance(db,version,page_count):
    """Compare all indexed spans against stored source readings and approved edits. / So mọi vùng đã lập chỉ mục với bản đọc lưu và sửa đổi đã duyệt."""
    meta=json.loads(version['metadata'])
    approvals={a['issue_id']:a for a in meta.get('language_approvals',[]) if a.get('source_verified')}

    @lru_cache(maxsize=4)
    def source_page(page):
        row=db.execute('SELECT regions FROM page_reads WHERE version=? AND page=?',(version['id'],page)).fetchone()
        if row is None: raise ValueError('SOURCE_PAGE_NOT_FOUND')
        regions=json.loads(row[0])
        result={r['candidate_id']:r for r in regions}
        if len(result)!=len(regions): raise ValueError('DUPLICATE_SOURCE_CANDIDATE')
        return result

    @lru_cache(maxsize=32)
    def parent_record(parent):
        row=db.execute('SELECT record FROM paragraph_records WHERE version=? AND parent_id=?',(version['id'],parent)).fetchone()
        if row is None: raise ValueError('PARENT_NOT_FOUND')
        return json.loads(row[0])

    def check_ref(ref,text):
        """Validate character mapping, or the exact approved replacement span. / Kiểm tra ánh xạ ký tự hoặc đúng vùng thay thế đã duyệt."""
        page=ref['page']
        if not 1<=page<=page_count or not valid_box(ref['box']) or not 0<=ref['start']<ref['end']<=len(text):
            raise ValueError('INVALID_SOURCE_REFERENCE')
        region=source_page(page).get(ref['candidate_id'])
        if not region or region.get('pending') or ref.get('owner_id')!=region.get('owner_id'):
            raise ValueError('UNOWNED_SOURCE_REFERENCE')
        excerpt=text[ref['start']:ref['end']]
        if 'row' in ref:
            cells=[c for c in region.get('cells',[]) if (c['row'],c['column'])==(ref['row'],ref['column'])]
            # A long cell may be quoted in slices. / Ô dài có thể được trích thành nhiều đoạn.
            whole=cells[0]['text'] if len(cells)==1 else None
            part=whole[ref.get('cell_start',0):ref.get('cell_end',len(whole))] if whole is not None else None
            if part!=excerpt or cells[0]['box']!=ref['box']:
                raise ValueError('TABLE_CELL_SOURCE_MISMATCH')
        elif ref.get('mapping_kind')=='verified_edit':
            issue=approvals.get(ref.get('approval_id'))
            if not issue or issue['source_ref']['candidate_id']!=ref['candidate_id'] or region['box']!=ref['box']:
                raise ValueError('UNVERIFIED_LANGUAGE_EDIT')
            a,b=ref['target_start'],ref['target_end']
            if not 0<=a<b<=len(issue['suggestion']) or excerpt!=issue['suggestion'][a:b]:
                raise ValueError('VERIFIED_EDIT_MAPPING_MISMATCH')
            if region['text'][ref['source_start']:ref['source_end']]!=issue['original']:
                raise ValueError('VERIFIED_EDIT_ORIGINAL_MISMATCH')
        else:
            a,b=ref['source_start'],ref['source_end']
            if region['box']!=ref['box'] or not 0<=a<b<=len(region['text']) or excerpt!=region['text'][a:b]:
                raise ValueError('SOURCE_TEXT_MISMATCH')

    # Each page's accepted source candidates must be represented in a physical parent. / Mỗi ứng viên nguồn được nhận của trang phải thuộc một đoạn cha vật lý.
    for page in range(1,page_count+1):
        regions=source_page(page)
        expected={i for i,r in regions.items() if not r.get('pending') and r.get('score',1.)>=.55 and r['text'].strip() and not decorative_region(r)}
        represented=set()
        for (record,) in db.execute('SELECT record FROM paragraph_records WHERE version=? AND page BETWEEN ? AND ?',
                                    (version['id'],max(1,page-2),page)):
            p=json.loads(record)
            raw=p.get('raw_text',p['text'])
            for ref in p.get('raw_source_refs',p['source_refs']):
                if ref['page']==page:
                    check_ref(ref,raw)
                    region=regions.get(ref['candidate_id'])
                    if region['text'][:ref['source_start']].strip() or region['text'][ref['source_end']:].strip():
                        raise ValueError('PARTIAL_PHYSICAL_PARENT')
                    if ref['candidate_id'] in represented: raise ValueError('DUPLICATE_PHYSICAL_PARENT')
                    represented.add(ref['candidate_id'])
        if expected!=represented: raise ValueError('PHYSICAL_SOURCE_COVERAGE_MISMATCH')
    # Validate children against the canonical parent and its stored page sources. / Đối chiếu đoạn con với đoạn cha chuẩn và nguồn trang đã lưu.
    for raw,evidence,page in db.execute('SELECT raw,evidence,page FROM chunks WHERE version=? ORDER BY id',(version['id'],)):
        e=json.loads(evidence)
        refs=e.get('source_refs',[])
        if not e.get('unit_id') or not refs or min(r['page'] for r in refs)!=page:
            raise ValueError('INVALID_INDEX_UNIT')
        if e.get('kind')=='table_row':
            # Context cells may come from another page, never count them as direct coverage.
            # Ô ngữ cảnh có thể ở trang khác, không tính vào độ phủ trực tiếp.
            for cell in e.get('inherited_cells',[])+e.get('table_header',[]):
                if 'candidate_id' not in cell and 'is_header' not in e: continue
                origin=source_page(cell['page']).get(cell['candidate_id'])
                if not origin or origin.get('pending') or not any(
                        all(c.get(k)==cell.get(k) for k in ('row','column','row_end','column_end','text','box'))
                        for c in origin.get('cells',[])):
                    raise ValueError('INVALID_TABLE_CONTEXT_SOURCE')
        else:
            parent=parent_record(e['parent_id'])
            if raw!=parent['text'][e['paragraph_start']:e['paragraph_end']]:
                raise ValueError('PARENT_TEXT_MISMATCH')
        for ref in refs: check_ref(ref,raw)
        last=0
        for ref in sorted(refs,key=lambda r:r['start']):
            # Table separators are structural markers; other gaps may contain only whitespace. / Dấu phân ô biểu diễn cấu trúc; các khoảng trống khác chỉ được chứa khoảng trắng.
            gap=raw[last:ref['start']]
            if ref['start']<last or (gap.strip(' |') if e.get('kind')=='table_row' else gap.strip()):
                raise ValueError('UNMAPPED_INDEX_TEXT')
            last=ref['end']
        if (raw[last:].strip(' |') if e.get('kind')=='table_row' else raw[last:].strip()):
            raise ValueError('UNMAPPED_INDEX_TEXT')

    # Recheck child coverage after all transactions, including table cell ownership. / Kiểm tra lại độ phủ đoạn con sau mọi giao dịch, kể cả chủ ô bảng.
    for parent_id,record in db.execute('SELECT parent_id,record FROM paragraph_records WHERE version=?',(version['id'],)):
        p=json.loads(record)
        if p['kind']=='excluded_block':
            # Margin, recipient and signature blocks are kept for audit, never indexed. / Khối lề, nơi nhận, chữ ký chỉ lưu để kiểm toán, không lập chỉ mục.
            if db.execute("SELECT 1 FROM chunks WHERE version=? AND json_extract(evidence,'$.parent_id')=? LIMIT 1",(version['id'],parent_id)).fetchone():
                raise ValueError('EXCLUDED_BLOCK_INDEXED')
            continue
        rows=db.execute("SELECT raw,evidence FROM chunks WHERE version=? AND json_extract(evidence,'$.parent_id')=? ORDER BY id",(version['id'],parent_id))
        if p['kind']=='table':
            expected={(c['row'],c['column']) for c in p['cells'] if c['text'].strip()}
            slices={}
            for _,raw_e in rows:
                for r in json.loads(raw_e)['source_refs']:
                    region=source_page(r['page'])[r['candidate_id']]
                    cell=next((c for c in region['cells'] if c['row']==r['row'] and c['column']==r['column'] and c['text'].strip()),None)
                    if cell:
                        slices.setdefault((r['row'],r['column']),[]).append((r.get('cell_start',0),r.get('cell_end',len(cell['text'])),cell['text']))
            if set(slices)!=expected or not all(_covers(v) for v in slices.values()):
                raise ValueError('TABLE_CELL_COVERAGE_MISMATCH')
        else:
            spans=sorted((e['paragraph_start'],e['paragraph_end'],raw) for raw,raw_e in rows for e in [json.loads(raw_e)])
            last=0; omitted=excluded_ornaments(p)
            for a,b,raw in spans:
                if not last<=a<b<=len(p['text']) or not allowed_gap(p['text'],last,a,omitted) or any(a<hi and b>lo for lo,hi in omitted) or raw!=p['text'][a:b]:
                    raise ValueError('INDEX_SENTENCE_COVERAGE_MISMATCH')
                last=b
            if not allowed_gap(p['text'],last,len(p['text']),omitted): raise ValueError('INDEX_SENTENCE_COVERAGE_MISMATCH')
