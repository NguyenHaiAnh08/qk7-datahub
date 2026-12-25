'use strict';
// Đối chiếu kho AI (boxchat) với CSDL và gỡ tài liệu đã xoá. Lệnh xoá gửi lúc boxchat tắt thì mất, nên kho còn giữ bản cũ:
// AI trích trúng bản cũ là câu trả lời bị bỏ. Không ghi nhớ từng lệnh xoá mà so hai danh sách, nên sót vì lý do gì cũng dọn được.
const { aiHeaders } = require('./ai-internal-key');

const EVERY_MS = 10 * 60 * 1000;
const FIRST_MS = 60 * 1000;
const TIMEOUT_MS = 15000;

/**
 * @returns {Promise<{removed:string[], skipped?:string}>} skipped: lý do không dọn (boxchat tắt, bản cũ chưa có API, CSDL trả rỗng)
 */
async function cleanStaleDocuments({ getPool, aiUrl, fetchFn = fetch }) {
  const call = (path, method = 'GET') => fetchFn(`${aiUrl}${path}`, { method, headers: aiHeaders(), signal: AbortSignal.timeout(TIMEOUT_MS) });
  let ids;
  try {
    const res = await call('/ai/documents');
    if (!res.ok) return { removed: [], skipped: `kho AI trả mã ${res.status}` };
    ids = (await res.json()).file_ids;
  } catch (err) { return { removed: [], skipped: `không gọi được kho AI: ${err.message}` }; }
  if (!Array.isArray(ids) || !ids.length) return { removed: [] };

  // Đọc CSDL SAU khi lấy danh sách của kho: tài liệu nạp thêm trong lúc này không thể bị coi là thừa
  const rows = (await (await getPool()).request().query('SELECT file_id FROM DOCUMENT WHERE deleted_at IS NULL')).recordset || [];
  if (!rows.length) return { removed: [], skipped: 'CSDL không trả tài liệu nào' }; // thường là lỗi truy vấn, đừng xoá sạch kho
  const live = new Set(rows.map((r) => String(r.file_id)));
  const removed = [];
  for (const id of ids.filter((x) => !live.has(String(x)))) {
    const res = await call(`/ai/documents/${encodeURIComponent(id)}`, 'DELETE').catch(() => null);
    if (res && res.ok) removed.push(id); // không được thì lượt sau so lại vẫn thấy
  }
  return { removed };
}

/** Chạy ngầm: lần đầu sau khi khởi động 1 phút, rồi 10 phút một lần. */
function startCleaner(deps) {
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try {
      const { removed } = await cleanStaleDocuments(deps);
      if (removed.length) console.log(`[Kho AI] Đã gỡ ${removed.length} tài liệu không còn trong CSDL: ${removed.join(', ')}`);
    } catch (err) { console.warn('[Kho AI] Đối chiếu với CSDL lỗi:', err.message); } finally { busy = false; }
  };
  setTimeout(run, FIRST_MS).unref();
  setInterval(run, EVERY_MS).unref();
}

module.exports = { cleanStaleDocuments, startCleaner };
