import sys
from collections import deque
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app_server import app_state as app
from app_server.evaluation import OcrScores, cell_map, distance, rank_scores, teds, validate


def test_text_and_order():
    assert distance("kitten", "sitting") == 3
    assert distance(["một", "hai", "ba"], ["một", "ba", "bốn"]) == 2
    scores = OcrScores()
    scores.add({"text":"Á hôm nay", "order":["Á","hôm","nay","thiếu"]},
               [{"text":word} for word in ("A\u0301","nay","hôm")])
    values = scores.values()
    assert values["WER"] == pytest.approx(2/3)
    assert values["CER"] > 0 and values["Exact Match"] == 0
    assert values["Lỗi thứ tự đọc"] == pytest.approx(1/3)
    assert values["Khối chuẩn chưa tìm thấy"] == 1


def test_teds_and_table_cell_accuracy():
    gold = [{"row":0,"column":0,"text":"ab"}, {"row":0,"column":1,"text":"10"}]
    actual = [gold[0], {**gold[1],"text":"11"}]
    assert teds(cell_map(gold), cell_map(actual)) == pytest.approx(1-.5/4)
    assert teds(cell_map(gold), cell_map([{**gold[0],"column_end":2},gold[1]])) == pytest.approx(.75)
    scores = OcrScores()
    scores.add({"tables":[gold]}, [{"kind":"table","text":"| ab | 11 |\n| --- | --- |"}])
    assert scores.values()["Độ đúng ô bảng"] == .5
    assert scores.values()["TEDS ↑"] == pytest.approx(.875)
    scores.add({"tables":[gold]}, [])
    assert scores.values()["Độ đúng ô bảng"] == .25


def test_retrieval_metrics_and_reference_validation():
    gold = [{"doc":"mau.pdf","page":1,"grade":1}, {"doc":"mau.pdf","page":2,"grade":3}]
    value = validate({"k":3,"retrieval":{"Câu hỏi?":gold}})
    scores = rank_scores([("x.pdf",1),("mau.pdf",1),("mau.pdf",1),("mau.pdf",2)],
                         value["retrieval"]["Câu hỏi?"],3)
    assert scores["Recall@3"] == 1.0 and scores["Precision@3"] == pytest.approx(2/3)
    assert scores["RR@3"] == .5 and scores["Đủ nguồn trong Top 3"] == 1
    assert 0 < scores["nDCG@10"] < 1
    assert rank_scores([],gold,3)["nDCG@10"] == 0
    assert rank_scores([] ,[],3) is None
    with pytest.raises(ValueError, match="bị trùng"):
        validate({"retrieval":{"q":[gold[0],gold[0]]}})


def test_elapsed_and_aggregates_only_use_overlap_samples(monkeypatch):
    monkeypatch.setattr(app,"active_ingest",{})
    monkeypatch.setattr(app,"recent_ingest",deque([(1,8)]))
    monkeypatch.setattr(app,"overlap_delays",deque())
    monkeypatch.setattr(app,"retrieval_scores",{})
    job = {}
    app.record(job,{"kind":"throughput","work":"ocr","units":2,"seconds":4})
    app.record(job,{"kind":"throughput","work":"embedding","units":20,"seconds":2})
    scores = {"RR@3":.5,"Đủ nguồn trong Top 3":1}
    for start,end,values in [(2,4,scores),(7,10,scores),(12,100,None)]:
        app.record(job,{"kind":"retrieval","started":start,"finished":end,"k":3,
                        "cohort":"qa","scores":values})
    metrics = {entry["label"]:entry["values"] for entry in job["details"]}
    assert metrics["Tốc độ OCR"]["Trang/phút OCR"] == 30
    assert metrics["Tốc độ embedding"]["Đoạn embedding/giây"] == 10
    assert metrics["Độ trễ truy xuất"]["p95 khi đang nạp (giây)"] == 3
    assert metrics["Độ trễ truy xuất"]["Số mẫu p95"] == 2
    assert metrics["Độ đúng truy xuất"]["MRR@3"] == .5
    assert metrics["Độ đúng truy xuất"]["Tỷ lệ tìm đủ nguồn trong Top 3"] == 1
