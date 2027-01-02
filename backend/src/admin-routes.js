// src/admin-routes.js
const bcrypt = require('./bcrypt-lib');
const { createApprovalAuthority, delegatedReady } = require('./approval-authority');
const { isLibraryId, enrichLibraryProposals } = require('./library-routes');
const { AUTO_PERMISSIONS, getAutoRequiredPermission } = require('./route-permissions');
let invalidateCatalogCache;
try {
    invalidateCatalogCache = require('../pdf-parser').invalidateCatalogCache;
} catch (e) {}

module.exports = (app, deps) => {
    const {
        sql, getPool, writeAccessLog,
        requireAuth,
        requirePermission,
        requireAnyPermission,
        getUserPermissions,
        invalidateCache,
        listActiveSessions,
        killSessionById,
        revokeAllUserSessions,
        sessionIdleTimeoutMinutes = 30,
    } = deps;


    const getClientIp = (req) => {
        const raw = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || req.ip || '';
        let ip = String(Array.isArray(raw) ? raw[0] : raw).split(',')[0].trim();
        if (ip.startsWith('::ffff:')) ip = ip.slice(7);
        if (ip === '::1') ip = '127.0.0.1';
        return ip;
    };

    
    


    // ═══════════════════════════════════════════════════════════════
    // [v4.3] Approval Workflow
    // ═══════════════════════════════════════════════════════════════
    

    

    const approvalModule = require('./approval-workflow')({
        sql, getPool, writeAccessLog, getClientIp, getAutoRequiredPermission, getUserPermissions,
    });
    const { approvalInterceptor, loadProtectedPermissions, isProtectedAdmin } = approvalModule;


    // ═══════════════════════════════════════════════════════════════
    // [v4.3.2] Route xem yêu cầu của chính mình — dành cho IT
    // KHÔNG nằm dưới /api/admin → không cần permission đặc biệt,
    // chỉ cần authenticated (đã được middleware chung xử lý).
    // ═══════════════════════════════════════════════════════════════
    app.get('/api/my-approval-requests', requireAuth, async (req, res) => {
      try {
        const userId = req.user.user_id;
        const status = String(req.query.status || 'PENDING_REJECTED').toUpperCase();

        const validStatuses = [
          'PENDING', 'APPROVED', 'EXECUTING', 'EXECUTED', 'REJECTED', 'FAILED',
          'PENDING_REJECTED', 'ALL',
        ];
        if (!validStatuses.includes(status)) {
          return res.status(400).json({ error: 'Status không hợp lệ' });
        }

        const pool = await getPool();
        const request = pool.request().input('uid', sql.VarChar(50), userId);

        let query = `
          SELECT 
            ar.request_id, ar.requester_id, ar.required_permission, ar.http_method, ar.http_path,
            ar.target_summary, ar.status, ar.reviewed_by, ar.reviewed_at, ar.review_note,
            ar.executed_at, ar.execution_error, ar.created_at,
            u.full_name AS requester_name
          FROM APPROVAL_REQUEST ar
          LEFT JOIN [USER] u ON u.user_id = ar.requester_id
          WHERE ar.requester_id = @uid
        `;

        if (status === 'PENDING_REJECTED') {
          query += ` AND ar.status IN ('PENDING', 'REJECTED')`;
        } else if (status === 'APPROVED') {
          query += ` AND ar.status IN ('APPROVED', 'EXECUTED')`;
        } else if (status !== 'ALL') {
          query += ` AND ar.status = @status`;
          request.input('status', sql.VarChar(20), status);
        }

        query += ` ORDER BY ar.created_at DESC`;
        const result = await request.query(query);
        const standardMine = result.recordset || [];

        // Lấy thêm các đề xuất chỉnh sửa văn bản của user
        const propReq = pool.request().input('uid', sql.VarChar(50), userId);
        let propQuery = `
          SELECT 
            p.proposal_id, p.file_id, p.requester_id, p.status, p.note, p.review_note,
            p.reviewed_by, p.reviewed_at, p.created_at, p.updated_at,
            p.document_code, p.title,
            u.full_name AS requester_name,
            d.document_code AS current_document_code, d.title AS current_title
          FROM DOCUMENT_REVISION_PROPOSAL p
          JOIN DOCUMENT d ON d.file_id = p.file_id
          JOIN [USER] u ON u.user_id = p.requester_id
          WHERE p.requester_id = @uid
        `;
        if (status === 'PENDING_REJECTED') {
          propQuery += ` AND p.status IN ('PENDING_OWNER', 'PENDING', 'REJECTED')`;
        } else if (status === 'APPROVED') {
          propQuery += ` AND p.status IN ('APPROVED', 'EXECUTED')`;
        } else if (status === 'PENDING') {
          propQuery += ` AND p.status IN ('PENDING_OWNER', 'PENDING')`;
        } else if (status !== 'ALL') {
          propQuery += ` AND p.status = @pstatus`;
          propReq.input('pstatus', sql.VarChar(20), status);
        }
        propQuery += ` AND p.status <> 'CANCELLED'`; // đề xuất đã rút lại không hiện trong danh sách
        propQuery += ` ORDER BY p.created_at DESC`;
        const propResult = await propReq.query(propQuery);

        const proposalMine = (propResult.recordset || []).map((p) => {
          const docCodeDisplay = p.document_code || p.current_document_code || p.file_id;
          const isLib = isLibraryId(p.file_id);
          const noun = isLib ? 'tài liệu thư viện' : 'văn bản';
          return {
            request_id: p.proposal_id,
            requester_id: p.requester_id,
            requester_name: p.requester_name,
            required_permission: isLib ? 'LIB_EDIT' : 'DOC_EDIT',
            http_method: 'PUT',
            http_path: isLib ? `/api/library/${p.file_id}` : `/api/documents/${p.file_id}`,
            target_summary: `Đề xuất chỉnh sửa ${noun} [${docCodeDisplay}]: ${p.title}`,
            status: p.status === 'PENDING_OWNER' ? 'PENDING' : p.status,
            stage: p.status === 'PENDING_OWNER' ? 'WAITING_OWNER' : undefined,
            reviewed_by: p.reviewed_by,
            reviewed_at: p.reviewed_at,
            review_note: p.review_note,
            created_at: p.created_at,
            request_reason: (p.status === 'PENDING_OWNER' ? '[Đang chờ người đăng văn bản xem xét] ' : '') + (p.note || 'Đề xuất chuẩn hóa thông tin văn bản'),
            document_code: docCodeDisplay,
            doc_title: p.title,
          };
        });

        const allMine = [...standardMine, ...proposalMine].sort(
          (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
        );

        res.json({
          total: allMine.length,
          items: allMine,
        });
      } catch (err) {
        console.error('[GET /api/my-approval-requests]', err);
        res.status(500).json({ error: err.message });
      }
    });

    // Khoá, xoá, đổi mật khẩu, đổi cấp mật hoặc vai trò thì ngắt mọi phiên đang mở: token cũ còn mang cấp mật và vai trò cũ.
    const _thuHoiPhien = async (req, uid, reason = 'ADMIN_KILL', keepToken = null) => {
        if (typeof revokeAllUserSessions !== 'function') return;
        try { await revokeAllUserSessions(uid, req.user?.user_id || null, reason, null, keepToken); }
        catch (e) { console.warn('[phiên] thu hồi thất bại:', uid, e.message); }
    };

    // ═══ Cache invalidation helpers ═══
    const _invalidateUser = (uid) => {
        if (typeof invalidateCache === 'function') {
            try { invalidateCache(uid); console.log(`[Cache] Invalidated user ${uid}`); }
            catch (e) { console.warn('[Cache] invalidateUser failed:', e.message); }
        }
    };
    const _invalidateAll = () => {
        if (typeof invalidateCache === 'function') {
            try { invalidateCache(); console.log('[Cache] Cleared all'); }
            catch (e) { console.warn('[Cache] invalidateAll failed:', e.message); }
        }
    };

    

    const requireAdminPanelAccess = async (req, res, next) => {
        if (!req.user || !req.user.is_authenticated) {
            return res.status(401).json({ error: 'Cần đăng nhập để truy cập trang quản trị', code: 'UNAUTHORIZED' });
        }
        if ((req.user?.roles || []).includes('ROL-01')) return next();

        const fullPath = (req.originalUrl || '').split('?')[0].replace(/\/+$/, '') || '/';

        const rules = AUTO_PERMISSIONS[req.method] || [];
        const matched = rules.find(([regex]) => regex.test(fullPath));

        if (!matched) {
            console.warn(`[RBAC] Route chưa cấu hình: ${req.method} ${fullPath}`);
            return res.status(403).json({
                error: 'Route này chưa được cấu hình quyền truy cập',
                code: 'NO_RULE',
                method: req.method,
                path: fullPath,
            });
        }
        const requiredPerm = matched[1];

        try {
            const codes = await getUserPermissions(req.user.user_id);
            if (codes.includes(requiredPerm)) {
                // Tầng 2: quyền XEM bị khóa bảo vệ → cần được duyệt cho đối tượng này
                if (!(await approvalModule.enforceViewGate(req, res, [requiredPerm]))) return;
                return next();
            }
            return res.status(403).json({
                error: `Bạn không có quyền thực hiện thao tác này (thiếu: ${requiredPerm})`,
                code: 'PERMISSION_DENIED',
                required_permission: requiredPerm,
            });
        } catch (err) {
            console.error('[requireAdminPanelAccess]', err);
            return res.status(500).json({ error: 'Lỗi kiểm tra quyền' });
        }
    };
    app.use('/api/admin', requireAdminPanelAccess);

    const log = (req, action, note) => writeAccessLog({
        userId: req.user.user_id, fileId: null,
        action, ip: req.ip || '', note,
    });


    // ═══════════════════════════════════════════════════════════════
    // [v5.2] Helper: Unit-based approval
    // ═══════════════════════════════════════════════════════════════

    const resolveUserRoles = async (user) => {
        if (!user || !user.user_id) return [];
        try {
            const pool = await getPool();
            const r = await pool.request()
                .input('u', sql.VarChar(50), user.user_id)
                .query(`SELECT role_id FROM USER_ROLE
                        WHERE user_id = @u AND (expires_at IS NULL OR expires_at > GETDATE())`);
            return r.recordset.map(x => x.role_id);
        } catch (e) {
            console.warn('[resolveUserRoles]', e.message);
            return user.roles || [];
        }
    };

    const resolveUserUnitId = async (user) => {
        if (!user || !user.user_id) return null;
        if (user.unit_id) return user.unit_id;
        try {
            const pool = await getPool();
            const r = await pool.request()
                .input('u', sql.VarChar(50), user.user_id)
                .query(`SELECT unit_id FROM [USER] WHERE user_id = @u`);
            return r.recordset[0]?.unit_id || null;
        } catch { return null; }
    };

    const getSubtreeUnits = async (unitId) => {
        if (!unitId) return [];
        try {
            const pool = await getPool();
            const r = await pool.request()
                .input('uid', sql.NVarChar(50), unitId)
                .query(`
                    WITH unit_tree AS (
                        SELECT unit_id FROM UNIT WHERE unit_id = @uid
                        UNION ALL
                        SELECT u.unit_id FROM UNIT u
                        INNER JOIN unit_tree t ON u.parent_id = t.unit_id
                    )
                    SELECT unit_id FROM unit_tree OPTION (MAXRECURSION 100)
                `);
            return r.recordset.map(x => x.unit_id);
        } catch (e) {
            console.error('[getSubtreeUnits]', e.message);
            return [];
        }
    };

    // ═══════════════════════════════════════════════════════════════
    // [v5.3] Cấu hình chế độ phạm vi đơn vị được duyệt:
    //   • 'subtree' (mặc định) → duyệt được đơn vị mình + toàn bộ đơn vị con
    //   • 'strict'             → chỉ duyệt đúng đơn vị mình
    // Điều khiển qua biến môi trường UNIT_APPROVAL_MODE.
    // ═══════════════════════════════════════════════════════════════
    const APPROVAL_MODE = (process.env.UNIT_APPROVAL_MODE || 'subtree').toLowerCase();

    // Thẩm quyền duyệt theo BẢNG QUYỀN (APPROVAL_VALIDATE): Admin/Chỉ huy duyệt CHÍNH THỨC; người khác được cấp quyền
    // chỉ THẨM ĐỊNH (chờ Chỉ huy cấp trên xác nhận). Trả về 'FINAL' | 'DELEGATE' | false.
    const approvalAuthority = createApprovalAuthority({ getUserPermissions, resolveUserRoles });
    const canUserApproveRequest = async (req, requestUnitId) => {
        const auth = await approvalAuthority.getAuthority(req.user, 'APPROVAL_VALIDATE');
        if (auth.level === 'NONE') return false;
        // Chế độ Strict: chỉ đúng đơn vị mình; mặc định Subtree: đơn vị mình + toàn bộ cấp dưới
        if (!approvalAuthority.covers(auth, [requestUnitId], { strict: APPROVAL_MODE === 'strict' })) return false;
        return auth.level;
    };

    // Người được ủy quyền (không phải Chỉ huy/Admin) duyệt/từ chối = chỉ THẨM ĐỊNH, chưa chính thức
    const delegateValidate = async (req, res, { table, id, requesterId, decision, note }) => {
        if (requesterId && requesterId === req.user.user_id) {
            return res.status(403).json({ error: 'Bạn không thể tự thẩm định yêu cầu của chính mình', code: 'SELF_VALIDATE' });
        }
        const n = await approvalAuthority.recordValidation({ table, id, userId: req.user.user_id, decision, note });
        if (n === 0) return res.status(400).json({ error: 'Yêu cầu không còn ở trạng thái chờ duyệt' });
        await log(req, decision === 'APPROVE' ? 'APPROVAL_VALIDATED' : 'APPROVAL_VALIDATE_REJECT',
            `Thẩm định ${id} (${decision === 'APPROVE' ? 'đề nghị duyệt' : 'đề nghị từ chối'})${note ? ' — ' + note : ''}`);
        return res.json({
            success: true, validated: true, final: false, request_id: id,
            message: 'Đã thẩm định — yêu cầu chờ Chỉ huy cấp trên xác nhận mới chính thức thành công',
        });
    };


    // ═══════════════════════════════════════════════════════════
    // 0. THỐNG KÊ DASHBOARD
    // ═══════════════════════════════════════════════════════════
    app.get('/api/admin/stats', async (req, res) => {
        try {
            const pool = await getPool();
            const [u, d, byLv, byType, byUnit, logs24, trash] = await Promise.all([
                pool.request().query(`SELECT COUNT(*) AS n FROM [USER]`),
                pool.request().query(`SELECT COUNT(*) AS n, ISNULL(SUM(file_size),0) AS size FROM DOCUMENT WHERE deleted_at IS NULL AND file_id NOT LIKE 'LIB-%'`),
                pool.request().query(`SELECT sl.level_id AS lv, sl.name AS lvName, COUNT(d.file_id) AS n FROM SECURITY_LEVEL sl LEFT JOIN DOCUMENT d ON d.security_level_id = sl.level_id AND d.deleted_at IS NULL AND d.file_id NOT LIKE 'LIB-%' GROUP BY sl.level_id, sl.name ORDER BY sl.level_id`),
                pool.request().query(`SELECT dt.type_id AS id, dt.name, COUNT(d.file_id) AS n FROM DOCUMENT_TYPE dt LEFT JOIN DOCUMENT d ON d.doc_type_id = dt.type_id AND d.deleted_at IS NULL AND d.file_id NOT LIKE 'LIB-%' GROUP BY dt.type_id, dt.name ORDER BY n DESC`),
                pool.request().query(`SELECT u.unit_id AS id, u.name, COUNT(d.file_id) AS n FROM UNIT u LEFT JOIN DOCUMENT d ON d.issuing_unit_id = u.unit_id AND d.deleted_at IS NULL AND d.file_id NOT LIKE 'LIB-%' GROUP BY u.unit_id, u.name ORDER BY n DESC`),
                pool.request().query(`SELECT COUNT(*) AS n FROM ACCESS_LOG WHERE [timestamp] >= DATEADD(day,-1,GETDATE())`),
                pool.request().query(`SELECT COUNT(*) AS n FROM DOCUMENT WHERE deleted_at IS NOT NULL AND ISNULL(deleted_reason, '') <> 'PENDING_APPROVAL' AND file_id NOT LIKE 'LIB-%'`),
            ]);
            res.json({
                users: u.recordset[0].n,
                documents: d.recordset[0].n,
                totalSize: Number(d.recordset[0].size) || 0,
                byLevel: byLv.recordset,
                byType: byType.recordset,
                byUnit: byUnit.recordset,
                logs24h: logs24.recordset[0].n,
                trashCount: trash.recordset[0].n,
            });
        } catch (e) {
            console.error('[GET /api/admin/stats]', e);
            res.status(500).json({ error: e.message });
        }
    });

    // ═══════════════════════════════════════════════════════════
    // 1. USER CRUD
    // ═══════════════════════════════════════════════════════════
        app.get('/api/admin/users', async (req, res) => {
        try {
            const pool = await getPool();
            const r = await pool.request().query(`
                SELECT u.user_id, u.username, u.full_name, u.[rank] AS rank_name, u.[position],
                       u.unit_id, un.name AS unit_name, u.status, u.clearance_level_id,
                       sl.name AS clearance_name, sl.code AS clearance_code,
                       CASE WHEN EXISTS (SELECT 1 FROM USER_FINGERPRINT uf WHERE uf.user_id = u.user_id AND uf.active = 1) THEN 1 ELSE 0 END AS has_fingerprint,
                       CASE WHEN u.pin_hash IS NOT NULL AND LEN(u.pin_hash) > 0 THEN 1 ELSE 0 END AS has_pin,
                       
                       -- ✅ THÊM ĐOẠN NÀY: Kiểm tra xem user có yêu cầu cấp PIN nào đang chờ không
                       CASE WHEN EXISTS (
                           SELECT 1 FROM APPROVAL_REQUEST ar 
                           WHERE ar.requester_id = u.user_id 
                             AND ar.status = 'PENDING' 
                             AND ar.required_permission = 'PERM-USR-08'
                       ) THEN 1 ELSE 0 END AS pin_requested

                FROM [USER] u
                LEFT JOIN UNIT un ON un.unit_id = u.unit_id
                LEFT JOIN SECURITY_LEVEL sl ON sl.level_id = u.clearance_level_id
                ORDER BY CASE WHEN u.user_id LIKE 'USR-%' THEN TRY_CAST(SUBSTRING(u.user_id, 5, 20) AS INT) ELSE 999999 END, u.user_id
            `);
            const rolesRes = await pool.request().query(`
                SELECT ur.user_id, r.role_id, r.name FROM USER_ROLE ur
                JOIN [ROLE] r ON r.role_id = ur.role_id
            `);
            const rolesByUser = {}, roleNamesByUser = {};
            for (const row of rolesRes.recordset) {
                (rolesByUser[row.user_id] ||= []).push(row.role_id);
                (roleNamesByUser[row.user_id] ||= []).push(row.name);
            }
            // Chỉ cho biết CÓ bản mã hay chưa, không bao giờ trả bản mã
            const viewable = new Set();
            if (await deps.pinVault.ready()) {
                const enc = await pool.request().query(`SELECT user_id FROM [USER] WHERE pin_enc IS NOT NULL`);
                enc.recordset.forEach((x) => viewable.add(x.user_id));
            }
            const items = r.recordset.map(u => ({
                ...u,
                has_fingerprint: u.has_fingerprint === 1,
                has_pin: u.has_pin === 1,
                pin_viewable: viewable.has(u.user_id),
                pin_requested: u.pin_requested === 1, // ✅ THÊM DÒNG NÀY ĐỂ MAP SANG BOOLEAN
                roles: rolesByUser[u.user_id] || [],
                role_names: roleNamesByUser[u.user_id] || [],
            }));
            res.json({ total: items.length, items });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/admin/users', async (req, res) => {
        try {
            let { user_id, username, password, full_name, rank_name, position, unit_id, status, clearance_level_id, role_id, roles } = req.body;
            const pool = await getPool();

            // ═══ SECURITY CHECK — CHẠY TRƯỚC KHI INSERT ═══
            if (!clearance_level_id) {
                return res.status(400).json({ error: 'Thiếu mức bảo mật' });
            }

            // ═══════════════════════════════════════════════════════════
            // [NEW] PHÂN QUYỀN TẠO USER: Admin → toàn quyền | IT → giới hạn
            // ═══════════════════════════════════════════════════════════
            const { NON_ADMIN_CREATABLE_ROLES } = require('./user-roles');
            
            const callerIsAdmin = (req.user?.roles || []).includes('ROL-01');
            const callerClearance = req.user?.clearance_level_id || 1;
            const targetClearance = parseInt(clearance_level_id, 10);
            const targetRoles = role_id ? [role_id] : (Array.isArray(roles) ? roles : []);

            if (!callerIsAdmin) {
                // 1. Không được tạo user cấp bảo mật cao hơn mình
                if (targetClearance > callerClearance) {
                    return res.status(403).json({
                        error: `Không thể tạo user có cấp bảo mật cao hơn bạn (Cấp ${callerClearance})`,
                        code: 'PERMISSION_DENIED',
                    });
                }

                // 2. [NEW] Chỉ được gán role trong whitelist (Trợ lý + Chỉ huy)
                const invalidRoles = targetRoles.filter(
                    (r) => r && !NON_ADMIN_CREATABLE_ROLES.includes(r)
                );
                if (invalidRoles.length > 0) {
                    return res.status(403).json({
                        error: `Bạn chỉ được tạo tài khoản với vai trò "Trợ lý" hoặc "Chỉ huy". Vai trò không hợp lệ: ${invalidRoles.join(', ')}`,
                        code: 'ROLE_NOT_ALLOWED',
                        allowed_roles: NON_ADMIN_CREATABLE_ROLES,
                    });
                }

                // 3. [NEW] Bắt buộc phải chọn 1 role (không được để trống)
                if (targetRoles.length === 0) {
                    return res.status(400).json({
                        error: 'Vui lòng chọn vai trò cho tài khoản mới (Trợ lý hoặc Chỉ huy).',
                        code: 'ROLE_REQUIRED',
                        allowed_roles: NON_ADMIN_CREATABLE_ROLES,
                    });
                }
            }

            // Auto-gen user_id
            if (!user_id || !user_id.trim()) {
                const allUsers = await pool.request().query('SELECT user_id FROM [USER]');
                const existingNums = new Set();
                for (const r of allUsers.recordset) {
                    const m = (r.user_id || '').match(/USR-(\d+)/i);
                    if (m) { const n = parseInt(m[1], 10); if (!isNaN(n) && n > 0) existingNums.add(n); }
                }
                let candidate = 1;
                while (existingNums.has(candidate)) candidate++;
                user_id = `USR-${String(candidate).padStart(3, '0')}`;
                if (!username || !username.trim()) username = user_id.toLowerCase();
            }

            if (!user_id || !full_name) return res.status(400).json({ error: 'Thiếu user_id hoặc full_name' });
            if (!username || !username.trim()) return res.status(400).json({ error: 'Thiếu username' });
            if (!password || password.length < 8) return res.status(400).json({ error: 'Mật khẩu cần ít nhất 8 ký tự' });

            const passwordHash = await bcrypt.hash(password, 10);
            await pool.request()
                .input('user_id', sql.VarChar(50), user_id.trim())
                .input('username', sql.VarChar(50), username.trim().toLowerCase())
                .input('full_name', sql.NVarChar(100), full_name)
                .input('rank', sql.NVarChar(50), rank_name || null)
                .input('position', sql.NVarChar(100), position || null)
                .input('unit_id', sql.NVarChar(50), unit_id || null)
                .input('status', sql.VarChar(20), status || 'active')
                .input('clearance_level_id', sql.Int, targetClearance)
                .input('password_hash', sql.VarChar(255), passwordHash)
                .query(`INSERT INTO [USER] (user_id, username, full_name, [rank], [position], unit_id, status, clearance_level_id, password_hash)
                        VALUES (@user_id, @username, @full_name, @rank, @position, @unit_id, @status, @clearance_level_id, @password_hash)`);

            for (const rId of targetRoles) {
                if (rId) {
                    await pool.request()
                        .input('u', sql.VarChar(50), user_id.trim())
                        .input('r', sql.VarChar(50), rId)
                        .query(`IF NOT EXISTS (SELECT 1 FROM USER_ROLE WHERE user_id = @u AND role_id = @r) INSERT INTO USER_ROLE (user_id, role_id) VALUES (@u, @r)`);
                }
            }

            await log(req, 'CREATE_USER', `Tạo user ${user_id} (${username})`);
            res.json({ success: true, user_id: user_id.trim(), username: username.trim().toLowerCase(), note: 'Tài khoản đã tạo.' });
        } catch (e) {
            if (e.message.includes('PRIMARY KEY')) return res.status(409).json({ error: 'user_id đã tồn tại' });
            if (e.message.includes('UQ_USER_USERNAME') || e.message.includes('UNIQUE')) return res.status(409).json({ error: 'Username đã tồn tại' });
            console.error('[POST /api/admin/users]', e);
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/admin/users/:id', async (req, res) => {
    try {
        const userId = req.params.id;
        // SECURITY: KHÔNG nhận role_id/roles — dùng POST /users/:id/roles
        const { full_name, rank_name, position, unit_id, status, clearance_level_id } = req.body;

        const pool = await getPool();

        const callerIsAdmin = (req.user?.roles || []).includes('ROL-01');
        const callerPerms = callerIsAdmin ? [] : await getUserPermissions(req.user.user_id);
        const canChangeClearance = callerIsAdmin || callerPerms.includes('USER_ROLE_ASSIGN');

        const targetUserRes = await pool.request()
            .input('u', sql.VarChar(50), userId)
            .query(`SELECT clearance_level_id, status FROM [USER] WHERE user_id = @u`);
        if (targetUserRes.recordset.length === 0) {
            return res.status(404).json({ error: 'Không tìm thấy user' });
        }
        const targetUser = targetUserRes.recordset[0];

        if (!canChangeClearance && clearance_level_id !== undefined &&
            parseInt(clearance_level_id, 10) !== targetUser.clearance_level_id) {
            return res.status(403).json({
                error: 'Chỉ người có quyền USER_ROLE_ASSIGN mới được đổi cấp độ bảo mật',
                code: 'PERMISSION_DENIED',
                required_permission: 'USER_ROLE_ASSIGN',
            });
        }

        const callerClearance = req.user?.clearance_level_id || 1;
        if (!callerIsAdmin && targetUser.clearance_level_id > callerClearance) {
            return res.status(403).json({
                error: `Không thể sửa user có cấp bảo mật cao hơn bạn (Cấp ${callerClearance})`,
            });
        }

        // ═══════════════════════════════════════════════════════════════
        // [SECURITY FIX v4.3.1] Chặn leo thang đặc quyền qua PUT
        // Kiểm tra GIÁ TRỊ MỚI của clearance_level_id không được vượt cấp
        // của người thực hiện (trừ Admin).
        // ═══════════════════════════════════════════════════════════════
        const newClearance =
            clearance_level_id !== undefined
                ? parseInt(clearance_level_id, 10)
                : targetUser.clearance_level_id;

        if (!callerIsAdmin && newClearance > callerClearance) {
            return res.status(403).json({
                error: `Không thể gán cấp bảo mật (Cấp ${newClearance}) cao hơn cấp của bạn (Cấp ${callerClearance})`,
                code: 'CLEARANCE_ESCALATION_DENIED',
                caller_clearance: callerClearance,
                requested_clearance: newClearance,
            });
        }

        // [SECURITY FIX v4.3.1] Bổ sung: Admin chỉ được đổi clearance
        // nếu có quyền USER_ROLE_ASSIGN — nếu Admin tối cao ROL-01 thì bypass.

        if (!callerIsAdmin && status !== undefined && status !== targetUser.status) {
            const targetIsAdmin = await pool.request()
                .input('u', sql.VarChar(50), userId)
                .query(`SELECT 1 FROM USER_ROLE WHERE user_id = @u AND role_id = 'ROL-01'`);
            if (targetIsAdmin.recordset.length > 0) {
                return res.status(403).json({
                    error: 'Chỉ Admin mới có thể đổi trạng thái tài khoản Admin khác',
                });
            }
        }

        const r = await pool.request()
            .input('user_id', sql.VarChar(50), userId)
            .input('full_name', sql.NVarChar(100), full_name)
            .input('rank', sql.NVarChar(50), rank_name || null)
            .input('position', sql.NVarChar(100), position || null)
            .input('unit_id', sql.NVarChar(50), unit_id || null)
            .input('status', sql.VarChar(20), status || targetUser.status || 'active')
            .input('clearance_level_id', sql.Int,
                canChangeClearance && clearance_level_id !== undefined
                    ? parseInt(clearance_level_id, 10)
                    : targetUser.clearance_level_id)
            .query(`UPDATE [USER] SET full_name=@full_name, [rank]=@rank, [position]=@position,
                    unit_id=@unit_id, status=@status, clearance_level_id=@clearance_level_id
                    WHERE user_id=@user_id`);
        if (r.rowsAffected[0] === 0) return res.status(404).json({ error: 'Không tìm thấy user' });

        // Nếu chuyển trạng thái từ 'locked'/'blocked' sang 'active' (Mở khóa qua form sửa):
        const oldStatus = (targetUser.status || '').trim().toLowerCase();
        const newStatus = (status || '').trim().toLowerCase();
        const isUnlocking = (oldStatus === 'locked' || oldStatus === 'blocked') && newStatus === 'active';

        if (isUnlocking) {
            // Xóa sạch trạng thái khóa và số lần nhập sai trong bảng USER
            await pool.request()
                .input('uid', sql.VarChar(50), userId)
                .query(`UPDATE [USER] SET failed_attempts = 0, locked_at = NULL, last_failed_at = NULL WHERE user_id = @uid`);

            // 🔄 RESET TOÀN BỘ VI PHẠM CHỤP MÀN HÌNH VÀ KHÓA TÀI KHOẢN VỀ 0 LẦN
            await pool.request()
                .input('uid', sql.VarChar(50), userId)
                .query(`
                    UPDATE ACCESS_LOG 
                    SET [action] = 'SCREENSHOT_RESOLVED',
                        note = ISNULL(note, '') + ' [ĐÃ ĐƯỢC ADMIN MỞ KHÓA & RESET VI PHẠM]'
                    WHERE user_id = @uid AND [action] IN ('SCREENSHOT_ATTEMPT', 'ACCOUNT_LOCKED')
                `);

            const adminUserRes = await pool.request()
                .input('aid', sql.VarChar(50), req.user?.user_id || '')
                .query(`SELECT user_id, full_name FROM [USER] WHERE user_id = @aid`);
            const adminUser = adminUserRes.recordset[0];
            const adminDesc = adminUser?.full_name ? `${adminUser.full_name} (${req.user?.user_id})` : (req.user?.user_id || 'Quản trị viên');
            const targetDesc = full_name ? `${full_name} (${userId})` : userId;

            await log(req, 'UNLOCK_USER', `Quản trị viên ${adminDesc} đã mở khóa tài khoản cho ${targetDesc}`);
        } else {
            await log(req, 'UPDATE_USER', `Sửa user ${userId}`);
        }
        _invalidateUser(userId);
        const trangThaiSau = status || targetUser.status || 'active';
        const capSau = canChangeClearance && clearance_level_id !== undefined ? parseInt(clearance_level_id, 10) : targetUser.clearance_level_id;
        if (trangThaiSau !== 'active') await _thuHoiPhien(req, userId, 'ACCOUNT_LOCKED');
        else if (capSau !== targetUser.clearance_level_id) await _thuHoiPhien(req, userId);
        res.json({ success: true, reset_violations: isUnlocking });
    } catch (e) {
        console.error('[PUT /api/admin/users/:id]', e);
        res.status(500).json({ error: e.message });
    }
});

    app.delete('/api/admin/users/:id', async (req, res) => {
        try {
            const pool = await getPool();
            const uid = req.params.id;
            const callerIsAdmin = (req.user?.roles || []).includes('ROL-01');
            const callerClearance = req.user?.clearance_level_id || 1;

            // SECURITY: Không xóa user cấp cao hơn mình
            if (!callerIsAdmin) {
                const targetRes = await pool.request()
                    .input('u', sql.VarChar(50), uid)
                    .query(`SELECT clearance_level_id FROM [USER] WHERE user_id = @u`);
                if (targetRes.recordset.length === 0) return res.status(404).json({ error: 'Không tìm thấy user' });
                if (targetRes.recordset[0].clearance_level_id > callerClearance) {
                    return res.status(403).json({
                        error: `Không thể xóa user có cấp bảo mật cao hơn bạn (Cấp ${callerClearance})`,
                        code: 'PERMISSION_DENIED',
                    });
                }
            }

            await _thuHoiPhien(req, uid);
            await pool.request().input('u', sql.VarChar(50), uid).query(`DELETE FROM USER_FINGERPRINT WHERE user_id = @u`);
            await pool.request().input('u', sql.VarChar(50), uid).query(`DELETE FROM USER_ROLE WHERE user_id = @u`);
            await pool.request().input('u', sql.VarChar(50), uid).query(`DELETE FROM USER_PERMISSION WHERE user_id = @u`);
            await pool.request().input('u', sql.VarChar(50), uid).query(`DELETE FROM USER_SESSION WHERE user_id = @u`);
            await pool.request().input('u', sql.VarChar(50), uid).query(`UPDATE ACCESS_LOG SET user_id = NULL WHERE user_id = @u`);
            await pool.request().input('u', sql.VarChar(50), uid).query(`UPDATE DOCUMENT SET uploaded_by = NULL WHERE uploaded_by = @u`);
            const r = await pool.request().input('u', sql.VarChar(50), uid).query(`DELETE FROM [USER] WHERE user_id = @u`);
            if (r.rowsAffected[0] === 0) return res.status(404).json({ error: 'Không tìm thấy user' });
            await log(req, 'DELETE_USER', `Xóa user ${uid}`);
            _invalidateUser(uid);
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.put('/api/admin/users/:id/credentials', async (req, res) => {
    try {
        const userId = req.params.id;
        const { username, password } = req.body;
        const callerIsAdmin = (req.user?.roles || []).includes('ROL-01');
        if (!callerIsAdmin) {
            return res.status(403).json({
                error: 'Chỉ Quản trị viên tối cao được đổi mật khẩu quân nhân. ' +
                       'Cán bộ IT vui lòng liên hệ Admin để thực hiện.',
                code: 'CREDENTIALS_ADMIN_ONLY',
            });
        }

        if (!username || !username.trim()) {
            return res.status(400).json({ error: 'Thiếu username' });
        }

        const pool = await getPool();
        // ⚠️ KHÔNG khai báo lại callerIsAdmin — đã có ở trên
        const callerClearance = req.user?.clearance_level_id || 1;

        const chk = await pool.request()
            .input('u', sql.VarChar(50), userId)
            .query(`SELECT user_id, clearance_level_id FROM [USER] WHERE user_id = @u`);
        if (chk.recordset.length === 0) return res.status(404).json({ error: 'Không tìm thấy user' });

        // [defense-in-depth] Không đổi password user cấp cao hơn mình
        // Sau guard trên, callerIsAdmin luôn === true → block này thực tế
        // không trigger, nhưng giữ để phòng trường hợp logic ROL-01 thay đổi.
        if (!callerIsAdmin && chk.recordset[0].clearance_level_id > callerClearance) {
            return res.status(403).json({
                error: `Không thể đổi tài khoản user có cấp bảo mật cao hơn bạn (Cấp ${callerClearance})`,
                code: 'PERMISSION_DENIED',
            });
        }

        const reqUpdate = pool.request()
            .input('u', sql.VarChar(50), userId)
            .input('un', sql.VarChar(50), username.trim().toLowerCase());
        let query = `UPDATE [USER] SET username = @un`;

        if (password && password.trim()) {
            if (password.length < 8) return res.status(400).json({ error: 'Mật khẩu cần ít nhất 8 ký tự' });
            const hash = await bcrypt.hash(password, 10);
            reqUpdate.input('ph', sql.VarChar(255), hash);
            query += `, password_hash = @ph`;
        }
        query += ` WHERE user_id = @u`;
        await reqUpdate.query(query);

        if (password && password.trim()) {
            await _thuHoiPhien(req, userId, 'PASSWORD_CHANGED', userId === req.user.user_id ? req.user.raw_token : null);
        }
        await log(req, 'UPDATE_CREDENTIALS', `Cập nhật tài khoản ${userId} (username: ${username})`);
        res.json({ success: true, user_id: userId, username: username.trim().toLowerCase() });
    } catch (e) {
        if (e.message.includes('UQ_USER_USERNAME') || e.message.includes('UNIQUE')) return res.status(409).json({ error: 'Username đã tồn tại' });
        console.error('[PUT /api/admin/users/:id/credentials]', e);
        res.status(500).json({ error: e.message });
    }
});

    // ═══════════════════════════════════════════════════════════
    // 2. USER_ROLE — assign / revoke
    // ═══════════════════════════════════════════════════════════
    app.get('/api/admin/users/:id/roles', async (req, res) => {
        try {
            const pool = await getPool();
            const r = await pool.request()
                .input('u', sql.VarChar(50), req.params.id)
                .query(`SELECT r.role_id, r.name FROM USER_ROLE ur JOIN [ROLE] r ON r.role_id = ur.role_id WHERE ur.user_id = @u`);
            res.json({ items: r.recordset });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/admin/users/:id/roles', async (req, res) => {
        const userId = req.params.id;
        const { role_id, duration_days, expires_at, force_revoke } = req.body;
        try {
            const pool = await getPool();

            // ═══ SECURITY CHECK ═══
            const callerIsAdmin = (req.user?.roles || []).includes('ROL-01');
            if (!force_revoke && role_id !== 'ROL-01') {
            const adminCheck = await pool.request()
                .input('uid', sql.VarChar(50), userId)
                .query(`SELECT 1 FROM USER_ROLE WHERE user_id = @uid AND role_id = 'ROL-01'`);
            const targetIsAdmin = adminCheck.recordset.length > 0;

            if (targetIsAdmin) {
                return res.status(403).json({
                    error: 'Người dùng có vai trò Quản trị viên, không thể sửa',
                    code: 'ADMIN_ROLE_LOCKED',
                });
            }
        }
            // 1. Không cho gán ROL-01 nếu caller không phải Admin
            if (!callerIsAdmin && !force_revoke && role_id === 'ROL-01') {
                return res.status(403).json({
                    error: 'Chỉ Admin mới có thể gán vai trò Admin (ROL-01)',
                    code: 'PERMISSION_DENIED',
                });
            }

            // 2. Không cho tự gán role cho chính mình (trừ Admin)
            if (!callerIsAdmin && userId === req.user.user_id && !force_revoke) {
                return res.status(403).json({
                    error: 'Không thể tự thay đổi vai trò của chính mình',
                    code: 'PERMISSION_DENIED',
                });
            }

            // 3. Không cho gỡ role Admin của người khác (trừ Admin)
            if (!callerIsAdmin && force_revoke && role_id === 'ROL-01') {
                return res.status(403).json({
                    error: 'Không thể gỡ vai trò Admin của người khác',
                    code: 'PERMISSION_DENIED',
                });
            }

            if (force_revoke) {
                await pool.request()
                    .input('uid', sql.VarChar(50), userId)
                    .input('rid', sql.VarChar(50), role_id)
                    .query(`DELETE FROM USER_ROLE WHERE user_id = @uid AND role_id = @rid`);
                await writeAccessLog({ userId: req.user.user_id, fileId: null, action: 'REVOKE_ROLE', ip: getClientIp(req), note: `Thu hồi quyền ${role_id} của ${userId}` });
                _invalidateUser(userId);
                await _thuHoiPhien(req, userId);
                return res.json({ success: true, revoked: true });
            }

            let finalExpiresAt = null;
            if (expires_at) {
                finalExpiresAt = new Date(expires_at);
                finalExpiresAt.setHours(23, 59, 59, 999);
            } else if (duration_days !== undefined && duration_days !== null) {
                if (Number(duration_days) > 0) {
                    finalExpiresAt = new Date();
                    finalExpiresAt.setDate(finalExpiresAt.getDate() + Number(duration_days));
                }
            }
            if (finalExpiresAt && finalExpiresAt <= new Date()) {
                return res.status(400).json({ error: 'Ngày hết hạn phải lớn hơn thời điểm hiện tại.', code: 'INVALID_EXPIRY' });
            }

            // Chỉ gia hạn vai trò đang giữ thì không ngắt phiên
            const daCo = (await pool.request()
                .input('uid', sql.VarChar(50), userId)
                .input('rid', sql.VarChar(50), role_id)
                .query(`SELECT 1 AS ok FROM USER_ROLE WHERE user_id = @uid AND role_id = @rid`)).recordset.length > 0;

            await pool.request()
                .input('uid', sql.VarChar(50), userId)
                .input('rid', sql.VarChar(50), role_id)
                .input('exp', sql.DateTime, finalExpiresAt)
                .query(`MERGE USER_ROLE AS target USING (SELECT @uid AS user_id, @rid AS role_id) AS source
                        ON target.user_id = source.user_id AND target.role_id = source.role_id
                        WHEN MATCHED THEN UPDATE SET expires_at = CASE
                            WHEN @exp IS NULL THEN NULL
                            WHEN target.expires_at IS NULL THEN NULL
                            WHEN @exp > target.expires_at THEN @exp
                            ELSE target.expires_at END
                        WHEN NOT MATCHED THEN INSERT (user_id, role_id, expires_at) VALUES (@uid, @rid, @exp);`);

            const result = await pool.request()
                .input('uid', sql.VarChar(50), userId)
                .input('rid', sql.VarChar(50), role_id)
                .query(`SELECT expires_at FROM USER_ROLE WHERE user_id = @uid AND role_id = @rid`);
            const actualExpiresAt = result.recordset[0]?.expires_at;

            await writeAccessLog({
                userId: req.user.user_id, fileId: null, action: 'ASSIGN_ROLE', ip: getClientIp(req),
                note: `Cấp quyền ${role_id} cho ${userId} ${actualExpiresAt ? `(Hết hạn: ${new Date(actualExpiresAt).toLocaleDateString('vi-VN')})` : '(Vĩnh viễn)'}`,
            });
            _invalidateUser(userId);
            if (!daCo) await _thuHoiPhien(req, userId);

            res.json({ success: true, role_id, expires_at: actualExpiresAt });
        } catch (err) {
            console.error('[assign-role]', err);
            res.status(500).json({ error: err.message });
        }
    });

    // PUT — đặt tập vai trò của user trong 1 transaction. Quyền của user = HỢP quyền của mọi vai trò.
    // Vai trò đang giữ được GIỮ NGUYÊN (kể cả hạn dùng riêng); chỉ gỡ vai trò không còn trong danh sách
    // và thêm vai trò mới (expires_at nếu có chỉ áp cho vai trò mới thêm).
    app.put('/api/admin/users/:id/roles', async (req, res) => {
        const userId = req.params.id;
        const { roles, expires_at } = req.body || {};
        if (!Array.isArray(roles) || roles.some(r => typeof r !== 'string' || !r.trim())) {
            return res.status(400).json({ error: 'roles phải là mảng role_id hợp lệ', code: 'INVALID_ROLES' });
        }
        const newRoles = [...new Set(roles.map(r => r.trim()))];
        let tx;
        try {
            const pool = await getPool();
            const callerIsAdmin = (req.user?.roles || []).includes('ROL-01');

            const userChk = await pool.request().input('u', sql.VarChar(50), userId)
                .query(`SELECT user_id FROM [USER] WHERE user_id = @u`);
            if (!userChk.recordset.length) return res.status(404).json({ error: 'Không tìm thấy user' });

            const curRes = await pool.request().input('u', sql.VarChar(50), userId)
                .query(`SELECT role_id FROM USER_ROLE WHERE user_id = @u`);
            const currentRoles = curRes.recordset.map(r => r.role_id);
            const targetIsAdmin = currentRoles.includes('ROL-01');
            const touchesAdmin = targetIsAdmin !== newRoles.includes('ROL-01');

            if (!callerIsAdmin) {
                if (targetIsAdmin) return res.status(403).json({ error: 'Người dùng có vai trò Quản trị viên, không thể sửa', code: 'ADMIN_ROLE_LOCKED' });
                if (touchesAdmin) return res.status(403).json({ error: 'Chỉ Admin mới có thể gán vai trò Admin (ROL-01)', code: 'PERMISSION_DENIED' });
                if (userId === req.user.user_id) return res.status(403).json({ error: 'Không thể tự thay đổi vai trò của chính mình', code: 'PERMISSION_DENIED' });
            }

            if (newRoles.length) {
                const valid = await pool.request().query(`SELECT role_id FROM [ROLE]`);
                const known = new Set(valid.recordset.map(r => r.role_id));
                const bad = newRoles.filter(r => !known.has(r));
                if (bad.length) return res.status(400).json({ error: `Vai trò không tồn tại: ${bad.join(', ')}`, code: 'ROLE_NOT_FOUND' });
            }

            let finalExpiresAt = null;
            if (expires_at) {
                finalExpiresAt = new Date(expires_at);
                if (isNaN(finalExpiresAt.getTime())) return res.status(400).json({ error: 'Ngày hết hạn không hợp lệ.', code: 'INVALID_EXPIRY' });
                finalExpiresAt.setHours(23, 59, 59, 999);
                if (finalExpiresAt <= new Date()) return res.status(400).json({ error: 'Ngày hết hạn phải lớn hơn thời điểm hiện tại.', code: 'INVALID_EXPIRY' });
            }

            tx = new sql.Transaction(pool);
            await tx.begin();
            try {
                // 1) Gỡ các vai trò không còn trong danh sách mới
                const delReq = new sql.Request(tx).input('u', sql.VarChar(50), userId);
                let delSql = `DELETE FROM USER_ROLE WHERE user_id = @u`;
                if (newRoles.length) {
                    const names = newRoles.map((rid, i) => { delReq.input(`k${i}`, sql.VarChar(50), rid); return `@k${i}`; });
                    delSql += ` AND role_id NOT IN (${names.join(',')})`;
                }
                await delReq.query(delSql);
                // 2) Thêm vai trò mới (vai trò đã có thì giữ nguyên)
                for (const rid of newRoles) {
                    if (currentRoles.includes(rid)) continue;
                    await new sql.Request(tx)
                        .input('u', sql.VarChar(50), userId)
                        .input('r', sql.VarChar(50), rid)
                        .input('exp', sql.DateTime, finalExpiresAt)
                        .query(`INSERT INTO USER_ROLE (user_id, role_id, expires_at) VALUES (@u, @r, @exp)`);
                }
                await tx.commit();
            } catch (dbErr) {
                try { await tx.rollback(); } catch (_) {}
                if (dbErr.message.includes('The transaction ended in the trigger') || dbErr.message.includes('Không thể gỡ vai trò Admin')) {
                    return res.status(403).json({
                        error: 'Hệ thống từ chối thay đổi. Tài khoản này đang giữ vai trò Quản trị viên cuối cùng hoặc bị khóa bởi quy tắc bảo vệ.',
                        code: 'TRIGGER_BLOCKED',
                    });
                }
                throw dbErr;
            }

            await log(req, 'ASSIGN_ROLE', `Đặt vai trò của ${userId}: [${currentRoles.join(', ')}] → [${newRoles.join(', ')}]`);
            _invalidateUser(userId);
            if (currentRoles.length !== newRoles.length || newRoles.some(r => !currentRoles.includes(r))) await _thuHoiPhien(req, userId);
            res.json({ success: true, roles: newRoles, expires_at: finalExpiresAt });
        } catch (e) {
            console.error('[set-user-roles]', e);
            res.status(500).json({ error: e.message });
        }
    });

        app.delete('/api/admin/users/:id/roles/:roleId', async (req, res) => {
        try {
            const userId = req.params.id;
            const roleId = req.params.roleId;
            const callerIsAdmin = (req.user?.roles || []).includes('ROL-01');

            // SECURITY: Không cho gỡ role Admin của người khác (trừ Admin)
            if (!callerIsAdmin && roleId === 'ROL-01') {
                return res.status(403).json({
                    error: 'Không thể gỡ vai trò Admin của người khác',
                    code: 'PERMISSION_DENIED',
                });
            }

            const pool = await getPool();
            
            // ✅ FIX: Bọc try/catch để bắt lỗi Trigger từ SQL Server
            try {
                await pool.request()
                    .input('u', sql.VarChar(50), userId)
                    .input('r', sql.VarChar(50), roleId)
                    .query(`DELETE FROM USER_ROLE WHERE user_id=@u AND role_id=@r`);
            } catch (dbErr) {
                if (dbErr.message.includes('The transaction ended in the trigger') || dbErr.message.includes('Không thể gỡ vai trò Admin')) {
                    return res.status(403).json({ 
                        error: 'Hệ thống từ chối gỡ vai trò này. Tài khoản này đang giữ vai trò Quản trị viên cuối cùng hoặc bị khóa bởi quy tắc bảo vệ.', 
                        code: 'TRIGGER_BLOCKED' 
                    });
                }
                throw dbErr; // Nếu là lỗi DB khác thì ném ra ngoài
            }

            await log(req, 'REVOKE_ROLE', `Bỏ role ${roleId} của user ${userId}`);
            _invalidateUser(userId);
            await _thuHoiPhien(req, userId);
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ═══════════════════════════════════════════════════════════
    // 2b. USER_PERMISSION — gán / gỡ quyền trực tiếp
    // ═══════════════════════════════════════════════════════════
    app.get('/api/admin/users/:id/permissions', async (req, res) => {
        try {
            const pool = await getPool();
            const userId = req.params.id;
            const chk = await pool.request().input('u', sql.VarChar(50), userId).query(`SELECT user_id FROM [USER] WHERE user_id = @u`);
            if (chk.recordset.length === 0) return res.status(404).json({ error: 'Không tìm thấy user' });

            const fromRoles = await pool.request()
                .input('u', sql.VarChar(50), userId)
                .query(`SELECT p.permission_id, p.code, p.description, p.group_code, p.sort_order,
                        p.subgroup_key, p.subgroup_label, p.subgroup_order, p.subgroup_tone,
                        r.role_id, r.[name] AS role_name, ur.expires_at AS role_expires_at
                        FROM USER_ROLE ur
                        JOIN [ROLE] r ON r.role_id = ur.role_id
                        JOIN ROLE_PERMISSION rp ON rp.role_id = ur.role_id
                        JOIN [PERMISSION] p ON p.permission_id = rp.permission_id
                        WHERE ur.user_id = @u AND (ur.expires_at IS NULL OR ur.expires_at > GETDATE())
                        ORDER BY p.sort_order, p.subgroup_order, p.code`);

            const directGrants = await pool.request()
                .input('u', sql.VarChar(50), userId)
                .query(`SELECT up.permission_id, p.code, p.description, p.group_code, p.sort_order,
                        p.subgroup_key, p.subgroup_label, p.subgroup_order, p.subgroup_tone,
                        up.granted_by, up.granted_at, up.expires_at, up.note
                        FROM USER_PERMISSION up
                        JOIN [PERMISSION] p ON p.permission_id = up.permission_id
                        WHERE up.user_id = @u AND (up.expires_at IS NULL OR up.expires_at > GETDATE())
                        ORDER BY p.sort_order, p.subgroup_order, p.code`);

            const codeSet = new Set();
            for (const r of fromRoles.recordset) codeSet.add(r.code);
            for (const d of directGrants.recordset) codeSet.add(d.code);

            res.json({
                user_id: userId,
                effective_codes: Array.from(codeSet).sort(),
                from_roles: fromRoles.recordset,
                direct_grants: directGrants.recordset,
            });
        } catch (e) {
            console.error('[GET /api/admin/users/:id/permissions]', e);
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/admin/users/:id/permissions', async (req, res) => {
        try {
            const userId = req.params.id;
            const { permission_id, expires_at, note } = req.body;
            if (!permission_id) return res.status(400).json({ error: 'Thiếu permission_id' });

            const pool = await getPool();
            const chkUser = await pool.request().input('u', sql.VarChar(50), userId).query(`SELECT user_id FROM [USER] WHERE user_id = @u`);
            if (chkUser.recordset.length === 0) return res.status(404).json({ error: 'Không tìm thấy user' });

            const chkPerm = await pool.request().input('p', sql.VarChar(50), permission_id).query(`SELECT permission_id FROM [PERMISSION] WHERE permission_id = @p`);
            if (chkPerm.recordset.length === 0) return res.status(404).json({ error: 'Không tìm thấy permission' });

            let finalExpiresAt = null;
            if (expires_at) {
                finalExpiresAt = new Date(expires_at);
                finalExpiresAt.setHours(23, 59, 59, 999);
                if (finalExpiresAt <= new Date()) {
                    return res.status(400).json({ error: 'Ngày hết hạn phải lớn hơn hiện tại.', code: 'INVALID_EXPIRY' });
                }
            }

            await pool.request()
                .input('u', sql.VarChar(50), userId)
                .input('p', sql.VarChar(50), permission_id)
                .input('by', sql.VarChar(50), req.user.user_id)
                .input('exp', sql.DateTime, finalExpiresAt)
                .input('n', sql.NVarChar(255), note || null)
                .query(`MERGE USER_PERMISSION AS target USING (SELECT @u AS user_id, @p AS permission_id) AS source
                        ON target.user_id = source.user_id AND target.permission_id = source.permission_id
                        WHEN MATCHED THEN UPDATE SET granted_by = @by,
                            expires_at = CASE
                                WHEN @exp IS NULL THEN NULL
                                WHEN target.expires_at IS NULL THEN NULL
                                WHEN @exp > target.expires_at THEN @exp
                                ELSE target.expires_at END,
                            note = COALESCE(@n, target.note)
                        WHEN NOT MATCHED THEN INSERT (user_id, permission_id, granted_by, expires_at, note)
                            VALUES (@u, @p, @by, @exp, @n);`);

            const result = await pool.request()
                .input('u', sql.VarChar(50), userId)
                .input('p', sql.VarChar(50), permission_id)
                .query(`SELECT expires_at FROM USER_PERMISSION WHERE user_id = @u AND permission_id = @p`);
            const actualExpiresAt = result.recordset[0]?.expires_at;

            await writeAccessLog({
                userId: req.user.user_id, fileId: null, action: 'GRANT_PERMISSION', ip: getClientIp(req),
                note: `Gán quyền ${permission_id} cho ${userId} ${actualExpiresAt ? `(Hết hạn: ${new Date(actualExpiresAt).toLocaleDateString('vi-VN')})` : '(Vĩnh viễn)'}`,
            });
            _invalidateUser(userId);
            res.json({ success: true, user_id: userId, permission_id, expires_at: actualExpiresAt });
        } catch (e) {
            console.error('[POST /api/admin/users/:id/permissions]', e);
            res.status(500).json({ error: e.message });
        }
    });

    app.delete('/api/admin/users/:id/permissions/:permId', async (req, res) => {
        try {
            const pool = await getPool();
            const r = await pool.request()
                .input('u', sql.VarChar(50), req.params.id)
                .input('p', sql.VarChar(50), req.params.permId)
                .query(`DELETE FROM USER_PERMISSION WHERE user_id = @u AND permission_id = @p`);
            if (r.rowsAffected[0] === 0) return res.status(404).json({ error: 'User chưa được grant quyền này' });

            await writeAccessLog({
                userId: req.user.user_id, fileId: null, action: 'REVOKE_PERMISSION', ip: getClientIp(req),
                note: `Thu hồi quyền ${req.params.permId} của ${req.params.id}`,
            });
            _invalidateUser(req.params.id);
            res.json({ success: true, user_id: req.params.id, permission_id: req.params.permId });
        } catch (e) {
            console.error('[DELETE /api/admin/users/:id/permissions/:permId]', e);
            res.status(500).json({ error: e.message });
        }
    });

    // ═══════════════════════════════════════════════════════════
    // 3. ROLE CRUD
    // ═══════════════════════════════════════════════════════════
    app.get('/api/admin/roles', async (req, res) => {
        try {
            const pool = await getPool();
            const r = await pool.request().query(`SELECT role_id, name FROM [ROLE] ORDER BY role_id`);
            res.json({ items: r.recordset });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ═══════════════════════════════════════════════════════════
    // [NEW] Trả về role mà user hiện tại ĐƯỢC PHÉP gán khi tạo user
    // Admin (ROL-01): trả về TẤT CẢ roles
    // IT (non-admin): chỉ trả về Trợ lý + Chỉ huy
    // ═══════════════════════════════════════════════════════════
    app.get('/api/admin/creatable-roles', async (req, res) => {
        try {
            const { NON_ADMIN_CREATABLE_ROLES } = require('./user-roles');
            const callerIsAdmin = (req.user?.roles || []).includes('ROL-01');
            
            const pool = await getPool();
            const allRolesRes = await pool.request().query(
                `SELECT role_id, name FROM [ROLE] ORDER BY role_id`
            );
            const allRoles = allRolesRes.recordset;

            // Admin → tất cả roles
            if (callerIsAdmin) {
                return res.json({
                    items: allRoles,
                    is_admin: true,
                    note: 'Toàn quyền chọn mọi vai trò',
                });
            }

            // IT → chỉ Trợ lý + Chỉ huy
            const filtered = allRoles.filter((r) =>
                NON_ADMIN_CREATABLE_ROLES.includes(r.role_id)
            );

            return res.json({
                items: filtered,
                is_admin: false,
                note: 'Chỉ được gán vai trò Trợ lý hoặc Chỉ huy',
            });
        } catch (e) {
            console.error('[GET /api/admin/creatable-roles]', e);
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/admin/roles', async (req, res) => {
        try {
            let { role_id, name } = req.body;
            const pool = await getPool();
            if (!role_id || !role_id.trim()) {
                const allRoles = await pool.request().query('SELECT role_id FROM [ROLE]');
                const existingNums = new Set();
                for (const r of allRoles.recordset) {
                    const m = (r.role_id || '').match(/ROL-(\d+)/i);
                    if (m) { const n = parseInt(m[1], 10); if (!isNaN(n) && n > 0) existingNums.add(n); }
                }
                let candidate = 1;
                while (existingNums.has(candidate)) candidate++;
                role_id = `ROL-${String(candidate).padStart(2, '0')}`;
            }
            if (!name || !name.trim()) return res.status(400).json({ error: 'Thiếu tên vai trò' });
            await pool.request()
                .input('id', sql.VarChar(50), role_id)
                .input('n', sql.NVarChar(100), name.trim())
                .query(`INSERT INTO [ROLE] (role_id, name) VALUES (@id, @n)`);
            res.json({ success: true, role_id });
        } catch (e) {
            if (e.message.includes('PRIMARY KEY')) return res.status(409).json({ error: 'role_id đã tồn tại' });
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/admin/roles/:id', async (req, res) => {
        try {
            const { name } = req.body;
            const pool = await getPool();
            const r = await pool.request()
                .input('id', sql.VarChar(50), req.params.id)
                .input('n', sql.NVarChar(100), name)
                .query(`UPDATE [ROLE] SET name=@n WHERE role_id=@id`);
            if (r.rowsAffected[0] === 0) return res.status(404).json({ error: 'Không tìm thấy' });
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.delete('/api/admin/roles/:id', async (req, res) => {
        try {
            const pool = await getPool();
            const id = req.params.id;
            if (id === 'ROL-01') {
                return res.status(403).json({ error: 'Không thể xóa vai trò Admin (ROL-01)' });
            }
            const dangGiu = (await pool.request().input('id', sql.VarChar(50), id)
                .query(`SELECT user_id FROM USER_ROLE WHERE role_id = @id`)).recordset;
            await pool.request().input('id', sql.VarChar(50), id).query(`DELETE FROM USER_ROLE WHERE role_id = @id`);
            await pool.request().input('id', sql.VarChar(50), id).query(`DELETE FROM ROLE_PERMISSION WHERE role_id = @id`);
            const r = await pool.request().input('id', sql.VarChar(50), id).query(`DELETE FROM [ROLE] WHERE role_id = @id`);
            if (r.rowsAffected[0] === 0) return res.status(404).json({ error: 'Không tìm thấy' });
            _invalidateAll();
            for (const u of dangGiu) await _thuHoiPhien(req, u.user_id);
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ═══════════════════════════════════════════════════════════
    // 4. PERMISSION CRUD
    // ═══════════════════════════════════════════════════════════
    app.get('/api/admin/permissions', async (req, res) => {
        try {
            const pool = await getPool();
            const r = await pool.request().query(`
                SELECT permission_id, code, description, group_code, is_system, sort_order,
                       subgroup_key, subgroup_label, subgroup_order, subgroup_tone
                FROM [PERMISSION]
                ORDER BY sort_order, group_code, subgroup_order, code
            `);
            res.json({ items: r.recordset });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/admin/permissions', async (req, res) => {
        try {
            const { permission_id, code, description, group_code, sort_order, subgroup_key, subgroup_label, subgroup_order, subgroup_tone } = req.body;
            if (!permission_id || !code) return res.status(400).json({ error: 'Thiếu permission_id/code' });
            const pool = await getPool();
            const tone = ['read', 'write', 'security', 'danger'].includes(subgroup_tone) ? subgroup_tone : 'read';
            const finalKey = subgroup_key?.trim() || `${(group_code || 'system').toLowerCase()}-custom`;
            const finalLabel = subgroup_label?.trim() || 'Tùy chỉnh';
            const finalOrder = typeof subgroup_order === 'number' ? subgroup_order : 50;

            await pool.request()
                .input('id', sql.VarChar(50), permission_id)
                .input('c', sql.VarChar(50), code)
                .input('d', sql.NVarChar(200), description || null)
                .input('g', sql.VarChar(30), group_code || 'SYSTEM')
                .input('so', sql.Int, sort_order || 0)
                .input('sk', sql.VarChar(30), finalKey)
                .input('sl', sql.NVarChar(50), finalLabel)
                .input('sor', sql.Int, finalOrder)
                .input('st', sql.VarChar(20), tone)
                .query(`INSERT INTO [PERMISSION] (permission_id, code, description, group_code, sort_order, subgroup_key, subgroup_label, subgroup_order, subgroup_tone)
                        VALUES (@id, @c, @d, @g, @so, @sk, @sl, @sor, @st)`);
            _invalidateAll();
            res.json({ success: true });
        } catch (e) {
            if (e.message.includes('PRIMARY KEY') || e.message.includes('UNIQUE')) return res.status(409).json({ error: 'Trùng id hoặc code' });
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/admin/permissions/reorder', async (req, res) => {
        try {
            const { items } = req.body;
            if (!Array.isArray(items)) {
                return res.status(400).json({ error: 'items phải là một mảng danh sách quyền và sort_order' });
            }
            const pool = await getPool();
            const transaction = new sql.Transaction(pool);
            await transaction.begin();
            try {
                for (const it of items) {
                    if (it.permission_id && typeof it.sort_order === 'number') {
                        await new sql.Request(transaction)
                            .input('id', sql.VarChar(50), it.permission_id)
                            .input('so', sql.Int, it.sort_order)
                            .query(`UPDATE [PERMISSION] SET sort_order = @so WHERE permission_id = @id`);
                    }
                }
                await transaction.commit();
                _invalidateAll();

                if (typeof writeAccessLog === 'function') {
                    writeAccessLog({
                        user_id: req.user?.user_id,
                        action: 'PERMISSION_REORDER',
                        resource: 'PERMISSION',
                        details: `Sắp xếp lại thứ tự cho ${items.length} quyền`,
                        severity: 'Info',
                        ip: req.ip,
                    }).catch(() => {});
                }

                res.json({ success: true, updated: items.length });
            } catch (err) {
                await transaction.rollback();
                throw err;
            }
        } catch (e) {
            console.error('[PUT /api/admin/permissions/reorder]', e);
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/admin/permissions/:id', async (req, res) => {
        try {
            const { description, group_code, sort_order, subgroup_key, subgroup_label, subgroup_order, subgroup_tone } = req.body;
            const pool = await getPool();
            const r = await pool.request()
                .input('id', sql.VarChar(50), req.params.id)
                .input('d', sql.NVarChar(200), description || null)
                .input('g', sql.VarChar(30), group_code || 'SYSTEM')
                .input('so', sql.Int, sort_order || 0)
                .input('sk', sql.VarChar(30), subgroup_key || null)
                .input('sl', sql.NVarChar(50), subgroup_label || null)
                .input('sor', sql.Int, subgroup_order ?? 50)
                .input('st', sql.VarChar(20), ['read', 'write', 'security', 'danger'].includes(subgroup_tone) ? subgroup_tone : 'read')
                .query(`UPDATE [PERMISSION] SET description = @d, group_code = @g, sort_order = @so, subgroup_key = @sk, subgroup_label = @sl, subgroup_order = @sor, subgroup_tone = @st WHERE permission_id = @id`);
            if (r.rowsAffected[0] === 0) return res.status(404).json({ error: 'Không tìm thấy' });
            _invalidateAll();
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.delete('/api/admin/permissions/:id', async (req, res) => {
        try {
            const pool = await getPool();
            const id = req.params.id;
            const chk = await pool.request().input('id', sql.VarChar(50), id).query(`SELECT is_system FROM [PERMISSION] WHERE permission_id = @id`);
            if (chk.recordset.length === 0) return res.status(404).json({ error: 'Không tìm thấy' });
            if (chk.recordset[0].is_system) {
                return res.status(403).json({ error: 'Không thể xóa quyền hệ thống (is_system=1)' });
            }
            await pool.request().input('id', sql.VarChar(50), id).query(`DELETE FROM ROLE_PERMISSION WHERE permission_id = @id`);
            await pool.request().input('id', sql.VarChar(50), id).query(`DELETE FROM USER_PERMISSION WHERE permission_id = @id`);
            await pool.request().input('id', sql.VarChar(50), id).query(`DELETE FROM [PERMISSION] WHERE permission_id = @id`);
            _invalidateAll();
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ═══════════════════════════════════════════════════════════
    // 5. ROLE_PERMISSION — assign / revoke
    // ═══════════════════════════════════════════════════════════
    app.get('/api/admin/roles/:id/permissions', async (req, res) => {
        try {
            const pool = await getPool();
            const r = await pool.request()
                .input('r', sql.VarChar(50), req.params.id)
                .query(`SELECT p.permission_id, p.code, p.description FROM ROLE_PERMISSION rp JOIN [PERMISSION] p ON p.permission_id = rp.permission_id WHERE rp.role_id = @r`);
            res.json({ items: r.recordset });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/admin/roles/:id/permissions', async (req, res) => {
        try {
            const { permission_id } = req.body;
            const pool = await getPool();
            await pool.request()
                .input('r', sql.VarChar(50), req.params.id)
                .input('p', sql.VarChar(50), permission_id)
                .query(`INSERT INTO ROLE_PERMISSION (role_id, permission_id) VALUES (@r, @p)`);
            const users = await pool.request().input('r', sql.VarChar(50), req.params.id).query(`SELECT user_id FROM USER_ROLE WHERE role_id = @r`);
            users.recordset.forEach((row) => _invalidateUser(row.user_id));
            res.json({ success: true });
        } catch (e) {
            if (e.message.includes('PRIMARY KEY')) return res.status(409).json({ error: 'Đã có quyền này' });
            res.status(500).json({ error: e.message });
        }
    });

    app.delete('/api/admin/roles/:id/permissions/:permId', async (req, res) => {
        try {
            const pool = await getPool();
            await pool.request()
                .input('r', sql.VarChar(50), req.params.id)
                .input('p', sql.VarChar(50), req.params.permId)
                .query(`DELETE FROM ROLE_PERMISSION WHERE role_id=@r AND permission_id=@p`);
            const users = await pool.request().input('r', sql.VarChar(50), req.params.id).query(`SELECT user_id FROM USER_ROLE WHERE role_id = @r`);
            users.recordset.forEach((row) => _invalidateUser(row.user_id));
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ═══════════════════════════════════════════════════════════
    // 6. UNIT CRUD
    // ═══════════════════════════════════════════════════════════
    app.get('/api/admin/units', async (req, res) => {
        try {
            const pool = await getPool();
            const r = await pool.request().query(`SELECT u.unit_id, u.name, u.parent_id, u.unit_type, p.name AS parent_name FROM UNIT u LEFT JOIN UNIT p ON p.unit_id = u.parent_id ORDER BY u.name`);
            res.json({ items: r.recordset });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/admin/units', async (req, res) => {
        try {
            const { unit_id, name, parent_id, unit_type } = req.body;
            if (!unit_id || !name) return res.status(400).json({ error: 'Thiếu unit_id/name' });
            const pool = await getPool();
            await pool.request()
                .input('id', sql.NVarChar(50), unit_id)
                .input('n', sql.NVarChar(200), name)
                .input('p', sql.NVarChar(50), parent_id || null)
                .input('t', sql.VarChar(50), unit_type || null)
                .query(`INSERT INTO UNIT (unit_id, name, parent_id, unit_type) VALUES (@id, @n, @p, @t)`);
            res.json({ success: true });
        } catch (e) {
            if (e.message.includes('PRIMARY KEY') || e.message.includes('UNIQUE')) return res.status(409).json({ error: 'Trùng unit_id hoặc tên' });
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/admin/units/:id', async (req, res) => {
        try {
            const oldId = req.params.id ? req.params.id.trim() : '';
            const { unit_id, name, parent_id, unit_type } = req.body;
            const newId = (unit_id && typeof unit_id === 'string' && unit_id.trim()) ? unit_id.trim() : oldId;
            const trimmedName = (name && typeof name === 'string') ? name.trim() : '';
            const trimmedParentId = (parent_id && typeof parent_id === 'string' && parent_id.trim()) ? parent_id.trim() : null;

            if (!oldId || !trimmedName) {
                return res.status(400).json({ error: 'Thiếu thông tin bắt buộc (mã hoặc tên đơn vị)' });
            }

            if (trimmedParentId && (trimmedParentId === newId || trimmedParentId === oldId)) {
                return res.status(400).json({ error: 'Đơn vị không thể là cấp trên của chính nó' });
            }

            const pool = await getPool();

            // Kiểm tra xem đơn vị cũ có tồn tại không
            const oldUnitCheck = await pool.request()
                .input('oldId', sql.NVarChar(50), oldId)
                .query(`SELECT unit_id FROM UNIT WHERE unit_id = @oldId`);
            if (oldUnitCheck.recordset.length === 0) {
                return res.status(404).json({ error: 'Không tìm thấy đơn vị cần chỉnh sửa' });
            }

            // Nếu mã đơn vị thay đổi (newId !== oldId)
            if (newId !== oldId) {
                // Kiểm tra xem newId đã tồn tại chưa
                const dupCheck = await pool.request()
                    .input('newId', sql.NVarChar(50), newId)
                    .query(`SELECT 1 FROM UNIT WHERE unit_id = @newId`);
                if (dupCheck.recordset.length > 0) {
                    return res.status(409).json({ error: `Mã đơn vị "${newId}" đã tồn tại trên hệ thống, vui lòng chọn mã khác` });
                }

                // Thực thi Transaction Cascade an toàn
                const queryCascade = `
                    SET QUOTED_IDENTIFIER ON;
                    SET ANSI_NULLS ON;
                    BEGIN TRANSACTION;

                    -- 1. Tạm thời NOCHECK các Foreign Key liên quan đến UNIT
                    ALTER TABLE UNIT NOCHECK CONSTRAINT FK_UNIT_PARENT;
                    ALTER TABLE DOCUMENT NOCHECK CONSTRAINT FK_DOC_UNIT;
                    ALTER TABLE DOCUMENT_REVISION_PROPOSAL NOCHECK CONSTRAINT FK_PROPOSAL_UNIT;
                    ALTER TABLE UNIT_ALIAS NOCHECK CONSTRAINT FK_UA_UNIT;
                    ALTER TABLE DIGITAL_LECTURE NOCHECK CONSTRAINT FK_DL_UNIT;
                    ALTER TABLE SUBJECT NOCHECK CONSTRAINT FK_SUB_UNIT;
                    ALTER TABLE TRAINING_CLASS NOCHECK CONSTRAINT FK_TC_UNIT;
                    ALTER TABLE [USER] NOCHECK CONSTRAINT FK_USER_UNIT;

                    -- 2. Cập nhật bản ghi chính UNIT
                    UPDATE UNIT SET unit_id = @new_id, name = @n, parent_id = @p, unit_type = @t WHERE unit_id = @old_id;

                    -- 3. Cascade cập nhật mã đơn vị sang toàn bộ các bảng tham chiếu
                    UPDATE UNIT SET parent_id = @new_id WHERE parent_id = @old_id;
                    UPDATE [USER] SET unit_id = @new_id WHERE unit_id = @old_id;
                    UPDATE DOCUMENT SET issuing_unit_id = @new_id WHERE issuing_unit_id = @old_id;
                    UPDATE DOCUMENT_VERSION SET issuing_unit_id = @new_id WHERE issuing_unit_id = @old_id;
                    UPDATE DOCUMENT_REVISION_PROPOSAL SET issuing_unit_id = @new_id WHERE issuing_unit_id = @old_id;
                    UPDATE APPROVAL_REQUEST SET requester_unit_id = @new_id WHERE requester_unit_id = @old_id;
                    UPDATE SUBJECT SET faculty_unit_id = @new_id WHERE faculty_unit_id = @old_id;
                    UPDATE TRAINING_CLASS SET unit_id = @new_id WHERE unit_id = @old_id;
                    UPDATE DIGITAL_LECTURE SET faculty_unit_id = @new_id WHERE faculty_unit_id = @old_id;
                    UPDATE TEACHING_SCHEDULE SET faculty_unit_id = @new_id WHERE faculty_unit_id = @old_id;
                    UPDATE TEACHING_HISTORY SET unit_id = @new_id WHERE unit_id = @old_id;
                    UPDATE UNIT_ALIAS SET unit_id = @new_id WHERE unit_id = @old_id;

                    -- 4. Bật lại và thẩm định toàn vẹn Foreign Key constraints
                    ALTER TABLE UNIT WITH CHECK CHECK CONSTRAINT FK_UNIT_PARENT;
                    ALTER TABLE DOCUMENT WITH CHECK CHECK CONSTRAINT FK_DOC_UNIT;
                    ALTER TABLE DOCUMENT_REVISION_PROPOSAL WITH CHECK CHECK CONSTRAINT FK_PROPOSAL_UNIT;
                    ALTER TABLE UNIT_ALIAS WITH CHECK CHECK CONSTRAINT FK_UA_UNIT;
                    ALTER TABLE DIGITAL_LECTURE WITH CHECK CHECK CONSTRAINT FK_DL_UNIT;
                    ALTER TABLE SUBJECT WITH CHECK CHECK CONSTRAINT FK_SUB_UNIT;
                    ALTER TABLE TRAINING_CLASS WITH CHECK CHECK CONSTRAINT FK_TC_UNIT;
                    ALTER TABLE [USER] WITH CHECK CHECK CONSTRAINT FK_USER_UNIT;

                    COMMIT TRANSACTION;
                `;

                await pool.request()
                    .input('old_id', sql.NVarChar(50), oldId)
                    .input('new_id', sql.NVarChar(50), newId)
                    .input('n', sql.NVarChar(200), trimmedName)
                    .input('p', sql.NVarChar(50), trimmedParentId)
                    .input('t', sql.VarChar(50), unit_type || null)
                    .query(queryCascade);

                await log(req, 'UPDATE_UNIT_ID', `Đổi mã đơn vị từ "${oldId}" sang "${newId}", tên: "${trimmedName}"`);
            } else {
                // Mã đơn vị không đổi -> Chỉ cập nhật thông tin đơn vị
                await pool.request()
                    .input('id', sql.NVarChar(50), oldId)
                    .input('n', sql.NVarChar(200), trimmedName)
                    .input('p', sql.NVarChar(50), trimmedParentId)
                    .input('t', sql.VarChar(50), unit_type || null)
                    .query(`UPDATE UNIT SET name = @n, parent_id = @p, unit_type = @t WHERE unit_id = @id`);

                await log(req, 'UPDATE_UNIT', `Cập nhật thông tin đơn vị ${oldId}: "${trimmedName}"`);
            }

            if (invalidateCatalogCache) invalidateCatalogCache();
            res.json({ success: true, unit_id: newId });
        } catch (e) {
            console.error('[PUT /api/admin/units/:id]', e);
            if (e.message.includes('PRIMARY KEY') || e.message.includes('UNIQUE')) {
                return res.status(409).json({ error: 'Trùng mã đơn vị hoặc tên đơn vị đã tồn tại trong hệ thống' });
            }
            res.status(500).json({ error: e.message });
        }
    });

    app.delete('/api/admin/units/:id', async (req, res) => {
        try {
            const pool = await getPool();
            const r = await pool.request().input('id', sql.NVarChar(50), req.params.id).query(`DELETE FROM UNIT WHERE unit_id = @id`);
            if (r.rowsAffected[0] === 0) return res.status(404).json({ error: 'Không tìm thấy' });
            res.json({ success: true });
        } catch (e) {
            if (e.message.includes('REFERENCE')) return res.status(409).json({ error: 'Đang có user/tài liệu dùng đơn vị này' });
            res.status(500).json({ error: e.message });
        }
    });

    // ═══════════════════════════════════════════════════════════
    // 7. DOCUMENT_TYPE CRUD
    // ═══════════════════════════════════════════════════════════
    app.get('/api/admin/document-types', async (req, res) => {
        try {
            const pool = await getPool();
            const r = await pool.request().query(`SELECT type_id, name, description FROM DOCUMENT_TYPE ORDER BY name`);
            res.json({ items: r.recordset });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/admin/document-types', async (req, res) => {
        try {
            const { type_id, name, description } = req.body;
            if (!type_id || !name) return res.status(400).json({ error: 'Thiếu type_id/name' });
            const pool = await getPool();
            await pool.request()
                .input('id', sql.VarChar(20), type_id)
                .input('n', sql.NVarChar(100), name)
                .input('d', sql.NVarChar(200), description || null)
                .query(`INSERT INTO DOCUMENT_TYPE (type_id, name, description) VALUES (@id, @n, @d)`);
            res.json({ success: true });
        } catch (e) {
            if (e.message.includes('PRIMARY KEY')) return res.status(409).json({ error: 'type_id đã tồn tại' });
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/admin/document-types/:id', async (req, res) => {
        try {
            const { name, description } = req.body;
            const pool = await getPool();
            const r = await pool.request()
                .input('id', sql.VarChar(20), req.params.id)
                .input('n', sql.NVarChar(100), name)
                .input('d', sql.NVarChar(200), description || null)
                .query(`UPDATE DOCUMENT_TYPE SET name=@n, description=@d WHERE type_id=@id`);
            if (r.rowsAffected[0] === 0) return res.status(404).json({ error: 'Không tìm thấy' });
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.delete('/api/admin/document-types/:id', async (req, res) => {
        try {
            const pool = await getPool();
            const r = await pool.request().input('id', sql.VarChar(20), req.params.id).query(`DELETE FROM DOCUMENT_TYPE WHERE type_id = @id`);
            if (r.rowsAffected[0] === 0) return res.status(404).json({ error: 'Không tìm thấy' });
            res.json({ success: true });
        } catch (e) {
            if (e.message.includes('REFERENCE')) return res.status(409).json({ error: 'Đang có tài liệu dùng loại này' });
            res.status(500).json({ error: e.message });
        }
    });

    // ═══════════════════════════════════════════════════════════
    // 8. SECURITY_LEVEL CRUD
    // ═══════════════════════════════════════════════════════════
    app.get('/api/admin/security-levels', async (req, res) => {
        try {
            const pool = await getPool();
            const r = await pool.request().query(`SELECT level_id, code, name FROM SECURITY_LEVEL ORDER BY level_id`);
            res.json({ items: r.recordset });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/admin/security-levels', async (req, res) => {
        try {
            const { level_id, code, name } = req.body;
            if (!level_id || !code || !name) return res.status(400).json({ error: 'Thiếu dữ liệu' });
            const pool = await getPool();
            await pool.request()
                .input('id', sql.Int, parseInt(level_id, 10))
                .input('c', sql.VarChar(30), code)
                .input('n', sql.NVarChar(50), name)
                .query(`INSERT INTO SECURITY_LEVEL (level_id, code, name) VALUES (@id, @c, @n)`);
            res.json({ success: true });
        } catch (e) {
            if (e.message.includes('PRIMARY KEY') || e.message.includes('UNIQUE')) return res.status(409).json({ error: 'Trùng level_id hoặc code' });
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/admin/security-levels/:id', async (req, res) => {
        try {
            const { code, name } = req.body;
            const pool = await getPool();
            const r = await pool.request()
                .input('id', sql.Int, parseInt(req.params.id, 10))
                .input('c', sql.VarChar(30), code)
                .input('n', sql.NVarChar(50), name)
                .query(`UPDATE SECURITY_LEVEL SET code=@c, name=@n WHERE level_id=@id`);
            if (r.rowsAffected[0] === 0) return res.status(404).json({ error: 'Không tìm thấy' });
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.delete('/api/admin/security-levels/:id', async (req, res) => {
        try {
            const pool = await getPool();
            const r = await pool.request().input('id', sql.Int, parseInt(req.params.id, 10)).query(`DELETE FROM SECURITY_LEVEL WHERE level_id = @id`);
            if (r.rowsAffected[0] === 0) return res.status(404).json({ error: 'Không tìm thấy' });
            res.json({ success: true });
        } catch (e) {
            if (e.message.includes('REFERENCE')) return res.status(409).json({ error: 'Đang có user/tài liệu dùng mức này' });
            res.status(500).json({ error: e.message });
        }
    });

    // ═══════════════════════════════════════════════════════════
    // 10. MILITARY_RANK CRUD
    // ═══════════════════════════════════════════════════════════
    app.get('/api/admin/ranks', async (req, res) => {
        try {
            const pool = await getPool();
            const r = await pool.request().query(`SELECT rank_id, name, sort_order, active, created_at FROM MILITARY_RANK ORDER BY sort_order, name`);
            res.json({ items: r.recordset });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/admin/ranks', async (req, res) => {
        try {
            let { rank_id, name, sort_order } = req.body;
            const pool = await getPool();
            if (!rank_id || !rank_id.trim()) {
                const allRanks = await pool.request().query('SELECT rank_id FROM MILITARY_RANK');
                const existingNums = new Set();
                for (const r of allRanks.recordset) {
                    const m = (r.rank_id || '').match(/R-(\d+)/i);
                    if (m) { const n = parseInt(m[1], 10); if (!isNaN(n) && n > 0) existingNums.add(n); }
                }
                let candidate = 1;
                while (existingNums.has(candidate)) candidate++;
                rank_id = `R-${String(candidate).padStart(2, '0')}`;
            }
            if (!name || !name.trim()) return res.status(400).json({ error: 'Thiếu tên cấp bậc' });
            await pool.request()
                .input('id', sql.VarChar(20), rank_id)
                .input('n', sql.NVarChar(100), name.trim())
                .input('sort', sql.Int, sort_order || 0)
                .query(`INSERT INTO MILITARY_RANK (rank_id, name, sort_order) VALUES (@id, @n, @sort)`);
            await log(req, 'CREATE_RANK', `Tạo cấp bậc ${rank_id} - ${name}`);
            res.json({ success: true, rank_id });
        } catch (e) {
            if (e.message.includes('PRIMARY KEY')) return res.status(409).json({ error: 'rank_id đã tồn tại' });
            if (e.message.includes('UQ_MRANK_NAME')) return res.status(409).json({ error: 'Tên cấp bậc đã tồn tại' });
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/admin/ranks/:id', async (req, res) => {
        try {
            const { name, sort_order, active } = req.body;
            const pool = await getPool();
            const r = await pool.request()
                .input('id', sql.VarChar(20), req.params.id)
                .input('n', sql.NVarChar(100), name)
                .input('sort', sql.Int, sort_order || 0)
                .input('act', sql.Bit, active === false ? 0 : 1)
                .query(`UPDATE MILITARY_RANK SET name = @n, sort_order = @sort, active = @act WHERE rank_id = @id`);
            if (r.rowsAffected[0] === 0) return res.status(404).json({ error: 'Không tìm thấy cấp bậc' });
            await log(req, 'UPDATE_RANK', `Sửa cấp bậc ${req.params.id}`);
            res.json({ success: true });
        } catch (e) {
            if (e.message.includes('UQ_MRANK_NAME')) return res.status(409).json({ error: 'Tên cấp bậc đã tồn tại' });
            res.status(500).json({ error: e.message });
        }
    });

    app.delete('/api/admin/ranks/:id', async (req, res) => {
        try {
            const pool = await getPool();
            const rankRow = await pool.request().input('id', sql.VarChar(20), req.params.id).query(`SELECT name FROM MILITARY_RANK WHERE rank_id = @id`);
            if (rankRow.recordset.length === 0) return res.status(404).json({ error: 'Không tìm thấy cấp bậc' });
            const rankName = rankRow.recordset[0].name;
            const used = await pool.request().input('n', sql.NVarChar(100), rankName).query(`SELECT COUNT(*) AS n FROM [USER] WHERE [rank] = @n`);
            if (used.recordset[0].n > 0) {
                await pool.request().input('id', sql.VarChar(20), req.params.id).query(`UPDATE MILITARY_RANK SET active = 0 WHERE rank_id = @id`);
                return res.json({ success: true, soft_deleted: true, note: `${used.recordset[0].n} user đang dùng → chỉ ẩn khỏi dropdown` });
            }
            await pool.request().input('id', sql.VarChar(20), req.params.id).query(`DELETE FROM MILITARY_RANK WHERE rank_id = @id`);
            await log(req, 'DELETE_RANK', `Xóa cấp bậc ${req.params.id}`);
            res.json({ success: true, soft_deleted: false });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ═══════════════════════════════════════════════════════════
    // 11. MILITARY_POSITION CRUD
    // ═══════════════════════════════════════════════════════════
    app.get('/api/admin/positions', async (req, res) => {
        try {
            const pool = await getPool();
            const r = await pool.request().query(`SELECT position_id, name, sort_order, active, created_at FROM MILITARY_POSITION ORDER BY sort_order, name`);
            res.json({ items: r.recordset });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/admin/positions', async (req, res) => {
        try {
            let { position_id, name, sort_order } = req.body;
            const pool = await getPool();
            if (!position_id || !position_id.trim()) {
                const allPos = await pool.request().query('SELECT position_id FROM MILITARY_POSITION');
                const existingNums = new Set();
                for (const r of allPos.recordset) {
                    const m = (r.position_id || '').match(/P-(\d+)/i);
                    if (m) { const n = parseInt(m[1], 10); if (!isNaN(n) && n > 0) existingNums.add(n); }
                }
                let candidate = 1;
                while (existingNums.has(candidate)) candidate++;
                position_id = `P-${String(candidate).padStart(2, '0')}`;
            }
            if (!name || !name.trim()) return res.status(400).json({ error: 'Thiếu tên chức vụ' });
            await pool.request()
                .input('id', sql.VarChar(20), position_id)
                .input('n', sql.NVarChar(100), name.trim())
                .input('sort', sql.Int, sort_order || 0)
                .query(`INSERT INTO MILITARY_POSITION (position_id, name, sort_order) VALUES (@id, @n, @sort)`);
            await log(req, 'CREATE_POSITION', `Tạo chức vụ ${position_id} - ${name}`);
            res.json({ success: true, position_id });
        } catch (e) {
            if (e.message.includes('PRIMARY KEY')) return res.status(409).json({ error: 'position_id đã tồn tại' });
            if (e.message.includes('UQ_MPOS_NAME')) return res.status(409).json({ error: 'Tên chức vụ đã tồn tại' });
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/admin/positions/:id', async (req, res) => {
        try {
            const { name, sort_order, active } = req.body;
            const pool = await getPool();
            const r = await pool.request()
                .input('id', sql.VarChar(20), req.params.id)
                .input('n', sql.NVarChar(100), name)
                .input('sort', sql.Int, sort_order || 0)
                .input('act', sql.Bit, active === false ? 0 : 1)
                .query(`UPDATE MILITARY_POSITION SET name = @n, sort_order = @sort, active = @act WHERE position_id = @id`);
            if (r.rowsAffected[0] === 0) return res.status(404).json({ error: 'Không tìm thấy chức vụ' });
            await log(req, 'UPDATE_POSITION', `Sửa chức vụ ${req.params.id}`);
            res.json({ success: true });
        } catch (e) {
            if (e.message.includes('UQ_MPOS_NAME')) return res.status(409).json({ error: 'Tên chức vụ đã tồn tại' });
            res.status(500).json({ error: e.message });
        }
    });

    app.delete('/api/admin/positions/:id', async (req, res) => {
        try {
            const pool = await getPool();
            const row = await pool.request().input('id', sql.VarChar(20), req.params.id).query(`SELECT name FROM MILITARY_POSITION WHERE position_id = @id`);
            if (row.recordset.length === 0) return res.status(404).json({ error: 'Không tìm thấy chức vụ' });
            const posName = row.recordset[0].name;
            const used = await pool.request().input('n', sql.NVarChar(100), posName).query(`SELECT COUNT(*) AS n FROM [USER] WHERE [position] = @n`);
            if (used.recordset[0].n > 0) {
                await pool.request().input('id', sql.VarChar(20), req.params.id).query(`UPDATE MILITARY_POSITION SET active = 0 WHERE position_id = @id`);
                return res.json({ success: true, soft_deleted: true, note: `${used.recordset[0].n} user đang dùng → chỉ ẩn khỏi dropdown` });
            }
            await pool.request().input('id', sql.VarChar(20), req.params.id).query(`DELETE FROM MILITARY_POSITION WHERE position_id = @id`);
            await log(req, 'DELETE_POSITION', `Xóa chức vụ ${req.params.id}`);
            res.json({ success: true, soft_deleted: false });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ═══════════════════════════════════════════════════════════
    // 12. MỞ KHÓA TÀI KHOẢN
    // ═══════════════════════════════════════════════════════════
    app.post('/api/admin/users/:id/unlock', async (req, res) => {
        try {
            const pool = await getPool();
            const targetId = req.params.id;
            const r = await pool.request()
                .input('uid', sql.VarChar(50), targetId)
                .query(`UPDATE [USER] SET status = 'active', failed_attempts = 0, locked_at = NULL, last_failed_at = NULL WHERE user_id = @uid`);
            if (r.rowsAffected[0] === 0) return res.status(404).json({ error: 'Không tìm thấy user' });

            // 🔄 RESET TOÀN BỘ VI PHẠM CHỤP MÀN HÌNH VỀ 0 LẦN:
            await pool.request()
                .input('uid', sql.VarChar(50), targetId)
                .query(`
                    UPDATE ACCESS_LOG 
                    SET [action] = 'SCREENSHOT_RESOLVED',
                        note = ISNULL(note, '') + ' [ĐÃ ĐƯỢC ADMIN MỞ KHÓA & RESET VI PHẠM]'
                    WHERE user_id = @uid AND [action] IN ('SCREENSHOT_ATTEMPT', 'ACCOUNT_LOCKED')
                `);

            // Tra cứu tên hiển thị đầy đủ của Admin và User để ghi nhật ký SOC rõ ràng
            const [targetUserRes, adminUserRes] = await Promise.all([
                pool.request().input('uid', sql.VarChar(50), targetId).query(`SELECT user_id, full_name FROM [USER] WHERE user_id = @uid`),
                pool.request().input('aid', sql.VarChar(50), req.user?.user_id || '').query(`SELECT user_id, full_name FROM [USER] WHERE user_id = @aid`),
            ]);

            const targetUser = targetUserRes.recordset[0];
            const adminUser = adminUserRes.recordset[0];

            const targetDesc = targetUser?.full_name ? `${targetUser.full_name} (${targetId})` : targetId;
            const adminDesc = adminUser?.full_name ? `${adminUser.full_name} (${req.user?.user_id})` : (req.user?.user_id || 'Quản trị viên');

            await log(req, 'UNLOCK_USER', `Quản trị viên ${adminDesc} đã mở khóa tài khoản cho ${targetDesc}`);
            _invalidateUser(targetId);
            res.json({ success: true, user_id: targetId, reset_violations: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ═══════════════════════════════════════════════════════════
    // 13. IP BLOCKLIST
    // ═══════════════════════════════════════════════════════════
    app.get('/api/admin/ip-blocklist', async (req, res) => {
        try {
            const pool = await getPool();
            const r = await pool.request().query(`SELECT ip, blocked_until, reason, blocked_at FROM IP_BLOCKLIST WHERE blocked_until > GETDATE() ORDER BY blocked_at DESC`);
            res.json({ items: r.recordset });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.delete('/api/admin/ip-blocklist/:ip', async (req, res) => {
        try {
            const pool = await getPool();
            const r = await pool.request().input('ip', sql.VarChar(50), req.params.ip).query(`DELETE FROM IP_BLOCKLIST WHERE ip = @ip`);
            if (r.rowsAffected[0] === 0) return res.status(404).json({ error: 'IP không tồn tại trong blocklist' });
            await log(req, 'UNBLOCK_IP', `Gỡ chặn IP ${req.params.ip}`);
            res.json({ success: true, ip: req.params.ip });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ═══════════════════════════════════════════════════════════
    // 14. LOGIN_ATTEMPT
    // ═══════════════════════════════════════════════════════════
    app.get('/api/admin/login-attempts', async (req, res) => {
        try {
            const pool = await getPool();
            const r = pool.request();
            let query = `SELECT TOP 200 attempt_id, ip, username, result, attempted_at FROM LOGIN_ATTEMPT WHERE 1=1`;
            if (req.query.ip) { query += ` AND ip = @ip`; r.input('ip', sql.VarChar(50), req.query.ip); }
            if (req.query.result) { query += ` AND result = @result`; r.input('result', sql.VarChar(30), req.query.result); }
            query += ` ORDER BY attempted_at DESC`;
            const result = await r.query(query);
            res.json({ items: result.recordset });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ═══════════════════════════════════════════════════════════
    // 15. UNIT_ALIAS CRUD
    // ═══════════════════════════════════════════════════════════
    app.get('/api/admin/unit-aliases', async (req, res) => {
        try {
            const pool = await getPool();
            const r = pool.request();
            let query = `SELECT ua.alias_id, ua.unit_id, u.name AS unit_name, ua.alias_text, ua.priority, ua.created_at FROM UNIT_ALIAS ua JOIN UNIT u ON u.unit_id = ua.unit_id WHERE 1=1`;
            if (req.query.unit_id) { query += ` AND ua.unit_id = @uid`; r.input('uid', sql.NVarChar(50), req.query.unit_id); }
            query += ` ORDER BY ua.unit_id, ua.priority DESC, ua.alias_text`;
            const result = await r.query(query);
            res.json({ items: result.recordset });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/admin/unit-aliases', async (req, res) => {
        try {
            const { unit_id, alias_text, priority } = req.body;
            if (!unit_id || !alias_text) return res.status(400).json({ error: 'Thiếu unit_id hoặc alias_text' });
            const pool = await getPool();
            const chk = await pool.request().input('uid', sql.NVarChar(50), unit_id).query(`SELECT 1 FROM UNIT WHERE unit_id = @uid`);
            if (chk.recordset.length === 0) return res.status(404).json({ error: 'Đơn vị không tồn tại' });
            const dup = await pool.request()
                .input('uid', sql.NVarChar(50), unit_id)
                .input('a', sql.NVarChar(200), alias_text.trim())
                .query(`SELECT 1 FROM UNIT_ALIAS WHERE unit_id = @uid AND alias_text = @a`);
            if (dup.recordset.length > 0) return res.status(409).json({ error: 'Alias này đã có cho đơn vị' });
            const r = await pool.request()
                .input('uid', sql.NVarChar(50), unit_id)
                .input('a', sql.NVarChar(200), alias_text.trim())
                .input('p', sql.Int, priority || 0)
                .query(`INSERT INTO UNIT_ALIAS (unit_id, alias_text, priority) OUTPUT INSERTED.alias_id VALUES (@uid, @a, @p)`);
            await log(req, 'CREATE_UNIT_ALIAS', `Thêm alias "${alias_text}" cho ${unit_id}`); if (invalidateCatalogCache) invalidateCatalogCache();
            res.json({ success: true, alias_id: r.recordset[0].alias_id });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.put('/api/admin/unit-aliases/:id', async (req, res) => {
        try {
            const { alias_text, priority } = req.body;
            if (!alias_text) return res.status(400).json({ error: 'Thiếu alias_text' });
            const pool = await getPool();
            const r = await pool.request()
                .input('id', sql.Int, parseInt(req.params.id, 10))
                .input('a', sql.NVarChar(200), alias_text.trim())
                .input('p', sql.Int, priority || 0)
                .query(`UPDATE UNIT_ALIAS SET alias_text = @a, priority = @p WHERE alias_id = @id`);
            if (r.rowsAffected[0] === 0) return res.status(404).json({ error: 'Không tìm thấy alias' });
            await log(req, 'UPDATE_UNIT_ALIAS', `Sửa alias #${req.params.id}`);
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.delete('/api/admin/unit-aliases/:id', async (req, res) => {
        try {
            const pool = await getPool();
            const r = await pool.request().input('id', sql.Int, parseInt(req.params.id, 10)).query(`DELETE FROM UNIT_ALIAS WHERE alias_id = @id`);
            if (r.rowsAffected[0] === 0) return res.status(404).json({ error: 'Không tìm thấy alias' });
            await log(req, 'DELETE_UNIT_ALIAS', `Xóa alias #${req.params.id}`); if (invalidateCatalogCache) invalidateCatalogCache();
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ═══════════════════════════════════════════════════════════
    // 16. SESSION MANAGEMENT
    // ═══════════════════════════════════════════════════════════
    app.get('/api/admin/sessions', async (req, res) => {
        try {
            if (typeof listActiveSessions !== 'function') {
                return res.status(500).json({ error: 'Session module chưa được wire vào admin-routes', code: 'SESSION_MODULE_NOT_WIRED' });
            }
            const userId = req.query.user_id || null;
            const items = await listActiveSessions(userId, sessionIdleTimeoutMinutes);
            res.json({
                items,
                total: items.length,
                idle_timeout_minutes: sessionIdleTimeoutMinutes,
            });
        } catch (e) {
            console.error('[GET /api/admin/sessions]', e);
            res.status(500).json({ error: e.message });
        }
    });

    app.delete('/api/admin/sessions/:sessionId', async (req, res) => {
        try {
            if (typeof killSessionById !== 'function') {
                return res.status(500).json({ error: 'Session module chưa được wire', code: 'SESSION_MODULE_NOT_WIRED' });
            }
            const killedCount = await killSessionById(req.params.sessionId, req.user.user_id, 'ADMIN_KILL');
            await log(req, 'KILL_SESSION', `Kill session ${req.params.sessionId} (${killedCount} dòng)`);
            res.json({ success: true, killed_count: killedCount, session_id: req.params.sessionId });
        } catch (e) {
            console.error('[DELETE /api/admin/sessions/:id]', e);
            res.status(500).json({ error: e.message });
        }
    });

    app.delete('/api/admin/sessions/user/:userId', async (req, res) => {
        try {
            if (typeof revokeAllUserSessions !== 'function') {
                return res.status(500).json({ error: 'Session module chưa được wire', code: 'SESSION_MODULE_NOT_WIRED' });
            }
            const revokedCount = await revokeAllUserSessions(req.params.userId, req.user.user_id, 'ADMIN_KILL_ALL');
            await log(req, 'KILL_ALL_SESSIONS', `Kill ${revokedCount} session của ${req.params.userId}`);
            res.json({ success: true, revoked_count: revokedCount, user_id: req.params.userId });
        } catch (e) {
            console.error('[DELETE /api/admin/sessions/user/:id]', e);
            res.status(500).json({ error: e.message });
        }
    });

        // ═══════════════════════════════════════════════════════════
    // APPROVAL WORKFLOW — Endpoints
    // ═══════════════════════════════════════════════════════════
    const requireProtectedAdmin = (req, res, next) => {
        if (!isProtectedAdmin(req.user)) {
            return res.status(403).json({
                error: 'Chỉ Quản trị viên tối cao mới được phê duyệt',
                code: 'PROTECTED_ADMIN_ONLY',
            });
        }
        next();
    };

    // Bổ sung ngữ cảnh mục tiêu (văn bản, người dùng, vai trò, đơn vị, tên quyền) cho yêu cầu tiêu chuẩn;
    // tuân thủ kiểm soát độ mật 3 tầng (chỉ trả chi tiết văn bản khi security_level_id <= clearance của người xem).
    const enrichStandardApprovalTargets = async (pool, items, viewer) => {
        if (!Array.isArray(items) || items.length === 0) return items;
        try {
            const viewerClearance = isProtectedAdmin(viewer) ? 5 : Number(viewer?.clearance_level_id || 1);
            const docIds = new Set();
            const userIds = new Set();
            const roleIds = new Set();
            const unitIds = new Set();
            const permKeys = new Set();

            const parseTarget = (ar) => {
                const pathOnly = String(ar.http_path || '').split('?')[0].replace(/\/+$/, '');
                const docMatch = pathOnly.match(/^\/api\/(?:documents|library)\/([^/]+)(?:\/(?:restore|purge))?$/i);
                if (docMatch && !['upload', 'parse', 'trash', 'categories', 'proposals', 'my-unit'].includes(docMatch[1].toLowerCase())) {
                    return { kind: 'document', id: docMatch[1] };
                }
                const userMatch = pathOnly.match(/^\/api\/(?:admin\/)?users\/([^/]+)(?:\/(?:roles|permissions|unlock|pin))?$/i);
                if (userMatch) return { kind: 'user', id: userMatch[1] };
                if (ar.required_permission === 'PERM-USR-08' || ar.required_permission === 'PIN_GENERATE' || pathOnly.includes('/pin')) {
                    if (ar.requester_id) return { kind: 'user', id: ar.requester_id };
                }
                const roleMatch = pathOnly.match(/^\/api\/admin\/roles\/([^/]+)(?:\/permissions)?$/i);
                if (roleMatch) return { kind: 'role', id: roleMatch[1] };
                const unitMatch = pathOnly.match(/^\/api\/admin\/units\/([^/]+)$/i);
                if (unitMatch) return { kind: 'unit', id: unitMatch[1] };
                return null;
            };

            const parsedByItem = items.map((ar) => {
                if (ar.required_permission) permKeys.add(String(ar.required_permission));
                const t = parseTarget(ar);
                if (t?.kind === 'document') docIds.add(t.id);
                else if (t?.kind === 'user') userIds.add(t.id);
                else if (t?.kind === 'role') roleIds.add(t.id);
                else if (t?.kind === 'unit') unitIds.add(t.id);
                return t;
            });

            // Cả danh sách mã đi trong MỘT tham số JSON, câu SQL là chữ cố định (OPENJSON cần SQL Server 2016+)
            const queryByIds = async (idSet, query) => {
                if (idSet.size === 0) return [];
                const res = await pool.request()
                    .input('ids', sql.NVarChar(sql.MAX), JSON.stringify(Array.from(idSet)))
                    .query(query);
                return res.recordset || [];
            };

            const [docRows, userRows, roleRows, unitRows, permRows] = await Promise.all([
                queryByIds(docIds, `
                    SELECT d.file_id, d.document_code, d.title, d.signer, d.issued_date,
                           d.security_level_id, d.deleted_reason,
                           un.name AS issuing_unit_name, sl.name AS security_level_name
                    FROM DOCUMENT d
                    LEFT JOIN UNIT un ON un.unit_id = d.issuing_unit_id
                    LEFT JOIN SECURITY_LEVEL sl ON sl.level_id = d.security_level_id
                    WHERE d.file_id IN (SELECT value FROM OPENJSON(@ids))`),
                queryByIds(userIds, `
                    SELECT u.user_id, u.full_name, u.[rank], u.position, un.name AS unit_name
                    FROM [USER] u
                    LEFT JOIN UNIT un ON un.unit_id = u.unit_id
                    WHERE u.user_id IN (SELECT value FROM OPENJSON(@ids))`),
                queryByIds(roleIds, `SELECT role_id, name FROM [ROLE] WHERE role_id IN (SELECT value FROM OPENJSON(@ids))`),
                queryByIds(unitIds, `SELECT unit_id, name FROM UNIT WHERE unit_id IN (SELECT value FROM OPENJSON(@ids))`),
                queryByIds(permKeys, `SELECT permission_id, code, description AS name FROM [PERMISSION] WHERE permission_id IN (SELECT value FROM OPENJSON(@ids)) OR code IN (SELECT value FROM OPENJSON(@ids))`),
            ]);

            const docMap = new Map(docRows.map((d) => [d.file_id, d]));
            const userMap = new Map(userRows.map((u) => [u.user_id, u]));
            const roleMap = new Map(roleRows.map((r) => [r.role_id, r]));
            const unitMap = new Map(unitRows.map((un) => [un.unit_id, un]));
            const permMap = new Map();
            for (const p of permRows) {
                if (p.permission_id) permMap.set(p.permission_id, p);
                if (p.code) permMap.set(p.code, p);
            }

            return items.map((ar, idx) => {
                const target = parsedByItem[idx];
                const permInfo = permMap.get(ar.required_permission);
                let target_meta;
                if (target?.kind === 'document') {
                    const doc = docMap.get(target.id);
                    if (doc) {
                        const secLevel = Number(doc.security_level_id || 1);
                        target_meta = secLevel > viewerClearance
                            ? { kind: 'document', id: doc.file_id, redacted: true, security_level_id: secLevel }
                            : {
                                kind: 'document',
                                id: doc.file_id,
                                document_code: doc.document_code,
                                title: doc.title,
                                signer: doc.signer,
                                issued_date: doc.issued_date,
                                security_level_id: secLevel,
                                security_level_name: doc.security_level_name,
                                issuing_unit_name: doc.issuing_unit_name,
                              };
                    }
                } else if (target?.kind === 'user') {
                    const u = userMap.get(target.id);
                    if (u) {
                        target_meta = {
                            kind: 'user',
                            id: u.user_id,
                            title: u.full_name,
                            subtitle: [u.rank, u.position, u.unit_name].filter(Boolean).join(' · ') || undefined,
                        };
                    }
                } else if (target?.kind === 'role') {
                    const rl = roleMap.get(target.id);
                    if (rl) target_meta = { kind: 'role', id: rl.role_id, title: rl.name };
                } else if (target?.kind === 'unit') {
                    const un = unitMap.get(target.id);
                    if (un) target_meta = { kind: 'unit', id: un.unit_id, title: un.name };
                }

                return {
                    ...ar,
                    ...(permInfo ? { required_permission_name: permInfo.name, required_permission_code: permInfo.code } : {}),
                    ...(target_meta ? { target_meta } : {}),
                };
            });
        } catch (err) {
            console.warn('[enrichStandardApprovalTargets] Bỏ qua lỗi làm giàu ngữ cảnh:', err.message);
            return items;
        }
    };

    app.get('/api/admin/approval-requests', async (req, res) => {
        try {
            const status = (req.query.status || 'PENDING').toUpperCase();
            const pool = await getPool();
            const request = pool.request();

            const currentUserId = req.user.user_id;
            // Thấy danh sách theo BẢNG QUYỀN: Admin thấy hết; Chỉ huy / người được ủy quyền thấy trong phạm vi đơn vị; còn lại chỉ thấy của mình
            const auth = await approvalAuthority.getAuthority(req.user, 'APPROVAL_VALIDATE');
            const isProtected = isProtectedAdmin(req.user) || auth.all === true;
            const isCommander = auth.level !== 'NONE' && !auth.all;
            const dReady = await delegatedReady();

            let query = `
                SELECT ar.*, u.full_name AS requester_name, u.[rank] AS requester_rank,
                       u.position AS requester_position,
                       u.unit_id AS requester_unit_id,
                       req_unit.name AS requester_unit_name,
                       rv.full_name AS reviewer_name${dReady ? ', vb.full_name AS validated_by_name' : ''}
                FROM APPROVAL_REQUEST ar
                LEFT JOIN [USER] u ON u.user_id = ar.requester_id
                LEFT JOIN UNIT req_unit ON req_unit.unit_id = u.unit_id
                LEFT JOIN [USER] rv ON rv.user_id = ar.reviewed_by
                ${dReady ? 'LEFT JOIN [USER] vb ON vb.user_id = ar.validated_by' : ''}
                WHERE 1=1
            `;

            // ✅ BỘ LỌC PHÂN CẤP ĐƠN VỊ CHO APPROVAL_REQUEST (Hierarchical Approval)
            if (!isProtected) {
                if (isCommander) {
                    const userUnitId = await resolveUserUnitId(req.user);
                    const allowedUnits = userUnitId ? await getSubtreeUnits(userUnitId) : [];
                    if (allowedUnits.length > 0) {
                        const params = allowedUnits.map((_, i) => `@aru_${i}`);
                        query += ` AND u.unit_id IN (${params.join(', ')})`;
                        allowedUnits.forEach((u, i) => request.input(`aru_${i}`, sql.NVarChar(50), u));
                    } else {
                        query += ` AND 1=0`;
                    }
                } else {
                    query += ` AND ar.requester_id = @arCurrentUserId`;
                    request.input('arCurrentUserId', sql.VarChar(50), currentUserId);
                }
            }

            if (status !== 'ALL') {
                request.input('s', sql.VarChar(20), status);
                query += ` AND ar.status = @s`;
            }
            query += ` ORDER BY ar.created_at DESC`;
            const r = await request.query(query);
            const standardItems = await enrichStandardApprovalTargets(
                pool,
                (r.recordset || []).map((ar) => ({
                    ...ar,
                    requester_position: ar.requester_position,
                    requester_unit_id: ar.requester_unit_id,
                    requester_unit_name: ar.requester_unit_name,
                })),
                req.user
            );

            // 2. Lấy thêm đề xuất sửa đổi văn bản từ DOCUMENT_REVISION_PROPOSAL
            const propRequest = pool.request();
            let propQuery = `
                SELECT 
                  p.proposal_id, p.file_id, p.requester_id, p.status, p.note, p.review_note,
                  p.reviewed_by, p.reviewed_at, p.created_at, p.updated_at,
                  ${dReady ? 'p.validated_by, p.validated_at, p.validate_decision, p.validate_note, vb.full_name AS validated_by_name,' : ''}
                  p.document_code, p.title, p.doc_type_id, p.issued_date, p.issuing_unit_id,
                  p.signer, p.summary, p.security_level_id,
                  p.new_original_name, p.new_file_size,
                  u.full_name AS requester_name, u.[rank] AS requester_rank,
                  u.position AS requester_position, u.unit_id AS requester_unit_id,
                  req_unit.name AS requester_unit_name,
                  rv.full_name AS reviewer_name,
                  d.document_code AS current_document_code, d.title AS current_title,
                  d.signer AS current_signer, d.issued_date AS current_issued_date,
                  d.security_level_id AS current_security_level_id,
                  d.issuing_unit_id AS document_issuing_unit_id,
                  d.deleted_reason,
                  cur_unit.name AS current_unit_name,
                  unit.name AS issuing_unit_name,
                  sl.name AS security_level_name,
                  cur_sl.name AS current_security_name
                FROM DOCUMENT_REVISION_PROPOSAL p
                JOIN DOCUMENT d ON d.file_id = p.file_id
                JOIN [USER] u ON u.user_id = p.requester_id
                LEFT JOIN UNIT req_unit ON req_unit.unit_id = u.unit_id
                LEFT JOIN [USER] rv ON rv.user_id = p.reviewed_by
                ${dReady ? 'LEFT JOIN [USER] vb ON vb.user_id = p.validated_by' : ''}
                LEFT JOIN UNIT unit ON unit.unit_id = p.issuing_unit_id
                LEFT JOIN UNIT cur_unit ON cur_unit.unit_id = d.issuing_unit_id
                LEFT JOIN SECURITY_LEVEL sl ON sl.level_id = p.security_level_id
                LEFT JOIN SECURITY_LEVEL cur_sl ON cur_sl.level_id = d.security_level_id
                WHERE 1=1
            `;

            // ✅ BỘ LỌC PHÂN CẤP ĐƠN VỊ CHO ĐỀ XUẤT VĂN BẢN (Hierarchical Approval)
            if (!isProtected) {
                if (isCommander) {
                    const userUnitId = await resolveUserUnitId(req.user);
                    const allowedUnits = userUnitId ? await getSubtreeUnits(userUnitId) : [];
                    if (allowedUnits.length > 0) {
                        const params = allowedUnits.map((_, i) => `@pu_${i}`);
                        propQuery += ` AND (d.issuing_unit_id IN (${params.join(', ')}) OR p.issuing_unit_id IN (${params.join(', ')}) OR u.unit_id IN (${params.join(', ')}))`;
                        allowedUnits.forEach((u, i) => propRequest.input(`pu_${i}`, sql.NVarChar(50), u));
                    } else {
                        propQuery += ` AND 1=0`;
                    }
                } else {
                    propQuery += ` AND p.requester_id = @pCurrentUserId`;
                    propRequest.input('pCurrentUserId', sql.VarChar(50), currentUserId);
                }
            }

            if (status !== 'ALL') {
                propRequest.input('ps', sql.VarChar(20), status);
                propQuery += ` AND p.status = @ps`;
            }
            propQuery += ` ORDER BY p.created_at DESC`;
            const propRes = await propRequest.query(propQuery);
            await enrichLibraryProposals(propRes.recordset);

            const proposalItems = (propRes.recordset || []).map((p) => {
              const docCodeDisplay = p.document_code || p.current_document_code || p.file_id;
              const isNewUpload = (p.deleted_reason === 'PENDING_APPROVAL' || (p.note && p.note.includes('Đăng tải')));
              const isLib = isLibraryId(p.file_id);
              const noun = isLib ? 'tài liệu thư viện' : 'văn bản';
              return {
                request_id: p.proposal_id,
                requester_id: p.requester_id,
                requester_name: p.requester_name,
                requester_rank: p.requester_rank,
                requester_position: p.requester_position,
                requester_unit_id: p.requester_unit_id,
                requester_unit_name: p.requester_unit_name,
                document_issuing_unit_id: p.document_issuing_unit_id,
                document_issuing_unit_name: p.current_unit_name,
                required_permission: `${isLib ? 'LIB' : 'DOC'}_${isNewUpload ? 'UPLOAD' : 'EDIT'}`,
                http_method: isNewUpload ? 'POST' : 'PUT',
                http_path: isLib
                  ? (isNewUpload ? '/api/library' : `/api/library/${p.file_id}`)
                  : (isNewUpload ? `/api/documents/upload` : `/api/documents/${p.file_id}`),
                http_body: JSON.stringify({
                  file_id: p.file_id,
                  document_code: p.document_code,
                  title: p.title,
                  signer: p.signer,
                  issuing_unit_name: p.issuing_unit_name,
                  security_level_name: p.security_level_name,
                  note: p.note,
                }),
                target_summary: isNewUpload
                  ? `Đăng tải ${noun} mới [${docCodeDisplay}]: ${p.title}`
                  : `Đề xuất chỉnh sửa ${noun} [${docCodeDisplay}]: ${p.title}`,
                status: p.status,
                validated_by: p.validated_by,
                validated_by_name: p.validated_by_name,
                validated_at: p.validated_at,
                validate_decision: p.validate_decision,
                validate_note: p.validate_note,
                reviewed_by: p.reviewed_by,
                reviewer_name: p.reviewer_name,
                reviewed_at: p.reviewed_at,
                review_note: p.review_note,
                created_at: p.created_at,
                request_reason: p.note || (isNewUpload ? `Đăng tải ${noun} mới chờ Chỉ huy duyệt` : `Đề xuất chuẩn hóa thông tin ${noun}`),
                proposal_data: {
                  library_media: p.library_media,
                  library_category_name: p.library_category_name,
                  current_library_category_name: p.current_library_category_name,
                  publisher: p.publisher,
                  current_publisher: p.current_publisher,
                  publish_year: p.publish_year,
                  current_publish_year: p.current_publish_year,
                  proposal_id: p.proposal_id,
                  file_id: p.file_id,
                  document_code: p.document_code || p.current_document_code,
                  title: p.title,
                  doc_type_id: p.doc_type_id,
                  issued_date: p.issued_date,
                  issuing_unit_id: p.issuing_unit_id,
                  issuing_unit_name: p.issuing_unit_name,
                  signer: p.signer,
                  summary: p.summary,
                  security_level_id: p.security_level_id,
                  security_level_name: p.security_level_name,
                  current_document_code: p.current_document_code,
                  current_title: p.current_title,
                  current_signer: p.current_signer,
                  current_security_level_id: p.current_security_level_id,
                  current_security_name: p.current_security_name,
                  current_unit_name: p.current_unit_name,
                  current_issued_date: p.current_issued_date,
                  new_original_name: p.new_original_name,
                  new_file_size: p.new_file_size,
                  deleted_reason: p.deleted_reason,
                  is_new_upload: isNewUpload,
                  note: p.note || (isNewUpload ? 'Đăng tải văn bản mới chờ Chỉ huy duyệt' : 'Đề xuất chuẩn hóa thông tin văn bản'),
                  requester_id: p.requester_id,
                  requester_name: p.requester_name,
                  requester_rank: p.requester_rank,
                  requester_position: p.requester_position,
                  requester_unit_id: p.requester_unit_id,
                  requester_unit_name: p.requester_unit_name,
                  document_issuing_unit_id: p.document_issuing_unit_id,
                  created_at: p.created_at,
                }
              };
            });

            const allItems = [...standardItems, ...proposalItems].sort(
              (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
            );

            res.json({ total: allItems.length, items: allItems });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.get('/api/admin/approval-requests/:id', async (req, res) => {
        try {
            const id = req.params.id;
            const pool = await getPool();
            if (id.startsWith('PROP-')) {
              const propRes = await pool.request()
                .input('pid', sql.VarChar(50), id)
                .query(`
                  SELECT 
                    p.*, u.full_name AS requester_name, u.[rank] AS requester_rank,
                    d.document_code AS current_document_code, d.title AS current_title,
                    d.signer AS current_signer, d.issued_date AS current_issued_date,
                    d.security_level_id AS current_security_level_id,
                    cur_unit.name AS current_unit_name, unit.name AS issuing_unit_name,
                    sl.name AS security_level_name, cur_sl.name AS current_security_name
                  FROM DOCUMENT_REVISION_PROPOSAL p
                  JOIN DOCUMENT d ON d.file_id = p.file_id
                  JOIN [USER] u ON u.user_id = p.requester_id
                  LEFT JOIN UNIT unit ON unit.unit_id = p.issuing_unit_id
                  LEFT JOIN UNIT cur_unit ON cur_unit.unit_id = d.issuing_unit_id
                  LEFT JOIN SECURITY_LEVEL sl ON sl.level_id = p.security_level_id
                  LEFT JOIN SECURITY_LEVEL cur_sl ON cur_sl.level_id = d.security_level_id
                  WHERE p.proposal_id = @pid
                `);
              if (propRes.recordset.length === 0) return res.status(404).json({ error: 'Không tìm thấy' });
              await enrichLibraryProposals(propRes.recordset);
              const p = propRes.recordset[0];
              return res.json({
                request_id: p.proposal_id,
                requester_id: p.requester_id,
                requester_name: p.requester_name,
                requester_rank: p.requester_rank,
                required_permission: isLibraryId(p.file_id) ? 'LIB_EDIT' : 'DOC_EDIT',
                http_method: 'PUT',
                http_path: isLibraryId(p.file_id) ? `/api/library/${p.file_id}` : `/api/documents/${p.file_id}`,
                target_summary: `Đề xuất chỉnh sửa: ${p.document_code || p.file_id} - ${p.title}`,
                status: p.status,
                created_at: p.created_at,
                request_reason: p.note || 'Đề xuất chuẩn hóa thông tin văn bản',
                proposal_data: p,
              });
            }
            const r = await pool.request()
                .input('rid', sql.VarChar(50), id)
                .query(`SELECT ar.*, u.full_name AS requester_name FROM APPROVAL_REQUEST ar
                        LEFT JOIN [USER] u ON u.user_id = ar.requester_id
                        WHERE ar.request_id = @rid`);
            if (r.recordset.length === 0) return res.status(404).json({ error: 'Không tìm thấy' });
            res.json(r.recordset[0]);
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // Yêu cầu cấp mã PIN: chỉ Admin hoặc người có quyền "Cấp mã PIN" xử lý (quyền duyệt chung không đủ)
    const findPinRequest = async (id) => {
        const r = await (await getPool()).request()
            .input('rid', sql.VarChar(50), id)
            .query(`SELECT requester_id FROM APPROVAL_REQUEST
                    WHERE request_id = @rid AND status = 'PENDING' AND required_permission = 'PERM-USR-08'`);
        return r.recordset[0] || null;
    };
    const denyPinHandling = (res) => res.status(403).json({
        error: 'Yêu cầu cấp mã PIN chỉ Quản trị viên hoặc người có quyền "Cấp mã PIN" được xử lý.',
        code: 'PIN_ISSUE_DENIED',
    });

    app.post('/api/admin/approval-requests/:id/approve', async (req, res) => {
        try {
            const id = req.params.id;
            const pool = await getPool();

            // ─── [PROPOSAL] Kiểm tra đơn vị người đề xuất ───
            if (id.startsWith('PROP-')) {
                const checkProp = await pool.request()
                    .input('pid', sql.VarChar(50), id)
                    .query(`SELECT u.unit_id, p.requester_id, d.issuing_unit_id AS doc_unit_id
                            FROM DOCUMENT_REVISION_PROPOSAL p
                            JOIN [USER] u ON u.user_id = p.requester_id
                            LEFT JOIN DOCUMENT d ON d.file_id = p.file_id
                            WHERE p.proposal_id = @pid AND p.status = 'PENDING'`);
                if (checkProp.recordset.length === 0) {
                    return res.status(400).json({ error: 'Đề xuất không ở trạng thái PENDING' });
                }
                // Chỉ huy đơn vị của NGƯỜI ĐỀ XUẤT hoặc của đơn vị BAN HÀNH văn bản đều được duyệt
                const level = (await canUserApproveRequest(req, checkProp.recordset[0].unit_id))
                    || (checkProp.recordset[0].doc_unit_id && await canUserApproveRequest(req, checkProp.recordset[0].doc_unit_id));
                if (!level) {
                    return res.status(403).json({ error: 'Bạn không có thẩm quyền duyệt đề xuất của đơn vị này' });
                }
                if (level === 'DELEGATE') {
                    return delegateValidate(req, res, { table: 'DOCUMENT_REVISION_PROPOSAL', id,
                        requesterId: checkProp.recordset[0].requester_id, decision: 'APPROVE', note: req.body?.review_note });
                }
                if (deps.approveProposalCore) {
                    const result = await deps.approveProposalCore({
                        proposalId: id,
                        reviewerUser: req.user,
                        reviewNote: req.body?.review_note,
                        clientIp: getClientIp(req),
                    });
                    return res.json(result);
                }
                return res.status(500).json({ error: 'approveProposalCore chưa được wire' });
            }

            // ─── [PIN] Duyệt = cấp ngay; cấp không được thì yêu cầu vẫn chờ ───
            const pinReq = await findPinRequest(id);
            if (pinReq) {
                if (!(await deps.pinVault.canIssue(req.user))) return denyPinHandling(res);
                const issued = await deps.pinVault.issue({
                    actor: req.user, targetUserId: pinReq.requester_id, replaceUnreadable: true,
                });
                await log(req, 'APPROVAL_APPROVED', `Duyệt yêu cầu ${id} — cấp PIN (${issued.mode}) cho ${issued.user_id}`);
                return res.json({ success: true, request_id: id, pin_issued: true, mode: issued.mode, message: issued.message });
            }

            // ─── [STANDARD] Kiểm tra đơn vị người yêu cầu ───
            const checkReq = await pool.request()
                .input('rid', sql.VarChar(50), id)
                .query(`SELECT COALESCE(ar.requester_unit_id, u.unit_id) AS unit_id, ar.requester_id
                        FROM APPROVAL_REQUEST ar
                        LEFT JOIN [USER] u ON u.user_id = ar.requester_id
                        WHERE ar.request_id = @rid AND ar.status = 'PENDING'`);
            if (checkReq.recordset.length === 0) {
                return res.status(400).json({ error: 'Yêu cầu không ở trạng thái PENDING' });
            }
            const level = await canUserApproveRequest(req, checkReq.recordset[0].unit_id);
            if (!level) {
                return res.status(403).json({ error: 'Bạn không có thẩm quyền duyệt yêu cầu của đơn vị này' });
            }
            if (level === 'DELEGATE') {
                return delegateValidate(req, res, { table: 'APPROVAL_REQUEST', id,
                    requesterId: checkReq.recordset[0].requester_id, decision: 'APPROVE', note: req.body?.review_note });
            }

            const r = await pool.request()
                .input('rid', sql.VarChar(50), id)
                .input('by', sql.VarChar(50), req.user.user_id)
                .input('note', sql.NVarChar(500), req.body?.review_note || null)
                .query(`UPDATE APPROVAL_REQUEST SET status='APPROVED', reviewed_by=@by,
                        reviewed_at=GETDATE(), review_note=@note
                        WHERE request_id=@rid AND status='PENDING';
                        SELECT @@ROWCOUNT AS n;`);
            if (r.recordset[0].n === 0) return res.status(400).json({ error: 'Yêu cầu không ở trạng thái PENDING' });
            await log(req, 'APPROVAL_APPROVED', `Duyệt yêu cầu ${id}`);
            res.json({ success: true, request_id: id });
        } catch (e) { res.status(e.status || 500).json({ error: e.message, code: e.status ? e.code : undefined }); }
    });

    app.post('/api/admin/approval-requests/:id/reject', async (req, res) => {
        try {
            const id = req.params.id;
            const note = req.body?.review_note;
            if (!note || !note.trim()) return res.status(400).json({ error: 'Cần ghi lý do từ chối' });
            const pool = await getPool();

            // ─── [PROPOSAL] ───
            if (id.startsWith('PROP-')) {
                const checkProp = await pool.request()
                    .input('pid', sql.VarChar(50), id)
                    .query(`SELECT u.unit_id, p.requester_id, d.issuing_unit_id AS doc_unit_id
                            FROM DOCUMENT_REVISION_PROPOSAL p
                            JOIN [USER] u ON u.user_id = p.requester_id
                            LEFT JOIN DOCUMENT d ON d.file_id = p.file_id
                            WHERE p.proposal_id = @pid AND p.status = 'PENDING'`);
                if (checkProp.recordset.length === 0) {
                    return res.status(400).json({ error: 'Đề xuất không ở trạng thái PENDING' });
                }
                // Chỉ huy đơn vị của NGƯỜI ĐỀ XUẤT hoặc của đơn vị BAN HÀNH văn bản đều được duyệt
                const level = (await canUserApproveRequest(req, checkProp.recordset[0].unit_id))
                    || (checkProp.recordset[0].doc_unit_id && await canUserApproveRequest(req, checkProp.recordset[0].doc_unit_id));
                if (!level) {
                    return res.status(403).json({ error: 'Bạn không có thẩm quyền từ chối đề xuất của đơn vị này' });
                }
                if (level === 'DELEGATE') {
                    return delegateValidate(req, res, { table: 'DOCUMENT_REVISION_PROPOSAL', id,
                        requesterId: checkProp.recordset[0].requester_id, decision: 'REJECT', note: note.trim() });
                }
                if (deps.rejectProposalCore) {
                    const result = await deps.rejectProposalCore({
                        proposalId: id,
                        reviewerUser: req.user,
                        reviewNote: note.trim(),
                        clientIp: getClientIp(req),
                    });
                    return res.json(result);
                }
                return res.status(500).json({ error: 'rejectProposalCore chưa được wire' });
            }

            // ─── [PIN] ───
            if (await findPinRequest(id)) {
                if (!(await deps.pinVault.canIssue(req.user))) return denyPinHandling(res);
                await pool.request()
                    .input('rid', sql.VarChar(50), id)
                    .input('by', sql.VarChar(50), req.user.user_id)
                    .input('note', sql.NVarChar(500), note.trim())
                    .query(`UPDATE APPROVAL_REQUEST SET status='REJECTED', reviewed_by=@by,
                            reviewed_at=GETDATE(), review_note=@note
                            WHERE request_id=@rid AND status='PENDING'`);
                await log(req, 'APPROVAL_REJECTED', `Từ chối ${id} — ${note}`);
                return res.json({ success: true, request_id: id });
            }

            // ─── [STANDARD] ───
            const checkReq = await pool.request()
                .input('rid', sql.VarChar(50), id)
                .query(`SELECT COALESCE(ar.requester_unit_id, u.unit_id) AS unit_id, ar.requester_id
                        FROM APPROVAL_REQUEST ar
                        LEFT JOIN [USER] u ON u.user_id = ar.requester_id
                        WHERE ar.request_id = @rid AND ar.status = 'PENDING'`);
            if (checkReq.recordset.length === 0) {
                return res.status(400).json({ error: 'Yêu cầu không ở trạng thái PENDING' });
            }
            const level = await canUserApproveRequest(req, checkReq.recordset[0].unit_id);
            if (!level) {
                return res.status(403).json({ error: 'Bạn không có thẩm quyền từ chối yêu cầu của đơn vị này' });
            }
            if (level === 'DELEGATE') {
                return delegateValidate(req, res, { table: 'APPROVAL_REQUEST', id,
                    requesterId: checkReq.recordset[0].requester_id, decision: 'REJECT', note: note.trim() });
            }

            const r = await pool.request()
                .input('rid', sql.VarChar(50), id)
                .input('by', sql.VarChar(50), req.user.user_id)
                .input('note', sql.NVarChar(500), note.trim())
                .query(`UPDATE APPROVAL_REQUEST SET status='REJECTED', reviewed_by=@by,
                        reviewed_at=GETDATE(), review_note=@note
                        WHERE request_id=@rid AND status='PENDING';
                        SELECT @@ROWCOUNT AS n;`);
            if (r.recordset[0].n === 0) return res.status(400).json({ error: 'Yêu cầu không ở trạng thái PENDING' });
            await log(req, 'APPROVAL_REJECTED', `Từ chối ${id} — ${note}`);
            res.json({ success: true, request_id: id });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // Đánh dấu đã thực thi: Quản trị viên, hoặc ĐÚNG người đã duyệt yêu cầu đó (vd Chỉ huy) —
    // người đã duyệt chỉ được đánh dấu khi máy chủ đã nhận thao tác chạy lại (trạng thái EXECUTING)
    app.post('/api/admin/approval-requests/:id/mark-executed', async (req, res) => {
        try {
            const id = req.params.id;
            const isAdmin = isProtectedAdmin(req.user);
            if (isAdmin && id.startsWith('PROP-')) return res.json({ success: true });
            const pool = await getPool();
            const r = await pool.request()
                .input('rid', sql.VarChar(50), id)
                .input('uid', sql.VarChar(50), req.user?.user_id || null)
                .input('admin', sql.Bit, isAdmin ? 1 : 0)
                // Admin: EXECUTING hoặc APPROVED. Người khác: chỉ EXECUTING và phải đúng người đã duyệt.
                .query(`UPDATE APPROVAL_REQUEST SET status='EXECUTED'
                        WHERE request_id=@rid
                          AND ((status = 'EXECUTING' AND (@admin = 1 OR reviewed_by = @uid))
                               OR (status = 'APPROVED' AND @admin = 1));
                        SELECT @@ROWCOUNT AS n;`);
            if (!isAdmin && r.recordset[0].n === 0) {
                return res.status(403).json({
                    error: 'Chỉ Quản trị viên hoặc người đã duyệt yêu cầu này được đánh dấu đã thực thi',
                    code: 'NOT_REVIEWER',
                });
            }
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // ─── Cấu hình PROTECTED_PERMISSION ───
    app.get('/api/admin/protected-permissions', async (req, res) => {
        try {
            const pool = await getPool();
            const r = await pool.request().query(`SELECT permission_id, protected_by, protected_at, note FROM PROTECTED_PERMISSION`);
            res.json({ items: r.recordset });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/admin/protected-permissions/:permissionId', requireProtectedAdmin, async (req, res) => {
        try {
            const pool = await getPool();
            await pool.request()
                .input('pid', sql.VarChar(50), req.params.permissionId)
                .input('by', sql.VarChar(50), req.user.user_id)
                .input('note', sql.NVarChar(255), req.body?.note || null)
                .query(`
                    MERGE PROTECTED_PERMISSION AS t
                    USING (SELECT @pid AS permission_id) AS s ON t.permission_id = s.permission_id
                    WHEN MATCHED THEN UPDATE SET protected_by=@by, protected_at=GETDATE(), note=@note
                    WHEN NOT MATCHED THEN INSERT (permission_id, protected_by, note) VALUES (@pid, @by, @note);
                `);
            await loadProtectedPermissions(true);
            await log(req, 'PROTECT_PERMISSION', `Bật bảo vệ ${req.params.permissionId}`);
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.delete('/api/admin/protected-permissions/:permissionId', requireProtectedAdmin, async (req, res) => {
        try {
            const pool = await getPool();
            await pool.request()
                .input('pid', sql.VarChar(50), req.params.permissionId)
                .query(`DELETE FROM PROTECTED_PERMISSION WHERE permission_id=@pid`);
            await loadProtectedPermissions(true);
            await log(req, 'UNPROTECT_PERMISSION', `Tắt bảo vệ ${req.params.permissionId}`);
            res.json({ success: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });


        // ═══════════════════════════════════════════════════════════
// LECTURE CATALOGS — Môn học / Lớp học / Giảng đường
// ═══════════════════════════════════════════════════════════

// ── MÔN HỌC ──
app.get('/api/admin/lectures/subjects', async (req, res) => {
  try {
    const pool = await getPool();
    const r = await pool.request().query(`
      SELECT s.subject_id, s.subject_code, s.name, s.faculty_unit_id,
             s.security_level_id, s.active, s.description,
             u.name AS faculty_name
      FROM SUBJECT s
      LEFT JOIN UNIT u ON u.unit_id = s.faculty_unit_id
      ORDER BY s.active DESC, s.name
    `);
    res.json({ total: r.recordset.length, items: r.recordset });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/admin/lectures/subjects', async (req, res) => {
  try {
    const { subject_id, subject_code, name, faculty_unit_id, security_level_id, description } = req.body;
    if (!subject_id || !name) return res.status(400).json({ error: 'Thiếu subject_id hoặc name' });
    const pool = await getPool();
    // Giới hạn cấp độ bảo mật môn học: Cấp 1 (Công khai) đến Cấp 3 (Mật)
    const validLevel = security_level_id ? Math.min(3, Math.max(1, Number(security_level_id))) : 2;
    await pool.request()
      .input('id', sql.VarChar(50), subject_id)
      .input('code', sql.VarChar(50), subject_code || subject_id)
      .input('name', sql.NVarChar(200), name)
      .input('fac', sql.NVarChar(50), faculty_unit_id || null)
      .input('lvl', sql.Int, validLevel)
      .input('desc', sql.NVarChar(500), description || null)
      .query(`INSERT INTO SUBJECT (subject_id, subject_code, name, faculty_unit_id, security_level_id, description, active)
              VALUES (@id, @code, @name, @fac, @lvl, @desc, 1)`);
    await log(req, 'LECTURE_SUBJECT_CREATE', `Tạo môn học ${subject_id} - ${name} (Cấp ${validLevel})`);
    res.json({ success: true, subject_id });
  } catch (e) {
    if (e.message.includes('PRIMARY KEY')) return res.status(409).json({ error: 'subject_id đã tồn tại' });
    if (e.message.includes('UNIQUE')) return res.status(409).json({ error: 'subject_code đã tồn tại' });
    res.status(500).json({ error: e.message });
  }
});

app.put('/api/admin/lectures/subjects/:id', async (req, res) => {
  try {
    const { subject_code, name, faculty_unit_id, security_level_id, description, active } = req.body;
    const pool = await getPool();
    // Giới hạn cấp độ bảo mật môn học: Cấp 1 (Công khai) đến Cấp 3 (Mật)
    const validLevel = security_level_id !== undefined && security_level_id !== null && security_level_id !== ''
      ? Math.min(3, Math.max(1, Number(security_level_id)))
      : null;
    const r = await pool.request()
      .input('id', sql.VarChar(50), req.params.id)
      .input('code', sql.VarChar(50), subject_code || null)
      .input('name', sql.NVarChar(200), name)
      .input('fac', sql.NVarChar(50), faculty_unit_id || null)
      .input('lvl', sql.Int, validLevel)
      .input('desc', sql.NVarChar(500), description || null)
      .input('act', sql.Bit, active !== false ? 1 : 0)
      .query(`UPDATE SUBJECT SET
              subject_code = COALESCE(@code, subject_code),
              name = @name,
              faculty_unit_id = @fac,
              security_level_id = COALESCE(@lvl, security_level_id),
              description = @desc,
              active = @act
              WHERE subject_id = @id`);
    if (r.rowsAffected[0] === 0) return res.status(404).json({ error: 'Không tìm thấy môn học' });
    await log(req, 'LECTURE_SUBJECT_UPDATE', `Sửa môn học ${req.params.id}`);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/admin/lectures/subjects/:id', async (req, res) => {
  try {
    const pool = await getPool();
    const used = await pool.request()
      .input('id', sql.VarChar(50), req.params.id)
      .query(`SELECT COUNT(*) AS n FROM DIGITAL_LECTURE WHERE subject_id = @id`);
    if (used.recordset[0].n > 0) {
      await pool.request().input('id', sql.VarChar(50), req.params.id)
        .query(`UPDATE SUBJECT SET active = 0 WHERE subject_id = @id`);
      return res.json({ success: true, soft_deleted: true, note: `${used.recordset[0].n} bài giảng đang dùng → chỉ ẩn` });
    }
    await pool.request().input('id', sql.VarChar(50), req.params.id)
      .query(`DELETE FROM SUBJECT WHERE subject_id = @id`);
    await log(req, 'LECTURE_SUBJECT_DELETE', `Xóa môn học ${req.params.id}`);
    res.json({ success: true, soft_deleted: false });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── LỚP HỌC ──
app.get('/api/admin/lectures/classes', async (req, res) => {
  try {
    const pool = await getPool();
    const r = await pool.request().query(`
      SELECT c.class_id, c.class_name, c.unit_id, c.course_year,
             c.student_total, c.description, c.active,
             u.name AS unit_name
      FROM TRAINING_CLASS c
      LEFT JOIN UNIT u ON u.unit_id = c.unit_id
      ORDER BY c.active DESC, c.class_name
    `);
    res.json({ total: r.recordset.length, items: r.recordset });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/admin/lectures/classes', async (req, res) => {
  try {
    const { class_id, class_name, unit_id, course_year, student_total, description } = req.body;
    if (!class_id || !class_name) return res.status(400).json({ error: 'Thiếu class_id hoặc class_name' });
    const total = parseInt(student_total, 10);
    if (!Number.isFinite(total) || total < 0) return res.status(400).json({ error: 'student_total không hợp lệ' });
    const pool = await getPool();
    await pool.request()
      .input('id', sql.VarChar(50), class_id)
      .input('name', sql.NVarChar(100), class_name)
      .input('unit', sql.NVarChar(50), unit_id || 'TQS')
      .input('year', sql.NVarChar(50), course_year ? String(course_year) : null)
      .input('total', sql.Int, total)
      .input('desc', sql.NVarChar(500), description || null)
      .query(`INSERT INTO TRAINING_CLASS (class_id, class_name, unit_id, course_year, student_total, description, active)
              VALUES (@id, @name, @unit, @year, @total, @desc, 1)`);
    await log(req, 'LECTURE_CLASS_CREATE', `Tạo lớp học ${class_id} - ${class_name} (${total} HV)`);
    res.json({ success: true, class_id });
  } catch (e) {
    if (e.message.includes('PRIMARY KEY')) return res.status(409).json({ error: 'class_id đã tồn tại' });
    res.status(500).json({ error: e.message });
  }
});

app.put('/api/admin/lectures/classes/:id', async (req, res) => {
  try {
    const { class_name, unit_id, course_year, student_total, description, active } = req.body;
    const pool = await getPool();
    const totalVal = (student_total !== undefined && student_total !== null && student_total !== '')
      ? parseInt(student_total, 10) : null;
    const r = await pool.request()
      .input('id', sql.VarChar(50), req.params.id)
      .input('name', sql.NVarChar(100), class_name)
      .input('unit', sql.NVarChar(50), unit_id || null)
      .input('year', sql.NVarChar(50), course_year ? String(course_year) : null)
      .input('total', sql.Int, totalVal)
      .input('desc', sql.NVarChar(500), description || null)
      .input('act', sql.Bit, active !== false ? 1 : 0)
      .query(`UPDATE TRAINING_CLASS SET
              class_name = @name,
              unit_id = COALESCE(@unit, unit_id),
              course_year = @year,
              student_total = @total,
              description = @desc,
              active = @act
              WHERE class_id = @id`);
    if (r.rowsAffected[0] === 0) return res.status(404).json({ error: 'Không tìm thấy lớp học' });
    await log(req, 'LECTURE_CLASS_UPDATE', `Sửa lớp học ${req.params.id}`);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/admin/lectures/classes/:id', async (req, res) => {
  try {
    const pool = await getPool();
    const used = await pool.request()
      .input('id', sql.VarChar(50), req.params.id)
      .query(`SELECT COUNT(*) AS n FROM TEACHING_SCHEDULE WHERE class_id = @id`);
    if (used.recordset[0].n > 0) {
      await pool.request().input('id', sql.VarChar(50), req.params.id)
        .query(`UPDATE TRAINING_CLASS SET active = 0 WHERE class_id = @id`);
      return res.json({ success: true, soft_deleted: true, note: `${used.recordset[0].n} ca dạy đang dùng → chỉ ẩn` });
    }
    await pool.request().input('id', sql.VarChar(50), req.params.id)
      .query(`DELETE FROM TRAINING_CLASS WHERE class_id = @id`);
    await log(req, 'LECTURE_CLASS_DELETE', `Xóa lớp học ${req.params.id}`);
    res.json({ success: true, soft_deleted: false });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── GIẢNG ĐƯỜNG ──
// Tra khu theo mã trong bảng CLASSROOM_BUILDING (null nếu không có hoặc chưa tạo bảng)
async function findBuilding(pool, code) {
  if (!code) return null;
  try {
    const r = await pool.request().input('c', sql.VarChar(20), String(code))
      .query(`SELECT building_code, building_name, active FROM CLASSROOM_BUILDING WHERE building_code = @c`);
    return r.recordset[0] || null;
  } catch (_) { return null; }
}

app.get('/api/admin/lectures/classrooms', async (req, res) => {
  try {
    const pool = await getPool();
    let r;
    try {
      // Tên khu lấy từ danh mục khu (CLASSROOM_BUILDING)
      r = await pool.request().query(`
        SELECT c.room_id, c.room_name, c.building_code,
               COALESCE(b.building_name, c.building_name) AS building_name,
               c.room_type, c.capacity, c.description, c.active
        FROM CLASSROOM c
        LEFT JOIN CLASSROOM_BUILDING b ON b.building_code = c.building_code
        ORDER BY c.active DESC, c.room_name
      `);
    } catch (_) {
      // Chưa chạy migration create_classroom_building → giữ cách đọc cũ
      r = await pool.request().query(`
        SELECT room_id, room_name, building_code, building_name, room_type, capacity, description, active
        FROM CLASSROOM
        ORDER BY active DESC, room_name
      `);
    }
    res.json({ total: r.recordset.length, items: r.recordset });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/admin/lectures/classrooms', async (req, res) => {
  try {
    const { room_id, room_name, building_name, building_code, room_type, capacity, description } = req.body;
    if (!room_id || !room_name) return res.status(400).json({ error: 'Thiếu room_id hoặc room_name' });
    const validTypes = ['LECTURE_HALL', 'COMPUTER_LAB', 'SEMINAR'];
    const rt = validTypes.includes(room_type) ? room_type : 'LECTURE_HALL';
    const pool = await getPool();

    // Có chọn khu → phải là khu có thật; tên khu lấy từ danh mục (không tin tên client gửi lên)
    let bCode = null, bName = building_name || null;
    if (building_code) {
      const b = await findBuilding(pool, building_code);
      if (!b) return res.status(400).json({ error: `Khu "${building_code}" không tồn tại`, code: 'BUILDING_NOT_FOUND' });
      bCode = b.building_code; bName = b.building_name;
    }

    const request = pool.request()
      .input('id', sql.VarChar(50), room_id)
      .input('name', sql.NVarChar(100), room_name)
      .input('bld', sql.NVarChar(100), bName)
      .input('type', sql.VarChar(30), rt)
      .input('cap', sql.Int, capacity || null)
      .input('desc', sql.NVarChar(500), description || null);
    if (bCode) {
      request.input('bcode', sql.VarChar(20), bCode);
      await request.query(`INSERT INTO CLASSROOM (room_id, room_name, building_name, building_code, room_type, capacity, description, active)
              VALUES (@id, @name, @bld, @bcode, @type, @cap, @desc, 1)`);
    } else {
      await request.query(`INSERT INTO CLASSROOM (room_id, room_name, building_name, room_type, capacity, description, active)
              VALUES (@id, @name, @bld, @type, @cap, @desc, 1)`);
    }
    await log(req, 'LECTURE_CLASSROOM_CREATE', `Tạo giảng đường ${room_id} - ${room_name}`);
    res.json({ success: true, room_id });
  } catch (e) {
    if (e.message.includes('PRIMARY KEY')) return res.status(409).json({ error: 'room_id đã tồn tại' });
    res.status(500).json({ error: e.message });
  }
});

app.put('/api/admin/lectures/classrooms/:id', async (req, res) => {
  try {
    const { room_name, building_name, building_code, room_type, capacity, description, active } = req.body;
    const validTypes = ['LECTURE_HALL', 'COMPUTER_LAB', 'SEMINAR'];
    const rt = validTypes.includes(room_type) ? room_type : null;
    const pool = await getPool();

    let bCode = null, bName = building_name || null;
    if (building_code) {
      const b = await findBuilding(pool, building_code);
      if (!b) return res.status(400).json({ error: `Khu "${building_code}" không tồn tại`, code: 'BUILDING_NOT_FOUND' });
      bCode = b.building_code; bName = b.building_name;
    }

    const r = await pool.request()
      .input('id', sql.VarChar(50), req.params.id)
      .input('name', sql.NVarChar(100), room_name)
      .input('bld', sql.NVarChar(100), bName)
      .input('bcode', sql.VarChar(20), bCode)
      .input('type', sql.VarChar(30), rt)
      .input('cap', sql.Int, capacity || null)
      .input('desc', sql.NVarChar(500), description || null)
      .input('act', sql.Bit, active !== false ? 1 : 0)
      .query(`UPDATE CLASSROOM SET
              room_name = @name,
              building_name = @bld,
              building_code = COALESCE(@bcode, building_code),
              room_type = COALESCE(@type, room_type),
              capacity = @cap,
              description = @desc,
              active = @act
              WHERE room_id = @id`);
    if (r.rowsAffected[0] === 0) return res.status(404).json({ error: 'Không tìm thấy giảng đường' });
    await log(req, 'LECTURE_CLASSROOM_UPDATE', `Sửa giảng đường ${req.params.id}`);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/admin/lectures/classrooms/:id', async (req, res) => {
  try {
    const pool = await getPool();
    const used = await pool.request()
      .input('id', sql.VarChar(50), req.params.id)
      .query(`SELECT COUNT(*) AS n FROM TEACHING_SCHEDULE WHERE room_id = @id`);
    if (used.recordset[0].n > 0) {
      await pool.request().input('id', sql.VarChar(50), req.params.id)
        .query(`UPDATE CLASSROOM SET active = 0 WHERE room_id = @id`);
      return res.json({ success: true, soft_deleted: true });
    }
    await pool.request().input('id', sql.VarChar(50), req.params.id)
      .query(`DELETE FROM CLASSROOM WHERE room_id = @id`);
    await log(req, 'LECTURE_CLASSROOM_DELETE', `Xóa giảng đường ${req.params.id}`);
    res.json({ success: true, soft_deleted: false });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── KHU GIẢNG ĐƯỜNG (CLASSROOM_BUILDING) — quản lý thay cho danh sách viết cứng ──
const BUILDING_CODE_RE = /^[A-Za-z0-9_-]{1,20}$/;

app.get('/api/admin/lectures/buildings', async (req, res) => {
  try {
    const pool = await getPool();
    const r = await pool.request().query(`
      SELECT b.building_code, b.building_name, b.display_order, b.active,
             (SELECT COUNT(*) FROM CLASSROOM c WHERE c.building_code = b.building_code) AS room_count
      FROM CLASSROOM_BUILDING b
      ORDER BY b.display_order, b.building_code
    `);
    res.json({ total: r.recordset.length, items: r.recordset });
  } catch (e) {
    const missing = /Invalid object name 'CLASSROOM_BUILDING'/i.test(e.message);
    res.status(500).json({
      error: missing
        ? 'Chưa có bảng CLASSROOM_BUILDING. Hãy chạy migration create_classroom_building.'
        : e.message,
      code: missing ? 'BUILDING_TABLE_MISSING' : undefined,
    });
  }
});

app.post('/api/admin/lectures/buildings', async (req, res) => {
  try {
    const code = String(req.body.building_code || '').trim().toUpperCase();
    const name = String(req.body.building_name || '').trim();
    const order = Number.isFinite(Number(req.body.display_order)) ? Math.trunc(Number(req.body.display_order)) : 0;
    if (!BUILDING_CODE_RE.test(code)) {
      return res.status(400).json({ error: 'Mã khu chỉ gồm chữ, số, "-" hoặc "_" (tối đa 20 ký tự)' });
    }
    if (!name || name.length > 100) return res.status(400).json({ error: 'Tên khu bắt buộc, tối đa 100 ký tự' });
    const pool = await getPool();
    await pool.request()
      .input('c', sql.VarChar(20), code)
      .input('n', sql.NVarChar(100), name)
      .input('o', sql.Int, order)
      .query(`INSERT INTO CLASSROOM_BUILDING (building_code, building_name, display_order, active)
              VALUES (@c, @n, @o, 1)`);
    await log(req, 'LECTURE_BUILDING_CREATE', `Tạo khu giảng đường ${code} - ${name}`);
    res.json({ success: true, building_code: code });
  } catch (e) {
    if (e.message.includes('PRIMARY KEY')) return res.status(409).json({ error: 'Mã khu đã tồn tại' });
    res.status(500).json({ error: e.message });
  }
});

app.put('/api/admin/lectures/buildings/:code', async (req, res) => {
  try {
    const name = String(req.body.building_name || '').trim();
    const order = Number.isFinite(Number(req.body.display_order)) ? Math.trunc(Number(req.body.display_order)) : 0;
    if (!name || name.length > 100) return res.status(400).json({ error: 'Tên khu bắt buộc, tối đa 100 ký tự' });
    const pool = await getPool();
    const r = await pool.request()
      .input('c', sql.VarChar(20), req.params.code)
      .input('n', sql.NVarChar(100), name)
      .input('o', sql.Int, order)
      .input('a', sql.Bit, req.body.active === false ? 0 : 1)
      .query(`UPDATE CLASSROOM_BUILDING
              SET building_name = @n, display_order = @o, active = @a
              WHERE building_code = @c`);
    if (r.rowsAffected[0] === 0) return res.status(404).json({ error: 'Không tìm thấy khu' });
    // Giữ tên khu ghi kèm từng phòng đồng bộ với danh mục khu
    await pool.request()
      .input('c', sql.VarChar(20), req.params.code)
      .input('n', sql.NVarChar(100), name)
      .query(`UPDATE CLASSROOM SET building_name = @n WHERE building_code = @c`);
    await log(req, 'LECTURE_BUILDING_UPDATE', `Sửa khu giảng đường ${req.params.code}`);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/admin/lectures/buildings/:code', async (req, res) => {
  try {
    const pool = await getPool();
    const used = await pool.request().input('c', sql.VarChar(20), req.params.code)
      .query(`SELECT COUNT(*) AS n FROM CLASSROOM WHERE building_code = @c`);
    const n = used.recordset[0].n;
    if (n > 0) {
      return res.status(409).json({
        error: `Khu còn ${n} phòng học. Hãy chuyển hoặc xóa các phòng đó trước, hoặc tắt khu thay vì xóa.`,
        code: 'BUILDING_NOT_EMPTY',
        room_count: n,
      });
    }
    const r = await pool.request().input('c', sql.VarChar(20), req.params.code)
      .query(`DELETE FROM CLASSROOM_BUILDING WHERE building_code = @c`);
    if (r.rowsAffected[0] === 0) return res.status(404).json({ error: 'Không tìm thấy khu' });
    await log(req, 'LECTURE_BUILDING_DELETE', `Xóa khu giảng đường ${req.params.code}`);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

};