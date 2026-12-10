/**
 * ocr-so-loi.js — Sổ lỗi sửa tay: nhớ chỗ người dùng đã sửa chữ OCR để lần đọc sau tự sửa đúng chỗ đó.
 *
 * Học từ mỗi lần sửa tay: dòng sửa có cùng số từ thì từng từ bị đổi (chỉ chữ, không đụng chữ số) thành một luật
 * kèm từ đứng trước và từ đứng sau (đổi "Taong" thành "Tổng" khi đứng giữa "hội" và "bộ"). Luật chỉ áp dụng khi
 * cả từ trước và từ sau khớp. Cùng một chỗ mà có hai cách sửa khác nhau là luật "mơ hồ": không tự sửa, chỉ đánh dấu
 * dòng để người kiểm. Chỗ đã tự sửa cũng được đánh dấu (giữ bản máy đọc ở `o`).
 */
const { replaceLine } = require('./ocr-edit');

const LETTER_EDGE = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;
const strip = (token) => token.replace(LETTER_EDGE, '');
const key = (token) => strip(token || '').normalize('NFC').toLowerCase();
const hasDigit = (token) => /\d/.test(token);

let ready = false;
async function ensureTable(pool) {
  if (ready) return;
  await pool.request().query(`
    IF OBJECT_ID(N'dbo.OCR_SUA_LOI', N'U') IS NULL
    CREATE TABLE dbo.OCR_SUA_LOI (
      rule_id    INT IDENTITY(1,1) PRIMARY KEY,
      wrong      NVARCHAR(100) NOT NULL,
      right_word NVARCHAR(100) NOT NULL,
      left_ctx   NVARCHAR(100) NOT NULL DEFAULT N'',
      right_ctx  NVARCHAR(100) NOT NULL DEFAULT N'',
      times      INT NOT NULL DEFAULT 1,
      created_by VARCHAR(50) NULL,
      created_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
      updated_at DATETIME2 NOT NULL DEFAULT SYSDATETIME()
    )`);
  ready = true;
}

/** Các cặp (từ sai, từ đúng, từ trước, từ sau) rút ra từ một dòng đã sửa. Rỗng nếu số từ đổi. */
function pairsOf(before, after) {
  const a = before.trim().split(/\s+/);
  const b = after.trim().split(/\s+/);
  if (a.length !== b.length) return [];
  const out = [];
  for (let i = 0; i < a.length; i += 1) {
    const wrong = strip(a[i]);
    const right = strip(b[i]);
    if (!wrong || !right || wrong === right || hasDigit(a[i]) || hasDigit(b[i])) continue;
    out.push({ wrong, right, left: key(a[i - 1]), after: key(a[i + 1]) });
  }
  return out;
}

/** Ghi các lần sửa tay vào sổ. edits: [{ before, text }] */
async function learn({ pool, sql }, edits, userId) {
  try {
    await ensureTable(pool);
    for (const { before, text } of edits) {
      if (text.trim() === before) continue;
      for (const p of pairsOf(before, text.trim())) {
        await pool.request()
          .input('w', sql.NVarChar(100), p.wrong).input('r', sql.NVarChar(100), p.right)
          .input('l', sql.NVarChar(100), p.left).input('x', sql.NVarChar(100), p.after)
          .input('u', sql.VarChar(50), userId || null)
          .query(`UPDATE dbo.OCR_SUA_LOI SET times = times + 1, updated_at = SYSDATETIME()
                   WHERE wrong = @w AND right_word = @r AND left_ctx = @l AND right_ctx = @x;
                  IF @@ROWCOUNT = 0
                    INSERT INTO dbo.OCR_SUA_LOI (wrong, right_word, left_ctx, right_ctx, created_by) VALUES (@w, @r, @l, @x, @u)`);
      }
    }
  } catch (err) {
    console.warn('[sổ lỗi] Không ghi được:', err.message);
  }
}

async function loadRules({ pool }) {
  await ensureTable(pool);
  const rows = (await pool.request().query('SELECT wrong, right_word, left_ctx, right_ctx FROM dbo.OCR_SUA_LOI')).recordset;
  const rules = new Map(); // "sai|trước|sau" -> Set(từ đúng)
  for (const r of rows) {
    const k = `${r.wrong}|${r.left_ctx}|${r.right_ctx}`;
    if (!rules.has(k)) rules.set(k, new Set());
    rules.get(k).add(r.right_word);
  }
  return rules;
}

/**
 * Áp sổ lỗi lên một trang vừa đọc. Trả về { content, layout, fixed, doubtful } (đầu vào không bị sửa tại chỗ).
 * Dòng đã tự sửa giữ bản máy đọc ở `o` và có lý do `k` để người kiểm; dòng gặp luật mơ hồ chỉ được đánh dấu.
 */
async function apply(deps, content, layout) {
  const none = { content, layout, fixed: 0, doubtful: 0 };
  if (!layout || !Array.isArray(layout.items)) return none;
  let rules;
  try { rules = await loadRules(deps); } catch (err) { console.warn('[sổ lỗi] Không đọc được:', err.message); return none; }
  if (!rules.size) return none;

  let text = content;
  let fixed = 0;
  let doubtful = 0;
  const items = layout.items.map((item, index) => {
    if (item.cell || item.img || !item.t) return item;
    const tokens = item.t.split(/\s+/);
    const notes = [];
    let changed = false;
    tokens.forEach((token, i) => {
      const found = rules.get(`${strip(token)}|${key(tokens[i - 1])}|${key(tokens[i + 1])}`);
      if (!found) return;
      if (found.size === 1) {
        const [right] = found;
        const core = strip(token);
        const at = token.indexOf(core);
        tokens[i] = `${token.slice(0, at)}${right}${token.slice(at + core.length)}`;
        notes.push(`sổ lỗi: «${core}» đã đổi thành «${right}» như lần sửa tay trước`);
        changed = true;
      } else {
        notes.push(`sổ lỗi: «${strip(token)}» từng được sửa theo ${found.size} cách khác nhau, chưa tự sửa`);
      }
    });
    if (!notes.length) return item;
    const next = { ...item, k: [item.k, ...notes].filter(Boolean).join('; ') };
    if (changed) {
      const nth = layout.items.slice(0, index).filter((x) => x.t === item.t).length;
      const replaced = replaceLine(text, item.t, tokens.join(' '), nth);
      next.o = item.o ?? item.t;
      next.t = tokens.join(' ');
      if (replaced !== null) text = replaced;
      fixed += 1;
    } else {
      doubtful += 1;
    }
    return next;
  });
  return { content: text, layout: { ...layout, items }, fixed, doubtful };
}

module.exports = { learn, apply, pairsOf };
