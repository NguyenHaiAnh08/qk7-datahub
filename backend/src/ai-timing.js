// ============================================================
// ai-timing.js — Ghi thời gian trả lời của chat AI để biết câu loại nào chậm.
// Không ghi nội dung câu hỏi hay câu trả lời (có thể thuộc tài liệu mật); câu hỏi đã có trong nhật ký kiểm toán.
// ============================================================
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'logs', 'thoi-gian-chat.log');
const MAX_BYTES = 2 * 1024 * 1024;

/** Gắn vào một response: khi trả xong thì thêm một dòng "thời điểm  mili-giây  mã HTTP  chế độ  cấp quyền". */
function logChatTime(res, clearance) {
  const started = Date.now();
  let mode = '-';
  const json = res.json.bind(res);
  res.json = (body) => {
    if (body && body.synthesis_mode) mode = body.synthesis_mode;
    return json(body);
  };
  res.on('finish', () => {
    const line = `${new Date().toISOString()}\t${Date.now() - started}\t${res.statusCode}\t${mode}\tcap${clearance}\n`;
    fs.mkdir(path.dirname(FILE), { recursive: true }, () => {
      fs.stat(FILE, (err, st) => {
        const write = () => fs.appendFile(FILE, line, () => {});
        if (!err && st.size > MAX_BYTES) fs.rename(FILE, `${FILE}.1`, write);
        else write();
      });
    });
  });
}

module.exports = { logChatTime };
