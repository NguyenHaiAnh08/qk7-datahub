// Gom nhật ký câu hỏi chat chưa trả lời được. Chạy: node scripts/cau-hoi-chua-tra-loi.js [thư mục nhật ký]
// Mặc định đọc cùng thư mục mà backend ghi (QK7_QUESTION_LOG_DIR, hoặc qk7-nhat-ky-chat cạnh dự án, hoặc backend/logs).
const { readRecords, summarize, resolveLogDir, REASONS } = require('../backend/src/ai-unanswered');

const dir = process.argv[2] || resolveLogDir();
if (!dir) { console.error('Không tìm thấy thư mục nhật ký.'); process.exit(1); }
const rows = readRecords(dir);
const groups = summarize(rows);
console.log(`Thư mục: ${dir}`);
console.log(`Tổng ${rows.length} lượt, ${groups.length} câu khác nhau.\n`);
const byReason = {};
for (const r of rows) byReason[r.reason] = (byReason[r.reason] || 0) + 1;
for (const [k, n] of Object.entries(byReason).sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)}  ${k}: ${REASONS[k] || ''}`);
console.log('\nCâu hỏi (nhiều lần trước):');
for (const g of groups) {
  console.log(`- (${g.count}x) ${g.q}\n    lý do: ${[...g.reasons].join(', ')} | nhánh: ${[...g.branches].join(', ') || '?'} | ${g.ctx ? 'đang hỏi về văn bản' : 'hỏi chung'} | gần nhất ${g.last.slice(0, 16).replace('T', ' ')}`);
}
