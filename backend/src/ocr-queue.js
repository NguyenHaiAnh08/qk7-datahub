'use strict';
/**
 * Đọc toàn văn chạy ngầm, lưu chữ từng trang vào SQL Server rồi mới chuyển sang kho AI.
 *
 * Luồng: đăng tải -> (điền form bằng quét nhanh, xử lý ở form-scan.js) -> việc đọc ngầm vào OCR_JOB ->
 * mỗi trang đọc xong ghi ngay vào DOCUMENT_PAGE -> đủ 100% trang thì chuyển sang kho AI (/ai/ingest-pages).
 * Kho AI chỉ là chỉ mục dựng lại được từ SQL; tài liệu chưa đọc đủ thì AI chưa có.
 *
 * Xếp hàng theo lượt: mỗi tài liệu được đọc tối đa SLICE_MS (5 phút đọc thật, không tính lúc nhường người đang
 * điền form). Chưa xong thì xuống cuối hàng, làm tiếp từ trang dở. Lượt đầu cho "mốc" (số trang quét đọc được);
 * từ lượt sau, nếu đọc được ít hơn 1/4 mốc thì chuyển xuống hàng thấp (cờ đỏ). Hàng thấp chỉ được làm khi
 * hàng thường rỗng, hoặc đã chờ quá LOW_AGING_HOURS.
 * Quá ADMIN_AFTER_S giây đọc mà vẫn chưa xong, đã bị cờ đỏ từ ADMIN_FLAGS lần: báo quản trị (tạm thời: nhật ký + cờ
 * needs_admin trong view V_OCR_TIENDO).
 *
 * Chưa tạo bảng (reports/BUOC3_HANG_DOI_OCR_2026-11-30.sql) thì tự tắt: isEnabled() = false, luồng cũ vẫn chạy.
 * Chỉ nhận tài liệu Văn bản số (uploads/van-ban-so/); mọi cấp mật đều được đọc.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { collapseRepeats } = require('./text-clean');

const intEnv = (name, fallback) => {
  const n = parseInt(process.env[name] || '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const SLICE_MS = intEnv('OCR_BG_SLICE_MS', 5 * 60 * 1000);
const FLOOR_DIVISOR = intEnv('OCR_BG_FLOOR_DIVISOR', 4);
const ADMIN_AFTER_S = intEnv('OCR_BG_ADMIN_AFTER_MS', 3 * 60 * 60 * 1000) / 1000;
const ADMIN_FLAGS = intEnv('OCR_BG_ADMIN_FLAGS', 3);
const LOW_AGING_HOURS = intEnv('OCR_BG_LOW_AGING_HOURS', 6);
const BATCH_PAGES = intEnv('OCR_BG_BATCH_PAGES', 8);
const BATCH_BUDGET_S = intEnv('OCR_BG_BATCH_BUDGET_S', 30);
const PAGE_TIMEOUT_MS = intEnv('OCR_BG_REQUEST_TIMEOUT_MS', 180000);
const AI_PUSH_TIMEOUT_MS = intEnv('OCR_BG_AI_TIMEOUT_MS', 180000);
const SWEEP_EVERY_MS = intEnv('OCR_BG_SWEEP_MS', 5 * 60 * 1000);
const MAX_ATTEMPTS = 3;           // số lần lỗi LIÊN TIẾP: đọc thêm được một trang thì đếm lại từ đầu
// Mất kết nối tới dịch vụ OCR (bị tắt) thì chờ, không tính lỗi. Quá số lần này mà không đọc thêm được trang nào thì
// mới tính, vì có thể chính tài liệu làm dịch vụ OCR sập
const MAX_LOST_LINKS = 5;
const RETRY_DELAY_MS = 30000;
// Mới bật máy chủ: chờ web, SQL và dịch vụ OCR khởi động xong rồi mới đọc ngầm, để không tranh tài nguyên với người đăng nhập
const START_DELAY_MS = intEnv('OCR_BG_START_DELAY_MS', 2 * 60 * 1000);
const FOREGROUND_POLL_MS = 2000;
const DPI = String(process.env.OCR_BG_DPI || '150');
const DOC_PREFIX = 'uploads/van-ban-so/';
const WORKER = `${os.hostname()}:${process.pid}`;

let deps = null;      // { sql, getPool, ocrUrl, aiUrl, writeAccessLog, rootDir? }
let enabled = false;
let running = false;
let timer = null;
let sweepTimer = null;
let foreground = 0;   // số yêu cầu quét điền form đang chờ
let ocrWasDown = false;
const pushing = new Set();
const lostLinks = new Map(); // job_id -> số lần mất kết nối liên tiếp

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fmtDuration(ms) {
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  if (s < 3600) return `${Math.floor(s / 60)}p${String(Math.round(s % 60)).padStart(2, '0')}s`;
  return `${Math.floor(s / 3600)}g${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}p`;
}

const isEnabled = () => enabled;

/** Gọi khi bắt đầu việc người dùng đang chờ; gọi hàm trả về khi xong. Trong lúc đó đọc ngầm đứng yên. */
function holdForeground() {
  foreground += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    foreground = Math.max(0, foreground - 1);
    if (foreground === 0) schedule(0);
  };
}

let hasLayout = false;
let hasEdit = false; // có cột sửa tay: trang người đã sửa thì đọc lại không được ghi đè

async function init(options) {
  deps = options;
  try {
    const { sql, getPool } = deps;
    const pool = await getPool();
    const found = await pool.request().query(
      `/*OCRQ:tables*/ SELECT OBJECT_ID(N'dbo.OCR_JOB', N'U') AS job, OBJECT_ID(N'dbo.DOCUMENT_PAGE', N'U') AS page`
    );
    enabled = Boolean(found.recordset[0].job && found.recordset[0].page);
    if (!enabled) {
      console.warn('[OCR ngầm] Chưa có bảng OCR_JOB / DOCUMENT_PAGE nên chưa đọc ngầm (chạy reports/BUOC3_HANG_DOI_OCR_2026-11-30.sql).');
      return;
    }
    // Cột tọa độ có thể chưa được thêm: thiếu thì vẫn đọc và lưu chữ như thường
    const column = await pool.request().query(`/*OCRQ:layoutcol*/ SELECT COL_LENGTH(N'dbo.DOCUMENT_PAGE', N'layout') AS n`);
    hasLayout = Boolean(column.recordset[0]?.n);
    const edit = await pool.request().query(`/*OCRQ:editcol*/ SELECT COL_LENGTH(N'dbo.DOCUMENT_PAGE', N'edited_at') AS n`);
    hasEdit = Boolean(edit.recordset[0]?.n);
    // Máy tắt giữa chừng: việc đang chạy của chính máy này, hoặc quá 15 phút không cập nhật, trả về hàng đợi
    await pool.request()
      .input('worker', sql.VarChar(100), `${os.hostname()}:%`)
      .query(`/*OCRQ:reset*/ UPDATE OCR_JOB SET status = 'queued', locked_by = NULL, updated_at = SYSDATETIME()
              WHERE status = 'running'
                AND (locked_by LIKE @worker OR locked_at IS NULL OR locked_at < DATEADD(MINUTE, -15, SYSDATETIME()))`);
    if (START_DELAY_MS > 0) console.log(`[OCR ngầm] Chờ ${Math.round(START_DELAY_MS / 1000)}s cho hệ thống khởi động xong rồi mới đọc ngầm.`);
    schedule(START_DELAY_MS);
    sweepTimer = setInterval(() => sweepAI().catch(() => {}), SWEEP_EVERY_MS);
    if (sweepTimer.unref) sweepTimer.unref();
    const firstSweep = setTimeout(() => sweepAI().catch(() => {}), START_DELAY_MS);
    if (firstSweep.unref) firstSweep.unref();
  } catch (err) {
    enabled = false;
    console.warn('[OCR ngầm] Không khởi động được:', err.message);
  }
}

function stop() {
  enabled = false;
  if (timer) clearTimeout(timer);
  if (sweepTimer) clearInterval(sweepTimer);
  timer = sweepTimer = null;
}

/**
 * Xếp tài liệu vào hàng đợi đọc toàn văn. replace = true khi thay tệp: bỏ chữ cũ, hủy việc cũ, gỡ khỏi kho AI.
 * Trả về true khi hàng đợi đã nhận việc này (đang chờ, đang chạy hoặc đã xong), false khi không áp dụng
 * (chưa bật, không phải PDF Văn bản số, lỗi): bên gọi dùng luồng cũ.
 */
async function enqueue(fileId, { replace = false } = {}) {
  if (!enabled || !fileId) return false;
  try {
    const { sql, getPool } = deps;
    const pool = await getPool();
    const doc = (await pool.request()
      .input('f', sql.VarChar(50), fileId)
      .query(`/*OCRQ:doc*/ SELECT mime_type, stored_path, deleted_at FROM DOCUMENT WHERE file_id = @f`)).recordset[0];
    const stored = String(doc?.stored_path || '').replace(/\\/g, '/');
    if (!doc || !stored.startsWith(DOC_PREFIX) || !/pdf/i.test(`${doc.mime_type || ''} ${stored}`)) return false;

    if (replace) {
      // Xóa việc trước để tiến trình đang đọc dở không ghi thêm; kho AI bỏ nội dung của tệp cũ
      await pool.request()
        .input('f', sql.VarChar(50), fileId)
        .query(`/*OCRQ:replace*/ DELETE FROM OCR_JOB WHERE file_id = @f; DELETE FROM DOCUMENT_PAGE WHERE file_id = @f;`);
      fetch(`${deps.aiUrl}/ai/documents/${encodeURIComponent(fileId)}`, { method: 'DELETE', signal: AbortSignal.timeout(15000) })
        .catch((err) => console.warn('[OCR ngầm] Chưa gỡ được tệp cũ khỏi kho AI:', err.message));
    }
    // Chờ duyệt, bị từ chối hoặc nằm trong thùng rác: chưa được đọc. Duyệt hoặc khôi phục sẽ gọi lại.
    if (doc.deleted_at) return true;
    await pool.request()
      .input('f', sql.VarChar(50), fileId)
      .query(`/*OCRQ:enqueue*/ IF NOT EXISTS (SELECT 1 FROM OCR_JOB WHERE file_id = @f AND status IN ('queued', 'running', 'done'))
                INSERT INTO OCR_JOB (file_id) VALUES (@f)`);
    schedule(0);
    return true;
  } catch (err) {
    // 2601/2627: hai lần xếp cùng lúc, đã có việc đang chờ
    if (err.number === 2601 || err.number === 2627) return true;
    console.warn('[OCR ngầm] Không xếp được việc:', err.message);
    return false;
  }
}

/**
 * Tài liệu vừa đổi (sửa thông tin, đổi cấp mật, thay tệp, được duyệt, khôi phục).
 * Trả về true nếu hàng đợi lo việc chuyển sang kho AI; false thì bên gọi dùng luồng cũ.
 */
async function onDocumentChanged(fileId, { replaced = false } = {}) {
  if (!enabled || !fileId) return false;
  if (replaced) return enqueue(fileId, { replace: true });
  try {
    const { sql, getPool } = deps;
    const pool = await getPool();
    const has = (await pool.request()
      .input('f', sql.VarChar(50), fileId)
      .query(`/*OCRQ:resync*/ UPDATE OCR_JOB SET ai_synced_at = NULL WHERE file_id = @f AND status = 'done';
              SELECT COUNT(*) AS n FROM OCR_JOB WHERE file_id = @f AND status IN ('queued', 'running', 'done')`)).recordset[0];
    if (!has || !has.n) return enqueue(fileId);
    schedule(0); // việc đang đứng chờ (tài liệu vừa được duyệt hoặc khôi phục) được nhận ngay
    pushToAI(fileId).catch(() => {});
    return true;
  } catch (err) {
    console.warn('[OCR ngầm] Không cập nhật được tài liệu:', err.message);
    return false;
  }
}

/** Đồng bộ toàn bộ: xếp việc cho mọi Văn bản số chưa đọc, đẩy lại những tài liệu đã đọc đủ sang kho AI. */
async function backfill() {
  if (!enabled) return null;
  const { getPool } = deps;
  const pool = await getPool();
  const queued = (await pool.request().query(
    `/*OCRQ:backfill*/ INSERT INTO OCR_JOB (file_id)
     SELECT d.file_id FROM DOCUMENT d
     WHERE d.deleted_at IS NULL AND d.stored_path LIKE '${DOC_PREFIX}%'
       AND NOT EXISTS (SELECT 1 FROM OCR_JOB j WHERE j.file_id = d.file_id AND j.status IN ('queued', 'running', 'done'));
     SELECT @@ROWCOUNT AS n;
     UPDATE OCR_JOB SET ai_synced_at = NULL WHERE status = 'done';`
  )).recordset[0].n;
  schedule(0);
  sweepAI().catch(() => {});
  return { queued };
}

/** Việc đang chạy thật trong tiến trình này (khác với dòng ghi 'running' còn sót lại sau khi máy sập). */
let activeJobId = null;
const STALE_RUNNING_MIN = 10;

/**
 * Admin bấm "Kiểm tra lại" một tài liệu: đối chiếu chữ đã lưu trong DOCUMENT_PAGE với việc đọc,
 * nếu bị ngắt giữa chừng hoặc thiếu trang thì xếp lại để đọc tiếp từ trang thiếu đầu tiên (từ tệp đã lưu trên ổ đĩa).
 * Không bao giờ đọc lại những trang đã có chữ.
 */
async function recheck(fileId) {
  if (!enabled) return { ok: false, error: 'Hàng đợi đọc ngầm chưa bật' };
  const { sql, getPool } = deps;
  const pool = await getPool();
  const doc = (await pool.request().input('f', sql.VarChar(50), fileId)
    .query(`/*OCRQ:rc_doc*/ SELECT stored_path, mime_type, deleted_at FROM DOCUMENT WHERE file_id = @f`)).recordset[0];
  const stored = String(doc?.stored_path || '').replace(/\\/g, '/');
  if (!doc) return { ok: false, error: 'Không tìm thấy tài liệu' };
  if (doc.deleted_at) return { ok: false, error: 'Tài liệu đã nằm trong thùng rác' };
  if (!stored.startsWith(DOC_PREFIX) || !/pdf/i.test(`${doc.mime_type || ''} ${stored}`)) {
    return { ok: false, error: 'Chỉ đọc ngầm được Văn bản số dạng PDF' };
  }
  const rootDir = path.resolve(deps.rootDir || path.join(__dirname, '..'));
  const abs = path.resolve(rootDir, stored);
  let fileOk = abs.startsWith(path.join(rootDir, 'uploads') + path.sep);
  if (fileOk) fileOk = await fs.promises.access(abs).then(() => true, () => false);
  if (!fileOk) return { ok: false, error: 'Không thấy tệp gốc trên ổ đĩa của máy chủ, không đọc lại được' };

  const saved = (await pool.request().input('f', sql.VarChar(50), fileId)
    .query(`/*OCRQ:rc_pages*/ SELECT page_no FROM DOCUMENT_PAGE WHERE file_id = @f ORDER BY page_no`)).recordset
    .map((r) => r.page_no);
  let prefix = 0;                                  // số trang liên tục từ trang 1 đã có chữ
  while (saved[prefix] === prefix + 1) prefix += 1;
  const job = (await pool.request().input('f', sql.VarChar(50), fileId)
    .query(`/*OCRQ:rc_job*/ SELECT TOP 1 job_id, status, done_pages, total_pages, locked_by, locked_at,
                   CASE WHEN locked_at < DATEADD(MINUTE, -${STALE_RUNNING_MIN}, SYSDATETIME()) OR locked_at IS NULL THEN 1 ELSE 0 END AS stale
            FROM OCR_JOB WHERE file_id = @f ORDER BY job_id DESC`)).recordset[0];
  const total = job?.total_pages || null;
  const report = {
    ok: true, saved_pages: saved.length, continuous_pages: prefix, total_pages: total,
    // Đọc lại cả trang cuối đã lưu (ghi đè nguyên trang) cho chắc, rồi mới sang trang kế
    resume_from: Math.max(1, prefix), action: 'none', message: '',
  };

  // 1. Đã đủ trang
  if (job && job.status === 'done' && total && prefix >= total) {
    pushToAI(fileId).catch(() => {});
    report.message = `Đã đọc đủ ${total}/${total} trang, không cần đọc lại. Đã gửi lại sang kho AI nếu chưa có.`;
    return report;
  }
  // 2. Đang chạy thật
  if (job && job.status === 'running' && activeJobId === job.job_id) {
    report.action = 'running';
    report.message = `Đang đọc bình thường (đã có ${prefix}/${total || '?'} trang), không bị ngắt.`;
    return report;
  }
  // 3. Ghi là đang chạy nhưng không phải tiến trình này đang làm, và đã lâu không động đậy => bị ngắt
  if (job && job.status === 'running' && !job.stale && job.locked_by && !String(job.locked_by).startsWith(`${os.hostname()}:`)) {
    report.action = 'running';
    report.message = 'Đang được máy khác đọc, vừa mới cập nhật. Chờ vài phút rồi kiểm tra lại.';
    return report;
  }

  const wasInterrupted = Boolean(job && job.status === 'running');
  if (job) {
    await pool.request()
      .input('j', sql.BigInt, job.job_id).input('d', sql.Int, Math.max(0, prefix - 1))
      .input('w', sql.VarChar(100), `${os.hostname()}:%`)
      .query(`/*OCRQ:rc_requeue*/ UPDATE OCR_JOB SET status = 'queued', done_pages = @d, attempts = 0, last_error = NULL,
                needs_admin = 0, locked_by = NULL, locked_at = NULL, ai_synced_at = NULL, updated_at = SYSDATETIME()
              WHERE job_id = @j AND (status <> 'running' OR locked_at IS NULL
                     OR locked_at < DATEADD(MINUTE, -${STALE_RUNNING_MIN}, SYSDATETIME()) OR locked_by LIKE @w)`);
  } else {
    await pool.request().input('f', sql.VarChar(50), fileId)
      .query(`/*OCRQ:rc_insert*/ INSERT INTO OCR_JOB (file_id, done_pages) VALUES (@f, ${Math.max(0, prefix - 1)})`);
  }
  schedule(0);
  report.action = 'requeued';
  const from = prefix > 0 ? `trang ${prefix} (đọc lại nguyên trang này rồi ghi đè)` : 'trang 1';
  const state = !job ? 'Chưa có việc đọc'
    : wasInterrupted ? 'Việc đọc bị ngắt giữa chừng'
    : job.status === 'failed' ? 'Việc đọc đã báo lỗi'
    : job.status === 'queued' ? 'Việc đọc đang chờ'
    : 'Thiếu trang';
  report.message = `${state}. Đã có ${prefix} trang liên tục${saved.length > prefix ? ` (và ${saved.length - prefix} trang rời sau chỗ thiếu, sẽ đọc lại)` : ''}. Đã xếp lại, sẽ đọc tiếp từ ${from}.`;
  return report;
}

/**
 * Kiểm tra lại mọi tài liệu có vấn đề: bị ngắt giữa chừng, đã báo lỗi, hoặc báo xong mà thiếu trang.
 * Không đụng tới tài liệu chưa có việc (đó là việc của "đồng bộ toàn bộ") và tài liệu đang đọc bình thường.
 */
async function recheckAll() {
  if (!enabled) return { ok: false, error: 'Hàng đợi đọc ngầm chưa bật' };
  const { getPool } = deps;
  const pool = await getPool();
  const rows = (await pool.request().query(
    `/*OCRQ:rc_all*/ SELECT d.file_id
     FROM DOCUMENT d
     CROSS APPLY (SELECT TOP 1 * FROM OCR_JOB x WHERE x.file_id = d.file_id ORDER BY x.job_id DESC) j
     WHERE d.deleted_at IS NULL AND d.stored_path LIKE '${DOC_PREFIX}%'
       AND ( j.status = 'failed'
          OR (j.status = 'running' AND (j.locked_at IS NULL OR j.locked_at < DATEADD(MINUTE, -${STALE_RUNNING_MIN}, SYSDATETIME())))
          OR (j.status = 'done' AND j.total_pages > (SELECT COUNT(*) FROM DOCUMENT_PAGE p WHERE p.file_id = d.file_id)) )`
  )).recordset;
  const summary = { checked: rows.length, requeued: 0, errors: 0 };
  for (const { file_id: fileId } of rows) {
    try {
      const r = await recheck(fileId);
      if (r.ok && r.action === 'requeued') summary.requeued += 1;
      else if (!r.ok) summary.errors += 1;
    } catch (err) {
      summary.errors += 1;
      console.warn(`[OCR ngầm] Kiểm tra lại ${fileId} lỗi: ${err.message}`);
    }
  }
  return { ok: true, ...summary };
}

function schedule(ms) {
  if (!enabled || timer) return;
  timer = setTimeout(() => {
    timer = null;
    tick().catch((err) => console.error('[OCR ngầm] Lỗi hàng đợi:', err.message));
  }, ms);
  if (timer.unref) timer.unref();
}

async function tick() {
  if (running || !enabled) return;
  running = true;
  try {
    for (;;) {
      if (!enabled) return;
      if (foreground > 0) { schedule(FOREGROUND_POLL_MS); return; }
      // Dịch vụ OCR chưa lên thì không nhận việc: không tốn lượt thử, chờ rồi hỏi lại
      if (!(await ocrReady())) { schedule(RETRY_DELAY_MS); return; }
      const job = await takeJob();
      if (!job) {
        if (await fillLayout()) continue; // rảnh việc: bổ sung tọa độ, mỗi vòng một trang rồi xem lại hàng đợi
        return;
      }
      activeJobId = job.job_id;
      let ok;
      try { ok = await runJob(job); } finally { activeJobId = null; }
      if (!ok) { schedule(RETRY_DELAY_MS); return; }
    }
  } catch (err) {
    console.error('[OCR ngầm] Lỗi hàng đợi:', err.message);
    schedule(15000);
  } finally {
    running = false;
  }
}

const noLayout = new Set(); // trang không lấy được tọa độ trong lần chạy này, không thử lại liên tục

/**
 * Trang đã đọc trước khi có cột DOCUMENT_PAGE.layout: đọc lại để lấy vị trí các dòng.
 * CHỈ ghi cột layout, chữ đã lưu và kho AI giữ nguyên. Trả false khi không còn trang nào.
 */
async function fillLayout() {
  if (!hasLayout) return false;
  const { sql, getPool } = deps;
  const pool = await getPool();
  const rows = (await pool.request()
    .input('skip', sql.Int, noLayout.size)
    .query(`/*OCRQ:nolayout*/ SELECT TOP (@skip + 1) p.file_id, p.page_no, d.stored_path, d.original_name,
                   (SELECT COUNT(*) FROM DOCUMENT_PAGE x WHERE x.file_id = p.file_id AND x.layout IS NULL) AS remaining
            FROM DOCUMENT_PAGE p JOIN DOCUMENT d ON d.file_id = p.file_id
            WHERE p.layout IS NULL AND d.deleted_at IS NULL
            ORDER BY p.file_id, p.page_no`)).recordset;
  const row = rows.find((r) => !noLayout.has(`${r.file_id}|${r.page_no}`));
  if (!row) return false;
  const label = row.original_name || row.file_id;
  try {
    const rootDir = path.resolve(deps.rootDir || path.join(__dirname, '..'));
    const abs = path.resolve(rootDir, row.stored_path);
    if (!abs.startsWith(path.join(rootDir, 'uploads') + path.sep)) throw new Error('đường dẫn tệp không hợp lệ');
    const data = await ocrPages(await fs.promises.readFile(abs), [row.page_no], 0);
    const layout = data.results?.[0]?.layout;
    if (!layout) throw new Error('dịch vụ OCR không trả tọa độ');
    await pool.request()
      .input('f', sql.VarChar(50), row.file_id)
      .input('p', sql.Int, row.page_no)
      .input('l', sql.NVarChar(sql.MAX), JSON.stringify(layout))
      .query(`/*OCRQ:setlayout*/ UPDATE DOCUMENT_PAGE SET layout = @l WHERE file_id = @f AND page_no = @p`);
    console.log(`[OCR ngầm] ${label}: bổ sung tọa độ trang ${row.page_no} (tài liệu này còn ${row.remaining - 1})`);
  } catch (err) {
    if (err.lostLink) { schedule(RETRY_DELAY_MS); return false; }
    noLayout.add(`${row.file_id}|${row.page_no}`);
    console.warn(`[OCR ngầm] ${label}: không bổ sung được tọa độ trang ${row.page_no}: ${err.message}`);
  }
  return true;
}

async function ocrReady() {
  try {
    const resp = await fetch(`${deps.ocrUrl}/health`, { signal: AbortSignal.timeout(5000) });
    if (!resp.ok) throw new Error(`mã ${resp.status}`);
    if (ocrWasDown) { ocrWasDown = false; console.log('[OCR ngầm] Dịch vụ OCR đã sẵn sàng, đọc ngầm tiếp.'); }
    return true;
  } catch (err) {
    if (!ocrWasDown) { ocrWasDown = true; console.warn(`[OCR ngầm] Dịch vụ OCR chưa sẵn sàng (${err.message}), chờ rồi hỏi lại; chưa tính lượt lỗi.`); }
    return false;
  }
}

async function takeJob() {
  const { sql, getPool } = deps;
  const pool = await getPool();
  const taken = await pool.request()
    .input('w', sql.VarChar(100), WORKER)
    .input('aging', sql.Int, LOW_AGING_HOURS)
    .query(`/*OCRQ:take*/ ;WITH next_job AS (
              SELECT TOP (1) j.* FROM dbo.OCR_JOB j WITH (UPDLOCK, READPAST, ROWLOCK)
              WHERE j.status = 'queued'
                AND EXISTS (SELECT 1 FROM dbo.DOCUMENT d WHERE d.file_id = j.file_id AND d.deleted_at IS NULL)
              ORDER BY CASE WHEN priority >= 9 AND updated_at < DATEADD(HOUR, -@aging, SYSDATETIME()) THEN 5 ELSE priority END,
                       updated_at, job_id
            )
            UPDATE next_job
               SET status = 'running', locked_by = @w, locked_at = SYSDATETIME(), updated_at = SYSDATETIME()
            OUTPUT inserted.job_id, inserted.file_id, inserted.done_pages, inserted.total_pages, inserted.attempts,
                   inserted.priority, inserted.slices, inserted.base_pages, inserted.red_flags, inserted.busy_seconds;`);
  return taken.recordset[0] || null;
}

async function ocrPages(buffer, pages, budgetSeconds) {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: 'application/pdf' }), 'doc.pdf');
  form.append('pages', JSON.stringify(pages));
  form.append('dpi', DPI);
  form.append('budget_seconds', String(budgetSeconds));
  let data;
  try {
    const resp = await fetch(`${deps.ocrUrl}/api/ocr/pages`, {
      method: 'POST', body: form, signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
    });
    if (!resp.ok) throw new Error(`dịch vụ OCR trả mã ${resp.status}`);
    data = await resp.json();
  } catch (err) {
    // fetch báo TypeError khi không nối được hoặc đứt giữa chừng; quá giờ đọc là lỗi khác (TimeoutError)
    if (err instanceof TypeError) err.lostLink = true;
    throw err;
  }
  if (!data.success) throw new Error(data.error || 'dịch vụ OCR không đọc được trang');
  return data;
}

/** Ghi chữ một trang; chỉ ghi khi việc còn đang chạy (bị hủy giữa chừng thì bỏ). held = tài liệu không còn hiệu lực. */
async function savePage(job, total, item) {
  const { sql, getPool } = deps;
  const pool = await getPool();
  const confidence = item.source === 'ocr' && Number.isFinite(item.confidence)
    ? Math.min(1, Math.max(0, item.confidence)) : null;
  const saved = await pool.request()
    .input('j', sql.BigInt, job.job_id)
    .input('f', sql.VarChar(50), job.file_id)
    .input('p', sql.Int, item.page)
    .input('t', sql.Int, total)
    .input('c', sql.NVarChar(sql.MAX), String(item.text || ''))
    .input('s', sql.VarChar(4), item.source === 'text' ? 'text' : 'ocr')
    .input('cf', sql.Decimal(4, 3), confidence)
    .input('sec', sql.Decimal(7, 2), Number.isFinite(item.seconds) ? Math.min(99999, item.seconds) : null)
    .input('l', sql.NVarChar(sql.MAX), item.layout ? JSON.stringify(item.layout) : null)
    .query(`/*OCRQ:savepage*/ DECLARE @st VARCHAR(12) = (SELECT status FROM OCR_JOB WHERE job_id = @j);
            IF @st = 'running'
            BEGIN
              ${hasEdit ? 'IF NOT EXISTS (SELECT 1 FROM DOCUMENT_PAGE WHERE file_id = @f AND page_no = @p AND edited_at IS NOT NULL) BEGIN' : ''}
              UPDATE DOCUMENT_PAGE SET content = @c, source = @s, confidence = @cf, seconds = @sec, updated_at = SYSDATETIME()
               WHERE file_id = @f AND page_no = @p;
              IF @@ROWCOUNT = 0
                INSERT INTO DOCUMENT_PAGE (file_id, page_no, content, source, confidence, seconds)
                VALUES (@f, @p, @c, @s, @cf, @sec);
              ${hasLayout ? 'UPDATE DOCUMENT_PAGE SET layout = @l WHERE file_id = @f AND page_no = @p;' : ''}
              ${hasEdit ? 'END' : ''}
              UPDATE OCR_JOB SET done_pages = @p, total_pages = @t, attempts = 0, last_error = NULL,
                     locked_at = SYSDATETIME(), updated_at = SYSDATETIME()
               WHERE job_id = @j;
            END
            SELECT @st AS st,
                   CASE WHEN EXISTS (SELECT 1 FROM DOCUMENT WHERE file_id = @f AND deleted_at IS NULL) THEN 0 ELSE 1 END AS held;`);
  return saved.recordset[0];
}

/** Tài liệu bị xóa tạm giữa chừng: trả việc về hàng chờ, giữ các trang đã đọc để khôi phục thì đọc tiếp. */
async function holdJob(job, busyAdd) {
  const { sql, getPool } = deps;
  const pool = await getPool();
  await pool.request()
    .input('j', sql.BigInt, job.job_id)
    .input('sec', sql.Int, busyAdd)
    .query(`/*OCRQ:hold*/ UPDATE OCR_JOB SET status = 'queued', busy_seconds = busy_seconds + @sec,
              locked_by = NULL, updated_at = SYSDATETIME()
            WHERE job_id = @j AND status = 'running'`);
  return true;
}

async function notifyAdmin(job, label, why) {
  const { sql, getPool, writeAccessLog } = deps;
  const pool = await getPool();
  await pool.request().input('j', sql.BigInt, job.job_id)
    .query(`/*OCRQ:admin*/ UPDATE OCR_JOB SET needs_admin = 1 WHERE job_id = @j`);
  console.warn(`[OCR ngầm] ${label}: cần quản trị xử lý (${why})`);
  if (typeof writeAccessLog === 'function') {
    await writeAccessLog({
      userId: 'UNKNOWN', fileId: job.file_id, action: 'OCR_CAN_QUAN_TRI', ip: '127.0.0.1',
      note: `Đọc toàn văn cần quản trị xử lý: ${why}`.slice(0, 255),
    }).catch(() => {});
  }
}

/** Trả về false khi lỗi và cần thử lại sau. */
async function runJob(job) {
  const { sql, getPool } = deps;
  const pool = await getPool();
  const doc = (await pool.request()
    .input('f', sql.VarChar(50), job.file_id)
    .query(`/*OCRQ:jobdoc*/ SELECT stored_path, original_name FROM DOCUMENT WHERE file_id = @f`)).recordset[0];
  const label = doc?.original_name || job.file_id;
  const startDone = job.done_pages || 0;
  let page = startDone + 1;
  let total = job.total_pages || 0;
  let activeMs = 0;        // thời gian đọc thật của lượt này (không tính lúc nhường người đang điền form)
  let ocrCount = 0;        // số trang quét đọc được trong lượt này
  let sliceOver = false;

  try {
    if (!doc?.stored_path) throw Object.assign(new Error('không tìm thấy tệp của tài liệu'), { final: true });
    const rootDir = path.resolve(deps.rootDir || path.join(__dirname, '..'));
    const abs = path.resolve(rootDir, doc.stored_path);
    if (!abs.startsWith(path.join(rootDir, 'uploads') + path.sep)) {
      throw Object.assign(new Error('đường dẫn tệp không hợp lệ'), { final: true });
    }
    const buffer = await fs.promises.readFile(abs);

    while (!total || page <= total) {
      if (activeMs >= SLICE_MS) { sliceOver = true; break; }
      while (foreground > 0) await sleep(FOREGROUND_POLL_MS);
      const last = total ? Math.min(total, page + BATCH_PAGES - 1) : page + BATCH_PAGES - 1;
      const wanted = [];
      for (let p = page; p <= last; p += 1) wanted.push(p);
      const budget = Math.max(1, Math.min(BATCH_BUDGET_S, (SLICE_MS - activeMs) / 1000));

      const t0 = Date.now();
      const data = await ocrPages(buffer, wanted, budget);
      activeMs += Date.now() - t0;
      total = data.total_pages || total;
      if (!data.results?.length) throw new Error('dịch vụ OCR không trả trang nào');

      for (const item of data.results) {
        if (item.page !== page) throw new Error(`dịch vụ OCR trả sai thứ tự trang (cần ${page}, nhận ${item.page})`);
        const { st, held } = await savePage(job, total, item);
        if (st !== 'running') {
          console.log(`[OCR ngầm] ${label}: dừng ở ${page - 1}/${total} trang (việc đã bị hủy)`);
          return true;
        }
        job.attempts = 0;
        lostLinks.delete(job.job_id);
        if (item.source === 'ocr') ocrCount += 1;
        console.log(`[OCR ngầm] ${label}: ${page}/${total} trang, ${fmtDuration((item.seconds || 0) * 1000)}${item.source === 'text' ? ' (lớp chữ)' : ''}`);
        page += 1;
        if (held) {
          console.log(`[OCR ngầm] ${label}: tạm dừng ở ${page - 1}/${total} trang (tài liệu không còn hiệu lực)`);
          return await holdJob(job, Math.round(activeMs / 1000));
        }
      }
    }

    const busyAdd = Math.round(activeMs / 1000);
    if (!sliceOver) return await finishJob(job, label, total, busyAdd);
    return await endSlice(job, label, { total, startDone, doneNow: page - 1, ocrCount, busyAdd });
  } catch (err) {
    let waitForOcr = false;
    if (err.lostLink && !(await ocrReady())) {
      const lost = (lostLinks.get(job.job_id) || 0) + 1;
      lostLinks.set(job.job_id, lost);
      waitForOcr = lost <= MAX_LOST_LINKS;
    }
    const giveUp = !waitForOcr && (Boolean(err.final) || job.attempts + 1 >= MAX_ATTEMPTS);
    await pool.request()
      .input('j', sql.BigInt, job.job_id)
      .input('s', sql.VarChar(12), giveUp ? 'failed' : 'queued')
      .input('a', sql.Bit, giveUp ? 1 : 0)
      .input('e', sql.NVarChar(500), String(err.message).slice(0, 500))
      .input('sec', sql.Int, Math.round(activeMs / 1000))
      .input('n', sql.Int, waitForOcr ? 0 : 1)
      .query(`/*OCRQ:fail*/ UPDATE OCR_JOB SET status = @s, attempts = attempts + @n, last_error = @e,
                busy_seconds = busy_seconds + @sec, needs_admin = CASE WHEN @a = 1 THEN 1 ELSE needs_admin END,
                locked_by = NULL, updated_at = SYSDATETIME()
              WHERE job_id = @j AND status = 'running'`).catch(() => {});
    const outcome = waitForOcr ? 'mất kết nối dịch vụ OCR, chờ rồi đọc tiếp (không tính lỗi)'
      : `lỗi lần ${job.attempts + 1}/${MAX_ATTEMPTS}, ${giveUp ? 'bỏ việc, cần quản trị xử lý' : 'sẽ thử lại'}`;
    console.warn(`[OCR ngầm] ${label}: dừng ở trang ${page}/${total || '?'}, ${outcome}: ${err.message}`);
    return giveUp;
  }
}

/** Đọc xong trang cuối: chỉ coi là xong khi đủ 100% trang trong DOCUMENT_PAGE, rồi chuyển sang kho AI. */
async function finishJob(job, label, total, busyAdd) {
  const { sql, getPool } = deps;
  const pool = await getPool();
  const res = await pool.request()
    .input('j', sql.BigInt, job.job_id)
    .input('f', sql.VarChar(50), job.file_id)
    .input('t', sql.Int, total)
    .input('sec', sql.Int, busyAdd)
    .query(`/*OCRQ:finish*/ DECLARE @n INT = (SELECT COUNT(*) FROM DOCUMENT_PAGE WHERE file_id = @f AND page_no <= @t);
            IF @n = @t
            BEGIN
              DELETE FROM DOCUMENT_PAGE WHERE file_id = @f AND page_no > @t;
              UPDATE OCR_JOB SET status = 'done', done_pages = @t, total_pages = @t, last_error = NULL,
                     busy_seconds = busy_seconds + @sec, locked_by = NULL, updated_at = SYSDATETIME()
               WHERE job_id = @j AND status = 'running';
            END
            ELSE
              UPDATE OCR_JOB SET status = 'queued', done_pages = 0, last_error = N'Thiếu trang khi kết thúc, đọc lại từ đầu',
                     busy_seconds = busy_seconds + @sec, locked_by = NULL, updated_at = SYSDATETIME()
               WHERE job_id = @j AND status = 'running';
            SELECT @n AS n;`);
  const got = res.recordset[0].n;
  if (got !== total) {
    console.warn(`[OCR ngầm] ${label}: chỉ có ${got}/${total} trang trong CSDL, đọc lại từ đầu`);
    return true;
  }
  console.log(`[OCR ngầm] ${label}: xong ${total}/${total} trang, tổng thời gian đọc ${fmtDuration((job.busy_seconds + busyAdd) * 1000)}`);
  pushToAI(job.file_id).catch(() => {});
  return true;
}

/** Hết lượt 5 phút mà chưa xong: xuống cuối hàng, gắn cờ đỏ, hạ hàng thấp nếu chậm quá 1/4 mốc. */
async function endSlice(job, label, { total, startDone, doneNow, ocrCount, busyAdd }) {
  const { sql, getPool } = deps;
  const first = !job.slices;
  const base = first ? Math.max(1, ocrCount) : Math.max(1, job.base_pages || ocrCount);
  const floor = Math.max(1, Math.ceil(base / FLOOR_DIVISOR));
  const remainingBefore = total - startDone;
  const slow = !first && ocrCount < Math.min(floor, remainingBefore);
  const priority = slow ? 9 : job.priority;

  const pool = await getPool();
  const res = await pool.request()
    .input('j', sql.BigInt, job.job_id)
    .input('base', sql.Int, base)
    .input('prio', sql.TinyInt, priority)
    .input('sec', sql.Int, busyAdd)
    .query(`/*OCRQ:slice*/ UPDATE OCR_JOB SET status = 'queued', slices = slices + 1, base_pages = @base,
              red_flags = red_flags + 1, priority = @prio, busy_seconds = busy_seconds + @sec,
              locked_by = NULL, updated_at = SYSDATETIME()
            WHERE job_id = @j AND status = 'running';
            SELECT red_flags, busy_seconds, needs_admin FROM OCR_JOB WHERE job_id = @j;`);
  const row = res.recordset[0] || {};
  console.log(`[OCR ngầm] ${label}: hết lượt ${first ? 1 : job.slices + 1}, đọc ${ocrCount} trang quét (${doneNow}/${total}), `
    + (slow ? `chậm hơn 1/${FLOOR_DIVISOR} mốc (${floor} trang) nên xuống hàng thấp` : 'xuống cuối hàng'));
  if (!row.needs_admin && row.red_flags >= ADMIN_FLAGS && row.busy_seconds >= ADMIN_AFTER_S) {
    await notifyAdmin(job, label, `đã đọc ${fmtDuration(row.busy_seconds * 1000)}, ${doneNow}/${total} trang, cờ đỏ ${row.red_flags} lần`);
  }
  return true;
}

/** Chuyển chữ đã đọc đủ từ SQL sang kho AI. Chỉ khi việc đã xong 100% và tài liệu đang hiệu lực (không chờ duyệt/đã xóa). */
async function pushToAI(fileId) {
  if (!enabled || pushing.has(fileId)) return false;
  pushing.add(fileId);
  try {
    const { sql, getPool } = deps;
    const pool = await getPool();
    const row = (await pool.request()
      .input('f', sql.VarChar(50), fileId)
      .query(`/*OCRQ:pushrow*/ SELECT TOP 1 j.job_id, j.status, d.document_code, d.title, d.security_level_id, d.deleted_at
              FROM OCR_JOB j JOIN DOCUMENT d ON d.file_id = j.file_id
              WHERE j.file_id = @f ORDER BY j.job_id DESC`)).recordset[0];
    if (!row || row.status !== 'done' || row.deleted_at) return false;
    const pages = (await pool.request()
      .input('f', sql.VarChar(50), fileId)
      .query(`/*OCRQ:pushpages*/ SELECT page_no, content FROM DOCUMENT_PAGE WHERE file_id = @f ORDER BY page_no`)).recordset;

    // Gập chuỗi từ lặp vô nghĩa do OCR bị vòng lặp; chỉ bản gửi kho AI, SQL giữ nguyên.
    let collapsedRuns = 0;
    const cleanPages = pages.map((p) => {
      const r = collapseRepeats(p.content);
      collapsedRuns += r.collapsed;
      return { page: p.page_no, text: r.text };
    });
    if (collapsedRuns) console.log(`[OCR ngầm] ${fileId}: gập ${collapsedRuns} chuỗi từ lặp vô nghĩa trước khi chuyển sang kho AI`);

    const t0 = Date.now();
    const resp = await fetch(`${deps.aiUrl}/ai/ingest-pages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        file_id: fileId,
        document_code: row.document_code || fileId,
        title: row.title,
        security_level_id: row.security_level_id,
        pages: cleanPages,
      }),
      signal: AbortSignal.timeout(AI_PUSH_TIMEOUT_MS),
    });
    if (!resp.ok) throw new Error(`kho AI trả mã ${resp.status}`);
    await pool.request()
      .input('j', sql.BigInt, row.job_id)
      .query(`/*OCRQ:pushed*/ UPDATE OCR_JOB SET ai_synced_at = SYSDATETIME() WHERE job_id = @j`);
    console.log(`[OCR ngầm] ${fileId}: đã chuyển ${pages.length} trang sang kho AI trong ${fmtDuration(Date.now() - t0)}`);
    return true;
  } catch (err) {
    console.warn(`[OCR ngầm] ${fileId}: chưa chuyển được sang kho AI, sẽ thử lại: ${err.message}`);
    return false;
  } finally {
    pushing.delete(fileId);
  }
}

const editTimers = new Map();

/** Người vừa sửa tay: đợi ngừng sửa một lúc rồi mới gửi lại cả tài liệu sang kho AI. */
async function onTextEdited(fileId) {
  if (!enabled) return;
  const { sql, getPool } = deps;
  const pool = await getPool();
  await pool.request().input('f', sql.VarChar(50), fileId)
    .query(`/*OCRQ:edited*/ UPDATE OCR_JOB SET ai_synced_at = NULL WHERE file_id = @f AND status = 'done'`);
  const later = () => {
    clearTimeout(editTimers.get(fileId));
    const t = setTimeout(() => {
      if (pushing.has(fileId)) return later();
      editTimers.delete(fileId);
      pushToAI(fileId).catch(() => {});
    }, 60000);
    if (t.unref) t.unref();
    editTimers.set(fileId, t);
  };
  later();
}

/** Chuyển các tài liệu đã đọc đủ mà chưa vào kho AI (kho AI tắt lúc đó, vừa được duyệt, đổi cấp mật...). */
async function sweepAI() {
  if (!enabled) return;
  const { getPool } = deps;
  const pool = await getPool();
  for (let round = 0; round < 50 && enabled; round += 1) {
    const rows = (await pool.request().query(
      `/*OCRQ:sweep*/ SELECT TOP 20 j.file_id FROM OCR_JOB j JOIN DOCUMENT d ON d.file_id = j.file_id
       WHERE j.status = 'done' AND j.ai_synced_at IS NULL AND d.deleted_at IS NULL ORDER BY j.job_id`
    )).recordset;
    if (!rows.length) return;
    let pushed = 0;
    for (const r of rows) if (await pushToAI(r.file_id)) pushed += 1;
    if (!pushed) return; // kho AI chưa nhận được: để lần quét sau, không gọi dồn
  }
}

module.exports = { onTextEdited, init, stop, isEnabled, enqueue, onDocumentChanged, backfill, recheck, recheckAll, holdForeground, pushToAI, sweepAI };
