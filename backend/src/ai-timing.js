// ============================================================
// ai-timing.js — Ghi thời gian trả lời của chat AI để biết câu loại nào chậm.
// Không ghi nội dung câu hỏi hay câu trả lời (có thể thuộc tài liệu mật); câu hỏi đã có trong nhật ký kiểm toán.
// ============================================================
const fs = require('fs');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');

const calls = new AsyncLocalStorage(); // các lượt gọi model của một câu hỏi

/**
 * Ghi một lượt gọi ra ngoài. data là phản hồi của Ollama (thời lượng tính bằng nano giây).
 * tunnel = thời gian chờ trừ thời gian Ollama xử lý (đường truyền, đường hầm); queue = chờ trong Ollama; load = nạp model; model = đọc và viết.
 */
function recordCall(kind, t0, data, error) {
  const list = calls.getStore();
  if (!list) return; // việc chạy nền, không thuộc câu hỏi nào
  const wall = Date.now() - t0;
  const ms = (n) => (Number.isFinite(n) ? Math.round(n / 1e6) : null);
  const total = ms(data?.total_duration), load = ms(data?.load_duration) || 0;
  const work = data?.eval_duration !== undefined ? (ms(data.prompt_eval_duration) || 0) + (ms(data.eval_duration) || 0) : null;
  list.push({
    kind, wall, error,
    tunnel: total === null ? null : Math.max(0, wall - total),
    queue: total === null || work === null ? null : Math.max(0, total - load - work),
    load: total === null ? null : load,
    model: total === null ? null : work ?? total - load,
  });
}

/** "tunnel_ms=.. queue_ms=.. load_ms=.. model_ms=.. [chat:1200 embed:25000/TimeoutError]" */
function callSummary(list) {
  if (!list.length) return 'khong-goi-model';
  const sum = (k) => list.reduce((a, c) => a + (c[k] || 0), 0);
  return `tunnel_ms=${sum('tunnel')} queue_ms=${sum('queue')} load_ms=${sum('load')} model_ms=${sum('model')} [${list.map((c) => `${c.kind}:${c.wall}${c.error ? `/${c.error}` : ''}`).join(' ')}]`;
}

const FILE = path.join(__dirname, '..', 'logs', 'thoi-gian-chat.log');
const MAX_BYTES = 2 * 1024 * 1024;

/** Gắn vào một response: khi trả xong thì thêm một dòng "thời điểm  mili-giây  mã HTTP  chế độ  cấp quyền". */
function logChatTime(res, clearance) {
  const started = Date.now();
  let mode = '-';
  let retrieval = '-';
  const list = [];
  calls.enterWith(list);
  const json = res.json.bind(res);
  res.json = (body) => {
    if (body && body.synthesis_mode) mode = body.synthesis_mode;
    if (body && body.retrieval_mode) retrieval = body.retrieval_mode;
    return json(body);
  };
  res.on('finish', () => {
    const line = `${new Date().toISOString()}\t${Date.now() - started}\t${res.statusCode}\t${mode}\tcap${clearance}\t${retrieval}\t${callSummary(list)}\n`;
    fs.mkdir(path.dirname(FILE), { recursive: true }, () => {
      fs.stat(FILE, (err, st) => {
        const write = () => fs.appendFile(FILE, line, () => {});
        if (!err && st.size > MAX_BYTES) fs.rename(FILE, `${FILE}.1`, write);
        else write();
      });
    });
  });
}

const DROP_FILE = path.join(__dirname, '..', 'logs', 'ly-do-loai.log');
/** Một dòng mỗi lượt kiểm câu trả lời: "thời điểm  số dòng giữ  số dòng loại  mã lý do". Chỉ ghi mã, không ghi nội dung. */
function logDrops({ lines = [], dropped = [] } = {}) {
  const line = `${new Date().toISOString()}\tgiu=${lines.length}\tbo=${dropped.length}\t${dropped.map((d) => d.why).join(',') || '-'}\n`;
  fs.mkdir(path.dirname(DROP_FILE), { recursive: true }, () => {
    fs.stat(DROP_FILE, (err, st) => {
      const write = () => fs.appendFile(DROP_FILE, line, () => {});
      if (!err && st.size > MAX_BYTES) fs.rename(DROP_FILE, `${DROP_FILE}.1`, write);
      else write();
    });
  });
}

module.exports = { logChatTime, recordCall, callSummary, logDrops };
