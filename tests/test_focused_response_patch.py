"""Regression for localized review and grounded concise replies / Kiểm thử bản vá từ và câu trả lời."""
from contextlib import contextmanager
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
import sys
import json
import pytest

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'Luong2_Truy_Van'))
from Luong1_Nap_Tai_Lieu.source_layout.review_focus import text_focus
from focused_facts import focused_facts
from query_plan import claim_relevant
from query_helpers import verified_prose
from model_services import llama_runtime


def line(text,y):
    words=text.split()
    return dict(text=text,box=[.1,y,.1+len(words)*.08,y+.025],word_boxes=[
        dict(text=w,box=[.1+i*.08,y,.16+i*.08,y+.025]) for i,w in enumerate(words)])


def test_multiline_retry_geometry_and_context():
    a='Chuẩn bị đủ tài liệu. Điểm cầu Trung ương.'
    b='Chuẩn bị đủ tài liệu. Điểm cầu 1rung ương.'
    retry={'lines':[line('Chuẩn bị đủ tài liệu.',.15),line('Điểm cầu Trung ương.',.2)]}
    focus=text_focus({'retry_readings':[retry]},[],[dict(text=a),dict(text=b)])
    h,=focus['hunks']
    assert focus['hunks_editable'] and h['boxes']
    assert h['variants']==[dict(text='Trung',before='cầu',after='ương.'),dict(text='1rung',before='cầu',after='ương.')]
    assert all(box[1]==.2 and box[3]==.225 and box[2]-box[0]<.25 for box in h['boxes'])
    assert h['fixed_before']+'Trung'+h['fixed_after']==a


def test_dispute_without_geometry_does_not_guess_crop():
    focus=text_focus({},[],[dict(text='A chữ B'),dict(text='A chứ B')])
    assert focus['hunks'][0]['boxes']==[]
    assert not focus['complete_geometry']


def test_equal_tokens_only_whitespace_no_false_dispute():
    focus=text_focus({},[],[dict(text='Đúng  giờ'),dict(text='Đúng giờ')])
    assert not focus['hunks']


def store(texts):
    rows={i:dict(id=i,version=1,page=1,raw=text,evidence='{}') for i,text in enumerate(texts,1)}
    kho=SimpleNamespace(chunks=lambda ids,scope:{i:rows[i] for i in ids if i in rows and 1 in scope})
    return kho,rows


@pytest.mark.parametrize('question,text,expected',[
 ('Chuyên đề bảo vệ môi trường còn đề cập việc chủ động thích ứng với hiện tượng gì?',
  'Bảo vệ môi trường, chủ động thích ứng với biến đổi khí hậu.', 'biến đổi khí hậu'),
 ('Chuyên đề môi trường ghi Nghị quyết 24-NQ/TW ban hành ngày nào?',
  'Nghị quyết số 24-NQ/TW ngày 01/02/2020 về môi trường.', '01/02/2020'),
 ('Văn bản số 24 của Trung ương về môi trường ghi ngày tháng năm nào?',
  'Nghị quyết số 24-NQ/TW ngày 01/02/2020 về môi trường.', '01/02/2020'),
 ('Ky hieu nghi quyet duoc tong ket trong bao cao moi truong la gi?',
  'Tổng kết thực hiện Nghị quyết số 24-NQ/TW về môi trường.', '24-NQ/TW'),
 ('Ban Chấp hành Trung ương khóa nào ra Kết luận về môi trường trong thời kỳ mới?',
  'Kết luận của Ban Chấp hành Trung ương khóa XII về môi trường.', 'khóa XII'),
 ('Chương trình hội nghị bắt đầu và kết thúc theo khung giờ công bố nào?',
  'Hội nghị bắt đầu lúc 08h00 và kết thúc lúc 11h30.', '08h00 và kết thúc lúc 11h30'),
])
def test_log_question_patterns_with_synthetic_sources(question,text,expected):
    kho,rows=store([text]);scope={1:{}}
    answer,=focused_facts(kho,scope,list(rows.values()),question)
    assert expected in answer[0] and answer[1]==[1] and answer[0]!=text
    assert not focused_facts(kho,{},list(rows.values()),question)


def test_topic_schedule_two_topics_and_recompute():
    q='Khung giờ báo cáo hai chuyên đề đổi mới mô hình phát triển và quốc gia biển mạnh là khi nào?'
    kho,rows=store(['- Từ 08h00 - 09h00 (60 phút)','+ Chuyên đề 1 Đổi mới mô hình phát triển',
                    '+ Chuyên đề 2 Quốc gia biển mạnh'])
    facts=focused_facts(kho,{1:{}},list(rows.values()),q)
    assert len(facts)==2 and all('08h00 đến 09h00' in f[0] for f in facts)
    assert facts[0][1]==[1,2] and facts[1][1]==[1,2,3]
    assert not focused_facts(kho,{1:{}},[rows[1],rows[3]],q)


def test_no_conflicting_date_or_wrong_issuer_or_conditional_answer():
    q='Chuyên đề môi trường ghi Nghị quyết 24-NQ/TW ban hành ngày nào?'
    kho,rows=store(['Nghị quyết số 24-NQ/TW ngày 01/02/2020 về môi trường.',
                    'Nghị quyết số 24-NQ/TW ngày 03/02/2020 về môi trường.'])
    assert not focused_facts(kho,{1:{}},list(rows.values()),q)
    kho,rows=store(['Kết luận của Bộ Chính trị về thực hiện Nghị quyết số 24-NQ/TW của Ban Chấp hành Trung ương khóa XI về môi trường.'])
    assert not focused_facts(kho,{1:{}},list(rows.values()),'Ban Chấp hành Trung ương khóa nào ra Kết luận về môi trường trong thời kỳ mới?')
    kho,rows=store(['Nếu được phê duyệt, hội nghị bắt đầu lúc 08h00 và kết thúc lúc 11h30.'])
    assert not focused_facts(kho,{1:{}},list(rows.values()),'Chương trình hội nghị bắt đầu và kết thúc theo khung giờ công bố nào?')


def test_relevance_rejects_undirected_quote_and_old_critical_cases():
    scope={1:{'doc':'fixture'}}
    for source,claim in [('Đơn vị A không được phép triển khai nhiệm vụ.','Đơn vị A được phép triển khai nhiệm vụ.'),
                         ('Đơn vị A có 10 người, đơn vị B có 20 người.','Đơn vị A có 20 người.'),
                         ('Kinh phí là 2,5 triệu đồng.','Kinh phí là 5,2 triệu đồng.')]:
        _,rows=store([source]);assert not verified_prose(claim+' [1]',object(),None,{1},(scope,rows))
    _,rows=store(['Hội nghị tổ chức trực tiếp.'])
    claim=verified_prose('Hội nghị tổ chức trực tiếp. [1]',object(),None,{1},(scope,rows))
    assert claim and not claim_relevant('Chương trình hội nghị bắt đầu và kết thúc theo khung giờ công bố nào?',claim,rows)


def test_chat_endpoint_not_extractive_and_retries_old_template_option(monkeypatch):
    calls=[]
    class Reply:
        def __init__(self,status):self.status_code=status
        def raise_for_status(self):assert self.status_code==200
        def iter_lines(self):
            yield 'data: '+json.dumps({'choices':[{'delta':{'content':'{"text":"Đáp án","sources":[]}'},'finish_reason':'stop'}]})
            yield 'data: [DONE]'
    class Client:
        @contextmanager
        def stream(self,method,url,json):
            calls.append((url,dict(json)));yield Reply(400 if len(calls)==1 else 200)
    @contextmanager
    def service(*args,**kwargs):yield Client(),'http://127.0.0.1:1234'
    monkeypatch.setattr(llama_runtime,'service',service)
    monkeypatch.setattr(llama_runtime,'external_host',lambda:'')
    results=list(llama_runtime.stream(ROOT,'auto',SimpleNamespace(output=400),'Viết câu trả lời',None))
    assert all(url.endswith('/v1/chat/completions') for url,_ in calls)
    assert 'chat_template_kwargs' in calls[0][1] and 'chat_template_kwargs' not in calls[1][1]
    assert 'Đáp án' in results[0][0]
    assert llama_runtime.error_reason(RuntimeError('GENERATOR_GGUF_MISSING'))=='GENERATOR_GGUF_MISSING'
    assert llama_runtime.startup_error(BytesIO(b'error: unknown argument --reasoning'),SimpleNamespace(poll=lambda:1))=='GENERATOR_INCOMPATIBLE_BUILD'
