"""Bước 2 của phép đo reranker: chấm lại 24 câu ứng viên bằng bge-reranker-v2-m3, so Recall@1/@3/@6 với cách xếp lại hiện tại (cosine bge-m3).
Chạy:  <python của ocr-nang-cao/venv> -I scripts/do-reranker-cham.py <cands.json> <thư-mục-model> [--out kq.json] [--moi N]
Chỉ đọc tệp đã xuất; không đụng SQL hay dịch vụ đang chạy."""
import json, sys, time
import torch
from transformers import AutoTokenizer, AutoModelForSequenceClassification

cands_file, model_dir = sys.argv[1], sys.argv[2]
out_file = sys.argv[sys.argv.index("--out") + 1] if "--out" in sys.argv else None
torch.set_num_threads(2)
tok = AutoTokenizer.from_pretrained(model_dir)
model = AutoModelForSequenceClassification.from_pretrained(model_dir, torch_dtype=torch.float32).eval()
rows = json.load(open(cands_file, encoding="utf-8"))
if "--moi" in sys.argv:  # lấy mẫu trải đều: cứ N câu lấy 1
    rows = rows[::int(sys.argv[sys.argv.index("--moi") + 1])]

def score(q, texts, bs=8):
    out = []
    with torch.inference_mode():
        for i in range(0, len(texts), bs):
            enc = tok([q] * len(texts[i:i + bs]), texts[i:i + bs], padding=True, truncation=True, max_length=320, return_tensors="pt")
            out += model(**enc).logits.view(-1).float().tolist()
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
    res.append({"vb": r["vb"], "kieu": r["kieu"], "q": r["q"], "lat": r["lat"], "has24": hit(nos, 24),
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
print(f"\nThời gian chấm 24 câu: trung vị {lat[len(lat)//2]:.1f}s, tối đa {lat[-1]:.1f}s (CPU, 2 luồng)")
if out_file:
    json.dump(res, open(out_file, "w", encoding="utf-8"), ensure_ascii=False)
