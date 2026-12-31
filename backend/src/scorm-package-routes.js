// backend/src/scorm-package-routes.js
// Upload ZIP SCORM/HTML5 / PDF → lưu pending/storage → phục vụ trình chiếu & quản lý bài giảng
const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const { sql, getPool } = require('./db');
const { canManageLecture, isDeptHeadByPosition } = require('./lecture-scope');
const { checkPackageFile } = require('./lecture-package-worker');
const { formatIssues } = require('./lecture-package-validator');
const { finishReplacement, removeUploadFile: removeStoredFile } = require('./lecture-package-helper');
const { updateReviewReady, delegatedReady } = require('./approval-authority');
const lectureSandbox = require('./lecture-sandbox');
const lectureCode = require('./lecture-code');

module.exports = function createScormPackageRoutes({ requireAuth, requirePermission, writeAccessLog, getClientIp }) {
  const router = express.Router();

  const SCORM_ROOT = path.join(__dirname, '..', 'uploads', 'scorm');
  if (!fs.existsSync(SCORM_ROOT)) fs.mkdirSync(SCORM_ROOT, { recursive: true });

  // ✅ 1. TẠO THƯ MỤC TẠM ĐỂ HỨNG FILE TẢI LÊN
  const tempDir = path.join(__dirname, '..', 'uploads', 'temp');
  if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });

  // ✅ 2. DÙNG DISK STORAGE (Ghi thẳng xuống ổ cứng, không tốn RAM)
  const diskStorage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, tempDir),
    filename: (req, file, cb) => {
      // Làm sạch tên file để tránh lỗi path traversal
      const safeName = file.originalname.replace(/[^a-zA-Z0-9.\-_]/g, '_');
      cb(null, `${Date.now()}-${safeName}`);
    }
  });

  const upload = multer({
    defParamCharset: 'utf8', // tên tệp tiếng Việt: mặc định đọc latin1 nên bị lỗi chữ
    storage: diskStorage,
    limits: { fileSize: 300 * 1024 * 1024 }, // Nâng lên 300MB
    fileFilter: (req, file, cb) => {
      if (!file.originalname.toLowerCase().endsWith('.zip')) {
        return cb(Object.assign(new Error('Chỉ chấp nhận tệp .zip (gói SCORM/HTML5)'), { status: 400, expose: true }));
      }
      cb(null, true);
    },
  });

  const uploadPdf = multer({
    defParamCharset: 'utf8', // tên tệp tiếng Việt: mặc định đọc latin1 nên bị lỗi chữ
    storage: diskStorage,
    limits: { fileSize: 150 * 1024 * 1024 }, // 150MB cho tệp PDF giáo án
    fileFilter: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      if (ext !== '.pdf' && file.mimetype !== 'application/pdf') {
        return cb(Object.assign(new Error('Chỉ chấp nhận tệp tài liệu .pdf'), { status: 400, expose: true }));
      }
      cb(null, true);
    },
  });

  // ✅ 3. Hàm di chuyển file an toàn trên Windows (tránh lỗi EXDEV)
  const moveFileSafe = (src, dest) => {
    try {
      fs.renameSync(src, dest);
    } catch (err) {
      if (err.code === 'EXDEV') {
        fs.copyFileSync(src, dest);
        fs.unlinkSync(src);
      } else throw err;
    }
  };

  // ────────────────────────────────────────────────────────────────────
  // Helper dùng chung: resolve lecture + entry + packageRoot
  // ────────────────────────────────────────────────────────────────────
  async function loadLecturePackage(lectureId, req, res, {
    requirePublished = true,
    contentTypes = ['SCORM', 'HTML5'],
  } = {}) {
    const pool = await getPool();
    const lr = await pool.request()
      .input('lid', sql.VarChar(50), lectureId)
      .query(`
        SELECT title, created_at, security_level_id, content_type, scorm_entry_point, pending_scorm_path, status
        FROM DIGITAL_LECTURE WHERE lecture_id = @lid
      `);
    if (lr.recordset.length === 0) { res.status(404).send('Not found'); return null; }

    const lec = lr.recordset[0];
    const isGuest = !req.user || !req.user.is_authenticated || req.user.user_id === 'GUEST' || req.user.user_id === 'ANONYMOUS';
    if (isGuest) {
      if (lec.status !== 'PUBLISHED' || lec.security_level_id !== 1) {
        res.status(403).send('Đại biểu chỉ được xem các bài giảng công khai đã xuất bản');
        return null;
      }
    } else {
      if (lec.security_level_id > (req.user?.clearance_level_id || 1)) {
        res.status(403).send('Không đủ cấp bảo mật'); return null;
      }
      if (requirePublished && lec.status !== 'PUBLISHED') {
        res.status(404).send('Bài giảng chưa được xuất bản'); return null;
      }
    }
    if (!contentTypes.includes(lec.content_type)) {
      res.status(400).send(`Bài giảng không phải ${contentTypes.join('/')}`); return null;
    }

    let entryPoint = lec.scorm_entry_point;

    // 🌟 Tự động nhận diện & tối ưu hóa gói ActivePresenter: ưu tiên demo.html làm bài giảng chính
    const { getModuleUploadPath, MODULES, sanitizeFolderName } = require('./storage-helper');
    const folderName = `${sanitizeFolderName(lec.title || 'Bai_Giang')}_${lectureId}`;
    const date = lec.created_at ? new Date(lec.created_at) : new Date();
    const { absPath: lectureDir, relPath: baseRelPath } = getModuleUploadPath(MODULES.LECTURES, date, folderName);
    if (fs.existsSync(lectureDir)) {
      const rootFiles = fs.readdirSync(lectureDir);
      const isActivePresenter = rootFiles.includes('demo.html') && (rootFiles.includes('rlprez.js') || rootFiles.includes('player'));
      // Chỉ áp dụng cho gói đang nằm đúng thư mục này — không kéo bài đã thay bản mới về tệp cũ
      const ownsEntry = !entryPoint || path.posix.dirname(String(entryPoint)) === baseRelPath;
      if (isActivePresenter && ownsEntry && (!entryPoint || entryPoint.endsWith('index.html'))) {
        entryPoint = `${baseRelPath}/demo.html`;
        await pool.request()
          .input('lid', sql.VarChar(50), lectureId)
          .input('ep', sql.NVarChar(500), entryPoint)
          .query(`UPDATE DIGITAL_LECTURE SET scorm_entry_point = @ep WHERE lecture_id = @lid`);
        console.log(`[activepresenter] Tự động nâng cấp scorm_entry_point cho ${lectureId} → demo.html`);
      }
    }

    // 🌟 SELF-HEALING: phục hồi entry point nếu bài đã được giải nén nhưng thiếu đường dẫn.
    // Không tự giải nén gói chờ duyệt: gói chỉ được đưa vào sử dụng qua bước duyệt.
    if (!entryPoint && fs.existsSync(lectureDir)) {
      const rootFiles = fs.readdirSync(lectureDir);
      const commonEntries = ['demo.html', 'story.html', 'index.html', 'launch.html', 'story_html5.html'];
      const found = commonEntries.find(f => rootFiles.includes(f)) || rootFiles.find(f => f.toLowerCase().endsWith('.html'));
      if (found) {
        entryPoint = `${baseRelPath}/${found}`;
        await pool.request()
          .input('lid', sql.VarChar(50), lectureId)
          .input('ep', sql.NVarChar(500), entryPoint)
          .query(`UPDATE DIGITAL_LECTURE SET scorm_entry_point = @ep WHERE lecture_id = @lid`);
        console.log(`[self-healing] Tự động khắc phục scorm_entry_point cho ${lectureId} → ${entryPoint}`);
      }
    }

    if (!entryPoint) {
      res.status(404).send('Bài giảng chưa có gói học liệu'); return null;
    }

    // CHỐNG PATH TRAVERSAL: entry point chỉ được trỏ vào uploads/bai-giang-so/ (không nhận đường
    // dẫn tuyệt đối, không nhận ".."). Nếu không, giảng viên đặt "../../.env" sẽ đọc được file hệ thống.
    const lectureRoot = path.resolve(__dirname, '..', 'uploads', MODULES.LECTURES);
    const insideLectureRoot = (abs) => abs === lectureRoot || abs.startsWith(lectureRoot + path.sep);
    const entryAbs = path.resolve(__dirname, '..', String(entryPoint));
    if (path.isAbsolute(String(entryPoint)) || !insideLectureRoot(entryAbs)) {
      console.warn(`[SECURITY] entry point ngoài thư mục bài giảng bị chặn: lecture=${lectureId} entry=${entryPoint}`);
      res.status(403).send('Đường dẫn gói học liệu không hợp lệ'); return null;
    }

    if (!fs.existsSync(entryAbs) || !fs.statSync(entryAbs).isFile()) {
      res.status(404).send('Tệp không tồn tại: ' + path.basename(entryAbs)); return null;
    }
    // Chặn liên kết tượng trưng trỏ ra ngoài: đường dẫn thật cũng phải nằm trong thư mục bài giảng
    if (!insideLectureRoot(fs.realpathSync(entryAbs))) {
      console.warn(`[SECURITY] entry point (symlink) ngoài thư mục bài giảng bị chặn: lecture=${lectureId}`);
      res.status(403).send('Đường dẫn gói học liệu không hợp lệ'); return null;
    }

    return {
      lecture: lec,
      entryAbs,
      packageRoot: path.dirname(entryAbs),
    };
  }

  // ────────────────────────────────────────────────────────────────────
  // Gói HTML5/SCORM không phát ở địa chỉ này: cấp vé để mở ở cổng riêng (lecture-sandbox.js)
  // ────────────────────────────────────────────────────────────────────
  async function contentTicket(req, res) {
    try {
      const pkg = await loadLecturePackage(req.params.lectureId, req, res, {
        requirePublished: true,
        contentTypes: ['SCORM', 'HTML5'],
      });
      if (!pkg) return;

      let entry = pkg.entryAbs;
      const wanted = String(req.query.file || '').replace(/\\/g, '/').replace(/^\/+/, '');
      if (wanted && !wanted.includes('..') && /\.(html|htm)$/i.test(wanted)) {
        const custom = path.resolve(pkg.packageRoot, wanted);
        if (custom.startsWith(pkg.packageRoot + path.sep) && fs.existsSync(custom)) entry = custom;
      }
      const rel = path.relative(pkg.packageRoot, entry).split(path.sep);
      const ticket = lectureSandbox.issueTicket({ root: pkg.packageRoot, userId: req.user?.user_id || 'GUEST' });
      res.json({
        port: lectureSandbox.PORT,
        scheme: req.secure ? 'https' : 'http',
        path: `/bai/${ticket}/${rel.map(encodeURIComponent).join('/')}`,
        file: rel[rel.length - 1],
      });
    } catch (e) {
      console.error('[content-ticket]', e);
      res.status(500).json({ error: 'Không mở được bài giảng' });
    }
  }

  // Băm theo từng khúc: không nạp cả tệp vào RAM, không chặn máy chủ
  async function sha256File(absPath) {
    const hash = crypto.createHash('sha256');
    for await (const chunk of fs.createReadStream(absPath)) hash.update(chunk);
    return hash.digest('hex');
  }

  // Cùng nội dung tệp với bài khác trong khoa/đơn vị → báo trùng, trừ khi người đăng đã tích xác nhận
  async function assertNewFile(tx, req, unitId, lectureId, fileHash) {
    if (lectureCode.isConfirmed(req.body?.confirm_duplicate)) return;
    const same = await lectureCode.findDuplicates(tx, { unitId, fileHash, excludeId: lectureId });
    if (same.length) throw lectureCode.duplicateError('FILE', same, req.user.clearance_level_id);
  }

  // ────────────────────────────────────────────────────────────────────
  // Factory: handler upload .zip vào pending (chưa extract)
  // Đã tối ưu: Nhận file từ ổ đĩa thay vì RAM
  // ────────────────────────────────────────────────────────────────────
  function createUploadHandler(contentType, folder) {
    return async function handleUpload(req, res) {
      const lectureId = req.params.lectureId;
      try {
        if (!req.file) return res.status(400).json({ error: 'Thiếu tệp .zip' });

        const pool = await getPool();
        const lr = await pool.request()
          .input('lid', sql.VarChar(50), lectureId)
          .query(`SELECT author_id, status, faculty_unit_id, pending_scorm_path FROM DIGITAL_LECTURE WHERE lecture_id=@lid`);
        await lectureCode.ensureSchema();
        
        if (lr.recordset.length === 0) {
          if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
          return res.status(404).json({ error: 'Không tìm thấy bài giảng' });
        }

        const lec = lr.recordset[0];
        // Admin, tác giả hoặc thành viên cùng khoa/đơn vị (khoa nào khoa đấy lo) mới được tải gói học liệu
        const mg = await canManageLecture({
          userId: req.user.user_id, roles: req.user.roles || [], deptHead: isDeptHeadByPosition(req.user), lecture: lec,
        });
        if (!mg.ok) {
          if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
          return res.status(403).json({ error: 'Chỉ tác giả, thành viên cùng khoa/đơn vị hoặc Admin mới được upload' });
        }

        // Bài đã xuất bản: bản đang dùng giữ nguyên, tệp mới là "bản cập nhật" chờ duyệt
        const isUpdate = lec.status === 'PUBLISHED';
        const updReady = await updateReviewReady();
        let refusal = null;
        if (['DELETED', 'ARCHIVED'].includes(lec.status)) {
          refusal = 'Bài giảng đang ở thùng rác hoặc lưu trữ, không nhận tệp mới';
        } else if (isUpdate && !updReady) {
          refusal = 'Máy chủ chưa chạy migration add_lecture_update_review.cjs nên chưa nhận bản cập nhật. Bản đang xuất bản được giữ nguyên';
        }
        if (refusal) {
          if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
          return res.status(409).json({ error: refusal, code: 'LECTURE_NOT_EDITABLE', status: lec.status });
        }

        // Chặn gói thiếu, sai hoặc bị chèn tệp/mã: kiểm tra khi tệp còn ở thư mục tạm (không phát ra web)
        const check = await checkPackageFile(req.file.path);
        if (!check.ok) {
          fs.unlinkSync(req.file.path);
          const message = formatIssues(check.issues);
          if (typeof writeAccessLog === 'function') {
            await writeAccessLog({
              userId: req.user.user_id,
              fileId: null,
              action: 'LECTURE_PKG_REJECT',
              ip: typeof getClientIp === 'function' ? getClientIp(req) : req.ip,
              note: `Bài ${lectureId}, tệp "${req.file.originalname}": ${message}`.slice(0, 1000),
            });
          }
          return res.status(400).json({ error: message, code: 'PACKAGE_REJECTED', issues: check.issues });
        }

        const packageHash = await sha256File(req.file.path);
        const pendingDir = path.join(__dirname, '..', 'uploads', 'bai-giang-so', 'pending', folder);
        fs.mkdirSync(pendingDir, { recursive: true });
        // Tên riêng cho mỗi lần tải lên: bước duyệt biết chắc mình đang duyệt đúng tệp nào
        const fileName = `${lectureId}_${Date.now()}.zip`;
        const pendingAbs = path.join(pendingDir, fileName);

        // ✅ Chuyển file từ thư mục temp sang thư mục pending
        try {
          moveFileSafe(req.file.path, pendingAbs);
        } catch (moveErr) {
          if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
          return res.status(500).json({ error: 'Lỗi di chuyển tệp tin: ' + moveErr.message });
        }

        const relPending = `uploads/bai-giang-so/pending/${folder}/${fileName}`;
        const clearValidation = (await delegatedReady()) ? ', validated_by=NULL, validated_at=NULL, validate_decision=NULL, validate_note=NULL' : '';
        const changes = isUpdate
          ? `pending_scorm_path=@pp, update_status='PENDING_FACULTY', update_reject_reason=NULL, update_by=@uid`
          : `pending_scorm_path=@pp, content_type=@ct, status='PENDING_FACULTY', reject_reason=NULL`;
        let saved;
        try {
          // Kiểm tra trùng và ghi trong cùng giao dịch: hai người nạp cùng một gói thì người sau bị báo
          saved = await lectureCode.withCodeLock(async (tx) => {
            await assertNewFile(tx, req, lec.faculty_unit_id, lectureId, packageHash);
            return new sql.Request(tx)
              .input('lid', sql.VarChar(50), lectureId)
              .input('pp',  sql.NVarChar(500), relPending)
              .input('ct',  sql.VarChar(20),   check.format || contentType) // định dạng thật của gói, kể cả khi chọn nhầm
              .input('uid', sql.VarChar(50),   req.user.user_id)
              .input('cur', sql.VarChar(30),   lec.status)
              .input('h',   sql.Char(64),      packageHash)
              .query(`UPDATE DIGITAL_LECTURE
                      SET ${changes}, package_sha256=@h${clearValidation}, updated_at=GETDATE()
                      WHERE lecture_id=@lid AND status=@cur`);
          });
        } catch (dbErr) {
          removeStoredFile(relPending);
          if (dbErr.duplicate) return res.status(409).json(dbErr.duplicate);
          throw dbErr;
        }
        if (saved.rowsAffected[0] === 0) {
          removeStoredFile(relPending);
          return res.status(409).json({ error: 'Trạng thái bài giảng vừa thay đổi, vui lòng tải lại trang rồi gửi lại', code: 'LECTURE_CHANGED' });
        }
        if (lec.pending_scorm_path) removeStoredFile(lec.pending_scorm_path); // bản chờ duyệt trước đó

        res.json({
          success: true,
          status: isUpdate ? 'PUBLISHED' : 'PENDING_FACULTY',
          update_status: isUpdate ? 'PENDING_FACULTY' : null,
          pending_scorm_path: relPending,
          message: isUpdate
            ? 'Gói đạt yêu cầu. Bản mới đang chờ duyệt; học viên vẫn xem bản cũ cho đến khi bản mới được duyệt xong'
            : 'Gói đạt yêu cầu. Bài giảng đang chờ Khoa duyệt',
        });
      } catch (e) {
        console.error(`[${contentType} upload]`, e);
        // Dọn dẹp file rác nếu có lỗi xảy ra
        if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
        res.status(500).json({ error: e.message });
      }
    };
  }

  // ────────────────────────────────────────────────────────────────────
  // Tệp giáo án PDF của bài giảng số — TÁCH BIỆT HOÀN TOÀN với bảng DOCUMENT (Dữ liệu số).
  // Thông tin tệp nằm ngay trong DIGITAL_LECTURE: pdf_path / pdf_name / pdf_size / pdf_sha256.
  // Xem tệp qua GET /api/lectures/:lectureId/pdf (kiểm tra quyền theo chính bài giảng).
  // ────────────────────────────────────────────────────────────────────
  const UPLOADS_ROOT = path.resolve(__dirname, '..', 'uploads');

  // Chỉ cho phép thao tác trên tệp nằm trong thư mục uploads (chống path traversal)
  const resolveUploadPath = (relPath) => {
    if (!relPath) return null;
    const abs = path.resolve(__dirname, '..', relPath);
    return abs.startsWith(UPLOADS_ROOT + path.sep) ? abs : null;
  };

  const removeUploadFile = (relPath) => {
    try {
      const abs = resolveUploadPath(relPath);
      if (abs && fs.existsSync(abs)) fs.unlinkSync(abs);
    } catch (e) {
      console.warn('[PDF] Không xóa được tệp cũ:', relPath, e.message);
    }
  };

  const isPdfFile = (absPath) => {
    let fd;
    try {
      fd = fs.openSync(absPath, 'r');
      const buf = Buffer.alloc(5);
      fs.readSync(fd, buf, 0, 5, 0);
      return buf.toString('latin1') === '%PDF-';
    } catch {
      return false;
    } finally {
      if (fd !== undefined) try { fs.closeSync(fd); } catch { /* ignore */ }
    }
  };

  async function handlePdfUpload(req, res) {
    const lectureId = req.params.lectureId;
    const dropTemp = () => { if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path); };
    let movedAbs = null;
    try {
      if (!req.file) return res.status(400).json({ error: 'Thiếu tệp .pdf' });

      const pool = await getPool();
      const lr = await pool.request()
        .input('lid', sql.VarChar(50), lectureId)
        .query(`SELECT lecture_id, title, author_id, status, pdf_path, faculty_unit_id, pending_scorm_path, scorm_entry_point
                FROM DIGITAL_LECTURE WHERE lecture_id=@lid`);

      if (lr.recordset.length === 0) {
        dropTemp();
        return res.status(404).json({ error: 'Không tìm thấy bài giảng' });
      }

      const lec = lr.recordset[0];
      const mg = await canManageLecture({
        userId: req.user.user_id, roles: req.user.roles || [], deptHead: isDeptHeadByPosition(req.user), lecture: lec,
      });
      if (!mg.ok) {
        dropTemp();
        return res.status(403).json({ error: 'Chỉ tác giả, thành viên cùng khoa/đơn vị hoặc Admin mới được tải lên tệp giáo án' });
      }
      // Người thường chỉ được thay tệp khi bài còn là bản nháp / bị từ chối — nếu không, có thể đổi nội dung
      // bài đã duyệt/đã xuất bản mà không qua duyệt 2 tầng. Admin được thay ở mọi trạng thái (xử lý bài lỗi/hư hỏng).
      if (!mg.admin && !['DRAFT', 'REJECTED'].includes(lec.status)) {
        dropTemp();
        return res.status(409).json({
          error: 'Chỉ được thay tệp giáo án khi bài giảng ở trạng thái Bản nháp hoặc Bị từ chối',
          code: 'LECTURE_NOT_EDITABLE',
          status: lec.status,
        });
      }
      if (!isPdfFile(req.file.path)) {
        dropTemp();
        return res.status(400).json({ error: 'Tệp tải lên không phải PDF hợp lệ' });
      }

      await lectureCode.ensureSchema();
      const sha256 = await sha256File(req.file.path);
      const fileSize = fs.statSync(req.file.path).size;

      const now = new Date();
      const yyyymmdd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;

      const { getModuleUploadPath, MODULES, sanitizeFolderName } = require('./storage-helper');
      const folderName = `${sanitizeFolderName(lec.title || 'Bai_Giang')}_${lectureId}`;
      const { absPath: baseAbsPath, relPath: baseRelPath } = getModuleUploadPath(MODULES.LECTURES, now, folderName);

      const fileName = `${yyyymmdd}_LECTURE_${lectureId}_${sha256.slice(0, 8)}.pdf`;
      const relPath = `${baseRelPath}/${fileName}`;
      const absPath = path.join(baseAbsPath, fileName);

      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      moveFileSafe(req.file.path, absPath);
      movedAbs = relPath === lec.pdf_path ? null : absPath; // trùng tệp đang dùng thì không được xoá khi hoàn tác

      const clearUpdate = ((await updateReviewReady()) ? ', update_status = NULL, update_reject_reason = NULL, update_by = NULL' : '')
        + ((await delegatedReady()) ? ', validated_by = NULL, validated_at = NULL, validate_decision = NULL, validate_note = NULL' : '');
      await lectureCode.withCodeLock(async (tx) => {
        await assertNewFile(tx, req, lec.faculty_unit_id, lectureId, sha256);
        await new sql.Request(tx)
          .input('lid', sql.VarChar(50), lectureId)
          .input('p', sql.NVarChar(500), relPath)
          .input('n', sql.NVarChar(255), String(req.file.originalname || fileName).slice(0, 255))
          .input('s', sql.BigInt, fileSize)
          .input('h', sql.Char(64), sha256)
          .query(`
            UPDATE DIGITAL_LECTURE
            SET pdf_path = @p, pdf_name = @n, pdf_size = @s, pdf_sha256 = @h, package_sha256 = NULL,
                content_type = 'PDF', document_id = NULL, pending_scorm_path = NULL, scorm_entry_point = NULL${clearUpdate},
                updated_at = GETDATE()
            WHERE lecture_id = @lid
          `);
      });
      movedAbs = null; // đã ghi DB thành công → không cần hoàn tác

      // Thay tệp: xóa tệp cũ (nếu khác đường dẫn mới)
      if (lec.pdf_path && lec.pdf_path !== relPath) removeUploadFile(lec.pdf_path);
      // Bài chuyển từ gói ZIP sang PDF: dọn gói cũ và gói đang chờ duyệt
      finishReplacement({ lectureId, pendingPath: lec.pending_scorm_path, oldEntryPoint: lec.scorm_entry_point });

      res.json({
        success: true,
        has_pdf: true,
        pdf_name: req.file.originalname,
        pdf_size: fileSize,
        message: 'Đã lưu tệp giáo án PDF cho bài giảng'
      });
    } catch (e) {
      dropTemp();
      // Tên tệp theo mã băm: nạp lại đúng tệp đang dùng của bài thì không được xoá nó
      if (movedAbs && fs.existsSync(movedAbs)) { try { fs.unlinkSync(movedAbs); } catch { /* ignore */ } }
      if (e.duplicate) return res.status(409).json(e.duplicate);
      console.error('[PDF upload]', e);
      res.status(500).json({ error: e.message });
    }
  }

  // GET /api/lectures/:lectureId/pdf — phát tệp PDF giáo án (inline, không cho tải về)
  async function servePdf(req, res) {
    const lectureId = req.params.lectureId;
    try {
      const pool = await getPool();
      const lr = await pool.request()
        .input('lid', sql.VarChar(50), lectureId)
        .query(`SELECT lecture_id, status, security_level_id, author_id, pdf_path, pdf_name
                FROM DIGITAL_LECTURE WHERE lecture_id = @lid`);
      const lec = lr.recordset[0];
      if (!lec || !lec.pdf_path) return res.status(404).json({ error: 'Bài giảng chưa có tệp PDF' });

      const roles = req.user.roles || [];
      const isAdmin = roles.includes('ROL-01');
      const isAuthor = lec.author_id === req.user.user_id;
      const isReviewer = (req.user.permissions || []).includes('LECTURE_APPROVE');

      const isGuest = !req.user || !req.user.is_authenticated || req.user.user_id === 'GUEST' || req.user.user_id === 'ANONYMOUS';
      if (isGuest) {
        if (lec.status !== 'PUBLISHED' || lec.security_level_id !== 1) {
          return res.status(403).json({ error: 'Đại biểu chỉ được xem các bài giảng công khai đã xuất bản' });
        }
      } else {
        if (lec.status === 'DELETED' && !isAdmin) {
          return res.status(404).json({ error: 'Bài giảng không tồn tại' });
        }
        if (lec.status !== 'PUBLISHED' && !isAdmin && !isAuthor && !isReviewer) {
          return res.status(404).json({ error: 'Bài giảng chưa được xuất bản' });
        }
        if (lec.security_level_id > (req.user.clearance_level_id || 1)) {
          return res.status(403).json({ error: 'Không đủ cấp bảo mật' });
        }
      }

      // Cấp 3+: cần token vân tay đúng bài giảng, HOẶC đang là người giảng của một ca ONGOING
      // (mở ca đã bắt buộc token vân tay khớp lecture_id — xem POST /api/lectures/schedules).
      if (lec.security_level_id >= 3) {
        let ok = false;
        const fpToken = req.headers['x-fingerprint-token'] || req.query.fp;
        if (fpToken) {
          try {
            const decoded = require('jsonwebtoken').verify(String(fpToken), process.env.JWT_SECRET);
            ok = decoded.purpose === 'file_access'
              && decoded.file_id === lectureId
              && decoded.user_id === req.user.user_id
              && (lec.security_level_id < 4 || !!decoded.pin_verified);
          } catch { ok = false; }
        }
        if (!ok) {
          const ongoing = await pool.request()
            .input('lid', sql.VarChar(50), lectureId)
            .input('uid', sql.VarChar(50), req.user.user_id)
            .query(`SELECT TOP 1 1 AS x FROM TEACHING_SCHEDULE
                    WHERE lecture_id = @lid AND presenter_id = @uid AND status = 'ONGOING'`);
          ok = ongoing.recordset.length > 0;
        }
        if (!ok) {
          return res.status(403).json({
            error: 'Bài giảng Cấp 3+ yêu cầu xác thực vân tay hoặc đang trong ca giảng của bạn',
            require_fingerprint: true,
          });
        }
      }

      const abs = resolveUploadPath(lec.pdf_path);
      if (!abs || !abs.toLowerCase().endsWith('.pdf') || !fs.existsSync(abs)) {
        return res.status(404).json({ error: 'Tệp PDF không còn trên hệ thống lưu trữ' });
      }
      if (fs.lstatSync(abs).isSymbolicLink()) {
        return res.status(403).json({ error: 'Không thể truy cập tệp' });
      }

      if (typeof writeAccessLog === 'function') {
        writeAccessLog({
          userId: req.user.user_id,
          fileId: null, // ACCESS_LOG.file_id có FK sang DOCUMENT → không dùng cho bài giảng
          action: 'LECTURE_PDF_VIEW',
          ip: typeof getClientIp === 'function' ? getClientIp(req) : req.ip,
          note: `Xem PDF bài giảng ${lectureId}`,
        }).catch(() => {});
      }

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(lec.pdf_name || 'giao-an.pdf')}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      fs.createReadStream(abs).pipe(res);
    } catch (e) {
      console.error('[PDF serve]', e);
      if (!res.headersSent) res.status(500).json({ error: e.message });
    }
  }

  // ────────────────────────────────────────────────────────────────────
  // ROUTES
  // ────────────────────────────────────────────────────────────────────

  // Upload
  router.post('/:lectureId/scorm/upload',
    requireAuth, requirePermission('LECTURE_CREATE'),
    upload.single('file'), createUploadHandler('SCORM', 'scorm'));

  router.post('/:lectureId/html5/upload',
    requireAuth, requirePermission('LECTURE_CREATE'),
    upload.single('file'), createUploadHandler('HTML5', 'html5'));

  router.post('/:lectureId/pdf/upload',
    requireAuth, requirePermission('LECTURE_CREATE'),
    uploadPdf.single('file'), handlePdfUpload);

  const lectureContentReadGuard = (req, res, next) => {
    const isGuest = !req.user || !req.user.is_authenticated || req.user.user_id === 'GUEST' || req.user.user_id === 'ANONYMOUS';
    if (isGuest) {
      if (!req.user) {
        req.user = {
          user_id: 'GUEST',
          clearance_level_id: 1,
          roles: ['DELEGATE'],
          permissions: ['LECTURE_VIEW'],
          is_authenticated: false,
          is_guest: true,
        };
      }
      return next();
    }
    return requirePermission('LECTURE_VIEW')(req, res, next);
  };

  // Xem PDF giáo án (tách biệt khỏi /api/files của Dữ liệu số)
  router.get('/:lectureId/pdf',
    lectureContentReadGuard, servePdf);

  router.get('/:lectureId/content-ticket',
    lectureContentReadGuard, contentTicket);

  // Lấy danh sách các chế độ trình chiếu khả dụng trong gói học liệu (Demo, Tutorial, Practice, Test...)
  router.get('/:lectureId/modes', lectureContentReadGuard, async (req, res) => {
    const lectureId = req.params.lectureId;
    try {
      const pkg = await loadLecturePackage(lectureId, req, res, {
        requirePublished: true,
        contentTypes: ['SCORM', 'HTML5'],
      });
      if (!pkg) return;

      const modes = [];
      if (fs.existsSync(pkg.packageRoot)) {
        const rootFiles = fs.readdirSync(pkg.packageRoot);
        // Thứ tự chuẩn: Menu tổng hợp (Home) -> Minh họa -> Hướng dẫn -> Luyện tập -> Kiểm tra
        if (rootFiles.includes('index.html')) {
          modes.push({ id: 'index', title: 'Menu tổng hợp', file: 'index.html' });
        }
        if (rootFiles.includes('demo.html')) {
          modes.push({ id: 'demo', title: 'Minh họa', file: 'demo.html' });
        }
        if (rootFiles.includes('tutorial.html')) {
          modes.push({ id: 'tutorial', title: 'Hướng dẫn', file: 'tutorial.html' });
        }
        if (rootFiles.includes('practice.html')) {
          modes.push({ id: 'practice', title: 'Luyện tập', file: 'practice.html' });
        }
        if (rootFiles.includes('test.html')) {
          modes.push({ id: 'test', title: 'Kiểm tra', file: 'test.html' });
        }
      }

      res.json({
        lecture_id: lectureId,
        content_type: pkg.lecture.content_type,
        current_entry: path.basename(pkg.entryAbs),
        modes
      });
    } catch (e) {
      console.error('[lecture modes]', e);
      res.status(500).json({ error: e.message });
    }
  });

  return router;
};