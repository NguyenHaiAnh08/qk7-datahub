// Trợ lý s0n9 (nhánh s0n9, ứng dụng riêng) như một lựa chọn trong s.bat.
// Mã nằm ở thư mục cạnh dự án để dùng chung ..\models và ..\tools; trong dự án có lối tắt s0n9\.
//   node scripts/s0n9.js cai | chay | dung
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const APP = path.join(ROOT, '..', 'qk7-datahub-s0n9');
const MODELS = path.join(ROOT, '..', 'models');
const TOOLS = path.join(ROOT, '..', 'tools');
const PORT = 8501;
const PY = path.join(APP, '.venv', 'Scripts', 'python.exe');
const LLAMA_TAG = 'b13708';
const HF = 'https://huggingface.co';

// [tệp đích, địa chỉ tải]
const FILES = [
  [path.join(MODELS, 'gguf', 'qwen3.5-4b-Q4_K_M.gguf'), `${HF}/unsloth/Qwen3.5-4B-GGUF/resolve/main/Qwen3.5-4B-Q4_K_M.gguf`],
  [path.join(MODELS, 'Qwen3-Embedding-0.6B-GGUF', 'qwen3-embedding-0.6b-Q8_0.gguf'),
    `${HF}/Qwen/Qwen3-Embedding-0.6B-GGUF/resolve/main/Qwen3-Embedding-0.6B-Q8_0.gguf`],
  ...['config.json', 'generation_config.json', 'model.safetensors', 'phrase_rules.json', 'phrase_rules.py',
    'special_tokens_map.json', 'spiece.model', 'tokenizer.json', 'tokenizer_config.json']
    .map((f) => [path.join(MODELS, 'protonx-tc-v1.4', f), `${HF}/protonx-models/protonx-tc-v1.4/resolve/main/${f}`]),
];

function run(command, args, cwd = ROOT) {
  const r = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`${path.basename(command)} lỗi (mã ${r.status})`);
}

/** Tải vào tệp .part rồi mới đổi tên, để lần tải dở không bị coi là đã có. */
function download(url, file) {
  if (fs.existsSync(file)) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  console.log(`\n  Tải ${path.basename(file)}`);
  run('curl.exe', ['-fL', '--retry', '5', '-C', '-', '-o', `${file}.part`, url]);
  fs.renameSync(`${file}.part`, file);
}

function cai() {
  if (!fs.existsSync(APP)) {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: ROOT, encoding: 'utf8' }).trim();
    run('git', ['clone', '--branch', 's0n9', '--single-branch', url, APP]);
  }
  const link = path.join(ROOT, 's0n9');
  if (!fs.existsSync(link)) fs.symlinkSync(APP, link, 'junction');

  if (!fs.existsSync(PY)) run('py', ['-3.13', '-m', 'venv', '.venv'], APP);
  for (const req of ['requirements/requirements.txt', 'Luong1_Nap_Tai_Lieu/requirements.txt',
    'Luong2_Truy_Van/requirements.txt', 'requirements/requirements-docling-optional.txt']) {
    run(PY, ['-m', 'pip', 'install', '-q', '-r', req], APP);
  }

  const server = path.join(TOOLS, 'llama.cpp', 'llama-server.exe');
  if (!fs.existsSync(server)) {
    const zip = path.join(TOOLS, 'llama.cpp', 'llama.zip');
    download(`https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_TAG}/llama-${LLAMA_TAG}-bin-win-cpu-x64.zip`, zip);
    run('tar.exe', ['-xf', zip, '-C', path.dirname(zip)]);
    fs.rmSync(zip);
  }
  for (const [file, url] of FILES) download(url, file);
  if (!fs.existsSync(path.join(TOOLS, 'tesseract', 'tesseract.exe'))) {
    console.log('\n  Thiếu Tesseract: chép bản cài sẵn vào ' + path.join(TOOLS, 'tesseract'));
  }
  // Lần đầu: chọn sẵn model 4B của s0n9. Để "Tự động" thì nó lấy tệp .gguf nhỏ nhất trong ..\models (Qwen 2.5 3B).
  const settings = path.join(APP, 'data', 'settings.json');
  if (!fs.existsSync(settings)) {
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    fs.writeFileSync(settings, JSON.stringify({ llama_model: 'qwen3.5/4b' }));
  }
  console.log('\n  Đã cài xong s0n9.');
}

function chay() {
  if (!fs.existsSync(PY)) { console.log('  Chưa cài s0n9. Chọn "Cài hoặc cập nhật" trước.'); return; }
  // Cửa sổ riêng: đóng cửa sổ đó là tắt ứng dụng
  spawnSync('cmd.exe', ['/d', '/c', `start "QK7 s0n9" /d "${APP}" cmd /k ".venv\\Scripts\\python.exe app.py --browser --port ${PORT}"`],
    { stdio: 'inherit', windowsVerbatimArguments: true });
  console.log(`  Đang mở s0n9 ở cổng ${PORT}. Địa chỉ in trong cửa sổ "QK7 s0n9".`);
}

function dung() {
  // Dừng tiến trình đang nghe cổng 8501 cùng các tiến trình con (kể cả llama-server của nó)
  const script = `
$all = @(Get-CimInstance Win32_Process)
function Stop-Family($id) {
  $p = $all | Where-Object { $_.ProcessId -eq $id }
  if (-not $p) { return }
  $all | Where-Object { $_.ParentProcessId -eq $id -and $_.CreationDate -ge $p.CreationDate } | ForEach-Object { Stop-Family $_.ProcessId }
  Stop-Process -Id $id -Force -ErrorAction SilentlyContinue
}
Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Family $_.OwningProcess }
`;
  spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: 'inherit' });
}

module.exports = { cai, chay, dung, PORT };

if (require.main === module) {
  const action = { cai, chay, dung }[String(process.argv[2] || '').toLowerCase()];
  if (!action) console.log('Cách dùng: node scripts/s0n9.js cai | chay | dung');
  else {
    try { action(); } catch (e) { console.log(`\n  ${e.message}`); process.exit(1); }
  }
}
