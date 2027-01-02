// Xuất các câu rơi xuống tầng 2 gần nhất để chấm tay (cột "loại lỗi": 1 = thiếu nguồn, 2 = đủ nguồn mà trả lời sai).
//   node scripts/xuat-tang2.js [--n 20] > cham.md
const fs = require('fs');
const path = require('path');
const at = process.argv.indexOf('--n');
const n = at > 0 ? Number(process.argv[at + 1]) || 20 : 20;
const file = path.join(__dirname, '..', 'backend', 'logs', 'tang2.jsonl');
if (!fs.existsSync(file)) { console.log('Chưa có nhật ký tầng 2.'); process.exit(0); }
const rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
console.log('| Thời điểm | Văn bản | Lý do | Câu hỏi | Câu nguồn (sent_no) | Loại lỗi |\n|---|---|---|---|---|---|');
for (const r of rows.slice(-n)) console.log(`| ${r.time.slice(0, 16)} | ${r.document_code} | ${r.reason} | ${String(r.query).replace(/\|/g, '/')} | ${(r.sources || []).join(' ')} | |`);
