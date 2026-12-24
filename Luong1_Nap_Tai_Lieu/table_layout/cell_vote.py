"""Verify a table cell by cell instead of as one block. / Xác minh bảng theo từng ô thay vì cả khối.

Every cell gathers its readings (grid OCR, the two cell re-reads, the layout model's cell at the same place)
and goes through the same vote rules as text lines. The table is accepted only when every cell is settled;
otherwise the card stays and lists the cells still open.
Mỗi ô gom các bản đọc (OCR theo lưới, hai lượt đọc lại ô, ô cùng vị trí của mô hình bố cục) rồi qua cùng
các quy tắc bỏ phiếu như dòng chữ. Bảng chỉ được nhận khi mọi ô đã chốt; nếu không, thẻ giữ lại và ghi rõ các ô còn mở.
"""
from storage.source_records import compact

from ..source_layout.reading_quality import agree_on_critical
from ..source_layout.vote import vote_choice


def layout_cells(table, other):
    """Cells of another reader's table, matched to the grid cell holding their centre. / Ô của bảng bộ đọc khác, ghép vào ô lưới chứa tâm của chúng."""
    found = []
    for cell in other.get('cells') or []:
        if not cell.get('text', '').strip():
            continue
        x, y = (cell['box'][0]+cell['box'][2])/2, (cell['box'][1]+cell['box'][3])/2
        home = next((c for c in table['cells'] if c['box'][0] <= x <= c['box'][2] and c['box'][1] <= y <= c['box'][3]), None)
        if home:
            found.append(dict(row=home['row'], column=home['column'], text=cell['text'],
                              engine=other.get('origin', 'layout'), score=other.get('score', 0.)))
    return found


def hidden_cells(table, lines):
    """Hidden text-layer lines joined per grid cell, in reading order. / Dòng lớp chữ ẩn gộp theo ô lưới, theo thứ tự đọc."""
    joined = {}
    for line in sorted(lines, key=lambda r: (r['box'][1], r['box'][0])):
        found = layout_cells(table, dict(cells=[dict(text=line['text'], box=line['box'])], origin=line['origin'], score=line.get('score', 0.)))
        for item in found:
            place = (item['row'], item['column'])
            if place in joined:
                joined[place]['text'] += ' ' + item['text']
                joined[place]['score'] = min(joined[place]['score'], item['score'])
            else:
                joined[place] = item
    return list(joined.values())


def _readings(table, review, cell):
    """All readings of one cell, the grid reading first. / Mọi bản đọc của một ô, bản đọc lưới đứng đầu."""
    place = (cell['row'], cell['column'])
    scores = [w.get('score', 0.) for w in cell.get('word_boxes') or []]
    found = [dict(text=cell['text'], engine=table.get('engine', 'primary'), box=cell['box'],
                  score=min(scores) if scores else table.get('score', 0.))]
    for retry in review.get('retry_cells', []):
        if (retry['row'], retry['column']) == place:
            found.extend(dict(text=v['text'], engine=v.get('engine', 'retry'), box=cell['box'], score=v.get('score', 0.))
                         for v in retry.get('readings', []) if v.get('text', '').strip())
    found.extend(dict(text=a['text'], engine=a['engine'], box=cell['box'], score=a.get('score', 0.))
                 for a in table.get('cell_alternatives', []) if (a['row'], a['column']) == place)
    return found


def settle_cell(table, review, cell, lexicon):
    """(text, rule) for a settled cell, or (None, None). / (chữ, quy tắc) cho ô đã chốt, hoặc (None, None)."""
    readings = _readings(table, review, cell)
    if len(readings) < 2:
        return None, None
    # One reader disputing a number or name keeps the cell open. / Một bản khác về số hoặc tên thì ô vẫn mở.
    if not agree_on_critical([r['text'] for r in readings if r['text'].strip()]):
        return None, None
    # Another reader gives the same text: keep the grid reading. / Bộ đọc khác ra cùng chữ: giữ bản đọc lưới.
    if any(compact(r['text']) == compact(cell['text']) for r in readings[1:]):
        return cell['text'], 'cell_agree'
    reading, rule = vote_choice(dict(readings=readings), lexicon)
    return (reading['text'], rule) if reading else (None, None)


def vote_tables(regions, reviews, lexicon):
    """Settle pending table cards cell by cell; returns {rule: cells} for accepted tables. / Chốt thẻ bảng chờ theo từng ô; trả {quy tắc: số ô} cho bảng được nhận."""
    counts = {}
    for review in reviews:
        if review.get('status') != 'PENDING':
            continue
        members = [r for r in regions if r.get('owner_id') == review.get('owner_id')]
        if len(members) != 1 or members[0].get('kind') != 'table':
            continue
        table = members[0]
        cells = [c for c in table['cells'] if c['text'].strip() or c.get('unresolved_words')]
        decided = {(c['row'], c['column']): settle_cell(table, review, c, lexicon) for c in cells}
        open_cells = [dict(row=r, column=c) for (r, c), (text, _) in decided.items() if text is None]
        if open_cells or not cells:
            review['cells_pending'] = open_cells  # Only these need a person / Chỉ các ô này cần người duyệt.
            continue
        for cell in cells:
            text, rule = decided[(cell['row'], cell['column'])]
            if text != cell['text']:
                cell.update(text=text, word_boxes=[], voted_from=cell['text'], vote=rule)
            counts[rule] = counts.get(rule, 0) + 1
        rows = {}
        for cell in sorted(table['cells'], key=lambda c: (c['row'], c['column'])):
            rows.setdefault(cell['row'], []).append(cell['text'])
        table['text'] = table['raw_text'] = '\n'.join(' | '.join(row) for row in rows.values())
        table.update(pending=False, unresolved_words=[], auto_accepted=True, auto_engine='cell-vote',
                     score=max(.55, table.get('score', 0.)), verified=False)
        review.update(status='APPROVED', confirmed=table['text'], confirmed_by='cell_vote', auto_policy='cell_vote_v1',
                      cells_pending=[])
    return counts
