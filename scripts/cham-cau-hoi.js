// Chấm điểm đường trả lời TRỰC TIẾP của chat (không cần model sinh chữ, không ghi vào cơ sở dữ liệu).
// Chạy: node scripts/cham-cau-hoi.js <thư mục có questions*.json và các PDF> [--kind=numeric] [--doc=D2] [--chi-tiet]
// Cần: lệnh pdftotext, Ollama đang chạy với model bge-m3.
// Mỗi tài liệu được đọc từ PDF, giả lập như đã nằm trong cơ sở dữ liệu (cấp mật 1, mở khóa sẵn).
// Kết quả mỗi câu: ĐÚNG (đủ mọi cụm "must"), SAI (trả lời nhưng thiếu cụm), AI (đường trực tiếp không trả lời,
// phải nhờ model), LỖI. Câu "out_of_scope" đúng khi đường trực tiếp KHÔNG khẳng định gì.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const dir = process.argv[2];
if (!dir) { console.error('Cách dùng: node scripts/cham-cau-hoi.js <thư mục> [--kind=..] [--doc=..] [--chi-tiet]'); process.exit(1); }
const opt = (name) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || '').split('=')[1];
const wantKind = opt('kind');
const wantDoc = opt('doc');
const detail = process.argv.includes('--chi-tiet');

const backend = path.resolve(__dirname, '..', 'backend');
process.chdir(backend);
const A = require(path.join(backend, 'src', 'ai-article'));
const S = require(path.join(backend, 'src', 'ai-semantic'));
const { foldText } = require(path.join(backend, 'src', 'doc-code'));

const jsonName = fs.readdirSync(dir).find((f) => /^questions.*\.json$/i.test(f));
if (!jsonName) { console.error('Không thấy tệp questions*.json trong thư mục.'); process.exit(1); }
const bank = JSON.parse(fs.readFileSync(path.join(dir, jsonName), 'utf8'));

const squash = (s) => foldText(String(s)).replace(/[^a-z0-9%]+/g, '');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qk7-cham-'));
const pagesOf = {};
for (const [key, file] of Object.entries(bank.documents)) {
  const out = path.join(tmp, `${key}.txt`);
  try { execFileSync('pdftotext', ['-enc', 'UTF-8', '-layout', path.join(dir, file), out]); } catch { pagesOf[key] = []; continue; }
  pagesOf[key] = fs.readFileSync(out, 'utf8').normalize('NFC').split('\f')
    .map((c, i) => ({ page_no: i + 1, content: c.split(/\r?\n/).map((l) => l.trim().replace(/\s{2,}/g, ' ')).join('\n') }))
    .filter((p) => p.content.trim());
}
const textual = (key) => (pagesOf[key] || []).reduce((n, p) => n + p.content.length, 0) > 200;

const sql = { Int: 0, VarChar: () => 0 };
const base = (key) => {
  const pages = pagesOf[key];
  const pool = { request() {
    const x = { input() { return x; }, async query(t) {
      return { recordset: /DOCUMENT_PAGE/.test(t) ? pages
        : [{ file_id: key, document_code: key, original_name: bank.documents[key], title: bank.documents[key].replace(/\.pdf$/i, ''), security_level_id: 1, signer: '', issued: '' }] };
    } };
    return x;
  } };
  return { pool, sql, clearance: 5, fileId: key, salutation: '', isUnlocked: () => true };
};

async function ask(key, question) {
  const b = base(key);
  const parsed = A.parseDocQuestion(question);
  if (parsed) { const r = await A.answerDocQuestion({ ...b, parsed }); if (r) return r.answer; }
  const r = await A.answerBySemantic({ ...b, query: question, history: [], semantic: S, onMiss: () => {} });
  return r ? r.answer : null;
}

(async () => {
  const stat = {};
  const bump = (kind, res) => { stat[kind] = stat[kind] || { DUNG: 0, SAI: 0, AI: 0, LOI: 0, BO: 0 }; stat[kind][res] += 1; };
  const wrong = [];
  for (const q of bank.questions) {
    if (wantKind && q.kind !== wantKind) continue;
    if (wantDoc && !q.docs.includes(wantDoc)) continue;
    const keys = q.docs.length ? q.docs : Object.keys(bank.documents);
    const usable = keys.filter(textual);
    if (!usable.length) { bump(q.kind, 'BO'); continue; } // chỉ có bản quét: chưa chấm được
    let result = 'AI'; let shown = '';
    for (const key of usable) {
      let answer;
      try { answer = await ask(key, q.question); } catch (e) { result = 'LOI'; shown = e.message; continue; }
      if (answer == null) continue;
      if (!q.must.length) { result = q.kind === 'out_of_scope' ? 'SAI' : 'DUNG'; shown = answer; break; }
      shown = answer;
      if (q.must.every((m) => squash(answer).includes(squash(m)))) { result = 'DUNG'; break; }
      result = 'SAI';
    }
    if (q.kind === 'out_of_scope' && result === 'AI') result = 'DUNG'; // không khẳng định gì là đúng
    bump(q.kind, result);
    if (result === 'SAI' || result === 'LOI' || (detail && result === 'AI')) wrong.push({ id: q.id, kind: q.kind, result, q: q.question, must: q.must, got: String(shown).replace(/\s+/g, ' ').slice(0, 140) });
  }
  let total = 0; let right = 0;
  console.log('Dạng câu'.padEnd(16), 'đúng  sai  qua-AI  lỗi  bỏ(bản quét)');
  for (const [kind, s] of Object.entries(stat)) {
    total += s.DUNG + s.SAI + s.AI + s.LOI; right += s.DUNG;
    console.log(kind.padEnd(16), String(s.DUNG).padStart(4), String(s.SAI).padStart(4), String(s.AI).padStart(6), String(s.LOI).padStart(5), String(s.BO).padStart(6));
  }
  console.log(`\nĐúng ${right}/${total} (không tính câu bản quét). "qua-AI" = đường trực tiếp không trả lời, cần model sinh chữ.`);
  for (const w of wrong) console.log(`\n[${w.id}] ${w.result} (${w.kind}) ${w.q}\n  cần: ${JSON.stringify(w.must)}\n  được: ${w.got}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(0);
})();
