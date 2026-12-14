// backend/src/lecture-sandbox.js — Chạy gói bài giảng (HTML5/SCORM/ActivePresenter) ở một cổng riêng.
//
// Gói bài giảng là mã JavaScript do người dùng tải lên. Nếu phát cùng địa chỉ với hệ thống thì mã đó đọc được
// mã đăng nhập của người đang xem. Phát ở cổng khác, trình duyệt coi là trang khác nên không đọc được.
//  - Khung bài giảng không nhận mã đăng nhập, chỉ nhận một "vé" mở đúng một gói, hết hạn sau vài giờ.
//  - Trang chính và gói trao đổi bằng postMessage, qua đoạn cầu nối lecture-bridge.js.
const express = require('express');
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');

const PORT = parseInt(process.env.LECTURE_CONTENT_PORT || '8443', 10);
const TTL_MS = 6 * 60 * 60 * 1000; // dài hơn ca dạy tối đa (5 tiếng)
const BRIDGE_FILE = path.join(__dirname, 'lecture-bridge.js');
const BRIDGE_URL = '/_cau-noi.js';

// Vé chỉ nằm trong bộ nhớ: không lộ đường dẫn máy chủ, khởi động lại là hết hiệu lực
const tickets = new Map(); // mã vé -> { root, key, expires }

function issueTicket({ root, userId }) {
  const now = Date.now();
  const key = `${userId}|${root}`;
  for (const [id, t] of tickets) {
    if (t.expires < now) tickets.delete(id);
    else if (t.key === key && t.expires - now > TTL_MS / 2) return id; // đổi chế độ trình chiếu thì dùng lại vé
  }
  const id = crypto.randomBytes(24).toString('base64url');
  tickets.set(id, { root, key, expires: now + TTL_MS });
  return id;
}

const HOST_RX = /^(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+)(:\d+)?$/;
const hostOf = (req) => HOST_RX.exec(req.headers.host || '')?.[1] || null;

/** Địa chỉ phát gói, ứng với tên máy chủ mà trình duyệt đang dùng (để khai trong CSP của trang chính). */
function contentOrigin(req, scheme) {
  const host = hostOf(req);
  return host ? `${scheme}://${host}:${PORT}` : null;
}

/** Trang chính từ chối mọi yêu cầu do mã trong gói bài giảng gửi sang. */
function blockContentOrigin(req, res, next) {
  const origin = req.headers.origin;
  if (origin && origin !== 'null') {
    try {
      if (new URL(origin).port === String(PORT)) return res.status(403).json({ error: 'Không được phép' });
    } catch { /* Origin lạ: để CORS xử lý */ }
  }
  return next();
}

function setContentHeaders(req, res) {
  const host = hostOf(req);
  res.setHeader('Content-Security-Policy', [
    "default-src 'self' blob: data:",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: data:",
    "style-src 'self' 'unsafe-inline' blob: data:",
    "img-src 'self' blob: data:",
    "media-src 'self' blob: data:",
    "font-src 'self' blob: data:",
    "connect-src 'self' blob: data:", // không cho gửi dữ liệu ra máy khác
    "form-action 'self'",
    `frame-ancestors 'self'${host ? ` https://${host}:* http://${host}:* https://${host}` : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
  ].join('; '));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer'); // vé nằm trên đường dẫn, không để lộ qua Referer
  res.setHeader('Cache-Control', 'private, max-age=300');
}

function createContentApp() {
  const app = express();
  app.disable('x-powered-by');
  try { app.use(require('compression')()); } catch { /* chưa cài thì thôi */ }
  app.use((req, res, next) => { setContentHeaders(req, res); next(); });

  app.get(BRIDGE_URL, (req, res) => res.type('application/javascript').sendFile(BRIDGE_FILE));

  app.get('/bai/:ticket/*path', (req, res) => {
    const ticket = tickets.get(req.params.ticket);
    if (!ticket || ticket.expires < Date.now()) {
      return res.status(403).type('text/plain; charset=utf-8').send('Phiên xem bài giảng đã hết. Hãy mở lại bài.');
    }
    const rel = [].concat(req.params.path).join('/').replace(/\\/g, '/');
    const abs = path.resolve(ticket.root, rel);
    const inside = (p) => p.startsWith(ticket.root + path.sep);
    const missing = () => res.status(404).type('text/plain; charset=utf-8').send('Không tìm thấy tệp trong gói');
    if (!inside(abs)) return missing();
    return fs.realpath(abs, (err, real) => {
      if (err || !inside(real) || !fs.statSync(real).isFile()) return missing();
      if (/\.html?$/i.test(real)) {
        // Cầu nối phải chạy TRƯỚC mã của gói, vì gói SCORM tìm API ngay khi nạp
        const tag = `<script src="${BRIDGE_URL}"></script>`;
        const html = fs.readFileSync(real, 'utf8');
        const out = /<head(\s[^>]*)?>/i.test(html) ? html.replace(/<head(\s[^>]*)?>/i, (m) => `${m}\n${tag}`) : `${tag}\n${html}`;
        res.setHeader('Cache-Control', 'no-cache');
        return res.type('text/html; charset=utf-8').send(out);
      }
      return res.sendFile(path.relative(ticket.root, abs), { root: ticket.root, dotfiles: 'deny', cacheControl: false },
        (e) => { if (e && !res.headersSent) missing(); });
    });
  });

  app.use((req, res) => res.status(404).end());
  return app;
}

/** Mở cổng phát gói bài giảng, cùng chứng chỉ với trang chính. */
function startContentServer(tlsOptions) {
  const app = createContentApp();
  const server = tlsOptions ? https.createServer(tlsOptions, app) : http.createServer(app);
  server.on('error', (err) => console.error(`[bài giảng] Không mở được cổng ${PORT} (${err.code}); gói HTML5/SCORM sẽ không xem được.`));
  server.listen(PORT, () => console.log(`[bài giảng] Gói HTML5/SCORM phát riêng ở cổng ${PORT}.`));
  return server;
}

module.exports = { PORT, issueTicket, contentOrigin, blockContentOrigin, startContentServer, createContentApp };
