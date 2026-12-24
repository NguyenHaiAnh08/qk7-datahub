"""Visual line grouping / Ghép dòng theo bố cục."""
import pymupdf
from Luong1_Nap_Tai_Lieu.page_extract import native_candidates
from Luong1_Nap_Tai_Lieu.sentence_chunker import page_paragraphs, chunk_paragraphs, validate_coverage


def line(i, text, bold=True, **kw):
    return dict(dict(page=2, candidate_id=str(i), text=text, origin='native', engine='pdf',
                     box=[.14,.2+i*.03,.85,.225+i*.03], bold=bold), **kw)


def test_multiline_native_title():
    with pymupdf.open() as doc:
        p=doc.new_page()
        p.insert_text((72,200),'ANNUAL REPORT',fontname='hebo')
        native,_=native_candidates(p)
        assert native[0]['bold'] and native[0]['font_size'] > 0


def test_heading_is_atomic_and_cited():
    ps=page_paragraphs([line(0,'NỘI DUNG THỨ II. ĐỊNH HƯỚNG'),
                        line(1,'ĐỔI MỚI'),line(2,'VÀ HỢP TÁC'),
                        line(3,'Nội dung ngắn.',False),line(4,'III. KẾT LUẬN')])
    assert ps[0]['heading']=='NỘI DUNG THỨ II. ĐỊNH HƯỚNG ĐỔI MỚI VÀ HỢP TÁC'
    chunks,_=chunk_paragraphs(ps)
    validate_coverage(ps,chunks)
    assert chunks[0][0]==ps[0]['heading'] and len(chunks[0][2]['source_refs'])==3
    assert ps[-1]['heading']=='III. KẾT LUẬN'


def test_separate_titles_and_pending():
    ps=page_paragraphs([line(0,'I. MỞ ĐẦU'),line(1,'II. PHẠM VI'),
                        line(2,'ĐỢT HAI',pending=True),line(3,'KẾT THÚC')])
    assert [p['text'] for p in ps]==['I. MỞ ĐẦU','II. PHẠM VI','KẾT THÚC']


def test_indented_wrap_and_code_suffix():
    ps=page_paragraphs([line(0,'I. HIỆU LỰC CỦA QUYẾT ĐỊNH 98-',box=[.21,.20,.89,.225]),
                        line(1,'QĐ/AB',box=[.12,.23,.25,.255]),line(2,'Nội dung.',False)])
    assert ps[0]['heading']=='I. HIỆU LỰC CỦA QUYẾT ĐỊNH 98- QĐ/AB'
    assert len(ps[0]['source_refs'])==2
    validate_coverage(ps,chunk_paragraphs(ps)[0])


def test_margin_number_only():
    ps=page_paragraphs([line(0,'2',False,box=[.49,.02,.51,.04]),line(1,'2',False),
                        line(2,'3',False,box=[.49,.93,.51,.96])])
    # The body "2" stays; the bottom page number is kept only as a margin record.
    # Số "2" trong thân giữ lại; số trang cuối trang chỉ lưu thành bản ghi ngoài lề.
    assert [p['text'] for p in ps if p['kind']!='excluded_block']==['2']
    assert [(p['text'],p['block_role']) for p in ps if p['kind']=='excluded_block']==[('3','margin')]


def test_styled_child_starts_separate_section():
    from Luong1_Nap_Tai_Lieu.section_path import annotate
    ps=page_paragraphs([line(0,'II. TẦM NHÌN'),line(1,'1. Các quan điểm'),
                        line(2,'Quan điểm thứ nhất - Phát triển:',italic=True),
                        line(3,'Quan điểm thứ hai - Đổi mới:',italic=True)])
    annotate(ps,[])
    assert ps[-1]['section_path']==['II. TẦM NHÌN','1. Các quan điểm','Quan điểm thứ hai - Đổi mới:']


def test_parenthesized_groups_and_greetings():
    from Luong1_Nap_Tai_Lieu.section_path import annotate
    ps=page_paragraphs([line(0,'Kính thưa các đại biểu,'),line(1,'IV. CÔNG VIỆC'),
                        line(2,'(1) Nhóm thứ nhất'),line(3,'(2) Nhóm thứ hai')])
    annotate(ps,[])
    assert ps[0]['section_path']==[]
    assert ps[-1]['section_path']==['IV. CÔNG VIỆC','(2) Nhóm thứ hai']


def test_emphasis_ends_in_next_line_before_body():
    ps=page_paragraphs([line(0,'2. Triển khai kế hoạch phát triển'),
                        line(1,'hạ tầng. Đơn vị chủ trì thực hiện.',False,emphasized_prefix='hạ tầng.')])
    assert ps[0]['heading']=='2. Triển khai kế hoạch phát triển hạ tầng.'
    assert ps[0]['kind']=='paragraph'
    chunks,_=chunk_paragraphs(ps)
    validate_coverage(ps,chunks)
    assert chunks[0][0]==ps[0]['heading'] and len(chunks[0][2]['source_refs'])==2


def test_cross_page_lead_with_folio_and_pending_barrier():
    from Luong1_Nap_Tai_Lieu.sentence_chunker import assembled_pages
    a=line(0,'Về phân cấp quản lý và thực hiện nhiệm vụ',False,box=[.12,.85,.9,.89])
    number=line(1,'3',False,page=3,box=[.49,.04,.51,.06])
    b=line(2,'tại cơ sở: Giao các đơn vị triển khai.',False,page=3,box=[.12,.10,.89,.14])
    def build(extra):
        return list(assembled_pages([(2,[a],[]),(3,[number,*extra,b],[])]))[0][3][0]
    joined=build([])
    assert joined['heading']==a['text']+' tại cơ sở:'
    assert len(joined['source_refs'])==2
    assert not build([line(3,'chờ đọc',False,page=3,pending=True)])['heading']
