/**
 * Bộ giám sát dịch vụ QK7: chạy riêng với backend, 30 giây kiểm tra một lần.
 *
 *   Đã tắt (không còn tiến trình)          -> khởi động lại sau 1 phút (backend: khoảng 10 giây; treo: 1 phút)
 *   Bị đứng (không trả lời, CPU đứng yên)  -> sau 5 phút thì đóng rồi khởi động lại
 *   Đang bận (không trả lời, CPU vẫn chạy) -> để yên, quá 30 phút mới coi là đứng (backend: 5 phút)
 *
 * Tối đa 5 lần khởi động lại LIÊN TIẾP (không tính theo ngày), giãn dần; dịch vụ chạy lại được 5 phút là đếm lại từ 0.
 * Theo dõi: backend, OCR, OCR nâng cao, Chat AI, reranker, SQL Server (SQL cần cấp quyền một lần: setup\cai-quyen-sql.bat).
 * Chạy: scripts\giam-sat.bat (s.bat tự mở). Tạm ngưng can thiệp: tạo tệp backend\logs\giam-sat\tam-dung.
 */
require('./khong-dau');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const { execFile } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(ROOT, 'backend', 'logs', 'giam-sat');
const STATE_FILE = path.join(DIR, 'trang-thai.json');

const MIN = 60 * 1000;
const TICK_MS = 30 * 1000;
const DOWN_MS = 1 * MIN;          // tắt hẳn: chờ chừng này (tránh chen ngang lúc đang khởi động lại bằng tay)
const GRACE_MS = 5 * MIN;         // tiến trình mới chạy: cho thời gian nạp model
const HUNG_MS = 5 * MIN;          // không trả lời và CPU đứng yên
const BUSY_MAX_MS = 30 * MIN;     // không trả lời nhưng vẫn dùng CPU (dịch vụ OCR)
const STABLE_MS = 5 * MIN;        // trả lời được liên tục chừng này là đã cứu xong, đếm lại từ 0 (bật lên rồi sập ngay thì vẫn cộng dồn)
const DELAYS_MIN = [1, 2, 5, 10, 15];
const MAX_RESTARTS = DELAYS_MIN.length;
const CPU_SAMPLE_MS = 25 * 1000;  // so CPU cách nhau ít nhất chừng này (có lượt kiểm tra chen giữa mỗi 5 giây)
const BUSY_CPU_SECONDS = 2;       // CPU tăng quá chừng này giữa hai lần kiểm tra là đang làm việc

// Cùng tệp .env và thứ tự ưu tiên như backend (gốc dự án trước, rồi backend/.env)
const ENV = {};
for (const file of [path.join(ROOT, '.env'), path.join(ROOT, 'backend', '.env')]) {
  try {
    for (const row of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const found = /^\s*([A-Z_]+)\s*=\s*"?([^"#]*?)"?\s*(#.*)?$/.exec(row);
      if (found && ENV[found[1]] === undefined) ENV[found[1]] = found[2];
    }
  } catch { /* không có tệp này */ }
}
const DB_HOST = String(ENV.DB_SERVER || 'localhost').split('\\')[0].toLowerCase();
const DB_PORT = Number(ENV.DB_PORT) || 1433;
const DB_IS_LOCAL = ['localhost', '127.0.0.1', '.', '(local)', os.hostname().toLowerCase()].includes(DB_HOST);

// Reranker: tuỳ chọn. Chỉ theo dõi khi AI_RERANKER_ENABLED=1 và có model (cùng luật với s.bat): backend không gọi nó khi cờ tắt.
const RERANKER_DIR = process.env.RERANKER_MODEL_DIR || ENV.RERANKER_MODEL_DIR || path.join(ROOT, '..', 'models', 'bge-reranker-v2-m3-int8');
const RERANKER_OFF = !/^(1|true|on)$/i.test(process.env.AI_RERANKER_ENABLED || ENV.AI_RERANKER_ENABLED || '');

const SERVICES = [
  {
    name: 'backend', label: 'Backend', window: 'QK7 Backend', port: 8000, script: 'npm start',
    // Backend sập là web sập: bật lại gần như ngay; treo (còn tiến trình mà không trả lời) thì 1 phút
    downMs: 10 * 1000, hungMs: 60 * 1000, busyMax: 60 * 1000, graceMs: 90 * 1000, delays: [0.5, 0.5, 0.5, 0.5, 0.5],
    probe: ['https://127.0.0.1:8000/', 'http://127.0.0.1:8000/'],
    dir: 'backend', command: 'npm start', match: /node(\.exe)?"?\s.*\bserver\.js\b/i,
  },
  {
    name: 'ocr', label: 'OCR (8002)', window: 'QK7 OCR', port: 8002, script: 'start-ocr.bat', probe: ['http://127.0.0.1:8002/health'],
    dir: 'ocr-service', command: 'call .\\start-ocr.bat', match: /ocr-service[\\/].*\bmain\.py\b/i,
    env: { PORT_OCR: '8002', PORT: '8002', OCR_PORT: '8002' },
  },
  {
    name: 'ocr-nang-cao', label: 'OCR nâng cao (8003)', window: 'QK7 OCR nang cao', port: 8003, script: 'start.bat', probe: ['http://127.0.0.1:8003/health'],
    dir: 'ocr-nang-cao', command: 'call .\\start.bat', match: /python(\.exe)?"?\s+dich_vu\.py\b/i,
    optional: path.join(ROOT, 'ocr-nang-cao', 'venv', 'Scripts', 'python.exe'),
  },
  {
    // Chat AI (bộ phận khác phụ trách): chỉ gọi s.bat của họ và hỏi /ai/health, không đụng mã.
    // Ollama đang tính câu trả lời cũng là đang bận, và không bao giờ đóng Ollama.
    name: 'boxchat', label: 'Chat AI (8001)', window: 'QK7 AI', port: 8001, script: 's.bat', probe: ['http://127.0.0.1:8001/ai/health'],
    dir: 'boxchat', command: 'call .\\s.bat', match: null, killTree: false, busyWith: /^(ollama|llama)/i,
    optional: path.join(ROOT, 'boxchat', 's.bat'),
  },
  {
    name: 'reranker', label: 'Reranker (8004)', window: 'QK7 Reranker', port: 8004, script: 'start.bat', probe: ['http://127.0.0.1:8004/health'],
    dir: 'reranker-service', command: 'call .\\start.bat', match: /reranker-service[\\/]+server\.py/i,
    env: { RERANKER_MODEL_DIR: RERANKER_DIR }, off: RERANKER_OFF, optional: path.join(RERANKER_DIR, 'model.onnx'),
  },
  {
    // CSDL là dịch vụ Windows: bật/khởi động lại bằng lệnh dịch vụ, không bao giờ ép đóng tiến trình
    name: 'sql', label: 'SQL Server', winService: true,
    downMs: 10 * 1000, hungMs: 15 * 60 * 1000, delays: [0.5, 0.5, 0.5, 0.5, 0.5], // CSDL dừng là web dừng: bật lại ngay như backend
  },
];

// Màu theo loại thông báo (chỉ khi in ra cửa sổ dòng lệnh; chuyển ra tệp hoặc đặt NO_COLOR thì in chữ thường):
//   loi     đỏ đậm   sự cố nặng: dịch vụ hết lần thử, không bật lại được, không đóng được tiến trình
//   canhbao vàng     đang xử lý: khởi động lại, lỗi kiểm tra tạm thời (máy bận)
//   tot     xanh lá  bình thường: bộ giám sát chạy, đã giám sát SQL Server
//   tin     xanh lơ  thông tin khác
const MAU = { loi: '1;91', canhbao: '93', tot: '92', tin: '96' };
const COLOR = process.stdout.isTTY && !process.env.NO_COLOR;
const sgr = (code, text) => (COLOR ? `\x1b[${code}m${text}\x1b[0m` : text);
const log = (message, level = 'tin') => console.log(`${sgr('90', new Date().toLocaleString('vi-VN'))}  ${sgr(MAU[level] || MAU.tin, message)}`);

const memory = new Map(SERVICES.map((s) => [s.name, {
  failSince: null, idleSince: null, healthySince: null, cpu: null, cpuAt: 0, busy: true, count: 0, lastRestart: null, state: 'chay',
}]));
let history = [];

function loadState() {
  try {
    const saved = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    history = saved.history || [];
    for (const row of saved.services || []) {
      const m = memory.get(row.name);
      if (!m) continue;
      m.count = row.count || 0;
      m.lastRestart = row.last_restart || null;
    }
    sqlName = saved.sql_service || null;
  } catch { /* chạy lần đầu */ }
}

function saveState() {
  const body = {
    updated_at: new Date().toISOString(),
    paused: fs.existsSync(path.join(DIR, 'tam-dung')),
    max_restarts: MAX_RESTARTS,
    sql_service: sqlName,
    services: SERVICES.filter(installed).map((s) => {
      const m = memory.get(s.name);
      return { name: s.name, label: s.label, state: m.state, count: m.count, last_restart: m.lastRestart };
    }),
    history: history.slice(-50),
  };
  // ghi tệp tạm rồi đổi tên để backend không đọc phải tệp dở
  fs.writeFileSync(`${STATE_FILE}.tmp`, JSON.stringify(body));
  try { fs.renameSync(`${STATE_FILE}.tmp`, STATE_FILE); } catch { /* backend đang đọc, lượt sau ghi lại */ }
}

let sqlName = null;   // tên dịch vụ SQL của máy này, tự nhận ra (hoặc đặt SQL_SERVICE)
let sqlSaid = '';
const installed = (s) => (s.winService ? Boolean(sqlName) : !s.off && (!s.optional || fs.existsSync(s.optional)));

function probeOne(url) {
  return new Promise((resolve) => {
    const lib = url.startsWith('https') ? https : http;
    // chứng chỉ nội bộ, chỉ gọi chính máy này
    const req = lib.get(url, { timeout: 10000, rejectUnauthorized: false }, (res) => {
      res.resume();
      resolve(res.statusCode < 500);
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
  });
}

async function probe(service) {
  for (const url of service.probe) {
    if (await probeOne(url)) return true;
  }
  return false;
}

/** Danh sách tiến trình và cổng đang nghe, lấy một lần cho cả lượt. */
function snapshot() {
  const script = `$ErrorActionPreference='SilentlyContinue';
$p = Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ id=$_.ProcessId; parent=$_.ParentProcessId; name=$_.Name; cmd=($_.CommandLine -replace '[\\x00-\\x1f]',' ');
  cpu=[double]($_.KernelModeTime + $_.UserModeTime)/1e7; born= if($_.CreationDate){([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds()}else{0} } };
$q = Get-CimInstance Win32_Service -Filter "Name='MSSQLSERVER' OR Name LIKE 'MSSQL$%'" | ForEach-Object { [pscustomobject]@{ name=$_.Name; state=$_.State; id=$_.ProcessId } };
@{ processes=@($p); sqls=@($q) } | ConvertTo-Json -Depth 3 -Compress`;
  const wanted = new Set([...SERVICES.map((s) => s.port).filter(Boolean), DB_PORT]);
  const powershell = new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
      { maxBuffer: 20 * 1024 * 1024, timeout: 120000, windowsHide: true },
      (err, out) => {
        if (err) return reject(err);
        // Ký tự điều khiển lọt vào chuỗi (dòng lệnh của một tiến trình lạ) làm JSON.parse hỏng cả lượt: đổi thành khoảng trắng,
        // dòng xuống/tab nằm ngoài chuỗi vẫn là khoảng trắng hợp lệ nên không ảnh hưởng gì
        try { resolve(JSON.parse(String(out).replace(/[\u0000-\u001f]/g, ' '))); } catch (e) { reject(e); }
      });
  });
  // Cổng đang nghe lấy bằng netstat: nhanh và nhẹ kể cả khi CPU kín (Get-NetTCPConnection từng mất hơn 80 giây lúc máy nghẽn)
  const netstat = new Promise((resolve, reject) => {
    execFile('netstat.exe', ['-ano', '-p', 'TCP'], { maxBuffer: 20 * 1024 * 1024, timeout: 30000, windowsHide: true },
      (err, out) => (err ? reject(err) : resolve(parseListeners(out, wanted))));
  });
  return Promise.all([powershell, netstat]).then(([snap, listeners]) => ({ ...snap, listeners }));
}

/** Dòng netstat: "TCP 0.0.0.0:8000 0.0.0.0:0 LISTENING 1234". Ổ cắm đang nghe có địa chỉ xa là cổng 0 (không phụ thuộc ngôn ngữ). */
function parseListeners(out, wanted) {
  const seen = new Set(), list = [];
  for (const line of String(out).split(/\r?\n/)) {
    const c = line.trim().split(/\s+/);
    if (c.length < 5 || c[0].toUpperCase() !== 'TCP' || !/:0$/.test(c[2])) continue;
    const port = Number(c[1].slice(c[1].lastIndexOf(':') + 1)), id = Number(c[c.length - 1]);
    if (!wanted.has(port) || !id || seen.has(port + ':' + id)) continue;
    seen.add(port + ':' + id); list.push({ port, id });
  }
  return list;
}

/**
 * Tiến trình của một dịch vụ: đang nghe cổng của nó, khớp dòng lệnh, hoặc chạy trong cửa sổ của nó (đang khởi động,
 * bị đứng), cùng các tiến trình con. Cửa sổ chỉ còn trơ lại (conhost) và Ollama không tính.
 */
function processesOf(service, snap) {
  const skip = (p) => /^(conhost\.exe|ollama|llama)/i.test(p.name);
  const ids = new Set(snap.listeners.filter((l) => l.port === service.port).map((l) => l.id));
  const windows = new Set(windowsOf(service, snap).map((p) => p.id));
  for (const p of snap.processes) {
    const matched = service.match && /^(node|python|pythonw)\.exe$/i.test(p.name) && service.match.test(p.cmd || '');
    if (matched || (windows.has(p.parent) && !skip(p))) ids.add(p.id);
  }
  for (let grew = true; grew;) {
    grew = false;
    for (const p of snap.processes) {
      if (ids.has(p.parent) && !ids.has(p.id) && !skip(p)) { ids.add(p.id); grew = true; }
    }
  }
  ids.delete(process.pid);
  return snap.processes.filter((p) => ids.has(p.id));
}

const kill = (pid, tree) => new Promise((resolve) => execFile('taskkill', ['/PID', String(pid), ...(tree ? ['/T'] : []), '/F'], { windowsHide: true }, () => resolve()));

/**
 * Dịch vụ SQL của CSDL mà backend đang dùng. Một bản cài thì lấy bản đó; nhiều bản thì lấy bản đang giữ cổng DB_PORT,
 * lúc nó đã dừng thì nhớ tên lần trước. Không chắc thì không đụng, tránh khởi động lại nhầm CSDL khác.
 */
function pickSql(snap) {
  const found = snap.sqls || [];
  const wanted = process.env.SQL_SERVICE || ENV.SQL_SERVICE;
  let name = null;
  let why = '';
  if (!DB_IS_LOCAL) why = `CSDL ở máy khác (${DB_HOST}), không giám sát SQL tại đây`;
  else if (wanted) name = found.some((q) => q.name === wanted) ? wanted : null;
  else {
    const owner = new Set(snap.listeners.filter((l) => l.port === DB_PORT).map((l) => l.id));
    name = found.find((q) => owner.has(q.id))?.name
      || (found.some((q) => q.name === sqlName) ? sqlName : null)
      || (found.length === 1 ? found[0].name : null);
  }
  if (!name && !why) {
    why = found.length
      ? `Không rõ dịch vụ SQL nào giữ CSDL (${found.map((q) => q.name).join(', ')}). Đặt SQL_SERVICE trong backend\\.env`
      : 'Máy này không có dịch vụ SQL Server';
  }
  const say = name ? `Giám sát SQL Server: dịch vụ ${name}, cổng ${DB_PORT}` : why;
  if (say !== sqlSaid) log(say, name ? 'tot' : 'canhbao');
  sqlSaid = say;
  sqlName = name;
  snap.sql = found.find((q) => q.name === name)?.state || null;
}

/** SQL có trả lời không. "Login failed" nghĩa là máy chủ CSDL vẫn đáp; máy không có sqlcmd thì chỉ thử cổng. */
const probeSql = () => new Promise((resolve) => {
  execFile('sqlcmd', ['-E', '-C', '-S', `tcp:127.0.0.1,${DB_PORT}`, '-l', '8', '-t', '8', '-b', '-Q', 'SELECT 1'], { timeout: 20000, windowsHide: true },
    (err, out, errOut) => {
      if (err && err.code === 'ENOENT') return listening(DB_PORT).then(resolve);
      resolve(!err || /login failed/i.test(`${out}${errOut}`));
    });
});

/** Bật hoặc khởi động lại dịch vụ SQL Server. Trả chuỗi lỗi, rỗng nếu được. */
const controlSql = (name, verb) => new Promise((resolve) => {
  const script = `$ErrorActionPreference='Stop'; try { ${verb === 'start' ? `Start-Service -Name '${name}'` : `Restart-Service -Name '${name}' -Force`} } catch { Write-Output $_.Exception.Message; exit 1 }`;
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 5 * 60000, windowsHide: true },
    (err, out) => resolve(err ? String(out || err.message).trim().slice(0, 200) : ''));
});

function start(service) {
  // Mở cửa sổ riêng giống s.bat: thấy được dịch vụ đang làm gì, và đóng bộ giám sát thì dịch vụ vẫn chạy
  const quote = (text) => `'${String(text).replace(/'/g, "''")}'`;
  const line = `/k "title ${service.window} && cd /d "${path.join(ROOT, service.dir)}" && ${service.command}"`;
  const script = `Start-Process cmd.exe -ArgumentList ${quote(line)}`;
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
    { env: { ...process.env, ...service.env }, timeout: 60000, windowsHide: true },
    (err) => { if (err) log(`${service.label}: không chạy được lệnh khởi động: ${err.message}`, 'loi'); });
}

/**
 * Mọi cửa sổ cmd được mở để chạy dịch vụ này (bởi s.bat hoặc bộ giám sát), kể cả cửa sổ đã chết chỉ còn trơ lại.
 * Đúng thư mục và đúng lệnh khởi động mới đóng, không đụng cửa sổ người dùng mở làm việc khác.
 */
function windowsOf(service, snap) {
  const own = new RegExp(`[\\\\/]${service.dir}(?![\\w-])`, 'i');
  return snap.processes.filter((p) => p.name.toLowerCase() === 'cmd.exe' && /\s\/k\s/i.test(p.cmd || '')
    && own.test(p.cmd) && p.cmd.includes(service.script));
}

async function restart(service, m, procs, snap, reason) {
  const delays = service.delays || DELAYS_MIN;
  if (m.count >= MAX_RESTARTS) {
    if (m.state !== 'bo-cuoc') {
      history.push({ at: new Date().toISOString(), service: service.label, event: `Dừng thử sau ${MAX_RESTARTS} lần (${reason}), cần người xử lý` });
      log(`${service.label}: đã khởi động lại ${MAX_RESTARTS} lần vẫn ${reason}, dừng thử`, 'loi');
    }
    m.state = 'bo-cuoc';
    return;
  }
  const now = Date.now();
  if (m.count && m.lastRestart && now - Date.parse(m.lastRestart.at) < delays[m.count] * MIN) return;
  log(`${service.label}: ${reason}, khởi động lại (lần ${m.count + 1}/${MAX_RESTARTS})`, 'canhbao');
  if (service.winService) {
    const failed = await controlSql(sqlName, snap.sql === 'Stopped' ? 'start' : 'restart');
    const when = new Date().toISOString();
    m.count += 1;
    m.lastRestart = { at: when, reason: failed ? 'không bật lại được' : reason };
    m.failSince = m.idleSince = m.cpu = null;
    m.state = failed ? 'tat' : 'dang-khoi-dong';
    history.push({ at: when, service: service.label, event: failed
      ? `Không bật lại được (${failed}). Nếu là thiếu quyền: chạy setup\\cai-quyen-sql.bat một lần`
      : `Khởi động lại lần ${m.count}: ${reason}` });
    if (failed) log(`${service.label}: không bật lại được: ${failed}`, 'loi');
    return;
  }
  const old = [...windowsOf(service, snap), ...procs];
  for (const p of old) await kill(p.id, service.killTree !== false);
  // Phải chết hẳn mới mở cái mới, không thì cái mới không chiếm được cổng
  const alive = old.length ? new Set((await snapshot()).processes.map((p) => `${p.id}:${p.born}`)) : new Set();
  const stuck = procs.filter((p) => alive.has(`${p.id}:${p.born}`));
  const at = new Date().toISOString();
  if (stuck.length) {
    m.count += 1;
    m.lastRestart = { at, reason: 'không đóng được tiến trình cũ' };
    const ids = stuck.map((p) => p.id).join(', ');
    history.push({ at, service: service.label, event: `Không đóng được tiến trình cũ (PID ${ids}), chưa mở lại. Cần đóng bằng quyền Administrator` });
    log(`${service.label}: không đóng được tiến trình ${ids}, chưa mở lại`, 'loi');
    return;
  }
  start(service);
  m.count += 1;
  m.lastRestart = { at, reason };
  m.failSince = m.idleSince = m.cpu = null;
  m.state = 'dang-khoi-dong';
  history.push({ at, service: service.label, event: `Khởi động lại lần ${m.count}: ${reason}` });
}

async function check(service, snap, paused) {
  const m = memory.get(service.name);
  const retry = path.join(DIR, `thu-lai-${service.name}`);
  if (fs.existsSync(retry)) {
    fs.rmSync(retry, { force: true });
    m.count = 0;
    m.lastRestart = null;
    m.state = 'tat';
    history.push({ at: new Date().toISOString(), service: service.label, event: 'Quản trị viên bấm Thử lại' });
  }

  const now = Date.now();
  if (await (service.winService ? probeSql() : probe(service))) {
    m.failSince = m.idleSince = m.cpu = null;
    m.healthySince = m.healthySince || now;
    if (m.count && now - m.healthySince >= STABLE_MS) m.count = 0;
    m.state = 'chay';
    return;
  }
  m.healthySince = null;
  m.failSince = m.failSince || now;
  const procs = service.winService
    ? snap.processes.filter((p) => (snap.sqls || []).some((q) => q.name === sqlName && q.id === p.id))
    : processesOf(service, snap);
  const helpers = service.busyWith ? snap.processes.filter((p) => service.busyWith.test(p.name)) : [];
  const cpu = [...procs, ...helpers].reduce((sum, p) => sum + (p.cpu || 0), 0);
  if (m.cpu === null || now - m.cpuAt >= CPU_SAMPLE_MS) {
    m.busy = m.cpu === null || cpu - m.cpu > BUSY_CPU_SECONDS; // lần đo đầu chưa có gì để so: chưa coi là đứng
    m.cpu = cpu;
    m.cpuAt = now;
  }
  m.idleSince = !procs.length || m.busy ? null : m.idleSince || now;
  const idleFor = m.idleSince ? now - m.idleSince : 0;
  const hungMs = service.hungMs || HUNG_MS;
  const graceMs = service.graceMs || GRACE_MS;

  let reason = null;
  if (service.winService) {
    // CSDL đang phục hồi sau sự cố có thể lâu và ít tốn CPU: còn chạy thì chờ rất lâu mới can thiệp
    if (snap.sql === 'Stopped') {
      if (m.state !== 'bo-cuoc') m.state = 'tat';
      if (now - m.failSince >= service.downMs) reason = 'đã tắt';
    } else {
      if (m.state !== 'bo-cuoc') m.state = snap.sql === 'Running' ? 'khong-phan-hoi' : 'dang-khoi-dong';
      if (idleFor >= hungMs && now - m.failSince >= hungMs) reason = 'bị đứng';
    }
  } else if (!procs.length) {
    if (m.state !== 'bo-cuoc') m.state = 'tat';
    if (now - m.failSince >= (service.downMs ?? DOWN_MS)) reason = 'đã tắt';
  } else if (now - Math.max(...procs.map((p) => p.born || 0)) < graceMs) {
    // đang nạp model thì CPU vẫn chạy; CPU đứng yên suốt cũng là đứng, không đợi hết thời gian khởi động rồi mới tính
    m.state = 'dang-khoi-dong';
    if (idleFor >= Math.max(hungMs, graceMs)) reason = 'bị đứng lúc khởi động';
  } else if (m.busy) {
    m.state = 'dang-ban';
    if (now - m.failSince >= (service.busyMax || BUSY_MAX_MS)) reason = 'đứng quá lâu';
  } else {
    if (m.state !== 'bo-cuoc') m.state = 'khong-phan-hoi';
    if (idleFor >= hungMs) reason = 'bị đứng';
  }
  if (reason && !paused) await restart(service, m, procs, snap, reason);
}

/** Cổng còn nghe không (rất nhẹ, hỏi được vài giây một lần). */
const listening = (port) => new Promise((resolve) => {
  const socket = net.connect({ port, host: '127.0.0.1', timeout: 3000 });
  const done = (ok) => { socket.destroy(); resolve(ok); };
  socket.once('connect', () => done(true));
  socket.once('timeout', () => done(false));
  socket.once('error', () => done(false));
});

let running = false;
async function tick() {
  if (running) return;
  running = true;
  try {
    const snap = await snapshot();
    const paused = fs.existsSync(path.join(DIR, 'tam-dung'));
    pickSql(snap);
    for (const service of SERVICES.filter(installed)) await check(service, snap, paused);
    saveState();
  } catch (err) {
    log(`Lỗi khi kiểm tra: ${err.message}`, 'canhbao');
  } finally {
    running = false;
  }
}

fs.mkdirSync(DIR, { recursive: true });
// Chỉ cho một bộ giám sát chạy: giữ cổng 8099 trên chính máy này
const lock = net.createServer();
lock.once('error', () => { console.log('Bộ giám sát đã chạy rồi, không mở thêm.'); process.exit(0); });
lock.listen(8099, '127.0.0.1', () => {
  loadState();
  log(`Bộ giám sát chạy. Theo dõi: ${SERVICES.map((s) => s.label).join(', ')}`, 'tot');
  tick();
  setInterval(tick, TICK_MS);
  // Backend và CSDL không đợi lượt 30 giây: cổng đóng là kiểm tra ngay
  setInterval(async () => { if (!(await listening(8000)) || (sqlName && !(await listening(DB_PORT)))) tick(); }, 5000);
});
