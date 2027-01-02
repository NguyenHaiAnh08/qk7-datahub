// ============================================================
// server.js — QK7 DataHub Gateway v4.1
// Permission-Based RBAC + Session Management + Soft Delete
// ============================================================
require('./src/console-mau').install(); // màu cho thông báo ở cửa sổ dòng lệnh (chỉ khi là TTY)
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');
const multer = require('multer');
const crypto = require('crypto');
const bcrypt = require('./src/bcrypt-lib');
const jwt = require('jsonwebtoken');
const helmet = require('helmet');
const swaggerUi = require('swagger-ui-express');
const swaggerSpec = require('./swagger');
const { parseDocumentPdf, extractTextFromDigitalPdf, extractMetadata } = require('./pdf-parser');
const { scanForForm, buildReview, buildTimeNotice, codeNameMismatch } = require('./src/form-scan');
const ocrQueue = require('./src/ocr-queue');
// pdf-router.js và pdfWatermarkServer.js là module tiện ích độc lập
const { getAuthoritativeServerTime, detectOsClockTamper, syncFromDatabase } = require('./src/clock-authority');
const { sql, getPool, closePool, testConnection } = require('./src/db');
const createApprovalWorkflow = require('./src/approval-workflow');
const { getAutoRequiredPermission } = require('./src/route-permissions');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { createSecurityHeadersMiddleware } = require('./src/security-headers');
const { handleCaPortalRequest, handleDohRequest } = require('./src/ca-portal');
const {
  createLibraryRouter, isLibraryId, enrichLibraryProposals, applyLibraryProposal,
} = require('./src/library-routes');
const lifecycle = require('./src/document-lifecycle');
const { maskErrorBody, publicMessageForHandler } = require('./src/error-mask');

require('dotenv').config({
  path: [path.join(__dirname, '..', '..', '.env'), path.join(__dirname, '..', '.env'), path.join(__dirname, '.env')],
});

const {
  setupFingerprintWS, requestScan, requestEnroll,
  getScanMisses, getEnrollProgress, isAgentOnline, listAgents,
} = require('./src/fingerprint-ws');

const {
  getUserUnitScope, getSubtreeUnits, getUnitWithInheritedUnits, getRootUnitId,
  resolveUserUnitId, resolveUserRoles,
} = require('./src/unit-scope');

const {
  startMonthlyArchiveScheduler,
  archiveMonthlyLogs,
  getArchiveStats,
} = require('./src/audit-log-cleaner');

const app = express();
app.set('trust proxy', process.env.TRUST_PROXY || 'loopback');

const PORT = process.env.PORT || 8000;
const ROOT_DIR = __dirname;
const PDF_ROOT = path.join(ROOT_DIR, 'uploads');
const publicDir = path.join(ROOT_DIR, 'public');

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32) {
  console.error('[FATAL] JWT_SECRET chưa set hoặc < 32 ký tự. Dừng server.');
  process.exit(1);
}
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '8h';
const FINGERPRINT_TOKEN_EXPIRES_IN = process.env.FINGERPRINT_TOKEN_EXPIRES_IN || '5m';
const { unlockTokenTerms } = require('./src/ai-guard');
const BRIDGE_TOKEN = process.env.BRIDGE_TOKEN;
if (!BRIDGE_TOKEN || BRIDGE_TOKEN.length < 32) {
  console.error('[FATAL] BRIDGE_TOKEN chưa set hoặc < 32 ký tự. Dừng server.');
  process.exit(1);
}

// ✅ CẤU HÌNH BẢO MẬT ADMIN (2FA)
const PROTECTED_ADMIN_USER_ID = process.env.PROTECTED_ADMIN_USER_ID || 'USR-001';
const ADMIN_ALLOWED_IP = (process.env.ADMIN_ALLOWED_IP || '')
  .split(',').map((s) => s.trim()).filter(Boolean);
if (ADMIN_ALLOWED_IP.length === 0) {
  console.error('[FATAL] ADMIN_ALLOWED_IP chưa set. Tài khoản USR-001 sẽ không được bảo vệ bằng IP whitelist.');
  process.exit(1);
}

const FP_ENC_KEY = process.env.FP_ENC_KEY
  ? crypto.scryptSync(process.env.FP_ENC_KEY, 'qk7-fp-salt', 32)
  : null;
if (!FP_ENC_KEY) {
  console.error('[FATAL] FP_ENC_KEY chưa set. Không thể khởi động vì template vân tay sẽ không được mã hóa.');
  process.exit(1);
}

const USE_HTTPS = (process.env.USE_HTTPS || 'false').toLowerCase() === 'true';

// ✅ Cookie Secure flag phải khớp protocol thực tế:
// - HTTPS (kể cả TLS terminate ở reverse proxy) → secure=true
// - HTTP                                         → secure=false
// Nếu để secure=true trên HTTP, browser sẽ KHÔNG set cookie → dead code.
// Nếu để secure=false trên HTTP, cookie truyền cleartext → chấp nhận được
// trong LAN nội bộ nhưng phải cảnh báo rõ ràng.
const COOKIE_SECURE = USE_HTTPS;
if (!COOKIE_SECURE) {
  console.warn(
    '[SECURITY] ⚠️  Server HTTP: cookie qk7_session/token sẽ được set với secure=false ' +
    '(truyền cleartext trên LAN). Khuyến nghị bật USE_HTTPS=true (kể cả khi TLS terminate ở nginx/Caddy). ' +
    'Nếu không, client nên ưu tiên Bearer token từ sessionStorage thay vì dựa vào cookie.'
  );
}

const SSL_KEY_PATH = process.env.SSL_KEY_PATH
  ? path.resolve(__dirname, process.env.SSL_KEY_PATH)
  : path.join(__dirname, 'certs', 'private-key.pem');
const SSL_CERT_PATH = process.env.SSL_CERT_PATH
  ? path.resolve(__dirname, process.env.SSL_CERT_PATH)
  : path.join(__dirname, 'certs', 'cert.pem');

const LOCKOUT_MAX_ATTEMPTS = parseInt(process.env.LOCKOUT_MAX_ATTEMPTS || '6', 10);
const LOCKOUT_WINDOW_MINUTES = parseInt(process.env.LOCKOUT_WINDOW_MINUTES || '15', 10);
const IPBLOCK_MAX_ATTEMPTS = parseInt(process.env.IPBLOCK_MAX_ATTEMPTS || '6', 10);
const IPBLOCK_WRONG_PASSWORD_MAX_ATTEMPTS = parseInt(process.env.IPBLOCK_WRONG_PASSWORD_MAX_ATTEMPTS || '15', 10);
const IPBLOCK_WINDOW_MINUTES = parseInt(process.env.IPBLOCK_WINDOW_MINUTES || '15', 10);
const IPBLOCK_DURATION_MINUTES = parseInt(process.env.IPBLOCK_DURATION_MINUTES || '30', 10);

if (!process.env.JWT_SECRET) console.warn('[SECURITY] ⚠️  JWT_SECRET chưa set');
if (!BRIDGE_TOKEN || BRIDGE_TOKEN.length < 16) console.warn('[SECURITY] ⚠️  BRIDGE_TOKEN thiếu');
if (!FP_ENC_KEY) console.warn('[SECURITY] ⚠️  FP_ENC_KEY chưa set');

// ═══════════════════════════════════════════════════════════════
// ADMIN 2FA OPAQUE TICKET (chống forge JWT)
// ═══════════════════════════════════════════════════════════════
const {
  issueTicket: issueAdmin2FATicket,
  consumeTicket: consumeAdmin2FATicket,
  validateTicket: validateAdmin2FATicket,
  markTicketUsed: markAdmin2FATicketUsed,
  recordFailedScan: recordFailedAdmin2FAScan,
  cleanupExpiredTickets: cleanupAdmin2FATickets,
  getRecentFailures: getAdmin2FAFailures,
  TICKET_TTL_SECONDS: ADMIN_2FA_TTL_SECONDS,
} = require('./src/admin-2fa-ticket');

// ═══════════════════════════════════════════════════════════════
// SECURITY MIDDLEWARE
// ═══════════════════════════════════════════════════════════════
// Đo thời gian và tài nguyên từng bước (log [SLOW], tổng kết định kỳ, bảng đo hiệu năng của Admin).
// Đặt trước mọi lớp xử lý khác để lớp nào cũng được đo.
const lectureSandbox = require('./src/lecture-sandbox');
const perfTiming = require('./src/perf-timing');
const perfTrace = require('./src/perf-trace');
app.use(perfTiming.middleware());
perfTiming.startSummary();
// [FIX CWE-1021 / CWE-79 / FINDINGS #5-#36] Middleware bảo mật tập trung (HSTS, CSP Nonce, Permissions-Policy, COOP, CORP)
app.use(createSecurityHeadersMiddleware());
// Nén gzip/deflate cho phản hồi text (JS/CSS/HTML/JSON...): giảm mạnh băng thông khi nhiều người tải cùng lúc.
// KHÔNG nén: yêu cầu Range (video/PDF tải từng phần, mã 206), event-stream, hoặc đã có Content-Encoding;
// file PDF/ảnh/video/zip vốn đã nén nên thư viện tự bỏ qua. Tắt bằng COMPRESSION=false.
if (process.env.COMPRESSION !== 'false') {
  try {
    const compression = require('compression');
    app.use(compression({
      threshold: 2048, // phản hồi nhỏ hơn 2KB: tiết kiệm băng thông không đáng so với CPU nén
      filter: (req, res) => {
        if (req.headers.range || res.statusCode === 206) return false;
        const type = String(res.getHeader('Content-Type') || '');
        if (type.includes('text/event-stream')) return false;
        return compression.filter(req, res);
      },
    }));
  } catch (e) {
    console.warn('[COMPRESSION] ⚠️ Thư viện compression chưa được cài đặt (chạy npm install trong backend/), bỏ qua nén HTTP:', e.message);
  }
}
// [FIX CWE-942] Whitelist Origin CORS - Khong dung wildcard cho API van ban quan su
const defaultCorsOrigins = [
  'http://localhost:5173',
  'http://localhost:8000',
  `https://localhost:${PORT}`,
  'https://localhost',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:8000',
  `https://127.0.0.1:${PORT}`,
  'https://127.0.0.1',
];
if (process.env.SERVER_IP) {
  defaultCorsOrigins.push(`http://${process.env.SERVER_IP}:5173`);
  defaultCorsOrigins.push(`http://${process.env.SERVER_IP}:8000`);
  defaultCorsOrigins.push(`https://${process.env.SERVER_IP}:${PORT}`);
  defaultCorsOrigins.push(`https://${process.env.SERVER_IP}`);
}
if (process.env.SERVER_DOMAIN) {
  defaultCorsOrigins.push(`https://${process.env.SERVER_DOMAIN}`);
  defaultCorsOrigins.push(`https://${process.env.SERVER_DOMAIN}:${PORT}`);
  defaultCorsOrigins.push(`http://${process.env.SERVER_DOMAIN}`);
  defaultCorsOrigins.push(`http://${process.env.SERVER_DOMAIN}:${PORT}`);
}
const envCorsOrigins = (process.env.CORS_ALLOWED_ORIGINS || '')
  .split(',')
  .map(o => o.trim())
  .filter(Boolean);
const allowedCorsOrigins = Array.from(new Set([...defaultCorsOrigins, ...envCorsOrigins]));

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedCorsOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(null, false);
  },
  credentials: true,
  exposedHeaders: ['X-Server-Time', 'X-Trace-Id', 'X-Clock-Timestamp', 'Content-Disposition', 'X-Perf-Id'],
}));
app.use(lectureSandbox.blockContentOrigin); // mã trong gói bài giảng không được gọi API
app.use(express.json({ limit: '2mb' }));
// Không trả đường dẫn tệp trên máy chủ cho trình duyệt: gỡ mọi khoá đường dẫn khỏi phản hồi JSON (src/redact-paths.js)
app.use(require('./src/redact-paths').redactJsonPaths);
app.disable('x-powered-by');

app.use(function chuanHoaPhanHoi(req, res, next) {
  const origJson = res.json.bind(res);
  res.json = (data) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    // Phản hồi 5xx: che thông báo lỗi nội bộ (tên bảng, đường dẫn...), chi tiết thật ghi nhật ký kèm mã sự cố
    return origJson(maskErrorBody(req, res.statusCode, data));
  };
  const origSend = res.send.bind(res);
  res.send = (data) => {
    if (typeof data === 'string' && !res.getHeader('Content-Type')) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
    }
    return origSend(data);
  };
  next();
});

// ═══════════════════════════════════════════════════════════════
// RATE LIMITERS
// ═══════════════════════════════════════════════════════════════
const globalLimiter = rateLimit({
  windowMs: 60 * 1000, max: parseInt(process.env.RATE_LIMIT_MAX || '300', 10), // mặc định 300; chỉ nâng khi kiểm thử tải
  standardHeaders: true, legacyHeaders: false,
  skip: (req) => req.path === '/auth/login',
  message: { error: 'Quá nhiều yêu cầu. Vui lòng thử lại sau.', code: 'RATE_LIMITED' },
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 20,
  standardHeaders: true, legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: 'Quá nhiều lần đăng nhập thất bại.', code: 'LOGIN_RATE_LIMITED' },
});

const fingerprintLimiter = rateLimit({
  windowMs: 60 * 1000, max: 30,
  standardHeaders: true, legacyHeaders: false,
  message: { error: 'Thao tác cảm biến vân tay quá dồn dập. Vui lòng thử lại sau giây lát.', code: 'FP_RATE_LIMITED' },
});

const aiLimiter = rateLimit({
  windowMs: 60 * 1000, max: 30,
  standardHeaders: true, legacyHeaders: false,
  message: { error: 'Thao tác hỏi đáp Trợ lý AI quá dồn dập. Vui lòng thử lại sau giây lát.', code: 'AI_RATE_LIMITED' },
});

const parseLimiter = rateLimit({
  windowMs: 60 * 1000, max: 20,
  standardHeaders: true, legacyHeaders: false,
  message: { error: 'Thao tác phân tích tài liệu quá dồn dập. Vui lòng thử lại sau giây lát.', code: 'PARSE_RATE_LIMITED' },
});

// ═══════════════════════════════════════════════════════════════
// RATE LIMITER CHO ADMIN 2FA VERIFY
// - Global 100/15min (chống distributed)
// - IP-based 20/15min (đủ rộng cho admin thật, chặn brute-force từ 1 IP)
// ═══════════════════════════════════════════════════════════════
const adminFpGlobalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Hệ thống tạm thời hạn chế xác thực 2FA. Vui lòng thử lại sau.',
    code: 'ADMIN_2FA_GLOBAL_RATE_LIMITED',
  },
});

const adminFpIpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `admin2fa:ip:${ipKeyGenerator(req.ip)}`,
  message: {
    error: 'Quá nhiều lần xác thực 2FA từ IP này. Vui lòng thử lại sau 15 phút.',
    code: 'ADMIN_2FA_IP_RATE_LIMITED',
  },
});

// Tên bước trong bảng đo hiệu năng
Object.entries({
  'Giới hạn tần suất toàn hệ thống': globalLimiter,
  'Giới hạn đăng nhập sai': loginLimiter,
  'Giới hạn thao tác vân tay': fingerprintLimiter,
  'Giới hạn hỏi đáp Trợ lý AI': aiLimiter,
  'Giới hạn phân tích tài liệu': parseLimiter,
  'Giới hạn xác thực 2FA toàn hệ thống': adminFpGlobalLimiter,
  'Giới hạn xác thực 2FA theo IP': adminFpIpLimiter,
}).forEach(([name, limiter]) => { limiter.perfName = name; });

app.use('/api', globalLimiter);
app.use('/api/auth/login', loginLimiter);
app.use('/api/fingerprint/scan', fingerprintLimiter);
app.use('/api/fingerprint/enroll', fingerprintLimiter);
app.use('/api/auth/fingerprint/verify', fingerprintLimiter);

// ═══════════════════════════════════════════════════════════════
// STATIC & SWAGGER
// ═══════════════════════════════════════════════════════════════
// Phát file .gz nén sẵn (do precompress-public.js tạo) khi trình duyệt hỗ trợ gzip: không tốn CPU nén mỗi request.
// Bỏ qua nếu .gz không tồn tại hoặc cũ hơn file gốc (tránh phát nội dung cũ sau khi build lại).
app.use(function phatTepNenSan(req, res, next) {
  if (req.method !== 'GET' || !/\.(js|mjs|css|svg|json|map|txt|xml)$/i.test(req.path)) return next();
  if (!/\bgzip\b/i.test(req.headers['accept-encoding'] || '')) return next();
  let rel;
  try { rel = decodeURIComponent(req.path); } catch { return next(); }
  const abs = path.join(publicDir, rel);
  if (!abs.startsWith(publicDir + path.sep)) return next(); // chặn ../
  fs.stat(abs, (e1, st) => {
    if (e1 || !st.isFile()) return next();
    fs.stat(abs + '.gz', (e2, gst) => {
      if (e2 || !gst.isFile() || gst.mtimeMs < st.mtimeMs) return next();
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.type(path.extname(abs));
      res.setHeader('Cache-Control', 'no-cache'); // luôn hỏi lại bằng ETag (304 nhẹ)
      res.sendFile(abs + '.gz', { headers: {}, dotfiles: 'deny' }, (err) => { if (err && !res.headersSent) next(); });
    });
  });
});

app.use(express.static(publicDir, {
  index: false, // Bắt buộc tắt index mặc định để request '/' đi vào serveSpaIndex và inject nonce bảo mật
  setHeaders: (res, filePath) => {
    const norm = filePath.replace(/\\/g, '/');
    if (norm.endsWith('.html')) {
      // HTML luôn lấy bản mới (inject nonce, trỏ tới file build mới)
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    } else if (/\/assets\/.+-[A-Za-z0-9_-]{8}\.[A-Za-z0-9]+$/.test(norm)) {
      // File build có mã băm trong tên (Vite): nội dung đổi thì tên đổi → cache 1 năm, không cần hỏi lại server
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else {
      // File tĩnh còn lại (không băm tên): cache được nhưng luôn hỏi lại bằng ETag (304 rất nhẹ)
      res.setHeader('Cache-Control', 'no-cache');
    }
  }
}));

// [FIX CWE-200] Swagger mac dinh tat o production tru khi duoc bat ro rang
const appMode = require('./src/app-mode');
console.log(`[che do] APP_MODE=${appMode.MODE}`);
const ENABLE_SWAGGER = appMode.swagger;
if (ENABLE_SWAGGER) {
  app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec, {
    customCss: '.swagger-ui .topbar { display: none }',
    customSiteTitle: 'QK7 DataHub API',
    swaggerOptions: { persistAuthorization: true, filter: true, tryItOutEnabled: true },
  }));
  app.get('/api-docs.json', (req, res) => res.json(swaggerSpec));
  console.log('[SWAGGER] Enabled at /api-docs');
}

app.get('/favicon.ico', (req, res) => {
  const icoPath = path.join(publicDir, 'favicon.ico');
  const pngPath = path.join(publicDir, 'favicon.png');
  if (fs.existsSync(icoPath)) return res.type('image/x-icon').sendFile(icoPath);
  if (fs.existsSync(pngPath)) return res.type('image/png').sendFile(pngPath);
  res.status(204).end();
});

function serveSpaIndex(req, res) {
  const indexPath = path.join(publicDir, 'index.html');
  if (!fs.existsSync(indexPath)) {
    return res.status(404).send('Không tìm thấy public/index.html');
  }
  try {
    let html = fs.readFileSync(indexPath, 'utf8');
    const nonce = res.locals.cspNonce;
    if (nonce) {
      if (html.includes('</head>')) {
        html = html.replace('</head>', `  <meta name="csp-nonce" content="${nonce}" />\n  </head>`);
      }
      html = html.replace(/<script(?![^>]*\bnonce=)([^>]*)>/gi, `<script nonce="${nonce}"$1>`);
      html = html.replace(/<style(?![^>]*\bnonce=)([^>]*)>/gi, `<style nonce="${nonce}"$1>`);
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(html);
  } catch (err) {
    console.error('[SPA] Lỗi đọc index.html:', err.message);
    return res.status(500).send('Lỗi máy chủ nội bộ');
  }
}

app.get('/', (req, res) => {
  serveSpaIndex(req, res);
});

// ═══════════════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════════════
const upload = multer({
  defParamCharset: 'utf8', // tên tệp tiếng Việt: mặc định đọc latin1 nên bị lỗi chữ
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    // [FIX CWE-434] Kiem tra duoi mo rong va chong path traversal tren ten file
    const origName = file.originalname || '';
    if (origName.includes('\0') || origName.includes('..') || !origName.toLowerCase().endsWith('.pdf')) {
      return cb(Object.assign(new Error('Chỉ nhận tệp .pdf, tên tệp không chứa ".."'), { status: 400, expose: true }));
    }
    if (file.mimetype === 'application/pdf') cb(null, true);
    else cb(Object.assign(new Error('Chỉ chấp nhận file PDF'), { status: 400, expose: true }));
  },
});

// [FIX CWE-434] Middleware xac thuc Magic Bytes (%PDF-) chong gia mao MIME type
function validateUploadedPdf(req, res, next) {
  if (!req.file) return next();
  const buf = req.file.buffer;
  if (!buf || buf.length < 5) {
    return res.status(400).json({ error: 'Tệp tải lên không hợp lệ hoặc rỗng' });
  }
  const header = buf.slice(0, Math.min(buf.length, 1024)).toString('latin1');
  if (!header.includes('%PDF-')) {
    return res.status(400).json({ error: 'Định dạng tệp không hợp lệ: nội dung không phải PDF chuẩn (Magic Bytes mismatch).' });
  }
  next();
}

function safePathJoin(baseDir, userPath) {
  if (!baseDir || !userPath) return null;
  const realBase = path.resolve(baseDir);
  const resolved = path.resolve(realBase, userPath);
  const rel = path.relative(realBase, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return resolved;
}

function validateStoredPath(storedPath) {
  if (!storedPath || typeof storedPath !== 'string') return false;
  if (storedPath.includes('\x00')) return false;
  const norm = storedPath.replace(/\\/g, '/');
  if (!norm.startsWith('uploads/')) return false;
  if (norm.includes('../') || norm.includes('/..')) return false;
  if (/^[A-Za-z]:/.test(norm) || norm.startsWith('/')) return false;
  if (!/^[A-Za-z0-9_\-./]+$/.test(norm)) return false;
  return true;
}

function findPdfBySha8(rootDir, sha8, maxDepth = 5) {
  if (!sha8 || !/^[a-f0-9]{8}$/i.test(sha8)) return null;
  const sha8Lower = sha8.toLowerCase();
  const visited = new Set();
  function walk(dir, depth) {
    if (depth > maxDepth) return null;
    if (!fs.existsSync(dir)) return null;
    if (visited.has(dir)) return null;
    visited.add(dir);
    let items;
    try { items = fs.readdirSync(dir); } catch { return null; }
    for (const item of items) {
      if (item.includes('..') || item.includes('\x00')) continue;
      const full = path.join(dir, item);
      let lstat;
      try { lstat = fs.lstatSync(full); } catch { continue; }
      if (lstat.isSymbolicLink()) continue;
      if (lstat.isDirectory()) {
        const res = walk(full, depth + 1);
        if (res) return res;
      } else if (item.toLowerCase().includes(sha8Lower) && item.toLowerCase().endsWith('.pdf')) {
        return full;
      }
    }
    return null;
  }
  return walk(rootDir, 0);
}

function getClientIpInfo(req) {
  // [FIX CWE-290] Uu tien req.ip duoc Express xac thuc qua 'trust proxy'.
  // Khong doc truc tiep req.headers['x-forwarded-for'] chua qua kiem tra.
  const candidate = req.ip || req.socket?.remoteAddress || '';
  const raw = {
    socket: req.socket?.remoteAddress || null,
    reqIp: req.ip || null,
  };

  let ip = String(candidate).trim();
  if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(ip)) ip = ip.split(':')[0];
  if (/^\[.+\]:\d+$/.test(ip)) ip = ip.replace(/^\[(.+)\]:\d+$/, '$1');
  if (ip.toLowerCase().startsWith('::ffff:')) ip = ip.slice(7);
  if (ip === '::1') ip = '127.0.0.1';
  ip = ip.toLowerCase();

  let ipType = 'unknown';
  if (ip === '127.0.0.1' || ip === 'localhost') ipType = 'localhost';
  else if (/^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip)) ipType = 'lan';
  else if (ip) ipType = 'wan';

  return { normalized: ip || 'unknown', ipType, raw };
}

function getClientIp(req) {
  return getClientIpInfo(req).normalized;
}

// ═══════════════════════════════════════════════════════════════
// AUDIT LOG
// ═══════════════════════════════════════════════════════════════
async function writeAccessLog({ userId, fileId, action, ip, note = null }) {
  try {
    const pool = await getPool();
    const logId = 'REF-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
    const validUserId = (userId && userId !== 'GUEST' && userId !== 'UNKNOWN') ? userId : null;
    
    // Kiểm tra file_id có tồn tại trong DOCUMENT không để tránh lỗi FK_LOG_DOC
    let validFileId = null;
    if (fileId) {
      try {
        const checkDoc = await pool.request()
          .input('fid', sql.VarChar(100), fileId)
          .query('SELECT 1 FROM DOCUMENT WHERE file_id = @fid');
        if (checkDoc.recordset.length > 0) {
          validFileId = fileId;
        }
      } catch (_) {}
    }

    await pool.request()
      .input('log_id', sql.VarChar(50), logId)
      .input('user_id', sql.VarChar(50), validUserId)
      .input('file_id', sql.VarChar(50), validFileId)
      .input('action', sql.VarChar(50), action)
      .input('ip', sql.VarChar(50), ip || '')
      .input('note', sql.NVarChar(1000), note ? String(note).slice(0, 1000) : null)
      .query(`INSERT INTO ACCESS_LOG (log_id, user_id, file_id, [action], ip, note)
              VALUES (@log_id, @user_id, @file_id, @action, @ip, @note)`);
    return logId;
  } catch (err) {
    console.error('[writeAccessLog]', err.message);
  }
}

// ═══════════════════════════════════════════════════════════════
// DEPENDENCY INJECTION — Permissions / Sessions / Config
// ═══════════════════════════════════════════════════════════════
const createPermissionsModule = require('./src/permissions');
let viewGateRef = null; // gán sau khi khởi tạo approval workflow (tránh phụ thuộc vòng)
const perms = createPermissionsModule({
  sql, getPool, writeAccessLog, getClientIp,
  getViewGate: () => viewGateRef,
});

const pinVault = require('./src/pin-vault')({
  sql, getPool, getUserPermissions: perms.getUserPermissions,
  secret: process.env.FP_ENC_KEY, protectedAdminId: PROTECTED_ADMIN_USER_ID,
});
const {
  getUserPermissions,
  invalidateCache,
  requirePermission,
  requireAnyPermission,
} = perms;

const SESSION_IDLE_TIMEOUT_MINUTES = parseInt(process.env.SESSION_IDLE_TIMEOUT_MINUTES || '30', 10);

const createSessionModule = require('./src/sessions');
const createConfigModule = require('./src/system-config');

const {
  createSession,
  validateSession,
  revokeSession,
  revokeAllUserSessions,
  killSessionById,
  listActiveSessions,
  revokeIdleSessions,
  invalidateTokenCache,
} = createSessionModule({ sql, getPool, writeAccessLog, getClientIp });

const config = createConfigModule({ sql, getPool });

// Hai cổng đăng nhập (Trung tâm dữ liệu số / Quản lý đào tạo) — xem src/portal.js
const { createPortalModule, normalizePortal, isTrainingOnlyPath, PORTAL_DATAHUB, PORTAL_TRAINING } = require('./src/portal');
const portalModule = createPortalModule({ sql, getPool });
const PORTAL_DENIED_MESSAGE = {
  [PORTAL_TRAINING]: 'Tài khoản của bạn không có quyền vào Hệ thống Quản lý Đào tạo (chỉ dành cho Quản trị viên, Chỉ huy và Nhân viên IT). Vai trò Giảng viên vui lòng đăng nhập tại Trung Tâm Dữ Liệu Số.',
  [PORTAL_DATAHUB]: 'Tài khoản của bạn không có quyền vào cổng này.',
};

// Tự động revoke session không hoạt động > SESSION_IDLE_TIMEOUT_MINUTES
setInterval(async () => {
  try {
    await revokeIdleSessions(SESSION_IDLE_TIMEOUT_MINUTES, 'IDLE_TIMEOUT');
  } catch (err) {
    console.error('[Idle cleanup]', err.message);
  }
}, 60 * 1000);

console.log(`[Session] ⏰ Idle timeout: ${SESSION_IDLE_TIMEOUT_MINUTES} phút (tự động logout)`);


// ═══════════════════════════════════════════════════════════════
// ✅ GUEST SESSION (cho Đại biểu tham quan Thư viện số) — P1-2
// ═══════════════════════════════════════════════════════════════
// Đại biểu (không đăng nhập) chỉ được xem và tải nội dung Cấp 1 – Công khai.
// (tệp bài giảng lưu dạng DOC-LEC-… luôn giữ Cấp 1 ở dưới, kể cả khi nâng hằng số này).
const GUEST_CLEARANCE_LEVEL = 1;
const guestAwareClearance = (user, fileId) => (
  user?.is_guest && String(fileId || '').toUpperCase().startsWith('DOC-LEC-') ? 1 : (user?.clearance_level_id || 1)
);
const GUEST_SESSION_TTL_MINUTES = parseInt(process.env.GUEST_SESSION_TTL_MINUTES || '120', 10);
const GUEST_SESSION_MAX_PER_IP = parseInt(process.env.GUEST_SESSION_MAX_PER_IP || '5', 10);
const guestSessions = new Map();  // guestToken → { expiresAt, ip, createdAt }

const guestSessionLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: GUEST_SESSION_MAX_PER_IP,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `guest:${ipKeyGenerator(req.ip)}`,
  message: {
    error: 'Quá nhiều yêu cầu truy cập khách. Vui lòng thử lại sau.',
    code: 'GUEST_RATE_LIMITED',
  },
});

// ✅ Cleanup định kỳ — tránh memory leak
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of guestSessions.entries()) {
    if (v.expiresAt < now) guestSessions.delete(k);
  }
}, 5 * 60 * 1000);

app.post('/api/guest/session', guestSessionLimiter, async (req, res) => {
  try {
    const ip = getClientIp(req);
    const token = crypto.randomBytes(24).toString('hex');
    const expiresAt = Date.now() + GUEST_SESSION_TTL_MINUTES * 60 * 1000;

    guestSessions.set(token, { ip, createdAt: Date.now(), expiresAt });

    // Cleanup ngay khi tạo (không chờ interval)
    for (const [k, v] of guestSessions.entries()) {
      if (v.expiresAt < Date.now()) guestSessions.delete(k);
    }

    await writeAccessLog({
      userId: 'GUEST', fileId: null, action: 'GUEST_SESSION_CREATED', ip,
      note: `Guest session created, expires in ${GUEST_SESSION_TTL_MINUTES} min`,
    });

    res.json({
      success: true,
      guest_token: token,
      expires_in: GUEST_SESSION_TTL_MINUTES * 60,
      scope: 'DOC_VIEW_PUBLIC',   // ✅ CHỈ Cấp 1
    });
  } catch (err) {
    console.error('[POST /api/guest/session]', err);
    res.status(500).json({ error: 'Không thể tạo phiên khách' });
  }
});

// ✅ Middleware xác thực Guest Session
function requireGuestOrAuth(req, res, next) {
  // Đã đăng nhập đầy đủ → OK
  if (req.user && req.user.is_authenticated) return next();

  // Anonymous → CHỈ chấp nhận token qua HTTP Header (loại bỏ req.query.guest_token)
  const rawToken = req.headers['x-guest-token'];
  const guestToken = typeof rawToken === 'string' ? rawToken.trim() : '';

  if (!guestToken) {
    return res.status(401).json({
      error: 'Cần đăng nhập hoặc có phiên khách để truy cập.',
      code: 'AUTH_REQUIRED',
    });
  }

  const session = guestSessions.get(guestToken);
  if (!session || session.expiresAt < Date.now()) {
    guestSessions.delete(guestToken);
    return res.status(401).json({
      error: 'Phiên khách đã hết hạn. Vui lòng tạo phiên mới.',
      code: 'GUEST_SESSION_EXPIRED',
    });
  }

  // ✅ Bind IP để chống share token
  if (session.ip !== getClientIp(req)) {
    return res.status(401).json({
      error: 'Phiên khách không hợp lệ cho IP này.',
      code: 'GUEST_SESSION_IP_MISMATCH',
    });
  }

  // Gán quyền Guest — chỉ Cấp 1, KHÔNG download
  req.user = {
    user_id: 'GUEST',
    full_name: 'Đại biểu',
    clearance_level_id: GUEST_CLEARANCE_LEVEL,
    roles: ['DELEGATE'],
    permissions: ['DOC_VIEW'],      // ✅ KHÔNG DOC_DOWNLOAD
    is_authenticated: false,
    is_guest: true,
    guest_session_token: guestToken,
  };
  next();
}


// ═══════════════════════════════════════════════════════════════
// AUTH MIDDLEWARE — JWT + Session validation
// ═══════════════════════════════════════════════════════════════
app.use('/api', async function xacThucPhien(req, res, next) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.removeHeader('ETag');

  const isPublic =
    req.path === '/auth/login' ||
    req.path === '/auth/login/admin-fp-verify' || // ✅ Thêm route xác thực vân tay Admin
    req.path === '/health' ||
    req.path === '/meta' ||
    req.path === '/fingerprint/agents-online' || // công khai: token cũ/hết hạn không được làm 401
    req.path === '/fingerprint/device-id' ||
    req.path === '/fingerprint/scan-progress' || // công khai: bước vân tay khi đăng nhập Admin chưa có phiên; chỉ trả số lần quét sai
    req.path.startsWith('/test-http-error');
  if (isPublic) return next();

  const isGuestMode = req.headers['x-guest-mode'] === 'true';

  let rawToken = null;
  let tokenSource = null;
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    rawToken = authHeader.slice(7).trim();
    tokenSource = 'header';
  // Không nhận token trên URL (lọt vào nhật ký máy chủ, lịch sử trình duyệt, Referer); chỉ header Authorization, x-access-token hoặc cookie httpOnly
  } else if (req.headers['x-access-token']) {
    rawToken = String(req.headers['x-access-token']).trim();
    tokenSource = 'header';
  } else if (!isGuestMode && req.headers.cookie) {
    const match = req.headers.cookie.match(/(?:^|;\s*)(?:qk7_session|qk7_token|token)=([^;]+)/);
    if (match) {
      rawToken = decodeURIComponent(match[1]).trim();
      tokenSource = 'cookie';
    }
  }

  // Helper gán người dùng Khách / Đại biểu vãng lai an toàn (chỉ Công khai)
  const assignGuestUser = () => {
    req.user = {
      user_id: 'GUEST',
      full_name: 'Đại biểu',
      clearance_level_id: GUEST_CLEARANCE_LEVEL,
      roles: ['DELEGATE'],
      permissions: ['DOC_VIEW', 'DOC_DOWNLOAD', 'LECTURE_VIEW', 'LIB_VIEW', 'LIB_DOWNLOAD'],
      is_authenticated: false,
      is_guest: true,
      is_anonymous: true,
    };
  };

  if (!rawToken || isGuestMode) {
    assignGuestUser();
    return next();
  }
  const isPublicGetEndpoint =
    req.method === 'GET' &&
    (req.path === '/api/documents' ||
     req.path === '/api/meta' ||
     req.path === '/api/health' ||
     req.path.startsWith('/api/files/') ||
     req.path.startsWith('/api/lectures')) &&
    !req.path.includes('/my-unit') &&
    !req.path.includes('/trash') &&
    !req.path.includes('/proposals');

  try {
    const decoded = jwt.verify(rawToken, JWT_SECRET);

    const sess = await validateSession({ token: rawToken, ip: getClientIp(req) });
    if (!sess.valid) {
      // Nếu token chỉ nằm ở cookie (trình duyệt tự đính kèm cookie cũ) hoặc đang gọi endpoint công khai, fallback sang Guest thay vì ném 401
      if (tokenSource === 'cookie' || isPublicGetEndpoint) {
        const clearOpts = { path: '/', httpOnly: true, secure: COOKIE_SECURE, sameSite: 'strict' };
        res.clearCookie('qk7_session', clearOpts);
        res.clearCookie('qk7_token', clearOpts);
        res.clearCookie('token', clearOpts);
        assignGuestUser();
        return next();
      }

      // ✅ IP_CHANGED → yêu cầu re-auth (khác với SESSION_INVALID thông thường)
      if (sess.reason === 'IP_CHANGED' || sess.requires_reauth) {
        return res.status(401).json({
          error: 'Phiên làm việc đã bị hủy do phát hiện truy cập từ địa chỉ IP khác thường. Vui lòng đăng nhập lại.',
          code: 'SESSION_REAUTH_REQUIRED',
          requires_reauth: true,
          reason: sess.reason,
        });
      }

      const revokedReasons = ['ADMIN_KILL', 'ACCOUNT_LOCKED', 'PASSWORD_CHANGED'];
      return res.status(401).json({
        error: revokedReasons.includes(sess.reason)
          ? 'Phiên làm việc đã bị hủy bởi quản trị viên'
          : 'Phiên làm việc không hợp lệ hoặc đã hết hạn',
        code: 'SESSION_INVALID',
        reason: sess.reason,
      });
    }

    const permsList = await getUserPermissions(decoded.user_id);

    req.user = {
      user_id: decoded.user_id,
      clearance_level_id: decoded.clearance_level_id,
      roles: decoded.roles || [],
      permissions: permsList,
      is_authenticated: true,
      raw_token: rawToken,
      jti: decoded.jti, // mã phiên đăng nhập, gắn vào token mở khoá chat để đăng xuất là mất
      portal: decoded.portal || PORTAL_DATAHUB, // token cũ (trước khi có cổng) coi là cổng Dữ liệu số
    };

    // Chốt chặn bổ sung: nếu token thuộc cổng Quản lý đào tạo nhưng vai trò không còn được phép → từ chối ngay
    if (req.user.portal === PORTAL_TRAINING && !(await portalModule.canEnterPortal(req.user.roles, PORTAL_TRAINING))) {
      return res.status(403).json({
        error: PORTAL_DENIED_MESSAGE[PORTAL_TRAINING],
        code: 'PORTAL_FORBIDDEN',
        portal: PORTAL_TRAINING,
      });
    }

    // Các API GIÁM SÁT chỉ dùng được với token của cổng Quản lý đào tạo (xem TRAINING_ONLY_PATHS trong src/portal.js)
    if (isTrainingOnlyPath(req.originalUrl, req.method) && req.user.portal !== PORTAL_TRAINING) {
      return res.status(403).json({
        error: 'Chức năng giám sát và quản trị chỉ dùng được khi đăng nhập qua cổng Quản lý đào tạo.',
        code: 'PORTAL_FORBIDDEN',
        required_portal: PORTAL_TRAINING,
      });
    }
    return next();
  } catch (err) {
    if (tokenSource === 'cookie' || isPublicGetEndpoint) {
      res.clearCookie('qk7_session');
      res.clearCookie('qk7_token');
      res.clearCookie('token');
      assignGuestUser();
      return next();
    }
    return res.status(401).json({ error: 'Token không hợp lệ hoặc hết hạn', code: 'TOKEN_INVALID' });
  }
});

// ============================================================
// 1b. BẢO VỆ TUYỆT ĐỐI USR-001 — chặn mọi thao tác ghi nhắm vào tài khoản Quản trị tối cao
//     (kể cả từ admin ROL-01 khác). Đặt TRƯỚC approval + mọi route.
// ============================================================
app.use(require('./src/protected-admin-guard')({ sql, getPool, writeAccessLog, getClientIp }));

// ============================================================
// 2. SETUP APPROVAL WORKFLOW — NGAY SAU MIDDLEWARE JWT
// ============================================================
const { approvalInterceptor, enforceViewGate, viewScope, isPermissionLocked } = createApprovalWorkflow({
  sql, getPool, writeAccessLog, getClientIp, getAutoRequiredPermission, getUserPermissions,
});
viewGateRef = enforceViewGate;

// Đơn vị ban hành phải có thật trong UNIT, nếu không INSERT văn bản/đề xuất sẽ vỡ FK_DOC_UNIT / FK_PROPOSAL_UNIT
async function unitExists(unitId) {
  const id = String(unitId || '').trim();
  if (!id) return true; // rỗng = không khai báo, để luồng cũ xử lý
  const pool = await getPool();
  const r = await pool.request()
    .input('u', sql.NVarChar(50), id)
    .query('SELECT 1 AS ok FROM UNIT WHERE unit_id = @u');
  return r.recordset.length > 0;
}
const INVALID_UNIT_RESPONSE = (id) => ({
  error: `Đơn vị ban hành "${String(id).trim()}" không có trong danh mục đơn vị (có thể đã bị đổi mã hoặc xóa). Vui lòng chọn lại đơn vị.`,
  code: 'INVALID_ISSUING_UNIT',
});

// Gate quyền XEM cho các route văn bản tự kiểm tra bên trong (không dùng requirePermission).
// Chỉ áp dụng cho người dùng thật đang GIỮ quyền đó; Đại biểu (GUEST) không bị ảnh hưởng.
async function docViewGate(req, res, code) {
  if (!req.user?.is_authenticated || req.user.user_id === 'GUEST') return true;
  const held = await getUserPermissions(req.user.user_id);
  if (!held.includes(code)) return true;
  return enforceViewGate(req, res, [code]);
}

// Tài liệu thư viện (file_id 'LIB-…') chỉ thao tác qua /api/library với quyền LIB_*.
// Chặn đường vòng dùng quyền DOC_* trên /api/documents/:fileId. Đặt TRƯỚC bộ chặn duyệt.
app.use('/api/documents', (req, res, next) => {
  let first = req.path.split('/')[1] || '';
  try { first = decodeURIComponent(first); } catch (_) {}
  if (isLibraryId(first)) {
    return res.status(404).json({ error: 'Không tìm thấy tài liệu. Tài liệu thư viện dùng API /api/library.', code: 'USE_LIBRARY_API' });
  }
  next();
});

app.use('/api', approvalInterceptor);

// ============================================================
// 3. HELPER AUTH (function declaration → hoisted, vị trí tự do)
// ============================================================
function requireAuth(req, res, next) {
  if (!req.user || !req.user.is_authenticated) {
    return res.status(401).json({ error: 'Cần đăng nhập để thực hiện thao tác này' });
  }
  next();
}

// ═══════════════════════════════════════════════════════════════
// FINGERPRINT ENCRYPTION
// ═══════════════════════════════════════════════════════════════
function encryptTemplate(buffer) {
  if (!FP_ENC_KEY) return buffer.toString('base64');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', FP_ENC_KEY, iv);
  const enc = Buffer.concat([cipher.update(buffer), cipher.final()]);
  const tag = cipher.getAuthTag();
  return 'enc:' + Buffer.concat([iv, tag, enc]).toString('base64');
}
function decryptTemplate(encoded, context = {}) {
  if (!encoded) return null;
  if (!FP_ENC_KEY || !encoded.startsWith('enc:')) {
    try {
      return Buffer.from(encoded, 'base64');
    } catch (err) {
      console.error(`[decryptTemplate] Lỗi parse base64 plain cho user=${context.userId || 'N/A'}:`, err.message);
      return null;
    }
  }
  try {
    const buf = Buffer.from(encoded.slice(4), 'base64');
    if (buf.length < 28) {
      console.error(`[decryptTemplate] Dữ liệu mã hóa không đủ độ dài header (length=${buf.length} < 28)`, context);
      return null;
    }
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const enc = buf.subarray(28);
    const d = crypto.createDecipheriv('aes-256-gcm', FP_ENC_KEY, iv, { authTagLength: 16 });
    d.setAuthTag(tag);
    return Buffer.concat([d.update(enc), d.final()]);
  } catch (err) {
    console.error(`[decryptTemplate] ❌ Lỗi giải mã AES-256-GCM cho user=${context.userId || 'N/A'}:`, {
      error: err.message,
      reason: 'GCM Auth Tag thất bại — FP_ENC_KEY hiện tại trong .env không khớp với khóa đã mã hóa template này trong DB, hoặc dữ liệu đã bị biến đổi.',
      action: context.action || 'VERIFY'
    });
    return null;
  }
}

// ═══════════════════════════════════════════════════════════════
// LOGIN ATTEMPT & IP BLOCK
// ═══════════════════════════════════════════════════════════════
async function checkIpBlocked(ip) {
  try {
    const pool = await getPool();
    const r = await pool.request()
      .input('ip', sql.VarChar(50), ip)
      .query(`SELECT ip, blocked_until, reason FROM IP_BLOCKLIST WHERE ip = @ip AND blocked_until > GETDATE()`);
    if (r.recordset.length > 0) return { blocked: true, ...r.recordset[0] };
    await pool.request().input('ip', sql.VarChar(50), ip)
      .query(`DELETE FROM IP_BLOCKLIST WHERE ip = @ip AND blocked_until <= GETDATE()`);
    return { blocked: false };
  } catch { return { blocked: false }; }
}

async function writeLoginAttempt({ ip, username, result }) {
  // DB check constraint CK_LA_RESULT: ([result]='LOCKED' OR [result]='USERNAME_NOT_FOUND' OR [result]='WRONG_PASSWORD' OR [result]='SUCCESS')
  const allowed = ['LOCKED', 'USERNAME_NOT_FOUND', 'WRONG_PASSWORD', 'SUCCESS'];
  const sanitizedResult = allowed.includes(result) ? result : (result.includes('FAIL') ? 'WRONG_PASSWORD' : 'SUCCESS');
  try {
    const pool = await getPool();
    await pool.request()
      .input('ip', sql.VarChar(50), ip)
      .input('username', sql.NVarChar(50), username || null)
      .input('result', sql.VarChar(30), sanitizedResult)
      .query(`INSERT INTO LOGIN_ATTEMPT (ip, username, result) VALUES (@ip, @username, @result)`);
  } catch (err) { console.error('[writeLoginAttempt]', err.message); }
}

async function checkAndBlockIp(ip, reason = 'username_not_found') {
  try {
    const pool = await getPool();
    let count, maxAttempts, blockReason;
    if (reason === 'wrong_password') {
      const r = await pool.request()
        .input('ip', sql.VarChar(50), ip)
        .input('window', sql.Int, IPBLOCK_WINDOW_MINUTES)
        .query(`SELECT COUNT(*) AS n FROM LOGIN_ATTEMPT WHERE ip = @ip AND result = 'WRONG_PASSWORD' AND attempted_at >= DATEADD(MINUTE, -@window, GETDATE())`);
      count = r.recordset[0].n;
      maxAttempts = IPBLOCK_WRONG_PASSWORD_MAX_ATTEMPTS;
      blockReason = `Sai mật khẩu ${count} lần`;
    } else {
      const r = await pool.request()
        .input('ip', sql.VarChar(50), ip)
        .input('window', sql.Int, IPBLOCK_WINDOW_MINUTES)
        .query(`SELECT COUNT(*) AS n FROM LOGIN_ATTEMPT WHERE ip = @ip AND result = 'USERNAME_NOT_FOUND' AND attempted_at >= DATEADD(MINUTE, -@window, GETDATE())`);
      count = r.recordset[0].n;
      maxAttempts = IPBLOCK_MAX_ATTEMPTS;
      blockReason = `Dò username ${count} lần`;
    }

    if (count >= maxAttempts) {
      const until = new Date(Date.now() + IPBLOCK_DURATION_MINUTES * 60000);
      await pool.request()
        .input('ip', sql.VarChar(50), ip)
        .input('until', sql.DateTime, until)
        .input('reason', sql.NVarChar(200), blockReason.slice(0, 200))
        .query(`MERGE IP_BLOCKLIST AS t USING (SELECT @ip AS ip) AS s ON t.ip = s.ip
                WHEN MATCHED THEN UPDATE SET blocked_until = @until, reason = @reason, blocked_at = GETDATE()
                WHEN NOT MATCHED THEN INSERT (ip, blocked_until, reason) VALUES (@ip, @until, @reason);`);
      console.warn(`[SECURITY] 🚨 BLOCK IP ${ip} — ${blockReason}`);
      await writeAccessLog({ userId: null, fileId: null, action: 'IP_BLOCKED', ip, note: blockReason });
      return true;
    }
    return false;
  } catch (err) { console.error('[checkAndBlockIp]', err.message); return false; }
}

// ═══════════════════════════════════════════════════════════════
// AUTH ROUTES
// ═══════════════════════════════════════════════════════════════
// ═══════════════════════════════════════════════════════════════
// CHẶN ĐĂNG NHẬP ĐỒNG THỜI CÙNG 1 TÀI KHOẢN
// - Nếu tài khoản đang có phiên hoạt động (chưa thu hồi, chưa hết hạn, còn hoạt động
//   trong SESSION_IDLE_TIMEOUT_MINUTES) → người đăng nhập sau bị từ chối (409 ACCOUNT_IN_USE).
// - Cùng IP + cùng trình duyệt (đóng tab, đăng nhập lại trên cùng máy) → coi là cùng người:
//   cho vào và thu hồi phiên cũ.
// - Tắt bằng SINGLE_SESSION_PER_USER=false (vd: tài khoản demo cho khách thử đồng thời).
// ═══════════════════════════════════════════════════════════════
const SINGLE_SESSION_PER_USER = String(process.env.SINGLE_SESSION_PER_USER || 'true').toLowerCase() !== 'false';

// Trả về true nếu đã trả lỗi 409 (caller phải dừng), false nếu được phép tiếp tục
// Phiên chỉ được coi là "đang có người dùng" nếu có hoạt động trong N phút gần nhất.
// Tắt trình duyệt mà chưa đăng xuất → sau N phút người khác đăng nhập được (nhịp tim 60s giữ phiên khi còn mở).
const ACCOUNT_IN_USE_WINDOW_MINUTES = parseInt(process.env.ACCOUNT_IN_USE_WINDOW_MINUTES || '3', 10);

async function rejectIfAccountInUse(req, res, userId, ip, portal = null) {
  if (!SINGLE_SESSION_PER_USER) return false;
  const live = await listActiveSessions(userId, ACCOUNT_IN_USE_WINDOW_MINUTES, portal);
  if (!live || live.length === 0) {
    // Không còn ai dùng: thu hồi các phiên cũ còn sót (chưa tới hạn idle) để không tồn tại 2 phiên song song
    const leftovers = await listActiveSessions(userId, SESSION_IDLE_TIMEOUT_MINUTES, portal);
    if (leftovers && leftovers.length > 0) {
      await revokeAllUserSessions(userId, userId, 'REPLACED_BY_NEW_LOGIN', portal);
    }
    return false;
  }

  const ua = String(req.headers['user-agent'] || '').slice(0, 255);
  const otherDevice = live.filter((s) => !(s.ip === ip && String(s.user_agent || '') === ua));
  if (otherDevice.length === 0) {
    await revokeAllUserSessions(userId, userId, 'RELOGIN_SAME_DEVICE', portal);
    return false;
  }

  const since = new Date(otherDevice[0].created_at);
  const hh = String(since.getHours()).padStart(2, '0');
  const mm = String(since.getMinutes()).padStart(2, '0');
  await writeAccessLog({
    userId, fileId: null, action: 'LOGIN_BLOCKED_IN_USE', ip,
    note: `Đăng nhập bị từ chối: tài khoản đang được dùng ở phiên khác (IP ${otherDevice[0].ip || '?'})`,
  });
  res.status(409).json({
    error: `Tài khoản đang có người sử dụng (đăng nhập từ ${hh}:${mm}). Vui lòng thử lại sau hoặc liên hệ quản trị viên.`,
    code: 'ACCOUNT_IN_USE',
  });
  return true;
}

async function handleLogin(req, res) {
  const ipInfo = getClientIpInfo(req);
  const ip = ipInfo.normalized;
  try {
    const username = (req.body.user_id || req.body.username || '').trim().toLowerCase();
    const password = req.body.password;
    const portal = normalizePortal(req.body.portal); // 'datahub' (mặc định) | 'training'
    if (!username || !password) return res.status(400).json({ error: 'Thiếu user_id hoặc password' });

    const ipCheck = await checkIpBlocked(ip);
    if (ipCheck.blocked) {
      const mins = Math.max(1, Math.ceil((new Date(ipCheck.blocked_until) - Date.now()) / 60000));
      return res.status(429).json({ error: `IP bị chặn tạm thời. Thử lại sau ${mins} phút.`, reason: ipCheck.reason, mins_left: mins });
    }

    const pool = await getPool();
    const r = await pool.request()
      .input('u', sql.VarChar(50), username)
      .query(`
        SELECT u.user_id, u.username, u.full_name, u.[rank] AS rank_name,
               u.[position], u.unit_id, u.status, u.password_hash, u.pin_hash,
               u.clearance_level_id, u.failed_attempts, u.locked_at, u.last_failed_at,
               un.name AS unit_name, sl.name AS clearance_name, sl.code AS clearance_code,
               CASE WHEN EXISTS (SELECT 1 FROM USER_FINGERPRINT uf WHERE uf.user_id = u.user_id AND uf.active = 1)
                    THEN 1 ELSE 0 END AS has_fingerprint
        FROM [USER] u
        LEFT JOIN UNIT un ON un.unit_id = u.unit_id
        LEFT JOIN SECURITY_LEVEL sl ON sl.level_id = u.clearance_level_id
        WHERE LOWER(u.username) = @u
      `);

    if (r.recordset.length === 0) {
      await writeLoginAttempt({ ip, username, result: 'USERNAME_NOT_FOUND' });
      await checkAndBlockIp(ip, 'username_not_found');
      return res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu không chính xác' });
    }

       const user = r.recordset[0];

    // ═══════════════════════════════════════════════════════════
    // LOAD ROLES EARLY — cần cho kiểm tra Admin 2FA ở BƯỚC 2
    // (sẽ tái dùng để cấp JWT ở nhánh thường)
    // ═══════════════════════════════════════════════════════════
    const rolesRes = await pool.request()
      .input('uid', sql.VarChar(50), user.user_id)
      .query(`SELECT r.role_id, r.name FROM USER_ROLE ur
              JOIN [ROLE] r ON r.role_id = ur.role_id
              WHERE ur.user_id = @uid
                AND (ur.expires_at IS NULL OR ur.expires_at > GETDATE())`);
    const userRoles = rolesRes.recordset.map((x) => x.role_id);
    const userRoleNames = rolesRes.recordset.map((x) => x.name);

    // ✅ BƯỚC 1: KIỂM TRA IP TĨNH ĐỐI VỚI ADMIN (TRƯỚC KHI CHECK PASS)
    if (user.user_id === PROTECTED_ADMIN_USER_ID) {
      if (ADMIN_ALLOWED_IP.length > 0 && !ADMIN_ALLOWED_IP.includes(ip)) {
        await writeLoginAttempt({ ip, username, result: 'LOGIN_DENIED_IP' });
        await writeAccessLog({ userId: user.user_id, fileId: null, action: 'LOGIN_DENIED_IP', ip, note: `IP ${ip} không nằm trong Whitelist Admin` });
        return res.status(403).json({ error: `Truy cập bị từ chối. IP hiện tại (${ip}) không được phép đăng nhập tài khoản Quản trị tối cao.` });
      }
    }

    if (user.status !== 'active') {
      await writeLoginAttempt({ ip, username, result: 'LOCKED' });
      await writeAccessLog({
        userId: user.user_id, fileId: null, action: 'LOGIN_BLOCKED', ip,
        note: user.status === 'locked' ? 'Tài khoản đang bị khóa' : 'Tài khoản bị vô hiệu hóa',
      });
      return res.status(403).json({ error: user.status === 'locked' ? 'Tài khoản đã bị khóa.' : 'Tài khoản đã bị vô hiệu hóa.' });
    }

    let currentFailed = user.failed_attempts || 0;
    if (user.last_failed_at && currentFailed > 0) {
      const mins = (Date.now() - new Date(user.last_failed_at).getTime()) / 60000;
      if (mins > LOCKOUT_WINDOW_MINUTES) {
        await pool.request().input('uid', sql.VarChar(50), user.user_id)
          .query(`UPDATE [USER] SET failed_attempts = 0, last_failed_at = NULL WHERE user_id = @uid`);
        currentFailed = 0;
      }
    }

    // 🔒 KHÔNG BAO GIỜ fallback về pin_hash:
    // PIN 6 số chỉ có 10^6 khả năng → brute-force được trong vài phút.
    // PIN chỉ dùng cho xác thực vân tay / 2FA, KHÔNG dùng làm mật khẩu đăng nhập.
    if (!user.password_hash) {
      await writeLoginAttempt({ ip, username, result: 'WRONG_PASSWORD' });
      await writeAccessLog({
        userId: user.user_id, fileId: null,
        action: 'LOGIN_NO_PASSWORD', ip,
        note: 'Tài khoản chưa được cấp mật khẩu (password_hash NULL) — từ chối đăng nhập',
      });
      // Rate-limit IP chống enumeration account không có mật khẩu
      await checkAndBlockIp(ip, 'wrong_password');
      return res.status(403).json({
        error: 'Tài khoản chưa được cấp mật khẩu. Vui lòng liên hệ Quản trị viên.',
      });
    }

    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) {
      const adminCheck = await pool.request()
        .input('uid', sql.VarChar(50), user.user_id)
        .query(`SELECT COUNT(*) AS n FROM USER_ROLE WHERE user_id = @uid AND role_id = 'ROL-01'`);
      const isAdmin = adminCheck.recordset[0].n > 0;
      const newFailed = currentFailed + 1;
      const willLock = !isAdmin && newFailed >= LOCKOUT_MAX_ATTEMPTS;

      await pool.request()
        .input('uid', sql.VarChar(50), user.user_id)
        .input('n', sql.Int, newFailed)
        .query(willLock
          ? `UPDATE [USER] SET failed_attempts = @n, last_failed_at = GETDATE(), locked_at = GETDATE(), status = 'locked' WHERE user_id = @uid`
          : `UPDATE [USER] SET failed_attempts = @n, last_failed_at = GETDATE() WHERE user_id = @uid`);

      await writeLoginAttempt({ ip, username, result: 'WRONG_PASSWORD' });
      const portalLabel = portal === 'training' ? 'Hệ Thống Quản Lý Đào Tạo' : 'Trung Tâm Dữ Liệu Số';
      await writeAccessLog({
        userId: user.user_id, fileId: null, action: 'LOGIN_FAIL', ip,
        note: `[${portalLabel}] Sai mật khẩu lần ${newFailed}/${LOCKOUT_MAX_ATTEMPTS}${willLock ? ' — TÀI KHOẢN BỊ KHÓA' : ''}`,
      });
      await checkAndBlockIp(ip, 'wrong_password');

      if (willLock) await revokeAllUserSessions(user.user_id, null, 'ACCOUNT_LOCKED');

      if (willLock) return res.status(403).json({ error: `Tài khoản đã bị khóa do sai ${LOCKOUT_MAX_ATTEMPTS} lần.` });
      return res.status(401).json({ error: 'Mật khẩu không đúng.' });
    }

    await pool.request()
      .input('uid', sql.VarChar(50), user.user_id)
      .query(`UPDATE [USER] SET failed_attempts = 0, locked_at = NULL, last_failed_at = NULL, status = 'active' WHERE user_id = @uid`);

    // Mật khẩu đã đúng → kiểm tra tài khoản có được vào CỔNG này không (vai trò ↔ cổng, bảng ROLE_PORTAL)
    if (!(await portalModule.canEnterPortal(userRoles, portal))) {
      await writeAccessLog({
        userId: user.user_id, fileId: null, action: 'LOGIN_PORTAL_DENIED', ip,
        note: `Từ chối vào cổng "${portal}" (roles=${userRoles.join(',')})`,
      });
      return res.status(403).json({
        error: PORTAL_DENIED_MESSAGE[portal] || PORTAL_DENIED_MESSAGE[PORTAL_DATAHUB],
        code: 'PORTAL_FORBIDDEN',
        portal,
      });
    }

    // Kiểm tra tài khoản có đang được người khác sử dụng ở cùng cổng này không
    if (await rejectIfAccountInUse(req, res, user.user_id, ip, portal)) return;

    // ═══════════════════════════════════════════════════════════
    // ✅ BƯỚC 2: 2FA VÂN TAY CHO **MỌI** TÀI KHOẢN ADMIN
    // - Mọi admin (kể cả USR-001) BẮT BUỘC có vân tay
    // - Ngoại lệ duy nhất: ADMIN_BOOTSTRAP_NO_FP=true cho USR-001 khi chưa có vân tay (DB mới)
    // ═══════════════════════════════════════════════════════════
    const PROTECTED_ADMIN_ROLE_ID = process.env.PROTECTED_ADMIN_ROLE_ID || 'ROL-01';
    const isProtectedAdmin = user.user_id === PROTECTED_ADMIN_USER_ID;
    const hasAdminRole = userRoles.includes(PROTECTED_ADMIN_ROLE_ID);

    // Bootstrap (DB mới): chỉ USR-001, chỉ khi CHƯA có vân tay active, và chỉ khi bật cờ trong .env.
    // Sau khi enroll vân tay xong, has_fingerprint=1 → 2FA bắt buộc trở lại dù cờ còn bật.
    const bootstrapNoFp = process.env.ADMIN_BOOTSTRAP_NO_FP === 'true'
      && isProtectedAdmin && user.has_fingerprint !== 1;
    if (bootstrapNoFp) {
      console.warn(`[SECURITY] ⚠️ ADMIN_BOOTSTRAP_NO_FP: ${user.user_id} đăng nhập không cần vân tay (chưa enroll). Hãy enroll vân tay rồi tắt cờ.`);
      await writeAccessLog({
        userId: user.user_id, fileId: null, action: 'LOGIN_ADMIN_BOOTSTRAP', ip,
        note: 'Đăng nhập admin lần đầu bằng mật khẩu (ADMIN_BOOTSTRAP_NO_FP=true, chưa có vân tay)',
      });
    }

    if (!bootstrapNoFp && (isProtectedAdmin || hasAdminRole)) {
      // Dùng luôn user.has_fingerprint đã load trong query đầu
      const hasFingerprint = user.has_fingerprint === 1;

      if (!hasFingerprint) {
        // [STRICT SECURITY] Mọi tài khoản Admin (kể cả USR-001) BẮT BUỘC phải có vân tay 2FA
        await writeAccessLog({
          userId: user.user_id, fileId: null,
          action: 'LOGIN_ADMIN_NO_FP_BLOCKED', ip,
          note: `Tài khoản ${user.user_id} (roles=${userRoles.join(',')}) có quyền Admin nhưng chưa enroll vân tay — từ chối đăng nhập`
        });
        return res.status(403).json({
          error: 'Tài khoản Quản trị viên bắt buộc phải xác thực vân tay 2FA nhưng chưa được đăng ký mẫu vân tay.',
          code: 'ADMIN_FINGERPRINT_REQUIRED',
          needs_enroll: true,
          enroll_via: PROTECTED_ADMIN_USER_ID,
        });
      } else {
        // Đã có vân tay → yêu cầu quét qua 202
        await writeLoginAttempt({ ip, username, result: 'LOGIN_1FA_SUCCESS' });

        // ✅ OPAQUE TICKET: phát hành server-side, KHÔNG dùng JWT tự verify
        let tempTicket;
        try {
          const issued = await issueAdmin2FATicket({
            userId: user.user_id,
            deviceId: null,   // sẽ bind tại bước 2
            ip,
          });
          tempTicket = issued.ticket;
        } catch (issueErr) {
          console.error('[login] issueAdmin2FATicket:', issueErr.message);
          return res.status(500).json({
            error: 'Không thể tạo phiên xác thực 2FA. Vui lòng thử lại.',
            code: 'TICKET_ISSUE_FAILED',
          });
        }

        return res.status(202).json({
          success: true,
          require_admin_fp: true,
          temp_ticket: tempTicket,
          user_id: user.user_id,   // ✅ để client gửi lại ở bước 2
          is_protected_admin: isProtectedAdmin,
          expires_in: `${ADMIN_2FA_TTL_SECONDS}s`,
          message: isProtectedAdmin
            ? 'Yêu cầu xác thực vân tay Quản trị viên tối cao.'
            : 'Yêu cầu xác thực vân tay để kích hoạt quyền Admin tạm thời.',
        });
      }
    }


    // User thường -> Cấp JWT và cho vào luôn
    await writeLoginAttempt({ ip, username, result: 'SUCCESS' });

    delete user.password_hash;
    delete user.pin_hash;
    delete user.failed_attempts;
    delete user.locked_at;
    delete user.last_failed_at;

    user.roles = userRoles;
    user.role_names = userRoleNames;
    user.has_fingerprint = user.has_fingerprint === 1;

    const token = jwt.sign(
      { user_id: user.user_id, clearance_level_id: user.clearance_level_id, roles: user.roles, portal, jti: crypto.randomUUID() },
      JWT_SECRET, { expiresIn: JWT_EXPIRES_IN }
    );

    const match = JWT_EXPIRES_IN.match(/^(\d+)\s*([smhd])$/i);
    let ttlMs = 8 * 60 * 60 * 1000;
    if (match) {
      const n = parseInt(match[1], 10);
      const mult = { s: 1000, m: 60000, h: 3600000, d: 86400000 }[match[2].toLowerCase()] || 3600000;
      ttlMs = n * mult;
    }
    try {
      await createSession({
        userId: user.user_id,
        clearanceLevelId: user.clearance_level_id,
        token,
        ip,
        userAgent: req.headers['user-agent'],
        expiresInMs: ttlMs,
        portal,
      });
    } catch (err) {
      console.error('[login] createSession:', err.message);
      return res.status(500).json({ error: 'Không thể tạo phiên đăng nhập' });
    }

    await writeAccessLog({
      userId: user.user_id, fileId: null, action: 'LOGIN', ip,
      note: `${user.full_name} (mức ${user.clearance_level_id})`,
    });

    const permissions = await getUserPermissions(user.user_id);

    // ✅ Session cookie:
    //   - secure: bật khi HTTPS (COOKIE_SECURE — xem đầu file)
    //   - httpOnly: chặn XSS đọc token
    //   - sameSite=strict: chống CSRF
    // Lưu ý: trên HTTP, cookie này sẽ truyền cleartext → hệ thống vẫn chấp nhận
    // Bearer token (frontend sessionStorage) làm kênh xác thực chính.
    const sessionCookieOpts = {
      httpOnly: true,
      secure: COOKIE_SECURE,
      sameSite: 'strict',
      path: '/',
      maxAge: ttlMs,
    };
    // Cookie dùng chung giữa các tab → chỉ đặt cho cổng Dữ liệu số; cổng Đào tạo dùng Bearer (sessionStorage riêng từng tab),
    // nhờ vậy 2 tab đăng nhập 2 cổng khác nhau không ghi đè token của nhau.
    if (portal === PORTAL_DATAHUB) {
      res.cookie('qk7_session', token, sessionCookieOpts);
      res.cookie('token', token, sessionCookieOpts);
    }

    if (req.originalUrl === '/login' && req.headers.accept?.includes('text/html') && !req.headers.accept?.includes('application/json')) {
      return res.redirect(303, '/portal');
    }

    res.json({
      success: true, token, expires_in: JWT_EXPIRES_IN,
      user: { ...user, permissions, portal, allowed_portals: await portalModule.allowedPortals(user.roles) },
    });
  } catch (err) {
    console.error('[POST /api/auth/login]', err);
    res.status(500).json({ error: err.message });
  }
}

app.post('/api/auth/login', handleLogin);
// [FIX FINDINGS #1, #2, #4] POST /login xử lý form submit trực tiếp và automation scanner
app.post('/login', express.urlencoded({ extended: false }), handleLogin);
app.get('/login', (req, res) => serveSpaIndex(req, res));

// ═══════════════════════════════════════════════════════════════
// ADMIN 2FA VERIFY — dùng OPAQUE TICKET (không JWT tự verify)
// ═══════════════════════════════════════════════════════════════
app.post('/api/auth/login/admin-fp-verify',
  adminFpGlobalLimiter,
  adminFpIpLimiter,
  async (req, res) => {
  const { temp_ticket, device_id, user_id: bodyUserId } = req.body;
  const portal = normalizePortal(req.body.portal); // client gửi lại cổng đã chọn ở bước 1; server kiểm tra lại theo vai trò
  const ip = getClientIp(req);

  try {
    if (!temp_ticket || !device_id) {
      return res.status(400).json({
        error: 'Thiếu dữ liệu xác thực (temp_ticket hoặc device_id)',
        code: 'MISSING_INPUT',
      });
    }

    // ── 1. Validate ticket (opaque, TTL 2 phút, cho phép tối đa 3 lần thử) ──
    const ticketResult = await validateAdmin2FATicket({
      ticket: temp_ticket,
      deviceId: device_id,
      ip,
    });

    if (!ticketResult.valid) {
      await writeAccessLog({
        userId: bodyUserId || null,
        fileId: null,
        action: 'ADMIN_2FA_TICKET_FAIL',
        ip,
        note: `Lý do: ${ticketResult.reason}, device: ${device_id}`,
      });

      if (bodyUserId) {
        try {
          const fails = await getAdmin2FAFailures(bodyUserId, 60);
          if (fails >= 3) {
            console.warn(`[SECURITY] ⚠️ User ${bodyUserId} có ${fails} lần 2FA thất bại trong 1 giờ — có thể bị tấn công.`);
            await writeAccessLog({
              userId: bodyUserId, fileId: null,
              action: 'ADMIN_2FA_FAILURE_ALERT',
              ip, note: `${fails} lần thất bại trong 1 giờ`,
            });
          }
        } catch (_) {}
      }

      let errMsg = 'Phiên xác thực không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.';
      if (ticketResult.reason === 'TICKET_MAX_ATTEMPTS') {
        errMsg = 'Bạn đã quét sai vân tay quá 3 lần. Vui lòng đăng nhập lại từ đầu.';
      } else if (ticketResult.reason === 'TICKET_EXPIRED') {
        errMsg = 'Phiên xác thực đã hết hạn (quá 2 phút). Vui lòng đăng nhập lại.';
      }

      return res.status(401).json({
        error: errMsg,
        code: ticketResult.reason || 'TICKET_INVALID',
      });
    }

    const decodedUserId = ticketResult.userId;

    // ── 2. Log IP mismatch (không chặn) ──
    if (ticketResult.ipMismatch) {
      await writeAccessLog({
        userId: decodedUserId, fileId: null,
        action: 'ADMIN_2FA_IP_MISMATCH',
        ip,
        note: `IP bước 2 (${ip}) khác bước 1 (${ticketResult.issuedIp}) cho user ${decodedUserId} — chỉ log, không chặn`,
      });
      console.warn(`[SECURITY] IP mismatch cho 2FA user ${decodedUserId}: ${ticketResult.issuedIp} → ${ip}`);
    }

    // ── 3. Verify agent online (tự động fallback nếu device_id được chỉ định không online) ──
    let activeDeviceId = device_id;
    if (!isAgentOnline(activeDeviceId)) {
      const readyAgent = listAgents().find((a) => a.sensor_ready);
      if (readyAgent) {
        activeDeviceId = readyAgent.device_id;
      } else {
        return res.status(503).json({
          error: 'Máy quét vân tay chưa sẵn sàng.',
          agent_offline: true,
        });
      }
    }

    // ── 4. Lấy template vân tay của user ──
    const pool = await getPool();
    const fpRes = await pool.request()
      .input('uid', sql.VarChar(50), decodedUserId)
      .query(`SELECT template_enc FROM USER_FINGERPRINT WHERE user_id = @uid AND active = 1`);

    if (fpRes.recordset.length === 0) {
      return res.status(403).json({ error: 'Chưa đăng ký vân tay.' });
    }

    const templateBuffer = decryptTemplate(fpRes.recordset[0].template_enc, {
      userId: decodedUserId,
      action: 'ADMIN_LOGIN_2FA',
    });
    if (!templateBuffer) {
      console.error(`[admin-fp-verify] ❌ Template vân tay Admin (${decodedUserId}) hỏng hoặc sai FP_ENC_KEY.`);
      await writeAccessLog({
        userId: decodedUserId, fileId: null, action: 'LOGIN_FAIL_FP', ip,
        note: 'Admin 2FA thất bại: Template hỏng hoặc sai khóa mã hóa FP_ENC_KEY',
      });
      return res.status(500).json({
        error: 'Template vân tay bị hỏng hoặc sai khóa mã hóa hệ thống.',
        code: 'TEMPLATE_DECRYPT_FAILED',
      });
    }
    const templateB64 = templateBuffer.toString('base64');

    // ── 5. Gửi lệnh quét xuống Agent (kèm tự động fallback nếu thiết bị gặp DEVICE_OFFLINE) ──
    let scanResult;
    try {
      scanResult = await requestScan(activeDeviceId, {
        template_b64: templateB64,
        file_id: 'ADMIN_LOGIN',
        scan_id: req.headers['x-scan-id'],
      });

      // Nếu agent báo DEVICE_OFFLINE và có agent khác đang online có sensor -> tự động chuyển sang agent kia
      if (scanResult && scanResult.error === 'DEVICE_OFFLINE') {
        const fallbacks = listAgents().filter((a) => a.device_id !== activeDeviceId && a.sensor_ready);
        if (fallbacks.length > 0) {
          console.warn(`[admin-fp-verify] 🔄 Agent ${activeDeviceId} báo DEVICE_OFFLINE, tự động chuyển sang ${fallbacks[0].device_id}...`);
          activeDeviceId = fallbacks[0].device_id;
          scanResult = await requestScan(activeDeviceId, {
            template_b64: templateB64,
            file_id: 'ADMIN_LOGIN',
            scan_id: req.headers['x-scan-id'],
          });
        }
      }
    } catch (err) {
      if (err.message === 'AGENT_OFFLINE' || err.message === 'AGENT_DISCONNECTED') {
        return res.status(503).json({ error: 'Máy quét vừa mất kết nối.', agent_offline: true });
      }
      if (err.message === 'SCAN_TIMEOUT') {
        return res.status(408).json({ error: 'Hết thời gian chờ quét vân tay.', timeout: true });
      }
      throw err;
    }

    // ── 6. Quét sai vân tay hoặc lỗi thiết bị ──
    if (!scanResult.match) {
      if (scanResult.error === 'CANCELLED') {
        return res.status(409).json({ error: 'Yêu cầu đã bị hủy bởi thao tác mới.', cancelled: true });
      }
      if (scanResult.error === 'DEVICE_OFFLINE') {
        return res.status(503).json({
          error: 'Không tìm thấy đầu đọc vân tay ZK9500. Vui lòng kiểm tra cáp USB.',
          device_offline: true, agent_offline: true,
        });
      }
      if (scanResult.error === 'TIMEOUT') {
        return res.status(408).json({ error: 'Hết thời gian chờ quét vân tay.', timeout: true });
      }
      if (scanResult.error) {
        return res.status(500).json({ error: `Lỗi máy quét: ${scanResult.error}`, device_error: true });
      }

      // Quét sai vân tay (không khớp mẫu) -> ghi nhận lần thử
      const failInfo = await recordFailedAdmin2FAScan(temp_ticket);
      const remaining = Math.max(0, 3 - failInfo.failedAttempts);

      await writeAccessLog({
        userId: decodedUserId, fileId: null, action: 'LOGIN_FAIL_FP', ip,
        note: `Admin 2FA không khớp (score=${scanResult.score}, lần ${failInfo.failedAttempts}/3)`,
      });

      if (failInfo.burned) {
        return res.status(403).json({
          error: `Vân tay quản trị viên không khớp (score=${scanResult.score}). Đã quá 3 lần thử, phiên xác thực bị khóa. Vui lòng đăng nhập lại.`,
          score: scanResult.score,
          exhausted: true,
        });
      }

      return res.status(403).json({
        error: `Vân tay quản trị viên không khớp (score=${scanResult.score}). Còn ${remaining} lần thử.`,
        score: scanResult.score,
        remaining_attempts: remaining,
      });
    }

    // ── 6.5. Vân tay khớp! Đánh dấu ticket đã dùng (burn ticket, chống replay) ──
    await markAdmin2FATicketUsed(temp_ticket);

    // ── 7. Defense-in-depth: kiểm tra template vẫn tồn tại ──
    const fpCheckAgain = await pool.request()
      .input('uid', sql.VarChar(50), decodedUserId)
      .query(`SELECT 1 FROM USER_FINGERPRINT WHERE user_id = @uid AND active = 1`);
    if (fpCheckAgain.recordset.length === 0) {
      return res.status(403).json({
        error: 'Vân tay của bạn vừa bị xoá khỏi hệ thống. Vui lòng liên hệ USR-001.',
        code: 'FINGERPRINT_REMOVED_DURING_LOGIN',
      });
    }

    // ── 8. Lấy thông tin user và cấp JWT chính thức ──
    const uRes = await pool.request()
      .input('uid', sql.VarChar(50), decodedUserId)
      .query(`
        SELECT u.user_id, u.username, u.full_name, u.[rank] AS rank_name,
               u.[position], u.unit_id, u.status, u.clearance_level_id,
               un.name AS unit_name, sl.name AS clearance_name, sl.code AS clearance_code,
               CASE WHEN EXISTS (SELECT 1 FROM USER_FINGERPRINT uf WHERE uf.user_id = u.user_id AND uf.active = 1) THEN 1 ELSE 0 END AS has_fingerprint
        FROM [USER] u
        LEFT JOIN UNIT un ON un.unit_id = u.unit_id
        LEFT JOIN SECURITY_LEVEL sl ON sl.level_id = u.clearance_level_id
        WHERE u.user_id = @uid
      `);

    if (uRes.recordset.length === 0) return res.status(404).json({ error: 'Không tìm thấy user' });
    const user = uRes.recordset[0];
    user.has_fingerprint = user.has_fingerprint === 1;

    const rolesRes = await pool.request()
      .input('uid', sql.VarChar(50), user.user_id)
      .query(`SELECT r.role_id, r.name FROM USER_ROLE ur JOIN [ROLE] r ON r.role_id = ur.role_id
              WHERE ur.user_id = @uid AND (ur.expires_at IS NULL OR ur.expires_at > GETDATE())`);
    user.roles = rolesRes.recordset.map((x) => x.role_id);
    user.role_names = rolesRes.recordset.map((x) => x.name);

    const token = jwt.sign(
      { user_id: user.user_id, clearance_level_id: user.clearance_level_id, roles: user.roles, portal, jti: crypto.randomUUID() },
      JWT_SECRET, { expiresIn: JWT_EXPIRES_IN }
    );

    const match = JWT_EXPIRES_IN.match(/^(\d+)\s*([smhd])$/i);
    let ttlMs = 8 * 60 * 60 * 1000;
    if (match) {
      const n = parseInt(match[1], 10);
      const mult = { s: 1000, m: 60000, h: 3600000, d: 86400000 }[match[2].toLowerCase()] || 3600000;
      ttlMs = n * mult;
    }

    if (!(await portalModule.canEnterPortal(user.roles, portal))) {
      await writeAccessLog({
        userId: user.user_id, fileId: null, action: 'LOGIN_PORTAL_DENIED', ip,
        note: `Từ chối vào cổng "${portal}" (roles=${user.roles.join(',')}) — bước 2FA`,
      });
      return res.status(403).json({
        error: PORTAL_DENIED_MESSAGE[portal] || PORTAL_DENIED_MESSAGE[PORTAL_DATAHUB],
        code: 'PORTAL_FORBIDDEN',
        portal,
      });
    }

    if (await rejectIfAccountInUse(req, res, user.user_id, ip, portal)) return;

    await createSession({
      userId: user.user_id,
      clearanceLevelId: user.clearance_level_id,
      token, ip,
      userAgent: req.headers['user-agent'],
      expiresInMs: ttlMs,
        portal,
    });

    await writeAccessLog({
      userId: user.user_id, fileId: null, action: 'LOGIN_ADMIN_2FA', ip,
      note: `${user.full_name} (Đăng nhập Admin 2FA vân tay — opaque ticket)`,
    });

    const permissions = await getUserPermissions(user.user_id);

    // Cùng cấu hình cookie như handleLogin (đồng bộ secure flag với protocol).
    const sessionCookieOpts = {
      httpOnly: true,
      secure: COOKIE_SECURE,
      sameSite: 'strict',
      path: '/',
      maxAge: ttlMs,
    };
    // Cookie dùng chung giữa các tab → chỉ đặt cho cổng Dữ liệu số; cổng Đào tạo dùng Bearer (sessionStorage riêng từng tab),
    // nhờ vậy 2 tab đăng nhập 2 cổng khác nhau không ghi đè token của nhau.
    if (portal === PORTAL_DATAHUB) {
      res.cookie('qk7_session', token, sessionCookieOpts);
      res.cookie('token', token, sessionCookieOpts);
    }

    res.json({
      success: true, token, expires_in: JWT_EXPIRES_IN,
      user: { ...user, permissions, portal, allowed_portals: await portalModule.allowedPortals(user.roles) },
    });

  } catch (err) {
    console.error('[POST /api/auth/login/admin-fp-verify]', err);
    res.status(500).json({ error: 'Lỗi xác thực 2FA' });
  }
});



// ═══════════════════════════════════════════════════════════════
// [v5.1] XÁC THỰC MÃ PIN 6 SỐ CHO TÀI LIỆU CẤP 4-5
// ═══════════════════════════════════════════════════════════════
// Mỗi thao tác một bộ đếm riêng (5 lượt/phút/người): nhập sai PIN không làm kẹt việc xem lại hay gửi yêu cầu
const createPinLimiter = (name, action) => rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  keyGenerator: (req) => {
    // Ưu tiên user_id nếu đã xác thực, nếu không thì dùng IP đã chuẩn hóa
    const identifier = req.user?.user_id || ipKeyGenerator(req.ip);
    return `${identifier}:pin-${name}`;
  },
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: `Quá nhiều lần ${action}. Vui lòng thử lại sau 1 phút.`,
    code: 'PIN_RATE_LIMITED',
  },
});
const pinVerifyLimiter = createPinLimiter('verify', 'nhập mã PIN');
const pinRevealLimiter = createPinLimiter('reveal', 'xem lại mã PIN');
const pinRequestLimiter = createPinLimiter('request', 'gửi yêu cầu cấp mã PIN');

app.post('/api/auth/pin/verify', requireAuth, pinVerifyLimiter, async (req, res) => {
  try {
    const { pin_challenge_token, pin } = req.body;
    if (!pin_challenge_token || pin === undefined || pin === null) {
      return res.status(400).json({ error: 'Thiếu dữ liệu (token hoặc PIN)', code: 'PIN_MISSING_INPUT' });
    }
    const pinStr = String(pin).trim();
    if (!/^\d{6}$/.test(pinStr)) {
      return res.status(400).json({ error: 'Mã PIN phải gồm đúng 6 chữ số', code: 'PIN_INVALID_FORMAT' });
    }

    let decoded;
    try {
      decoded = jwt.verify(pin_challenge_token, JWT_SECRET);
      if (decoded.purpose !== 'pin_challenge') throw new Error('Sai purpose');
    } catch {
      return res.status(401).json({
        error: 'Phiên xác thực PIN đã hết hạn (2 phút). Vui lòng quét lại vân tay.',
        code: 'PIN_CHALLENGE_EXPIRED',
      });
    }
    if (decoded.user_id !== req.user.user_id) {
      return res.status(403).json({ error: 'Token không khớp người dùng', code: 'PIN_USER_MISMATCH' });
    }

    const pool = await getPool();
    const uRes = await pool.request()
      .input('uid', sql.VarChar(50), req.user.user_id)
      .query(`SELECT pin_hash FROM [USER] WHERE user_id = @uid`);
    const pinHash = uRes.recordset[0]?.pin_hash;
    if (!pinHash) {
      return res.status(403).json({
        error: 'Tài khoản chưa được cấp PIN. Vui lòng liên hệ Quản trị viên hoặc Nhân viên IT.',
        code: 'PIN_NOT_SET',
        needs_admin_pin: true,
      });
    }

    const pinOk = await bcrypt.compare(pinStr, pinHash);
    if (!pinOk) {
      await writeAccessLog({
        userId: req.user.user_id, fileId: decoded.file_id, action: 'PIN_FAIL',
        ip: getClientIp(req), note: `Sai mã PIN (Cấp ${decoded.security_level_id})`,
      });
      return res.status(401).json({ error: 'Mã PIN không đúng. Vui lòng kiểm tra lại.', code: 'PIN_INVALID' });
    }

    // PIN cấp theo cơ chế cũ chỉ có hash: nhập đúng một lần là xem lại được về sau (lỗi không chặn mở tài liệu)
    pinVault.rememberPin(req.user.user_id, pinStr, pinHash)
      .catch((e) => console.warn('[pin] không lưu được bản mã PIN:', e.message));

    // FP + PIN đều OK → cấp final token
    const fpToken = jwt.sign(
      {
        user_id: req.user.user_id,
        file_id: decoded.file_id,
        purpose: 'file_access',
        pin_verified: true,
      },
      JWT_SECRET,
      { expiresIn: FINGERPRINT_TOKEN_EXPIRES_IN }
    );

    await writeAccessLog({
      userId: req.user.user_id, fileId: decoded.file_id, action: 'PIN_OK',
      ip: getClientIp(req), note: `Xác thực PIN thành công (Cấp ${decoded.security_level_id})`,
    });

    res.json({
      success: true,
      fingerprint_token: fpToken,
      expires_in: FINGERPRINT_TOKEN_EXPIRES_IN,
    });
  } catch (err) {
    console.error('[POST /api/auth/pin/verify]', err);
    res.status(500).json({ error: err.message });
  }
});



// Bậc mở khoá thứ hai của chat AI: có token vân tay cấp 3 rồi, nhập PIN để thêm cấp 4-5 (không quét lại vân tay)
app.post('/api/auth/unlock/pin', requireAuth, pinVerifyLimiter, require('./src/unlock-pin').createUnlockPinHandler({
  jwt, secret: JWT_SECRET, getPool, sql, bcrypt, writeAccessLog, getClientIp, pinVault,
  expiresIn: FINGERPRINT_TOKEN_EXPIRES_IN, sessionExpiresIn: JWT_EXPIRES_IN,
}));

// ═══════════════════════════════════════════════════════════════
// [v5.1] USER GỬI YÊU CẦU CẤP PIN (khi chưa có pin_hash)
// ═══════════════════════════════════════════════════════════════
app.post('/api/pin/request', requireAuth, pinRequestLimiter, async (req, res) => {
    try {
        const pool = await getPool();
        const userId = req.user.user_id;
        const requestId = 'REQ-PIN-' + Date.now();

        // 1. Kiểm tra xem User này ĐÃ TỪNG có PIN chưa?
        const uRes = await pool.request()
            .input('uid', sql.VarChar(50), userId)
            .query(`SELECT pin_hash FROM [USER] WHERE user_id = @uid`);

        const hasPin = Boolean(uRes.recordset[0]?.pin_hash);

        // Quên mã mà mã còn xem lại được: tự quét vân tay để xem, không cần gửi yêu cầu
        if (hasPin && await pinVault.ready() && (await pinVault.readStoredPin(userId)).pin) {
            return res.status(409).json({
                error: 'Bạn đã có mã PIN. Vào menu tài khoản, mục Gửi yêu cầu hỗ trợ, và quét vân tay để xem lại. Nếu nghi bị lộ mã, hãy liên hệ Quản trị viên hoặc Nhân viên IT để được cấp mã mới.',
                code: 'PIN_VIEWABLE',
            });
        }

        // 2. PHÂN LOẠI NỘI DUNG
        const requestSummary = hasPin
            ? 'Yêu cầu cấp mã PIN mới (mã cũ không xem lại được)'
            : 'Yêu cầu cấp mã PIN lần đầu';

        // 3. Chống spam
        const check = await pool.request()
            .input('uid', sql.VarChar(50), userId)
            .query(`SELECT 1 FROM APPROVAL_REQUEST WHERE requester_id = @uid AND status = 'PENDING' AND required_permission = 'PERM-USR-08'`);
        
        if (check.recordset.length > 0) {
            return res.status(400).json({ error: 'Bạn đã gửi yêu cầu rồi. Vui lòng chờ Quản trị viên hoặc Nhân viên IT xử lý.' });
        }

        // 4. Insert vào bảng APPROVAL_REQUEST
        await pool.request()
            .input('rid', sql.VarChar(50), requestId)
            .input('uid', sql.VarChar(50), userId)
            .input('path', sql.VarChar(500), `/api/admin/users/${userId}/pin/generate`)
            .input('summary', sql.NVarChar(500), requestSummary)
            .query(`
                INSERT INTO APPROVAL_REQUEST (request_id, requester_id, required_permission, http_method, http_path, target_summary, status)
                VALUES (@rid, @uid, 'PERM-USR-08', 'POST', @path, @summary, 'PENDING')
            `);

        await writeAccessLog({ userId, action: 'PIN_REQUEST', ip: getClientIp(req), note: `Gửi yêu cầu: ${requestSummary}` });
        res.json({ success: true, request_id: requestId, message: 'Đã gửi yêu cầu' });
    } catch (e) {
        console.error('[POST /api/pin/request]', e);
        res.status(500).json({ error: e.message });
    }
});


app.post('/api/auth/logout', requireAuth, async (req, res) => {
  try {
    await revokeAllUserSessions(req.user.user_id, req.user.user_id, 'LOGOUT');
    await writeAccessLog({
      userId: req.user.user_id, fileId: null, action: 'LOGOUT',
      ip: getClientIp(req), note: 'Đăng xuất chủ động',
    });
    const clearOpts = { path: '/', httpOnly: true, secure: COOKIE_SECURE, sameSite: 'strict' };
    res.clearCookie('qk7_session', clearOpts);
    res.clearCookie('qk7_token', clearOpts);
    res.clearCookie('token', clearOpts);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Nhịp tim nhẹ: trình duyệt đang mở gọi định kỳ để phiên được tính là "đang dùng"
// (requireAuth tự cập nhật last_seen_at). Đóng trình duyệt → dừng gọi → hết cửa sổ ACCOUNT_IN_USE_WINDOW_MINUTES.
app.get('/api/admin/perf', requireAuth, perfTiming.reportHandler);
app.use('/api/admin/perf', requireAuth, perfTiming.monitorRouter(getPool));

app.get('/api/auth/ping', requireAuth, (req, res) => {
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, async (req, res) => {
  try {
    const pool = await getPool();
    const r = await pool.request()
      .input('u', sql.VarChar(50), req.user.user_id)
      .query(`
        SELECT u.user_id, u.username, u.full_name, u.[rank] AS rank_name, u.[position],
               u.unit_id, un.name AS unit_name, u.status, u.clearance_level_id,
               sl.name AS clearance_name, sl.code AS clearance_code,
               CASE WHEN EXISTS (SELECT 1 FROM USER_FINGERPRINT uf WHERE uf.user_id = u.user_id AND uf.active = 1)
                    THEN 1 ELSE 0 END AS has_fingerprint
        FROM [USER] u
        LEFT JOIN UNIT un ON un.unit_id = u.unit_id
        LEFT JOIN SECURITY_LEVEL sl ON sl.level_id = u.clearance_level_id
        WHERE u.user_id = @u
      `);
    if (r.recordset.length === 0) return res.status(404).json({ error: 'Không tìm thấy user' });
    const user = r.recordset[0];

    const rolesRes = await pool.request()
      .input('u', sql.VarChar(50), user.user_id)
      .query(`SELECT r.role_id, r.name FROM USER_ROLE ur JOIN [ROLE] r ON r.role_id = ur.role_id
              WHERE ur.user_id = @u AND (ur.expires_at IS NULL OR ur.expires_at > GETDATE())`);
    user.roles = rolesRes.recordset.map((x) => x.role_id);
    user.role_names = rolesRes.recordset.map((x) => x.name);
    user.has_fingerprint = user.has_fingerprint === 1;

    user.permissions = await getUserPermissions(user.user_id);
    user.portal = req.user.portal || PORTAL_DATAHUB; // cổng của phiên hiện tại (lấy từ token)
    user.allowed_portals = await portalModule.allowedPortals(user.roles);

    res.json(user);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════════════════════════════
// FINGERPRINT VERIFY
// ═══════════════════════════════════════════════════════════════
app.post('/api/auth/fingerprint/verify', requireAuth, requirePermission('FP_VERIFY'), async (req, res) => {
  try {
    const { file_id } = req.body;
    const deviceId = req.headers['x-device-fp'];
    if (!file_id) return res.status(400).json({ error: 'Thiếu file_id' });
    if (!deviceId) {
      return res.status(400).json({
        error: 'Chưa kết nối máy quét vân tay trên máy này. Vui lòng bật Fingerprint Agent.',
        agent_offline: true,
      });
    }

    // "LEVEL:3" = bậc mở khoá cấp 3 bằng vân tay trong chat AI (không gắn với tài liệu nào).
    // Cấp 4-5 mở thêm bằng PIN ở /api/auth/unlock/pin, không đi qua đây. Chuỗi khác đi theo nhánh tài liệu như cũ.
    const levelMatch = /^LEVEL:(3)$/.exec(String(file_id));
    const unlockLevel = levelMatch ? Number(levelMatch[1]) : 0;
    // Nhật ký không ghi mã giả này vào cột file_id (cột liên kết với tài liệu)
    const logFileId = unlockLevel ? null : file_id;

    const pool = await getPool();

    let security_level_id = 1;
    let isDeleted = false;

    if (unlockLevel) {
      security_level_id = unlockLevel;
    } else {
    // 1. Ưu tiên check DIGITAL_LECTURE trước (vì đây là ngữ cảnh bài giảng)
    const lecRes = await pool.request()
      .input('file_id', sql.VarChar(50), file_id)
      .query(`SELECT security_level_id FROM DIGITAL_LECTURE
              WHERE lecture_id = @file_id`);     // ⚠️ THIẾU "OR document_id = @file_id"

    if (lecRes.recordset.length > 0) {
      security_level_id = lecRes.recordset[0].security_level_id;
    } else {
      // 2. Nếu không phải bài giảng → check DOCUMENT
      const docRes = await pool.request()
        .input('file_id', sql.VarChar(50), file_id)
        .query(`SELECT security_level_id, deleted_at FROM DOCUMENT WHERE file_id = @file_id`);

      if (docRes.recordset.length > 0) {
        security_level_id = docRes.recordset[0].security_level_id;
        isDeleted = Boolean(docRes.recordset[0].deleted_at);
      } else {
        return res.status(404).json({ error: 'Không tìm thấy tài liệu hoặc bài giảng' });
      }
    }
    }

    const isAdminUser = (req.user.roles || []).includes('ROL-01');
    if (isDeleted && !isAdminUser) {
      return res.status(404).json({ error: 'Tài liệu không tồn tại hoặc đã bị xóa' });
    }

    // [SECURITY] Không cấp token vân tay cho tài liệu vượt cấp mật của chính người dùng
    // (trước đây thiếu kiểm tra này → quét vân tay xong dùng token để đọc tài liệu quá cấp)
    if (security_level_id > (req.user.clearance_level_id || 0)) {
      await writeAccessLog({
        userId: req.user.user_id, fileId: logFileId, action: 'DENIED',
        ip: getClientIp(req), note: `Yêu cầu quét vân tay cho tài liệu Cấp ${security_level_id} vượt cấp mật của người dùng`,
      });
      return res.status(403).json({ error: 'Không có quyền truy cập tài liệu này' });
    }

    if (security_level_id < 3) {
      return res.json({ success: true, required: false, fingerprint_token: null });
    }

    const fpRes = await pool.request()
      .input('uid', sql.VarChar(50), req.user.user_id)
      .query(`SELECT template_enc FROM USER_FINGERPRINT WHERE user_id = @uid AND active = 1`);
    if (fpRes.recordset.length === 0) {
      return res.status(403).json({ error: 'Bạn chưa đăng ký vân tay. Vui lòng liên hệ quản trị viên.', needs_enroll: true });
    }

    const templateBuffer = decryptTemplate(fpRes.recordset[0].template_enc, {
      userId: req.user.user_id,
      action: 'FILE_VERIFY',
      fileId: file_id,
    });
    if (!templateBuffer || templateBuffer.length < 100) {
      console.error(`[fingerprint/verify] ❌ Template vân tay của user (${req.user.user_id}) bị hỏng hoặc sai khóa mã hóa FP_ENC_KEY.`);
      await writeAccessLog({
        userId: req.user.user_id,
        fileId: logFileId,
        action: 'VERIFY_FAIL_FP',
        ip: getClientIp(req),
        note: 'Xác thực vân tay thất bại: Template vân tay bị hỏng hoặc sai khóa mã hóa FP_ENC_KEY'
      });
      return res.status(500).json({
        error: 'Template vân tay bị hỏng hoặc sai khóa mã hóa. Vui lòng enroll lại.',
        code: 'TEMPLATE_DECRYPT_FAILED',
        details: 'Không thể giải mã template vân tay bằng khóa FP_ENC_KEY hiện tại.'
      });
    }
    const templateB64 = templateBuffer.toString('base64');

    let activeDeviceId = deviceId;
    if (!isAgentOnline(activeDeviceId)) {
      const readyAgent = listAgents().find((a) => a.sensor_ready);
      if (readyAgent) {
        activeDeviceId = readyAgent.device_id;
      } else {
        return res.status(503).json({ error: 'Máy quét vân tay chưa sẵn sàng.', agent_offline: true });
      }
    }

    let scanResult;
    try {
      scanResult = await requestScan(activeDeviceId, { template_b64: templateB64, file_id: 'VERIFY', scan_id: req.headers['x-scan-id'] });
      if (scanResult && scanResult.error === 'DEVICE_OFFLINE') {
        const fallbacks = listAgents().filter((a) => a.device_id !== activeDeviceId && a.sensor_ready);
        if (fallbacks.length > 0) {
          console.warn(`[fingerprint/verify] 🔄 Agent ${activeDeviceId} báo DEVICE_OFFLINE, tự động chuyển sang ${fallbacks[0].device_id}...`);
          activeDeviceId = fallbacks[0].device_id;
          scanResult = await requestScan(activeDeviceId, { template_b64: templateB64, file_id: 'VERIFY', scan_id: req.headers['x-scan-id'] });
        }
      }
    } catch (err) {
      if (err.message === 'AGENT_OFFLINE' || err.message === 'AGENT_DISCONNECTED') {
        return res.status(503).json({ error: 'Máy quét vừa mất kết nối.', agent_offline: true });
      }
      if (err.message === 'SCAN_TIMEOUT') {
        await writeAccessLog({
          userId: req.user.user_id, fileId: logFileId, action: 'FINGERPRINT_FAIL',
          ip: getClientIp(req), note: 'Timeout chờ quét',
        });
        return res.status(408).json({ error: 'Hết thời gian chờ quét vân tay.' });
      }
      throw err;
    }

    if (!scanResult.match) {
      if (scanResult.error === 'CANCELLED') {
        return res.status(409).json({ error: 'Yêu cầu đã bị hủy bởi thao tác mới.', cancelled: true });
      }
      if (scanResult.error === 'DEVICE_OFFLINE') {
        await writeAccessLog({
          userId: req.user.user_id, fileId: logFileId, action: 'FINGERPRINT_FAIL',
          ip: getClientIp(req), note: 'Lỗi: DEVICE_OFFLINE',
        });
        return res.status(503).json({
          error: 'Không tìm thấy hoặc chưa mở được đầu đọc vân tay ZK9500. Vui lòng kiểm tra lại kết nối cáp USB.',
          device_offline: true,
          agent_offline: true,
        });
      }
      if (scanResult.error === 'TIMEOUT') {
        await writeAccessLog({
          userId: req.user.user_id, fileId: logFileId, action: 'FINGERPRINT_FAIL',
          ip: getClientIp(req), note: 'Timeout chờ quét',
        });
        return res.status(408).json({
          error: 'Hết thời gian chờ quét vân tay (quá 30 giây). Vui lòng thử lại.',
          timeout: true,
        });
      }
      if (scanResult.error) {
        await writeAccessLog({
          userId: req.user.user_id, fileId: logFileId, action: 'FINGERPRINT_FAIL',
          ip: getClientIp(req), note: `Lỗi thiết bị: ${scanResult.error}`,
        });
        return res.status(500).json({
          error: `Lỗi máy quét vân tay: ${scanResult.error}`,
          device_error: true,
        });
      }

      const note = `Không khớp (score=${scanResult.score})`;
      await writeAccessLog({
        userId: req.user.user_id, fileId: logFileId, action: 'FINGERPRINT_FAIL',
        ip: getClientIp(req), note,
      });
      return res.status(403).json({
        error: `Vân tay không khớp (score=${scanResult.score}). Vui lòng thử lại.`,
        score: scanResult.score,
      });
    }

    // ═══════════════════════════════════════════════════════════════
    // [v5.1] Cấp 4-5: kiểm tra PIN trước khi cấp token
    // ═══════════════════════════════════════════════════════════════
    if (security_level_id >= 4) {                                      // ← MỚI
      const pinRes = await pool.request()
        .input('uid', sql.VarChar(50), req.user.user_id)
        .query(`SELECT pin_hash FROM [USER] WHERE user_id = @uid`);
      const pinHash = pinRes.recordset[0]?.pin_hash;

      // Chưa có PIN → ghi log yêu cầu Admin cấp, từ chối
      if (!pinHash) {
        await writeAccessLog({
          userId: req.user.user_id, fileId: logFileId, action: 'PIN_REQUEST',
          ip: getClientIp(req),
          note: `Vân tay OK nhưng chưa có PIN — cần Quản trị viên hoặc Nhân viên IT cấp (Cấp ${security_level_id})`,
        });
        return res.status(403).json({
          error: 'Tài khoản chưa được cấp mã PIN. Vui lòng gửi yêu cầu đến Quản trị viên hoặc Nhân viên IT để được cấp PIN trước khi mở tài liệu Cấp 4-5.',
          code: 'PIN_NOT_SET',
          needs_admin_pin: true,
        });
      }

      // Đã có PIN → cấp challenge token 2 phút
      const pinChallenge = jwt.sign(
        {
          user_id: req.user.user_id,
          file_id: logFileId,
          security_level_id: security_level_id,                        // ← MỚI
          purpose: 'pin_challenge',
        },
        JWT_SECRET,
        { expiresIn: '2m' }
      );

      await writeAccessLog({
        userId: req.user.user_id, fileId: logFileId, action: 'FINGERPRINT_OK_PIN_PENDING',
        ip: getClientIp(req),
        note: `FP OK (score=${scanResult.score}, device=${deviceId}) — chờ PIN (Cấp ${security_level_id})`,  // ← MỚI
      });

      return res.json({
        success: true,
        required: true,
        require_pin: true,
        pin_challenge_token: pinChallenge,
        pin_expires_in: '2m',
        score: scanResult.score,
        security_level_id: security_level_id,                          // ← MỚI
      });
    }

// ─── Level 3 (hoặc thấp hơn): cấp token ngay như cũ ───
// Mở khoá cấp 3 cho chat AI: token riêng (purpose khác nên không dùng được để mở tệp nào)
// Token mở khoá chat AI không hết hạn theo giờ: gắn với phiên đăng nhập (sid), đăng xuất hoặc đăng nhập lại là mất.
// Phiên cũ không có mã phiên thì giữ hạn ngắn như trước. Token mở một tệp (file_access) vẫn hạn ngắn.
const unlockTerms = unlockLevel ? unlockTokenTerms({ user: req.user, expiresIn: FINGERPRINT_TOKEN_EXPIRES_IN, sessionExpiresIn: JWT_EXPIRES_IN }) : null;
const fpToken = jwt.sign(
  unlockLevel
    ? { user_id: req.user.user_id, level: unlockLevel, purpose: 'level_unlock', ...unlockTerms.claims }
    : { user_id: req.user.user_id, file_id, purpose: 'file_access' },
  JWT_SECRET, { expiresIn: unlockTerms ? unlockTerms.expiresIn : FINGERPRINT_TOKEN_EXPIRES_IN }
);

await writeAccessLog({
  userId: req.user.user_id, fileId: logFileId, action: 'FINGERPRINT_OK',
  ip: getClientIp(req),
  note: `OK (score=${scanResult.score}, device=${deviceId})${unlockLevel ? ` — mở khoá chat AI cấp ${unlockLevel}` : ''}`,
});

res.json({
  success: true, required: true,
  fingerprint_token: fpToken, expires_in: unlockTerms?.bySession ? null : FINGERPRINT_TOKEN_EXPIRES_IN,
  score: scanResult.score,
});
  } catch (err) {
    console.error('[fingerprint/verify]', err);
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════════════════════════════
// FINGERPRINT AGENTS — PUBLIC endpoint (fix iPad & Admin 2FA Login)
// ═══════════════════════════════════════════════════════════════
app.get('/api/fingerprint/agents-online', (req, res) => {
  const agents = listAgents();
  res.json({ items: agents.map((a) => ({ device_id: a.device_id, sensor_ready: a.sensor_ready })) });
});

app.get('/api/fingerprint/device-id', (req, res) => {
  const agents = listAgents();
  // Ưu tiên agent có phần cứng ZK9500 sẵn sàng
  const readyAgent = agents.find((a) => a.sensor_ready) || agents[0];
  if (readyAgent) {
    return res.json({ device_id: readyAgent.device_id, service: 'qk7-fingerprint-gateway' });
  }
  return res.status(503).json({ error: 'Chưa kết nối máy quét vân tay.', code: 'AGENT_OFFLINE' });
});

// Số lần quét sai của lượt quét đang chờ, để giao diện rung hình vân tay ngay khi quét sai
app.get('/api/fingerprint/scan-progress', (req, res) => {
  res.json({ misses: getScanMisses(req.headers['x-scan-id']) });
});

// ═══════════════════════════════════════════════════════════════
// FINGERPRINT ADMIN
// ═══════════════════════════════════════════════════════════════
app.post('/api/admin/fingerprint/enroll/:userId', requireAuth, requirePermission('FP_ENROLL'), async (req, res) => {
  try {
    const targetUserId = req.params.userId;
    const deviceId = req.headers['x-device-fp'];
    if (!deviceId) return res.status(400).json({ error: 'Chưa kết nối máy quét.', agent_offline: true });
    if (!isAgentOnline(deviceId)) return res.status(503).json({ error: 'Agent chưa online.', agent_offline: true });

    const pool = await getPool();
    const uRes = await pool.request()
      .input('uid', sql.VarChar(50), targetUserId)
      .query(`SELECT user_id, full_name FROM [USER] WHERE user_id = @uid`);
    if (uRes.recordset.length === 0) return res.status(404).json({ error: 'Không tìm thấy user' });

    let enrollResult;
    try {
      enrollResult = await requestEnroll(deviceId, { user_id: targetUserId, timeout_seconds: 60 });
    } catch (err) {
      if (err.message === 'AGENT_OFFLINE' || err.message === 'AGENT_DISCONNECTED')
        return res.status(503).json({ error: 'Agent mất kết nối.', agent_offline: true });
      if (err.message === 'ENROLL_TIMEOUT')
        return res.status(408).json({ error: 'Hết thời gian chờ quét 3 lần (60s).' });
      throw err;
    }

    if (!enrollResult.success || !enrollResult.template_b64) {
      if (enrollResult.error === 'CANCELLED') return res.status(409).json({ error: 'Yêu cầu bị hủy.', cancelled: true });
      return res.status(400).json({ error: enrollResult.error || 'Enroll thất bại' });
    }

    const templateBuffer = Buffer.from(enrollResult.template_b64, 'base64');
    const encrypted = encryptTemplate(templateBuffer);

    await pool.request()
      .input('uid', sql.VarChar(50), targetUserId)
      .input('tpl', sql.NVarChar(sql.MAX), encrypted)
      .query(`
        MERGE USER_FINGERPRINT AS t
        USING (SELECT @uid AS user_id) AS s ON t.user_id = s.user_id
        WHEN MATCHED THEN UPDATE SET template_enc = @tpl, active = 1, enrolled_at = GETDATE()
        WHEN NOT MATCHED THEN INSERT (user_id, template_enc, active) VALUES (@uid, @tpl, 1);
      `);

    await writeAccessLog({
      userId: req.user.user_id, fileId: null, action: 'FINGERPRINT_ENROLL',
      ip: getClientIp(req), note: `Enroll vân tay cho ${targetUserId} qua ${deviceId}`,
    });

    res.json({ success: true, user_id: targetUserId });
  } catch (err) {
    console.error('[admin/fingerprint/enroll]', err);
    res.status(500).json({ error: err.message });
  }
});



// ═══════════════════════════════════════════════════════════════
// MÃ PIN: cấp / đổi (Admin hoặc người có quyền) — chính chủ xem lần đầu, xem lại bằng vân tay
// ═══════════════════════════════════════════════════════════════
require('./src/quick-login')(app, { sql, getPool });

require('./src/password-routes')(app, {
  sql, getPool, requireAuth, writeAccessLog, getClientIp, revokeAllUserSessions,
});

require('./src/pin-routes')(app, {
  sql, getPool, requireAuth, pinRevealLimiter, pinVault, writeAccessLog, getClientIp,
  decryptTemplate, requestScan, isAgentOnline,
});

app.get('/api/admin/fingerprint/enroll-status', requireAuth, requirePermission('FP_ENROLL'), (req, res) => {
  const deviceId = req.query.deviceId || req.headers['x-device-fp'];
  res.json(getEnrollProgress(deviceId));
});

app.get('/api/admin/fingerprint/agents', requireAuth, requirePermission('FP_AGENTS_VIEW'), (req, res) => {
  res.json({ items: listAgents() });
});

app.get('/api/admin/fingerprint/status/:userId', requireAuth, requirePermission('FP_ENROLL'), async (req, res) => {
  try {
    const pool = await getPool();
    const r = await pool.request()
      .input('uid', sql.VarChar(50), req.params.userId)
      .query(`SELECT user_id, active, enrolled_at FROM USER_FINGERPRINT WHERE user_id = @uid AND active = 1`);
    const hasFp = r.recordset.length > 0;
    res.json({
      user_id: req.params.userId,
      has_fingerprint: hasFp,
      enrolled_at: hasFp ? r.recordset[0].enrolled_at : null,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════════════════════════════
// SYSTEM ROUTES
// ═══════════════════════════════════════════════════════════════
// [FIX FINDING #4] GET /health cho scanner & automation nhận diện trạng thái xác thực
app.get('/health', (req, res) => {
  let rawToken = null;
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    rawToken = authHeader.slice(7).trim();
  } else if (req.headers.cookie) {
    const match = req.headers.cookie.match(/(?:^|;\s*)(?:qk7_session|qk7_token|token)=([^;]+)/);
    if (match) rawToken = decodeURIComponent(match[1]).trim();
  }
  let authenticated = false;
  if (rawToken) {
    try {
      jwt.verify(rawToken, JWT_SECRET);
      authenticated = true;
    } catch {}
  }
  res.json({
    status: 'ok',
    authenticated,
  });
});

app.get('/api/health', async (req, res) => {
  try {
    const pool = await getPool();
    const r = await pool.request().query(`SELECT DB_NAME() AS db, GETDATE() AS now`);
    res.json({
      status: 'ok',
      ok: true,
      authenticated: Boolean(req.user?.is_authenticated),
      ...r.recordset[0]
    });
  } catch (e) {
    res.status(500).json({ status: 'error', ok: false, error: e.message });
  }
});

if (appMode.testEndpoints) {
  app.get('/api/test-http-error/:code', (req, res) => {
    const code = parseInt(req.params.code, 10) || 500;
    const msg = req.query.msg || `Mô phỏng lỗi HTTP ${code}`;
    return res.status(code).json({ ok: false, code, error: msg, timestamp: new Date().toISOString() });
  });
}

app.get('/api/meta', async (req, res) => {
  try {
    const pool = await getPool();

    // Lấy cấp độ bảo mật của user (nếu đã đăng nhập hoặc gửi Bearer token)
    let userClearance = null;
    if (req.user?.is_authenticated) {
      userClearance = req.user.clearance_level_id || 1;
    } else {
      const authHeader = req.headers.authorization;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        const token = authHeader.slice(7).trim();
        try {
          const decoded = jwt.verify(token, JWT_SECRET);
          if (decoded && decoded.clearance_level_id) {
            userClearance = decoded.clearance_level_id;
          }
        } catch (_) {}
      }
    }

    const levelQuery = (userClearance && !req.query.all)
      ? `SELECT level_id, code, name FROM SECURITY_LEVEL WHERE level_id <= ${parseInt(userClearance, 10)} ORDER BY level_id`
      : `SELECT level_id, code, name FROM SECURITY_LEVEL ORDER BY level_id`;

    const [types, units, levels, ranks, positions] = await Promise.all([
      pool.request().query(`SELECT type_id, name, description FROM DOCUMENT_TYPE ORDER BY name`),
      pool.request().query(`SELECT u.unit_id, u.name, u.parent_id, u.unit_type, p.name AS parent_name FROM UNIT u LEFT JOIN UNIT p ON p.unit_id = u.parent_id ORDER BY u.name`),
      pool.request().query(levelQuery),
      pool.request().query(`SELECT rank_id, name, sort_order FROM MILITARY_RANK WHERE active = 1 ORDER BY sort_order, name`),
      pool.request().query(`SELECT position_id, name, sort_order FROM MILITARY_POSITION WHERE active = 1 ORDER BY sort_order, name`),
    ]);
    res.json({
      types: types.recordset, units: units.recordset, levels: levels.recordset,
      ranks: ranks.recordset, positions: positions.recordset,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ═══════════════════════════════════════════════════════════════
// DOCUMENT ROUTES
// ═══════════════════════════════════════════════════════════════
app.get('/api/documents', async (req, res) => {
  if (!(await docViewGate(req, res, 'DOC_VIEW'))) return;
  try {
    const pool = await getPool();
    const r = pool.request();
    let query = `
      SELECT d.file_id, d.document_code, d.title,
             d.doc_type_id, dt.name AS doc_type_name,
             d.issued_date, d.issuing_unit_id, u.name AS unit_name,
             d.signer, d.file_size, d.summary,
             d.security_level_id, sl.name AS security_name,
             d.created_at, d.updated_at
      FROM DOCUMENT d
      LEFT JOIN DOCUMENT_TYPE dt ON dt.type_id = d.doc_type_id
      LEFT JOIN UNIT u ON u.unit_id = d.issuing_unit_id
      JOIN SECURITY_LEVEL sl ON sl.level_id = d.security_level_id
      WHERE d.security_level_id <= @clearance
        AND d.deleted_at IS NULL
        AND d.file_id NOT LIKE 'DOC-LEC-%'
        AND d.file_id NOT LIKE 'LIB-%'
    `;
    r.input('clearance', sql.Int, req.user.clearance_level_id);
    if (req.query.q) {
      query += ` AND (d.document_code LIKE '%' + @q + '%' OR d.title LIKE N'%' + @q + N'%' OR d.summary LIKE N'%' + @q + N'%' OR u.name LIKE N'%' + @q + N'%' OR d.signer LIKE N'%' + @q + N'%')`;
      r.input('q', sql.NVarChar(500), req.query.q);
    }
    if (req.query.code) { query += ` AND d.document_code LIKE '%' + @code + '%'`; r.input('code', sql.NVarChar(100), req.query.code); }
    if (req.query.title) { query += ` AND d.title LIKE N'%' + @title + N'%'`; r.input('title', sql.NVarChar(500), req.query.title); }
    if (req.query.type) { query += ` AND d.doc_type_id = @type`; r.input('type', sql.VarChar(20), req.query.type); }
    if (req.query.unit) {
      if (req.query.unit === 'U-BGH' || req.query.unit === 'BGH-TQSQK') {
        query += ` AND (d.issuing_unit_id IN ('BGH-TQSQK', 'U-BGH', 'TQS', 'TQS-QK7', 'U-TQS'))`;
      } else if (req.query.include_children === 'true' || req.query.include_children === '1') {
        const subtree = await getSubtreeUnits(req.query.unit);
        if (subtree.length > 0) {
          const params = subtree.map((_, i) => `@u_${i}`);
          query += ` AND d.issuing_unit_id IN (${params.join(', ')})`;
          subtree.forEach((uId, i) => r.input(`u_${i}`, sql.NVarChar(50), uId));
        } else {
          query += ` AND d.issuing_unit_id = @unit`;
          r.input('unit', sql.NVarChar(50), req.query.unit);
        }
      } else {
        query += ` AND d.issuing_unit_id = @unit`;
        r.input('unit', sql.NVarChar(50), req.query.unit);
      }
    }
    if (req.query.from) { query += ` AND d.issued_date >= @from`; r.input('from', sql.Date, req.query.from); }
    if (req.query.to) { query += ` AND d.issued_date <= @to`; r.input('to', sql.Date, req.query.to); }
    if (req.query.lv) {
      const requestedLv = parseInt(req.query.lv, 10);
      if (requestedLv <= req.user.clearance_level_id) {
        query += ` AND d.security_level_id = @lv`;
        r.input('lv', sql.Int, requestedLv);
      } else {
        query += ` AND 1 = 0`;
      }
    }
    query += ` ORDER BY d.issued_date DESC, d.document_code`;
    const result = await r.query(query);
    res.json({ total: result.recordset.length, items: result.recordset });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/documents/my-unit', requireAuth, requirePermission('DOC_VIEW'), async (req, res) => {
  try {
    const scope = await getUserUnitScope(req.user);
    const pool = await getPool();
    let targetUnitId = null, canSelectUnit = false;

    if (scope.restricted) {
      targetUnitId = scope.root_unit;
    } else if (scope.no_unit) {
      return res.status(403).json({ error: 'Tài khoản chưa được gán đơn vị.', no_unit: true });
    } else {
      canSelectUnit = true;
      targetUnitId = (req.query.unit_id || '').trim() || (await resolveUserUnitId(req.user)) || (await getRootUnitId());
    }
    if (!targetUnitId) return res.status(400).json({ error: 'Không xác định được đơn vị.' });

    const queryUnitIds = await getUnitWithInheritedUnits(targetUnitId);
    if (queryUnitIds.length === 0) return res.status(404).json({ error: `Đơn vị ${targetUnitId} không tồn tại.`, not_found: true });

    const r = pool.request();
    const unitParams = queryUnitIds.map((_, i) => `@u${i}`).join(',');
    queryUnitIds.forEach((u, i) => r.input(`u${i}`, sql.NVarChar(50), u));

    let query = `
      SELECT d.file_id, d.document_code, d.title, d.doc_type_id, dt.name AS doc_type_name,
             d.issued_date, d.issuing_unit_id, u.name AS unit_name, d.signer, d.file_size, d.summary,
             d.security_level_id, sl.name AS security_name, d.created_at, d.updated_at
      FROM DOCUMENT d
      LEFT JOIN DOCUMENT_TYPE dt ON dt.type_id = d.doc_type_id
      LEFT JOIN UNIT u ON u.unit_id = d.issuing_unit_id
      JOIN SECURITY_LEVEL sl ON sl.level_id = d.security_level_id
      WHERE d.security_level_id <= @clearance
        AND d.issuing_unit_id IN (${unitParams})
        AND d.deleted_at IS NULL
        AND d.file_id NOT LIKE 'DOC-LEC-%'
        AND d.file_id NOT LIKE 'LIB-%'
    `;
    r.input('clearance', sql.Int, req.user.clearance_level_id);
    if (req.query.q) {
      query += ` AND (d.document_code LIKE '%' + @q + '%' OR d.title LIKE N'%' + @q + N'%' OR d.summary LIKE N'%' + @q + N'%' OR u.name LIKE N'%' + @q + N'%' OR d.signer LIKE N'%' + @q + N'%')`;
      r.input('q', sql.NVarChar(500), req.query.q);
    }
    if (req.query.type) { query += ` AND d.doc_type_id = @type`; r.input('type', sql.VarChar(20), req.query.type); }
    if (req.query.from) { query += ` AND d.issued_date >= @from`; r.input('from', sql.Date, req.query.from); }
    if (req.query.to) { query += ` AND d.issued_date <= @to`; r.input('to', sql.Date, req.query.to); }
    if (req.query.lv) {
      const requestedLv = parseInt(req.query.lv, 10);
      if (requestedLv <= req.user.clearance_level_id) {
        query += ` AND d.security_level_id = @lv`;
        r.input('lv', sql.Int, requestedLv);
      } else {
        query += ` AND 1 = 0`;
      }
    }
    query += ` ORDER BY d.issued_date DESC, d.document_code`;
    const result = await r.query(query);

    const unitRes = await pool.request()
      .input('uid', sql.NVarChar(50), targetUnitId)
      .query(`
        SELECT u.unit_id, u.name, u.parent_id, p.name AS parent_name
        FROM UNIT u
        LEFT JOIN UNIT p ON p.unit_id = u.parent_id
        WHERE u.unit_id = @uid
      `);

    res.json({
      total: result.recordset.length,
      items: result.recordset,
      unit: unitRes.recordset[0] || { unit_id: targetUnitId, name: targetUnitId },
      subtree_unit_ids: queryUnitIds,
      can_select_unit: canSelectUnit,
      selected_unit_id: targetUnitId,
    });
  } catch (err) {
    console.error('[GET /api/documents/my-unit]', err);
    res.status(500).json({ error: err.message });
  }
});

// Báo cáo tài liệu trùng (chỉ đọc, chỉ Admin) — phải đặt TRƯỚC '/api/documents/:fileId'
const { createDuplicateReportHandler, findPendingDuplicates, maskDuplicate } = require('./src/duplicate-docs');
const { kiemTraNgay } = require('./src/ngay-hop-le');
app.get('/api/documents/duplicates', requireAuth, createDuplicateReportHandler({ resolveUserRoles: (user) => resolveUserRoles(user) }));

app.get('/api/documents/trash', requireAuth, requirePermission('DOC_TRASH_VIEW'), async (req, res) => {
  try {
    const pool = await getPool();
    const r = await pool.request()
      .input('clearance', sql.Int, req.user.clearance_level_id)
      .query(`
        SELECT d.file_id, d.document_code, d.title, d.security_level_id, sl.name AS security_name,
               d.original_name, d.file_size, d.deleted_at, d.deleted_reason,
               u.full_name AS deleted_by_name, d.issuing_unit_id, un.name AS unit_name
        FROM DOCUMENT d
        LEFT JOIN SECURITY_LEVEL sl ON sl.level_id = d.security_level_id
        LEFT JOIN [USER] u ON u.user_id = d.deleted_by
        LEFT JOIN UNIT un ON un.unit_id = d.issuing_unit_id
        WHERE ${lifecycle.trashCondition('d')} AND d.security_level_id <= @clearance
          AND d.file_id NOT LIKE 'LIB-%'
        ORDER BY d.deleted_at DESC
      `);
    res.json({ total: r.recordset.length, items: r.recordset });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/documents/:fileId', async (req, res) => {
  if (!(await docViewGate(req, res, 'DOC_VIEW'))) return;
  try {
    const pool = await getPool();
    const r = await pool.request()
      .input('file_id', sql.VarChar(50), req.params.fileId)
      .query(`
        SELECT d.file_id, d.document_code, d.title, d.doc_type_id, d.issued_date, d.issuing_unit_id,
               d.signer, d.summary, d.security_level_id, d.file_size, d.mime_type,
               d.created_at, d.updated_at, d.deleted_at,
               dt.name AS doc_type_name, u.name AS unit_name, sl.name AS security_name
        FROM DOCUMENT d
        LEFT JOIN DOCUMENT_TYPE dt ON dt.type_id = d.doc_type_id
        LEFT JOIN UNIT u ON u.unit_id = d.issuing_unit_id
        JOIN SECURITY_LEVEL sl ON sl.level_id = d.security_level_id
        WHERE d.file_id = @file_id
      `);
    if (r.recordset.length === 0) return res.status(404).json({ error: 'Không tìm thấy tài liệu' });

    const doc = r.recordset[0];
    if (doc.security_level_id > guestAwareClearance(req.user, doc.file_id)) {
      return res.status(403).json({ error: 'Không đủ cấp độ bảo mật để xem tài liệu này' });
    }

    if (doc.deleted_at) {
      const canViewTrash = (req.user?.permissions || []).includes('DOC_TRASH_VIEW')
                          || (req.user?.roles || []).includes('ROL-01');
      if (!canViewTrash) return res.status(404).json({ error: 'Không tìm thấy tài liệu' });
    }

    res.json(doc);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════════════════════════════
// DOCUMENT PARSE / UPLOAD / UPDATE / DELETE / RESTORE / PURGE
// ═══════════════════════════════════════════════════════════════
app.post('/api/documents/parse', parseLimiter, requireAuth, requirePermission('DOC_PARSE'), upload.single('file'), validateUploadedPdf, handleParsePdf);

// Dùng chung cho Văn bản số và Thư viện số (/api/library/parse)
// Trong lúc có người chờ quét điền form, việc đọc ngầm toàn văn đứng yên để nhường máy.
async function handleParsePdf(req, res) {
  const release = ocrQueue.holdForeground();
  try {
    return await parsePdfRequest(req, res);
  } finally {
    release();
  }
}

async function parsePdfRequest(req, res) {
  try {
    if (!req.file) return res.status(400).json({ success: false, error: 'Thiếu file PDF' });

    const parseStartTime = Date.now();
    const buffer = req.file.buffer;

    // ─────────────────────────────────────────────────────────────
    // 1 & 2. Trích xuất text thử nghiệm bằng pdfjs-dist
    // Nếu số lượng ký tự > 100 (file có text layer) -> Chuyển thẳng text
    // ─────────────────────────────────────────────────────────────
    let digitalExtract = { text: '', charCount: 0, pages: [] };
    try {
      digitalExtract = await extractTextFromDigitalPdf(buffer);
    } catch (digErr) {
      console.warn('[parse] extractTextFromDigitalPdf lỗi:', digErr.message);
    }

    const hasTextLayer = digitalExtract.charCount > 100;
    console.log(`[parse] File: "${req.file.originalname}" (${(req.file.size / 1024 / 1024).toFixed(2)} MB) - Ký tự text layer: ${digitalExtract.charCount} -> ${hasTextLayer ? 'Digital PDF' : 'Scan PDF'}`);

    let preExtractedText = null;
    let usedEngine = 'digital-text';
    let source = 'digital';
    let isFallback = false;
    let ocrTotalPages = digitalExtract.pageCount || 1;
    const OCR_SERVICE_URL = process.env.OCR_SERVICE_URL || 'http://127.0.0.1:8002';
    const OCR_TIMEOUT_MS = parseInt(process.env.OCR_SERVICE_TIMEOUT_MS || '60000', 10);
    // Hạn chung cho cả bước đọc tự động: quá hạn thì trả phần đã đọc được và báo người đăng nhập tay
    const PARSE_DEADLINE_MS = parseInt(process.env.OCR_PARSE_DEADLINE_MS || '120000', 10);
    const deadline = Date.now() + PARSE_DEADLINE_MS;

    // Trang quét (kể cả tệp có lớp chữ ẩn dưới ảnh): quét theo vùng, người ký lấy từ khối chữ ký.
    // Trả { result: null } khi trang 1 là văn bản số hoặc dịch vụ không dùng được -> đi tiếp luồng bên dưới.
    const formScan = await perfTrace.step('Quét vùng điền form', () => scanForForm(buffer, {
      deps: { sql, getPool }, ocrUrl: OCR_SERVICE_URL, timeoutMs: OCR_TIMEOUT_MS, fileName: req.file.originalname,
      deadline,
    }));

    if (formScan.result) {
      usedEngine = 'paddleocr';
      source = 'ocr';
    } else if (hasTextLayer) {
      // File có text layer (> 100 ký tự) -> Sử dụng trực tiếp text số hóa
      preExtractedText = digitalExtract.text;
      usedEngine = 'pdfjs-dist';
      source = 'digital';
    } else {
      // ─────────────────────────────────────────────────────────────
      // 3. File scan (text <= 100 ký tự): Gọi sang OCR Microservice (:8002)
      // Set timeout 60 giây theo đúng quy chuẩn kiến trúc
      // ─────────────────────────────────────────────────────────────
      console.log(`[parse] Phát hiện file scan (ký tự: ${digitalExtract.charCount} <= 100). Gửi sang OCR Microservice (${OCR_SERVICE_URL}, timeout: ${OCR_TIMEOUT_MS}ms)...`);

      try {
        if (formScan.timedOut) throw new Error('quét vùng đã hết thời gian chờ, không gửi quét lại');
        const ocrFormData = new FormData();
        const pdfBlob = new Blob([buffer], { type: 'application/pdf' });
        ocrFormData.append('file', pdfBlob, req.file.originalname || 'scan_document.pdf');
        ocrFormData.append('pages', '[1]');
        ocrFormData.append('dpi', '150');

        const ocrResponse = await fetch(`${OCR_SERVICE_URL}/api/ocr/extract`, {
          method: 'POST',
          body: ocrFormData,
          signal: AbortSignal.timeout(OCR_TIMEOUT_MS),
        });

        if (ocrResponse.ok) {
          const ocrData = await ocrResponse.json();
          if (ocrData.success && ocrData.combined_text) {
            preExtractedText = ocrData.combined_text;
            usedEngine = ocrData.engine_used || 'paddleocr';
            source = 'ocr';
            if (Number.isInteger(ocrData.total_pages) && ocrData.total_pages > 0) {
              ocrTotalPages = ocrData.total_pages;
            }
            console.log(`[parse] ✅ OCR Microservice thành công (${ocrData.elapsed_seconds}s, engine: ${usedEngine}, ${preExtractedText.length} ký tự, ${ocrTotalPages} trang)`);
          } else {
            throw new Error(ocrData.error || 'OCR service trả về success=false');
          }
        } else {
          throw new Error(`OCR service trả về mã HTTP ${ocrResponse.status}`);
        }
      } catch (ocrErr) {
        // ───────────────────────────────────────────────────────────
        // 5. Cơ chế Fallback an toàn: ECONNREFUSED hoặc Timeout
        // Tự động gọi lại parseDocumentPdf cũ (Tesseract) để không sập hệ thống
        // ───────────────────────────────────────────────────────────
        isFallback = true;
        console.warn(`[OCR_SERVICE_OFFLINE] Fallback to Tesseract: ${ocrErr.message}`);
        preExtractedText = null;
        usedEngine = 'tesseract-fallback';
        source = 'ocr-fallback';
      }
    }

    // ─────────────────────────────────────────────────────────────
    // 4. Nhận text sạch (từ Digital hoặc OCR), bóc tách Metadata
    // ─────────────────────────────────────────────────────────────
    let result = formScan.result || await perfTrace.step('Đọc và trích thông tin văn bản PDF', () => parseDocumentPdf(buffer, { sql, getPool }, {
      preExtractedText,
      source,
      engine: usedEngine,
      deadline,
      noOcr: formScan.timedOut,
    }), () => ({ 'KB tệp': buffer.length / 1024, 'Nguồn chữ': source, 'Bộ đọc': usedEngine }));

    // Nếu là tài liệu scan nhiều trang và trang 1 chưa tìm thấy người ký -> OCR nhanh trang cuối qua :8002
    if (!formScan.result && source === 'ocr' && ocrTotalPages > 1 && !result?.parsed?.signer && Date.now() < deadline) {
      try {
        const tailFormData = new FormData();
        tailFormData.append('file', new Blob([buffer], { type: 'application/pdf' }), req.file.originalname || 'scan_tail.pdf');
        tailFormData.append('pages', JSON.stringify([ocrTotalPages]));
        tailFormData.append('dpi', '150');
        const tailResp = await fetch(`${OCR_SERVICE_URL}/api/ocr/extract`, {
          method: 'POST',
          body: tailFormData,
          signal: AbortSignal.timeout(Math.max(1, Math.min(OCR_TIMEOUT_MS, 25000, deadline - Date.now()))),
        });
        if (tailResp.ok) {
          const tailData = await tailResp.json();
          if (tailData.success && tailData.combined_text && tailData.combined_text.trim().length > 10) {
            const combinedWithTail = `${preExtractedText}\n\n${tailData.combined_text}`;
            const mergedResult = await perfTrace.step('Trích người ký từ trang cuối', () => parseDocumentPdf(buffer, { sql, getPool }, {
              preExtractedText: combinedWithTail,
              source,
              engine: usedEngine,
            }));
            if (mergedResult?.parsed?.signer) {
              result.parsed.signer = mergedResult.parsed.signer;
              if (!result.parsed.signer_position && mergedResult.parsed.signer_position) {
                result.parsed.signer_position = mergedResult.parsed.signer_position;
              }
              result.sources = { ...result.sources, signer: `${usedEngine}-tail` };
              result.missingFields = (result.missingFields || []).filter((f) => f !== 'signer');
              console.log(`[parse] ✅ Bổ sung người ký từ trang cuối (${ocrTotalPages}): "${result.parsed.signer}"`);
            }
          }
        }
      } catch (tailErr) {
        console.warn('[parse] OCR trang cuối bổ sung người ký bỏ qua:', tailErr.message);
      }
    }

    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

    // ✅ VALIDATE document_code: ưu tiên extracted, nhưng phải đúng format
    // Format cho phép: chữ, số, gạch ngang, gạch chéo, dấu chấm (vd: 123/QĐ-QK7, 45/2024/TT-BQP)
    const DOC_CODE_REGEX = /^[A-Za-z0-9À-ỹ][A-Za-z0-9À-ỹ\-/._ ]{0,99}$/;

    const extractedCode = (result?.parsed?.document_code || '').trim();
    const clientCode = (req.body.document_code || '').trim();

    const isValidCode = (c) => c && c.length <= 100 && DOC_CODE_REGEX.test(c);

    let documentCode = null;
    if (isValidCode(extractedCode)) {
      documentCode = extractedCode;
      if (clientCode && clientCode !== extractedCode && isValidCode(clientCode)) {
        // Cả 2 đều hợp lệ nhưng khác nhau → log để audit, dùng extracted
        await writeAccessLog({
          userId: req.user.user_id, fileId: null,
          action: 'DOC_CODE_MISMATCH',
          ip: getClientIp(req),
          note: `Client gửi document_code="${clientCode}" nhưng PDF có "${extractedCode}" — dùng extracted`,
        });
      }
    } else if (isValidCode(clientCode)) {
      // PDF không trích được hoặc trích ra rác → dùng client (đã validate format)
      documentCode = clientCode;
    } else if (extractedCode || clientCode) {
      // Có dữ liệu nhưng không hợp lệ → log, bỏ qua
      await writeAccessLog({
        userId: req.user.user_id, fileId: null,
        action: 'DOC_CODE_INVALID',
        ip: getClientIp(req),
        note: `document_code không hợp lệ — extracted="${extractedCode}", client="${clientCode}"`,
      });
    }

    let shaMatches = [], codeMatches = [];
    try {
      const pool = await getPool();
      const shaCheck = await pool.request()
        .input('sha', sql.Char(64), sha256)
        .query(`
          SELECT d.file_id, d.document_code, d.title, d.security_level_id, sl.name AS security_name,
                 d.created_at, d.sha256, d.uploaded_by, u.full_name AS uploaded_by_name
          FROM DOCUMENT d
          LEFT JOIN SECURITY_LEVEL sl ON sl.level_id = d.security_level_id
          LEFT JOIN [USER] u ON u.user_id = d.uploaded_by
          WHERE d.sha256 = @sha AND d.deleted_at IS NULL
        `);
      shaMatches = shaCheck.recordset || [];
      if (documentCode) {
        const codeCheck = await pool.request()
          .input('code', sql.NVarChar(100), documentCode)
          .query(`
            SELECT d.file_id, d.document_code, d.title, d.security_level_id, sl.name AS security_name,
                   d.created_at, d.sha256
            FROM DOCUMENT d
            LEFT JOIN SECURITY_LEVEL sl ON sl.level_id = d.security_level_id
            WHERE d.document_code = @code AND d.deleted_at IS NULL
            ORDER BY d.created_at DESC
          `);
        codeMatches = codeCheck.recordset || [];
      }
    } catch (e) { console.warn('[parse] dup check:', e.message); }

    let pendingMatches = [];
    try {
      pendingMatches = await findPendingDuplicates({ sha256, documentCode, clearance: req.user.clearance_level_id });
    } catch (e) { console.warn('[parse] pending dup check:', e.message); }

    const nameWarning = codeNameMismatch(result?.parsed?.document_code, req.file.originalname);
    // Ngày máy đọc sai (vd 2026-10-99): để trống cho người đăng nhập, giữ chuỗi gốc trong cảnh báo để đối chiếu
    let dateWarning = null;
    const dateCheck = kiemTraNgay(result?.parsed?.issued_date);
    if (!dateCheck.ok && result?.parsed) {
      dateWarning = { raw: String(result.parsed.issued_date).slice(0, 40), message: dateCheck.error };
      result.parsed = { ...result.parsed, issued_date: null };
    }
    const shaDuplicate = shaMatches.length > 0;
    const codeDuplicate = codeMatches.length > 0;

    res.json({
      ...result,
      // Trường cần người đăng nhập tay ('missing') hoặc đối chiếu lại ('check')
      review: (() => {
        const r = buildReview(result?.parsed, { fromOcr: source !== 'digital', confidence: formScan.confidence });
        if (nameWarning && r.document_code !== 'missing') r.document_code = 'check';
        return r;
      })(),
      name_warning: nameWarning ? nameWarning.message : null, // chỉ cảnh báo, không chặn đăng
      date_warning: dateWarning,
      notice: buildTimeNotice(result?.parsed, formScan, Date.now() >= deadline),
      original_name: req.file.originalname,
      file_size: req.file.size,
      sha256,
      engine: usedEngine,
      is_fallback: isFallback,
      duplicate_check: {
        sha256,
        is_duplicate: shaDuplicate || codeDuplicate || pendingMatches.length > 0,
        sha_duplicate: shaDuplicate,
        code_duplicate: codeDuplicate,
        pending_duplicate: pendingMatches.length > 0,
        matches: {
          by_sha256: shaMatches.map((d) => maskDuplicate(d, req.user.clearance_level_id)),
          by_code: codeMatches.map((d) => maskDuplicate(d, req.user.clearance_level_id)),
          pending: pendingMatches,
        },
      },
    });
  } catch (err) {
    console.error('[POST /api/documents/parse]', err);
    res.status(500).json({ success: false, error: err.message });
  }
}

function buildStoredPath({ docTypeId, documentCode, fallbackId }) {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yyyymmdd = `${yyyy}${mm}${String(now.getDate()).padStart(2, '0')}`;
  const typeSafe = String(docTypeId || 'XX').replace(/[^A-Za-z0-9]/g, '');
  const codeSafe = String(documentCode || fallbackId).replace(/[\/\\\s]/g, '-').replace(/[^A-Za-z0-9\-]/g, '');
  return { yyyy, mm, yyyymmdd, typeSafe, codeSafe };
}

const { aiHeaders } = require('./src/ai-internal-key');
const AI_BASE = process.env.AI_SERVICE_URL || 'http://127.0.0.1:8001';
const syncToAI = async (action, doc) => {
  try {
    if (action === 'ingest') {
      await fetch(`${AI_BASE}/ai/ingest`, {
        method: 'POST',
        headers: aiHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(doc),
      });
    } else if (action === 'delete') {
      await fetch(`${AI_BASE}/ai/documents/${encodeURIComponent(doc.file_id)}`, {
        method: 'DELETE',
        headers: aiHeaders(),
      });
    }
  } catch (aiErr) {
    console.warn(`[AI Sync ${action} notice]:`, aiErr.message);
  }
};

app.post('/api/documents/upload', requireAuth, requirePermission('DOC_UPLOAD'), upload.single('file'), validateUploadedPdf, async (req, res) => {
  // Biến ngoài try để dọn file nếu lỗi giữa chừng
  let absPathToCleanup = null;

  try {
    if (!req.file) return res.status(400).json({ error: 'Thiếu file PDF' });

    const {
      document_code, title, doc_type_id, issued_date: issuedRaw, issuing_unit_id,
      signer, summary, security_level_id,
    } = req.body;
    // Ngày sai (vd 2026-10-99) làm SQL báo lỗi 500: chặn sớm và nói rõ trường nào sai
    const dateCheck = kiemTraNgay(issuedRaw);
    if (!dateCheck.ok) return res.status(400).json({ error: dateCheck.error, field: 'issued_date' });
    const issued_date = dateCheck.value;

    if (!(await unitExists(issuing_unit_id))) {
      return res.status(400).json(INVALID_UNIT_RESPONSE(issuing_unit_id));
    }

    // ─────────────────────────────────────────────────────────────
    // 1. Validate đầu vào cơ bản
    // ─────────────────────────────────────────────────────────────
    if (!title || !title.trim()) {
      return res.status(400).json({ error: 'Thiếu trích yếu' });
    }
    if (!security_level_id) {
      return res.status(400).json({ error: 'Thiếu mức bảo mật' });
    }

    const requestedLevel = parseInt(security_level_id, 10);
    if (isNaN(requestedLevel) || requestedLevel < 1 || requestedLevel > 5) {
      return res.status(400).json({
        error: 'Mức bảo mật không hợp lệ (phải từ 1 đến 5).',
        code: 'INVALID_SECURITY_LEVEL',
      });
    }

    // ✅ Validate format document_code (chống dữ liệu rác / injection)
    // Cho phép: chữ (kể cả tiếng Việt), số, gạch ngang, gạch chéo, dấu chấm, khoảng trắng
    const DOC_CODE_REGEX = /^[A-Za-z0-9À-ỹ][A-Za-z0-9À-ỹ\-/._ ]{0,99}$/;
    const cleanDocumentCode = (document_code || '').trim();
    if (cleanDocumentCode && !DOC_CODE_REGEX.test(cleanDocumentCode)) {
      return res.status(400).json({
        error: 'Số hiệu văn bản không hợp lệ (chỉ cho phép chữ, số, gạch ngang, gạch chéo, dấu chấm).',
        code: 'INVALID_DOCUMENT_CODE',
      });
    }

    // ─────────────────────────────────────────────────────────────
    // 2. Xác định vai trò — GỌI DB 1 LẦN DUY NHẤT
    // ─────────────────────────────────────────────────────────────
    const userRoles = await resolveUserRoles(req.user);
    const roleIds = new Set([
      ...(userRoles || []),
      ...((req.user?.roles || [])),
    ]);
    const roleNamesLower = (req.user?.role_names || []).map((r) => String(r).toLowerCase());

    const isAdmin =
      roleIds.has('ROL-01') ||
      req.user?.user_id === 'USR-001' ||
      roleNamesLower.some((s) => s.includes('admin') || s.includes('quản trị'));

    const pos = (req.user?.position || '').toLowerCase();
    const isCommander =
      roleIds.has('ROL-02') ||
      roleNamesLower.some((s) =>
        s.includes('chỉ huy') || s.includes('trưởng phòng') ||
        s.includes('thủ trưởng') || s.includes('chủ nhiệm')
      ) ||
      pos.includes('chỉ huy') || pos.includes('trưởng phòng') ||
      pos.includes('thủ trưởng') || pos.includes('chủ nhiệm');

    // ✅ Validate security_level theo clearance (admin bypass)
    if (!isAdmin && requestedLevel > req.user.clearance_level_id) {
      await writeAccessLog({
        userId: req.user.user_id, fileId: null,
        action: 'UPLOAD_DENIED_CLEARANCE',
        ip: getClientIp(req),
        note: `Cố upload tài liệu Cấp ${requestedLevel} nhưng clearance chỉ ${req.user.clearance_level_id}`,
      });
      return res.status(403).json({
        error: `Bạn chỉ được upload tài liệu Cấp ${req.user.clearance_level_id} trở xuống.`,
        code: 'CLEARANCE_EXCEEDED',
      });
    }

    // ─────────────────────────────────────────────────────────────
    // 3. Sinh ID + hash + kiểm tra trùng
    // ─────────────────────────────────────────────────────────────
    const fileId = 'DOC-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
    const sha256 = crypto.createHash('sha256').update(req.file.buffer).digest('hex');

    const forceUpload = req.body.force_upload === '1' || req.body.force_upload === 'true';
    if (!forceUpload) {
      const pool = await getPool();
      const dup = await pool.request()
        .input('sha', sql.Char(64), sha256)
        .query(`SELECT file_id, document_code, title, security_level_id, created_at FROM DOCUMENT WHERE sha256 = @sha AND deleted_at IS NULL`);
      if (dup.recordset.length > 0) {
        const ex = dup.recordset[0];
        await writeAccessLog({
          userId: req.user.user_id, fileId: ex.file_id, action: 'UPLOAD_DUPLICATE',
          ip: getClientIp(req), note: `Trùng SHA256 với ${ex.file_id}`,
        });
        return res.status(409).json({
          error: 'File đã tồn tại trong hệ thống',
          is_duplicate: true, match_type: 'sha256', existing: maskDuplicate(ex, req.user.clearance_level_id),
        });
      }
    }

    // Đang có bản trùng trong hàng chờ duyệt: người đăng phải xác nhận rõ (confirm_pending)
    if (req.body.confirm_pending !== '1') {
      const pending = await findPendingDuplicates({
        sha256, documentCode: cleanDocumentCode, clearance: req.user.clearance_level_id,
      });
      if (pending.length > 0) {
        await writeAccessLog({
          userId: req.user.user_id, fileId: null, action: 'UPLOAD_DUPLICATE',
          ip: getClientIp(req), note: `Trùng với đề xuất đang chờ duyệt ${pending[0].proposal_id}`,
        });
        return res.status(409).json({
          error: pending.some((p) => p.same_code)
            ? 'Mã tài liệu này đang trong hàng chờ. Xác nhận muốn đăng tải?'
            : 'Tệp này đang trong hàng chờ. Xác nhận muốn đăng tải?',
          code: 'PENDING_DUPLICATE',
          is_duplicate: true, match_type: 'pending', pending,
        });
      }
    }

    // ─────────────────────────────────────────────────────────────
    // 4. Chuẩn bị đường dẫn lưu trữ
    // [STORAGE-HELPER] Cấu trúc: uploads/van-ban-so/YYYY/MM/<file>.pdf
    // ─────────────────────────────────────────────────────────────
    const { getModuleUploadPath, MODULES } = require('./src/storage-helper');

    const { yyyymmdd, typeSafe, codeSafe } = buildStoredPath({
      docTypeId: doc_type_id,
      documentCode: cleanDocumentCode,
      fallbackId: fileId,
    });
    const sha8 = sha256.slice(0, 8);
    const fileName = `${yyyymmdd}_${typeSafe}_${codeSafe}_${sha8}.pdf`;

    const now = new Date();
    const { absPath: folderAbsPath, relPath: folderRelPath } = getModuleUploadPath(
      MODULES.DOCUMENTS, now
    );

    const relPath = `${folderRelPath}/${fileName}`;
    const absPath = path.join(folderAbsPath, fileName);

    if (!validateStoredPath(relPath)) {
      return res.status(400).json({ error: 'Đường dẫn không hợp lệ' });
    }
    if (!absPath) {
      return res.status(400).json({ error: 'Đường dẫn không hợp lệ' });
    }

    fs.mkdirSync(folderAbsPath, { recursive: true });
    fs.writeFileSync(absPath, req.file.buffer);
    absPathToCleanup = absPath; // ✅ đánh dấu để dọn nếu lỗi sau đó

    const pool = await getPool();

    // ─────────────────────────────────────────────────────────────
    // 5. Nhánh Maker-Checker: Cán bộ nghiệp vụ → chờ Chỉ huy/Admin duyệt
    // ─────────────────────────────────────────────────────────────
    // Quyền DOC_UPLOAD đang bị khóa duyệt → cả Chỉ huy cũng phải chờ duyệt (Admin vẫn lưu thẳng)
    const uploadLocked = await isPermissionLocked('DOC_UPLOAD');
    if (!isAdmin && (!isCommander || uploadLocked)) {
      await pool.request()
        .input('file_id', sql.VarChar(50), fileId)
        .input('document_code', sql.NVarChar(100), cleanDocumentCode || null)
        .input('title', sql.NVarChar(500), title.trim())
        .input('doc_type_id', sql.VarChar(20), doc_type_id || null)
        .input('issued_date', sql.Date, issued_date || null)
        .input('issuing_unit_id', sql.NVarChar(50), issuing_unit_id || null)
        .input('signer', sql.NVarChar(100), signer || null)
        .input('summary', sql.NVarChar(sql.MAX), summary || null)
        .input('security_level_id', sql.Int, requestedLevel)
        .input('original_name', sql.NVarChar(255), req.file.originalname)
        .input('stored_path', sql.NVarChar(500), relPath)
        .input('mime_type', sql.VarChar(100), req.file.mimetype)
        .input('file_size', sql.BigInt, req.file.size)
        .input('sha256', sql.Char(64), sha256)
        .input('uploaded_by', sql.VarChar(50), req.user.user_id)
        .query(`
          INSERT INTO DOCUMENT (file_id, document_code, title, doc_type_id, issued_date, issuing_unit_id, signer, summary,
            security_level_id, original_name, stored_path, mime_type, file_size, sha256, uploaded_by, deleted_at, deleted_reason)
          VALUES (@file_id, @document_code, @title, @doc_type_id, @issued_date, @issuing_unit_id,
            @signer, @summary, @security_level_id, @original_name, @stored_path, @mime_type,
            @file_size, @sha256, @uploaded_by, GETDATE(), 'PENDING_APPROVAL')
        `);

      const proposalId = 'PROP-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
      const proposalNote = req.body.proposal_note || req.body.note || 'Đăng tải văn bản mới chờ Chỉ huy duyệt';

      await pool.request()
        .input('pid', sql.VarChar(50), proposalId)
        .input('fid', sql.VarChar(50), fileId)
        .input('req_id', sql.VarChar(50), req.user.user_id)
        .input('doc_code', sql.NVarChar(100), cleanDocumentCode || null)
        .input('title', sql.NVarChar(500), title.trim())
        .input('doc_type_id', sql.VarChar(20), doc_type_id || null)
        .input('issued_date', sql.Date, issued_date || null)
        .input('issuing_unit_id', sql.NVarChar(50), issuing_unit_id || null)
        .input('signer', sql.NVarChar(100), signer || null)
        .input('summary', sql.NVarChar(sql.MAX), summary || null)
        .input('sec_id', sql.Int, requestedLevel)
        .input('new_path', sql.NVarChar(500), relPath)
        .input('new_name', sql.NVarChar(255), req.file.originalname)
        .input('new_mime', sql.VarChar(100), req.file.mimetype)
        .input('new_size', sql.BigInt, req.file.size)
        .input('new_sha', sql.Char(64), sha256)
        .input('note', sql.NVarChar(500), proposalNote)
        .query(`
          INSERT INTO DOCUMENT_REVISION_PROPOSAL (
            proposal_id, file_id, requester_id,
            document_code, title, doc_type_id, issued_date, issuing_unit_id,
            signer, summary, security_level_id,
            new_stored_path, new_original_name, new_mime_type, new_file_size, new_sha256,
            status, note, created_at, updated_at
          ) VALUES (
            @pid, @fid, @req_id,
            @doc_code, @title, @doc_type_id, @issued_date, @issuing_unit_id,
            @signer, @summary, @sec_id,
            @new_path, @new_name, @new_mime, @new_size, @new_sha,
            'PENDING', @note, GETDATE(), GETDATE()
          )
        `);

      await writeAccessLog({
        userId: req.user.user_id, fileId, action: 'UPLOAD_PROPOSAL_CREATED',
        ip: getClientIp(req),
        note: `Đăng tải văn bản mới chờ Chỉ huy duyệt: ${title.trim()}`,
      });

      // ✅ Ghi DB thành công → không cần dọn file
      absPathToCleanup = null;
      // Chưa đọc toàn văn ở đây: chỉ khi được duyệt (approveProposalCore) mới xếp vào hàng đọc ngầm.

      return res.json({
        success: true,
        pending_approval: true,
        proposal_id: proposalId,
        file_id: fileId,
        message: 'Văn bản mới đã được tiếp nhận và chuyển vào hàng đợi chờ Chỉ huy đơn vị / Quản trị viên phê duyệt.',
      });
    }

    // ─────────────────────────────────────────────────────────────
    // 6. Nhánh Admin/Chỉ huy: lưu thẳng vào DOCUMENT (active)
    // ─────────────────────────────────────────────────────────────
    await pool.request()
      .input('file_id', sql.VarChar(50), fileId)
      .input('document_code', sql.NVarChar(100), cleanDocumentCode || null)
      .input('title', sql.NVarChar(500), title.trim())
      .input('doc_type_id', sql.VarChar(20), doc_type_id || null)
      .input('issued_date', sql.Date, issued_date || null)
      .input('issuing_unit_id', sql.NVarChar(50), issuing_unit_id || null)
      .input('signer', sql.NVarChar(100), signer || null)
      .input('summary', sql.NVarChar(sql.MAX), summary || null)
      .input('security_level_id', sql.Int, requestedLevel)
      .input('original_name', sql.NVarChar(255), req.file.originalname)
      .input('stored_path', sql.NVarChar(500), relPath)
      .input('mime_type', sql.VarChar(100), req.file.mimetype)
      .input('file_size', sql.BigInt, req.file.size)
      .input('sha256', sql.Char(64), sha256)
      .input('uploaded_by', sql.VarChar(50), req.user.user_id)
      .query(`
        INSERT INTO DOCUMENT (file_id, document_code, title, doc_type_id, issued_date, issuing_unit_id, signer, summary,
          security_level_id, original_name, stored_path, mime_type, file_size, sha256, uploaded_by)
        VALUES (@file_id, @document_code, @title, @doc_type_id, @issued_date, @issuing_unit_id,
          @signer, @summary, @security_level_id, @original_name, @stored_path, @mime_type,
          @file_size, @sha256, @uploaded_by)
      `);

    await writeAccessLog({
      userId: req.user.user_id, fileId, action: 'UPLOAD',
      ip: getClientIp(req), note: `Upload: ${req.file.originalname}`,
    });

    // ✅ Ghi DB thành công → không cần dọn file
    absPathToCleanup = null;

    // Đọc toàn văn ngầm rồi lưu SQL, đủ 100% trang mới sang kho AI. Hàng đợi chưa bật thì nạp kho AI như trước.
    if (!(await ocrQueue.enqueue(fileId))) {
      syncToAI('ingest', {
        file_id: fileId,
        document_code: cleanDocumentCode || fileId,
        title: title.trim(),
        stored_path: relPath,
        security_level_id: requestedLevel,
      });
    }

    res.json({ success: true, file_id: fileId, stored_path: relPath, sha256 });
  } catch (err) {
    console.error('[POST upload]', err);

    // ✅ Dọn file vật lý nếu đã ghi nhưng DB insert thất bại
    if (absPathToCleanup && fs.existsSync(absPathToCleanup)) {
      try {
        fs.unlinkSync(absPathToCleanup);
        console.warn('[POST upload] Đã dọn file rác sau lỗi:', absPathToCleanup);
      } catch (cleanupErr) {
        console.error('[POST upload] Không thể dọn file rác:', cleanupErr.message);
      }
    }

    res.status(500).json({ error: err.message });
  }
});

app.put('/api/documents/:fileId', requireAuth, requirePermission('DOC_EDIT'), upload.single('file'), validateUploadedPdf, async (req, res) => {
  const fileId = req.params.fileId;
  try {
    const pool = await getPool();
    const exist = await pool.request()
      .input('fid', sql.VarChar(50), fileId)
      .query(`SELECT stored_path, original_name, sha256, uploaded_by, issuing_unit_id, deleted_at, deleted_reason FROM DOCUMENT WHERE file_id = @fid`);
    if (exist.recordset.length === 0) return res.status(404).json({ error: 'Không tìm thấy tài liệu' });
    const oldDoc = exist.recordset[0];
    // Sửa lúc này sẽ làm người duyệt xét một nội dung khác với bản được lưu, hoặc làm bản đã xóa sống lại
    if (oldDoc.deleted_at) {
      return res.status(409).json({
        error: lifecycle.isPending(oldDoc)
          ? 'Văn bản đang chờ duyệt, chưa thể chỉnh sửa.'
          : 'Văn bản đã bị xóa. Hãy khôi phục trước khi chỉnh sửa.',
        code: 'DOCUMENT_NOT_EDITABLE',
      });
    }

    const {
      document_code, title, doc_type_id, issued_date: issuedRaw, issuing_unit_id,
      signer, summary, security_level_id,
    } = req.body;
    // Ngày sai (vd 2026-10-99) làm SQL báo lỗi 500: chặn sớm và nói rõ trường nào sai
    const dateCheck = kiemTraNgay(issuedRaw);
    if (!dateCheck.ok) return res.status(400).json({ error: dateCheck.error, field: 'issued_date' });
    const issued_date = dateCheck.value;
    if (!title || !title.trim()) return res.status(400).json({ error: 'Thiếu trích yếu' });
    if (!security_level_id) return res.status(400).json({ error: 'Thiếu mức bảo mật' });
    if (!(await unitExists(issuing_unit_id))) {
      return res.status(400).json(INVALID_UNIT_RESPONSE(issuing_unit_id));
    }

    const requestedLevel = parseInt(security_level_id, 10);
    if (isNaN(requestedLevel) || requestedLevel < 1 || requestedLevel > 5) {
      return res.status(400).json({ error: 'Mức bảo mật không hợp lệ (phải từ 1 đến 5).' });
    }

    const userRoles = await resolveUserRoles(req.user);
    const isAdmin =
      userRoles.includes('ROL-01') ||
      (req.user?.roles || []).includes('ROL-01') ||
      req.user?.user_id === 'USR-001' ||
      (req.user?.roles || []).some((r) => String(r).toLowerCase().includes('admin')) ||
      (req.user?.role_names || []).some((r) => String(r).toLowerCase().includes('admin') || String(r).toLowerCase().includes('quản trị'));
    const isOwner = (oldDoc.uploaded_by && oldDoc.uploaded_by === req.user.user_id);

    // ✅ Enforce clearance level: Người dùng không được phép cập nhật tài liệu vượt mức bảo mật của mình
    if (!isAdmin && requestedLevel > (req.user?.clearance_level_id || 1)) {
      await writeAccessLog({
        userId: req.user.user_id, fileId,
        action: 'UPDATE_DENIED_CLEARANCE',
        ip: getClientIp(req),
        note: `Cố cập nhật tài liệu Cấp ${requestedLevel} nhưng clearance chỉ ${req.user?.clearance_level_id || 1}`,
      });
      return res.status(403).json({
        error: `Bạn chỉ được phân loại tài liệu Cấp ${req.user?.clearance_level_id || 1} trở xuống.`,
        code: 'CLEARANCE_EXCEEDED',
      });
    }

    // Ràng buộc nghiệp vụ: Nếu Trợ lý, Văn thư, Cơ yếu, IT sửa file do NGƯỜI KHÁC đăng -> Chuyển vào trạng thái treo (PENDING)
    // Quyền DOC_EDIT đang bị khóa duyệt → cả người đăng cũng phải gửi đề xuất (Admin vẫn sửa thẳng)
    const editLocked = await isPermissionLocked('DOC_EDIT');
    if (!isAdmin && (!isOwner || editLocked)) {
      // Kho dữ liệu chung: bất kỳ ai có quyền DOC_EDIT đều được đề xuất sửa, không giới hạn theo đơn vị ban hành.
      // Đề xuất vẫn phải chờ duyệt mới áp dụng.

      // Mỗi văn bản chỉ có MỘT đề xuất đang chờ tại một thời điểm: tránh hai người cùng sửa,
      // đề xuất duyệt sau ghi đè đề xuất duyệt trước mà không ai hay biết.
      const activeProp = await pool.request()
        .input('fid', sql.VarChar(50), fileId)
        .query(`SELECT TOP 1 p.proposal_id, p.status, p.requester_id, u.full_name AS requester_name
                FROM DOCUMENT_REVISION_PROPOSAL p
                LEFT JOIN [USER] u ON u.user_id = p.requester_id
                WHERE p.file_id = @fid AND p.status IN ('PENDING_OWNER', 'PENDING')
                ORDER BY p.created_at DESC`);
      if (activeProp.recordset.length > 0) {
        const ap = activeProp.recordset[0];
        const mine = ap.requester_id === req.user.user_id;
        return res.status(409).json({
          error: mine
            ? 'Bạn đã gửi đề xuất sửa văn bản này và đang chờ duyệt. Hãy rút lại đề xuất cũ nếu muốn gửi bản mới.'
            : `Văn bản này đã có đề xuất sửa đang chờ duyệt (do ${ap.requester_name || ap.requester_id} gửi). Vui lòng chờ đề xuất đó được xử lý rồi gửi đề xuất mới.`,
          code: 'PROPOSAL_ALREADY_PENDING',
          proposal_id: ap.proposal_id,
          proposal_status: ap.status,
        });
      }

      let newStoredPath = null;
      let newOriginalName = null;
      let newMimeType = null;
      let newFileSize = null;
      let newSha256 = null;

      if (req.file) {
        newSha256 = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
        const sha8 = newSha256.slice(0, 8);
        const { getModuleUploadPath: getModPath, MODULES: modConsts } = require('./src/storage-helper');
        const { yyyymmdd, typeSafe, codeSafe } = buildStoredPath({
          docTypeId: doc_type_id, documentCode: document_code, fallbackId: fileId,
        });
        const fileName = `${yyyymmdd}_${typeSafe}_${codeSafe}_${sha8}.pdf`;
        const { absPath: folderAbsPath, relPath: folderRelPath } = getModPath(modConsts.DOCUMENTS, new Date());
        const relPath = `${folderRelPath}/${fileName}`;
        const absPath = path.join(folderAbsPath, fileName);
        if (absPath) {
          fs.mkdirSync(path.dirname(absPath), { recursive: true });
          fs.writeFileSync(absPath, req.file.buffer);
          newStoredPath = relPath;
          newOriginalName = req.file.originalname;
          newMimeType = req.file.mimetype;
          newFileSize = req.file.size;
        }
      }

      const proposalId = 'PROP-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();

      // Đề xuất sửa văn bản của NGƯỜI KHÁC: người đăng xem trước rồi mới chuyển lên chỉ huy.
      // Bỏ qua bước này nếu: người đề xuất là chỉ huy, người đăng không còn khả dụng, hoặc chưa chạy migration.
      let proposalStatus = 'PENDING';
      let ownerId = null;
      if (oldDoc.uploaded_by && oldDoc.uploaded_by !== req.user.user_id
          && !userRoles.includes('ROL-02') && (await ownerFlowReady())) {
        const ownerOk = await pool.request()
          .input('o', sql.VarChar(50), oldDoc.uploaded_by)
          .query(`SELECT 1 AS ok FROM [USER] WHERE user_id = @o AND status = 'active'`);
        if (ownerOk.recordset.length > 0) {
          proposalStatus = 'PENDING_OWNER';
          ownerId = oldDoc.uploaded_by;
        }
      }
      await pool.request()
        .input('pid', sql.VarChar(50), proposalId)
        .input('fid', sql.VarChar(50), fileId)
        .input('req_id', sql.VarChar(50), req.user.user_id)
        .input('doc_code', sql.NVarChar(100), document_code || null)
        .input('title', sql.NVarChar(500), title.trim())
        .input('doc_type_id', sql.VarChar(20), doc_type_id || null)
        .input('issued_date', sql.Date, issued_date || null)
        .input('issuing_unit_id', sql.NVarChar(50), issuing_unit_id || null)
        .input('signer', sql.NVarChar(100), signer || null)
        .input('summary', sql.NVarChar(sql.MAX), summary || null)
        .input('sec_id', sql.Int, parseInt(security_level_id, 10))
        .input('new_path', sql.NVarChar(500), newStoredPath)
        .input('new_name', sql.NVarChar(255), newOriginalName)
        .input('new_mime', sql.VarChar(100), newMimeType)
        .input('new_size', sql.BigInt, newFileSize)
        .input('new_sha', sql.Char(64), newSha256)
        .input('pstatus', sql.VarChar(20), proposalStatus)
        .input('note', sql.NVarChar(500), req.body.note || req.body.proposal_note || 'Đề xuất chuẩn hóa thông tin văn bản')
        .query(`
          INSERT INTO DOCUMENT_REVISION_PROPOSAL (
            proposal_id, file_id, requester_id,
            document_code, title, doc_type_id, issued_date, issuing_unit_id,
            signer, summary, security_level_id,
            new_stored_path, new_original_name, new_mime_type, new_file_size, new_sha256,
            status, note, created_at, updated_at
          ) VALUES (
            @pid, @fid, @req_id,
            @doc_code, @title, @doc_type_id, @issued_date, @issuing_unit_id,
            @signer, @summary, @sec_id,
            @new_path, @new_name, @new_mime, @new_size, @new_sha,
            @pstatus, @note, GETDATE(), GETDATE()
          )
        `);

      if (ownerId) {
        await pool.request()
          .input('pid', sql.VarChar(50), proposalId)
          .input('owner', sql.VarChar(50), ownerId)
          .query('UPDATE DOCUMENT_REVISION_PROPOSAL SET owner_id = @owner WHERE proposal_id = @pid');
      }

      await writeAccessLog({
        userId: req.user.user_id, fileId, action: 'PROPOSAL_CREATED',
        ip: getClientIp(req),
        note: `Đề xuất chỉnh sửa văn bản ${fileId}: ${title.trim()}`,
      });

      return res.json({
        success: true,
        pending_approval: true,
        proposal_id: proposalId,
        awaiting_owner: Boolean(ownerId),
        message: ownerId
          ? 'Đề xuất đã gửi tới người đăng văn bản xem xét, sau đó được chuyển lên cấp trên duyệt.'
          : 'Đề xuất chỉnh sửa đã được chuyển vào trạng thái chờ duyệt bởi Chỉ huy / Quản trị viên.',
      });
    }

    let storedPath = oldDoc.stored_path;
    let originalName = oldDoc.original_name;
    let mimeType = 'application/pdf';
    let fileSize = null;
    let sha256 = oldDoc.sha256;
    let replacedFile = false;

    if (req.file) {
      const { getModuleUploadPath: getModPath, MODULES: modConsts } = require('./src/storage-helper');
      const { yyyymmdd, typeSafe, codeSafe } = buildStoredPath({
        docTypeId: doc_type_id, documentCode: document_code, fallbackId: fileId,
      });
      sha256 = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
      const sha8 = sha256.slice(0, 8);
      const fileName = `${yyyymmdd}_${typeSafe}_${codeSafe}_${sha8}.pdf`;
      const { absPath: folderAbsPath, relPath: folderRelPath } = getModPath(modConsts.DOCUMENTS, new Date());
      const relPath = `${folderRelPath}/${fileName}`;
      const absPath = path.join(folderAbsPath, fileName);
      if (!validateStoredPath(relPath)) return res.status(400).json({ error: 'Đường dẫn không hợp lệ' });
      if (!absPath) return res.status(400).json({ error: 'Đường dẫn không hợp lệ' });

      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, req.file.buffer);

      const oldAbs = safePathJoin(ROOT_DIR, oldDoc.stored_path);
      if (oldAbs && oldAbs !== absPath && fs.existsSync(oldAbs)) {
        try { fs.unlinkSync(oldAbs); } catch (e) {}
      }
      storedPath = relPath;
      originalName = req.file.originalname;
      mimeType = req.file.mimetype;
      fileSize = req.file.size;
      replacedFile = true;
    }

    // Kiểm tra tính hợp lệ của issuing_unit_id chống lỗi FK_DOC_UNIT
    let cleanUnitId = null;
    if (issuing_unit_id && typeof issuing_unit_id === 'string' && issuing_unit_id.trim()) {
      const uCheck = await pool.request()
        .input('chk_unit', sql.NVarChar(50), issuing_unit_id.trim())
        .query(`SELECT 1 FROM UNIT WHERE unit_id = @chk_unit`);
      if (uCheck.recordset.length > 0) {
        cleanUnitId = issuing_unit_id.trim();
      } else {
        cleanUnitId = oldDoc.issuing_unit_id || null;
      }
    } else {
      cleanUnitId = oldDoc.issuing_unit_id || null;
    }

    const reqUpdate = pool.request()
      .input('file_id', sql.VarChar(50), fileId)
      .input('document_code', sql.NVarChar(100), document_code || null)
      .input('title', sql.NVarChar(500), title.trim())
      .input('doc_type_id', sql.VarChar(20), doc_type_id || null)
      .input('issued_date', sql.Date, issued_date || null)
      .input('issuing_unit_id', sql.NVarChar(50), cleanUnitId)
      .input('signer', sql.NVarChar(100), signer || null)
      .input('summary', sql.NVarChar(sql.MAX), summary || null)
      .input('security_level_id', sql.Int, parseInt(security_level_id, 10))
      .input('stored_path', sql.NVarChar(500), storedPath)
      .input('original_name', sql.NVarChar(255), originalName)
      .input('mime_type', sql.VarChar(100), mimeType);

    let updateQuery = `
      UPDATE DOCUMENT SET
        document_code = @document_code, title = @title, doc_type_id = @doc_type_id,
        issued_date = @issued_date, issuing_unit_id = @issuing_unit_id,
        signer = @signer, summary = @summary, security_level_id = @security_level_id,
        stored_path = @stored_path, original_name = @original_name, mime_type = @mime_type,
        updated_at = GETDATE()
    `;
    if (replacedFile) {
      updateQuery += `, file_size = @file_size, sha256 = @sha256`;
      reqUpdate.input('file_size', sql.BigInt, fileSize);
      reqUpdate.input('sha256', sql.Char(64), sha256);
    }
    updateQuery += ` WHERE file_id = @file_id`;
    await reqUpdate.query(updateQuery);

    await writeAccessLog({
      userId: req.user.user_id, fileId, action: 'UPDATE',
      ip: getClientIp(req),
      note: replacedFile ? `Sửa metadata + thay file: ${originalName}` : `Sửa metadata: ${title.trim()}`,
    });

    // Cập nhật lại vector store trong Boxchat (thay tệp thì đọc lại toàn văn)
    if (!(await ocrQueue.onDocumentChanged(fileId, { replaced: replacedFile }))) {
      syncToAI('ingest', {
        file_id: fileId,
        document_code: document_code || fileId,
        title: title.trim(),
        stored_path: storedPath,
        security_level_id: parseInt(security_level_id, 10),
      });
    }

    res.json({ success: true, file_id: fileId, replaced_file: replacedFile, stored_path: storedPath });
  } catch (err) {
    console.error('[PUT documents]', err);
    res.status(500).json({ error: err.message });
  }
});

// ─────────────────────────────────────────────────────────────
// PROPOSALS MANAGEMENT (Đề xuất sửa đổi tài liệu chờ duyệt)
// ─────────────────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════
// ĐỀ XUẤT SỬA VĂN BẢN CỦA ĐƠN VỊ KHÁC — BƯỚC NGƯỜI ĐĂNG XEM TRƯỚC
//   Người đề xuất → PENDING_OWNER (người đăng A xem) → A chuyển lên → PENDING (chỉ huy duyệt)
//   - A từ chối (kèm lý do) → REJECTED, người đề xuất thấy lý do
//   - Quá PROPOSAL_OWNER_REVIEW_DAYS ngày, hoặc A bị khóa/không còn → tự chuyển lên chỉ huy
//   - Chưa chạy migration add_proposal_owner_review.cjs → tính năng tự tắt (luồng cũ)
// ═══════════════════════════════════════════════════════════════
const OWNER_REVIEW_DAYS = parseInt(process.env.PROPOSAL_OWNER_REVIEW_DAYS || '7', 10);
let ownerFlowCache = { ready: false, at: 0 };

async function ownerFlowReady() {
  if (Date.now() - ownerFlowCache.at < 60 * 1000) return ownerFlowCache.ready;
  let ready = false;
  try {
    const pool = await getPool();
    const r = await pool.request().query(`
      SELECT COL_LENGTH('DOCUMENT_REVISION_PROPOSAL', 'owner_id') AS c,
             (SELECT COUNT(*) FROM sys.check_constraints
              WHERE parent_object_id = OBJECT_ID('DOCUMENT_REVISION_PROPOSAL')
                AND definition LIKE '%PENDING_OWNER%') AS k`);
    ready = Boolean(r.recordset[0].c) && r.recordset[0].k > 0;
  } catch (err) {
    console.warn('[proposal-owner] kiểm tra migration lỗi:', err.message);
  }
  ownerFlowCache = { ready, at: Date.now() };
  return ready;
}

// Tự chuyển lên chỉ huy các đề xuất quá hạn hoặc người đăng không còn khả dụng
async function escalateStaleOwnerProposals() {
  try {
    if (!(await ownerFlowReady())) return 0;
    const pool = await getPool();
    const r = await pool.request()
      .input('d', sql.Int, OWNER_REVIEW_DAYS)
      .query(`
        UPDATE p SET status = 'PENDING', owner_decision = 'AUTO', owner_decided_at = GETDATE(),
               owner_note = N'Tự chuyển lên cấp trên (người đăng không phản hồi hoặc không khả dụng)',
               updated_at = GETDATE()
        FROM DOCUMENT_REVISION_PROPOSAL p
        LEFT JOIN [USER] o ON o.user_id = p.owner_id
        WHERE p.status = 'PENDING_OWNER'
          AND (p.created_at < DATEADD(DAY, -@d, GETDATE()) OR o.user_id IS NULL OR o.status <> 'active');
        SELECT @@ROWCOUNT AS n;`);
    return r.recordset[0].n;
  } catch (err) {
    console.error('[proposal-owner] escalate:', err.message);
    return 0;
  }
}
// Chỉ chạy theo lịch (và một lần sau khi khởi động), không chạy trong các API đọc danh sách
setTimeout(() => { escalateStaleOwnerProposals(); }, 15 * 1000);
setInterval(() => { escalateStaleOwnerProposals(); }, 10 * 60 * 1000);

// Tài liệu xoá lúc boxchat tắt vẫn nằm trong kho AI: đối chiếu với CSDL và gỡ bù
require('./src/ai-don-kho').startCleaner({ getPool, aiUrl: AI_BASE });
const xoaSach = require('./src/xoa-sach');
// Lúc khởi động: dọn chữ của tài liệu không còn trong CSDL và gắn khoá ngoại để từ nay xoá kèm
setTimeout(() => { getPool().then(xoaSach.donVaKhoa).catch((e) => console.warn('[xoá sạch] lúc khởi động:', e.message)); }, 5000).unref();

// Đề xuất đang chờ người đăng (là tôi) xem
app.get('/api/documents/proposals/awaiting-owner', requireAuth, async (req, res) => {
  try {
    if (!(await ownerFlowReady())) return res.json({ total: 0, items: [], enabled: false });
    const pool = await getPool();
    const r = await pool.request()
      .input('me', sql.VarChar(50), req.user.user_id)
      .query(`
        SELECT p.proposal_id, p.file_id, p.requester_id, p.note, p.created_at, p.status,
               p.document_code, p.title, p.signer, p.summary, p.issued_date, p.security_level_id,
               p.doc_type_id, p.issuing_unit_id, p.new_original_name,
               d.document_code AS current_document_code, d.title AS current_title,
               d.signer AS current_signer, d.summary AS current_summary, d.issued_date AS current_issued_date,
               d.security_level_id AS current_security_level_id, d.doc_type_id AS current_doc_type_id,
               d.issuing_unit_id AS current_issuing_unit_id,
               u.full_name AS requester_name, u.[rank] AS requester_rank, u.[position] AS requester_position,
               ru.name AS requester_unit_name,
               DATEADD(DAY, ${OWNER_REVIEW_DAYS}, p.created_at) AS auto_forward_at
        FROM DOCUMENT_REVISION_PROPOSAL p
        JOIN DOCUMENT d ON d.file_id = p.file_id
        JOIN [USER] u ON u.user_id = p.requester_id
        LEFT JOIN UNIT ru ON ru.unit_id = u.unit_id
        WHERE p.status = 'PENDING_OWNER' AND p.owner_id = @me
        ORDER BY p.created_at DESC`);
    await enrichLibraryProposals(r.recordset);
    res.json({ total: r.recordset.length, items: r.recordset, enabled: true });
  } catch (err) {
    console.error('[GET proposals awaiting-owner]', err);
    res.status(500).json({ error: err.message });
  }
});

// Người đề xuất tự rút lại đề xuất khi nó còn chờ người đăng xem (gửi nhầm...)
app.post('/api/documents/proposals/:proposalId/withdraw', requireAuth, async (req, res) => {
  try {
    const pool = await getPool();
    const r = await pool.request()
      .input('pid', sql.VarChar(50), req.params.proposalId)
      .query(`SELECT proposal_id, file_id, requester_id, status FROM DOCUMENT_REVISION_PROPOSAL WHERE proposal_id = @pid`);
    const p = r.recordset[0];
    if (!p) return res.status(404).json({ error: 'Không tìm thấy đề xuất' });
    if (p.requester_id !== req.user.user_id) {
      return res.status(403).json({ error: 'Chỉ người đề xuất mới được rút lại đề xuất' });
    }
    if (p.status !== 'PENDING_OWNER') {
      return res.status(409).json({
        error: 'Chỉ rút lại được khi đề xuất còn chờ người đăng xem. Đề xuất này đã được xử lý hoặc đã chuyển lên cấp trên.',
        code: 'CANNOT_WITHDRAW',
      });
    }
    const u = await pool.request()
      .input('pid', sql.VarChar(50), p.proposal_id)
      .query(`UPDATE DOCUMENT_REVISION_PROPOSAL SET status = 'CANCELLED', updated_at = GETDATE()
              WHERE proposal_id = @pid AND status = 'PENDING_OWNER'; SELECT @@ROWCOUNT AS n;`);
    if (u.recordset[0].n === 0) {
      return res.status(409).json({ error: 'Đề xuất vừa được người đăng xử lý, không thể rút lại', code: 'CANNOT_WITHDRAW' });
    }
    await writeAccessLog({
      userId: req.user.user_id, fileId: p.file_id, action: 'PROPOSAL_WITHDRAWN',
      ip: getClientIp(req), note: `Người đề xuất rút lại đề xuất ${p.proposal_id}`,
    });
    res.json({ success: true, proposal_id: p.proposal_id, status: 'CANCELLED' });
  } catch (err) {
    console.error('[POST proposals withdraw]', err);
    res.status(500).json({ error: err.message });
  }
});

async function loadOwnerProposal(req, res) {
  const r = await (await getPool()).request()
    .input('pid', sql.VarChar(50), req.params.proposalId)
    .query(`SELECT proposal_id, file_id, owner_id, status FROM DOCUMENT_REVISION_PROPOSAL WHERE proposal_id = @pid`);
  const p = r.recordset[0];
  if (!p) { res.status(404).json({ error: 'Không tìm thấy đề xuất' }); return null; }
  if (p.owner_id !== req.user.user_id) {
    res.status(403).json({ error: 'Chỉ người đăng văn bản mới xử lý được bước này', code: 'NOT_DOCUMENT_OWNER' });
    return null;
  }
  if (p.status !== 'PENDING_OWNER') {
    res.status(409).json({ error: `Đề xuất không còn ở trạng thái chờ người đăng (hiện: ${p.status})` });
    return null;
  }
  return p;
}

// A chuyển đề xuất lên cấp trên duyệt
app.post('/api/documents/proposals/:proposalId/owner-forward', requireAuth, async (req, res) => {
  try {
    const p = await loadOwnerProposal(req, res);
    if (!p) return;
    const note = String(req.body?.note || '').trim().slice(0, 500) || null;
    await (await getPool()).request()
      .input('pid', sql.VarChar(50), p.proposal_id)
      .input('note', sql.NVarChar(500), note)
      .query(`UPDATE DOCUMENT_REVISION_PROPOSAL
              SET status = 'PENDING', owner_decision = 'FORWARDED', owner_decided_at = GETDATE(),
                  owner_note = @note, updated_at = GETDATE()
              WHERE proposal_id = @pid AND status = 'PENDING_OWNER'`);
    await writeAccessLog({
      userId: req.user.user_id, fileId: p.file_id, action: 'PROPOSAL_OWNER_FORWARD',
      ip: getClientIp(req), note: `Người đăng chuyển đề xuất ${p.proposal_id} lên cấp trên duyệt`,
    });
    res.json({ success: true, proposal_id: p.proposal_id, status: 'PENDING' });
  } catch (err) {
    console.error('[POST owner-forward]', err);
    res.status(500).json({ error: err.message });
  }
});

// A từ chối đề xuất (bắt buộc ghi lý do)
app.post('/api/documents/proposals/:proposalId/owner-reject', requireAuth, async (req, res) => {
  try {
    const reason = String(req.body?.reason || '').trim().slice(0, 500);
    if (!reason) return res.status(400).json({ error: 'Cần ghi lý do từ chối' });
    const p = await loadOwnerProposal(req, res);
    if (!p) return;
    await (await getPool()).request()
      .input('pid', sql.VarChar(50), p.proposal_id)
      .input('me', sql.VarChar(50), req.user.user_id)
      .input('reason', sql.NVarChar(500), reason)
      .query(`UPDATE DOCUMENT_REVISION_PROPOSAL
              SET status = 'REJECTED', owner_decision = 'REJECTED', owner_decided_at = GETDATE(),
                  owner_note = @reason, reviewed_by = @me, reviewed_at = GETDATE(),
                  review_note = @reason, updated_at = GETDATE()
              WHERE proposal_id = @pid AND status = 'PENDING_OWNER'`);
    await writeAccessLog({
      userId: req.user.user_id, fileId: p.file_id, action: 'PROPOSAL_OWNER_REJECT',
      ip: getClientIp(req), note: `Người đăng từ chối đề xuất ${p.proposal_id}: ${reason}`,
    });
    res.json({ success: true, proposal_id: p.proposal_id, status: 'REJECTED' });
  } catch (err) {
    console.error('[POST owner-reject]', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/documents/proposals/pending', requireAuth, requirePermission('DOC_VIEW'), async (req, res) => {
  try {
    const pool = await getPool();
    // Danh sách theo BẢNG QUYỀN: Admin thấy hết; Chỉ huy / người được ủy quyền thấy trong phạm vi đơn vị; còn lại chỉ thấy của mình
    const auth = await approvalAuthority.getAuthority(req.user, 'APPROVAL_VALIDATE');
    const isAdmin = auth.all === true;
    const isCommander = auth.level !== 'NONE' && !auth.all;
    const dReady = await delegatedReady();

    const r = pool.request();
    let query = `
      SELECT p.*,
             d.document_code AS current_document_code,
             d.title AS current_title,
             d.signer AS current_signer,
             d.security_level_id AS current_security_level_id,
             d.doc_type_id AS current_doc_type_id,
             d.issued_date AS current_issued_date,
             d.issuing_unit_id AS current_issuing_unit_id,
             d.deleted_reason,
             d.uploaded_by AS document_uploaded_by,
             u.full_name AS requester_name,
             u.rank AS requester_rank,
             u.position AS requester_position,
             unit.name AS issuing_unit_name,
             cur_unit.name AS current_unit_name,
             sl.name AS security_level_name,
             cur_sl.name AS current_security_name${dReady ? ', vb.full_name AS validated_by_name' : ''}
      FROM DOCUMENT_REVISION_PROPOSAL p
      JOIN DOCUMENT d ON d.file_id = p.file_id
      JOIN [USER] u ON u.user_id = p.requester_id
      ${dReady ? 'LEFT JOIN [USER] vb ON vb.user_id = p.validated_by' : ''}
      LEFT JOIN UNIT unit ON unit.unit_id = p.issuing_unit_id
      LEFT JOIN UNIT cur_unit ON cur_unit.unit_id = d.issuing_unit_id
      LEFT JOIN SECURITY_LEVEL sl ON sl.level_id = p.security_level_id
      LEFT JOIN SECURITY_LEVEL cur_sl ON cur_sl.level_id = d.security_level_id
      WHERE p.status = 'PENDING'
    `;

       if (!isAdmin && isCommander) {
      const userUnitId = await resolveUserUnitId(req.user);
      const targetUnits = userUnitId ? await getSubtreeUnits(userUnitId) : [];

      if (targetUnits.length > 0) {
        const params = targetUnits.map((_, i) => `@u_${i}`);
        // ✅ Lọc theo u.unit_id (Đơn vị người đề xuất) HOẶC d.issuing_unit_id (Đơn vị của văn bản)
        query += ` AND (u.unit_id IN (${params.join(', ')}) OR d.issuing_unit_id IN (${params.join(', ')}))`;
        targetUnits.forEach((uId, i) => r.input(`u_${i}`, sql.NVarChar(50), uId));
      } else {
        query += ` AND 1 = 0`;
      }
    } else if (!isAdmin && !isCommander) {
      query += ` AND p.requester_id = @my_uid`;
      r.input('my_uid', sql.VarChar(50), req.user.user_id);
    }

    query += ` ORDER BY p.created_at DESC`;
    const result = await r.query(query);
    await enrichLibraryProposals(result.recordset);
    res.json({ total: result.recordset.length, items: result.recordset });
  } catch (err) {
    console.error('[GET proposals pending]', err);
    res.status(500).json({ error: err.message });
  }
});

async function approveProposalCore({ proposalId, reviewerUser, reviewNote, clientIp }) {
  const pool = await getPool();
  const propRes = await pool.request()
    .input('pid', sql.VarChar(50), proposalId)
    .query(`
      SELECT p.*, d.stored_path AS old_stored_path, d.sha256 AS old_sha256, d.issuing_unit_id AS doc_unit_id,
             d.deleted_at AS doc_deleted_at, d.deleted_reason AS doc_deleted_reason
      FROM DOCUMENT_REVISION_PROPOSAL p
      JOIN DOCUMENT d ON d.file_id = p.file_id
      WHERE p.proposal_id = @pid
    `);
  if (propRes.recordset.length === 0) throw Object.assign(new Error('Không tìm thấy đề xuất'), { status: 404 });
  const prop = propRes.recordset[0];
  if (prop.status !== 'PENDING') throw Object.assign(new Error(`Đề xuất đã ở trạng thái ${prop.status}`), { status: 409 });
  // Chặn TRƯỚC khi đụng tới tệp: duyệt đề xuất không được làm bản đã xóa sống lại
  const deletedError = () => Object.assign(
    new Error('Tài liệu đã bị xóa nên không thể phê duyệt đề xuất này. Hãy bấm Từ chối để đóng đề xuất.'),
    { status: 409 });
  if (lifecycle.isDeleted({ deleted_at: prop.doc_deleted_at, deleted_reason: prop.doc_deleted_reason })) throw deletedError();

  let finalStoredPath = prop.old_stored_path;
  let finalOriginalName = null;
  let finalMimeType = null;
  let finalFileSize = null;
  let finalSha256 = null;
  let replacedFile = false;

  const isLib = isLibraryId(prop.file_id);
  if (isLib && prop.new_stored_path) {
    // Thư viện: tệp đề xuất đã nằm sẵn trong uploads/thu-vien-so với tên duy nhất
    const abs = safePathJoin(ROOT_DIR, prop.new_stored_path);
    if (!abs || !fs.existsSync(abs)) throw new Error('Không tìm thấy tệp PDF của đề xuất, chưa thể phê duyệt');
    finalStoredPath = prop.new_stored_path;
    finalOriginalName = prop.new_original_name;
    finalMimeType = prop.new_mime_type;
    finalFileSize = prop.new_file_size;
    finalSha256 = prop.new_sha256;
    replacedFile = true;
  } else if (prop.new_stored_path) {
    const { getModuleUploadPath: getModPath, MODULES: modConsts } = require('./src/storage-helper');
    const { yyyymmdd, typeSafe, codeSafe } = buildStoredPath({
      docTypeId: prop.doc_type_id, documentCode: prop.document_code, fallbackId: prop.file_id,
    });
    const sha8 = (prop.new_sha256 || '00000000').slice(0, 8);
    const fileName = `${yyyymmdd}_${typeSafe}_${codeSafe}_${sha8}.pdf`;
    const { absPath: folderAbsPath, relPath: folderRelPath } = getModPath(modConsts.DOCUMENTS, new Date());
    const relPath = `${folderRelPath}/${fileName}`;
    const absPath = path.join(folderAbsPath, fileName);
    const propAbs = safePathJoin(ROOT_DIR, prop.new_stored_path);

    if (absPath && propAbs && fs.existsSync(propAbs)) {
      if (absPath !== propAbs) {
        fs.mkdirSync(path.dirname(absPath), { recursive: true });
        fs.copyFileSync(propAbs, absPath);
        try { fs.unlinkSync(propAbs); } catch (_) {}
      }
      finalStoredPath = relPath;
      finalOriginalName = prop.new_original_name;
      finalMimeType = prop.new_mime_type;
      finalFileSize = prop.new_file_size;
      finalSha256 = prop.new_sha256;
      replacedFile = true;
    } else if (absPath && fs.existsSync(absPath)) {
      finalStoredPath = relPath;
      finalOriginalName = prop.new_original_name;
      finalMimeType = prop.new_mime_type;
      finalFileSize = prop.new_file_size;
      finalSha256 = prop.new_sha256;
      replacedFile = true;
    }
  }

  const reqUpdate = pool.request()
    .input('fid', sql.VarChar(50), prop.file_id)
    .input('code', sql.NVarChar(100), prop.document_code || null)
    .input('title', sql.NVarChar(500), prop.title)
    .input('type', sql.VarChar(20), prop.doc_type_id || null)
    .input('issued', sql.Date, prop.issued_date || null)
    .input('unit', sql.NVarChar(50), prop.issuing_unit_id || null)
    .input('signer', sql.NVarChar(100), prop.signer || null)
    .input('summary', sql.NVarChar(sql.MAX), prop.summary || null)
    .input('level', sql.Int, prop.security_level_id)
    .input('path', sql.NVarChar(500), finalStoredPath);

  let sqlUpdate = `
    UPDATE DOCUMENT SET
      document_code = @code, title = @title, doc_type_id = @type,
      issued_date = @issued, issuing_unit_id = @unit,
      signer = @signer, summary = @summary, security_level_id = @level,
      stored_path = @path, updated_at = GETDATE(),
      deleted_at = NULL, deleted_reason = NULL, deleted_by = NULL
  `;
  if (replacedFile) {
    sqlUpdate += `, original_name = @orig, mime_type = @mime, file_size = @size, sha256 = @sha`;
    reqUpdate.input('orig', sql.NVarChar(255), finalOriginalName);
    reqUpdate.input('mime', sql.VarChar(100), finalMimeType);
    reqUpdate.input('size', sql.BigInt, finalFileSize);
    reqUpdate.input('sha', sql.Char(64), finalSha256);
  }
  // Điều kiện lặp lại trong câu lệnh để chặn trường hợp bị xóa ngay trong lúc đang duyệt
  sqlUpdate += ` WHERE file_id = @fid AND (deleted_at IS NULL OR deleted_reason = 'PENDING_APPROVAL');
    SELECT @@ROWCOUNT AS n;`;
  const applied = await reqUpdate.query(sqlUpdate);
  if (!applied.recordset[0].n) throw deletedError();
  const oldPath = prop.old_stored_path;
  if (replacedFile && oldPath && oldPath !== finalStoredPath && validateStoredPath(oldPath)) {
    const oldAbs = safePathJoin(ROOT_DIR, oldPath);
    if (oldAbs && fs.existsSync(oldAbs) && !(await xoaSach.conDung(pool, sql, oldPath))) {
      try { fs.unlinkSync(oldAbs); } catch (e) { console.warn('[duyệt] xoá tệp cũ:', e.message); }
    }
  }
  if (isLib) await applyLibraryProposal(proposalId, prop.file_id);

  await pool.request()
    .input('pid', sql.VarChar(50), proposalId)
    .input('reviewer', sql.VarChar(50), reviewerUser.user_id)
    .input('note', sql.NVarChar(500), reviewNote || 'Đã chấp thuận đề xuất')
    .query(`
      UPDATE DOCUMENT_REVISION_PROPOSAL SET
        status = 'APPROVED', reviewed_by = @reviewer, reviewed_at = GETDATE(),
        review_note = @note, updated_at = GETDATE()
      WHERE proposal_id = @pid
    `);

  await writeAccessLog({
    userId: reviewerUser.user_id, fileId: prop.file_id, action: 'PROPOSAL_APPROVED',
    ip: clientIp || '',
    note: `Phê duyệt đề xuất ${proposalId} cho văn bản ${prop.file_id}`,
  });

  try {
    // Văn bản mới được duyệt thì nội dung không đổi (chỉ đổi đường dẫn): không đọc lại, chỉ chuyển sang kho AI
    const contentChanged = replacedFile && Boolean(prop.new_sha256) && prop.new_sha256 !== prop.old_sha256;
    if (!(await ocrQueue.onDocumentChanged(prop.file_id, { replaced: contentChanged }))) {
      syncToAI('ingest', {
        file_id: prop.file_id,
        document_code: prop.document_code || prop.file_id,
        title: prop.title,
        stored_path: finalStoredPath,
        security_level_id: prop.security_level_id,
      });
    }
  } catch (_) {}

  return { success: true, message: 'Đã phê duyệt và áp dụng đề xuất chỉnh sửa văn bản thành công', file_id: prop.file_id };
}

// Thẩm quyền duyệt đề xuất theo BẢNG QUYỀN (APPROVAL_VALIDATE): Admin/Chỉ huy có quyền → duyệt CHÍNH THỨC;
// người khác được Admin cấp quyền → chỉ THẨM ĐỊNH, phải có Chỉ huy cấp trên xác nhận mới chính thức thành công.
const { createApprovalAuthority, delegatedReady } = require('./src/approval-authority');
const approvalAuthority = createApprovalAuthority({ getUserPermissions, resolveUserRoles });

async function requireProposalApprover(req, res, next) {
  if (!req.user?.is_authenticated) {
    return res.status(401).json({ error: 'Cần đăng nhập để thực hiện thao tác này', code: 'UNAUTHENTICATED' });
  }
  try {
    const auth = await approvalAuthority.getAuthority(req.user, 'APPROVAL_VALIDATE');
    if (auth.level === 'NONE') {
      await writeAccessLog({
        userId: req.user.user_id, fileId: null, action: 'PROPOSAL_APPROVE_DENIED',
        ip: getClientIp(req), note: `Không có quyền duyệt mà cố duyệt/từ chối đề xuất ${req.params.proposalId}`,
      }).catch(() => {});
      return res.status(403).json({
        error: 'Bạn không có quyền xét duyệt đề xuất (cần được cấp quyền duyệt trong bảng quyền)',
        code: 'PERMISSION_DENIED',
      });
    }
    req.approvalLevel = auth.level; // 'FINAL' | 'DELEGATE'
    const pool = await getPool();
    const pr = await pool.request()
      .input('pid', sql.VarChar(50), req.params.proposalId)
      .query(`SELECT p.requester_id, u.unit_id AS requester_unit, d.issuing_unit_id AS doc_unit
              FROM DOCUMENT_REVISION_PROPOSAL p
              JOIN DOCUMENT d ON d.file_id = p.file_id
              JOIN [USER] u ON u.user_id = p.requester_id
              WHERE p.proposal_id = @pid`);
    if (pr.recordset.length === 0) return next(); // để handler trả "Không tìm thấy đề xuất" như cũ
    req.proposalRequesterId = pr.recordset[0].requester_id;
    if (auth.all) return next();
    // Chỉ duyệt/thẩm định đề xuất thuộc đơn vị mình và cấp dưới (khớp danh sách chờ duyệt)
    if (approvalAuthority.covers(auth, [pr.recordset[0].requester_unit, pr.recordset[0].doc_unit])) return next();
    return res.status(403).json({
      error: 'Đề xuất này không thuộc đơn vị của bạn hoặc cấp dưới nên bạn không có thẩm quyền duyệt',
      code: 'PROPOSAL_OUT_OF_SCOPE',
    });
  } catch (err) {
    console.error('[requireProposalApprover]', err);
    res.status(500).json({ error: 'Lỗi kiểm tra quyền phê duyệt đề xuất' });
  }
}

// Người được ủy quyền (không phải Chỉ huy/Admin): chỉ ghi nhận thẩm định, KHÔNG áp dụng thay đổi
async function validateProposalAsDelegate(req, res, decision, note) {
  if (req.proposalRequesterId && req.proposalRequesterId === req.user.user_id) {
    return res.status(403).json({ error: 'Bạn không thể tự thẩm định đề xuất của chính mình', code: 'SELF_VALIDATE' });
  }
  const n = await approvalAuthority.recordValidation({
    table: 'DOCUMENT_REVISION_PROPOSAL', id: req.params.proposalId, userId: req.user.user_id, decision, note,
  });
  if (n === 0) return res.status(400).json({ error: 'Đề xuất không còn ở trạng thái chờ Chỉ huy duyệt' });
  await writeAccessLog({
    userId: req.user.user_id, fileId: null, action: decision === 'APPROVE' ? 'PROPOSAL_VALIDATED' : 'PROPOSAL_VALIDATE_REJECT',
    ip: getClientIp(req),
    note: `Thẩm định đề xuất ${req.params.proposalId} (${decision === 'APPROVE' ? 'đề nghị duyệt' : 'đề nghị từ chối'})${note ? ': ' + String(note).slice(0, 200) : ''}`,
  }).catch(() => {});
  return res.json({
    success: true, validated: true, final: false,
    message: 'Đã thẩm định — đề xuất chờ Chỉ huy cấp trên xác nhận mới chính thức thành công',
  });
}

async function rejectProposalCore({ proposalId, reviewerUser, reviewNote, clientIp }) {
  const pool = await getPool();
  const propRes = await pool.request()
    .input('pid', sql.VarChar(50), proposalId)
    .query(`
      SELECT p.*, d.issuing_unit_id AS doc_unit_id
      FROM DOCUMENT_REVISION_PROPOSAL p
      JOIN DOCUMENT d ON d.file_id = p.file_id
      WHERE p.proposal_id = @pid
    `);
  if (propRes.recordset.length === 0) throw Object.assign(new Error('Không tìm thấy đề xuất'), { status: 404 });
  const prop = propRes.recordset[0];
  if (prop.status !== 'PENDING') throw Object.assign(new Error(`Đề xuất đã ở trạng thái ${prop.status}`), { status: 409 });

  await pool.request()
    .input('pid', sql.VarChar(50), proposalId)
    .input('fid', sql.VarChar(50), prop.file_id)
    .input('reviewer', sql.VarChar(50), reviewerUser.user_id)
    .input('note', sql.NVarChar(500), reviewNote || 'Không chấp thuận đề xuất')
    .query(`
      UPDATE DOCUMENT_REVISION_PROPOSAL SET
        status = 'REJECTED', reviewed_by = @reviewer, reviewed_at = GETDATE(),
        review_note = @note, updated_at = GETDATE()
      WHERE proposal_id = @pid;

      UPDATE DOCUMENT SET
        deleted_reason = 'REJECTED_BY_COMMANDER', updated_at = GETDATE()
      WHERE file_id = @fid AND deleted_reason = 'PENDING_APPROVAL';
    `);

  await writeAccessLog({
    userId: reviewerUser.user_id, fileId: prop.file_id, action: 'PROPOSAL_REJECTED',
    ip: clientIp || '',
    note: `Từ chối đề xuất ${proposalId} cho văn bản ${prop.file_id}`,
  });

  return { success: true, message: 'Đã từ chối đề xuất chỉnh sửa' };
}

app.post('/api/documents/proposals/:proposalId/approve', requireAuth, requireProposalApprover, async (req, res) => {
  try {
    if (req.approvalLevel === 'DELEGATE') return await validateProposalAsDelegate(req, res, 'APPROVE', req.body?.review_note);
    const result = await approveProposalCore({
      proposalId: req.params.proposalId,
      reviewerUser: req.user,
      reviewNote: req.body?.review_note,
      clientIp: getClientIp(req),
    });
    res.json(result);
  } catch (err) {
    console.error('[POST proposals approve]', err);
    res.status(err.status || 500).json({ error: err.message });
  }
});

app.post('/api/documents/proposals/:proposalId/reject', requireAuth, requireProposalApprover, async (req, res) => {
  try {
    if (req.approvalLevel === 'DELEGATE') return await validateProposalAsDelegate(req, res, 'REJECT', req.body?.review_note || req.body?.reason);
    const result = await rejectProposalCore({
      proposalId: req.params.proposalId,
      reviewerUser: req.user,
      reviewNote: req.body?.review_note || req.body?.reason,
      clientIp: getClientIp(req),
    });
    res.json(result);
  } catch (err) {
    console.error('[POST proposals reject]', err);
    res.status(err.status || 500).json({ error: err.message });
  }
});

app.delete('/api/documents/:fileId', requireAuth, requirePermission('DOC_DELETE'), async (req, res) => {
  const fileId = req.params.fileId;
  const reason = (req.body?.reason || req.query.reason || '').trim().slice(0, 500);
  try {
    const pool = await getPool();
    const check = await pool.request()
      .input('fid', sql.VarChar(50), fileId)
      .query(`SELECT deleted_at, title FROM DOCUMENT WHERE file_id = @fid`);
    if (check.recordset.length === 0) return res.status(404).json({ error: 'Không tìm thấy tài liệu' });
    if (check.recordset[0].deleted_at) return res.status(400).json({ error: 'Tài liệu đã được xóa trước đó' });

    const result = await lifecycle.softDeleteDocument({ pool, sql, fileId, userId: req.user.user_id, reason });
    if (!result.deleted) return res.status(400).json({ error: 'Tài liệu đã được xóa trước đó' });

    await writeAccessLog({
      userId: req.user.user_id, fileId, action: 'DELETE_SOFT',
      ip: getClientIp(req),
      note: `Xóa mềm: ${check.recordset[0].title}${reason ? ` — Lý do: ${reason}` : ''}`
        + (result.closed ? ` (đóng ${result.closed} đề xuất đang chờ)` : ''),
    });

    // Đồng bộ gỡ khỏi kho Vector
    syncToAI('delete', { file_id: fileId });

    res.json({ success: true, file_id: fileId, soft_deleted: true, closed_proposals: result.closed });
  } catch (err) {
    console.error('[DELETE soft]', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/documents/:fileId/restore', requireAuth, requirePermission('DOC_RESTORE'), async (req, res) => {
  const fileId = req.params.fileId;
  try {
    const pool = await getPool();
    const check = await pool.request()
      .input('fid', sql.VarChar(50), fileId)
      .query(`SELECT deleted_at, deleted_reason, title FROM DOCUMENT WHERE file_id = @fid`);
    if (check.recordset.length === 0) return res.status(404).json({ error: 'Không tìm thấy tài liệu' });
    const target = check.recordset[0];
    if (!target.deleted_at) return res.status(400).json({ error: 'Tài liệu không ở trong thùng rác' });
    if (lifecycle.isPending(target)) {
      return res.status(409).json({ error: 'Văn bản đang chờ duyệt, chỉ được đưa vào lưu hành bằng Phê duyệt.', code: 'PENDING_APPROVAL' });
    }
    if (target.deleted_reason === lifecycle.REJECTED
        && !lifecycle.mayRestoreRejected(req.user.user_id, await resolveUserRoles(req.user))) {
      return res.status(403).json({ error: 'Văn bản đã bị từ chối duyệt, chỉ Chỉ huy / Quản trị viên được khôi phục.', code: 'REJECTED_ITEM' });
    }

    await pool.request()
      .input('fid', sql.VarChar(50), fileId)
      .input('pending', sql.NVarChar(500), lifecycle.PENDING)
      // Cùng điều kiện với lifecycle.trashCondition(), viết thành truy vấn tham số hóa
      .query(`UPDATE DOCUMENT SET deleted_at = NULL, deleted_by = NULL, deleted_reason = NULL, updated_at = GETDATE()
              WHERE file_id = @fid AND deleted_at IS NOT NULL AND ISNULL(deleted_reason, '') <> @pending`);

    await writeAccessLog({
      userId: req.user.user_id, fileId, action: 'DOC_RESTORE',
      ip: getClientIp(req), note: `Khôi phục: ${check.recordset[0].title}`,
    });

    // Tự động nạp lại vào kho Vector
    pool.request()
      .input('fid', sql.VarChar(50), fileId)
      .query(`SELECT file_id, document_code, title, stored_path, security_level_id FROM DOCUMENT WHERE file_id = @fid`)
      .then(async (r) => {
        if (!r.recordset || !r.recordset[0]) return;
        if (!(await ocrQueue.onDocumentChanged(fileId))) syncToAI('ingest', r.recordset[0]);
      })
      .catch((err) => console.warn('[restore AI notice]:', err.message));

    res.json({ success: true, file_id: fileId, restored: true });
  } catch (err) {
    console.error('[POST restore]', err);
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/documents/:fileId/purge', requireAuth, requirePermission('DOC_PURGE'), async (req, res) => {
  const fileId = req.params.fileId;
  const confirm = (req.body?.confirm || req.query.confirm || '').trim();
  if (confirm !== fileId) {
    return res.status(400).json({ error: 'Xác nhận không khớp. Gửi body { "confirm": "<fileId>" } để xác nhận.' });
  }

  try {
    const pool = await getPool();
    const check = await pool.request()
      .input('fid', sql.VarChar(50), fileId)
      .query(`SELECT stored_path, original_name, title, deleted_at, deleted_reason FROM DOCUMENT WHERE file_id = @fid`);
    if (check.recordset.length === 0) return res.status(404).json({ error: 'Không tìm thấy tài liệu' });
    const doc = check.recordset[0];
    if (!doc.deleted_at) return res.status(400).json({ error: 'Tài liệu chưa xóa mềm. Xóa mềm trước khi purge.' });
    if (lifecycle.isPending(doc)) {
      return res.status(409).json({ error: 'Văn bản đang chờ duyệt, không thể xóa vĩnh viễn. Hãy Từ chối trước.', code: 'PENDING_APPROVAL' });
    }

    // Bản trùng có thể dùng chung một tệp: còn bản ghi hay đề xuất khác dùng thì giữ tệp
    const others = (await pool.request()
      .input('fid', sql.VarChar(50), fileId)
      .input('p', sql.NVarChar(500), doc.stored_path)
      .query(`SELECT (SELECT COUNT(*) FROM DOCUMENT WHERE stored_path = @p AND file_id <> @fid)
                   + (SELECT COUNT(*) FROM DOCUMENT_REVISION_PROPOSAL WHERE new_stored_path = @p AND file_id <> @fid) AS n`)).recordset[0].n;

    const extra = await xoaSach.tepPhu(pool, sql, fileId);
    await pool.request().input('fid', sql.VarChar(50), fileId).query(`DELETE FROM DOCUMENT WHERE file_id = @fid`);
    await xoaSach.sauKhiXoa(pool, fileId);

    for (const p of extra.filter((x) => x !== doc.stored_path && validateStoredPath(x))) {
      const abs = safePathJoin(ROOT_DIR, p);
      if (abs && fs.existsSync(abs) && !(await xoaSach.conDung(pool, sql, p))) {
        try { fs.unlinkSync(abs); } catch (e) { console.warn('[purge] unlink:', e.message); }
      }
    }

    if (!others && validateStoredPath(doc.stored_path)) {
      const abs = safePathJoin(ROOT_DIR, doc.stored_path);
      if (abs && fs.existsSync(abs)) {
        try { fs.unlinkSync(abs); } catch (e) { console.warn('[purge] unlink:', e.message); }
      }
    }

    // Đồng bộ gỡ hoàn toàn khỏi kho Vector
    syncToAI('delete', { file_id: fileId });

    await writeAccessLog({
      userId: req.user.user_id, fileId: null, action: 'DOC_PURGE',
      ip: getClientIp(req), note: `XÓA VĨNH VIỄN: ${doc.title} (${doc.original_name})`,
    });

    res.json({ success: true, file_id: fileId, purged: true });
  } catch (err) {
    console.error('[DELETE purge]', err);
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════════════════════════════
// FILE VIEW/DOWNLOAD
// ═══════════════════════════════════════════════════════════════
app.get('/api/files/:fileId/view', async (req, res) => {
  const ip = getClientIp(req);
  const fileId = req.params.fileId;
  const isDownload = req.query.download === '1';

  // [P0 SECURITY & AUDIT] Giải mã danh tính từ Token vân tay nếu có
  if ((!req.user || req.user.user_id === 'GUEST') && req.headers['x-fingerprint-token']) {
    try {
      const decodedFp = jwt.verify(req.headers['x-fingerprint-token'], JWT_SECRET);
      // [SECURITY] Chỉ chấp nhận token vân tay đúng mục đích, đúng tài liệu; cấp mật lấy từ CSDL
      // (không tin/không mặc định 5 như trước) và chỉ cho tài khoản đang hoạt động.
      // (khớp file_id được kiểm tra lại ở bước xác thực vân tay Cấp 3+ bên dưới)
      if (decodedFp && decodedFp.user_id && decodedFp.purpose === 'file_access') {
        const poolFp = await getPool();
        const u = await poolFp.request()
          .input('uid', sql.VarChar(50), decodedFp.user_id)
          .query(`SELECT clearance_level_id, status FROM [USER] WHERE user_id = @uid`);
        const row = u.recordset[0];
        if (row && row.status === 'active') {
          req.user = {
            user_id: decodedFp.user_id,
            clearance_level_id: row.clearance_level_id,
            roles: [],
            permissions: [],
            is_authenticated: true,
          };
        }
      }
    } catch (_) {}
  }

  // [QUY CHẾ ĐẠI BIỂU THƯ VIỆN SỐ]
  // Tài khoản GUEST được xem là Đại biểu tham quan Thư viện số Quân khu 7.
  // Cho phép Đại biểu thực hiện mọi thao tác xem và tải tài liệu Cấp 1 (Công khai) và Cấp 2 (Nội bộ Thư viện số)
  // mà không cần tốn thời gian cấp tài khoản riêng.
  const isGuest = !req.user || !req.user.is_authenticated || req.user.user_id === 'GUEST';
  if (isGuest) {
    req.user = {
      user_id: 'GUEST',
      full_name: 'Đại biểu',
      clearance_level_id: GUEST_CLEARANCE_LEVEL,
      roles: ['DELEGATE'],
      permissions: ['DOC_VIEW', 'DOC_DOWNLOAD'],
      is_authenticated: false,
      is_guest: true,
    };
  }

  // Tầng 2: quyền xem/tải bị khóa bảo vệ → cần duyệt cho đúng tài liệu này

  try {
    const pool = await getPool();
    let result = await pool.request()
      .input('file_id', sql.VarChar(100), fileId)
      .query(`SELECT stored_path, original_name, mime_type, security_level_id, sha256, deleted_at, deleted_reason, uploaded_by, file_id, document_code FROM DOCUMENT WHERE file_id = @file_id`);

    // Không thấy theo file_id thì thử đúng số hiệu. Không tìm gần đúng: dễ trả nhầm tài liệu.
    if (result.recordset.length === 0) {
      result = await pool.request()
        .input('file_id', sql.NVarChar(100), fileId)
        .query(`SELECT stored_path, original_name, mime_type, security_level_id, sha256, deleted_at, deleted_reason, uploaded_by, file_id, document_code FROM DOCUMENT WHERE document_code = @file_id`);
    }

    if (result.recordset.length === 0) {
      await writeAccessLog({ userId: req.user.user_id, fileId, action: 'DENIED', ip, note: 'Không tìm thấy' });
      return res.status(404).json({ error: 'Không tìm thấy tài liệu' });
    }
    const doc = result.recordset[0];
    const canonicalFileId = doc.file_id || fileId;
    const isLibDoc = isLibraryId(canonicalFileId);
    // Thư viện mở cho mọi người. Văn bản: quyền xem/tải đang bị khóa bảo vệ → cần duyệt cho đúng tài liệu này.
    // Xét theo tài liệu THỰC SỰ tìm được (không theo chuỗi người dùng gửi lên).
    if (!isLibDoc && !(await docViewGate(req, res, isDownload ? 'DOC_DOWNLOAD' : 'DOC_VIEW'))) return;

    if (doc.deleted_at) {
      const isPendingApproval = (doc.deleted_reason === 'PENDING_APPROVAL');
      const userRoles = await resolveUserRoles(req.user);
      const isApprover =
        userRoles.includes('ROL-01') ||
        userRoles.includes('ROL-02') ||
        req.user?.user_id === 'USR-001' ||
        (req.user?.roles || []).includes('ROL-01') ||
        (req.user?.roles || []).includes('ROL-02') ||
        (req.user?.role_names || []).some((r) => String(r).toLowerCase().includes('chỉ huy') || String(r).toLowerCase().includes('admin'));
      const isOwner = (doc.uploaded_by && doc.uploaded_by === req.user.user_id);
      const canViewTrash = (req.user.permissions || []).includes(isLibDoc ? 'LIB_TRASH_VIEW' : 'DOC_TRASH_VIEW')
                          || (req.user.roles || []).includes('ROL-01');
      if (!canViewTrash && !(isPendingApproval && (isApprover || isOwner))) {
        await writeAccessLog({ userId: req.user.user_id, fileId: canonicalFileId, action: 'DENIED', ip, note: 'Tài liệu đã xóa hoặc chưa được duyệt' });
        return res.status(404).json({ error: 'Không tìm thấy tài liệu' });
      }
    }

    if (doc.security_level_id > guestAwareClearance(req.user, canonicalFileId)) {
      await writeAccessLog({
        userId: req.user.user_id,
        fileId: canonicalFileId,
        action: 'DENIED',
        ip,
        note: isGuest
          ? 'TỪ CHỐI: Đại biểu (GUEST) không được phép truy cập tài liệu Mật (Cấp 3+).'
          : 'Không đủ cấp mật',
      });
      return res.status(403).json({
        error: isGuest
          ? 'Tài liệu thuộc cấp độ Mật trở lên. Vui lòng đăng nhập tài khoản quân nhân và xác thực vân tay 2FA.'
          : 'Không có quyền truy cập',
        require_login: isGuest,
      });
    }

    if (doc.security_level_id >= 3) {
      const fpToken = req.headers['x-fingerprint-token'];
      if (!fpToken) {
        return res.status(403).json({
          error: 'Tài liệu Cấp 3+ yêu cầu xác thực vân tay',
          require_fingerprint: true,
        });
      }
      try {
  const decoded = jwt.verify(fpToken, JWT_SECRET);
  if (decoded.purpose !== 'file_access') throw new Error('Sai purpose');
  if (decoded.file_id !== fileId && decoded.file_id !== canonicalFileId) throw new Error('Token không khớp file');
  if (decoded.user_id !== req.user.user_id) throw new Error('Token không khớp user');
  // [v5.1] Cấp 4-5 bắt buộc phải có pin_verified trong token
  if (doc.security_level_id >= 4 && !decoded.pin_verified) {
    throw new Error('PIN_NOT_VERIFIED');
  }
  } catch (err) {
    const isPinMissing = err.message === 'PIN_NOT_VERIFIED';
    return res.status(403).json({
      error: isPinMissing
        ? 'Tài liệu Cấp 4+ yêu cầu nhập mã PIN. Vui lòng quét vân tay và nhập PIN.'
        : 'Phiên xác thực vân tay đã hết hạn. Vui lòng quét lại.',
      require_fingerprint: true,
      require_pin: isPinMissing,
    });
  }

      if (isDownload) {
        await writeAccessLog({ userId: req.user.user_id, fileId: canonicalFileId, action: 'DENIED', ip, note: 'Cấp 3+ không được tải' });
        return res.status(403).json({ error: 'Tài liệu Cấp 3+ chỉ xem trực tiếp, không tải về.' });
      }
    }

    if (!validateStoredPath(doc.stored_path)) {
      await writeAccessLog({ userId: req.user.user_id, fileId: canonicalFileId, action: 'DENIED', ip, note: 'Path không hợp lệ' });
      return res.status(400).json({ error: 'Đường dẫn tệp không hợp lệ' });
    }

    let filePath = safePathJoin(ROOT_DIR, doc.stored_path);
    if (!filePath || !fs.existsSync(filePath)) {
      // [FALLBACK RESOLVER] Tương thích ngược/xuôi giữa uploads/2026/ và uploads/van-ban-so/2026/
      if (doc.stored_path && doc.stored_path.startsWith('uploads/2026/')) {
        const altRel = doc.stored_path.replace('uploads/2026/', 'uploads/van-ban-so/2026/');
        const altPath = safePathJoin(ROOT_DIR, altRel);
        if (altPath && fs.existsSync(altPath)) filePath = altPath;
      } else if (doc.stored_path && doc.stored_path.startsWith('uploads/van-ban-so/2026/')) {
        const altRel = doc.stored_path.replace('uploads/van-ban-so/2026/', 'uploads/2026/');
        const altPath = safePathJoin(ROOT_DIR, altRel);
        if (altPath && fs.existsSync(altPath)) filePath = altPath;
      }
    }
    if (!filePath || !fs.existsSync(filePath)) {
      const sha8 = doc.sha256 ? String(doc.sha256).trim().slice(0, 8) : null;
      const fb = findPdfBySha8(PDF_ROOT, sha8, 5);
      if (fb) {
        const rel = path.relative(ROOT_DIR, fb).replace(/\\/g, '/');
        if (validateStoredPath(rel)) filePath = fb;
      }
    }

    if (!filePath || !fs.existsSync(filePath)) {
      await writeAccessLog({ userId: req.user.user_id, fileId: canonicalFileId, action: 'ERROR', ip, note: 'File không tồn tại' });
      return res.status(404).json({ error: 'File không tồn tại trên hệ thống lưu trữ' });
    }

    const lst = fs.lstatSync(filePath);
    if (lst.isSymbolicLink()) {
      await writeAccessLog({ userId: req.user.user_id, fileId: canonicalFileId, action: 'DENIED', ip, note: 'Symlink bị chặn' });
      return res.status(403).json({ error: 'Không thể truy cập tệp' });
    }
    if (!filePath.toLowerCase().endsWith('.pdf')) {
      await writeAccessLog({ userId: req.user.user_id, fileId: canonicalFileId, action: 'DENIED', ip, note: 'Extension không phải PDF' });
      return res.status(403).json({ error: 'Chỉ chấp nhận tệp PDF' });
    }

    const serverNow = getAuthoritativeServerTime();
    const serverTimeMs = serverNow.getTime();

    // [AIR-GAP SECURITY] KIỂM SOÁT ĐỘ LỆCH GIỜ MÁY TRẠM (Server-side Clock-Skew Guard):
    // Bắt buộc máy trạm phải đồng bộ với giờ chuẩn máy chủ QK7 trong phạm vi 60 giây.
    // Nếu máy trạm bị chỉnh lùi/tiến giờ quá 60 giây -> TỪ CHỐI CẤP DỮ LIỆU PDF NGAY TẠI GATEWAY.
    const clientTimeHeader = req.headers['x-client-time'];
    const clientTimeMs = Number(clientTimeHeader);
    const MAX_CLOCK_SKEW_MS = 60 * 1000; // 60 giây

    if (clientTimeHeader && !isNaN(clientTimeMs)) {
      const skewMs = Math.abs(clientTimeMs - serverTimeMs);
      if (skewMs > MAX_CLOCK_SKEW_MS) {
        const skewSec = Math.max(1, Math.round(skewMs / 1000));
        const skewStr = skewSec >= 60 ? `${Math.round(skewSec / 60)} phút` : `${skewSec} giây`;
        await writeAccessLog({
          userId: req.user.user_id,
          fileId: canonicalFileId,
          action: 'CLOCK_TAMPER_ALERT',
          ip,
          note: `TỪ CHỐI TRUY CẬP: Giờ máy trạm bị sai lệch ${skewStr} so với giờ chuẩn máy chủ QK7 (Phát hiện can thiệp lùi/tiến giờ OS máy trạm).`,
        });
        return res.status(403).json({
          error: `CẢNH BÁO AN NINH: Đồng hồ máy trạm bị sai lệch ${skewStr} so với giờ chuẩn máy chủ QK7. Hệ thống từ chối mở tài liệu để ngăn ngừa gian lận thời gian. Vui lòng đồng bộ lại giờ máy trạm.`,
          clock_tamper: true,
          server_time: serverNow.toISOString(),
        });
      }
    }

    const logId = await writeAccessLog({
      userId: req.user.user_id, fileId: canonicalFileId,
      action: isDownload ? 'DOWNLOAD' : 'VIEW', ip,
      note: req.user.user_id === 'GUEST'
        ? `Đại biểu tham quan Thư viện số (GUEST) ${isDownload ? 'tải về' : 'xem trực tiếp'}: ${doc.original_name || doc.document_code}`
        : `${req.user.full_name || req.user.user_id} (mức ${req.user.clearance_level_id})`,
    });

    const tamper = detectOsClockTamper();
    if (tamper.isTampered) {
      await writeAccessLog({
        userId: req.user.user_id, fileId: canonicalFileId,
        action: 'CLOCK_TAMPER_ALERT', ip,
        note: `CẢNH BÁO: Giờ hệ điều hành máy chủ bị sai lệch ${tamper.skewMinutes} phút so với thanh ghi Monotonic CPU QK7.`,
      });
    }

    res.setHeader('Content-Type', doc.mime_type || 'application/pdf');
    res.setHeader('Content-Disposition', `${isDownload ? 'attachment' : 'inline'}; filename="${encodeURIComponent(doc.original_name)}"`);
    res.setHeader('Access-Control-Expose-Headers', 'X-Server-Time, X-Trace-Id, X-Clock-Timestamp, X-Clock-Tamper, Content-Disposition');
    res.setHeader('X-Server-Time', serverNow.toISOString());
    res.setHeader('X-Clock-Timestamp', serverNow.getTime().toString());
    if (tamper.isTampered) {
      res.setHeader('X-Clock-Tamper', '1');
    }
    if (logId) {
      res.setHeader('X-Trace-Id', logId);
    }
    fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    console.error('[GET file view]', err);
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════════════════════════════
// ACCESS LOGS — QUẢN TRỊ & KIỂM TOÁN AN NINH (KHÔNG GIỚI HẠN, LÀM SẠCH ĐẦU THÁNG)
// ═══════════════════════════════════════════════════════════════
app.get('/api/access-logs', requireAuth, requirePermission('AUDIT_VIEW'), async (req, res) => {
  try {
    const pool = await getPool();
    const r = pool.request();
    const scope = String(req.query.scope || 'active').toLowerCase();

    let query = '';
    if (scope === 'archive') {
      // Chỉ xem trong kho lưu trữ ACCESS_LOG_ARCHIVE
      query = `
        SELECT l.log_id, l.user_id,
               ISNULL(u.full_name, CASE WHEN l.user_id = 'GUEST' OR l.note LIKE N'%Đại biểu%' THEN N'Đại biểu tham quan' ELSE N'Hệ thống' END) AS full_name,
               l.file_id, 
               d.title AS doc_title, d.document_code, sl.name AS security_name, un.name AS unit_name,
               l.[action], l.[timestamp], l.ip, l.note, 1 AS is_archived
        FROM ACCESS_LOG_ARCHIVE l
        LEFT JOIN [USER] u ON u.user_id = l.user_id
        LEFT JOIN DOCUMENT d ON d.file_id = l.file_id
        LEFT JOIN SECURITY_LEVEL sl ON sl.level_id = d.security_level_id
        LEFT JOIN UNIT un ON un.unit_id = d.issuing_unit_id
        WHERE 1 = 1
      `;
      if (req.query.user) { query += ` AND l.user_id = @user`; r.input('user', sql.VarChar(50), req.query.user); }
      if (req.query.action) { query += ` AND l.[action] = @action`; r.input('action', sql.VarChar(50), req.query.action); }
      query += ` ORDER BY l.[timestamp] DESC`;
    } else if (scope === 'all') {
      // Hợp nhất cả hai bảng
      query = `
        SELECT l.log_id, l.user_id,
               ISNULL(u.full_name, CASE WHEN l.user_id = 'GUEST' OR l.note LIKE N'%Đại biểu%' THEN N'Đại biểu tham quan' ELSE N'Hệ thống' END) AS full_name,
               l.file_id, 
               d.title AS doc_title, d.document_code, sl.name AS security_name, un.name AS unit_name,
               l.[action], l.[timestamp], l.ip, l.note, 0 AS is_archived
        FROM ACCESS_LOG l
        LEFT JOIN [USER] u ON u.user_id = l.user_id
        LEFT JOIN DOCUMENT d ON d.file_id = l.file_id
        LEFT JOIN SECURITY_LEVEL sl ON sl.level_id = d.security_level_id
        LEFT JOIN UNIT un ON un.unit_id = d.issuing_unit_id
        WHERE 1 = 1
      `;
      if (req.query.user) { query += ` AND l.user_id = @user`; r.input('user', sql.VarChar(50), req.query.user); }
      if (req.query.action) { query += ` AND l.[action] = @action`; r.input('action', sql.VarChar(50), req.query.action); }

      query += `
        UNION ALL
        SELECT la.log_id, la.user_id,
               ISNULL(u2.full_name, CASE WHEN la.user_id = 'GUEST' OR la.note LIKE N'%Đại biểu%' THEN N'Đại biểu tham quan' ELSE N'Hệ thống' END) AS full_name,
               la.file_id, 
               d2.title AS doc_title, d2.document_code, sl2.name AS security_name, un2.name AS unit_name,
               la.[action], la.[timestamp], la.ip, la.note, 1 AS is_archived
        FROM ACCESS_LOG_ARCHIVE la
        LEFT JOIN [USER] u2 ON u2.user_id = la.user_id
        LEFT JOIN DOCUMENT d2 ON d2.file_id = la.file_id
        LEFT JOIN SECURITY_LEVEL sl2 ON sl2.level_id = d2.security_level_id
        LEFT JOIN UNIT un2 ON un2.unit_id = d2.issuing_unit_id
        WHERE 1 = 1
      `;
      if (req.query.user) { query += ` AND la.user_id = @user`; }
      if (req.query.action) { query += ` AND la.[action] = @action`; }
      query += ` ORDER BY [timestamp] DESC`;
    } else {
      // Mặc định 'active': Sự kiện tháng hiện tại từ ACCESS_LOG (không giới hạn TOP 200, bắt đầu từ 0 mỗi đầu tháng)
      query = `
        SELECT l.log_id, l.user_id,
               ISNULL(u.full_name, CASE WHEN l.user_id = 'GUEST' OR l.note LIKE N'%Đại biểu%' THEN N'Đại biểu tham quan' ELSE N'Hệ thống' END) AS full_name,
               l.file_id, 
               d.title AS doc_title, d.document_code, sl.name AS security_name, un.name AS unit_name,
               l.[action], l.[timestamp], l.ip, l.note, 0 AS is_archived
        FROM ACCESS_LOG l
        LEFT JOIN [USER] u ON u.user_id = l.user_id
        LEFT JOIN DOCUMENT d ON d.file_id = l.file_id
        LEFT JOIN SECURITY_LEVEL sl ON sl.level_id = d.security_level_id
        LEFT JOIN UNIT un ON un.unit_id = d.issuing_unit_id
        WHERE l.[timestamp] >= DATEFROMPARTS(YEAR(GETDATE()), MONTH(GETDATE()), 1)
      `;
      if (req.query.user) { query += ` AND l.user_id = @user`; r.input('user', sql.VarChar(50), req.query.user); }
      if (req.query.action) { query += ` AND l.[action] = @action`; r.input('action', sql.VarChar(50), req.query.action); }
      query += ` ORDER BY l.[timestamp] DESC`;
    }

    const result = await r.query(query);
    const now = new Date();
    res.json({
      total: result.recordset.length,
      items: result.recordset,
      cycle: {
        scope,
        current_month: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`,
        reset_policy: 'MONTHLY_FIRST_DAY_00_00',
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/access-logs/stats', requireAuth, requirePermission('AUDIT_VIEW'), async (req, res) => {
  try {
    const stats = await getArchiveStats(getPool);
    res.json(stats);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/access-logs/archive-run', requireAuth, requirePermission('AUDIT_VIEW'), async (req, res) => {
  try {
    const result = await archiveMonthlyLogs(getPool, writeAccessLog);
    res.json({
      message: `Đã hoàn tất lưu trữ chu kỳ: ${result.archivedCount} sự kiện cũ đã được chuyển sang ACCESS_LOG_ARCHIVE.`,
      ...result,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════════════════════════════
// SECURITY ALERT API — Screenshot & Screen Capture Guard
// ═══════════════════════════════════════════════════════════════
app.post('/api/security/screenshot-alert', async (req, res) => {
  try {
    // Chỉ tính vi phạm cho phiên đăng nhập ĐÃ ĐƯỢC XÁC THỰC: token cũ / đã thu hồi gửi kèm
    // chế độ khách không được dùng để làm khóa tài khoản người khác
    const userId = req.user?.is_authenticated ? req.user.user_id : 'GUEST';

    let body = req.body;
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch (_) {}
    }
    const { file_id, document_code, title, security_name, unit_name, trigger_type } = body || {};
    const ip = getClientIp(req);
    let triggerLabel = 'Phím tắt chụp màn hình';
    if (trigger_type === 'WIN_SHIFT_S') triggerLabel = 'Win+Shift+S (Snipping Tool)';
    else if (trigger_type === 'ZALO_CAPTURE') triggerLabel = 'Ctrl+Alt+S (Chụp ảnh Zalo)';
    else if (trigger_type === 'PRINT_SCREEN') triggerLabel = 'PrintScreen';
    else if (trigger_type === 'OS_SNIPPING') triggerLabel = 'Công cụ cắt ảnh (Snipping Tool)';
    else if (trigger_type === 'CLIPBOARD_PASTE') triggerLabel = 'Trích xuất hình ảnh trái phép';

    let docInfo = {
      document_code: document_code || '',
      title: title || '',
      security_name: security_name || '',
      unit_name: unit_name || '',
    };

    if (file_id) {
      try {
        const pool = await getPool();
        const dbDoc = await pool.request()
          .input('file_id', sql.VarChar(100), file_id)
          .query(`
            SELECT d.file_id, d.document_code, d.title, sl.name AS security_name, u.name AS unit_name
            FROM DOCUMENT d
            LEFT JOIN SECURITY_LEVEL sl ON sl.level_id = d.security_level_id
            LEFT JOIN UNIT u ON u.unit_id = d.issuing_unit_id
            WHERE d.file_id = @file_id
          `);
        if (dbDoc.recordset && dbDoc.recordset.length > 0) {
          const row = dbDoc.recordset[0];
          docInfo.document_code = row.document_code || docInfo.document_code;
          docInfo.title = row.title || docInfo.title;
          docInfo.security_name = row.security_name || docInfo.security_name;
          docInfo.unit_name = row.unit_name || docInfo.unit_name;
        }
      } catch (dbErr) {
        console.warn('[screenshot-alert] Tra cứu tài liệu DB thất bại:', dbErr.message);
      }
    }

    const docParts = [];
    if (docInfo.document_code) docParts.push(`Số hiệu: ${docInfo.document_code}`);
    if (docInfo.title) docParts.push(`Trích yếu: ${docInfo.title}`);
    if (docInfo.security_name) docParts.push(`Độ mật: ${docInfo.security_name}`);
    if (docInfo.unit_name) docParts.push(`Đơn vị: ${docInfo.unit_name}`);

    const docDesc = docParts.length > 0 ? `[${docParts.join(' | ')}]` : (file_id || 'N/A');
    const note = `Cảnh báo an ninh: Phát hiện hành vi chụp màn hình (${triggerLabel}) trên văn bản ${docDesc}`;

    const logId = await writeAccessLog({
      userId,
      fileId: (docInfo && docInfo.document_code) ? file_id : null,
      action: 'SCREENSHOT_ATTEMPT',
      ip,
      note,
    });

    console.warn(`[SECURITY ALERT] Screenshot attempt by ${userId} on file ${file_id || 'N/A'} via ${triggerLabel} (IP: ${ip})`);

        // 🚨 CƠ CHẾ ĐẾM SỐ LẦN VI PHẠM & KHÓA TÀI KHOẢN KHI QUÁ 3 LẦN
    let violationCount = 1;
    let isLocked = false;
    // Quản trị tối cao: vẫn ghi nhật ký nhưng KHÔNG tự khóa (tránh mất quyền quản trị toàn hệ thống)
    const lockExempt = userId === PROTECTED_ADMIN_USER_ID;

    if (userId && userId !== 'GUEST') {
      try {
        const pool = await getPool();
        const countRes = await pool.request()
          .input('uid', sql.VarChar(50), userId)
          .query(`
            SELECT COUNT(*) AS total 
            FROM ACCESS_LOG 
            WHERE user_id = @uid 
              AND [action] = 'SCREENSHOT_ATTEMPT' 
              AND [timestamp] >= DATEADD(HOUR, -24, GETDATE())
          `);
        violationCount = countRes.recordset[0]?.total || 1;

        // Quá 3 lần vi phạm (tức là từ lần thứ 4 trở đi) -> TỰ ĐỘNG KHÓA TÀI KHOẢN NGAY LẬP TỨC
        const userRes = await pool.request()
          .input('uid', sql.VarChar(50), userId)
          .query(`SELECT status FROM [USER] WHERE user_id = @uid`);
        const currentStatus = userRes.recordset[0]?.status;

        if (!lockExempt && (violationCount > 3 || currentStatus === 'locked')) {
          isLocked = true;
          await pool.request()
            .input('uid', sql.VarChar(50), userId)
            .query(`UPDATE [USER] SET status = 'locked', locked_at = ISNULL(locked_at, GETDATE()) WHERE user_id = @uid`);

          await writeAccessLog({
            userId,
            fileId: (docInfo && docInfo.document_code) ? file_id : null,
            action: 'ACCOUNT_LOCKED',
            ip,
            note: `TỰ ĐỘNG KHÓA TÀI KHOẢN: Người dùng cố tình vi phạm quy chế an ninh chụp màn hình ${violationCount} lần (quá 3 lần). Toàn bộ quyền truy cập đã bị đình chỉ. Yêu cầu liên hệ Quản trị viên để mở khóa.`,
          });

          if (typeof revokeAllUserSessions === 'function') {
            try {
              await revokeAllUserSessions(userId, null, 'CHỤP MÀN HÌNH QUÁ 3 LẦN');
            } catch (_) {}
          }

          console.error(`[SECURITY LOCKOUT] 🔒 Tài khoản ${userId} ĐÃ BỊ KHÓA do vi phạm chụp màn hình ${violationCount} lần!`);
        }
      } catch (lockErr) {
        console.warn('[screenshot-alert] Lỗi kiểm tra số lần vi phạm hoặc khóa tài khoản:', lockErr.message);
      }
    }

    res.json({
      ok: true,
      log_id: logId,
      message: isLocked
        ? 'Tài khoản đã bị khóa do vi phạm chụp màn hình quá 3 lần. Vui lòng liên hệ Quản trị viên.'
        : 'Security alert successfully recorded in ACCESS_LOG',
      document: docInfo,
      violation_count: lockExempt ? Math.min(violationCount, 3) : violationCount,
      is_locked: isLocked,
      lock_exempt: lockExempt,
    });
  } catch (err) {
    console.error('[screenshot-alert]', err.message);
    res.status(500).json({ error: 'Failed to record screenshot alert' });
  }
});

app.get('/api/security/violation-status', async (req, res) => {
  try {
    let userId = req.user?.user_id;
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.startsWith('Bearer ') && !userId) {
      try {
        const decoded = jwt.verify(authHeader.split(' ')[1], JWT_SECRET);
        if (decoded?.user_id) userId = decoded.user_id;
      } catch (_) {}
    }
    if (!userId || userId === 'GUEST') {
      return res.json({ ok: true, violation_count: 0, is_locked: false });
    }

    const pool = await getPool();
    const countRes = await pool.request()
      .input('uid', sql.VarChar(50), userId)
      .query(`
        SELECT COUNT(*) AS total 
        FROM ACCESS_LOG 
        WHERE user_id = @uid 
          AND [action] = 'SCREENSHOT_ATTEMPT' 
          AND [timestamp] >= DATEADD(HOUR, -24, GETDATE())
      `);
    const userRes = await pool.request()
      .input('uid', sql.VarChar(50), userId)
      .query(`SELECT status FROM [USER] WHERE user_id = @uid`);

    const isLocked = userRes.recordset[0]?.status === 'locked';
    const totalCount = countRes.recordset[0]?.total || 0;

    res.json({
      ok: true,
      violation_count: userId === PROTECTED_ADMIN_USER_ID ? Math.min(totalCount, 3) : totalCount,
      is_locked: isLocked,
    });
  } catch (err) {
    console.warn('[violation-status]', err.message);
    res.json({ ok: true, violation_count: 0, is_locked: false });
  }
});

// Chứa họ tên, tên văn bản, IP của người khác → chỉ người có quyền xem nhật ký
app.get('/api/security/alerts/recent', requireAuth, requirePermission('AUDIT_VIEW'), async (req, res) => {
  try {
    const pool = await getPool();
    const result = await pool.request()
      .query(`
        SELECT TOP 10 l.log_id, l.user_id, u.full_name, l.file_id, d.document_code, d.title AS doc_title,
               l.[action], l.[timestamp], l.ip, l.note
        FROM ACCESS_LOG l
        LEFT JOIN [USER] u ON u.user_id = l.user_id
        LEFT JOIN DOCUMENT d ON d.file_id = l.file_id
        WHERE l.[action] = 'SCREENSHOT_ATTEMPT'
        ORDER BY l.[timestamp] DESC
      `);
    res.json({ ok: true, alerts: result.recordset || [] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════════════════════════════
// MOUNT SUB-ROUTERS
// ═══════════════════════════════════════════════════════════════

require('./src/admin-routes')(app, {
  sql, getPool, writeAccessLog, getClientIp,
  requireAuth, requirePermission, requireAnyPermission,
  getUserPermissions: perms.getUserPermissions,
  invalidateCache: perms.invalidateCache,
  revokeAllUserSessions, killSessionById, listActiveSessions,
  sessionIdleTimeoutMinutes: SESSION_IDLE_TIMEOUT_MINUTES,
  approveProposalCore,
  rejectProposalCore,
  pinVault,
});

app.use('/api/ai', requireAuth, aiLimiter, require('./src/ai-routes')({
  requirePermission,
  writeAccessLog,
  getClientIp,
  JWT_SECRET,
  ocrQueue,
  docViewGate,
  viewScope,
}));

// Gắn lecture-extended-routes TRƯỚC lecture-routes để route tĩnh /schedules/monitor
// không bị route động /schedules/:id chặn (Route Shadowing).
// Tình trạng dịch vụ do bộ giám sát (scripts/giam-sat.js) ghi ra
app.use('/api/system/services', require('./src/giam-sat-routes')({ requirePermission, writeAccessLog, getClientIp }));
app.use('/api/library', createLibraryRouter({
  upload, validateUploadedPdf, validateStoredPath, safePathJoin, rootDir: ROOT_DIR,
  requireAuth, requirePermission, getUserPermissions, resolveUserRoles,
  writeAccessLog, getClientIp, isPermissionLocked, ownerFlowReady, unitExists,
  // Sách đăng/sửa: đưa vào hàng đợi đọc toàn văn rồi mới sang kho AI; hàng đợi tắt thì dùng luồng cũ
  syncToAI: async (action, doc) => {
    if (action === 'ingest' && (await ocrQueue.onDocumentChanged(doc.file_id, { replaced: Boolean(doc.replaced) }))) return;
    await syncToAI(action, doc);
  },
  parseHandler: handleParsePdf, parseLimiter,
}));
app.use('/api/lectures', require('./src/lecture-extended-routes')({
  requireAuth, requirePermission, writeAccessLog, getClientIp,
}));

app.use('/api/lectures', require('./src/lecture-routes')({
  requireAuth,
  requirePermission,
  requireAnyPermission,
  writeAccessLog,
  getClientIp
}));

app.use('/api/lectures', require('./src/scorm-package-routes')({
  requireAuth, requirePermission, writeAccessLog, getClientIp
}));

// Không gian chỉ huy: số liệu giám sát tổng hợp, chỉ đọc (quyền COMMAND_VIEW)
app.use('/api/command', requireAuth, require('./src/command-routes')({ requirePermission, getClientIp }));

// ═══════════════════════════════════════════════════════════════
// ERROR HANDLER & SPA FALLBACK
// ═══════════════════════════════════════════════════════════════
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      const url = req.originalUrl || '';
      let maxLabel = '50MB';
      if (/\/api\/lectures\/[^/]+\/(scorm|html5)\/upload/i.test(url)) {
        maxLabel = '300MB';
      } else if (/\/api\/lectures\/[^/]+\/pdf\/upload/i.test(url)) {
        maxLabel = '150MB';
      }
      return res.status(400).json({ error: `Tệp vượt quá giới hạn tối đa ${maxLabel}`, code: 'LIMIT_FILE_SIZE' });
    }
    return res.status(400).json({ error: err.message, code: 'MULTER_ERROR' });
  }
  if (err) {
    console.error('[Global error]', err);
    const status = err.status || err.statusCode || 500;
    // 5xx được che tiếp ở res.json (maskErrorBody); 4xx chỉ dùng message khi thư viện đánh dấu an toàn
    return res.status(status).json({
      error: publicMessageForHandler(err, status),
      code: status >= 500 ? 'INTERNAL_SERVER_ERROR' : (typeof err.code === 'string' && /^[A-Z_]{3,40}$/.test(err.code) ? err.code : 'REQUEST_ERROR'),
    });
  }
  next();
});

// Cổng tự phục vụ tải chứng chỉ gốc công khai (/ca/*) & RFC 8484 DoH (/dns-query cho iPad Air M4 Split-DNS)
app.use((req, res, next) => {
  const opts = {
    serverDomain: process.env.SERVER_DOMAIN || 'trungtamdulieuso.tqsqk7.edu',
    serverIp: process.env.SERVER_IP || '192.168.1.229',
  };
  if (req.path === '/dns-query' && handleDohRequest(req, res, opts)) {
    return;
  }
  if ((req.path === '/ca' || req.path.startsWith('/ca/')) && handleCaPortalRequest(req, res, opts)) {
    return;
  }
  next();
});

app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (req.path.startsWith('/api') || req.path.startsWith('/uploads') || req.path.startsWith('/api-docs') || req.path.startsWith('/assets')) return next();
  serveSpaIndex(req, res);
});

// 404 Handler cho các API endpoint không tồn tại (trả về JSON thay vì HTML Express mặc định)
app.use('/api', (req, res) => {
  res.status(404).json({
    error: `API endpoint không tồn tại: ${req.method} ${req.originalUrl}`,
    code: 'NOT_FOUND',
  });
});

// ═══════════════════════════════════════════════════════════════
// START
// ═══════════════════════════════════════════════════════════════
async function start() {
  if (!fs.existsSync(PDF_ROOT)) fs.mkdirSync(PDF_ROOT, { recursive: true });

  const ok = await testConnection();
  if (!ok) {
    console.error('Không thể kết nối database.');
    process.exit(1);
  }

  try {
    const pool = await getPool();
    const timeRes = await pool.request().query('SELECT GETDATE() AS db_now');
    if (timeRes.recordset && timeRes.recordset[0] && timeRes.recordset[0].db_now) {
      syncFromDatabase(new Date(timeRes.recordset[0].db_now));
    }
  } catch (err) {
    console.warn('[CLOCK-AUTHORITY] Bỏ qua khởi tạo mốc giờ từ CSDL:', err.message);
  }

  await config.loadAll();

  let server;
  let publicHttpsServer = null;
  let httpRedirectServer = null;

  // Cổng HTTPS chuẩn (443) & HTTP redirect (80) để truy cập trực tiếp https://trungtamdulieuso.tqsqk7.edu không cần :8000
  // Đặt PUBLIC_HTTPS_PORT=0 hoặc HTTP_REDIRECT_PORT=0 trong .env khi triển khai sau Nginx/HAProxy Reverse Proxy
  const PUBLIC_HTTPS_PORT = parseInt(process.env.PUBLIC_HTTPS_PORT ?? (USE_HTTPS ? '443' : '0'), 10);
  const HTTP_REDIRECT_PORT = parseInt(process.env.HTTP_REDIRECT_PORT ?? (USE_HTTPS ? '80' : '0'), 10);
  const SERVER_DOMAIN = (process.env.SERVER_DOMAIN || '').trim();

  let tlsOptions = null;
  if (USE_HTTPS) {
    if (!fs.existsSync(SSL_KEY_PATH) || !fs.existsSync(SSL_CERT_PATH)) {
      console.error('[HTTPS] ❌ Không tìm thấy file cert');
      process.exit(1);
    }
    tlsOptions = {
      key: fs.readFileSync(SSL_KEY_PATH),
      cert: fs.readFileSync(SSL_CERT_PATH),
      minVersion: 'TLSv1.2',
      honorCipherOrder: true,
    };
    server = https.createServer(tlsOptions, app);
    console.log('[HTTPS] 🔒 Server HTTPS (TLS 1.2+)');
  } else {
    server = http.createServer(app);
    console.log('[HTTP] ⚠️  Server HTTP (không mã hóa)');
  }

  const fingerprintWss = setupFingerprintWS(server, { BRIDGE_TOKEN });
  lectureSandbox.startContentServer(tlsOptions); // gói HTML5/SCORM chạy ở cổng riêng
  startMonthlyArchiveScheduler(getPool, writeAccessLog);

  // ✅ Cleanup ticket 2FA hết hạn mỗi 5 phút
  setInterval(async () => {
    try {
      await cleanupAdmin2FATickets();
    } catch (err) {
      console.error('[2FA cleanup]', err.message);
    }
  }, 5 * 60 * 1000);

  const protocol = USE_HTTPS ? 'https' : 'http';
  const wsProtocol = USE_HTTPS ? 'wss' : 'ws';
  const displayHost = SERVER_DOMAIN || 'localhost';

  server.listen(PORT, () => {
    ocrQueue.init({
      sql, getPool, writeAccessLog,
      ocrUrl: process.env.OCR_SERVICE_URL || 'http://127.0.0.1:8002',
      aiUrl: process.env.AI_SERVICE_URL || 'http://127.0.0.1:8001',
    });
    console.log('');
    console.log('  ╔══════════════════════════════════════════════════════════╗');
    console.log('  ║  QK7 Paperless Gateway v4.1 — RBAC + Session             ║');
    console.log('  ╠══════════════════════════════════════════════════════════╣');
    console.log(`  ║  Web (Port): ${protocol}://${displayHost}:${PORT}`);
    if (USE_HTTPS && PUBLIC_HTTPS_PORT === 443 && SERVER_DOMAIN) {
      console.log(`  ║  Web (443):  https://${SERVER_DOMAIN}`);
      console.log(`  ║  WS  (443):  wss://${SERVER_DOMAIN}/ws/fingerprint`);
    }
    console.log(`  ║  WebSocket:  ${wsProtocol}://${displayHost}:${PORT}/ws/fingerprint`);
    console.log(`  ║  Swagger:    ${protocol}://${displayHost}:${PORT}/api-docs`);
    console.log(`  ║  HTTPS:      ${USE_HTTPS ? 'ENABLED ✅' : 'DISABLED ⚠️'}`);
    console.log('  ╚══════════════════════════════════════════════════════════╝');
  });

  // Lắng nghe song song cổng chuẩn HTTPS 443 (nếu PORT != 443) để truy cập không cần số cổng
  if (USE_HTTPS && tlsOptions && PUBLIC_HTTPS_PORT > 0 && Number(PUBLIC_HTTPS_PORT) !== Number(PORT)) {
    publicHttpsServer = https.createServer(tlsOptions, app);
    fingerprintWss.attachServer(publicHttpsServer);
    publicHttpsServer.on('error', (err) => {
      if (err.code === 'EADDRINUSE' || err.code === 'EACCES') {
        console.warn(`[HTTPS:${PUBLIC_HTTPS_PORT}] ⚠️ Cổng ${PUBLIC_HTTPS_PORT} đã được Reverse Proxy (Nginx/HAProxy/IIS) chiếm dụng hoặc thiếu quyền Admin (${err.code}). Gateway tiếp tục phục vụ bình thường trên cổng :${PORT}.`);
      } else {
        console.warn(`[HTTPS:${PUBLIC_HTTPS_PORT}] ⚠️ Không thể mở cổng phụ:`, err.message);
      }
    });
    publicHttpsServer.listen(PUBLIC_HTTPS_PORT, () => {
      console.log(`[HTTPS:${PUBLIC_HTTPS_PORT}] ✅ Sẵn sàng truy cập chuẩn không cần số cổng: https://${displayHost}`);
    });
  }

  // Tự động chuyển hướng HTTP (cổng 80) -> HTTPS (cổng 443), ngoại trừ cổng công khai /ca/* để iPad/PC mới tải Root CA
  if (USE_HTTPS && HTTP_REDIRECT_PORT > 0 && Number(HTTP_REDIRECT_PORT) !== Number(PORT)) {
    httpRedirectServer = http.createServer((req, res) => {
      // Cho phép thiết bị mới chưa tin cậy HTTPS tải chứng chỉ gốc công khai tại http://<domain>/ca
      if (handleCaPortalRequest(req, res, {
        serverDomain: SERVER_DOMAIN || 'trungtamdulieuso.tqsqk7.edu',
        serverIp: process.env.SERVER_IP || '127.0.0.1',
      })) {
        return;
      }
      const rawHost = (req.headers.host || displayHost).split(':')[0];
      const targetPort = (PUBLIC_HTTPS_PORT > 0 && PUBLIC_HTTPS_PORT !== 443)
        ? `:${PUBLIC_HTTPS_PORT}`
        : (PUBLIC_HTTPS_PORT === 0 && Number(PORT) !== 443 ? `:${PORT}` : '');
      const targetUrl = `https://${rawHost}${targetPort}${req.url || '/'}`;
      res.writeHead(301, {
        Location: targetUrl,
        'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
      });
      res.end();
    });
    httpRedirectServer.on('error', (err) => {
      if (err.code === 'EADDRINUSE' || err.code === 'EACCES') {
        console.warn(`[HTTP:${HTTP_REDIRECT_PORT}] ⚠️ Bỏ qua cổng redirect ${HTTP_REDIRECT_PORT} (${err.code}).`);
      } else {
        console.warn(`[HTTP:${HTTP_REDIRECT_PORT}] ⚠️ Lỗi cổng redirect:`, err.message);
      }
    });
    httpRedirectServer.listen(HTTP_REDIRECT_PORT, () => {
      console.log(`[HTTP:${HTTP_REDIRECT_PORT}] ↪️  Chuyển hướng HTTP -> HTTPS (301) | Cổng cài chứng chỉ iPad/PC: http://${displayHost}/ca`);
    });
  }
}

start();

process.on('SIGINT', async () => { await closePool(); process.exit(0); });
process.on('SIGTERM', async () => { await closePool(); process.exit(0); });
process.on('uncaughtException', (err) => {
  console.error('[UNCAUGHT EXCEPTION]', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[UNHANDLED REJECTION]', reason);
});
