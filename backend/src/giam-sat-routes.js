// Tình trạng dịch vụ do scripts/giam-sat.js ghi ra tệp; backend chỉ đọc, và ghi lệnh "Thử lại".
const express = require('express');
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'logs', 'giam-sat');
const STALE_MS = 2 * 60 * 1000;

function readStatus() {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(DIR, 'trang-thai.json'), 'utf8'));
    return { installed: true, alive: Date.now() - Date.parse(data.updated_at) < STALE_MS, ...data };
  } catch {
    return { installed: false, alive: false, services: [], history: [] };
  }
}

module.exports = function createWatchdogRouter({ requirePermission, writeAccessLog, getClientIp }) {
  const router = express.Router();
  const reported = new Set();

  // Bộ giám sát bó tay thì ghi vào nhật ký an ninh (mỗi lần một dòng)
  const timer = setInterval(() => {
    for (const s of readStatus().services) {
      if (s.state !== 'bo-cuoc') { reported.delete(s.name); continue; }
      if (reported.has(s.name)) continue;
      reported.add(s.name);
      Promise.resolve(writeAccessLog({
        userId: 'UNKNOWN', fileId: null, action: 'DICH_VU_LOI', ip: '127.0.0.1',
        note: `Dịch vụ ${s.label} khởi động lại nhiều lần vẫn lỗi, cần quản trị xử lý`,
      })).catch(() => {});
    }
  }, 60 * 1000);
  if (timer.unref) timer.unref();

  router.get('/', requirePermission('AI_SYNC'), (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(readStatus());
  });

  router.post('/:name/retry', requirePermission('AI_SYNC'), async (req, res) => {
    if (!(req.user.roles || []).includes('ROL-01')) {
      return res.status(403).json({ error: 'Chỉ Admin được yêu cầu thử lại' });
    }
    const service = readStatus().services.find((s) => s.name === req.params.name);
    if (!service) return res.status(404).json({ error: 'Không có dịch vụ này' });
    try {
      fs.writeFileSync(path.join(DIR, `thu-lai-${service.name}`), '');
      await writeAccessLog({ userId: req.user.user_id, fileId: null, action: 'DICH_VU_THU_LAI', ip: getClientIp(req),
        note: `Yêu cầu khởi động lại dịch vụ ${service.label}` });
      res.json({ message: 'Đã ghi yêu cầu, bộ giám sát sẽ thử lại trong khoảng 1 phút.' });
    } catch (err) {
      console.error('[giam-sat]', err.message);
      res.status(500).json({ error: 'Không ghi được yêu cầu' });
    }
  });

  return router;
};
