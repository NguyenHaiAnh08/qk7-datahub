'use strict';
// Màu cho thông báo ở cửa sổ dòng lệnh của backend. Chỉ tô khi in ra cửa sổ (TTY); chuyển ra tệp, hoặc đặt NO_COLOR, thì giữ nguyên chữ.
//   console.error  đỏ        (FATAL, SECURITY: đỏ đậm)
//   console.warn   vàng
//   console.log    mặc định; dòng có nhãn [PERF] xanh lơ, [DB] OK / "đã chạy" xanh lá, [FATAL]/[SECURITY] đỏ
// Chỉ đổi cách in, không đổi nội dung (nội dung ghi ra tệp nhật ký ở nơi khác không đi qua đây).
const util = require('node:util');

const SGR = { do: '91', doDam: '1;91', vang: '93', xanh: '92', lo: '96', mo: '90' };
const TAG_MAU = [
  [/^\[(?:FATAL|SECURITY|AI Security|CLOCK-AUTHORITY)\]/, SGR.doDam],
  [/^\[(?:PERF|Cache|WS)\]/, SGR.lo],
];
const OK_RE = /^\[DB\]\s*OK|đã chạy|ready|listening/i;

const reset = '\x1b[0m';

function pick(level, text) {
  if (level === 'error') return /^\[(?:FATAL|SECURITY)\]/.test(text) ? SGR.doDam : SGR.do;
  if (level === 'warn') return /^\[(?:FATAL|SECURITY)\]/.test(text) ? SGR.doDam : SGR.vang;
  for (const [re, code] of TAG_MAU) if (re.test(text)) return code;
  if (OK_RE.test(text)) return SGR.xanh;
  return null;
}

function install() {
  if (process.env.NO_COLOR || install.done) return false;
  const hook = (level, stream) => {
    if (!stream.isTTY) return;
    const orig = console[level].bind(console);
    console[level] = (...args) => {
      const text = util.format(...args);
      const code = pick(level, text);
      orig(code ? `\x1b[${code}m${text}${reset}` : text);
    };
  };
  hook('log', process.stdout); hook('info', process.stdout);
  hook('warn', process.stderr); hook('error', process.stderr);
  install.done = true;
  return true;
}

module.exports = { install, pick };
