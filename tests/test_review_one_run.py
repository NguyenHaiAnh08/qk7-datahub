"""After the last card one run must finish the document.
Sau thẻ cuối, đúng một lượt chạy phải làm xong tài liệu."""
from contextlib import closing
from pathlib import Path
from time import monotonic, sleep
from unittest.mock import patch
import json
import sys

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'Luong2_Truy_Van'))
from Luong1_Nap_Tai_Lieu.batch_approval import pending_cards
from Luong1_Nap_Tai_Lieu.index import connect, enqueue
from Luong1_Nap_Tai_Lieu.quality_gate import NeedsReview
from Luong1_Nap_Tai_Lieu.review_queue import has_queued, queue_choice
from Luong1_Nap_Tai_Lieu.source_fusion import candidate, fuse_candidates
from test_pipeline_resume import FixedEmbedding, FixedVision, pipeline
from test_streaming_v3 import config, make_pdf, verified_publish


class TwoCards(FixedVision):
    """Pages 2 and 3 of three need a person. / Trang 2 và 3 trong ba trang cần người duyệt."""
    def extract(self, page, folder, index):
        regions, reviews = super().extract(page, folder, index)
        if index == 1:
            return regions, reviews
        regions[0]['score'] = .9
        other = candidate(dict(text=f'Other reading {index}.', box=regions[0]['box'], score=.8), 'primary', index)
        return fuse_candidates([regions[0], other], 'SEARCHABLE_SCAN')


class AnsweringPerson(FixedEmbedding):
    """Answers cards while the run is embedding page 1. / Trả lời thẻ đúng lúc lượt chạy đang tạo vector trang 1."""
    def __init__(self, root, version, pages):
        super().__init__()
        self.root, self.version, self.pages, self.calls = root, version, pages, 0

    def encode(self, chunks):
        self.calls += 1
        if self.calls == 1:
            with closing(connect(self.root)) as db:
                end = monotonic()+20
                while db.execute('SELECT count(*) FROM extraction_pages').fetchone()[0] < 3 and monotonic() < end:
                    sleep(.02)
                assert db.execute('SELECT status FROM versions').fetchone()[0] == 'RUNNING'
                for card in pending_cards(db, self.version):
                    if card['page'] in self.pages:
                        queue_choice(db, self.version, dict(page=card['page'], index=card['index'], signature=card['signature'],
                                                            text=f"Verified page {card['page']}.", confirmed=True))
        return super().encode(chunks)


def _document(tmp_path):
    root, source = tmp_path/'data', tmp_path/'source.pdf'
    make_pdf(source, 'Test', 3)
    db = connect(root)
    version = enqueue(db, root, source, 'test', ['noi-bo'], {'embedding': 'test-v1'})['id']
    return db, root, version, db.execute('SELECT * FROM versions WHERE id=?', (version,)).fetchone()


def test_last_card_saved_during_a_run_is_finished_by_that_run(tmp_path):
    db, root, version, row = _document(tmp_path)
    vision = TwoCards()
    with closing(db), patch.object(pipeline, 'publish', side_effect=verified_publish) as publish:
        # No NeedsReview in between, one publication. / Không có NeedsReview ở giữa, công bố một lần.
        pipeline.run_version(db, root, row, config(), vision, AnsweringPerson(root, version, (2, 3)))
        assert publish.call_count == 1 and vision.calls == 3
        assert not has_queued(db, version) and not pending_cards(db, version)
        texts = dict(db.execute('SELECT page,raw FROM chunks'))
        assert texts[2] == 'Verified page 2.' and texts[3] == 'Verified page 3.'
        corrections = json.loads(db.execute('SELECT metadata FROM versions').fetchone()[0])['corrections']
        assert [c['text'] for c in corrections] == ['Verified page 2.', 'Verified page 3.']


def test_one_card_left_keeps_the_answer_and_waits(tmp_path):
    """The answered card is stored, the document still waits for the other one.
    Thẻ đã trả lời được lưu, tài liệu vẫn chờ thẻ còn lại."""
    db, root, version, row = _document(tmp_path)
    with closing(db), patch.object(pipeline, 'publish', side_effect=verified_publish) as publish:
        with pytest.raises(NeedsReview) as waiting:
            pipeline.run_version(db, root, row, config(), TwoCards(), AnsweringPerson(root, version, (2,)))
        assert waiting.value.count == 1 and not publish.called
        # Nothing is left in the queue, so the application has no reason for another run.
        # Hàng chờ đã trống nên ứng dụng không có lý do chạy thêm lượt nào.
        assert not has_queued(db, version)
        assert [c['page'] for c in pending_cards(db, version)] == [3]


def test_paused_document_does_not_take_queued_answers(tmp_path):
    """A pause during the run wins over waiting answers, which stay stored.
    Tạm dừng khi đang chạy được ưu tiên; câu trả lời đang chờ vẫn được giữ."""
    from ingestion_services.ingestion_control import ReadingPaused
    db, root, version, row = _document(tmp_path)

    class Pausing(AnsweringPerson):
        def encode(self, chunks):
            vectors = super().encode(chunks)
            with closing(connect(self.root)) as control, control:
                control.execute("UPDATE versions SET status='PAUSED' WHERE id=?", (self.version,))
            return vectors

    with closing(db):
        with pytest.raises(ReadingPaused):
            pipeline.run_version(db, root, row, config(), TwoCards(), Pausing(root, version, (2, 3)))
        assert has_queued(db, version) and len(pending_cards(db, version)) == 2


def test_only_the_last_card_of_the_document_starts_a_run(tmp_path, monkeypatch):
    from app_server import app_documents, app_state
    db, root, version, _ = _document(tmp_path)
    vision = TwoCards()
    with closing(db):
        for page in (1, 2, 3):
            regions, reviews = vision.extract(None, None, page)
            with db:
                db.execute('INSERT INTO extraction_pages VALUES(?,?,?,?)', (version, page, json.dumps(regions), json.dumps(reviews)))
        with db:
            db.execute("UPDATE versions SET status='NEEDS_REVIEW' WHERE id=?", (version,))
        cards = pending_cards(db, version)
    started = []
    monkeypatch.setattr(app_state, 'data_root', root, raising=False)
    monkeypatch.setattr(app_state, 'cfg', {'auto_source_review': False}, raising=False)
    monkeypatch.setattr(app_state, 'jobs', {}, raising=False)
    monkeypatch.setattr(app_state, 'queue_read', lambda job, number: started.append(number))
    answers = [app_documents.approve_source(version, dict(action='choose', page=c['page'], index=c['index'], signature=c['signature'],
                                                          confirmed=True, text=f"Verified page {c['page']}.")) for c in cards]
    assert [c['page'] for c in cards] == [2, 3]
    assert not answers[0].get('resumed') and answers[1]['resumed'] and started == [version]
