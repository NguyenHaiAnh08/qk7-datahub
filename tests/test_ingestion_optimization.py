"""Regression tests for indexing and review. / Kiểm thử lập chỉ mục và xác minh."""
from contextlib import closing
import json
import sqlite3
from time import monotonic
from types import SimpleNamespace

import cv2
import numpy as np
import pymupdf
import pytest

from document_core import image_layers
from Luong1_Nap_Tai_Lieu import batch_approval, ingestion_state as state, passage_builder
from Luong1_Nap_Tai_Lieu.passage_context import dense_text
from Luong1_Nap_Tai_Lieu.source_layout import retry
from Luong2_Truy_Van.kho import Kho
from storage.vector_store import COMPACT_INPUT
from test_passages import _library
from test_review_settle import _pending_version, line, card


def test_dense_text_preserves_source_and_short_context():
    body = "Chỉ tiêu > 25%\nĐến năm 2030."
    assert dense_text(body) == body
    assert dense_text("A > B\n" + body) == "A > B\n" + body
    assert dense_text("Tiêu đề " * 20 + " > Mục tiêu\n" + body) == "Mục tiêu\n" + body


def test_same_encoder_can_search_both_input_formats():
    with closing(sqlite3.connect(':memory:')) as db:
        db.execute('CREATE TABLE embedding_runs(version, fingerprint)')
        db.executemany('INSERT INTO embedding_runs VALUES(?,?)',
                       [(1, 'a'), (2, COMPACT_INPUT+'a'), (3, COMPACT_INPUT+'b')])
        assert set(Kho.vector_scope(SimpleNamespace(db=db), dict.fromkeys([1, 2, 3]), 'a')) == {1, 2}


def test_reuse_exact_passage_and_reject_invalid_vector():
    with closing(_library()) as db:
        db.execute('DELETE FROM chunks WHERE id>1')
        row = passage_builder.version_rows(db, 7)[0]
        text = passage_builder.describe([(row, True)])['text']
        vec = np.array([0., 1.], dtype='<f4')
        db.execute('UPDATE chunks SET normalized=?,vec=?', (text, vec.tobytes()))
        assert passage_builder.store_passages(db, 7, lambda _: pytest.fail('duplicate')) == 1
        assert db.execute('SELECT vec FROM passages').fetchone()[0] == vec.tobytes()
        db.execute("UPDATE chunks SET vec=x'00'")
        with pytest.raises(ValueError, match='INVALID_PASSAGE_MEMBERS'):
            passage_builder.store_passages(db, 7, lambda _: [vec])
        db.execute("UPDATE chunks SET vec=zeroblob(8)")
        calls = []
        passage_builder.store_passages(db, 7, lambda items: calls.append(items) or [vec])
        assert len(calls) == 1


@pytest.mark.parametrize('reviewed', [True, False])
def test_only_known_retry_migration_preserves_choices(tmp_path, reviewed):
    db, vid, sig = _pending_version(tmp_path)
    with closing(db):
        old = dict(source_retry=dict(enabled=True))
        current = dict(source_retry=dict(enabled=True, dpi=300, max_pixels=12000000))
        with db:
            db.execute('INSERT INTO ingestion_runs VALUES(?,?)', (vid, state.signature(old)))
            if reviewed:
                db.execute('INSERT INTO review_choices VALUES(?,?,?,?,?)', (vid, 1, 0, sig, '{}'))
        version = db.execute('SELECT * FROM versions WHERE id=?', (vid,)).fetchone()
        state.bind_run(db, version, current, ((), ()))
        assert db.execute('SELECT count(*) FROM extraction_pages').fetchone()[0] == int(reviewed)
        assert db.execute('SELECT count(*) FROM review_choices').fetchone()[0] == int(reviewed)
        with pytest.raises(ValueError, match='CONFIG_MISMATCH'):
            state.bind_run(db, version, dict(current, cross_page=False), ((), ()))


def test_resolution_audit_retains_rule_and_memory(tmp_path):
    db, vid, sig = _pending_version(tmp_path)
    with closing(db):
        with db:
            db.execute("UPDATE versions SET status='NEEDS_REVIEW'")
        batch_approval.save_choice(db, vid, dict(page=1, index=0, signature=sig, confirmed=True,
                                   text='Căn cứ Luật Quốc phòng'), incremental=True, rules=['syllable'], memory=[1])
        regions, reviews = map(json.loads, db.execute('SELECT regions,reviews FROM extraction_pages').fetchone())
        assert reviews[0]['confirmed_by'] == 'auto_rule' and reviews[0]['memory'] == [1]
        assert not regions[0]['verified'] and regions[0]['auto_rule'] == ['syllable']


def test_partial_hints_and_whole_card_reuse(tmp_path):
    db, vid, _ = _pending_version(tmp_path)
    with closing(db):
        regions, reviews = [], []
        for i, (a, b) in enumerate([('Hành vi trái', 'Hành vì trái'), ('Các vi này', 'Các vì này'),
                                     ('Có vi trong tháng', 'Có vì trong thằng')]):
            y = .2 + i * .1
            region = line(a, [.2, y, .8, y+.03], pending=True)
            regions.append(region)
            reviews.append(card(region, a, b))
        with db:
            db.execute("UPDATE versions SET status='NEEDS_REVIEW'")
            db.execute('UPDATE extraction_pages SET regions=?,reviews=?', (json.dumps(regions),json.dumps(reviews)))
        first = batch_approval.pending_cards(db, vid)[0]
        batch_approval.save_choice(db, vid, dict(page=1, index=0, signature=first['signature'], confirmed=True,
                                   text='Hành vi trái', words=[dict(hunk=0,text='vi')]), incremental=True)
        updates = []
        saved = batch_approval.remember_matching(db, vid, updates=updates)
        assert [entry['index'] for entry in saved] == [1]
        assert len(updates) == 1 and updates[0]['index'] == 2
        assert updates[0]['hints'][0]['automatic'] and updates[0]['hints'][1] is None


def test_small_red_frames_and_opt_out():
    rgb = np.full((1400, 1000, 3), 255, np.uint8)
    for y,w,h in [(100, 510, 9), (300, 19, 12), (600, 150, 150)]:
        cv2.rectangle(rgb, (200,y), (200+w,y+h), (210,30,40), 2)
    marks = image_layers.analyze(rgb)
    assert len(marks['stamps']) == 2 and marks['seals']
    off = image_layers.analyze(rgb, red_ink=False)
    assert not off['seals'] and not off['stamps']


def test_large_retry_uses_overlapping_strips(tmp_path, monkeypatch):
    calls = []
    def read(image, folder, language, settings, bounds, mode, place=None):
        assert image.width * image.height <= 12000000
        assert image.width >= 842 * 300 / 72
        calls.append((mode, bounds))
        return [dict(text='ABC', box=[.2,.49,.6,.51], score=.99)]
    monkeypatch.setattr(retry, '_read', read)
    with pymupdf.open() as doc:
        page = doc.new_page(width=842, height=1191)
        variants = retry._variants(page, [0,0,1,1], tmp_path, 'vie', dict(ocr_timeout_seconds=5), monotonic()+20)
    assert len(calls) == 4 and calls[0][1][3] > calls[2][1][1]
    assert [v['text'] for v in variants] == ['ABC','ABC']
