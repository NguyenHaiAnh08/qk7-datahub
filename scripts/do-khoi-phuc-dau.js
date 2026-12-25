// Đo khôi phục dấu: lấy câu CÓ dấu trong bộ câu hỏi, bỏ dấu, khôi phục rồi so từng từ. Chỉ đọc CSDL, không gọi model.
//   (từ backend/) node ../scripts/do-khoi-phuc-dau.js [--sai 15]
const fs = require('fs'), path = require('path'); const B = path.join(__dirname, '..', 'backend'); process.chdir(B);
const req = (m) => require(require.resolve(m, { paths: [B] })); req('dotenv').config({ quiet: true });
(async () => {
  const { getPool } = require(path.join(B, 'src/db')); const { foldText } = require(path.join(B, 'src/doc-code'));
  const K = require(path.join(B, 'src/ai-khoi-phuc-dau')); const pool = await getPool();
  const t0 = Date.now(); await K.restoreDiacritics(pool, 'thoi han nop ho so'); console.log(`Học từ kho: ${Date.now() - t0} ms`);
  const dir = path.join(__dirname, 'bo-cau-hoi/kho'); const by = {}, sai = [], doi = {}; let ms = 0, n = 0;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) for (const c of JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).cau) {
    if (['khong-dau', 'go-nham'].includes(c.loai)) continue;
    const q = c.q.normalize('NFC'); const t = Date.now(); const r = await K.restoreDiacritics(pool, foldText(q)); ms += Date.now() - t; n++;
    const a = q.toLowerCase().split(/\s+/), b = r.toLowerCase().split(/\s+/); if (a.length !== b.length || !K.needsRestore(foldText(q))) continue;
    const g = by[c.loai] ||= { cau: 0, dungCau: 0, tu: 0, dungTu: 0 }; g.cau++; let ok = true;
    a.forEach((w, i) => { g.tu++; if (w === b[i]) g.dungTu++; else { ok = false; const k = `${w} -> ${b[i]}`; doi[k] = (doi[k] || 0) + 1; } });
    if (ok) g.dungCau++; else sai.push([q, r]);
  }
  const sum = { cau: 0, dungCau: 0, tu: 0, dungTu: 0 }; for (const g of Object.values(by)) for (const k in sum) sum[k] += g[k];
  for (const [k, g] of [...Object.entries(by), ['TỔNG', sum]]) console.log(k.padEnd(22), `từ ${(100 * g.dungTu / g.tu).toFixed(1)}%  câu đúng hết ${g.dungCau}/${g.cau} (${(100 * g.dungCau / g.cau).toFixed(0)}%)`);
  console.log(`TB ${(ms / n).toFixed(2)} ms/câu\nTừ hay sai:`, Object.entries(doi).sort((x, y) => y[1] - x[1]).slice(0, 25).map(([k, v]) => `${k} (${v})`).join('; '));
  const i = process.argv.indexOf('--sai'); const m = i > 0 ? Number(process.argv[i + 1]) || 10 : 0; for (let k = 0; k < m && k < sai.length; k++) { const s = sai[Math.floor(k * sai.length / m)]; console.log(`- ${s[0]}\n  ${s[1]}`); }
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
