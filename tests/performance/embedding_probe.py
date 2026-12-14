"""Measure real offline embedding costs / Đo chi phí embedding cục bộ thực tế."""
import argparse
from collections import Counter
from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
import sys
from threading import Event, Thread
from time import perf_counter

ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT))


def texts_from_index(path,count):
    """Read representative inputs without writes / Đọc đầu vào đại diện, không ghi chỉ mục."""
    with closing(sqlite3.connect(path.resolve().as_uri()+'?mode=ro',uri=True)) as db:
        rows=[r[0] for r in db.execute('SELECT DISTINCT normalized FROM chunks WHERE length(normalized)>15 ORDER BY length(normalized)')]
    if not rows:raise ValueError('No indexed texts')
    return [rows[round(i*(len(rows)-1)/max(1,count-1))] for i in range(count)]


def main():
    """Compare precision, batches and threads / So kiểu số, kích thước lô và số luồng."""
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--precision',choices=['default','fp32','int8'],default='default')
    parser.add_argument('--threads',type=int,default=6)
    parser.add_argument('--count',type=int,default=16)
    parser.add_argument('--batches',default='1,4,16')
    parser.add_argument('--repeat',type=int,default=2)
    parser.add_argument('--affinity',type=int)
    parser.add_argument('--max-tokens',type=int)
    parser.add_argument('--output',type=Path,required=True)
    parser.add_argument('--model',type=Path,default=ROOT.parent/'models/Qwen3-Embedding-0.6B')
    parser.add_argument('--index',type=Path,default=ROOT/'data/index.sqlite3')
    parser.add_argument('--inputs',type=Path)
    args=parser.parse_args()
    os.environ.update(HF_HUB_OFFLINE='1',TRANSFORMERS_OFFLINE='1',TOKENIZERS_PARALLELISM='false')
    import psutil
    process=psutil.Process()
    if args.affinity:process.cpu_affinity(process.cpu_affinity()[:args.affinity])
    args.output.parent.mkdir(parents=True,exist_ok=True)
    records=[];samples=[];stop=Event()

    def record(phase,**data):
        """Persist timings without source text / Lưu thời gian, không lưu chữ nguồn."""
        row=dict(phase=phase,precision=args.precision,**data);records.append(row)
        args.output.write_text(json.dumps(dict(records=records,samples=samples),ensure_ascii=False,indent=2),encoding='utf-8')
        print(json.dumps(row,ensure_ascii=False),flush=True)

    def sample():
        """Capture actual memory pressure / Ghi nhận áp lực bộ nhớ thực."""
        while not stop.wait(.25):
            try:
                m=psutil.virtual_memory();cpu=process.cpu_times()
                samples.append(dict(at=perf_counter(),rss_mib=process.memory_info().rss/1048576,
                                    ram_pct=m.percent,available_mib=m.available/1048576,
                                    cpu_seconds=cpu.user+cpu.system,threads=process.num_threads()))
            except psutil.Error:pass

    thread=Thread(target=sample,daemon=True);thread.start()
    try:
        inputs=json.loads(args.inputs.read_text(encoding='utf-8')) if args.inputs else texts_from_index(args.index,args.count)
        record('start',threads=args.threads,count=len(inputs),chars=[len(s) for s in inputs],
               affinity=process.cpu_affinity(),available_mib=psutil.virtual_memory().available/1048576)
        started=perf_counter()
        from runtime_support.threads import configure
        policy=configure(dict(model_cpu_threads=args.threads,global_page_workers=1))
        import torch
        from sentence_transformers import SentenceTransformer
        record('imports',seconds=perf_counter()-started,torch=torch.__version__,cuda=torch.cuda.is_available(),
               cuda_build=torch.version.cuda,cpu_capability=torch.backends.cpu.get_cpu_capability(),policy=policy)
        started=perf_counter()
        options={}
        if args.precision!='default':options['model_kwargs']={'torch_dtype':'float32'}
        model=SentenceTransformer(str(args.model),device='cpu',local_files_only=True,trust_remote_code=False,**options)
        record('load',seconds=perf_counter()-started,dtypes=dict(Counter(str(p.dtype) for p in model.parameters())),
               parameter_bytes=sum(p.numel()*p.element_size() for p in model.parameters()),
               max_seq_length=model.max_seq_length,dimension=model.get_embedding_dimension(),
               attention=getattr(model[0].auto_model.config,'_attn_implementation',None))
        if args.max_tokens:model.max_seq_length=min(model.max_seq_length,args.max_tokens)
        if args.precision=='int8':
            started=perf_counter()
            torch.ao.quantization.quantize_dynamic(model,{torch.nn.Linear},dtype=torch.qint8,inplace=True)
            record('quantize',seconds=perf_counter()-started)
        lengths=[len(model.tokenizer.encode(t,add_special_tokens=True,truncation=False)) for t in inputs]
        record('inputs',tokens=lengths,total_tokens=sum(lengths),max_tokens=max(lengths),
               padded_tokens_unsorted=max(lengths)*len(lengths))
        started=perf_counter();reference=model.encode(inputs,batch_size=1,normalize_embeddings=True,show_progress_bar=False)
        record('reference',seconds=perf_counter()-started)
        import numpy as np
        reference=reference/np.linalg.norm(reference,axis=1,keepdims=True)
        for batch in [int(v) for v in args.batches.split(',')]:
            for repeat in range(args.repeat):
                before=process.cpu_times();started=perf_counter()
                vectors=model.encode(inputs,batch_size=batch,normalize_embeddings=True,show_progress_bar=False)
                elapsed=perf_counter()-started;after=process.cpu_times()
                norm_error=float(np.max(np.abs(np.linalg.norm(vectors,axis=1)-1)))
                vectors=vectors/np.linalg.norm(vectors,axis=1,keepdims=True)
                record('encode',batch=batch,repeat=repeat,seconds=elapsed,texts_per_second=len(inputs)/elapsed,
                       actual_tokens=sum(lengths),cpu_seconds=after.user+after.system-before.user-before.system,
                       finite=bool(np.isfinite(vectors).all()),min_cosine_to_single=float(np.min(np.sum(reference*vectors,axis=1))),
                       norm_error=norm_error,rss_mib=process.memory_info().rss/1048576)
        import hashlib
        digest=hashlib.sha256(json.dumps(inputs,ensure_ascii=False).encode()).hexdigest()
        np.savez(args.output.with_suffix('.npz'),vectors=reference,input_hash=np.asarray(digest))
        record('complete',peak_rss_mib=max((s['rss_mib'] for s in samples),default=0),
               max_ram_pct=max((s['ram_pct'] for s in samples),default=0))
    except Exception as exc:
        record('error',error=type(exc).__name__,message=str(exc)[:500])
        raise
    finally:
        stop.set();thread.join()
        args.output.write_text(json.dumps(dict(records=records,samples=samples),ensure_ascii=False,indent=2),encoding='utf-8')


if __name__=='__main__':main()
