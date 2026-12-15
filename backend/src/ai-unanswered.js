// ============================================================
// ai-unanswered.js — Ghi lại câu hỏi mà chat không trả lời được, để người quản trị gom lại, thiết kế câu mẫu và bổ sung dần.
//
// Thiết kế để dùng ở bất kỳ đâu: đổi nhánh git, chạy bản sao, máy chủ tạm đều ghi về CÙNG MỘT thư mục.
//   1. Biến môi trường QK7_QUESTION_LOG_DIR (nếu đặt)
//   2. Thư mục "qk7-nhat-ky-chat" nằm cạnh thư mục dự án (ngoài mã nguồn nên không bị đổi nhánh làm mất)
//   3. backend/logs (dự phòng khi hai nơi trên không ghi được)
// Mỗi dòng là một bản ghi JSON (tệp cau-hoi-chua-tra-loi.jsonl) nên nhiều tiến trình cùng ghi không làm hỏng nhau.
// Không ghi người hỏi, không ghi tên văn bản. Ghi nhật ký lỗi không bao giờ được làm hỏng câu trả lời.
// ============================================================
const fs = require('fs');
const os = require('os');
const path = require('path');
const { foldText } = require('./doc-code');

const FILE_NAME = 'cau-hoi-chua-tra-loi.jsonl';
const MAX_BYTES = 2 * 1024 * 1024; // quá mức này thì đổi tên thành .cu.jsonl và ghi tệp mới
const MAX_QUESTION = 200;

// Lý do chưa trả lời; chữ này hiển thị trong báo cáo
const REASONS = {
  'khong-khop-y': 'Có văn bản đang nói tới nhưng không khớp ý hỏi nào và không có đoạn đủ sát',
  'ai-khong-co-cau-tra-loi': 'AI trả lời "không có trong văn bản"',
  'ai-qua-han': 'AI chạy quá thời gian chờ',
  'ai-tat-hoac-loi': 'AI tắt hoặc lỗi, chỉ có tra cứu cơ sở dữ liệu',
  'ai-bi-bo-trich-dan': 'Câu trả lời AI bị bỏ vì trích dẫn không khớp cơ sở dữ liệu',
  'khong-tim-thay': 'Tra cứu cơ sở dữ liệu không ra văn bản nào',
};

const repoRoot = () => path.resolve(__dirname, '..', '..');

/** Thư mục ghi đầu tiên dùng được theo thứ tự ưu tiên ở đầu tệp. */
function resolveLogDir(env = process.env) {
  const candidates = [
    env.QK7_QUESTION_LOG_DIR,
    path.join(path.dirname(repoRoot()), 'qk7-nhat-ky-chat'),
    path.join(__dirname, '..', 'logs'),
  ].filter(Boolean);
  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.accessSync(dir, fs.constants.W_OK);
      return dir;
    } catch { /* thử nơi kế tiếp */ }
  }
  return null;
}

/** Tên nhánh git của bản đang chạy, đọc từ .git/HEAD; không có git thì "?". */
function currentBranch() {
  try {
    const head = fs.readFileSync(path.join(repoRoot(), '.git', 'HEAD'), 'utf8').trim();
    return head.startsWith('ref:') ? head.replace(/^ref:\s*refs\/heads\//, '') : head.slice(0, 8);
  } catch { return '?'; }
}

/** Chuẩn hoá để gom các câu giống nhau: bỏ dấu, chữ thường, bỏ dấu câu. */
const normalize = (text) => foldText(String(text || '')).replace(/[^a-z0-9]+/g, ' ').trim();

function createUnansweredLog({ dir = resolveLogDir(), branch = currentBranch(), host = os.hostname() } = {}) {
  const file = dir ? path.join(dir, FILE_NAME) : null;
  const seen = new Set(); // mỗi câu một lần mỗi lần chạy, tránh ghi lặp khi người dùng hỏi đi hỏi lại

  /** @param reason một khoá trong REASONS; @param extra {ctx:boolean, mode:string, ms:number} */
  function note(reason, question, extra = {}) {
    if (!file) return false;
    const q = String(question || '').replace(/\s+/g, ' ').trim().slice(0, MAX_QUESTION);
    const key = `${reason}|${normalize(q)}`;
    if (!q || seen.has(key)) return false;
    seen.add(key);
    try {
      if (fs.existsSync(file) && fs.statSync(file).size > MAX_BYTES) fs.renameSync(file, file.replace(/\.jsonl$/, '.cu.jsonl'));
      const record = { t: new Date().toISOString(), reason, q, branch, host, ...extra };
      fs.appendFileSync(file, `${JSON.stringify(record)}\n`);
      return true;
    } catch { return false; /* không để lỗi ghi nhật ký làm hỏng câu trả lời */ }
  }

  return { note, file, dir };
}

/** Đọc các tệp nhật ký trong thư mục. @returns {object[]} bản ghi, cũ trước mới sau */
function readRecords(dir) {
  const rows = [];
  for (const name of [FILE_NAME.replace(/\.jsonl$/, '.cu.jsonl'), FILE_NAME]) {
    let text = '';
    try { text = fs.readFileSync(path.join(dir, name), 'utf8'); } catch { continue; }
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try { rows.push(JSON.parse(line)); } catch { /* bỏ dòng hỏng */ }
    }
  }
  return rows;
}

/** Gom các câu giống nhau: đếm số lần, các lý do, các nhánh. Câu xuất hiện nhiều nhất xếp trước. */
function summarize(rows) {
  const groups = new Map();
  for (const r of rows) {
    const key = normalize(r.q);
    if (!key) continue;
    const g = groups.get(key) || { q: r.q, count: 0, reasons: new Set(), branches: new Set(), first: r.t, last: r.t, ctx: false };
    g.count += 1;
    g.reasons.add(r.reason);
    if (r.branch) g.branches.add(r.branch);
    if (r.t < g.first) g.first = r.t;
    if (r.t > g.last) { g.last = r.t; g.q = r.q; }
    if (r.ctx) g.ctx = true;
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || (a.last < b.last ? 1 : -1));
}

module.exports = { createUnansweredLog, readRecords, summarize, resolveLogDir, currentBranch, normalize, REASONS, FILE_NAME };
