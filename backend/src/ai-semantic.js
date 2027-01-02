// ============================================================
// ai-semantic.js — Hiểu câu hỏi theo nghĩa bằng model nhúng (bge-m3 qua Ollama), không cần model sinh chữ:
//  - Nhận ý hỏi (ngày ký, người ký, nội dung, các điều) theo câu mẫu trong ai-intents.json
//  - Chọn đúng đoạn trong MỘT văn bản đã biết rồi trích nguyên văn
// Ollama tắt hoặc chậm thì trả null, hệ thống đi tiếp đường cũ. Quyền và cấp mật do nơi gọi kiểm trước.
// ============================================================
const crypto = require('crypto');
const INTENTS = require('./ai-intents.json');
const { foldText } = require('./doc-code');
const { recordCall } = require('./ai-timing');
const { catDoan } = require('./bang-markdown');

const OLLAMA = () => (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
const MODEL = () => process.env.AI_EMBED_MODEL || 'bge-m3';
const TIMEOUT_MS = 25000; // lần đầu phải nạp model, khoảng 12 giây trên máy yếu
const INTENT_MIN = 0.75;
const BATCH = 4; // nhúng từng ít một để máy yếu không quá hạn chờ
const PASSAGE_SHOWN = 900;
const cache = new Map(); // khoá nội dung -> vectơ

// Phải bằng OLLAMA_EMBED_NUM_CTX của boxchat (mặc định 2048): hai bên khác nhau thì Ollama nạp lại bge-m3 mỗi lần đổi bên,
// lúc bận sẽ trả 503 và boxchat mất tìm vectơ
const EMBED_NUM_CTX = () => Number(process.env.OLLAMA_EMBED_NUM_CTX) || 2048;

async function embed(texts) {
  const t0 = Date.now();
  const resp = await fetch(`${OLLAMA()}/api/embed`, {
    method: 'POST', body: JSON.stringify({ model: MODEL(), input: texts, keep_alive: '30m', options: { num_ctx: EMBED_NUM_CTX() } }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch((err) => { recordCall('embed', t0, null, err.name); throw err; });
  if (!resp.ok) { recordCall('embed', t0, null, `HTTP${resp.status}`); throw new Error(`Ollama embed ${resp.status}`); }
  const data = await resp.json();
  recordCall('embed', t0, data);
  return data.embeddings;
}

async function embedCached(texts) {
  const keys = texts.map((t) => crypto.createHash('sha1').update(t).digest('hex'));
  const missing = texts.map((t, i) => i).filter((i) => !cache.has(keys[i]));
  for (let start = 0; start < missing.length; start += BATCH) {
    const part = missing.slice(start, start + BATCH);
    const vectors = await embed(part.map((i) => texts[i]));
    part.forEach((i, n) => cache.set(keys[i], vectors[n]));
  }
  const result = keys.map((k) => cache.get(k));
  while (cache.size > 3000) cache.delete(cache.keys().next().value);
  return result;
}

const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);

// Tên loại văn bản làm lệch điểm ("thông tư này quy định…" kéo mọi câu có chữ đó về một nhóm), nên đổi về "văn bản".
// Câu "A hay B" (quyết định hay nghị định) giữ nguyên vì chính tên loại là điều đang hỏi.
const TYPE_WORDS = /(?<![\p{L}])(?:văn bản hợp nhất|vbhn|thông tư liên tịch|thông tư|nghị định|quyết định|nghị quyết|chỉ thị|kế hoạch|công văn|thông báo)(?![\p{L}])/giu;
const generic = (question) => (/(?<![\p{L}])hay(?![\p{L}])/u.test(question) ? question : question.replace(TYPE_WORDS, 'văn bản').replace(/(văn bản)(?:\s+văn bản)+/giu, '$1'));

// Câu mẫu: bản có dấu trong ai-intents.json, thêm bản không dấu (tự sinh) để người gõ không dấu vẫn được nhận ý.
// Đo 22/12 (scripts/do-nhan-y.js, 210 câu chưa nằm trong mẫu): không dấu 8,7% -> 74,0%, có dấu giữ 92,8%.
const SAMPLES = (() => {
  const base = Object.entries(INTENTS).filter(([k]) => !k.startsWith('_'))
    .flatMap(([intent, list]) => list.map((text) => ({ intent, text })));
  const have = new Set(base.map((s) => s.text));
  const plain = base.map((s) => ({ intent: s.intent, text: foldText(generic(s.text)).replace(/\s+/g, ' ').trim() }))
    .filter((s) => s.text && !have.has(s.text));
  return base.concat(plain);
})();

/** Nạp model và câu mẫu sẵn để câu hỏi đầu tiên không phải chờ. */
const warmUp = () => embedCached(SAMPLES.map((s) => s.text));

/** Ý hỏi gần nhất với câu mẫu, hoặc null (kể cả khi là câu hỏi nội dung). */
async function detectIntent(question) {
  const vectors = await warmUp();
  const [q] = await embedCached([generic(question)]);
  const samples = SAMPLES;
  const best = samples.map((s, i) => ({ intent: s.intent, score: dot(q, vectors[i]) })).sort((a, b) => b.score - a.score)[0];
  return best && best.score >= INTENT_MIN && best.intent !== 'noidung' ? best.intent : null;
}

/** Chia toàn văn thành các đoạn trọn ý. label chỉ giúp model hiểu loại đoạn, không hiển thị. */
function splitPassages(pages) {
  const out = [];
  let block = null;
  const flush = () => {
    if (block && block.lines.join(' ').length >= 30) out.push({ page: block.page, label: block.label, text: block.lines.join('\n'), title: block.title });
    block = null;
  };
  const push = (label, line, page, join) => {
    if (!block || block.label !== label || block.page !== page || !join) {
      flush();
      block = { label, page, lines: [] };
    }
    block.lines.push(line);
  };
  for (const p of pages) {
    for (const raw of String(p.content || '').normalize('NFC').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      if (/^Điều\s*\d{1,3}\s*[.:]/.test(line)) {
        push('Điều khoản', line, p.page_no, false);
        block.title = line.slice(0, 160); // dòng "Điều N. Tên điều" (có thể bị ngắt dòng, lấy phần đầu)
      }
      else if (/^(Theo đề nghị|Xét đề nghị)/.test(line)) push('Đề nghị ban hành văn bản', line, p.page_no, false);
      else if (/^Căn cứ/.test(line)) push('Căn cứ pháp lý', line, p.page_no, true);
      else if (/^Nơi nhận/.test(line)) push('Nơi nhận, gửi văn bản cho', line, p.page_no, false);
      else if (line.startsWith('|')) push('Bảng danh mục kèm theo', line, p.page_no, true);
      else if (block?.label === 'Điều khoản' && !/^(KT\.|TM\.|TL\.|PHỤ LỤC|DANH MỤC|Chương|Mục)/.test(line)) block.lines.push(line);
      else if (block?.label === 'Nơi nhận, gửi văn bản cho') block.lines.push(line);
      else push('Nội dung', line, p.page_no, block?.label === 'Nội dung' && block.lines.join(' ').length < 350);
    }
    flush();
  }
  // Phần đầu trang (quốc hiệu, dấu ký số) không trả lời câu hỏi nào: ngày, người ký, trích yếu đã có đường riêng
  const body = out.filter((p) => !(p.label === 'Nội dung' && /Ký bởi:|CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM/u.test(p.text)));
  return body.length ? body : out;
}

/** Đoạn sát nghĩa câu hỏi nhất; thêm đoạn thứ hai khi điểm sát nút. Không đoạn nào đủ điểm thì null. */
async function findPassages({ pages, question, minScore }) {
  const passages = splitPassages(pages);
  if (!passages.length) return null;
  const vectors = await embedCached(passages.map((p) => `${p.label}: ${p.text}`.slice(0, 1200)));
  // Câu hỏi nhắc tên điều ("Bộ Tổng Tham mưu có trách nhiệm gì") khớp với tên Điều hơn là cả đoạn dài
  const titled = passages.map((p, i) => (p.title ? i : -1)).filter((i) => i >= 0);
  const titleVectors = titled.length ? await embedCached(titled.map((i) => passages[i].title)) : [];
  const [q] = await embedCached([question]);
  const titleScore = new Map(titled.map((i, n) => [i, dot(q, titleVectors[n])]));
  const ranked = passages.map((p, i) => ({ ...p, score: Math.max(dot(q, vectors[i]), titleScore.get(i) ?? 0) })).sort((a, b) => b.score - a.score);
  if (ranked[0].score < minScore) return null;
  if (process.env.AI_SEM_DEBUG) console.log('[sem]', ranked.slice(0, 2).map((p) => `${p.label} ${p.score.toFixed(2)}`).join(' | '));
  return ranked.filter((p, i) => i === 0 || (i === 1 && p.score >= ranked[0].score - 0.03 && p.score >= minScore))
    .map((p) => {
      const text = p.label === TABLE_LABEL ? tableRowsFor(p.text, question) : p.text;
      const shown = catDoan(text, PASSAGE_SHOWN);
      return { ...p, shown: shown.length < text.length ? `${shown}…` : text };
    });
}

const TABLE_LABEL = 'Bảng danh mục kèm theo';
const tokensOf = (text) => new Set(foldText(text).split(/[^a-z0-9]+/).filter((w) => w.length >= 3));

/** Bảng dài: chỉ giữ hàng tiêu đề và những dòng dữ liệu có nhiều từ trùng câu hỏi nhất. */
function tableRowsFor(text, question) {
  const rows = text.split('\n');
  const header = rows.slice(0, 2);
  const data = rows.slice(2);
  if (data.length <= 1) return text;
  const want = tokensOf(question);
  const scored = data.map((row) => ({ row, hits: [...tokensOf(row)].filter((w) => want.has(w)).length }));
  const best = Math.max(...scored.map((s) => s.hits));
  const picked = best >= 2 ? scored.filter((s) => s.hits === best).map((s) => s.row) : data;
  return [...header, ...picked].join('\n');
}

module.exports = { SAMPLES, detectIntent, findPassages, splitPassages, warmUp, tableRowsFor, embedCached, embedRaw: embed };
