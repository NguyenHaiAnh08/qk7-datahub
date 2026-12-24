"""Passage boundaries / Ranh giới Passage."""
from Luong1_Nap_Tai_Lieu.passage_builder import build_passages,describe,tokens


def test_inline_change_excludes_overlap_and_uses_physical_pages():
    rows=[dict(id=i,page=1,raw='Chi tiết',evidence=dict(kind='sentence',heading=h,
               section_path=['Phần A',h],source_refs=[dict(page=1),dict(page=2)]))
          for i,h in enumerate(['1. Học','1. Học','2. Thi'])]
    groups=build_passages(rows)
    assert len(groups)==2 and len(groups[-1])==1
    assert describe(groups[0])['page_end']==2
    assert 'Phần A' in describe(groups[-1])['text']


def test_context_counts_toward_budget():
    rows=[dict(id=i,page=1,raw='abc '*16,evidence=dict(kind='sentence',heading='m'*45))
          for i in range(8)]
    for g in build_passages(rows,target=55,limit=60):
        assert tokens(describe(g)['text'])<=60


def test_preserve_utf8_spans_under_long_context():
    from Luong1_Nap_Tai_Lieu.sentence_chunker import page_paragraphs,chunk_paragraphs,validate_coverage
    p=page_paragraphs([dict(page=2,candidate_id='v',box=[.1,.2,.9,.26],
                            text='Cần kiểm tra chất lượng. '+'Tăng cường phối hợp '*100,engine='pdf')])
    p[0].update(section_path=['I. '+('Mục tiêu '*30)],document_title='Báo cáo '*80)
    chunks,_=chunk_paragraphs(p)
    validate_coverage(p,chunks)
    rows=[dict(id=i,raw=raw,page=2,evidence=e) for i,(raw,_,e) in enumerate(chunks)]
    assert len(rows)>2
    for group in build_passages(rows):
        assert tokens(describe(group)['text'])<=384
        assert all(row['raw'] in describe(group)['text'] for row,_ in group)


def test_clause_tail_reuses_soft_budget_but_never_exceeds_limit():
    rows=[dict(id=i,page=1,raw=t,evidence=dict(kind='sentence',sentence_id='s'))
          for i,t in enumerate(['abc '*40,'cuối.'])]
    assert len(build_passages(rows,target=50,limit=65))==1
    assert len(build_passages(rows,target=50,limit=54))==2


def test_balanced_split_avoids_single_word_tail():
    from Luong1_Nap_Tai_Lieu.passage_context import bounded_spans
    text='mục tiêu '*96+'cuối.'
    spans=list(bounded_spans(text,[(0,len(text))],dict(kind='paragraph')))
    assert len(spans)==2
    assert all(len(text[a:b].split())>40 for a,b in spans)
