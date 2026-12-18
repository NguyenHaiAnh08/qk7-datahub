"""Exercise token-aware batching, persistent vector identity and circuit recovery. / Kiểm tra gom lô theo token, định danh vector lưu bền vững và khôi phục circuit."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import tempfile
import time
import unittest
import numpy as np
from ingestion_services.embedding_scheduler import EmbeddingScheduler
from model_services.model_circuit_breaker import CircuitBreaker
from storage.vector_store import PersistentVectors, checkpoint_fingerprint


class Tokenizer:
    def encode(self,text,**options): return [0]*len(text.split())+[1]


class FakeEncoder:
    tokenizer=Tokenizer()
    def __init__(self):self.calls=[]
    def encode(self,texts,**options):
        self.calls.append(list(texts))
        return np.asarray([[len(t),1] for t in texts],dtype='float32')
    def get_sentence_embedding_dimension(self): return 2


class RuntimeTests(unittest.TestCase):
    def test_token_padding_budget_and_order(self):
        model=FakeEncoder()
        worker=EmbeddingScheduler(lambda _:model,lambda m,t:None,'test',max_tokens=128,wait_ms=0)
        texts=['x '*60,'y '*40,'z '*60,'short']
        result=worker.submit(texts,16,'cpu',time.time()+5,'acl-1')
        self.assertEqual(len(result),4)
        self.assertTrue(all(max(len(model.tokenizer.encode(t)) for t in batch)*len(batch)<=128 for batch in model.calls))
        for text,vec in zip(texts,result):
            expected=np.array([len(text),1]);expected=expected/np.linalg.norm(expected)
            np.testing.assert_allclose(vec,expected,atol=1e-6)
        before=len(model.calls)
        worker.submit(texts,16,'cpu',time.time()+5,'acl-1')
        self.assertEqual(before,len(model.calls))
        worker.submit(texts,16,'cpu',time.time()+5,'acl-2')
        self.assertGreater(len(model.calls),before)

    def test_persistent_cache_restart_scope_and_revision(self):
        with tempfile.TemporaryDirectory() as tmp:
            cache=PersistentVectors(Path(tmp)/'vectors.sqlite3',1)
            model=FakeEncoder()
            first=EmbeddingScheduler(lambda _:model,lambda m,t:None,'revision1',persistent=cache,wait_ms=0)
            expected=first.submit(['hello'],8,'cpu',time.time()+5,'acl-1')
            other=FakeEncoder()
            second=EmbeddingScheduler(lambda _:other,lambda m,t:None,'revision1',persistent=cache,wait_ms=0)
            self.assertEqual(expected,second.submit(['hello'],8,'cpu',time.time()+5,'acl-1'))
            self.assertEqual(other.calls,[])
            second.submit(['hello'],8,'cpu',time.time()+5,'acl-2')
            self.assertEqual(len(other.calls),1)
            third=EmbeddingScheduler(lambda _:other,lambda m,t:None,'revision2',persistent=cache,wait_ms=0)
            third.submit(['hello'],8,'cpu',time.time()+5,'acl-1')
            self.assertEqual(len(other.calls),2)

    def test_model_fingerprint_real_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp); (path/'tokenizer.json').write_text('first')
            first=checkpoint_fingerprint(path)
            (path/'tokenizer.json').write_text('second')
            checkpoint_fingerprint.cache_clear()
            self.assertNotEqual(first,checkpoint_fingerprint(path))

    def test_circuit_half_open_single_probe(self):
        now=[0.]
        breaker=CircuitBreaker(2,10,lambda:now[0])
        breaker.enter();breaker.failure();self.assertEqual(breaker.state(),'CLOSED')
        breaker.enter();breaker.failure();self.assertEqual(breaker.state(),'OPEN')
        with self.assertRaisesRegex(RuntimeError,'MODEL_CIRCUIT_OPEN'):breaker.enter()
        now[0]=11.;self.assertEqual(breaker.state(),'HALF_OPEN');breaker.enter()
        with self.assertRaisesRegex(RuntimeError,'MODEL_CIRCUIT_OPEN'):breaker.enter()
        breaker.success();self.assertEqual(breaker.state(),'CLOSED')

    def test_cross_document_batching(self):
        model=FakeEncoder();worker=EmbeddingScheduler(lambda _:model,lambda m,t:None,'test',wait_ms=200,max_chunks=8)
        with ThreadPoolExecutor(max_workers=2) as pool:
            a=pool.submit(worker.submit,['first'],8,'cpu',time.time()+5,'one')
            b=pool.submit(worker.submit,['second'],8,'cpu',time.time()+5,'two')
            self.assertEqual(len(a.result()),1);self.assertEqual(len(b.result()),1)
        self.assertEqual(len(model.calls),1)
