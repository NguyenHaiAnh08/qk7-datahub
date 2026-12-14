"""Compare installed Q8 CPU/GPU runtimes / So runtime Q8 CPU/GPU đã cài sẵn."""
import argparse
import json
import os
from pathlib import Path
import sys
from time import perf_counter

ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT))


def main():
    """Use isolated services and unchanged inputs / Dùng dịch vụ riêng và đầu vào không đổi."""
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--gpu',action='store_true')
    parser.add_argument('--threads',type=int,default=2)
    parser.add_argument('--inputs',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args()
    args.output.parent.mkdir(parents=True,exist_ok=True)
    inputs=json.loads(args.inputs.read_text(encoding='utf-8'))
    os.environ.update(OLLAMA_HOST='http://127.0.0.1:0',OLLAMA_NO_CLOUD='1')
    from model_services.model_status import start_ollama
    from model_services.ollama_local import client
    import psutil
    import numpy as np
    from tokenizers import Tokenizer
    tokenizer=Tokenizer.from_file(str(ROOT.parent/'models/Qwen3-Embedding-0.6B/tokenizer.json'))
    lengths=[len(v.ids) for v in tokenizer.encode_batch(inputs)]
    assert max(lengths)<=512,'Probe never truncates source text'
    records=[]

    def record(phase,**data):
        """Persist measurements without document text / Lưu số đo, không lưu chữ tài liệu."""
        records.append(dict(phase=phase,**data))
        args.output.write_text(json.dumps(records,ensure_ascii=False,indent=2),encoding='utf-8')
        print(json.dumps(records[-1],ensure_ascii=False),flush=True)

    process=start_ollama(ROOT.parent/'models')
    if process is None:raise RuntimeError('Dedicated Ollama unavailable')
    try:
        service=client()
        assert any(m.model=='qwen3-embedding:0.6b' for m in service.list().models),'No downloads in this probe'
        options=dict(num_ctx=512,num_thread=args.threads,num_gpu=99 if args.gpu else 0)
        started=perf_counter()
        response=service.embed(model='qwen3-embedding:0.6b',input=inputs[0],truncate=False,keep_alive='5m',options=options)
        record('cold',seconds=perf_counter()-started,load_seconds=response.load_duration/1e9,
               tokens=lengths,options=options,models=[m.model_dump(mode='json') for m in service.ps().models])
        for batch in [1,4]:
            for repeat in range(2):
                started=perf_counter();vectors=[];model_seconds=0
                for i in range(0,len(inputs),batch):
                    result=service.embed(model='qwen3-embedding:0.6b',input=inputs[i:i+batch],truncate=False,keep_alive='5m',options=options)
                    vectors.extend(result.embeddings);model_seconds+=result.total_duration/1e9
                elapsed=perf_counter()-started
                proc=psutil.Process(process.pid)
                array=np.asarray(vectors,dtype=np.float32);array/=np.linalg.norm(array,axis=1,keepdims=True)
                record('encode',batch=batch,repeat=repeat,seconds=elapsed,model_seconds=model_seconds,
                       texts_per_second=len(inputs)/elapsed,finite=bool(np.isfinite(array).all()),
                       service_rss_mib=sum(p.memory_info().rss for p in [proc,*proc.children(recursive=True)])/1048576)
        import hashlib
        digest=hashlib.sha256(json.dumps(inputs,ensure_ascii=False).encode()).hexdigest()
        np.savez(args.output.with_suffix('.npz'),vectors=array,input_hash=np.asarray(digest))
    finally:
        children=psutil.Process(process.pid).children(recursive=True) if process.poll() is None else []
        process.terminate();process.wait(timeout=10)
        for child in children:
            try:child.terminate()
            except psutil.NoSuchProcess:pass
        psutil.wait_procs(children,timeout=10)


if __name__=='__main__':main()
