"""Cell ownership / Quan hệ ô nguồn."""
from Luong1_Nap_Tai_Lieu.sentence_chunker import assembled_pages,chunk_paragraphs
from retrieval_store import library


def table(page, rows):
    cells=[]
    for i,values in enumerate(rows):
        for j,text in enumerate(values):
            if text is None:
                continue
            cells.append(dict(row=i,row_end=i+1,column=j,column_end=j+1,text=text,
                              box=[.1+.4*j,.1+.1*i,.5+.4*j,.2+.1*i]))
    return dict(page=page,kind='table',candidate_id=str(page),engine='pdf',
                box=[.1,.06,.9,.93],text='grid',cells=cells)


def assemble(*tables):
    return [chunk_paragraphs(ps)[0] for _,_,_,ps in
            assembled_pages([(t['page'],[t],[]) for t in tables])]


def test_no_false_header_and_vertical_merge():
    one=table(1,[['Khu vực','Tên'],['A','1. Đồi'],[None,'2. Suối']])
    one['cells'][2]['row_end']=3
    two=table(2,[['','3. Hồ'],['B','1. Núi']])
    a,b=assemble(one,two)
    assert 'Khu vực: A' in a[2][1] and 'A' not in a[2][0]
    assert 'Khu vực: A' in b[0][1] and b[0][2]['inherited_cells'][0]['page']==1
    assert 'Tên: 1. Núi' in b[1][1] and '3. Hồ' not in b[1][1]


def test_late_group_label_and_repeated_header():
    a,b=assemble(table(1,[['Tỉnh','Xã'],['A','9. X'],['','1. Y']]),
                 table(2,[['Tỉnh','Xã'],['B','2. Z']]))
    assert 'Tỉnh: B' in a[-1][1] and a[-1][2]['inherited_cells'][0]['page']==2
    assert b[0][2]['is_header']


def test_data_only_and_unrelated_table():
    a,b=assemble(table(1,[['08h30','Mở cửa'],['10h00','Đóng cửa']]),
                 table(2,[['STT','Mã số'],['1','ABC']]))
    assert '08h30' not in a[1][1]
    assert a[0][2]['table_id']!=b[0][2]['table_id']


def test_layered_column_labels():
    source=table(1,[['STT','Kết quả',None],[None,'Đầu kỳ','Cuối kỳ'],['1','4','6']])
    source['cells'][0]['row_end']=2
    source['cells'][1]['column_end']=3
    rows,=assemble(source)
    assert rows[1][2]['is_header']
    assert 'Kết quả / Cuối kỳ: 6' in rows[-1][1]
    assert rows[-1][0]=='1 | 4 | 6'


def test_late_group_within_table():
    rows,=assemble(table(1,[['Khu vực','Tên'],['A','9. Đồi'],['','1. Đồng'],['B','2. Núi']]))
    assert rows[2][2]['table_path']==['Khu vực','B']
    assert rows[2][2]['inherited_cells'][0]['row']==3
    assert 'B' not in rows[2][0]


def test_schedule_page_carries_labels_but_not_previous_time():
    a,b=assemble(table(1,[['Thời gian','Nội dung'],['09h00','Họp']]),
                 table(2,[['10h00','Trao đổi'],['11h00','Kết thúc']]))
    assert a[1][2]['table_id']==b[0][2]['table_id']
    assert 'Thời gian: 10h00' in b[0][1] and '09h00' not in b[0][1]


def test_grid_and_local_content_conflict_are_distinct():
    from Luong1_Nap_Tai_Lieu.source_fusion import _table_differences
    first=table(1,[['Chỉ số','Giá trị'],['A','20']])
    other=table(1,[['Chỉ số','Giá trị'],['A','21']])
    assert _table_differences(first,[other])==(False,[(1,1)])
    other['cells'][0]['column_end']=2
    assert _table_differences(first,[other])[0]


def test_word_cannot_be_owned_twice():
    from Luong1_Nap_Tai_Lieu.source_fusion import _cell_conflicts
    t=table(1,[['A','B'],['C','D']])
    w=dict(text='A',box=[.12,.11,.15,.13])
    assert _cell_conflicts(t,dict(text='A A',word_boxes=[w,w]))=={(0,0)}


def test_grid_disagreement_requires_geometry_review():
    from Luong1_Nap_Tai_Lieu.source_layout.selection import apply_perfect
    from Luong1_Nap_Tai_Lieu.source_layout.review_focus import table_focus
    t=table(1,[['Tên','Mã'],['X','100']])
    review=dict(status='PENDING',grid_conflict=True,conflict_cells=[[1,1]])
    assert not apply_perfect([t],review,1) and review['perfect_structural_block']
    assert table_focus(review,t)==[]
    review['grid_conflict']=False
    assert table_focus(review,t)==[[1,1]]


def test_ocr_table_keeps_context_contract_and_scores_its_weakest_cell():
    """Retrieval joins rows by these fields; word evidence must not disturb them. / Truy xuất nối hàng bằng các trường này; bằng chứng mức từ không được làm đổi chúng."""
    import json
    one=table(1,[['Khu vực','Tên'],['A','1. Đồi 12'],[None,'2. Suối 30']])
    one['cells'][2]['row_end']=3
    two=table(2,[['','3. Hồ 45'],['B','1. Núi 7']])
    for t in (one,two):
        t.update(engine='ocr2docx-grid',score=.99)
        for c in t['cells']:
            c['word_boxes']=[dict(text=w,box=c['box'],score=.98,pass_readings=[dict(text=w,score=.98)]) for w in c['text'].split()]
    one['cells'][-1]['word_boxes'][-1].update(score=.6,pass_readings=[dict(text='80',score=.9)])
    # The same page records are chunked again after a restart. / Cùng bản ghi trang được chia đoạn lại sau khi khởi động lại.
    for tables in ((one,two),json.loads(json.dumps((one,two)))):
        a,b=assemble(*tables)
        inherited=b[0][2]['inherited_cells'][0]
        assert (inherited['text'],inherited['row'],inherited['page'],inherited['row_end'],inherited['candidate_id'])==('A',1,1,3,'1')
        assert b[0][2]['table_header'] and all(h['candidate_id']=='1' for h in b[0][2]['table_header'])
        weak=a[2][2]
        assert weak['score']==.6 and weak['source_refs'][-1]['doubts']==[dict(text='30',why='passes-differ')]
        assert a[1][2]['score']==.98 and not any(r['doubts'] for r in a[1][2]['source_refs'])


HEAD=['Tỉnh','Xã']


def held(row):
    """Province printed or inherited for a row, with the page that prints it. / Tỉnh của hàng và trang in ra nó."""
    cell=next((c for c in [*row[2]['cells'],*row[2]['inherited_cells']] if c['column']==0 and c['text'].strip()),None)
    return cell and (cell['text'],cell.get('page',row[2]['page_start']))


def test_many_items_in_one_cell_continue_on_the_next_page():
    a,b=assemble(table(1,[HEAD,['A','1. X 2. Y 3. Z']]),table(2,[HEAD,['','4. T 5. U'],['B','1. V']]))
    assert held(b[1])==('A',1) and held(b[2])==('B',2)
    # The label keeps its own page and is not written into the row text. / Nhãn giữ trang riêng, không chép vào chữ của hàng.
    assert 'A' not in b[1][0] and 'Tỉnh: A' in b[1][1]


def test_a_number_gap_or_restart_never_takes_the_label_above():
    for first in ('1. T','5. T','T'):
        _,b=assemble(table(1,[HEAD,['A','1. X 2. Y 3. Z']]),table(2,[HEAD,['',first],['B','1. V']]))
        assert held(b[1]) is None,first


def test_a_run_whose_label_is_printed_on_the_next_page():
    a,b=assemble(table(1,[HEAD,['A','1. X 2. Y'],['','1. T 2. U']]),table(2,[HEAD,['B','3. V 4. W']]))
    assert held(a[1])==('A',1) and held(a[2])==('B',2)
    # Without the next number the run stays unlabelled. / Không có số nối tiếp thì để trống.
    a,_=assemble(table(1,[HEAD,['A','1. X 2. Y'],['','1. T 2. U']]),table(2,[HEAD,['B','1. V']]))
    assert held(a[2]) is None


def test_a_label_inside_the_page_needs_the_next_number():
    rows,=assemble(table(1,[HEAD,['A','1. X'],['','1. T 2. U'],['B','1. V'],['','1. P 2. Q'],['C','3. R']]))
    assert [held(r) and held(r)[0] for r in rows[1:]]==['A',None,'B','C','C']


def test_a_broken_row_keeps_its_key_only_when_other_cells_repeat():
    top=['STT','Tên','Quy chuẩn','Mã']
    one=table(1,[top,['3','Sản phẩm A','QCVN 4:2026','8471']])
    _,b=assemble(one,table(2,[top,['','Sản phẩm A','QCVN4:2026','8523']]))
    assert held(b[1])==('3',1)
    _,b=assemble(one,table(2,[top,['','Sản phẩm B','QCVN 4:2026','8523']]))
    assert held(b[1]) is None


def test_repeated_header_tolerates_a_misread_letter_not_a_number():
    one=table(1,[['Tỉnh','Kết quả thực hiện năm 2025'],['A','1. X']])
    for label,same in (('Kết quà thực hiên năm 2025',True),('Kết quả thực hiện năm 2026',False),('Tổng kinh phí',False)):
        a,b=assemble(one,table(2,[['Tỉnh',label],['','2. Y']]))
        assert (a[1][2]['table_id']==b[1][2]['table_id'])==same,label


def test_a_footnote_under_the_table_does_not_cut_it_but_unread_ink_does():
    one=table(1,[HEAD,['A','1. Suối11 2. Đồi*']]); one.update(box=[.1,.06,.9,.84],text='A | 1. QL12 2. Đồi*')
    title=dict(page=1,kind='text',candidate_id='title',engine='pdf',box=[.1,.02,.9,.05],text='DANH SÁCH XÃ BIÊN GIỚI VIỆT NAM11')
    two=table(2,[HEAD,['','3. Z']])
    note=dict(page=1,kind='text',candidate_id='note',engine='pdf',box=[.1,.9,.9,.93],text='11 Phụ lục này được thay thế.')
    pages=lambda n:[chunk_paragraphs(ps)[0] for _,_,_,ps in assembled_pages([(1,[title,one,n],[]),(2,[two],[])])]
    assert held(pages(note)[1][1])==('A',1)
    assert held(pages(dict(note,pending=True))[1][1]) is None
    for text in ('* Ghi chú của bảng.','* Đã sáp nhập.','¹¹ Phụ lục này được thay thế.','!! Phụ lục này được thay thế.','|'):
        assert held(pages(dict(note,text=text))[1][1])==('A',1),text
    # Low on the page is not enough. / Nằm thấp trên trang là chưa đủ.
    for text in ('Các xã trên thực hiện theo quy định tại Điều 5.','30 xã trên thực hiện từ năm 2027.','1. Các xã thực hiện.','- Các xã thực hiện.',
                 '“Các xã trên thực hiện theo Điều 5.','"Điều 5. Các xã','(Kèm theo danh sách các xã nêu trên)','30 Xã biên giới thực hiện theo quy định.',
                 '“Khu vực biên giới” gồm các xã trên.','"Khu vực biên giới" gồm các xã trên.','(Danh sách này thay danh sách cũ)','30 Xã trên thực hiện từ năm 2027.',
                 '1) Các xã thực hiện.','** Các xã thực hiện.','12 Phụ lục này được thay thế.'):
        assert held(pages(dict(note,text=text))[1][1]) is None,text
    # Body text below the table ends it. / Chữ thân bài dưới bảng kết thúc bảng.
    one['box']=[.1,.06,.9,.74]
    assert held(pages(dict(note,box=[.1,.78,.9,.82]))[1][1]) is None


def test_a_row_cut_mid_sentence_keeps_its_key():
    top=['STT','Nội dung','Đơn vị','Ghi chú']
    def next_row(before,after):
        _,b=assemble(table(1,[top,['3',*before]]),table(2,[top,['',*after]]))
        return held(b[1])
    assert next_row(['Lập kế hoạch kiểm tra','Phòng A',''],['và báo cáo kết quả','',''])==('3',1)
    assert next_row(['Lập kế hoạch kiểm tra.','Phòng A',''],['và báo cáo kết quả','','']) is None
    assert next_row(['Lập kế hoạch kiểm tra','Phòng A',''],['Báo cáo kết quả','','']) is None
    assert next_row(['Lập kế hoạch kiểm tra','',''],['','phòng B phối hợp','']) is None
    # Short marks repeat in unrelated rows. / Dấu ngắn lặp ở cả hàng không liên quan.
    assert next_row(['Lập kế hoạch','Có','2026'],['Báo cáo','Có','2026']) is None
    assert next_row(['Lập kế hoạch','có','x'],['Báo cáo','không','x']) is None


def test_a_blank_key_is_the_rest_of_a_row_when_every_other_row_prints_one():
    top=['STT','Nội dung','Đơn vị']
    keyed=[['1','Rà soát hồ sơ.','Phòng A'],['2','Kiểm tra thực địa.','Phòng B']]
    def first(before,*after):
        _,b=assemble(table(1,[top,*before]),table(2,[top,*after]))
        return held(b[1])
    assert first(keyed,['','Báo cáo kết quả.',''],['3','Lưu hồ sơ.','Phòng C'])==('2',1)
    # Rows without a key exist elsewhere: this may be a new one. / Chỗ khác cũng có hàng không khóa: đây có thể là hàng mới.
    assert first([*keyed,['','Họp giao ban.','Phòng C']],['','Báo cáo kết quả.','']) is None
    assert first(keyed,['','Báo cáo kết quả.',''],['','Lưu hồ sơ.','Phòng C']) is None
    assert first(keyed[:1],['','Báo cáo kết quả.','']) is None
    for text in ('Tổng cộng','Tổng cộng các khoản','Cộng: 12'):
        assert first(keyed,['',text,'12']) is None,text
    assert first(keyed,['','Công tác phối hợp.',''])==('2',1)


def test_known_limit_a_lone_row_that_lost_its_number_looks_like_the_rest_of_the_row_above():
    # Nothing on the page tells the two apart; row 3 is wrongly shown as 2. / Không gì trên trang phân biệt được; hàng 3 bị ghi nhầm là 2.
    top=['STT','Nội dung','Đơn vị']
    _,b=assemble(table(1,[top,['1','Rà soát hồ sơ.','Phòng A'],['2','Kiểm tra thực địa.','Phòng B']]),
                 table(2,[top,['','Báo cáo kết quả.','Phòng D']]))
    assert held(b[1])==('2',1) and 'Báo cáo kết quả.' in b[1][1]


def test_undecidable_continuations_stay_unlabelled_but_keep_their_own_words():
    top=['STT','Nội dung','Đơn vị']
    first,second=['1','Rà soát hồ sơ.','Phòng A'],['2','Kiểm tra thực địa.','Phòng B']
    cases=(
        # Another row has no key either. / Bảng còn hàng khác cũng không có khóa.
        ([first,second,['','Họp giao ban.','Phòng C']],[['','Báo cáo kết quả.','']]),
        # One keyed row cannot show a habit. / Một hàng có khóa chưa đủ cho thấy quy luật.
        ([first],[['','Báo cáo kết quả.','']]),
        # The page's first number was lost. / Số của hàng đầu trang bị mất.
        ([first,second],[['','Báo cáo kết quả.','Phòng D'],['4','Lưu hồ sơ.','Phòng C']]),
    )
    for before,after in cases:
        _,b=assemble(table(1,[top,*before]),table(2,[top,*after]))
        row=next(x for x in b if 'Báo cáo kết quả' in x[1])
        assert held(row) is None,row[1]
        assert 'Nội dung: Báo cáo kết quả.' in row[1]
        kho=library([('Kế hoạch',['doc'],[(page,x[1],x[2]) for page,rows in enumerate((_,b),1) for x in rows])])
        found=kho.db.execute("SELECT raw FROM chunks WHERE id IN(SELECT rowid FROM search WHERE search MATCH '\"báo cáo kết quả\"')").fetchall()
        assert [x['raw'] for x in found]==[row[1]]
