"""Structural paths / Đường dẫn cấu trúc."""
from Luong1_Nap_Tai_Lieu.section_path import annotate,level
from Luong1_Nap_Tai_Lieu.sentence_chunker import page_paragraphs,chunk_paragraphs


def build(*texts):
    ps=page_paragraphs([dict(page=2,text=t,box=[.1,.12+i*.08,.88,.15+i*.08],
                             candidate_id=str(i),engine='pdf') for i,t in enumerate(texts)])
    annotate(ps,[])
    return ps


def test_depth_reset_and_context():
    assert level('IV.')<level('4.')<level('4.2.')
    ps=build('III. Khu vực','4. Khu vực xa','4.2. Địa bàn','Chi tiết.', 'IV. Phân công')
    assert ps[3]['section_path']==['III. Khu vực','4. Khu vực xa','4.2. Địa bàn']
    assert ps[-1]['section_path']==['IV. Phân công']
    assert 'III. Khu vực' in chunk_paragraphs(ps)[0][3][1]


def test_legal_references_and_appendix():
    ps=build('Chương II','Điều 7. Yêu cầu','1. Quy trình','a) Đăng ký',
             'Theo Điều 3 của quy định.', 'Phụ lục A','DANH SÁCH NHÓM')
    assert ps[4]['section_path']==['Chương II','Điều 7. Yêu cầu','1. Quy trình','a) Đăng ký']
    assert 'Phụ lục A' in ps[-1]['section_path'][0]
    assert 'Điều' not in str(ps[-1]['section_path'])


def test_ordinal_and_inline():
    ps=build('Thứ nhất, về kế hoạch:', 'Về kinh phí: Bố trí theo kỳ.', 'Thứ hai, về nhân sự:')
    assert ps[1]['section_path']==['Thứ nhất, về kế hoạch:', 'Về kinh phí:']
    assert ps[2]['section_path']==['Thứ hai, về nhân sự:']


def test_chapters_quoted_in_prose_do_not_reset_path():
    ps=build('II. Phạm vi','2. Tổ chức','2.1. Cơ cấu',
             'Chương III. Quản lý; Chương IV. Kế toán.', '2.2. Điều hành')
    assert ps[3]['section_path']==ps[2]['section_path']
    assert ps[4]['section_path']==['II. Phạm vi','2. Tổ chức','2.2. Điều hành']


def test_long_lead_with_internal_semicolon():
    lead='Về quản lý, giám sát các đơn vị; thực hiện kiểm tra các cơ sở sản xuất, kinh doanh trên địa bàn tỉnh:'
    ps=build('Thứ nhất, về kiểm tra:',lead+' Thực hiện định kỳ.')
    assert ps[-1]['section_path']==['Thứ nhất, về kiểm tra:',lead]


def test_dotted_item_prefix_is_not_a_sentence():
    from Luong1_Nap_Tai_Lieu.sentence_chunker import validate_coverage
    ps=build('III. Kết quả','(7). Bổ sung thiếu sót. Kiểm tra lại.','(8).Thực hiện ngay.')
    chunks,_=chunk_paragraphs(ps)
    validate_coverage(ps,chunks)
    assert [raw for raw,_,_ in chunks][1:]==['(7). Bổ sung thiếu sót.','Kiểm tra lại.','(8).Thực hiện ngay.']
    assert ps[-1]['section_path']==['III. Kết quả','(8).']
