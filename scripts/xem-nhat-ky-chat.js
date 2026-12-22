// ============================================================
// xem-nhat-ky-chat.js — Đọc nhật ký chat AI (backend/src/ai-chat-log.js). Chạy từ thư mục backend.
//   node ../scripts/xem-nhat-ky-chat.js                      tổng kết cả thư mục nhật ký
//   node ../scripts/xem-nhat-ky-chat.js --ngay 2026-12-21     chỉ một ngày
//   node ../scripts/xem-nhat-ky-chat.js --loc khong-tra-loi   (khong-tra-loi | vuot-quyen | loi | an)  in từng dòng
//   node ../scripts/xem-nhat-ky-chat.js --xuat cau-hoi.txt --loc khong-tra-loi   xuất câu hỏi để chạy: node ../scripts/hoi-thu.js --file cau-hoi.txt
//   --dir <thư mục>  đọc thư mục khác (mặc định: thư mục nhật ký chung, thư mục con "chat")
// Chỉ đọc. Không in token. Câu trả lời cấp 3+ đã bị ẩn từ lúc ghi.
// ============================================================
const fs = require('fs');
const path = require('path');
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };

const { resolveLogDir } = require(path.join(process.cwd(), 'src', 'ai-chat-log'));
const base = opt('dir') || (resolveLogDir() ? path.join(resolveLogDir(), 'chat') : null);
if (!base || !fs.existsSync(base)) { console.error('Chưa có nhật ký chat tại', base); process.exit(1); }

const ngay = opt('ngay');
const files = fs.readdirSync(base).filter((n) => /^chat-\d{4}-\d{2}-\d{2}\.jsonl$/.test(n) && (!ngay || n.includes(ngay))).sort();
const rows = [];
for (const f of files) for (const line of fs.readFileSync(path.join(base, f), 'utf8').split('\n')) { if (line.trim()) try { rows.push(JSON.parse(line)); } catch {} }

const filters = {
  'khong-tra-loi': (r) => r.khong_tra_loi,
  'vuot-quyen': (r) => r.bao_vuot_quyen,
  loi: (r) => r.ma_http !== 200,
  an: (r) => r.tra_loi_bi_an,
};
const loc = opt('loc');
const shown = loc ? rows.filter(filters[loc] || (() => true)) : rows;

if (opt('xuat')) {
  const qs = [...new Set(shown.map((r) => r.cau_hoi.replace(/\s+/g, ' ').trim()).filter(Boolean))];
  fs.writeFileSync(opt('xuat'), `# xuất từ nhật ký chat ${new Date().toISOString()} (lọc: ${loc || 'tất cả'})\n${qs.join('\n')}\n`, 'utf8');
  console.log(`Đã xuất ${qs.length} câu hỏi (không trùng) vào ${opt('xuat')}`);
  process.exit(0);
}
if (loc) {
  for (const r of shown) console.log(`${r.ts.slice(0, 19)}  ${r.user_id}  cấp ${r.cap_that}/${r.cap_hieu_luc}  ${r.duong || '-'}  HTTP ${r.ma_http}  ${r.ms}ms\n  ? ${r.cau_hoi}\n  → ${String(r.tra_loi || '').replace(/\s+/g, ' ').slice(0, 300)}\n`);
  console.log(`${shown.length}/${rows.length} dòng khớp bộ lọc "${loc}"`);
  process.exit(0);
}
const count = (fn) => rows.filter(fn).length;
const users = new Set(rows.map((r) => r.user_id));
const byWay = {}; for (const r of rows) byWay[r.duong || '(không rõ)'] = (byWay[r.duong || '(không rõ)'] || 0) + 1;
console.log(`Nhật ký ${base}: ${files.length} tệp, ${rows.length} lượt hỏi, ${users.size} người.`);
console.log(`  không trả lời được: ${count(filters['khong-tra-loi'])} · báo vượt quyền: ${count(filters['vuot-quyen'])} · lỗi HTTP: ${count(filters.loi)} · câu trả lời bị ẩn (cấp 3+): ${count(filters.an)}`);
console.log('  theo đường trả lời:', Object.entries(byWay).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(' · '));
const top = {}; for (const r of rows.filter(filters['khong-tra-loi'])) { const k = r.cau_hoi.toLowerCase().replace(/\s+/g, ' ').trim(); top[k] = (top[k] || 0) + 1; }
const tops = Object.entries(top).sort((a, b) => b[1] - a[1]).slice(0, 10);
if (tops.length) console.log('  câu hay bị không trả lời:\n' + tops.map(([k, v]) => `    ${v}× ${k.slice(0, 120)}`).join('\n'));
