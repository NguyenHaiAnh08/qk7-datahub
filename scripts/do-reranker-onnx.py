"""Đo reranker bản INT8 chạy bằng ONNX Runtime (không cần torch/transformers), cùng cách chấm với do-reranker-cham.py.
Chạy:  python -I -X utf8 scripts/do-reranker-onnx.py <cands.json> <thư-mục-model-onnx> [--out kq.json] [--moi N] [--cand 24] [--threads 2]
Thư mục model cần có model.onnx và tokenizer.json. --cand: chỉ chấm N ứng viên đầu mỗi câu (giảm thời gian)."""
import json, sys, time
import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

cands_file, model_dir = sys.argv[1], sys.argv[2]
arg = lambda n, d=None: sys.argv[sys.argv.index(n) + 1] if n in sys.argv else d
out_file = arg("--out"); NC = int(arg("--cand", 24)); TH = int(arg("--threads", 2))
so = ort.SessionOptions(); so.intra_op_num_threads = TH; so.inter_op_num_threads = 1
sess = ort.InferenceSession(model_dir.rstrip("/\\") + "/model.onnx", so, providers=["CPUExecutionProvider"])
names = {i.name for i in sess.get_inputs()}
tok = Tokenizer.from_file(model_dir.rstrip("/\\") + "/tokenizer.json")
tok.enable_truncation(max_length=320)
rows = json.load(open(cands_file, encoding="utf-8"))
if "--moi" in sys.argv:
    rows = rows[::int(arg("--moi"))]
for r in rows:
    r["cands"] = r["cands"][:NC]

def score(q, texts, bs=8):
    out = []
    for i in range(0, len(texts), bs):
        encs = tok.encode_batch([(q, t) for t in texts[i:i + bs]])
        L = max(len(e.ids) for e in encs)
        ids = np.array([e.ids + [tok.token_to_id("<pad>") or 1] * (L - len(e.ids)) for e in encs], dtype=np.int64)
        am = np.array([[1] * len(e.ids) + [0] * (L - len(e.ids)) for e in encs], dtype=np.int64)
        feed = {"input_ids": ids, "attention_mask": am}
        feed = {k: v for k, v in feed.items() if k in names}
        out += sess.run(None, feed)[0].reshape(-1).astype(float).tolist()
    return out

def rrf(*orders, k=60):
    sc = {}
    for order in orders:
        for r, no in enumerate(order):
            sc[no] = sc.get(no, 0) + 1 / (k + r + 1)
    return sorted(sc, key=lambda n: -sc[n])

res = []
t_all = time.time()
for n, r in enumerate(rows):
    t0 = time.time()
    nos = [c["no"] for c in r["cands"]]
    s = score(r["q"], [c["text"] for c in r["cands"]])
    r["lat"] = time.time() - t0
    by_rr = [no for no, _ in sorted(zip(nos, s), key=lambda x: -x[1])]
    cos = [c["cos"] for c in r["cands"]]
    by_cos = r["base6"] if cos[0] is None else [no for no, _ in sorted(zip(nos, cos), key=lambda x: -x[1])]
    gold = set(r["gold"])
    hit = lambda order, k: any(no in gold for no in order[:k])
    res.append({"vb": r["vb"], "kieu": r["kieu"], "q": r["q"], "lat": r["lat"], "has24": hit(nos, 24), "rr_order": by_rr,
                **{f"{name}{k}": hit(order, k) for name, order in (("cos", by_cos), ("rr", by_rr), ("fuse", rrf(by_cos, by_rr))) for k in (1, 3, 6)}})
    if (n + 1) % 10 == 0:
        print(n + 1, "/", len(rows), f"{time.time() - t_all:.0f}s", flush=True)

def pct(sel, key):
    g = [x for x in res if sel(x)]
    return f"{sum(x[key] for x in g)}/{len(g)} ({100 * sum(x[key] for x in g) // max(1, len(g))}%)"
print("\n=== Recall (câu có đáp án trong 24 ứng viên: %s) ===" % pct(lambda x: True, "has24"))
for name in ("cos", "rr", "fuse"):
    print(f"{name:5}", " | ".join(f"@{k} {pct(lambda x: True, f'{name}{k}')}" for k in (1, 3, 6)))
print("\n--- theo kiểu câu hỏi, @6 (cos → rr → fuse) ---")
for kieu in sorted({x["kieu"] for x in res}):
    print(f"{kieu:11}", " → ".join(pct(lambda x, kk=kieu: x["kieu"] == kk, f"{name}6") for name in ("cos", "rr", "fuse")))
lat = sorted(x["lat"] for x in res)
print(f"\nThời gian chấm {NC} câu ứng viên: trung vị {lat[len(lat)//2]:.1f}s, tối đa {lat[-1]:.1f}s (CPU, {TH} luồng, int8 ONNX)")
if out_file:
    json.dump(res, open(out_file, "w", encoding="utf-8"), ensure_ascii=False)
