#!/usr/bin/env node
// ============================================================
// gen-be-map.js — Sinh "Bản đồ mã nguồn BE" từ chính mã (không cần cập nhật tay)
//
// Chạy:   node scripts/gen-be-map.js
// Ra:     docs/guides/BE_CODE_MAP.md
//
// Không cần cài thêm thư viện. Chỉ đọc mã trong backend/, không chạm CSDL, không chạy server.
// Bản đồ là tra cứu nhanh, KHÔNG thay cho việc đọc mã. Cách trích dựa trên mẫu chữ (regex), nên:
//  - route viết dạng lạ (đường dẫn nằm dòng khác, dùng biến, regex) sẽ KHÔNG hiện; số dòng như vậy được báo ở cuối.
//  - "Bảng đụng tới" lấy theo tên viết hoa sau FROM/JOIN/INTO/UPDATE trong khoảng mã của route; có thể thiếu hoặc thừa.
// ============================================================
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const BE = path.join(ROOT, 'backend');
const OUT = path.join(ROOT, 'docs', 'guides', 'BE_CODE_MAP.md');

const rel = (p) => path.relative(BE, p).replace(/\\/g, '/');
const files = [
  path.join(BE, 'server.js'),
  path.join(BE, 'pdf-parser.js'),
  ...fs.readdirSync(path.join(BE, 'src')).filter((f) => f.endsWith('.js')).sort().map((f) => path.join(BE, 'src', f)),
];

// 1) Tìm tiền tố khi server.js gắn router: app.use('/api/xxx', ... require('./src/yyy') ...)
const serverText = fs.readFileSync(path.join(BE, 'server.js'), 'utf8');
const mounts = {};
for (const m of serverText.matchAll(/app\.use\(\s*'([^']+)'[^;]*?require\('\.\/src\/([\w-]+)'\)/g)) {
  (mounts[`src/${m[2]}.js`] = mounts[`src/${m[2]}.js`] || []).push(m[1]);
}

const ROUTE_RE = /^\s*(app|router)\.(get|post|put|delete|patch|all)\(\s*(['"`])([^'"`]+)\3/;
const ANY_ROUTE_RE = /^\s*(app|router)\.(get|post|put|delete|patch|all)\(/;
const GUARD_RE = /\b(requireAuth|requirePermission|requireAnyPermission|requireAdmin\w*|require[A-Z]\w+|\w*Limiter|\w*[Uu]pload\w*)\b(\([^)]*\))?/g;
const TABLE_RE = /\b(?:FROM|JOIN|INTO|UPDATE)\s+\[?([A-Z][A-Z0-9_]{2,})\]?/g;
const SKIP_TABLE = new Set(['SELECT', 'WHERE', 'ORDER', 'GROUP', 'VALUES', 'SET', 'THE', 'NULL', 'TOP', 'DISTINCT', 'AND']);

function headerPurpose(text) {
  // Chú thích mô tả ở đầu tệp (trước dòng mã đầu tiên). Bỏ dòng gạch ====, dòng chỉ có tên tệp.
  const out = [];
  let inBlock = false;
  for (const l of text.split(/\r?\n/).slice(0, 25)) {
    if (!l.trim() || /^\s*['"]use strict['"];?\s*$/.test(l)) continue;
    let body;
    if (inBlock) {
      if (/\*\//.test(l)) inBlock = false;
      body = l.replace(/\*\/.*$/, '').replace(/^\s*\*+\s?/, '');
    } else {
      const m = /^\s*(?:\/\/|(\/\*+))\s?(.*)$/.exec(l);
      if (!m) break; // gặp dòng mã đầu tiên thì dừng
      if (m[1] && !/\*\//.test(l)) inBlock = true;
      body = m[2].replace(/\*\/\s*$/, '');
    }
    const t = body.replace(/[=─═\-*\/]{4,}/g, '').trim();
    if (!t || /^(src\/)?[\w.\-/]+\.js$/.test(t)) continue;
    out.push(t.replace(/^(?:src\/)?[\w.\-]+\.js\s*[—–-]\s*/, ''));
    if (out.length >= 2) break;
  }
  const joined = out.join(' ');
  return joined.length > 170 ? joined.slice(0, 167).trimEnd() + '...' : joined;
}

const sections = [];
let totalRoutes = 0;
let unmatchedAll = 0;
const rows = [];
for (const file of files) {
  const text = fs.readFileSync(file, 'utf8');
  const lines = text.split(/\r?\n/);
  const r = rel(file);
  const prefixes = mounts[r] || [''];
  const prefix = prefixes[0];
  const routes = [];
  let unmatched = 0;
  lines.forEach((line, i) => {
    const m = ROUTE_RE.exec(line);
    if (m) routes.push({ line: i + 1, verb: m[2].toUpperCase(), p: m[4] });
    else if (ANY_ROUTE_RE.test(line)) unmatched++;
  });
  routes.forEach((rt, k) => {
    const endLine = k + 1 < routes.length ? routes[k + 1].line - 1 : lines.length;
    const block = lines.slice(rt.line - 1, endLine).join('\n');
    // Phần khai báo (trước chữ "async" hoặc "=>" đầu tiên) chứa các lớp gác
    const decl = block.slice(0, Math.max(0, block.search(/async\s*\(|\(req\b|=>/)) || 300);
    const guards = [...new Set([...decl.matchAll(GUARD_RE)].map((g) => g[0].replace(/\s+/g, ' ')))];
    const tables = [...new Set([...block.matchAll(TABLE_RE)].map((t) => t[1]))].filter((t) => !SKIP_TABLE.has(t)).sort();
    rt.guards = guards; rt.tables = tables;
    rt.len = endLine - rt.line + 1;
  });
  totalRoutes += routes.length;
  unmatchedAll += unmatched;
  rows.push({ r, lines: lines.length, purpose: headerPurpose(text), prefix, routes, unmatched });
}

const md = [];
const w = (s = '') => md.push(s);
w('# Bản đồ mã nguồn BE (sinh tự động)');
w();
w('> **Tệp này do `scripts/gen-be-map.js` sinh ra. Đừng sửa tay: chạy lại `node scripts/gen-be-map.js` để cập nhật.**');
w('> Đây là tra cứu nhanh "tệp nào, endpoint nào, quyền gì, đụng bảng nào", không thay cho việc đọc mã.');
w('> Cột "Quyền/lớp gác" lấy từ các hàm `require…`/`…Limiter` ghi cạnh route. Route không có lớp gác riêng vẫn có thể được bảo vệ bởi lớp chung ở `server.js` (xem mục 3).');
w();
w(`Số tệp: ${rows.length} · Số route trích được: ${totalRoutes}` + (unmatchedAll ? ` · Dòng có route nhưng viết dạng lạ, không trích được: ${unmatchedAll}` : ''));
w();
w('## 1. Danh sách tệp');
w();
w('| Tệp | Dòng | Route | Mô tả (từ chú thích đầu tệp) |');
w('|---|---:|---:|---|');
for (const f of rows) w(`| \`${f.r}\` | ${f.lines} | ${f.routes.length || ''} | ${f.purpose.replace(/\|/g, '\\|') || '_(chưa có mô tả)_'} |`);
w();
w('## 2. Endpoint theo tệp');
w();
for (const f of rows) {
  if (!f.routes.length) continue;
  w(`### \`${f.r}\`${f.prefix ? ` (gắn dưới \`${f.prefix}\`)` : ''}`);
  w();
  w('| Method | Đường dẫn | Dòng | Dài | Quyền/lớp gác | Bảng đụng tới |');
  w('|---|---|---:|---:|---|---|');
  for (const rt of f.routes) {
    const full = (f.prefix + rt.p).replace(/\/\//g, '/');
    w(`| ${rt.verb} | \`${full}\` | ${rt.line} | ${rt.len} | ${rt.guards.map((g) => `\`${g}\``).join(' ') || ''} | ${rt.tables.join(', ')} |`);
  }
  w();
}
w('## 3. Lớp gác chung (áp cho mọi route, nằm ở `server.js`)');
w();
const common = [];
serverText.split(/\r?\n/).forEach((l, i) => {
  const m = /^\s*app\.use\(\s*(['"`])(\/[^'"`]*)\1\s*,\s*([^)]*)/.exec(l);
  if (m && /Limiter|requireAuth|xacThucPhien|approvalInterceptor|security|helmet|cors/i.test(l)) common.push(`- \`server.js:${i + 1}\` · \`${m[2]}\` · ${m[3].trim().slice(0, 90)}`);
  else if (/^\s*app\.use\(\s*(?:async\s+)?function\s+(\w+)/.test(l) || /^\s*app\.use\(\s*'\/api'\s*,\s*async\s+function\s+(\w+)/.test(l)) {
    const n = /function\s+(\w+)/.exec(l); common.push(`- \`server.js:${i + 1}\` · \`/api\` · hàm \`${n ? n[1] : '?'}\``);
  }
});
common.slice(0, 40).forEach((c) => w(c));
w();
w('## 4. Cách đọc nhanh');
w();
w('- Đăng nhập, phiên, vân tay, xem/tải file, tải lên: nằm trong `server.js` (tìm theo đường dẫn ở mục 2).');
w('- Quản trị, phân quyền, duyệt: `src/admin-routes.js`, `src/approval-workflow.js`.');
w('- Bài giảng/lớp học: `src/lecture-routes.js`, `src/lecture-extended-routes.js`, `src/scorm-package-routes.js`.');
w('- Thư viện số: `src/library-routes.js`. Hỏi đáp AI: `src/ai-routes.js`. Đọc ngầm OCR: `src/ocr-queue.js`.');
w('- Tên bảng CSDL: xem `backend/migrations/` và `docs/architecture/SYSTEM_ARCHITECTURE.md` mục 6.');
w();
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, md.join('\n'), 'utf8');
console.log(`Đã ghi ${path.relative(ROOT, OUT)}: ${rows.length} tệp, ${totalRoutes} route (${unmatchedAll} dòng route dạng lạ).`);
