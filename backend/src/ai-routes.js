// ============================================================
// ai-routes.js — AI Gateway Proxy + Smart SQL Fallback
// Permission checks + Clearance Enforcement + Audit Trail
// ============================================================

const express = require('express');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const { sql, getPool } = require('./db');
const { findBlockedCitations, unlockedLevelFromToken, effectiveClearance, applyViewScope } = require('./ai-guard');
const { authorityRequest, authorityReply } = require('./ai-boundary');
const { aiHeaders } = require('./ai-internal-key');
const { rerankCandidates, logStartup: logRerankerStartup } = require('./ai-reranker');
const { foldText, findDocCodes } = require('./doc-code');
const { parseDocQuestion, answerDocQuestion, answerBySemantic, refFromHistory, findRef, hoiVanBanNay, findDocuments } = require('./ai-article');
const { answerWholeDoc, askModel } = require('./ai-whole-doc');
const { answerByClauses, answerMoneyMissing, articleFromTree } = require('./ai-clause');
const { modelDocTruoc } = require('./ai-bo-luat');
const { answerStructured, traLoiNhacToi, gocHoiVeVanBan, goiTen } = require('./ai-tra-cuu');
const tier2Log = require('./ai-tier2-log');
const semantic = require('./ai-semantic');
const { parseSwitchQuestion, answerSignerList } = require('./ai-followup');
const { tachVe, ghepTraLoi, noiLichSu, chayMotVe, coVanBan } = require('./ai-tach-ve');
const { restoreDiacritics } = require('./ai-khoi-phuc-dau');
const { expandTypeAbbr } = require('./doc-code');
const { logChatTime, recordCall, logDrops } = require('./ai-timing');
const { NO_REASON } = require('./ai-fact-check');
const { kemNhacO } = require('./bang-markdown');
const chatLog = require('./ai-chat-log');
const msg = require('./ai-messages');
const pageQuality = require('./page-quality');
const aiSettings = require('./ai-settings');
const ocrSettings = require('./ocr-settings');
const { parseStatsQuestion, parseFollowList, queryStats, formatStats, extractKeywords, isNoAnswer,
  parseLookupQuestion, lookupDocs, formatLookup } = require('./ai-chat-helpers');

// ❌ ĐÃ XÓA fallback hardcode:
// const JWT_SECRET = process.env.JWT_SECRET || 'qk7-secret-key-change-in-production-2026';

const { replaceLine, overlayOnly, setCell, moveIntoCell } = require('./ocr-edit');
const soLoi = require('./ocr-so-loi');

module.exports = function createAIRoutes({ requirePermission, writeAccessLog, getClientIp, JWT_SECRET: passedSecret, ocrQueue, docViewGate, viewScope }) {
  // ✅ BẮT BUỘC truyền secret, fail-fast nếu thiếu
  if (!passedSecret || typeof passedSecret !== 'string' || passedSecret.length < 32) {
    throw new Error(
      '[FATAL] ai-routes: JWT_SECRET bắt buộc phải được truyền từ server.js và >= 32 ký tự. ' +
      'Không có fallback để tránh bypass biometric guard.'
    );
  }
  const effectiveJwtSecret = passedSecret;
  const router = express.Router();

  semantic.warmUp().catch(() => {}); // nạp sẵn model nhúng; Ollama tắt thì thôi
  setTimeout(() => { logRerankerStartup().catch(() => {}); }, 4000).unref(); // báo trạng thái reranker sau khi các dịch vụ kịp lên

  const AI_BASE = process.env.AI_SERVICE_URL || 'http://127.0.0.1:8001';
  const AI_HEALTH_TIMEOUT_MS = parseInt(process.env.AI_HEALTH_TIMEOUT_MS || '4000', 10);
  const AI_CHAT_TIMEOUT_MS = parseInt(process.env.AI_CHAT_TIMEOUT_MS || '150000', 10);
  const AI_STUDY_BOOK_TIMEOUT_MS = parseInt(process.env.AI_STUDY_BOOK_TIMEOUT_MS || '20000', 10);
  const AI_SYNC_TIMEOUT_MS = parseInt(process.env.AI_SYNC_TIMEOUT_MS || '300000', 10);
  // Tổng thời gian cho MỘT lượt hỏi, mọi đường trả lời dùng chung; quá thì trả kết quả tra cứu CSDL
  const AI_TOTAL_TIMEOUT_MS = parseInt(process.env.AI_TOTAL_TIMEOUT_MS || '210000', 10);
  const BOXCHAT_MIN_MS = 35000; // boxchat nhận hạn từ 30 giây, còn ít hơn thì không gọi
  const TIMEOUT_NOTE = 'Trợ lý AI chưa trả lời được lúc này vì quá thời gian cho phép; dưới đây chỉ là kết quả tra cứu trong cơ sở dữ liệu.';
  const FALLBACK_FOOTER = '(Trợ lý AI chưa trả lời được lúc này; trên đây là kết quả tra cứu trong cơ sở dữ liệu.)';

  // ✅ Trích xuất file_id từ JWT token vân tay (chỉ chấp nhận purpose='file_access')
  async function getBiometricTokenFileId(req) {
    const userId = req.user?.user_id;
    if (!userId) return null;
    const fpToken = req.headers['x-fingerprint-token'] || req.headers['X-Fingerprint-Token'] || req.body?.fingerprint_token;
    if (!fpToken) return null;
    try {
      const decoded = jwt.verify(fpToken, effectiveJwtSecret);
      if (decoded && decoded.user_id === userId && decoded.purpose === 'file_access') {
        return decoded.file_id || null;
      }
      if (decoded && decoded.purpose !== 'file_access') {
        console.warn(`[AI Security] getBiometricTokenFileId: token purpose='${decoded.purpose}' không hợp lệ (user=${userId})`);
      }
    } catch (e) {}
    return null;
  }

  // Kiểm tra xác thực sinh trắc học vân tay ZK9500 (Header Token hoặc ACCESS_LOG trong 5 phút)
  async function checkBiometricVerified(req, allowLogFallback = false, targetFileId = null) {
    const userId = req.user?.user_id;
    if (!userId) return false;

    const fpToken = req.headers['x-fingerprint-token'] || req.headers['X-Fingerprint-Token'] || req.body?.fingerprint_token;
    if (fpToken) {
      try {
        const decoded = jwt.verify(fpToken, effectiveJwtSecret);
        // ✅ BẮT BUỘC: chỉ chấp nhận token có purpose='file_access'
        if (decoded && decoded.user_id === userId && decoded.purpose === 'file_access') {
          if (targetFileId && decoded.file_id !== targetFileId) {
            console.warn(`[AI Security] Cảnh báo: User ${userId} dùng token của file ${decoded.file_id} để truy cập file ${targetFileId}`);
            return false;
          }
          return true;
        }
        if (decoded && decoded.purpose !== 'file_access') {
          console.warn(`[AI Security] checkBiometricVerified: token purpose='${decoded.purpose}' không hợp lệ (user=${userId})`);
        }
      } catch (tokenErr) {}
    }

    if (!allowLogFallback) {
      return false;
    }

    try {
      const pool = await getPool();
      const query = `
        SELECT TOP 1 log_id
        FROM ACCESS_LOG
        WHERE user_id = @userId
          AND action IN ('FINGERPRINT_OK', 'FINGERPRINT_VERIFY_OK')
          AND [timestamp] >= DATEADD(minute, -5, GETDATE())
        ORDER BY [timestamp] DESC
      `;
      const result = await pool.request()
        .input('userId', sql.VarChar(50), userId)
        .query(query);

      if (result.recordset && result.recordset.length > 0) {
        return true;
      }
    } catch (dbErr) {
      console.warn('[AI checkBiometricVerified] Lỗi tra cứu ACCESS_LOG:', dbErr.message);
    }

    return false;
  }

  // Cấp đã mở khoá cho chat chung (0 = chưa mở). Token do server cấp sau vân tay (cấp 3) hoặc vân tay + PIN (cấp 4-5),
  // không hết hạn theo giờ mà gắn với phiên đăng nhập (đăng xuất là mất; phiên cũ không có mã phiên thì hạn FINGERPRINT_TOKEN_EXPIRES_IN). Không bao giờ vượt cấp thật của tài khoản đang đăng nhập.
  function readUnlockedLevel(req, realClearance) {
    return unlockedLevelFromToken({ jwt, secret: effectiveJwtSecret, token: req.body?.unlock_token,
      userId: req.user?.user_id, realClearance, sessionId: req.user?.jti });
  }

  async function callAI(path, method = 'GET', body = null, timeoutMs = 3000, extraHeaders = {}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${AI_BASE}${path}`, {
        method,
        headers: aiHeaders({ 'Content-Type': 'application/json', ...extraHeaders }),
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const err = new Error(`AI service ${res.status}`);
        err.status = res.status;
        throw err;
      }
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  /** 'song' | 'ban' (có nghe cổng nhưng trả lời quá hạn) | 'chet'. Bận khác chết: bận thì vẫn gọi AI, câu hỏi chờ thêm chứ không mất câu trả lời. */
  async function boxchatState() {
    try {
      const body = await callAI('/ai/health', 'GET', null, AI_HEALTH_TIMEOUT_MS);
      return { state: body?.status === 'online' ? 'song' : 'chet', body };
    } catch (err) {
      if (err.name === 'AbortError') {
        console.warn(`[AI chat] Boxchat :8001 đang bận (kiểm tra sống/chết quá ${AI_HEALTH_TIMEOUT_MS} ms), vẫn gọi AI.`);
        return { state: 'ban', body: null };
      }
      console.warn('[AI chat] Boxchat :8001 không kết nối được:', err.message);
      return { state: 'chet', body: null };
    }
  }

  const logAudit = async (req, action, note, fileId = null) => {
    if (typeof writeAccessLog === 'function') {
      try {
        const ip = typeof getClientIp === 'function' ? getClientIp(req) : (req.ip || '127.0.0.1');
        await writeAccessLog({
          userId: req.user?.user_id || 'GUEST',
          fileId,
          action,
          ip,
          note: String(note).slice(0, 255),
        });
      } catch (logErr) {
        console.warn('[AI Audit Log Error]', logErr.message);
      }
    }
  };

  // ─── 1. HEALTH ───
  router.get('/health', async (req, res) => {
    const { state, body } = await boxchatState();
    if (state !== 'chet') {
      res.json({
        ...(body || { status: 'online', service: 'boxchat', busy: true, message: 'Trợ lý AI đang bận, câu trả lời có thể chậm hơn bình thường.' }),
        gateway_mode: 'active_microservice',
      });
    } else {
      res.json({
        status: 'offline',
        service: 'AI_BOXCHAT',
        gateway_mode: 'smart_sql_fallback',
        message: 'AI Service (:8001) đang offline, Gateway kích hoạt Smart SQL Fallback bảo mật.',
      });
    }
  });

  // Cấu hình máy chạy AI, hỏi chat AI rồi nhớ 5 phút
  let hardwareCache = { at: 0, value: null };
  async function aiHardware(refresh) {
    if (!refresh && hardwareCache.value && Date.now() - hardwareCache.at < 300000) return hardwareCache.value;
    try {
      const value = await callAI('/ai/hardware', 'GET', null, 8000);
      if (value && Array.isArray(value.models)) hardwareCache = { at: Date.now(), value };
    } catch (err) {
      console.warn('[Cài đặt AI] Chưa dò được cấu hình máy chạy AI:', err.message);
    }
    return hardwareCache.value;
  }

  // ─── Cài đặt AI: chỉ quản trị viên ───
  const adminOnly = (req, res, next) => ((req.user?.roles || []).includes('ROL-01')
    ? next()
    : res.status(403).json({ error: 'FORBIDDEN', message: 'Chỉ quản trị viên được xem và đổi cài đặt AI.' }));
  const settingsView = (settings, hardware) => ({
    settings,
    hardware,
    tier: hardware ? aiSettings.tierFor(hardware).label : null,
    effective: aiSettings.effective(settings, hardware),
    recommended: aiSettings.recommend(hardware),
    device_changed: aiSettings.deviceChanged(settings, hardware),
    models: (hardware?.models || []).filter((m) => !aiSettings.isEmbedding(m)),
    limits: aiSettings.LIMITS,
  });

  router.get('/settings', requirePermission('AI_QUERY'), adminOnly, async (req, res) => {
    res.json(settingsView(aiSettings.load(), await aiHardware(true)));
  });

  router.put('/settings', requirePermission('AI_QUERY'), adminOnly, async (req, res) => {
    try {
      // Không đọc được nội dung thì từ chối, đừng lưu mặc định rồi báo thành công
      if (!['auto', 'manual'].includes(req.body?.mode)) {
        return res.status(400).json({ error: 'INVALID_SETTINGS', message: 'Máy chủ không nhận được nội dung cài đặt, chưa lưu gì.' });
      }
      const hardware = await aiHardware(true);
      const wanted = aiSettings.sanitize(req.body);
      const installed = (hardware?.models || []).filter((m) => !aiSettings.isEmbedding(m));
      if (wanted.mode === 'manual' && wanted.model && !installed.includes(wanted.model)) {
        return res.status(400).json({ error: 'MODEL_NOT_INSTALLED', message: `Model "${wanted.model}" chưa được cài trên máy chạy AI.` });
      }
      // Dấu máy lấy từ máy đang chạy, không nhận từ trình duyệt
      const saved = aiSettings.save({ ...wanted, hardware_key: aiSettings.hardwareKey(hardware) });
      await logAudit(req, 'AI_SETTINGS', `Đổi cài đặt AI: ${JSON.stringify(saved)}`, null);
      res.json(settingsView(saved, hardware));
    } catch (err) {
      console.error('[PUT /api/ai/settings]', err);
      res.status(500).json({ error: 'Không lưu được cài đặt AI' });
    }
  });

  // ─── Cài đặt OCR (số tài liệu đọc cùng lúc, hạn đọc một trang). Dấu máy lấy từ OCR nâng cao, không nhận từ trình duyệt ───
  const OCR_NC_URL = () => String(process.env.OCR_NC_URL || 'http://127.0.0.1:8003').replace(/\/+$/, '');
  const ocrEngineCall = async (method, body) => {
    try {
      const resp = await fetch(`${OCR_NC_URL()}/api/cau-hinh`, {
        method, signal: AbortSignal.timeout(8000),
        ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
      });
      return resp.ok ? await resp.json() : null;
    } catch { return null; }
  };

  router.get('/ocr-settings', requirePermission('AI_SYNC'), adminOnly, async (req, res) => {
    res.json(ocrSettings.view(ocrSettings.load(), await ocrEngineCall('GET')));
  });

  router.put('/ocr-settings', requirePermission('AI_SYNC'), adminOnly, async (req, res) => {
    try {
      if (!['auto', 'manual'].includes(req.body?.mode)) {
        return res.status(400).json({ error: 'INVALID_SETTINGS', message: 'Máy chủ không nhận được nội dung cài đặt, chưa lưu gì.' });
      }
      const info = await ocrEngineCall('GET');
      const wanted = ocrSettings.sanitize(req.body);
      if (wanted.mode === 'manual') {
        if (!info) {
          return res.status(503).json({ error: 'OCR_ENGINE_DOWN', message: 'OCR nâng cao chưa chạy nên chưa biết cấu hình máy, chưa lưu cài đặt tay.' });
        }
        wanted.so_bo_doc = Math.min(wanted.so_bo_doc, info.toi_da);
      }
      const saved = ocrSettings.save({ ...wanted, hardware_key: info?.dau_may || '' });
      ocrSettings.resetCache();
      // Báo OCR nâng cao đọc lại cài đặt. Chưa chạy được thì lần khởi động sau tự đọc tệp.
      const applied = info ? await ocrEngineCall('POST', {}) : null;
      await logAudit(req, 'OCR_SETTINGS', `Đổi cài đặt OCR: ${JSON.stringify({ ...saved, hardware_key: undefined })}`, null);
      const fresh = (await ocrEngineCall('GET')) || info;
      res.json({ ...ocrSettings.view(saved, fresh), applying: Boolean(applied?.doi) });
    } catch (err) {
      console.error('[PUT /api/ai/ocr-settings]', err);
      res.status(500).json({ error: 'Không lưu được cài đặt OCR' });
    }
  });

  // ─── 2. CHAT (with Smart SQL Fallback & Audit Trail & Biometric Guard) ───
  // Câu nhiều vế gọi lại chính hàm này cho từng vế (req.laVe): mỗi vế qua đủ bước kiểm quyền, cấp mật và mọi đường trả lời
  const handleChat = async (req, res) => {
    try {
      const { file_id } = req.body;
      let { query } = req.body;
      if (!query || !query.trim()) return res.status(400).json({ error: 'Thiếu câu hỏi' });

      const real_clearance = req.user.clearance_level_id || 1;
      // Chat chung chỉ tìm tài liệu cấp 1-2. Cấp 3-5 ẩn hẳn (không tiêu đề, không số lượng) cho tới khi người dùng
      // mở khoá bằng vân tay (cấp 3) hoặc vân tay + PIN (cấp 4-5). Hỏi trong một tài liệu cụ thể (file_id) giữ cách cũ.
      const unlocked_level = file_id ? 0 : readUnlockedLevel(req, real_clearance);
      const user_clearance = effectiveClearance({ realClearance: real_clearance, unlockedLevel: unlocked_level, hasFileId: Boolean(file_id) });
      // Giữ mạch văn bản đang hỏi cần nhiều lượt hơn; model chỉ nhận 6 lượt gần nhất
      const history = Array.isArray(req.body.history) ? req.body.history.slice(-20) : [];
      if (!req.laVe) {
        logChatTime(res, user_clearance);
        chatLog.attach(req, res, { effectiveClearance: user_clearance, fileId: file_id });
      }
      // Câu nhiều vế: các vế thừa hưởng hạn của lượt gốc (req con kế thừa req)
      if (!req.deadline) { req.startedAt = Date.now(); req.deadline = req.startedAt + AI_TOTAL_TIMEOUT_MS; }
      const llmFor = async () => {
        const llm = aiSettings.effective(aiSettings.load(), await aiHardware());
        // Quản trị đặt hạn model dài hơn (máy chậm) thì hạn tổng dài theo
        if (llm?.timeout_s) req.deadline = Math.max(req.deadline, req.startedAt + (llm.timeout_s + 30) * 1000);
        return { ...llm, deadline: req.deadline, onTimeout: () => { req.aiTimedOut = true; } };
      };
      // Model quá giờ và phải lùi về tra cứu CSDL: nói rõ để người hỏi không tưởng đó là câu trả lời của AI.
      // Gắn TRƯỚC bộ lọc quyền xem để bộ lọc xét câu trả lời gốc.
      const sendRaw = res.json.bind(res);
      res.json = (body) => {
        if (!req.aiTimedOut || !req.inFallback || typeof body?.answer !== 'string' || body.retrieval_mode === 'view_locked') return sendRaw(body);
        // Chỉ giữ một dòng báo: bỏ dòng cuối của nhánh tra cứu, giữ dòng nói rõ là quá giờ
        const [head, ...rest] = body.answer.replace(FALLBACK_FOOTER, '').trimEnd().split('\n');
        return sendRaw({ ...body, answer: [head, TIMEOUT_NOTE, ...rest].join('\n'), synthesis_mode: 'ai_timeout' });
      };
      // Đường nào trích nguyên văn hàng bảng còn ô đọc không được cũng phải nhắc đối chiếu
      const sendNoted = res.json.bind(res);
      res.json = (body) => sendNoted(typeof body?.answer === 'string'
        ? { ...body, answer: kemNhacO(body.answer, (body.citations || []).map((c) => c.page)) } : body);
      // Quyền xem văn bản đang bị khoá: lọc MỌI câu trả lời ở một chỗ (mọi đường đều trả qua res.json). Gắn sau nhật ký để nhật ký ghi đúng câu đã lọc.
      const scope = viewScope ? await viewScope(req.user) : null;
      if (scope) {
        const send = res.json.bind(res);
        res.json = (body) => {
          const shown = applyViewScope({ body, scope, contextFiles: req.chatContextFiles, isNoAnswer });
          if (shown !== body) logAudit(req, 'AI_ANSWER_BLOCKED', 'Bỏ câu trả lời AI: quyền xem văn bản đang khoá, chưa được duyệt', file_id || null);
          return send(shown);
        };
      }

      let user_name = req.user.full_name || '';
      let user_position = req.user.position || '';
      let user_rank = req.user.rank || '';

      try {
        const pool = await getPool();
        query = await restoreDiacritics(pool, query); // gõ không dấu: khôi phục dấu trước mọi bước tìm; nhật ký vẫn giữ câu gốc
        const uRes = await pool.request()
          .input('uid', sql.VarChar(50), req.user.user_id)
          .query('SELECT full_name, [rank] AS rank_name, [position] FROM [USER] WHERE user_id = @uid');
        if (uRes.recordset && uRes.recordset.length > 0) {
          user_name = uRes.recordset[0].full_name || user_name;
          user_position = uRes.recordset[0].position || user_position;
          user_rank = uRes.recordset[0].rank_name || user_rank;
        }
      } catch (uErr) {
        console.warn('[AI user info lookup error]:', uErr.message);
      }
      query = expandTypeAbbr(query); // sau bước khôi phục dấu, vì bước đó bỏ qua câu đã có chữ mang dấu

      let salutation = 'Báo cáo đồng chí.';
      if (user_name && user_position) {
        salutation = `Báo cáo Đồng chí ${user_name} - ${user_position}.`;
      } else if (user_name) {
        salutation = `Báo cáo Đồng chí ${user_name}.`;
      }

      // Kiểm tra xác thực sinh trắc học vân tay ZK9500
      const biometric_verified = await checkBiometricVerified(req, false, file_id);
      // Lấy file_id thực sự của token để xử lý đúng trường hợp chat chung
      const tokenFileId = biometric_verified ? await getBiometricTokenFileId(req) : null;

      // Helper quyết định xem có được tin tưởng biometric cho citation này không
      const isBiometricTrustedForDoc = (d) => {
        // Đã mở khoá cấp cho chat chung: tài liệu có cấp trong phạm vi đã mở thì không cần quét lại
        const docLevel = Number(d.security_level_id);
        if (!file_id && unlocked_level >= 3 && docLevel >= 1 && docLevel <= unlocked_level) return true;
        if (!biometric_verified) return false;
        if (file_id) {
          return String(d.file_id) === String(file_id);
        }
        if (tokenFileId) {
          return String(d.file_id) === String(tokenFileId);
        }
        return false;
      };

      if (!req.laVe) await logAudit(
        req,
        'AI_QUERY',
        `Hỏi AI: ${query.slice(0, 80)} (Cấp ${user_clearance}, Bio: ${biometric_verified ? 'OK' : 'NO'}, tokenFile: ${tokenFileId || 'none'})`,
        file_id || null
      );

      // Ranh giới thẩm quyền: AI chỉ tra cứu và giải thích; nhờ AI phê duyệt/ký/xoá… thì nói rõ AI không làm
      const authority = authorityRequest(query);
      if (authority) {
        const { found, ...body } = authorityReply(authority, salutation);
        return res.json({
          ...body,
          retrieval_mode: 'boundary',
          synthesis_mode: 'boundary_authority',
          reasoning: { mem: `[Ranh giới thẩm quyền] Cấp quyền ${user_clearance}`, think: 'Câu hỏi nhờ AI tự thực hiện một thao tác; AI chỉ tra cứu và giải thích.', tool_call: 'Không gọi công cụ nào.' },
        });
      }

      // Hỏi đích danh số hiệu của văn bản ĐỦ quyền hạn nhưng chưa mở khoá: nói rõ cần mở khoá (không lẫn với "không có")
      {
        const lockedNotice = await msg.lockedDocNotice({ pool: await getPool(), sql, query, salutation, realClearance: real_clearance, effective: user_clearance, fileId: file_id }).catch(() => null);
        if (lockedNotice) {
          return res.json({
            answer: lockedNotice.answer, citations: [], requires_biometric: false,
            retrieval_mode: 'sql_locked', synthesis_mode: 'needs_unlock',
          });
        }
      }

      // Bộ luật mới: câu hỏi nội dung về một văn bản cho model đọc trước, trước mọi đường trả thẳng và trước khi tách vế
      // (model đọc cả văn bản thì trả được câu nhiều ý một lượt, tách ra dễ mất chủ ngữ). Không được thì đi tiếp như cũ.
      const daDocTruoc = modelDocTruoc(query);
      if (daDocTruoc) {
        try {
          const llm = await llmFor();
          const doc = await answerByClauses({ pool: await getPool(), sql, clearance: user_clearance, fileId: file_id || null, salutation, isUnlocked: isBiometricTrustedForDoc,
            query, history, llm, ask: askModel, onTrace: logDrops, embed: semantic.embedCached, rerankFn: rerankCandidates, onMiss: (m) => tier2Log.record({ ...m, query }) });
          if (doc) {
            const { found, how, ...body } = doc;
            const coverage = await pageQuality.noticeFor({ pool: await getPool(), sql }, body.citations.map((c) => c.file_id));
            if (coverage) body.answer = `${body.answer}\n\n${coverage}`;
            return res.json({
              ...body, retrieval_mode: 'sql_clause', synthesis_mode: 'ai_clause',
              reasoning: { mem: `[Model đọc trước] Cấp quyền ${user_clearance}`, think: 'Model đọc các đoạn của văn bản rồi trả lời.', tool_call: '[SQL Server] DOCUMENT_SENTENCE.' },
            });
          }
        } catch (firstErr) {
          console.warn('[AI chat] Model đọc trước lỗi, đi tiếp đường cũ:', firstErr.message);
        }
      }

      const nhieuVe = req.laVe || process.env.AI_TACH_VE === '0' ? null : tachVe(query);
      if (nhieuVe) {
        const ketQua = []; let lichSu = history;
        for (const ve of nhieuVe.ve) {
          const r = await chayMotVe(handleChat, req, { ...req.body, query: ve.hoi, history: file_id || coVanBan(ve.hoi) ? history : lichSu });
          if (r.status === 401 || r.status === 403) return res.status(r.status).json(r.body); // thiếu quyền xem: chặn cả câu như câu một vế
          ketQua.push(r.status === 200 ? r.body : null);
          lichSu = noiLichSu(lichSu, ve, r.status === 200 ? r.body : null);
        }
        return res.json({
          ...ghepTraLoi({ ...nhieuVe, ketQua, salutation }),
          retrieval_mode: 'nhieu_ve', synthesis_mode: 'nhieu_ve',
          reasoning: { mem: `[Câu nhiều vế] Cấp quyền ${user_clearance}`, think: `Tách thành ${nhieuVe.ve.length} câu, trả lời riêng từng câu rồi ghép.`, tool_call: ketQua.map((r) => r?.retrieval_mode || r?.synthesis_mode || '-').join(' | ') },
        });
      }

      // Câu có đáp án chắc chắn từ CSDL: hội thoại, đếm Điều/khoản, Điều không tồn tại, nhiều số hiệu
      try {
        const pool = await getPool();
        const base = { pool, sql, clearance: user_clearance, isUnlocked: isBiometricTrustedForDoc };
        const st = await answerStructured({
          ...base, query, history, fileId: file_id || null, salutation,
          findRef, refFromHistory, findDocuments, articleFromTree,
          answerOne: async (q, fid) => {
            const llm = await llmFor();
            return answerByClauses({ ...base, query: q, history: [], fileId: fid, salutation: '', llm, ask: askModel,
              embed: semantic.embedCached, rerankFn: rerankCandidates, onTrace: logDrops });
          },
        });
        if (st) {
          const { how, ...body } = st;
          return res.json({
            ...body, retrieval_mode: 'sql_structured', synthesis_mode: how,
            reasoning: { mem: `[Tra cứu có cấu trúc] Cấp quyền ${user_clearance}`, think: 'Câu hỏi có đáp án lấy chắc chắn từ cây điều khoản.', tool_call: '[SQL Server] DOCUMENT_CLAUSE.' },
          });
        }
      } catch (stErr) {
        console.warn('[AI chat] Tra cứu có cấu trúc lỗi, đi tiếp đường cũ:', stErr.message);
      }

      // Tài liệu theo người ký, "xem thêm", "tiêu đề của từng tài liệu"
      if (!file_id) {
        const list = await answerSignerList({ pool: await getPool(), sql, query, history, clearance: user_clearance,
          salutation, isUnlocked: isBiometricTrustedForDoc });
        if (list) {
          return res.json({
            ...list,
            retrieval_mode: 'sql_signer',
            synthesis_mode: 'sql_signer',
            reasoning: {
              mem: `[Danh sách SQL] Cấp quyền ${user_clearance}`,
              think: 'Câu hỏi liệt kê theo người ký nên lấy trực tiếp từ cơ sở dữ liệu.',
              tool_call: '[SQL Server] Lọc theo người ký với security_level_id <= cấp quyền của người hỏi.',
            },
          });
        }
      }

      // Câu hỏi đếm/liệt kê tài liệu: model không đếm được, lấy thẳng từ CSDL theo đúng cấp mật
      const stats = file_id ? null : parseStatsQuestion(query) || parseFollowList(query, history);
      if (stats) {
        const modules = stats.module ? [stats.module] : ['vanban', 'sach'];
        const results = await queryStats({ pool: await getPool(), sql, parsed: stats, clearance: user_clearance, modules });
        return res.json({
          answer: formatStats({ parsed: stats, results, salutation }),
          citations: [],
          requires_biometric: false,
          retrieval_mode: 'sql_stats',
          synthesis_mode: 'sql_stats',
          reasoning: {
            mem: `[Thống kê SQL] Cấp quyền ${user_clearance}`,
            think: 'Câu hỏi đếm/liệt kê tài liệu nên lấy số liệu trực tiếp từ cơ sở dữ liệu.',
            tool_call: '[SQL Server] Đếm với security_level_id <= cấp quyền của người hỏi.',
          },
        });
      }

      // Câu hỏi về một văn bản: trích thẳng từ CSDL, không cần model sinh chữ
      const sendDoc = async (reply, think) => {
        const { found, ...body } = reply;
        res.json({
          ...body,
          retrieval_mode: 'sql_article',
          synthesis_mode: 'sql_article',
          reasoning: { mem: `[Trích văn bản] Cấp quyền ${user_clearance}`, think, tool_call: '[SQL Server] Lấy đúng đoạn trong toàn văn đã đọc.' },
        });
      };
      const asker = { sql, clearance: user_clearance, fileId: file_id || null, salutation, isUnlocked: isBiometricTrustedForDoc };

      // Tài liệu ngắn: model đọc cả tài liệu. Lỗi hoặc không hợp thì trả null, đi tiếp đường cũ
      const sendWholeDoc = async () => {
        let reply = null;
        try {
          const llm = await llmFor();
          reply = await answerWholeDoc({ ...asker, pool: await getPool(), query, history, llm });
        } catch (wholeErr) {
          console.warn('[AI chat] Đọc cả tài liệu lỗi:', wholeErr.message);
        }
        if (!reply) return false;
        const { found, ...body } = reply;
        res.json({
          ...body,
          retrieval_mode: 'sql_whole_doc',
          synthesis_mode: 'ai_whole_doc',
          reasoning: { mem: `[Cả tài liệu] Cấp quyền ${user_clearance}`, think: 'Tài liệu ngắn nên để model đọc toàn văn.', tool_call: '[SQL Server] Lấy toàn bộ trang đã đọc.' },
        });
        return true;
      };

      // Hỏi số tiền (mức phạt, lệ phí…) mà văn bản không có số tiền nào: nói rõ là không nêu, không đưa một Điều gần nghĩa
      try {
        const noMoney = await answerMoneyMissing({ ...asker, pool: await getPool(), query, history });
        if (noMoney) return await sendDoc(noMoney, 'Văn bản không có số tiền nào nên nói rõ là không nêu.');
      } catch (moneyErr) {
        console.warn('[AI chat] Kiểm tra câu hỏi số tiền lỗi:', moneyErr.message);
      }
      // "Điều N", ngày ban hành, người ký, các điều; không nêu tên thì dùng văn bản nhắc ở câu trước
      // "vậy tài liệu xyz?" thì hỏi lại câu trước cho xyz
      const docQuestion = (file_id ? null : parseSwitchQuestion(query, history)) || parseDocQuestion(query);
      if (docQuestion) {
        if (!docQuestion.ref && !file_id) docQuestion.ref = refFromHistory(history);
        // Hỏi nội dung ("nói về gì", "điểm quan trọng"): tên văn bản chưa đủ, cho model đọc cả tài liệu
        // Riêng "<số hiệu> là gì" thì tên văn bản là câu trả lời đúng
        const asksTitle = findRef(` ${query.toLowerCase()} `).ref && /là (về )?(văn bản |tài liệu )?(cái |việc )?gì\s*\??\s*$/iu.test(query.normalize('NFC'));
        if (docQuestion.kind === 'about' && !asksTitle && await sendWholeDoc()) return;
        const reply = await answerDocQuestion({ ...asker, pool: await getPool(), parsed: docQuestion });
        // Số hiệu đầy đủ không có trong kho: xem văn bản khác có dẫn tới không
        if (reply && !reply.found && !reply.citations.length && goiTen(docQuestion.ref) && !file_id) {
          const nhac = await traLoiNhacToi({ ...asker, pool: await getPool(), goc: goiTen(docQuestion.ref), query });
          if (nhac) { const { how, ...body } = nhac; return await sendDoc(body, 'Số hiệu không có trong kho nên trích các câu của văn bản khác nhắc tới nó.'); }
        }
        if (reply) return await sendDoc(reply, 'Câu hỏi chỉ đích danh văn bản nên trích nguyên văn, không để model viết lại.');
      }
      // "Công ty áp dụng nghị định 52/2025, nghị định này có hiệu lực từ ngày nào": văn bản không có trong kho thì trích chỗ nhắc tới nó
      const gocNgoaiKho = file_id ? null : gocHoiVeVanBan(query);
      if (gocNgoaiKho) {
        try {
          const pool = await getPool();
          const trongKho = await findDocuments({ ...asker, pool, ref: findRef(` ${query.normalize('NFC').toLowerCase()} `).ref, fileId: null });
          const nhac = trongKho.length ? null : await traLoiNhacToi({ ...asker, pool, goc: gocNgoaiKho, query });
          if (nhac) { const { how, ...body } = nhac; return await sendDoc(body, 'Văn bản được hỏi không có trong kho nên trích các câu của văn bản khác nhắc tới nó.'); }
        } catch (nhacErr) {
          console.warn('[AI chat] Tìm chỗ nhắc tới văn bản lỗi:', nhacErr.message);
        }
      }

      // Câu hỏi tự do về văn bản đã biết: hiểu theo nghĩa. Ollama lỗi thì đi tiếp đường cũ
      const trySemantic = async (intentOnly) => {
        try {
          return await answerBySemantic({ ...asker, pool: await getPool(), query, history, semantic, intentOnly,
            onMiss: null });
        } catch (semErr) {
          console.warn('[AI chat] Tìm theo nghĩa lỗi:', semErr.message);
          return null;
        }
      };
      const think = 'Chọn đoạn sát nghĩa câu hỏi nhất trong văn bản đang nói tới.';

      // "Thông tư này có hiệu lực từ ngày nào?" mà chưa mở văn bản nào, câu trước cũng không nhắc: hỏi lại, đoán thì dễ trả lời theo văn bản khác
      if (!file_id && hoiVanBanNay(query) && !refFromHistory(history)) {
        return res.json({
          answer: `${salutation}\nĐồng chí đang hỏi văn bản nào? Đồng chí nêu số hiệu trong câu hỏi (ví dụ "Thông tư 137 có hiệu lực từ ngày nào"), hoặc mở văn bản đó rồi hỏi trong khung chat của văn bản.`,
          citations: [], requires_biometric: false, retrieval_mode: 'hoi_lai', synthesis_mode: 'hoi_lai',
          reasoning: { mem: `[Hỏi lại] Cấp quyền ${user_clearance}`, think: 'Câu hỏi nói "văn bản này" nhưng chưa rõ là văn bản nào.', tool_call: 'Không gọi công cụ nào.' },
        });
      }

      // Câu tra cứu tên người / từ khoá: chỉ đưa ra văn bản thật sự chứa cụm từ đó, không cần model
      const lookup = file_id ? null : parseLookupQuestion(query);
      if (lookup) {
        const found = await lookupDocs({ pool: await getPool(), sql, term: lookup.term, clearance: user_clearance });
        // "người đặt bút là ai" nhìn giống tra tên: không văn bản nào chứa cụm đó thì xét theo văn bản đang nói tới
        const about = found.items.length ? null : await trySemantic(true);
        if (about) return await sendDoc(about, think);
        if (found.items.length || lookup.strict) {
          const citations = found.items.map((d) => {
            const blocked = d.security_level_id >= 3 && !isBiometricTrustedForDoc(d);
            return {
              file_id: d.file_id,
              document_code: d.document_code || d.file_id,
              title: d.title,
              page: blocked ? 1 : (d.pages[0] || 1),
              security_level_name: `Cấp ${d.security_level_id}`,
              snippet: blocked ? '[Nội dung Mật - Yêu cầu xác thực vân tay ZK9500 để xem chi tiết]' : d.snippet,
              requires_biometric: blocked,
            };
          });
          return res.json({
            answer: formatLookup({ ...found, term: lookup.term, salutation, isUnlocked: isBiometricTrustedForDoc }),
            citations,
            requires_biometric: citations.some((c) => c.requires_biometric),
            retrieval_mode: 'sql_lookup',
            synthesis_mode: 'sql_lookup',
            reasoning: {
              mem: `[Tra cứu SQL] Cấp quyền ${user_clearance}`,
              think: 'Câu hỏi tra cứu tên/từ khoá nên chỉ lấy văn bản có chứa đúng cụm từ.',
              tool_call: '[SQL Server] Tìm trong số hiệu, tên, trích yếu, người ký và chữ trong trang.',
            },
          });
        }
      }

      // Câu hỏi về thông tin có sẵn của văn bản (ngày, người ký, số hiệu, nơi ban hành, số căn cứ…): trả thẳng từ CSDL,
      // nhanh và không bịa. Chỉ nhận khi tìm thấy thật; "chưa thấy" thì để model đọc cả tài liệu xét tiếp.
      const byIntent = await trySemantic(true);
      if (byIntent && byIntent.found) return await sendDoc(byIntent, think);

      // Câu hỏi mở về một văn bản đã có cây điều khoản: chọn các câu có mã, model chỉ tóm tắt và gắn mã, mã kiểm lại từng dòng
      try {
        // Bộ luật mới đã hỏi model theo đường này ở trên mà chưa được: không hỏi lại y hệt
        const llm = daDocTruoc ? null : await llmFor();
        const byClause = daDocTruoc ? null : await answerByClauses({ ...asker, pool: await getPool(), query, history, llm, ask: askModel, onTrace: logDrops, embed: semantic.embedCached, rerankFn: rerankCandidates, onMiss: (m) => tier2Log.record({ ...m, query }) });
        if (byClause) {
          const { found, how, ...clauseBody } = byClause;
          // Nhãn mức chắc chắn lấy từ chất lượng trang đã lưu: thiếu trang khác với đủ trang nhưng vài trang cần kiểm
          const coverage = await pageQuality.noticeFor({ pool: await getPool(), sql }, clauseBody.citations.map((c) => c.file_id));
          if (coverage) clauseBody.answer = `${clauseBody.answer}\n\n${coverage}`;
          return res.json({
            ...clauseBody,
            retrieval_mode: 'sql_clause',
            synthesis_mode: how === 'model' ? 'ai_clause' : 'sql_clause',
            reasoning: { mem: `[Câu có mã] Cấp quyền ${user_clearance}`, think: 'Chọn các câu liên quan trong văn bản, model chỉ tóm tắt và gắn mã câu, mã kiểm lại.', tool_call: '[SQL Server] DOCUMENT_SENTENCE / DOCUMENT_CLAUSE.' },
          });
        }
      } catch (clauseErr) {
        console.warn('[AI chat] Đọc câu có mã lỗi:', clauseErr.message);
      }

      if (await sendWholeDoc()) return;

      const bySense = await trySemantic(false);
      if (bySense) return await sendDoc(bySense, think);

      // Bước 1: Boxchat :8001 còn sống không (chỉ bỏ qua AI khi không kết nối được)
      const isMicroserviceAlive = (await boxchatState()).state !== 'chet';

      // Thông số model theo màn hình Cài đặt AI; thời hạn chờ phải dài hơn hạn của model
      const llm = isMicroserviceAlive ? aiSettings.effective(aiSettings.load(), await aiHardware()) : null;
      if (llm?.timeout_s) req.deadline = Math.max(req.deadline, req.startedAt + (llm.timeout_s + 30) * 1000);
      const timeLeft = req.deadline - Date.now();
      const chatTimeoutMs = Math.min(timeLeft, Math.max(AI_CHAT_TIMEOUT_MS, llm?.timeout_s ? (llm.timeout_s + 60) * 1000 : 0));
      // Hạn của model bên boxchat không được dài hơn thời gian còn lại
      if (llm?.timeout_s) llm.timeout_s = Math.max(30, Math.min(llm.timeout_s, Math.floor(timeLeft / 1000) - 5));

      // Bước 2: Nếu :8001 còn sống, thử gọi LLM. Hạn chờ phải dài hơn hạn của boxchat (OLLAMA_TIMEOUT 70s) cộng phần tìm đoạn
      let aiRes = null;
      if (isMicroserviceAlive && timeLeft < BOXCHAT_MIN_MS) {
        req.aiTimedOut = true;
      } else if (isMicroserviceAlive) {
        const boxStart = Date.now();
        try {
          aiRes = await callAI('/ai/chat', 'POST', {
            query: query.trim(),
            user_id: req.user.user_id,
            user_name,
            user_position,
            user_rank,
            user_clearance,
            file_id: file_id || null,
            // Lịch sử do trình duyệt gửi nên câu "trợ lý đã trả lời" có thể bị dựng giả: chỉ đưa cho model câu người hỏi
            history: history.filter((h) => h?.role === 'user').slice(-6),
            // Chat chung đã mở khoá: kho AI chỉ nhận tài liệu ≤ cấp hiệu lực (user_clearance) nên có thể hiện nội dung đã mở
            biometric_verified: biometric_verified || (!file_id && unlocked_level >= 3),
            ...(llm ? { llm } : {}),
          }, chatTimeoutMs);
          recordCall('boxchat', boxStart);
        } catch (chatErr) {
          recordCall('boxchat', boxStart, null, chatErr.name);
          if (chatErr.name === 'AbortError') {
            console.warn(`[AI chat] Quá thời gian chờ phản hồi LLM (${Math.round(chatTimeoutMs / 1000)}s), lùi về tra cứu CSDL.`);
            req.aiTimedOut = true;
          }
          console.warn('[AI chat] Microservice :8001 lỗi thực thi hoặc ngắt kết nối:', chatErr.message);
        }
      } else {
        console.warn('[AI chat] Microservice :8001 offline/5xx, kích hoạt Smart SQL Fallback an toàn.');
      }

      if (aiRes) {
        // Kiểm quyền trên cả đoạn đã đưa cho model dù không được trích dẫn; danh sách này không gửi ra trình duyệt
        const contextSources = (Array.isArray(aiRes.context_sources) ? aiRes.context_sources : []).map((id) => ({ file_id: id }));
        req.chatContextFiles = contextSources.map((c) => c.file_id);
        delete aiRes.context_sources;
        // Kho AI báo văn bản không nêu lý do: dùng câu cố định, không kèm trích dẫn
        if (String(aiRes.answer || '').includes(NO_REASON)) Object.assign(aiRes, { answer: `${salutation}\n${msg.NO_REASON_TEXT}`, citations: [] });
        // Máy bận có thể làm câu kiểm tra quyền quá hạn: thử lại một lần, vẫn lỗi thì không hiển thị câu trả lời
        let blocked = null;
        for (let attempt = 1; attempt <= 2 && !blocked; attempt++) {
          try {
            blocked = await findBlockedCitations({
              pool: await getPool(), sql, citations: [...(aiRes.citations || []), ...contextSources], clearance: user_clearance, isBiometricTrustedForDoc,
            });
          } catch (checkErr) {
            console.warn(`[AI chat] Kiểm tra quyền trích dẫn lỗi (lần ${attempt}):`, checkErr.message);
            if (attempt === 1) await new Promise((resolve) => setTimeout(resolve, 1500));
          }
        }
        if (!blocked) {
          await logAudit(req, 'AI_ANSWER_BLOCKED', 'Bỏ câu trả lời AI: chưa kiểm tra được quyền (CSDL bận)', file_id || null);
          return res.json({
            answer: `${salutation}\nHệ thống đang bận nên chưa kiểm tra được quyền xem của câu trả lời. Đồng chí vui lòng hỏi lại sau ít phút.`,
            citations: [],
            requires_biometric: false,
            retrieval_mode: 'verify_failed',
            synthesis_mode: 'verify_failed',
          });
        }
        if (blocked.length === 0) {
          // Trả lời "không có" thì không kèm trích dẫn (trừ khi đang chờ quét vân tay)
          if (!aiRes.requires_biometric && isNoAnswer(aiRes.answer)) {
            return res.json({ ...aiRes, answer: msg.noData(salutation), citations: [] });
          }
          return res.json(aiRes);
        }
        const detail = blocked.map((b) => `${b.file_id}:${b.reason}`).join(', ');
        console.warn('[AI chat] Bỏ câu trả lời AI vì trích dẫn không khớp CSDL:', detail);
        await logAudit(req, 'AI_ANSWER_BLOCKED', `Bỏ câu trả lời AI: ${detail}`, file_id || null);
      }

      // 3. SMART SQL FALLBACK
      req.inFallback = true;
      if (req.aiTimedOut) logAudit(req, 'AI_TIMEOUT', 'Chat AI quá thời gian, trả kết quả tra cứu CSDL', file_id || null);
      const pool = await getPool();

      // Tra cứu theo từ khoá, không đem cả câu hỏi đi so khớp
      const codeInQuery = findDocCodes(query)[0];
      const keywords = extractKeywords(query);
      const likeText = (v) => `%${String(v).replace(/[\\%_[]/g, '\\$&')}%`;
      // Câu không nêu số hiệu mà lượt trước đang nói về một văn bản: chỉ tìm trong văn bản đó, không lục cả kho
      // (trừ khi người hỏi nói rõ "tất cả/các văn bản"). Sách thư viện và bài giảng chỉ tính khi câu hỏi nhắc tới chúng.
      let scopedDocs = [];
      if (!file_id && !codeInQuery && !/(tất cả|toàn bộ|mọi|các) (văn bản|tài liệu)/iu.test(query)) {
        const histRef = refFromHistory(history);
        if (histRef) {
          try { scopedDocs = (await findDocuments({ pool, sql, ref: histRef, clearance: user_clearance })).slice(0, 5); }
          catch (scopeErr) { console.warn('[AI chat] SQL dự phòng: tìm văn bản đang nói tới lỗi:', scopeErr.message); }
        }
      }
      const asksBooks = /sách|thư viện|bài giảng|giáo trình/iu.test(query.replace(/(ngân|chính) sách/giu, ' '));  // "ngân sách", "chính sách" không phải hỏi về sách
      const searchDocs = async (terms) => {
        const request = pool.request().input('clr', sql.Int, user_clearance);
        let where = 'd.deleted_at IS NULL AND d.security_level_id <= @clr';
        let pageColumn = '1';
        if (!asksBooks) {
          where += ` AND d.file_id NOT LIKE 'DOC-LEC-%' AND d.file_id NOT LIKE 'LIB-%'
            AND NOT EXISTS (SELECT 1 FROM LIBRARY_ITEM li WHERE li.file_id = d.file_id)`;
        }
        if (scopedDocs.length) {
          where += ` AND d.file_id IN (${scopedDocs.map((_, i) => `@sc${i}`).join(',')})`;
          scopedDocs.forEach((d, i) => request.input(`sc${i}`, sql.VarChar(50), d.file_id));
        }
        if (file_id) {
          where += ' AND d.file_id = @fid';
          request.input('fid', sql.VarChar(50), file_id);
        } else {
          const inMeta = [];
          const inPages = [];
          terms.forEach((term, i) => {
            request.input(`q${i}`, sql.NVarChar(500), likeText(term));
            inMeta.push(`(d.title LIKE @q${i} ESCAPE '\\' OR d.summary LIKE @q${i} ESCAPE '\\' OR d.document_code LIKE @q${i} ESCAPE '\\')`);
            inPages.push(`p.content LIKE @q${i} ESCAPE '\\'`);
          });
          // Chỉ dò toàn văn ở cấp 1-2: khớp nội dung văn bản mật cũng là lộ thông tin
          const pageMatch = `d.security_level_id <= 2 AND p.file_id = d.file_id AND ${inPages.join(' AND ')}`;
          where += ` AND ((${inMeta.join(' AND ')}) OR EXISTS (SELECT 1 FROM DOCUMENT_PAGE p WHERE ${pageMatch}))`;
          pageColumn = `ISNULL((SELECT MIN(p.page_no) FROM DOCUMENT_PAGE p WHERE ${pageMatch}), 1)`;
        }
        const result = await request.query(`
          SELECT TOP 5 d.file_id, d.document_code, d.title, d.summary, d.security_level_id, ${pageColumn} AS match_page
          FROM DOCUMENT d WHERE ${where} ORDER BY d.issued_date DESC`);
        return result.recordset || [];
      };

      let items = [];
      if (file_id) {
        items = await searchDocs([]);
      } else {
        const first = codeInQuery || keywords.phrase;
        if (first) items = await searchDocs([first]);
        if (!items.length && !codeInQuery && keywords.words.length > 1) items = await searchDocs(keywords.words);
      }

      // Đang nói về một văn bản mà trong đó không có từ khoá: nói thẳng, không đưa văn bản khác vào
      if (scopedDocs.length && !items.length) {
        const label = scopedDocs.map((d) => d.document_code || d.file_id).slice(0, 2).join(', ');
        const what = keywords.phrase || keywords.words.join(' ');
        return res.json({
          answer: `${salutation}\nTrong ${label}: không tìm thấy nội dung nào về ${what ? `"${what}"` : 'câu hỏi này'}. Nếu đồng chí muốn tìm ở các văn bản khác, hãy nêu rõ số hiệu hoặc hỏi "trong tất cả văn bản".`,
          citations: [], requires_biometric: false,
          retrieval_mode: 'sql_fallback', synthesis_mode: 'scoped_not_found',
        });
      }

      // Nhận diện số hiệu văn bản trong câu hỏi (Regex)
      const docCodeMatches = findDocCodes(query);
      if (docCodeMatches.length) {
        const targetDocCode = foldText(docCodeMatches[0]);
        const hasDocMatch = items.some((d) => {
          const cCode = foldText(d.document_code);
          const cTitle = foldText(d.title);
          const cFid = foldText(d.file_id);
          return cCode.includes(targetDocCode) || cTitle.includes(targetDocCode) || cFid.includes(targetDocCode);
        });

        if (!hasDocMatch) {
          // So khớp bỏ dấu ở phía mã nguồn (ND = NĐ), nên lấy danh sách gọn rồi lọc, không dựa vào collation của SQL
          const checkDocRes = await pool.request().query(`
              SELECT TOP 2000 file_id, document_code, title, summary, security_level_id
              FROM DOCUMENT
              WHERE deleted_at IS NULL
              ORDER BY created_at DESC
            `);

          const foundDoc = (checkDocRes.recordset || []).find((d) =>
            foldText(d.document_code).includes(targetDocCode) || foldText(d.file_id).includes(targetDocCode));
          if (foundDoc && foundDoc.security_level_id <= user_clearance) {
            items.push(foundDoc);
          } else {
            // Chống Oracle (Information Disclosure): hợp nhất "vượt cấp mật" và "không tồn tại"
            // thành 1 thông điệp trung tính duy nhất, tuyệt đối không tiết lộ sự tồn tại hay cấp mật thật.
            // (đủ quyền hạn nhưng chưa mở khoá đã được báo riêng ở trên; ở đây chỉ còn "không có" hoặc cao hơn cấp thật)
            const visibleForHint = (checkDocRes.recordset || []).filter((d) => d.security_level_id <= user_clearance);
            const neutralAnswer = msg.docNotFound(salutation, docCodeMatches[0], msg.suggestCodes(docCodeMatches[0], visibleForHint));
            return res.json({
              answer: neutralAnswer,
              citations: [],
              reasoning: {
                mem: `[Smart SQL Fallback] Cấp hiệu lực: ${user_clearance}`,
                think: `[Access Guard] Không tìm thấy tài liệu số hiệu ${docCodeMatches[0]} trong các văn bản người hỏi được xem. Áp dụng chính sách Anti-Oracle / Fail Closed.`,
                tool_call: `[Access Guard] Dừng trích dẫn: tài liệu ${docCodeMatches[0]} không có hoặc không khả dụng.`,
              },
              retrieval_mode: 'sql_fallback',
              synthesis_mode: 'not_accessible',
              requires_biometric: false,
            });
          }
        }
      }

      // Kiểm lại lần cuối (cùng bộ kiểm với đường AI): mỗi văn bản sắp liệt kê phải còn trong CSDL,
      // không vượt cấp, và văn bản cấp 3+ chưa quét vân tay chỉ được đi kèm cờ yêu cầu vân tay.
      // Kiểm không được thì không trả danh sách (đóng an toàn).
      {
        let bad = null;
        try {
          bad = await findBlockedCitations({
            pool, sql, clearance: user_clearance, isBiometricTrustedForDoc,
            citations: items.map((d) => ({ file_id: d.file_id, requires_biometric: (d.security_level_id || 1) >= 3 && !isBiometricTrustedForDoc(d) })),
          });
        } catch (checkErr) {
          console.warn('[AI chat] SQL dự phòng: kiểm quyền lần cuối lỗi:', checkErr.message);
        }
        if (!bad) {
          await logAudit(req, 'AI_ANSWER_BLOCKED', 'Bỏ kết quả SQL dự phòng: chưa kiểm tra được quyền (CSDL bận)', file_id || null);
          return res.json({
            answer: `${salutation}\nHệ thống đang bận nên chưa kiểm tra được quyền xem của kết quả. Đồng chí vui lòng hỏi lại sau ít phút.`,
            citations: [], requires_biometric: false, retrieval_mode: 'verify_failed', synthesis_mode: 'verify_failed',
          });
        }
        if (bad.length) {
          const badIds = new Set(bad.map((b) => b.file_id));
          console.warn('[AI chat] SQL dự phòng bỏ văn bản không qua kiểm quyền:', bad.map((b) => `${b.file_id}:${b.reason}`).join(', '));
          await logAudit(req, 'AI_ANSWER_BLOCKED', `SQL dự phòng bỏ ${bad.length} văn bản không qua kiểm quyền`, file_id || null);
          items = items.filter((d) => !badIds.has(String(d.file_id)));
        }
      }

      // Phân loại theo khả năng mở khóa (per-file)
      const publicItems = items.filter((d) => (d.security_level_id || 1) <= 2);
      const secretItems = items.filter((d) => (d.security_level_id || 1) >= 3);
      const unlockedSecretItems = secretItems.filter(isBiometricTrustedForDoc);
      const lockedSecretItems = secretItems.filter((d) => !isBiometricTrustedForDoc(d));
      const visibleItems = [...publicItems, ...unlockedSecretItems];

      let answer = '';
      const requiresBiometric = lockedSecretItems.length > 0;

      if (items.length === 0) {
        answer = msg.noData(salutation, keywords.phrase ? `"${keywords.phrase}"` : '');
      } else if (lockedSecretItems.length > 0) {
        if (visibleItems.length === 0) {
          answer = `${salutation}\nTài liệu liên quan thuộc danh mục văn bản bảo mật (Cấp 3 trở lên).\nYêu cầu cán bộ xác thực vân tay trên máy quét ZKTeco ZK9500 (hoặc bấm vào thẻ trích dẫn văn bản bên dưới để quét vân tay) trước khi Trợ lý AI trích xuất nội dung mật.`;
        } else {
          answer = `${salutation}\nTìm thấy ${items.length} văn bản liên quan. Phần hiển thị được:\n` +
            visibleItems.map((d, i) => `${i + 1}. ${d.document_code || d.file_id} — ${d.title}`).join('\n') +
            `\n\n*(Lưu ý: Có ${lockedSecretItems.length} văn bản Cấp 3+ Mật/Tối mật/Tuyệt mật yêu cầu xác thực vân tay ZK9500 để xem nội dung chi tiết)*`;
        }
      } else {
        answer = `${salutation}\nTìm thấy ${items.length} văn bản liên quan:\n` +
          items.map((d, i) => `${i + 1}. ${d.document_code || d.file_id} — ${d.title}`).join('\n');
      }

      // Citations map dùng per-file biometric trust
      const citations = items.map((d) => {
        const isSecret = (d.security_level_id || 1) >= 3;
        const blocked = isSecret && !isBiometricTrustedForDoc(d);
        return {
          file_id: d.file_id,
          document_code: d.document_code || d.file_id,
          title: d.title,
          page: blocked ? 1 : (d.match_page || 1),
          security_level_name: `Cấp ${d.security_level_id}`,
          snippet: blocked
            ? '[Nội dung Mật - Yêu cầu xác thực vân tay ZK9500 để xem chi tiết]'
            : (d.summary || ''),
          requires_biometric: blocked,
        };
      });

      res.json({
        answer: `${answer}\n\n${FALLBACK_FOOTER}`,
        citations,
        requires_biometric: requiresBiometric,
        reasoning: {
          mem: `[Smart SQL Fallback] User ${req.user.user_id} (mức ${user_clearance}) - Bio: ${biometric_verified ? 'VERIFIED' : 'UNVERIFIED'} - TokenFile: ${tokenFileId || 'none'} - ReqFile: ${file_id || 'none'}`,
          think: '[Agent Think] Microservice AI offline/lỗi kết nối, thực hiện truy vấn SQL an toàn với cấp phép tối đa và khóa bảo mật vân tay per-file.',
          tool_call: '[Tool Grounding] Query trực tiếp SQL Server với pre-filtering clearance_level_id <= user_clearance và per-file biometric check.',
        },
      });
    } catch (err) {
      console.error('[POST /api/ai/chat]', err);
      res.status(500).json({ error: err.message });
    }
  };
  router.post('/chat', requirePermission('AI_QUERY'), require('./perf-system').trackChat, handleChat);

  // Người dùng báo câu trả lời sai: lưu để đưa vào bộ hỏi thử
  router.post('/feedback', requirePermission('AI_QUERY'), (req, res) => {
    if (!String(req.body?.query || '').trim()) return res.status(400).json({ error: 'Thiếu câu hỏi' });
    try {
      if (!chatLog.report(req)) return res.status(503).json({ error: 'Chưa lưu được báo cáo' });
      return res.json({ ok: true });
    } catch (err) {
      console.error('[ai-feedback]', err.message);
      return res.status(500).json({ error: 'Chưa lưu được báo cáo' });
    }
  });

  // ─── 3. STUDY BOOK ───
  router.get('/study-book/:fileId', requirePermission('AI_STUDY_BOOK'), async (req, res) => {
    try {
      const fileId = req.params.fileId;
      const userClearance = req.user.clearance_level_id || 1;
      const pool = await getPool();
      const docRes = await pool.request()
        .input('fid', sql.VarChar(100), fileId)
        .query('SELECT security_level_id FROM DOCUMENT WHERE file_id = @fid AND deleted_at IS NULL');

      // Mã không có trong CSDL (hoặc đã xóa) thì không có cấp mật để đối chiếu, nên không chuyển sang AI
      if (!docRes.recordset || docRes.recordset.length === 0) {
        await logAudit(req, 'AI_STUDY_BOOK_DENIED', `Từ chối tạo tài liệu ${fileId}: Không có trong CSDL`);
        return res.status(404).json({ error: 'Không tìm thấy văn bản' });
      }
      const secLvl = docRes.recordset[0].security_level_id || 1;
      if (secLvl > userClearance) {
        await logAudit(req, 'AI_STUDY_BOOK_DENIED', `Từ chối tạo tài liệu ${fileId}: Không đủ cấp mật`, fileId);
        return res.status(403).json({ error: 'Không có quyền truy cập văn bản này' });
      }
      if (secLvl >= 3) {
        const bioOk = await checkBiometricVerified(req, false, fileId);
        if (!bioOk) {
          await logAudit(req, 'AI_STUDY_BOOK_DENIED', `Từ chối tạo tài liệu ${fileId}: Chưa quét vân tay`, fileId);
          return res.status(403).json({ error: 'Tài liệu Cấp 3+ yêu cầu xác thực vân tay', require_fingerprint: true });
        }
      }

      await logAudit(req, 'AI_STUDY_BOOK', `Tạo tài liệu học tập văn bản ${fileId}`, fileId);

      const r = await callAI(
        `/ai/study-book/${encodeURIComponent(fileId)}`,
        'GET',
        null,
        AI_STUDY_BOOK_TIMEOUT_MS,
        { 'x-clearance': String(userClearance) },
      );
      res.json(r);
    } catch (err) {
      const status = err.status || (err.name === 'AbortError' ? 504 : 503);
      console.error('[study-book]', err.message); // chi tiết chỉ ghi nhật ký máy chủ, không trả cho người dùng
      res.status(status).json({ error: 'Trợ lý AI hiện không khả dụng' });
    }
  });

  // ─── 4. SYNC TO VECTOR STORE ───
  router.post('/sync-all', requirePermission('AI_SYNC'), async (req, res) => {
    try {
      await logAudit(req, 'AI_SYNC', 'Đồng bộ toàn bộ văn bản sang kho Vector Qdrant');

      const { sql, getPool } = require('./db');
      const pool = await getPool();
      const r = await pool.request().query(`
        SELECT file_id, document_code, title, stored_path, security_level_id
        FROM DOCUMENT WHERE deleted_at IS NULL
      `);
      let docs = r.recordset.map((d) => ({
        file_id: d.file_id,
        document_code: d.document_code || d.file_id,
        title: d.title,
        stored_path: d.stored_path,
        security_level_id: d.security_level_id,
      }));

      // Văn bản số: xếp việc đọc ngầm cho tài liệu chưa đọc, chuyển lại những tài liệu đã đọc đủ từ SQL.
      // Sách Thư viện số cũng do hàng đợi đọc: không nạp lại theo cách cũ, kẻo lớp chữ PDF ghi đè chữ đã OCR.
      // Phần còn lại vẫn nạp theo cách cũ, và không được dọn các mục của hàng đợi.
      let queue = null;
      if (ocrQueue && ocrQueue.isEnabled()) {
        queue = await ocrQueue.backfill();
        docs = docs.filter((d) => !/^uploads\/(van-ban-so|thu-vien-so)\//.test(String(d.stored_path || '').replace(/\\/g, '/')));
      }

      const aiRes = await callAI('/ai/sync-all', 'POST', { documents: docs, prune: !queue }, AI_SYNC_TIMEOUT_MS);
      res.json(queue ? { ...aiRes, ocr_queue: queue } : aiRes);
    } catch (err) {
      console.error('[sync-all]', err);
      const status = err.name === 'AbortError' ? 504 : 503;
      res.status(status).json({
        error: err.name === 'AbortError'
          ? `Quá thời gian chờ đồng bộ kho Vector AI (${Math.round(AI_SYNC_TIMEOUT_MS / 1000)}s)`
          : 'Không đồng bộ được',
      });
    }
  });

  // ─── 4b. TIẾN ĐỘ ĐỌC TOÀN VĂN NGẦM (admin xem % toàn hệ thống) ───
  router.get('/ocr-progress', requirePermission('AI_SYNC'), async (req, res) => {
    try {
      if (!ocrQueue || !ocrQueue.isEnabled()) {
        return res.json({ enabled: false, summary: null, items: [] });
      }
      const { getPool } = require('./db');
      const pool = await getPool();
      const r = await pool.request().query(`
        SELECT d.file_id, d.document_code, d.title, d.original_name, d.security_level_id,
               ISNULL(j.status, 'none') AS status, j.priority, j.done_pages, j.total_pages,
               j.slices, j.red_flags, j.busy_seconds, j.needs_admin, j.ai_synced_at,
               j.last_error, j.tree_error, j.tree_warn, j.updated_at, j.force_read, j.ocr_version,
               CASE WHEN d.stored_path LIKE 'uploads/thu-vien-so/%' THEN 'sach' ELSE 'vanban' END AS module,
               CASE WHEN j.status = 'running' AND (j.locked_at IS NULL OR j.locked_at < DATEADD(MINUTE, -10, SYSDATETIME()))
                    THEN 1 ELSE 0 END AS interrupted,
               (SELECT COUNT(*) FROM DOCUMENT_PAGE p WHERE p.file_id = d.file_id) AS saved_pages
        FROM DOCUMENT d
        OUTER APPLY (SELECT TOP 1 * FROM OCR_JOB x WHERE x.file_id = d.file_id ORDER BY x.job_id DESC) j
        WHERE d.deleted_at IS NULL
          AND (d.stored_path LIKE 'uploads/van-ban-so/%' OR d.stored_path LIKE 'uploads/thu-vien-so/%')
        ORDER BY CASE WHEN j.status IN ('running') THEN 0 WHEN j.status = 'queued' THEN 1
                      WHEN j.status = 'failed' THEN 2 WHEN j.status IS NULL THEN 3 ELSE 4 END,
                 j.updated_at DESC
      `);
      const items = r.recordset.map((d) => {
        const total = d.total_pages;
        const done = d.done_pages || 0;
        const percent = d.status === 'done' ? 100 : (total ? Math.min(100, Math.floor((done * 100) / total)) : 0);
        return { ...d, done_pages: done, percent };
      });
      const count = (s) => items.filter((i) => i.status === s).length;
      const pagesTotal = items.reduce((a, i) => a + (i.total_pages || 0), 0);
      const pagesDone = items.reduce((a, i) => a + (i.status === 'done' ? (i.total_pages || 0) : i.done_pages), 0);
      const ocr = await ocrQueue.serviceStatus();
      res.json({
        enabled: true,
        current_version: ocr.version,
        ocr_problem: ocr.problem,
        summary: {
          documents: items.length,
          done: count('done'),
          running: count('running'),
          queued: count('queued'),
          failed: count('failed'),
          cancelled: count('cancelled'),
          not_queued: count('none'),
          needs_admin: items.filter((i) => i.needs_admin).length,
          pages_total: pagesTotal,
          pages_done: pagesDone,
          percent: pagesTotal ? Math.floor((pagesDone * 100) / pagesTotal) : 0,
        },
        items,
      });
    } catch (err) {
      console.error('[ocr-progress]', err.message);
      res.status(500).json({ error: 'Không đọc được tiến độ' });
    }
  });

  // Chữ đã lưu theo từng trang, để so sánh 1-1 với tệp PDF. Văn bản số và sách Thư viện số.
  // Admin (ROL-01) so sánh được mọi cấp mật, không qua vân tay/PIN (quyết định của đơn vị, mỗi lần xem đều ghi nhật ký).
  // Người khác: chỉ cấp 1-2 trong phạm vi cấp mật; Văn bản số còn phải qua khóa xem.
  const comparableDoc = async (req, res, fileId) => {
    const pool = await getPool();
    const doc = (await pool.request()
      .input('f', sql.VarChar(50), fileId)
      .query(`SELECT security_level_id, stored_path FROM DOCUMENT
              WHERE file_id = @f AND deleted_at IS NULL
                AND (stored_path LIKE 'uploads/van-ban-so/%' OR stored_path LIKE 'uploads/thu-vien-so/%')`)).recordset[0];
    if (!doc) { res.status(404).json({ error: 'Không tìm thấy tài liệu' }); return null; }
    req.compareDoc = doc;
    if ((req.user.roles || []).includes('ROL-01')) return pool;
    if (doc.security_level_id >= 3 || doc.security_level_id > (Number(req.user.clearance_level_id) || 0)) {
      res.status(403).json({ error: 'Tài liệu Cấp 3 trở lên chỉ Admin được so sánh' });
      return null;
    }
    const isBook = String(doc.stored_path).replace(/\\/g, '/').startsWith('uploads/thu-vien-so/');
    if (!isBook && !(await docViewGate(req, res, 'DOC_VIEW'))) return null;
    return pool;
  };

  // Tệp PDF cho màn so sánh (đường xem tài liệu thường vẫn đòi vân tay với cấp 3+, không đổi)
  router.get('/ocr-progress/:fileId/file', requirePermission('AI_SYNC'), async (req, res) => {
    try {
      const fileId = String(req.params.fileId || '').slice(0, 50);
      if (!(await comparableDoc(req, res, fileId))) return;
      const root = path.join(__dirname, '..');
      const abs = path.resolve(root, req.compareDoc.stored_path);
      const stat = abs.startsWith(path.join(root, 'uploads') + path.sep) && /\.pdf$/i.test(abs)
        ? await fs.promises.lstat(abs).catch(() => null) : null;
      if (!stat?.isFile()) return res.status(404).json({ error: 'Không thấy tệp PDF của tài liệu trên máy chủ' });
      await writeAccessLog({ userId: req.user.user_id, fileId, action: 'VIEW', ip: getClientIp(req),
        note: `Mở tệp để so sánh chữ OCR (cấp ${req.compareDoc.security_level_id})` });
      res.set('Cache-Control', 'no-store');
      res.type('application/pdf').sendFile(abs);
    } catch (err) {
      console.error('[ocr-file]', err.message);
      res.status(500).json({ error: 'Không mở được tệp' });
    }
  });

  router.get('/ocr-progress/:fileId/pages', requirePermission('AI_SYNC'), async (req, res) => {
    try {
      const fileId = String(req.params.fileId || '').slice(0, 50);
      const pool = await comparableDoc(req, res, fileId);
      if (!pool) return;
      const pages = (await pool.request()
        .input('f', sql.VarChar(50), fileId)
        .query(`DECLARE @q NVARCHAR(400) = N'SELECT page_no, content, source, confidence'
                  + CASE WHEN COL_LENGTH(N'dbo.DOCUMENT_PAGE', N'layout') IS NULL THEN N'' ELSE N', layout' END
                  + CASE WHEN COL_LENGTH(N'dbo.DOCUMENT_PAGE', N'edited_at') IS NULL THEN N'' ELSE N', edited_at' END
                  + N' FROM DOCUMENT_PAGE WHERE file_id = @f ORDER BY page_no';
                EXEC sp_executesql @q, N'@f VARCHAR(50)', @f = @f;`)).recordset;
      await writeAccessLog({ userId: req.user.user_id, fileId, action: 'VIEW', ip: getClientIp(req), note: 'So sánh chữ OCR với tệp PDF' });
      res.json({ pages });
    } catch (err) {
      console.error('[ocr-pages]', err.message);
      res.status(500).json({ error: 'Không đọc được chữ đã lưu' });
    }
  });

  // Sửa tay một đoạn chữ OCR, gửi theo từng dòng (hoặc xác nhận đoạn đó đúng). Lưu hết hoặc không lưu gì. Bản máy đọc được giữ lại để đối chiếu.
  router.put('/ocr-progress/:fileId/pages/:page', requirePermission('AI_SYNC'), async (req, res) => {
    try {
      const fileId = String(req.params.fileId || '').slice(0, 50);
      const pageNo = Number.parseInt(req.params.page, 10);
      const edits = req.body?.edits;
      const valid = (e) => e && Number.isInteger(e.index) && typeof e.before === 'string' && typeof e.text === 'string'
        && e.text.length <= 2000 && !/[\r\n]/.test(e.text)
        // n: số ký tự mỗi dòng của ô bảng (chỗ người sửa xuống dòng); chữ vẫn lưu một dòng
        && (e.n === undefined || (Array.isArray(e.n) && e.n.length <= 50 && e.n.every((c) => Number.isInteger(c) && c > 0 && c <= 2000)));
      if (!(pageNo > 0) || !Array.isArray(edits) || !edits.length || edits.length > 200 || !edits.every(valid)
          || new Set(edits.map((e) => e.index)).size !== edits.length) {
        return res.status(400).json({ error: 'Nội dung sửa không hợp lệ' });
      }
      // '|' ngăn ô bảng trong chữ của trang: giữ nguyên dòng thì được, sửa dòng thì phải bỏ vạch
      if (edits.some((e) => e.text.includes('|') && e.text.trim() !== e.before)) {
        return res.status(400).json({ error: 'Hãy xóa ký tự | (vạch đứng) rồi lưu lại' });
      }
      const pool = await comparableDoc(req, res, fileId);
      if (!pool) return;
      const key = () => pool.request().input('f', sql.VarChar(50), fileId).input('p', sql.Int, pageNo);
      const row = (await key().query('SELECT content, layout FROM DOCUMENT_PAGE WHERE file_id = @f AND page_no = @p')).recordset[0];
      const layout = row?.layout ? JSON.parse(row.layout) : null;
      if (edits.some((e) => layout?.items?.[e.index]?.t !== e.before)) {
        return res.status(409).json({ error: 'Trang này vừa được thay đổi, hãy đóng và mở lại' });
      }
      let content = row.content || '';
      const changes = [];
      const wasImage = new Set(edits.filter((e) => layout.items[e.index].img).map((e) => e.index));
      for (const [i, { index, before, text, n }] of edits.entries()) {
        const item = layout.items[index];
        const value = text.trim();
        if (item.img) {
          // vùng hình chưa có chữ trong content: người dùng gõ (hoặc xác nhận) thì thêm vào cuối trang
          if (value && item.cell) { // vùng hình là một ô bảng: chữ phải vào đúng ô, không dồn xuống cuối trang
            const placed = setCell(content, layout, index, () => value);
            if (placed === null) return res.status(422).json({ error: 'Không xác định được ô trong chữ của trang nên chưa lưu' });
            content = placed;
          } else if (value) content = `${content}${content ? '\n' : ''}${value}`;
          delete item.img;
          if (value !== before) {
            item.o = item.o ?? before;
            item.t = value;
            changes.push(`vùng hình -> "${value.slice(0, 80)}"`);
          }
        } else if (value !== before && item.cell && !/[\p{L}\p{N}]/u.test(before) && /[\p{L}\p{N}]/u.test(value)) {
          // ô đang trống: không có chữ cũ để dò, phải tìm ô theo hàng và cột của bảng
          const placed = setCell(content, layout, index, () => value);
          if (placed === null) return res.status(422).json({ error: 'Không xác định được ô trong chữ của trang nên chưa lưu' });
          content = placed;
          item.o = item.o ?? before;
          item.t = value;
          changes.push(`ô trống -> "${value.slice(0, 80)}"`);
        } else if (value !== before) {
          const nth = layout.items.slice(0, index).filter((x) => x.t === before).length;
          const replaced = replaceLine(content, before, value, nth);
          // Dòng rác không có trong chữ của trang thì xoá, sửa trên bản dựng là đủ
          if (replaced === null && /[\p{L}\p{N}]/u.test(before) && !overlayOnly(content, before, value)) {
            return res.status(422).json({ error: `Không xác định được vị trí dòng ${i + 1} trong chữ của trang nên chưa lưu` });
          }
          content = replaced ?? content;
          item.o = item.o ?? before;
          item.t = value;
          changes.push(`"${before.slice(0, 80)}" -> "${value.slice(0, 80)}"`);
        }
        if (item.cell && n !== undefined) {
          if (n.length > 1) item.n = n;
          else delete item.n;
        }
        delete item.k;
        delete item.x;
        item.ok = true;
      }
      const saved = await key()
        .input('c', sql.NVarChar(sql.MAX), content)
        .input('l', sql.NVarChar(sql.MAX), JSON.stringify(layout))
        .input('prev', sql.NVarChar(sql.MAX), row.layout)
        .input('u', sql.VarChar(50), req.user.user_id)
        .query(`UPDATE DOCUMENT_PAGE SET ocr_content = ISNULL(ocr_content, content), content = @c, layout = @l,
                       edited_by = @u, edited_at = SYSDATETIME(), updated_at = SYSDATETIME()
                WHERE file_id = @f AND page_no = @p AND layout = @prev`);
      if (!saved.rowsAffected[0]) return res.status(409).json({ error: 'Trang này vừa được thay đổi, hãy đóng và mở lại' });
      await logAudit(req, 'OCR_SUA_CHU', `Trang ${pageNo}: ${changes.length ? changes.join('; ').slice(0, 900) : `xác nhận ${edits.length} dòng đúng`}`, fileId);
      if (changes.length) await soLoi.learn({ pool, sql }, edits.filter((e) => !wasImage.has(e.index)), req.user.user_id);
      if (changes.length && ocrQueue) await ocrQueue.onTextEdited(fileId);
      res.json({ content, layout: JSON.stringify(layout) });
    } catch (err) {
      console.error('[ocr-edit]', err.message);
      res.status(500).json({ error: 'Không lưu được chữ đã sửa' });
    }
  });

  // Chuyển dòng chữ nằm ngoài bảng vào một ô (kiểm tra, ghi nhật ký như đường sửa tay)
  router.post('/ocr-progress/:fileId/pages/:page/move', requirePermission('AI_SYNC'), async (req, res) => {
    try {
      const fileId = String(req.params.fileId || '').slice(0, 50);
      const pageNo = Number.parseInt(req.params.page, 10);
      const { from, to, toBefore } = req.body || {};
      const valid = (e) => e && Number.isInteger(e.index) && typeof e.before === 'string';
      if (!(pageNo > 0) || !Array.isArray(from) || !from.length || from.length > 50 || !from.every(valid)
          || new Set(from.map((e) => e.index)).size !== from.length || !Number.isInteger(to) || typeof toBefore !== 'string') {
        return res.status(400).json({ error: 'Yêu cầu chuyển không hợp lệ' });
      }
      const pool = await comparableDoc(req, res, fileId);
      if (!pool) return;
      const key = () => pool.request().input('f', sql.VarChar(50), fileId).input('p', sql.Int, pageNo);
      const row = (await key().query('SELECT content, layout FROM DOCUMENT_PAGE WHERE file_id = @f AND page_no = @p')).recordset[0];
      const layout = row?.layout ? JSON.parse(row.layout) : null;
      if (from.some((e) => layout?.items?.[e.index]?.t !== e.before) || layout?.items?.[to]?.t !== toBefore) {
        return res.status(409).json({ error: 'Trang này vừa được thay đổi, hãy đóng và mở lại' });
      }
      const content = moveIntoCell(row.content || '', layout, from.map((e) => e.index), to);
      if (content === null) return res.status(422).json({ error: 'Không xác định được vị trí trong chữ của trang nên chưa chuyển' });
      const saved = await key()
        .input('c', sql.NVarChar(sql.MAX), content)
        .input('l', sql.NVarChar(sql.MAX), JSON.stringify(layout))
        .input('prev', sql.NVarChar(sql.MAX), row.layout)
        .input('u', sql.VarChar(50), req.user.user_id)
        .query(`UPDATE DOCUMENT_PAGE SET ocr_content = ISNULL(ocr_content, content), content = @c, layout = @l,
                       edited_by = @u, edited_at = SYSDATETIME(), updated_at = SYSDATETIME()
                WHERE file_id = @f AND page_no = @p AND layout = @prev`);
      if (!saved.rowsAffected[0]) return res.status(409).json({ error: 'Trang này vừa được thay đổi, hãy đóng và mở lại' });
      await logAudit(req, 'OCR_SUA_CHU', `Trang ${pageNo}: chuyển vào ô "${from.map((e) => e.before).join(' ').slice(0, 800)}"`, fileId);
      if (ocrQueue) await ocrQueue.onTextEdited(fileId);
      res.json({ content, layout: JSON.stringify(layout) });
    } catch (err) {
      console.error('[ocr-move]', err.message);
      res.status(500).json({ error: 'Không chuyển được chữ vào ô' });
    }
  });

  // Kiểm tra lại tất cả tài liệu bị ngắt / lỗi / thiếu trang
  router.post('/ocr-progress/recheck-all', requirePermission('AI_SYNC'), async (req, res) => {
    try {
      if (!ocrQueue || !ocrQueue.isEnabled()) {
        return res.status(409).json({ error: 'Hàng đợi đọc ngầm chưa bật' });
      }
      const result = await ocrQueue.recheckAll();
      if (!result.ok) return res.status(400).json({ error: result.error });
      await logAudit(req, 'AI_SYNC', `Kiểm tra lại đọc toàn văn hàng loạt: ${result.checked} tài liệu, xếp lại ${result.requeued}, lỗi ${result.errors}`);
      res.json(result);
    } catch (err) {
      console.error('[ocr-recheck-all]', err.message);
      res.status(500).json({ error: 'Không kiểm tra lại được' });
    }
  });

  // Hủy việc đang chờ: một tài liệu, hoặc toàn bộ. Việc đang chạy không bị hủy.
  router.post('/ocr-progress/cancel-all', requirePermission('AI_SYNC'), async (req, res) => {
    try {
      if (!ocrQueue || !ocrQueue.isEnabled()) return res.status(409).json({ error: 'Hàng đợi đọc ngầm chưa bật' });
      const result = await ocrQueue.cancel(null);
      await logAudit(req, 'AI_SYNC', `Hủy toàn bộ việc đọc toàn văn đang chờ: ${result.cancelled} việc`);
      res.json(result);
    } catch (err) {
      console.error('[ocr-cancel-all]', err.message);
      res.status(500).json({ error: 'Không hủy được' });
    }
  });

  router.post('/ocr-progress/:fileId/cancel', requirePermission('AI_SYNC'), async (req, res) => {
    try {
      if (!ocrQueue || !ocrQueue.isEnabled()) return res.status(409).json({ error: 'Hàng đợi đọc ngầm chưa bật' });
      const fileId = String(req.params.fileId || '').slice(0, 50);
      const result = await ocrQueue.cancel(fileId);
      if (!result.ok) return res.status(409).json({ error: result.error });
      await logAudit(req, 'AI_SYNC', `Hủy việc đọc toàn văn đang chờ ${fileId}`, fileId);
      res.json(result);
    } catch (err) {
      console.error('[ocr-cancel]', err.message);
      res.status(500).json({ error: 'Không hủy được' });
    }
  });

  // Kiểm tra lại một tài liệu: bị ngắt/thiếu trang thì xếp lại, đọc tiếp từ trang thiếu đầu tiên
  router.post('/ocr-progress/:fileId/recheck', requirePermission('AI_SYNC'), async (req, res) => {
    try {
      if (!ocrQueue || !ocrQueue.isEnabled()) {
        return res.status(409).json({ error: 'Hàng đợi đọc ngầm chưa bật' });
      }
      const fileId = String(req.params.fileId || '').slice(0, 50);
      const report = await ocrQueue.recheck(fileId);
      if (!report.ok) return res.status(400).json({ error: report.error });
      await logAudit(req, 'AI_SYNC', `Kiểm tra lại đọc toàn văn ${fileId}: ${report.action}, đã có ${report.continuous_pages} trang liên tục`);
      res.json(report);
    } catch (err) {
      console.error('[ocr-recheck]', err.message);
      res.status(500).json({ error: 'Không kiểm tra lại được' });
    }
  });

  router.post('/ocr-progress/:fileId/reread', requirePermission('AI_SYNC'), async (req, res) => {
    try {
      if (!ocrQueue || !ocrQueue.isEnabled()) {
        return res.status(409).json({ error: 'Hàng đợi đọc ngầm chưa bật' });
      }
      const fileId = String(req.params.fileId || '').slice(0, 50);
      const report = await ocrQueue.reread(fileId);
      if (!report.ok) return res.status(400).json({ error: report.error });
      await logAudit(req, 'AI_SYNC', `Yêu cầu đọc lại toàn văn từ đầu ${fileId}`);
      res.json(report);
    } catch (err) {
      console.error('[ocr-reread]', err.message);
      res.status(500).json({ error: 'Không xếp được việc đọc lại' });
    }
  });

  // ─── 5. MEDIA TIMELINE ───
  router.get('/media/search', requirePermission('AI_QUERY'), async (req, res) => {
    try {
      const q = req.query.q || '';
      const r = await callAI(`/ai/media/search?q=${encodeURIComponent(q)}`, 'GET');
      res.json(r);
    } catch (err) {
      res.json([]);
    }
  });

  return router;
};