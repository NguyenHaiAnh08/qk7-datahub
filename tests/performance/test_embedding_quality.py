"""Compare lexical, dense and hybrid recall / So độ tìm đúng nguồn từ khóa, vector và kết hợp."""
from collections import Counter
import json
import os
from pathlib import Path
import sys
from time import perf_counter

import pytest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'rag_regression'))
from test_flow2 import CASES,sample_pages,sample_store
from query_helpers import strong_lexical


@pytest.mark.skipif(not os.getenv('RAG_COMPARE_RANKS'),reason='Requires recorded local encoder ranks')
def test_compare_source_recall(sample_store):
    """Use identical gold pages across routes / Dùng cùng trang chuẩn cho mọi tuyến truy xuất."""
    store,ids=sample_store
    source=Path(os.environ['RAG_COMPARE_RANKS'])
    dense=json.loads(source.read_text(encoding='utf-8'))
    by_id={r['id']:r for r in dense['predictions']}
    assert set(by_id)=={r['id'] for r in CASES}
    labels={cid:place for place,cid in ids.items()}
    ranks={k:[] for k in ['lexical','dense','hybrid','adaptive','union16']}
    times=[];calls=0;scope=store.scope();misses={k:[] for k in ranks}
    for case in CASES:
        started=perf_counter();rows=store.lexical(case['question'],scope,8);times.append(perf_counter()-started)
        lexical=[labels[r['id']] for r in rows]
        semantic=[tuple(p) for p in by_id[case['id']]['matches']]
        gold=(case['file'],int(case['page']))
        assert tuple(by_id[case['id']]['gold'])==gold
        scores=Counter()
        for group in [lexical,semantic]:
            for pos,p in enumerate(group,1):scores[p]+=1/(60+pos)
        hybrid=[p for p,_ in scores.most_common(8)]
        needs_dense=not strong_lexical(case['question'],rows)
        calls+=needs_dense
        result=dict(lexical=lexical,dense=semantic,hybrid=hybrid,
                    adaptive=hybrid if needs_dense else lexical,union16=list(dict.fromkeys(lexical+semantic)))
        for name,found in result.items():
            rank=found.index(gold)+1 if gold in found else 0
            ranks[name].append(rank)
            if not rank:misses[name].append(case['id'])
    summary={k:dict(recall=sum(bool(v) for v in values)/len(values),
                    mrr=sum(1/v for v in values if v)/len(values),misses=misses[k]) for k,values in ranks.items()}
    # Retain all rows and expose empty questions / Giữ mọi dòng và chỉ rõ câu hỏi trống.
    valid=[i for i,case in enumerate(CASES) if case['question'].strip()]
    valid_metrics={k:dict(recall=sum(bool(values[i]) for i in valid)/len(valid),
                          mrr=sum(1/values[i] for i in valid if values[i])/len(valid)) for k,values in ranks.items()}
    summary.update(cases=len(CASES),dense_calls=calls,lexical_p95_ms=1000*sorted(times)[94],
                   dense_profile=dense['profile'],encoder_tokens=dense['tokens'],
                   empty_questions=[case['id'] for case in CASES if not case['question'].strip()],
                   valid_cases=len(valid),valid_metrics=valid_metrics)
    output=source.with_name(source.stem+'-retrieval.json')
    output.write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps(summary,ensure_ascii=False),flush=True)
    assert summary['hybrid']['recall'] >= .95
    assert summary['hybrid']['recall'] >= summary['lexical']['recall']
