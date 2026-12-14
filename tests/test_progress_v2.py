"""Ensure genuine sub-batch updates cannot claim durable publication. / Cập nhật lô con thực không được coi là đã công bố bền vững."""
import unittest
from ingestion_services.ingestion_progress import apply_progress

class ProgressTests(unittest.TestCase):
    def test_embedding_microbatch_updates_estimate_not_commit(self):
        job={}
        apply_progress(job,dict(phase='extraction',completed=4,total=4,page=4,page_type='DIGITAL'))
        apply_progress(job,dict(phase='embedding',completed=0,total=4))
        apply_progress(job,dict(phase='index',completed=0,total=4))
        before=job['percent']
        apply_progress(job,dict(phase='embedding_batch',completed=8,total=16,page=1,page_end=2,base_pages=0,batch_pages=2,unit='chunk'))
        self.assertGreater(job['percent'],before)
        self.assertEqual(job['done'],0)
        self.assertEqual(job['progress']['embedding']['done'],0)
    def test_publication_never_claimed_early(self):
        job={}
        for phase in ('extraction','quality','review','embedding','index','publication'):
            apply_progress(job,dict(phase=phase,completed=1,total=1))
        self.assertLess(job['percent'],100)
    def test_distinct_batches(self):
        job={}
        for page in (1,2):apply_progress(job,dict(phase='review_batch',completed=1,total=2,page=page,model='test'))
        self.assertEqual(len(job['batch_progress']),2)
