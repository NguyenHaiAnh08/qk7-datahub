"""Page-level retrieval quality, clean and with OCR-like query noise / Chất lượng truy xuất theo trang, sạch và khi câu hỏi bị nhiễu kiểu OCR.

Every retrieval channel is a function (kho, scope, query, limit) -> ranked chunk rows, so a new channel
(trigram, fuzzy...) is added to CHANNELS and measured against the same labels.
Mỗi kênh truy xuất là một hàm (kho, scope, query, limit) -> các đoạn đã xếp hạng; thêm kênh mới (trigram, fuzzy...)
chỉ cần đưa vào CHANNELS để đo trên cùng nhãn.
"""
import json
import random
import sys
import time
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "Luong2_Truy_Van"))

from metrics import percentile, recall_at, reciprocal_rank  # noqa: E402
from ocr_bench import find_version, versions  # noqa: E402
from source_locator import pages_for  # noqa: E402

# Characters OCR commonly confuses; the key is what the page says. / Ký tự OCR hay nhầm; khóa là chữ thật trên trang.
CONFUSIONS = {"0": "O", "1": "l", "5": "S", "6": "G", "8": "B", "o": "c", "n": "m", "i": "l", "a": "o",
              "e": "c", "u": "n", "h": "b", "t": "f", "O": "0", "l": "1", "I": "l"}
KS = (3, 8, 20)


def lexical_channel(kho, scope, query, limit):
    """The production FTS channel. / Kênh FTS đang chạy thật."""
    return kho.lexical(query, scope, limit)


def trigram_channel(kho, scope, query, limit):
    """Character-trigram channel alone. / Riêng kênh trigram ký tự."""
    return kho.trigram(query, scope, limit)


def fused_channel(kho, scope, query, limit):
    """Word search plus trigram, fused as in production without the vector channel. / Tìm theo từ cộng trigram, hợp nhất như khi chạy thật nhưng không có kênh vector."""
    return kho.search(query, scope, None, [], lexical=kho.lexical(query, scope, limit), limit=limit, fuzzy=True)


CHANNELS = {"lexical": lexical_channel, "trigram": trigram_channel, "fused": fused_channel}


def make_kho(config, scope_ids):
    """Open a Kho and return it with a scope covering exactly the chosen versions. / Mở Kho cùng phạm vi gồm đúng các phiên bản được chọn."""
    from Luong2_Truy_Van.kho import Kho

    kho = Kho(Path(config).resolve(), SimpleNamespace(acl=["bench"], doc=None, date=None, number=None))
    rows = {vid: row for vid, row in versions(kho.db).items() if vid in scope_ids}
    return kho, rows


def pages_of(rows):
    """Ranked chunks to ranked, de-duplicated (version, page) pairs; a chunk counts for every page it covers, as in citations.
    Đoạn đã xếp hạng thành cặp (phiên bản, trang) không trùng, giữ thứ tự; đoạn tính cho mọi trang nó trải qua, như khi dẫn nguồn."""
    return list(dict.fromkeys((r["version"], page) for r in rows for page in pages_for(r)))


def corrupt(text, rate, rng):
    """Swap one confusable character in roughly `rate` of the words. / Đổi một ký tự dễ nhầm ở khoảng `rate` số từ."""
    words = []
    for word in text.split():
        spots = [i for i, ch in enumerate(word) if ch in CONFUSIONS]
        if spots and rng.random() < rate:
            i = rng.choice(spots)
            word = word[:i] + CONFUSIONS[word[i]] + word[i + 1:]
        words.append(word)
    return " ".join(words)


def score(runs):
    """Aggregate per-query results into recall@k, MRR and latency. / Gộp kết quả từng câu thành recall@k, MRR và độ trễ."""
    n = max(1, len(runs))
    return dict(queries=len(runs), mrr=round(sum(r["rr"] for r in runs) / n, 3),
                **{f"recall@{k}": round(sum(r[f"r{k}"] for r in runs) / n, 3) for k in KS},
                p50_ms=round(percentile([r["ms"] for r in runs], 50), 2), p95_ms=round(percentile([r["ms"] for r in runs], 95), 2))


def evaluate(channel, kho, scope, items):
    """items: [(query, relevant page set)] -> metrics; `approximate` counts the queries that opened the near-spelling search.
    items: [(câu hỏi, tập trang đúng)] -> chỉ số; `approximate` đếm số câu đã mở tìm gần đúng."""
    runs, approximate = [], 0
    for query, relevant in items:
        kho.last_repair = None
        start = time.perf_counter()
        ranked = pages_of(channel(kho, scope, query, 64))
        ms = (time.perf_counter() - start) * 1000
        approximate += bool(getattr(kho.last_repair, "weak", False))
        runs.append(dict(ms=ms, rr=reciprocal_rank(ranked, relevant), **{f"r{k}": recall_at(ranked, relevant, k) for k in KS}))
    return dict(score(runs), approximate=approximate)


def source_of(reference):
    """(sha256, file name) the labels belong to. Without metadata they must be the only ones in the file, never a guess.
    (sha256, tên tệp) của bộ nhãn. Không có metadata thì phải là duy nhất trong tệp, không được đoán."""
    if reference.get("metadata"):
        return reference["metadata"]["sha256"], reference["metadata"]["source"].split("/")[-1]
    shas = sorted(reference.get("ocr", {}))
    names = sorted({r["doc"].split("/")[-1] for labels in reference["retrieval"].values() for r in labels})
    if len(shas) != 1 or len(names) != 1:
        raise ValueError(f"Bộ nhãn không có 'metadata' và chứa {len(shas)} sha256, {len(names)} tài liệu: không xác định được "
                         "nhãn thuộc phiên bản nào. Hãy thêm metadata.sha256 và metadata.source.")
    return shas[0], names[0]


def labelled(config, reference_path):
    """Questions with graded page labels, matched to the ingested version by sha256. / Câu hỏi có nhãn trang, ghép với phiên bản đã nạp theo sha256."""
    reference = json.loads(Path(reference_path).read_text(encoding="utf-8"))
    sha, source = source_of(reference)
    from ocr_bench import connect

    vid = find_version(connect(config), sha)
    if vid is None:
        return None, []
    items = [(q, {(vid, int(r["page"])) for r in labels if r["doc"].split("/")[-1] == source and r.get("grade", 1) > 0})
             for q, labels in reference["retrieval"].items()]
    return vid, items


def noisy_self_retrieval(kho, scope, rates, samples, seed, channels):
    """Take a 4-word phrase from a stored chunk, corrupt it, and see if the channel finds that page.
    Lấy cụm 4 từ từ một đoạn đã lưu, làm sai chữ, rồi xem kênh có tìm lại được đúng trang không."""
    rng = random.Random(seed)
    rows = [dict(r) for r in kho.db.execute(
        "SELECT id,version,page,raw,evidence FROM chunks WHERE version IN (SELECT value FROM json_each(?)) AND length(raw)>60",
        (json.dumps(list(scope)),))]
    rows = [r for r in rows if len(r["raw"].split()) >= 8]
    picked = rng.sample(rows, min(samples, len(rows)))
    phrases = []
    for row in picked:
        words = row["raw"].split()
        start = rng.randrange(len(words) - 3)
        phrases.append((" ".join(words[start:start + 4]), {(row["version"], page) for page in pages_for(row)}))
    out = {}
    for rate in rates:
        noisy = [(corrupt(q, rate, random.Random(f"{seed}-{rate}-{i}")), rel) for i, (q, rel) in enumerate(phrases)]
        out[str(rate)] = {name: evaluate(fn, kho, scope, noisy) for name, fn in channels.items() if name in CHANNELS}
    return out


def run(config, reference_path, rates=(0.0, 0.3, 0.6), samples=200, seed=1, scope_ids=None):
    """Clean labelled questions, then noisy self-retrieval over the whole chosen scope. / Câu hỏi có nhãn rồi truy xuất tự thân có nhiễu trên toàn phạm vi."""
    vid, items = labelled(config, reference_path)
    chosen = set(scope_ids) if scope_ids else ({vid} if vid else set())
    kho, scope = make_kho(config, chosen)
    result = dict(scope_versions=sorted(scope), channels=sorted(CHANNELS))
    result["labelled"] = {name: evaluate(fn, kho, scope, items) for name, fn in CHANNELS.items()} if items else "NOT_INGESTED"
    result["noisy_self_retrieval"] = noisy_self_retrieval(kho, scope, rates, samples, seed, CHANNELS)
    return result
