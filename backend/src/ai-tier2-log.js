// Nhật ký các câu hỏi mà đường đọc câu (tầng 1) không trả lời được, phải rơi xuống đọc cả văn bản / tìm ngữ nghĩa.
// Dùng để chấm tay mỗi tuần: thiếu nguồn (sửa cách chọn câu) hay suy luận sai (sửa prompt/model). Xem scripts/xuat-tang2.js.
// Không ghi người hỏi. Không ghi nội dung câu hỏi của văn bản cấp 3 trở lên.
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'logs', 'tang2.jsonl');
const MAX_BYTES = 2 * 1024 * 1024;

function record({ file_id, document_code, level, reason, sources, query }, file = FILE) {
  const row = {
    time: new Date().toISOString(), file_id, document_code, reason, sources,
    query: Number(level) >= 3 ? '(văn bản mật, không ghi)' : String(query || '').slice(0, 300),
  };
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file) && fs.statSync(file).size > MAX_BYTES) fs.renameSync(file, `${file}.cu`);
    fs.appendFileSync(file, `${JSON.stringify(row)}\n`);
  } catch (err) {
    console.warn('[AI chat] Không ghi được nhật ký tầng 2:', err.message);
  }
}

module.exports = { record, FILE };
