// Bảng điều khiển một cửa sổ (s.bat). Chỉ gọi lại các script đã có.
//   s.bat            mở bảng chọn (chỉ khởi động khi chọn 1)
//   s.bat start      khởi động thẳng, không hỏi
//   s.bat stop       dừng tất cả dịch vụ
//   s.bat status     xem tình trạng
//   s.bat s0n9       mở trợ lý s0n9 (ứng dụng riêng, cổng 8501)
'use strict';

require('./khong-dau');
const s0n9 = require('./s0n9');
const fs = require('fs');
const net = require('net');
const path = require('path');
const readline = require('readline');
const { spawnSync, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

const SERVICES = [
  ['Bộ giám sát', 8099],
  ['Web / Backend', 8000],
  ['Chat AI', 8001],
  ['OCR', 8002],
  ['OCR nâng cao', 8003],
  ['Reranker', 8004],
  ['SQL Server', 1433],
  ['Ollama', 11434],
  ['Trợ lý s0n9', s0n9.PORT],
];

const envFile = path.join(ROOT, 'backend', '.env');
const mode = () => {
  try {
    const v = (fs.readFileSync(envFile, 'utf8').match(/^APP_MODE=([^\r\n]*)/m) || [])[1];
    return ['dev', 'development'].includes(String(v || '').trim().toLowerCase()) ? 'DEV (thử nghiệm)' : 'DEPLOY (chạy thật)';
  } catch { return 'chưa có backend/.env'; }
};

const card = () => {
  try {
    return execFileSync('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader'],
      { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n')[0];
  } catch { return 'không có card NVIDIA'; }
};

const listening = (port) => new Promise((resolve) => {
  const s = net.connect({ host: '127.0.0.1', port });
  const done = (v) => { s.destroy(); resolve(v); };
  s.setTimeout(800, () => done(false));
  s.on('connect', () => done(true));
  s.on('error', () => done(false));
});

async function status() {
  const up = await Promise.all(SERVICES.map(([, p]) => listening(p)));
  console.log('');
  SERVICES.forEach(([name, port], i) => console.log(`  ${up[i] ? '[chạy]' : '[tắt] '}  ${name.padEnd(16)} :${port}`));
  return up;
}

/** Chạy một tệp .bat hoặc script ngay trong cửa sổ này. */
function run(command, args = [], cwd = ROOT) {
  const r = command.endsWith('.bat')
    ? spawnSync('cmd.exe', ['/d', '/c', command, ...args], { cwd, stdio: 'inherit' })
    : spawnSync(command, args, { cwd, stdio: 'inherit', shell: command === 'npm' });
  if (r.status) console.log(`\n  (kết thúc với mã lỗi ${r.status})`);
}
const bat = (rel, ...args) => run(path.join(ROOT, rel), args, path.dirname(path.join(ROOT, rel)));
const node = (rel, ...args) => run(process.execPath, [path.join(ROOT, rel), ...args]);

function stopAll() {
  // Tắt bộ giám sát TRƯỚC, nếu không nó bật lại các dịch vụ vừa dừng. Không đụng Ollama, SQL Server, DNS.
  const script = `
$root = [regex]::Escape($env:QK7_ROOT)
$all = @(Get-CimInstance Win32_Process)
# Đóng tiến trình cùng mọi tiến trình con, kể cả con chưa mở cổng (đang nạp model). Chừa Ollama.
function Stop-Family($id) {
  $p = $all | Where-Object { $_.ProcessId -eq $id }
  if (-not $p -or $p.Name -match '^(ollama|llama)') { return }
  $all | Where-Object { $_.ParentProcessId -eq $id -and $_.CreationDate -ge $p.CreationDate } | ForEach-Object { Stop-Family $_.ProcessId }
  Stop-Process -Id $id -Force -ErrorAction SilentlyContinue
}
$cmds = @($all | Where-Object { $_.Name -eq 'cmd.exe' })
$cmds | Where-Object { $_.CommandLine -match 'giam-sat\\.bat' } | ForEach-Object { Stop-Family $_.ProcessId }
Get-NetTCPConnection -LocalPort 8099 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Family $_.OwningProcess }
# Chụp lại sau khi bộ giám sát đã tắt, để thấy cả dịch vụ nó vừa kịp bật
Start-Sleep -Seconds 2
$all = @(Get-CimInstance Win32_Process)
$all | Where-Object { $_.Name -eq 'cmd.exe' -and $_.CommandLine -match "(title QK7 |cd /d \`"?$root\\\\(backend|boxchat|ocr-service|ocr-nang-cao|reranker-service))" } |
  ForEach-Object { Stop-Family $_.ProcessId }
Get-NetTCPConnection -LocalPort 8000, 8001, 8002, 8003, 8004 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Family $_.OwningProcess }
`;
  spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
    { stdio: 'inherit', env: { ...process.env, QK7_ROOT: ROOT } });
}

function ask(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const finish = (a) => { rl.close(); resolve(String(a).trim()); };
    rl.on('SIGINT', () => finish('0'));
    rl.question(question, finish);
  });
}
const sure = async (what) => (await ask(`  ${what} (g = đồng ý, Enter = thôi): `)).toLowerCase() === 'g';

async function start(skipAsk) {
  if (!skipAsk && await listening(8000) && !(await sure('Máy chủ đang chạy. Tắt và khởi động lại?'))) return;
  bat('scripts/s.bat');
}

async function tools() {
  console.log(`
  1. Cấp quyền cho bộ giám sát bật/dừng SQL Server (hỏi quyền Administrator)
  2. Cập nhật cấu hình khi máy chủ đổi IP (hỏi quyền Administrator)
  3. Báo cáo hiệu năng
  4. Mở bộ giám sát (khi lỡ đóng)
  Enter = quay lại`);
  const a = await ask('  Chọn: ');
  if (a === '1') bat('setup/cai-quyen-sql.bat');
  else if (a === '2') {
    const ip = await ask('  IP hiện tại của máy chủ (Enter = tự dò): ');
    if (ip && !net.isIPv4(ip)) console.log('  IP không hợp lệ.');
    else bat('scripts/doi-ip.bat', ...(ip ? [ip] : []));
  } else if (a === '3') node('scripts/perf-report.js');
  else if (a === '4') spawnSync('cmd.exe', ['/d', '/c', 'start "QK7 Giam sat" cmd /c scripts\\giam-sat.bat'], { cwd: ROOT, stdio: 'inherit', windowsVerbatimArguments: true });
}

async function gpu() {
  console.log(`
  Card hiện tại: ${card()}
  1. Cài thư viện GPU (card GTX 10xx đến RTX 40xx)
  2. Cài thư viện GPU (card Blackwell / RTX 50xx)
  3. Quay về chỉ dùng CPU
  Enter = quay lại`);
  const arg = { 1: 'cu126', 2: 'cu128', 3: 'cpu' }[await ask('  Chọn: ')];
  if (!arg) return;
  if (await listening(8003)) { console.log('  Phải dừng dịch vụ trước (mục 2).'); return; }
  bat('setup/cai-gpu.bat', arg);
}

async function s0n9Menu() {
  console.log(`
  Trợ lý s0n9: ứng dụng riêng, không dùng tài khoản và cấp mật của DataHub.
  1. Mở s0n9 (cổng ${s0n9.PORT})
  2. Dừng s0n9
  3. Cài hoặc cập nhật (tải phần còn thiếu, cần mạng)
  Enter = quay lại`);
  const a = await ask('  Chọn: ');
  if (a === '1') {
    if (await listening(8001) && !(await sure('Chat AI của DataHub đang chạy, máy ít RAM có thể đuối. Vẫn mở s0n9?'))) return;
    s0n9.chay();
  } else if (a === '2') s0n9.dung();
  else if (a === '3') node('scripts/s0n9.js', 'cai');
}

const ACTIONS = {
  1: () => start(false),
  2: async () => { if (await sure('Dừng tất cả dịch vụ? Người đang dùng sẽ bị ngắt.')) { stopAll(); s0n9.dung(); await status(); } },
  3: () => status(),
  4: async () => { node('scripts/chuyen-che-do.js'); },
  5: async () => { if (await sure('Chạy trình cài đặt toàn bộ?')) bat('setup/setup.bat'); },
  6: gpu,
  7: async () => {
    if (!(await sure('Build lại giao diện và thêm chỉ mục cơ sở dữ liệu?'))) return;
    run('npm', ['run', 'build']);
    node('scripts/them-chi-muc.js');
  },
  8: tools,
  9: s0n9Menu,
};

async function menu() {
  for (;;) {
    console.log(`
==========================================================
  QK7 DataHub       Chế độ: ${mode()}
  Card: ${card()}
==========================================================
  1. Khởi động máy chủ
  2. Dừng tất cả dịch vụ
  3. Tình trạng dịch vụ

  4. Đổi chế độ: dev / deploy
  5. Cài đặt máy mới
  6. Card đồ họa cho OCR
  7. Cập nhật: build giao diện, chỉ mục cơ sở dữ liệu
  8. Công cụ: quyền SQL, cấu hình theo IP, hiệu năng, giám sát
  9. Trợ lý s0n9 (ứng dụng riêng)

  0. Thoát (dịch vụ đang chạy vẫn chạy)`);
    const a = await ask('  Chọn: ');
    if (a === '0') return;
    if (ACTIONS[a]) await ACTIONS[a]();
  }
}

(async () => {
  const cmd = (process.argv[2] || '').toLowerCase();
  if (cmd === 'start') await start(true);
  else if (cmd === 'stop') { stopAll(); s0n9.dung(); await status(); }
  else if (cmd === 's0n9') s0n9.chay();
  else if (cmd === 'status') await status();
  else if (cmd) console.log('Cách dùng: s.bat [start | stop | status | s0n9]');
  else await menu();
  process.exit(0);
})();
