"""Optional Tesseract/PyMuPDF smoke test using synthetic raster PDF pages. / Smoke test Tesseract/PyMuPDF tùy chọn bằng trang PDF ảnh tổng hợp."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import os
import shutil
import tempfile
import time
from threading import Lock
import pymupdf
from test_streaming_v3 import config, make_pdf
from ingestion_services import flow_metrics
from Luong1_Nap_Tai_Lieu.vision import Vision
from Luong1_Nap_Tai_Lieu.page_extract import finish_page
from ingestion_services import global_extraction


def main():
    cfg=config();cfg['tesseract']=os.getenv('RAG_TEST_TESSERACT') or shutil.which('tesseract')
    cfg['tessdata']=os.getenv('RAG_TEST_TESSDATA',cfg['tessdata'])
    if not cfg['tesseract'] or not (Path(cfg['tessdata'])/'eng.traineddata').exists():
        raise SystemExit('Supply RAG_TEST_TESSERACT and RAG_TEST_TESSDATA for real OCR smoke testing')
    cfg['dev_models']['scan']='eng'
    cfg['ocr_page_workers']=max(1,int(os.getenv('RAG_TEST_CPU_WORKERS','2')))
    cfg['global_page_workers']=cfg['ocr_page_workers']
    cfg['parallel_source_budget_mb']=2048
    docs=max(2,min(8,int(os.getenv('RAG_TEST_DOCUMENTS','2'))))
    pages=max(1,min(4,int(os.getenv('RAG_TEST_PAGES','1'))))
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp);(root/'originals').mkdir()
        for i in range(1,docs+1):
            (root/'versions'/str(i)).mkdir(parents=True)
            make_pdf(root/'originals'/f'{i}.pdf','Document',pages,scan=True)
        service=global_extraction.start(root,cfg)
        started=time.perf_counter()
        events=[];lock=Lock();previous=flow_metrics.event_reporter
        def capture(kind,**data):
            with lock: events.append(dict(kind=kind,**data))
        flow_metrics.event_reporter=capture
        try:
            def read(task):
                i,number=task
                source=root/'originals'/f'{i}.pdf';folder=root/'versions'/str(i)
                vision=Vision(cfg,root)
                result=global_extraction.request_page(source,vision,folder,number,i)
                with pymupdf.open(source) as doc:
                    regions,reviews=finish_page(vision,doc[number-1],folder,number,result)
                text=' '.join(r['text'] for r in regions)
                assert 'complete sentence' in text.lower(), (i,text)
                return i,number,len(regions),sum(r.get('status')=='PENDING' for r in reviews)
            tasks=[(i,n) for i in range(1,docs+1) for n in range(1,pages+1)]
            with ThreadPoolExecutor(max_workers=cfg['ocr_page_workers']) as executor: output=list(executor.map(read,tasks))
            spans=[e for e in events if e['kind']=='stage' and e.get('label')=='CPU extraction']
            workers=sorted({e['context']['worker'] for e in spans})
            assert len(spans)==len(tasks) and 1<=len(workers)<=service.workers
            if service.workers>=2 and cfg['ocr_page_workers']>=2:
                assert len(workers)>=2, 'No evidence of multiple CPU processes'
            print(f'REAL_OCR_POOL_SMOKE: PASS — capacity={service.workers}; workers={workers}; docs={output}; wall={time.perf_counter()-started:.2f}s; real Tesseract, synthetic PDF scans, no neural model.')
        finally:
            flow_metrics.event_reporter=previous
            service.close()

if __name__=='__main__': main()
