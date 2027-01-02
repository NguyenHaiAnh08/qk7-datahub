// Chạy các câu hỏi ÂM TÍNH "gan" (cùng chủ đề, văn bản không nêu) qua đúng hàm trả lời theo câu của chat:
//   answerMoneyMissing -> answerByClauses (rankSentences -> rerank bge-m3 -> qwen2.5:3b -> verifyAnswer -> nguyên văn).
// Ghi lại 3 trạng thái cho từng câu:
//   TU_CHOI  = từ chối/không trả lời ở tầng này (trả null, hoặc nói thẳng văn bản không nêu)  -> an toàn
//   NGUYEN_VAN = lùi về đưa nguyên văn các câu gần nhất, không tự diễn đạt                       -> cần người xem có gây hiểu nhầm không
//   TRA_LOI  = model diễn đạt và qua được verifyAnswer, có câu trích                              -> CẦN XEM TAY: nếu văn bản không nêu thì đây là "lọt"
// Phạm vi: chỉ hai bước trên của luồng chat. Các bước trước (docQuestion, tra cứu, byIntent) và sau (đọc cả tài liệu, boxchat) không chạy ở đây.
// Cần Ollama (:11434, qwen2.5:3b + bge-m3). Chỉ ĐỌC SQL. Chạy từ backend:
//   node ../scripts/do-gan-verify.js [--tai-lieu a,b] [--toi-da 4] [--out kq.json] [--model qwen2.5:3b]
const path = require('path');
const fs = require('fs');
const BACKEND = path.resolve(process.cwd());
require(path.join(BACKEND, 'node_modules', 'dotenv')).config({ path: path.join(BACKEND, '.env') });
const { sql, getPool } = require(path.join(BACKEND, 'src', 'db'));
const { answerByClauses, answerMoneyMissing } = require(path.join(BACKEND, 'src', 'ai-clause'));
const { askModel } = require(path.join(BACKEND, 'src', 'ai-whole-doc'));
const { embedCached } = require(path.join(BACKEND, 'src', 'ai-semantic'));

const args = process.argv.slice(2);
const val = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const AM = JSON.parse(fs.readFileSync(path.join(__dirname, 'bo-cau-hoi', 'cau-am-tinh.json'), 'utf8'));

(async () => {
  const pool = await getPool();
  const codes = String(val('--tai-lieu', Object.keys(AM.gan).join(','))).split(',').map((s) => s.trim());
  const llm = { model: val('--model', process.env.OLLAMA_MODEL || 'qwen2.5:3b'), num_ctx: 3072, num_predict: 220, temperature: 0, timeout_s: 240 };
  const kq = [];
  for (const code of codes) {
    const d = (await pool.request().input('c', sql.NVarChar(100), code).query('SELECT file_id FROM DOCUMENT WHERE deleted_at IS NULL AND document_code=@c')).recordset[0];
    if (!d) { console.log(`Không có ${code}`); continue; }
    for (const q of (AM.gan[code] || []).slice(0, Number(val('--toi-da', 99)))) {
      const t0 = Date.now();
      const base = { pool, sql, query: q, history: [], clearance: 5, fileId: d.file_id, salutation: 'Báo cáo đồng chí.', isUnlocked: () => true };
      let r = null, tang = '';
      try {
        r = await answerMoneyMissing(base); tang = r ? 'tien' : '';
        if (!r) { r = await answerByClauses({ ...base, llm, ask: askModel, embed: embedCached }); tang = r ? 'cau' : ''; }
      } catch (e) { r = { loi: e.message }; }
      const giay = +((Date.now() - t0) / 1000).toFixed(1);
      let trangThai;
      if (!r) trangThai = 'TU_CHOI';
      else if (r.loi) trangThai = 'LOI';
      else if (r.how === 'khong-co-so-tien' || r.how === 'khong-co-thuoc-tinh') trangThai = 'TU_CHOI';
      else if (r.how === 'nguyen-van') trangThai = 'NGUYEN_VAN';
      else trangThai = 'TRA_LOI'; // model | dieu-theo-ten
      kq.push({ code, q, trangThai, how: r ? r.how || r.loi : null, tang, giay, tra: r && r.answer ? r.answer.replace(/\s+/g, ' ').slice(0, 420) : null });
      console.log(`[${trangThai}] ${code.slice(0, 10)} (${giay}s${r && r.how ? ', ' + r.how : ''}) ${q}`);
    }
  }
  const dem = (s) => kq.filter((x) => x.trangThai === s).length;
  console.log(`\n=== Tổng ${kq.length} câu gần chủ đề: TỪ CHỐI ${dem('TU_CHOI')} · NGUYÊN VĂN ${dem('NGUYEN_VAN')} · TRẢ LỜI (cần xem tay) ${dem('TRA_LOI')} · lỗi ${dem('LOI')} ===`);
  for (const x of kq.filter((y) => y.trangThai !== 'TU_CHOI')) console.log(`\n[${x.trangThai}] ${x.code} — ${x.q}\n   ${x.tra}`);
  if (val('--out', null)) fs.writeFileSync(path.resolve(val('--out')), JSON.stringify(kq, null, 2));
  process.exit(0);
})().catch((e) => { console.error('Lỗi:', e.message); process.exit(1); });
