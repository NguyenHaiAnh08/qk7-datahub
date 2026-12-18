const pdfjsLibPromise = import('pdfjs-dist/legacy/build/pdf.mjs');
const Tesseract = require('tesseract.js');
const fs = require('fs');
const path = require('path');

// ═══════════════════════════════════════════════════════════════
// LOAD CONFIG — regex cấu trúc (JSON)
// ═══════════════════════════════════════════════════════════════
const CONFIG_PATH = path.join(__dirname, 'config', 'parser-patterns.json');

// Số hiệu của chính văn bản: nằm ở phần đầu và không đứng ngay sau tên một văn bản khác ("Luật", "Nghị định"...)
const CITED_BEFORE = /(Luật|Bộ luật|Pháp lệnh|Nghị định|Nghị quyết|Thông tư|Quyết định|Chỉ thị|Hiến pháp|Công văn|Kế hoạch|Điều lệ|Quy chế|Hướng dẫn|Thông báo)[^\n]{0,80}$/i;
// Dòng tên loại văn bản in hoa ("QUYẾT ĐỊNH", "THÔNG TƯ"...): số hiệu của văn bản luôn nằm phía trên dòng này
const TYPE_LINE = /^(NGHI DINH|NGHI QUYET|QUYET DINH|THONG TU( LIEN TICH)?|CHI THI|KE HOACH|THONG BAO|BAO CAO|QUY CHE|QUY DINH|HUONG DAN|TO TRINH|BIEN BAN|CHUONG TRINH|PHUONG AN|PHAP LENH|LUAT)$/;

/** Vùng được phép tìm số hiệu: từ dòng loại văn bản trở lên; không có dòng đó thì trước "Căn cứ", "Kính gửi"... */
function ownCodeArea(text) {
    const lines = text.split('\n');
    let stop = lines.findIndex((l, i) => {
        const line = l.trim();
        return i > 0 && line === line.toUpperCase() && TYPE_LINE.test(removeDiacritics(line).toUpperCase());
    });
    if (stop < 0) {
        stop = lines.findIndex((l, i) => i > 0 && /^\s*(Căn cứ|Kính gửi|Theo đề nghị|Xét đề nghị|Thực hiện)/i.test(l));
    }
    // "501//QĐ-BQP": OCR đọc nét số viết tay thành dấu "/", phần số không tin được nên để trống cho người đăng
    return lines.slice(0, stop > 0 ? stop : 25).join('\n').replace(/\d{1,5}\s*\/\s*[\/-]\s*(?=[A-ZĐ])/g, '/')
        .replace(/(S[ốo]\s*[:.]?\s*)\d{1,4}\s*\/(?!\s*20\d\d)\s*\d{1,4}\s*(?=\/)/g, '$1');
}

function findOwnCode(text) {
    const head = ownCodeArea(text);
    const pattern = new RegExp(COMPILED.codeStandard.source, 'gi');
    let m;
    while ((m = pattern.exec(head))) {
        const before = head.slice(Math.max(0, m.index - 100), m.index);
        if (CITED_BEFORE.test(before.split('\n').pop())) continue;
        return m;
    }
    return null;
}

// [PATCH 3 — 4.1]
// ═══════════════════════════════════════════════════════════════
// [v4.3] CONFIG MẶC ĐỊNH — Chỉ là fallback an toàn khi thiếu file JSON.
// Giá trị thực tế được đọc từ config/parser-patterns.json + env vars.
// ═══════════════════════════════════════════════════════════════
let PARSER_CONFIG = {
    document_code: 'S\\s*[ốo]\\s*[:.]?\\s*(\\d{1,5})?\\s*([\\/\\-])?\\s*([A-ZĐ][A-ZĐ0-9\\-]*(?:[\\/\\-][A-ZĐ0-9]+)*)',
    issued_date: 'ng[àa]y\\s*(\\d+)?\\s*th[áa]ng\\s*(\\d+)\\s*n[ăa]m\\s*(\\d{4})',
    title_stop: '^(Căn cứ|Kính gửi|Thực hiện|Căn cứ vào|HIỆU TRƯỞNG|CHỦ TỊCH|KT\\.|TM\\.|T\\/M|Nơi nhận)',
    roman_heading: '^\\s*(I|II|III|IV|V|VI|VII|VIII|IX|X|XI|XII)[\\-\\s\\.]',
    signer_name: '^[A-ZÀ-Ỹ][a-zà-ỹ]+(?:\\s+[A-ZÀ-Ỹ][a-zà-ỹ]+){1,4}$',

    suspicious_code_patterns: ['^\\d{1,3}/\\d{1,3}$', '^/[^A-ZĐ]', '^-', '^\\d+$'],
    code_rematch_strict: 'S[ốo]\\s*[:.]?\\s*(\\d{1,5})\\s*[\\/\\-]\\s*([A-ZĐ][A-ZĐ0-9\\/\\-]*(?:\\s+[A-ZĐ0-9][A-ZĐ0-9\\/\\-]+)*)',
    fallback_command: '^(Đ[ẢA]NG\\s*B[ỘO]|QU[ÂA]N\\s*KHU|B[ỘO]\\s*T[ƯU]\\s*L[ỆE]NH|S[ƯU]\\s*ĐO[ÀA]N|TRUNG\\s*ĐO[ÀA]N|L[ỮU]\\s*ĐO[ÀA]N|TI[ỂE]U\\s*ĐO[ÀA]N|Đ[ẠA]I\\s*Đ[ỘO]I)',
    fallback_unit: '(Đ[ẢA]NG\\s*[ỦU]Y|TR[ƯU][ỜO]NG|S[ƯU]\\s*ĐO[ÀA]N|TRUNG\\s*ĐO[ÀA]N|L[ỮU]\\s*ĐO[ÀA]N|TI[ỂE]U\\s*ĐO[ÀA]N|PH[ÒO]NG|BAN|KHOA|VI[ỆE]N|TRUNG\\s*T[ÂA]M|Đ[ỘO]I)',
    rank_prefix: '\\b(Đại|Thượng|Trung|Thiếu|Chuẩn|Dai|Thuong|Thieu|Chuan)\\s+[A-ZÀ-Ỹa-zà-ỹ]{1,5}',

    extract_text: {
        same_line_tolerance_px: 5,
        mid_column_tolerance_ratio: 0.08,
    },
};

// ═══════════════════════════════════════════════════════════════
// [v4.3] ĐỌC NGƯỠNG TỪ ENV (không hard-code nữa)
// ═══════════════════════════════════════════════════════════════
const PARSER_THRESHOLDS = {
    garbageTcvnRatio: parseFloat(process.env.PARSER_GARBAGE_TCVN_RATIO || '0.03'),
    garbageMeaningfulRatio: parseFloat(process.env.PARSER_GARBAGE_MEANINGFUL_RATIO || '0.3'),
    ocrConfidenceMin: parseFloat(process.env.PARSER_OCR_CONFIDENCE_MIN || '70'),
    headerOcrDarkRatioMin: parseFloat(process.env.PARSER_HEADER_OCR_DARK_RATIO_MIN || '0.005'),
    headerOcrThreshold: parseInt(process.env.PARSER_HEADER_OCR_THRESHOLD || '140', 10),
    renderScale: parseInt(process.env.PARSER_RENDER_SCALE || '3', 10),
    headerRenderScale: parseInt(process.env.PARSER_HEADER_RENDER_SCALE || '4', 10),
    signerTailPages: parseInt(process.env.PARSER_SIGNER_TAIL_PAGES || '3', 10),
    earlyOcrPages: parseInt(process.env.PARSER_EARLY_OCR_PAGES || '1', 10),
};

try {
    if (fs.existsSync(CONFIG_PATH)) {
        const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
        PARSER_CONFIG = { ...PARSER_CONFIG, ...raw };
        console.log('[parser] Loaded config/parser-patterns.json');
    } else {
        console.warn('[parser] Không tìm thấy config/parser-patterns.json, dùng default');
    }
} catch (err) {
    console.error('[parser] Lỗi đọc config:', err.message);
}

// [PATCH 3 — 4.2]
// ═══════════════════════════════════════════════════════════════
// [v4.3] Compile 1 lần — tái sử dụng cho mọi lần parse
// ═══════════════════════════════════════════════════════════════
const COMPILED = {
    suspiciousCodePatterns: [],
    codeRematchStrict: null,
    fallbackCommand: null,
    fallbackUnit: null,
    rankPrefix: null,
    signerName: null,
    titleStop: null,
    romanHeading: null,
    codeStandard: null,
    issuedDate: null,
};

function compileParserRegexes() {
    try {
        COMPILED.suspiciousCodePatterns = (PARSER_CONFIG.suspicious_code_patterns || []).map((p) => new RegExp(p, 'i'));
        COMPILED.codeRematchStrict = new RegExp(PARSER_CONFIG.code_rematch_strict, 'i');
        COMPILED.fallbackCommand = new RegExp(PARSER_CONFIG.fallback_command);
        COMPILED.fallbackUnit = new RegExp(PARSER_CONFIG.fallback_unit);
        COMPILED.rankPrefix = new RegExp(PARSER_CONFIG.rank_prefix, 'gi');
        COMPILED.signerName = new RegExp(PARSER_CONFIG.signer_name, 'i');
        COMPILED.titleStop = new RegExp(PARSER_CONFIG.title_stop, 'i');
        COMPILED.romanHeading = new RegExp(PARSER_CONFIG.roman_heading);
        COMPILED.codeStandard = new RegExp(PARSER_CONFIG.document_code, 'i');
        COMPILED.issuedDate = new RegExp(PARSER_CONFIG.issued_date, 'i');
        console.log('[parser] ✅ Compiled all regexes from config');
    } catch (err) {
        console.error('[parser] ❌ Lỗi compile regex:', err.message);
        throw err;
    }
}
compileParserRegexes();

// [PATCH 3 — NEW] Helper làm sạch ký tự ẩn (zero-width, control, nbsp)
function sanitizeHiddenChars(text) {
    if (!text || typeof text !== 'string') return '';
    return text
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
        .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
        .replace(/\u00A0/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

const STRICT_MODE = (process.env.PARSER_STRICT_MODE || 'false').toLowerCase() === 'true';

// [PATCH 3 — 4.3] isGarbageText đọc ngưỡng từ PARSER_THRESHOLDS
function isGarbageText(text) {
    if (!text) return false;
    const trimmed = text.trim();
    if (trimmed.length < 50) return false;

    const tcvn3TypoCount = (trimmed.match(/[\u00A0-\u00BF]/g) || []).length;
    if (tcvn3TypoCount / trimmed.length > PARSER_THRESHOLDS.garbageTcvnRatio) return true;

    const tokens = trimmed.split(/\s+/).filter(t => t.length >= 2);
    const meaningfulTokens = tokens.filter(t => /^[a-zA-Z0-9À-ỹ]{2,}$/.test(t));
    const meaningfulChars = meaningfulTokens.reduce((sum, t) => sum + t.length, 0);
    return meaningfulChars / trimmed.length < PARSER_THRESHOLDS.garbageMeaningfulRatio;
}

// ═══════════════════════════════════════════════════════════════
// CACHE CATALOGS
// ═══════════════════════════════════════════════════════════════
const CATALOG_CACHE_TTL_MS = 5 * 60 * 1000;
let catalogCache = { data: null, loadedAt: 0 };

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ═══════════════════════════════════════════════════════════════
// FUZZY MATCHING
// ═══════════════════════════════════════════════════════════════
function removeDiacritics(str) {
    if (!str) return '';
    return str
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd').replace(/Đ/g, 'D')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

function levenshtein(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) dp[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
        for (let j = 1; j <= b.length; j++) {
            dp[i][j] = Math.min(
                dp[i - 1][j] + 1,
                dp[i][j - 1] + 1,
                dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
            );
        }
    }
    return dp[a.length][b.length];
}

function fuzzyMatch(input, candidates, threshold = 2) {
    if (!input || !candidates || candidates.length === 0) return null;
    const inputNorm = removeDiacritics(input);
    let best = null;
    let bestDist = Infinity;

    for (const c of candidates) {
        const cName = typeof c === 'string' ? c : (c?.name || '');
        if (!cName) continue;
        const cNorm = removeDiacritics(cName);
        const dist = levenshtein(inputNorm, cNorm);
        if (dist === 0) return cName;
        if (dist < bestDist && dist <= threshold) {
            bestDist = dist;
            best = cName;
        }
    }
    return best;
}

async function loadCatalogs(getPool, sql) {
    if (catalogCache.data && Date.now() - catalogCache.loadedAt < CATALOG_CACHE_TTL_MS) {
        return catalogCache.data;
    }

    const pool = await getPool();

    let docTypes = [];
    try {
        const typesRes = await pool.request().query(`SELECT type_id, name FROM DOCUMENT_TYPE`);
        docTypes = typesRes.recordset || [];
    } catch (err) {
        console.warn('[parser] Lỗi đọc DOCUMENT_TYPE:', err.message);
    }

    let ranks = [];
    try {
        const ranksRes = await pool.request().query(`SELECT name FROM MILITARY_RANK WHERE active = 1 ORDER BY sort_order`);
        ranks = ranksRes.recordset.map(r => r.name).filter(Boolean);
    } catch (err) {
        console.warn('[parser] Lỗi đọc MILITARY_RANK:', err.message);
    }

    let positions = [];
    try {
        const positionsRes = await pool.request().query(`SELECT name FROM MILITARY_POSITION WHERE active = 1 ORDER BY sort_order`);
        positions = positionsRes.recordset.map(p => p.name).filter(Boolean);
    } catch (err) {
        console.warn('[parser] Lỗi đọc MILITARY_POSITION:', err.message);
    }

    let units = [];
    try {
        const unitsRes = await pool.request().query(`
            SELECT u.unit_id, u.name, u.parent_id
            FROM UNIT u
            UNION
            SELECT ua.unit_id, ua.alias_text AS name, u.parent_id
            FROM UNIT_ALIAS ua
            JOIN UNIT u ON u.unit_id = ua.unit_id
        `);
        units = unitsRes.recordset || [];
    } catch (err) {
        console.warn('[parser] Không đọc được UNIT_ALIAS, fallback query bảng UNIT:', err.message);
        try {
            const fallbackUnits = await pool.request().query(`SELECT unit_id, name, parent_id FROM UNIT`);
            units = fallbackUnits.recordset || [];
        } catch (e) {
            console.error('[parser] Lỗi query UNIT:', e.message);
        }
    }

    let patterns = [];
    try {
        const patternsRes = await pool.request().query(`
            SELECT type_id, pattern_type, regex, priority
            FROM DOCUMENT_TYPE_PATTERN
            WHERE active = 1
            ORDER BY priority DESC, pattern_id
        `);
        patterns = patternsRes.recordset || [];
    } catch (err) {
        console.warn('[parser] Không đọc được DOCUMENT_TYPE_PATTERN từ DB, dùng pattern mặc định:', err.message);
    }

    if (!patterns || patterns.length === 0) {
        patterns = docTypes.map((dt, idx) => ({
            pattern_id: idx + 1,
            type_id: dt.type_id,
            pattern_type: 'header',
            regex: `^\\s*${escapeRegex(dt.name.toUpperCase())}\\s*(?:[:\\-\\.]\\s*(.*)|$)`,
            priority: 10
        }));
    }

    const buildPattern = (items) =>
        items.filter(Boolean).map(s => s.trim()).filter(s => s.length > 0)
            .sort((a, b) => b.length - a.length)
            .map(escapeRegex).join('|');

    const rankPattern = buildPattern(ranks);
    const positionPattern = buildPattern(positions);

    const docTypeMap = {};
    for (const dt of docTypes) docTypeMap[dt.name.toUpperCase()] = dt.type_id;

    const rootUnits = units.filter(u => !u.parent_id).map(u => u.name.toUpperCase());
    const childUnits = units.filter(u => u.parent_id).map(u => u.name.toUpperCase());

    const posPatternStr = positions
        .map(p => {
            const withD = escapeRegex(p);
            const withoutD = escapeRegex(removeDiacritics(p));
            return withD === withoutD ? withD : `(?:${withD}|${withoutD})`;
        })
        .sort((a, b) => b.length - a.length)
        .join('|');

    const compiledPatterns = patterns.map(p => {
        try {
            return { ...p, compiled: new RegExp(p.regex, 'm') };
        } catch (err) {
            console.error(`[parser] Regex lỗi pattern #${p.pattern_id}:`, err.message);
            return null;
        }
    }).filter(Boolean);

    catalogCache.data = {
        docTypes, docTypeMap, ranks, positions, units,
        rankPattern, positionPattern,
        posPatternStr,
        rootUnits, childUnits,
        patterns: compiledPatterns,
    };
    catalogCache.loadedAt = Date.now();

    console.log(`[catalog] Loaded: ${docTypes.length} types, ${ranks.length} ranks, ${positions.length} positions, ${units.length} unit aliases, ${compiledPatterns.length} patterns`);
    console.log(`[catalog] Mode: ${STRICT_MODE ? 'STRICT (DB only)' : 'LENIENT (có fallback)'}`);

    return catalogCache.data;
}

function invalidateCatalogCache() {
    catalogCache.data = null;
    catalogCache.loadedAt = 0;
}

async function matchUnitByName(getPool, sql, name) {
    if (!name || !name.trim()) return null;
    const normalize = (s) => (s || '').trim().replace(/\s+/g, ' ').toUpperCase().normalize('NFC');
    const target = normalize(name);
    const catalog = await loadCatalogs(getPool, sql);
    const matches = catalog.units
        .map(u => ({ ...u, normalized: normalize(u.name) }))
        .filter(u => u.normalized === target);
    if (matches.length === 0) return null;
    return { unit_id: matches[0].unit_id, matched_by: 'name/alias' };
}

/**
 * Trích xuất text từ file PDF số (Digital PDF) bằng pdfjs-dist.
 * Chạy bất đồng bộ (async/await), không sử dụng OCR, không block Event Loop.
 * @param {Buffer|Uint8Array} buffer - Buffer file PDF
 * @returns {Promise<{ text: string, charCount: number, pageCount: number, pages: Array }>}
 */
async function extractTextFromDigitalPdf(buffer) {
    try {
        const extracted = await extractTextItems(buffer);
        const fullText = (extracted && extracted.fullText) ? extracted.fullText.trim() : '';
        const pages = (extracted && extracted.pages) ? extracted.pages : [];
        return {
            text: fullText,
            charCount: fullText.replace(/\s+/g, '').length,
            pageCount: pages.length,
            pages,
        };
    } catch (err) {
        console.warn('[extractTextFromDigitalPdf] Lỗi trích xuất digital text:', err.message);
        return {
            text: '',
            charCount: 0,
            pageCount: 0,
            pages: [],
            error: err.message,
        };
    }
}

// [PATCH 3 — 4.4] extractTextItems đọc tolerance từ config
async function extractTextItems(buffer) {
    const pdfjsLib = await pdfjsLibPromise;
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise;
    const pages = [];

    const sameLineTol = PARSER_CONFIG.extract_text?.same_line_tolerance_px ?? 5;
    const midColRatio = PARSER_CONFIG.extract_text?.mid_column_tolerance_ratio ?? 0.08;

    const totalPages = pdf.numPages;
    const pageIndices = totalPages <= 5
        ? Array.from({ length: totalPages }, (_, i) => i + 1)
        : [1, 2, 3, totalPages - 1, totalPages];

    for (const i of pageIndices) {
        let page, viewport, textContent;
        try {
            page = await pdf.getPage(i);
            viewport = page.getViewport({ scale: 1 });
            textContent = await page.getTextContent();
        } catch (pageErr) {
            continue;
        }

        const rawItems = textContent.items
            .filter(it => typeof it.str === 'string' && it.str.length > 0)
            .map(it => ({
                str: it.str,
                x: it.transform?.[4] ?? 0,
                y: it.transform?.[5] ?? 0,
                width: it.width || 0,
                height: it.height || 0,
            }));

        rawItems.sort((a, b) => {
            const yDiff = b.y - a.y;
            if (Math.abs(yDiff) < sameLineTol) return a.x - b.x;
            return yDiff;
        });

        const lines = [];
        for (const it of rawItems) {
            const lastLine = lines[lines.length - 1];
            if (lastLine && Math.abs(lastLine.y - it.y) < sameLineTol) {
                lastLine.items.push(it);
                lastLine.maxX = Math.max(lastLine.maxX || 0, it.x + it.width);
            } else {
                lines.push({ y: it.y, items: [it], maxX: it.x + it.width });
            }
        }

        const midX = viewport.width / 2;
        const tolerance = viewport.width * midColRatio;

        const pageLines = lines.map(line => {
            const sortedItems = line.items.sort((a, b) => a.x - b.x);

            const leftItems = sortedItems.filter(it => it.x < midX - tolerance);
            const rightItems = sortedItems.filter(it => it.x > midX + tolerance);
            const crossItems = sortedItems.filter(it =>
                it.x >= midX - tolerance && it.x <= midX + tolerance
            );

            if (leftItems.length === 0 || rightItems.length === 0) {
                return sortedItems.map(it => it.str).join(' ').replace(/\s+/g, ' ').trim();
            }

            const leftText = leftItems.map(it => it.str).join(' ').replace(/\s+/g, ' ').trim();
            const rightText = rightItems.map(it => it.str).join(' ').replace(/\s+/g, ' ').trim();
            const crossText = crossItems.map(it => it.str).join(' ').trim();

            const parts = [leftText, crossText, rightText].filter(Boolean);
            return parts.join(' | ');
        }).filter(Boolean);

        const pageText = pageLines.join('\n');

        pages.push({
            pageNum: i,
            items: rawItems,
            lines: pageLines,
            text: pageText,
            height: viewport.height,
            width: viewport.width,
        });
    }

    const fullText = pages.map(p => p.text).join('\n\n');
    return { pages, fullText };
}

// [v2026.11] Đường dẫn WASM (jbig2.wasm, openjpeg.wasm) & tessdata cục bộ (Air-Gapped)
const PDFJS_WASM_URL = (() => {
    try {
        const pdfjsRoot = path.dirname(require.resolve('pdfjs-dist/package.json'));
        const wasmDir = path.join(pdfjsRoot, 'wasm');
        if (fs.existsSync(wasmDir)) {
            return wasmDir.replace(/\\/g, '/') + '/';
        }
    } catch (_) {}
    return undefined;
})();

const TESSDATA_DIR = (() => {
    const candidates = [__dirname, path.join(__dirname, '..', 'data')];
    for (const dir of candidates) {
        if (
            fs.existsSync(path.join(dir, 'vie.traineddata')) &&
            fs.existsSync(path.join(dir, 'eng.traineddata'))
        ) {
            return dir;
        }
    }
    return null;
})();

// [PATCH 3 — 4.5] renderPdfToImages đọc scale mặc định từ PARSER_THRESHOLDS + truyền wasmUrl giải mã JBIG2
async function renderPdfToImages(buffer, scale = PARSER_THRESHOLDS.renderScale, maxPages = 2) {
    try {
        const { pdf: pdfToImg } = await import('pdf-to-img');
        const images = [];
        const renderOpts = { scale };
        if (PDFJS_WASM_URL) {
            renderOpts.docInitParams = { wasmUrl: PDFJS_WASM_URL };
        }
        const document = await pdfToImg(buffer, renderOpts);
        try {
            for await (const page of document) {
                images.push(page);
                if (maxPages && images.length >= maxPages) break;
            }
        } finally {
            if (typeof document.destroy === 'function') {
                await document.destroy().catch(() => {});
            }
        }
        return images;
    } catch (err) {
        console.error('[renderPdfToImages]', err.message);
        return [];
    }
}

async function ocrImage(imageBuffer) {
    try {
        const tessOpts = { logger: () => {} };
        if (TESSDATA_DIR) {
            tessOpts.langPath = TESSDATA_DIR;
            tessOpts.gzip = false;
            tessOpts.cacheMethod = 'none';
        }
        const { data: { text } } = await Tesseract.recognize(imageBuffer, 'vie+eng', tessOpts);
        return text || '';
    } catch (err) {
        console.error('[ocrImage]', err.message);
        return '';
    }
}

// [PATCH 3 — 4.6] ocrNumberFromHeader dùng PARSER_THRESHOLDS
async function ocrNumberFromHeader(buffer, pages) {
    if (!pages || pages.length === 0) return null;

    const page1 = pages[0];
    const items = page1.items || [];
    const pageHeight = page1.height || 842;

    const soItem = items.find(it => /^S[ốo]\s*:?\s*$/.test(it.str.trim()));
    if (!soItem) return null;

    const sameLine = items
        .filter(it => Math.abs(it.y - soItem.y) < 5 && it.x > soItem.x - 2)
        .sort((a, b) => a.x - b.x);

    let xStart = soItem.x + (soItem.width || 25);
    let xEnd = xStart + 100;

    for (const it of sameLine) {
        if (it.x <= soItem.x + 5) continue;
        if (!it.str.trim()) { xEnd = it.x + (it.width || 40); break; }
        if (it.str.includes('/')) { xEnd = it.x; break; }
    }

    if (xEnd <= xStart + 10) xEnd = xStart + 80;
    const cropWidthPDF = xEnd - xStart;
    if (cropWidthPDF < 20) return null;

    const images = await renderPdfToImages(buffer, PARSER_THRESHOLDS.headerRenderScale);
    if (images.length === 0) return null;
    const pageImage = images[0];

    const scale = PARSER_THRESHOLDS.headerRenderScale;
    const yTopPDF = pageHeight - soItem.y - 12;
    const yBottomPDF = pageHeight - soItem.y + 18;

    const cropX = Math.max(0, Math.round(xStart * scale) - 15);
    const cropY = Math.max(0, Math.round(yTopPDF * scale));
    const cropW = Math.round(cropWidthPDF * scale) + 30;
    const cropH = Math.round((yBottomPDF - yTopPDF) * scale);

    try {
        const sharp = require('sharp');
        const croppedBuffer = await sharp(pageImage)
            .extract({ left: cropX, top: cropY, width: cropW, height: cropH })
            .grayscale()
            .normalize()
            .resize({ width: cropW * 3, kernel: 'lanczos3' })
            .sharpen()
            .threshold(PARSER_THRESHOLDS.headerOcrThreshold)
            .png()
            .toBuffer();

        const { data: rawPixels, info } = await sharp(croppedBuffer).raw().toBuffer({ resolveWithObject: true });

        let darkPixels = 0;
        const totalPixels = info.width * info.height;
        for (let i = 0; i < rawPixels.length; i += info.channels) {
            if (rawPixels[i] < 128) darkPixels++;
        }
        const darkRatio = darkPixels / totalPixels;

        if (darkRatio < PARSER_THRESHOLDS.headerOcrDarkRatioMin) return null;

        const headerTessOpts = {
            tessedit_char_whitelist: '0123456789',
            logger: () => {},
        };
        if (TESSDATA_DIR) {
            headerTessOpts.langPath = TESSDATA_DIR;
            headerTessOpts.gzip = false;
            headerTessOpts.cacheMethod = 'none';
        }
        const { data } = await Tesseract.recognize(croppedBuffer, 'eng', headerTessOpts);

        const cleaned = data.text.replace(/\D/g, '').trim();
        const confidence = data.confidence || 0;

        if (confidence < PARSER_THRESHOLDS.ocrConfidenceMin) return null;

        if (cleaned && cleaned.length >= 1 && cleaned.length <= 4) {
            const numVal = parseInt(cleaned, 10);
            if (numVal > 0 && numVal <= 9999) return cleaned;
        }
        return null;
    } catch (err) {
        console.error('[header-ocr]', err.message);
        return null;
    }
}

// ═══════════════════════════════════════════════════════════════
// DB-FIRST SCAN — tìm đơn vị trong header text từ catalog DB
// ═══════════════════════════════════════════════════════════════
function findUnitsInText(text, catalog, opts = {}) {
    const {
        maxLinesToScan = 12,
        minLength = 5,
        allowSingleLevel = true,
    } = opts;

    if (!catalog || !catalog.units || catalog.units.length === 0) {
        return { parent: null, unit: null, candidates: [] };
    }

    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
    const headerText = lines.slice(0, maxLinesToScan).join('\n');

    const normalize = (s) =>
        (s || '').trim().replace(/\s+/g, ' ').toUpperCase().normalize('NFC');

    const normalizedHeader = normalize(headerText);

    const sortedUnits = catalog.units
        .map(u => ({
            unit_id: u.unit_id,
            name: u.name,
            parent_id: u.parent_id,
            normalized: normalize(u.name),
        }))
        .filter(u => u.normalized.length >= minLength)
        .sort((a, b) => b.normalized.length - a.normalized.length);

    const rawMatches = [];
    for (const unit of sortedUnits) {
        let searchFrom = 0;
        while (true) {
            const idx = normalizedHeader.indexOf(unit.normalized, searchFrom);
            if (idx < 0) break;

            const charBefore = idx === 0 ? ' ' : normalizedHeader[idx - 1];
            const charAfter = idx + unit.normalized.length >= normalizedHeader.length
                ? ' '
                : normalizedHeader[idx + unit.normalized.length];

            const isWordBoundary = /[\s\-\/,.;:]/.test(charBefore) && /[\s\-\/,.;:]/.test(charAfter);

            if (isWordBoundary) {
                rawMatches.push({
                    unit_id: unit.unit_id,
                    name: unit.name,
                    parent_id: unit.parent_id,
                    position: idx,
                    length: unit.normalized.length,
                });
            }
            searchFrom = idx + 1;
        }
    }

    rawMatches.sort((a, b) => {
        if (a.position !== b.position) return a.position - b.position;
        return b.length - a.length;
    });

    const nonOverlapping = [];
    for (const candidate of rawMatches) {
        const cStart = candidate.position;
        const cEnd = candidate.position + candidate.length;
        const overlaps = nonOverlapping.some(existing => {
            const eStart = existing.position;
            const eEnd = existing.position + existing.length;
            return !(cEnd <= eStart || cStart >= eEnd);
        });
        if (!overlaps) nonOverlapping.push(candidate);
    }

    nonOverlapping.sort((a, b) => a.position - b.position);

    console.log('[findUnits] Candidates:',
        nonOverlapping.map(m => `${m.unit_id}="${m.name}"@${m.position}`).join(', ') || '(none)'
    );

    if (nonOverlapping.length === 0) return { parent: null, unit: null, candidates: [] };
    if (nonOverlapping.length === 1) {
        if (!allowSingleLevel) return { parent: null, unit: null, candidates: nonOverlapping };
        return { parent: null, unit: nonOverlapping[0], candidates: nonOverlapping };
    }

    const m0 = nonOverlapping[0];
    const m1 = nonOverlapping[1];

    if (m1.parent_id && m1.parent_id === m0.unit_id) {
        return { parent: m0, unit: m1, candidates: nonOverlapping };
    }
    if (!m0.parent_id) {
        return { parent: m0, unit: m1, candidates: nonOverlapping };
    }
    if (!m1.parent_id) {
        return { parent: m1, unit: m0, candidates: nonOverlapping };
    }

    const longer = m0.length >= m1.length ? m0 : m1;
    const shorter = m0.length >= m1.length ? m1 : m0;
    return { parent: shorter, unit: longer, candidates: nonOverlapping };
}

// ═══════════════════════════════════════════════════════════════
// NGƯỜI KÝ — chỉ lấy trong khối chữ ký; không chắc thì để trống
// ═══════════════════════════════════════════════════════════════
// Họ phổ biến để phân biệt họ tên với dòng chữ ngắn bất kỳ (so đúng dấu: "Chu" là họ, "Chủ" thì không)
const SURNAME_LIST = ('nguyễn trần lê phạm hoàng huỳnh phan vũ võ đặng bùi đỗ hồ ngô dương lý đào đinh mai trịnh '
    + 'lâm phùng lương tô hà cao châu tạ thái quách triệu vương đoàn lưu tăng la mạc kiều nông giáp khuất chu trương đồng '
    + 'thân tống phí ông lục ninh nghiêm bế hứa sầm vi đàm uông từ thạch sơn lạc ma lò cù kim viên diệp âu nhữ bạch tôn '
    + 'yên văn mẫn khổng liễu nhâm tiêu').normalize('NFC').split(' ');
const VN_SURNAMES = new Set(SURNAME_LIST);
// Dùng khi bản quét mất hết dấu
const VN_SURNAMES_PLAIN = new Set(SURNAME_LIST.map(w => removeDiacritics(w)));
// Địa danh, cụm từ hành chính bắt đầu bằng chữ trùng họ người
const NOT_PERSON = new Set(('hà nội|hà giang|hà nam|hà tĩnh|cao bằng|lâm đồng|lạng sơn|hồ chí minh|đồng nai|đồng tháp|thái nguyên|'
    + 'thái bình|sơn la|ninh bình|ninh thuận|lai châu|văn phòng|văn bản|đồng chí|lưu trữ|tiêu chuẩn|tăng cường|từ ngày|lý do')
    .normalize('NFC').split('|'));
const RANK_PREFIX_NAME = /^((?:Đại|Thượng|Trung|Thiếu)\s+(?:tướng|tá|úy|uý)(?:\s+QNCN)?)\s+(.+)$/i;
// Dấu hiệu mở đầu khối chữ ký (so trên chữ đã bỏ dấu)
const SIGN_PREFIX = /^(tm|kt|tl|tuq|q|t\/m|k\/t)\s*[.\s]/;
const SIGN_TITLE = /(thu tuong|bo truong|thu truong|chu tich|tu lenh|chinh uy|chinh tri vien|giam doc|hieu truong|chi huy truong|tham muu truong|chanh van phong|cuc truong|vu truong|vien truong|truong phong|truong ban|chu nhiem|bi thu|tieu doan truong|trung doan truong|su doan truong|lu doan truong)/;
const SIGN_WINDOW_LINES = 40;

function isTitleCaseWord(word) {
    return /^\p{L}+$/u.test(word)
        && word[0] === word[0].toUpperCase() && word[0] !== word[0].toLowerCase()
        && word.slice(1) === word.slice(1).toLowerCase();
}

// Trả về { name, rank } nếu một đoạn của dòng đúng là họ tên người, ngược lại null
function personNameInLine(line) {
    const segments = line.split(/[;:.,()|]|\s[-–—]\s/);
    for (const segment of segments) {
        let candidate = segment.replace(/^[\s\-–—*'"]+|[\s\-–—*'"]+$/g, '');
        let rank = null;
        const ranked = candidate.match(RANK_PREFIX_NAME);
        if (ranked) { rank = ranked[1]; candidate = ranked[2].trim(); }
        const words = candidate.split(/\s+/);
        if (words.length < 2 || words.length > 5) continue;
        if (!words.every(isTitleCaseWord)) continue;
        const name = words.join(' ');
        const lower = name.normalize('NFC').toLowerCase();
        const first = lower.split(' ')[0];
        const unaccented = removeDiacritics(name) === lower;
        if (!VN_SURNAMES.has(first) && !(unaccented && VN_SURNAMES_PLAIN.has(first))) continue;
        if (NOT_PERSON.has(lower) || NOT_PERSON.has(lower.split(' ').slice(0, 2).join(' '))) continue;
        return { name, rank };
    }
    return null;
}

function isSignatureAnchor(line) {
    const plain = removeDiacritics(line);
    if (plain.includes('noi nhan') || SIGN_PREFIX.test(plain)) return true;
    // Chức danh trong khối chữ ký viết in hoa; chữ thường trong thân văn bản không tính
    return line === line.toUpperCase() && SIGN_TITLE.test(plain);
}

/**
 * Tìm người ký: họ tên đầu tiên đứng sau "Nơi nhận", "TM./KT./TL." hoặc dòng chức danh in hoa.
 * Không có dấu hiệu khối chữ ký thì chỉ nhận dòng có cấp bậc đi kèm họ tên.
 * anchored: họ tên đứng sau dấu hiệu khối chữ ký; standalone: đoạn cuối dòng chỉ ghi họ tên (kèm cấp bậc),
 * phần trước dấu ngắt thường là đuôi dòng "Nơi nhận" lọt vào vùng cắt.
 * @returns {{signer: string, position: string|null, anchored: boolean, standalone: boolean}|null}
 */
function extractSigner(rawText, catalog = null) {
    const lines = sanitizeHiddenChars(rawText).split('\n').map(l => l.trim()).filter(Boolean);
    let anchor = -Infinity;
    let blockStart = 0;
    let rankedOnly = null;

    for (let i = 0; i < lines.length; i++) {
        if (isSignatureAnchor(lines[i])) {
            if (i - anchor > SIGN_WINDOW_LINES) blockStart = i;
            anchor = i;
            continue;
        }
        const person = personNameInLine(lines[i]);
        if (!person) continue;
        const signer = person.rank ? `${person.rank} ${person.name}` : person.name;
        const tail = lines[i].split(/[;:.,()|]|\s[-–—]\s/)
            .map(s => s.replace(/^[\s\-–—*'"]+|[\s\-–—*'"]+$/g, '').replace(/\s+/g, ' ')).filter(Boolean).pop() || '';
        const standalone = tail.endsWith(person.name) && tail.length <= signer.length + 6;
        if (i - anchor <= SIGN_WINDOW_LINES) {
            let position = null;
            if (catalog?.positionPattern) {
                const block = lines.slice(Math.max(blockStart, i - 8), i + 1).join('\n');
                const found = [...block.matchAll(new RegExp(catalog.positionPattern, 'g'))].map(m => m[0]);
                if (found.length) position = found.reduce((a, b) => (a.length >= b.length ? a : b));
            }
            return { signer, position, anchored: true, standalone };
        }
        if (person.rank && !rankedOnly) rankedOnly = { signer, position: null, anchored: false, standalone };
    }
    return rankedOnly;
}

// [PATCH 3 — 4.8] extractMetadata — dùng COMPILED thay toàn bộ regex hard-code
function extractMetadata(rawText, catalog = null) {
    if (!catalog) {
        catalog = {
            docTypes: [], docTypeMap: {}, ranks: [], positions: [], units: [],
            rankPattern: '', positionPattern: '',
            rootUnits: [], childUnits: [], patterns: [],
        };
    }
    const text = sanitizeHiddenChars(rawText);

    const result = {
        document_code: null,
        document_number: null,
        doc_type_code: null,
        doc_type_name: null,
        title: null,
        issued_date: null,
        signer: null,
        signer_position: null,
        issuer_unit_name: null,
        issuer_parent_unit_name: null,
    };

    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);

    // ═══════════════════════════════════════════════════════════════
    // Số hiệu — Dùng COMPILED.codeStandard
    // ═══════════════════════════════════════════════════════════════
    // Chỉ tìm ở phần đầu (trước "Căn cứ", "Kính gửi"...) và bỏ số của văn bản được trích dẫn ("Luật ... số 36/2018/QH14").
    // Nếu không thấy số hiệu thật thì để trống cho người đăng nhập, không lấy số của đoạn dưới.
    const codeMatch = findOwnCode(text);
    if (codeMatch) {
        const num = (codeMatch[1] || '').trim();
        const sep = codeMatch[2] || '/';
        const rawSuffix = (codeMatch[3] || '').replace(/\s*([\/\-])\s*/g, '$1').trim().toUpperCase();

        if (!num && codeMatch[2] && rawSuffix) {
            // Chỉ thấy phần đuôi ("Số: /QĐ-BQP"): số viết tay bị mất, để bước đọc lại vùng đầu trang bù vào
            result.document_code = `${sep}${rawSuffix}`;
        }
        if (num) {
            result.document_number = num;
            result.document_code = `${num}${sep}${rawSuffix}`;
            result.document_code = result.document_code.replace(/ND-CP/g, 'NĐ-CP').replace(/QD-/g, 'QĐ-');

            // [v2026.11] Hỗ trợ dạng văn bản có năm: ví dụ 224/2026/NĐ-CP hoặc 224/2026/ND-CP
            let guessType = rawSuffix.split(/[\/\-]/)[0];
            if (/^\d{4}$/.test(guessType)) {
                const parts = rawSuffix.split(/[\/\-]/);
                if (parts.length > 1) guessType = parts[1];
            }

            const catalogType = (catalog.docTypes || []).find(t => 
                t.type_id.toUpperCase() === guessType.toUpperCase() ||
                removeDiacritics(t.type_id).toUpperCase() === removeDiacritics(guessType).toUpperCase()
            );
            if (catalogType) {
                result.doc_type_code = catalogType.type_id;
                result.doc_type_name = catalogType.name.toUpperCase();
                if (rawSuffix.includes('ND-CP')) {
                    result.document_code = result.document_code.replace(/ND-CP/g, 'NĐ-CP');
                }
            }
        }
    }

    // ═══════════════════════════════════════════════════════════════
    // [v4.3] Re-match suspicious code — đọc từ COMPILED
    // ═══════════════════════════════════════════════════════════════
    if (result.document_code) {
        const isSuspicious = COMPILED.suspiciousCodePatterns.some(p => p.test(result.document_code));
        if (isSuspicious) {
            // Tìm lại cũng chỉ trong phần đầu, không lấy số của văn bản được trích dẫn ở phần căn cứ
            const strictMatch = ownCodeArea(text).match(COMPILED.codeRematchStrict);
            if (strictMatch) {
                const fixedCode = `${strictMatch[1]}/${strictMatch[2]}`.replace(/\s+/g, '');
                if (fixedCode.length > result.document_code.length) {
                    result.document_number = strictMatch[1];
                    result.document_code = fixedCode;
                }
            }
        }
    }

    // ═══════════════════════════════════════════════════════════════
    // Ngày ban hành — COMPILED.issuedDate
    // ═══════════════════════════════════════════════════════════════
    const dateMatch = text.match(COMPILED.issuedDate);
    if (dateMatch) {
        const day = (dateMatch[1] || '').trim();
        const month = (dateMatch[2] || '').padStart(2, '0');
        const year = dateMatch[3];
        if (!day) result.issued_date = null;
        else result.issued_date = `${year}-${month}-${day.padStart(2, '0')}`;
    }

    // ═══════════════════════════════════════════════════════════════
    // Loại VB + Tiêu đề — COMPILED.titleStop / COMPILED.romanHeading
    // ═══════════════════════════════════════════════════════════════
    for (const pattern of catalog.patterns) {
        const match = text.match(pattern.compiled);
        if (!match) continue;
        result.doc_type_code = pattern.type_id;
        const catalogType = catalog.docTypes.find(t => t.type_id === pattern.type_id);
        if (catalogType) result.doc_type_name = catalogType.name.toUpperCase();

        const inlineTitle = match[1]?.trim();
        if (inlineTitle) {
            let mergedTitle = inlineTitle;
            const matchedLineIdx = lines.findIndex(l => l.includes(inlineTitle) || l === inlineTitle);
            if (matchedLineIdx >= 0) {
                for (let k = matchedLineIdx + 1; k < Math.min(matchedLineIdx + 4, lines.length); k++) {
                    const next = lines[k];
                    if (!next) break;
                    if (COMPILED.titleStop.test(next)) break;
                    if (COMPILED.romanHeading.test(next)) break;
                    if (/^-\s/.test(next)) break;
                    if (/^#/.test(next)) break;
                    if (/^[A-ZÀ-Ỹ0-9\s\.\-]+$/.test(next) && next.length > 10) break;
                    if (/^[a-zà-ỹ]/.test(next) || /^(và|của|về|nhằm|để)\s/i.test(next)) {
                        mergedTitle += ' ' + next;
                    } else {
                        break;
                    }
                }
            }
            result.title = mergedTitle;
        } else {
            const idx = lines.findIndex(l => { try { return pattern.compiled.test(l); } catch { return false; } });
            if (idx >= 0) {
                const parts = [];
                for (let j = idx + 1; j < Math.min(idx + 6, lines.length); j++) {
                    const line = lines[j];
                    if (COMPILED.titleStop.test(line)) break;
                    if (COMPILED.romanHeading.test(line)) break;
                    if (/^-\s/.test(line)) break;
                    if (/^#/.test(line)) break;
                    if (line.length < 5 && !/^\d+$/.test(line)) break;
                    parts.push(line);
                }
                if (parts.length > 0) result.title = parts.join(' ');
            }
        }
        break;
    }

    // [v2026.11] Hỗ trợ nhận diện Loại văn bản & Tiêu đề cho bản quét OCR (không dấu hoặc bố cục scan)
    if (!result.doc_type_code && catalog.docTypes) {
        for (const dt of catalog.docTypes) {
            const normName = removeDiacritics(dt.name).toUpperCase();
            if (removeDiacritics(text).includes(normName)) {
                result.doc_type_code = dt.type_id;
                result.doc_type_name = dt.name.toUpperCase();
                break;
            }
        }
    }

    if (!result.title) {
        const normLines = lines.map(l => removeDiacritics(l).toUpperCase());
        const docTypeIdx = normLines.findIndex(l =>
            /^(NGHI DINH|NGHI QUYET|QUYET DINH|THONG TU|KE HOACH|THONG BAO|BAO CAO|QUY CHE|QUY DINH|CHI THI|CONG VAN|HUONG DAN|TO TRINH|BIEN BAN|CHUONG TRINH|DIEU LE|PHUONG AN)\b/.test(l)
        );
        if (docTypeIdx >= 0 && docTypeIdx + 1 < lines.length) {
            const titleParts = [];
            for (let j = docTypeIdx + 1; j < Math.min(docTypeIdx + 4, lines.length); j++) {
                const candidate = lines[j];
                if (!candidate || candidate.length < 5) break;
                if (COMPILED.titleStop.test(candidate)) break;
                if (COMPILED.romanHeading.test(candidate)) break;
                if (/^(CAN CU|KINH GUI|THUC HIEN|NOI DUNG|NOI NHAN|CHUONG\s|DIEU\s)/i.test(removeDiacritics(candidate))) break;
                if (titleParts.length > 0 && /^[A-Z0-9\s\.\-]+$/.test(removeDiacritics(candidate)) && candidate.length > 8) break;
                titleParts.push(candidate);
            }
            const joinedTitle = titleParts.join(' ').trim();
            if (joinedTitle.length > 10) {
                result.title = joinedTitle;
            }
        }
    }

    // [v2026.11] Nhận diện cơ quan ban hành cấp Chính phủ / Bộ
    if (!result.issuer_unit_name && /CH[ÍI]NH\s*PH[ỦU]/i.test(text)) {
        result.issuer_parent_unit_name = 'CHÍNH PHỦ';
        result.issuer_unit_name = 'VĂN PHÒNG CHÍNH PHỦ';
    }

    // [v2026.11] Nhận diện người ký từ chữ ký số / con dấu điện tử
    if (!result.signer) {
        const digitalSigner = text.match(/CONG\s*THONG\s*TIN\s*DIEN\s*TU\s*CHINH\s*PH[UOU]/i);
        if (digitalSigner) {
            result.signer = 'CỔNG THÔNG TIN ĐIỆN TỬ CHÍNH PHỦ';
        } else {
            const signerMatch = text.match(/Ng[uư][ờo]i\s*k[ýy]\s*[:.]\s*([^\n\r]+)/i);
            if (signerMatch && signerMatch[1].trim().length > 3) {
                result.signer = signerMatch[1].trim();
            }
        }
    }

    // ═══════════════════════════════════════════════════════════════
    // Người ký và chức danh — chỉ trong khối chữ ký
    // ═══════════════════════════════════════════════════════════════
    const signature = extractSigner(text, catalog);
    if (signature) {
        result.signer = signature.signer;
        result.signer_position = signature.position;
    }

    // ═══════════════════════════════════════════════════════════════
    // Đơn vị — DB-first (giữ nguyên logic cũ)
    // ═══════════════════════════════════════════════════════════════
    const unitScan = findUnitsInText(text, catalog, { maxLinesToScan: 12, minLength: 5, allowSingleLevel: true });
    if (unitScan.parent) result.issuer_parent_unit_name = unitScan.parent.name;
    if (unitScan.unit) result.issuer_unit_name = unitScan.unit.name;

    // Fallback — dùng COMPILED.fallbackCommand / COMPILED.fallbackUnit
    if (!STRICT_MODE && !result.issuer_unit_name) {
        for (let i = 0; i < Math.min(lines.length - 1, 8); i++) {
            const l1 = lines[i], l2 = lines[i + 1];
            const isUpper1 = /^[A-ZÀ-Ỹ0-9\s\.\-]+$/.test(l1) && l1.length >= 4;
            const isUpper2 = /^[A-ZÀ-Ỹ0-9\s\.\-]+$/.test(l2) && l2.length >= 4;
            if (!isUpper1 || !isUpper2) continue;
            if (/C[ỘO]NG\s*HO[ÀA]/i.test(l1)) continue;
            if (/^S[ốo]\s*:/i.test(l2)) continue;
            if (COMPILED.fallbackCommand.test(l1) || COMPILED.fallbackUnit.test(l2)) {
                result.issuer_parent_unit_name = l1;
                result.issuer_unit_name = l2;
                break;
            }
        }
        if (!result.issuer_unit_name) {
            for (const line of lines.slice(0, 15)) {
                if (!/^[A-ZÀ-Ỹ0-9\s\.\-]+$/.test(line)) continue;
                if (line.length < 5) continue;
                if (/C[ỘO]NG\s*HO[ÀA]/i.test(line)) continue;
                if (COMPILED.fallbackUnit.test(line)) { result.issuer_unit_name = line; break; }
            }
        }
    }

    return result;
}

// ═══════════════════════════════════════════════════════════════
// MISSING / MERGE
// ═══════════════════════════════════════════════════════════════
function getMissingFields(parsed) {
    const missing = [];
    const required = ['document_code', 'doc_type_code', 'title', 'issued_date', 'signer'];
    for (const f of required) {
        if (!parsed[f] || (typeof parsed[f] === 'string' && !parsed[f].trim())) missing.push(f);
    }
    if (parsed.document_code && !parsed.document_number && (
        parsed.document_code.startsWith('/') ||
        parsed.document_code.startsWith('-') ||
        /^[A-ZĐ]/.test(parsed.document_code)
    )) {
        if (!missing.includes('document_code')) missing.push('document_code');
    }
    if (parsed.issued_date && parsed.issued_date.endsWith('-01')) {
        if (!missing.includes('issued_date')) missing.push('issued_date');
    }
    return missing;
}

function mergeMissingFields(primary, fallback, missingFields) {
    const merged = { ...primary };
    const sources = {};
    for (const key of Object.keys(primary)) {
        if (primary[key] !== null && primary[key] !== undefined) sources[key] = 'text';
    }
    for (const field of missingFields) {
        if (fallback[field]) {
            merged[field] = fallback[field];
            sources[field] = 'ocr';
        }
    }
    if (primary.document_code && fallback.document_number) {
        let rebuilt = null;
        if (primary.document_code.startsWith('/') || primary.document_code.startsWith('-')) {
            rebuilt = `${fallback.document_number}${primary.document_code}`;
        } else if (!primary.document_number && /^[A-ZĐ]/.test(primary.document_code)) {
            rebuilt = `${fallback.document_number}/${primary.document_code}`;
        }
        if (rebuilt) {
            merged.document_code = rebuilt;
            merged.document_number = fallback.document_number;
            sources.document_code = 'text+ocr';
            sources.document_number = 'ocr';
        }
    }
    if (primary.issued_date && primary.issued_date.endsWith('-01') &&
        fallback.issued_date && !fallback.issued_date.endsWith('-01')) {
        merged.issued_date = fallback.issued_date;
        sources.issued_date = 'text+ocr';
    }
    return { merged, sources };
}

// [PATCH 3 — 4.7] ocrSignerFromTail default nLastPages từ env
async function ocrSignerFromTail(buffer, catalog, nLastPages = PARSER_THRESHOLDS.signerTailPages) {
    console.log(`[signer-ocr] OCR ${nLastPages} trang cuối để tìm người ký...`);
    const images = await renderPdfToImages(buffer, PARSER_THRESHOLDS.renderScale);
    if (images.length === 0) {
        console.log('[signer-ocr] Không render được PDF');
        return null;
    }

    const lastPages = images.slice(-nLastPages);
    for (let i = 0; i < lastPages.length; i++) {
        const pageIdx = images.length - lastPages.length + i + 1;
        const ocrText = await ocrImage(lastPages[i]);
        if (!ocrText || ocrText.trim().length < 20) {
            console.log(`[signer-ocr] Page ${pageIdx}: OCR rỗng/ngắn, bỏ qua`);
            continue;
        }

        const found = extractSigner(ocrText, catalog);
        if (found) {
            console.log(`[signer-ocr] ✅ Tìm thấy người ký ở trang ${pageIdx}`);
            return { signer: found.signer, signer_position: found.position, page: pageIdx };
        }
        console.log(`[signer-ocr] Page ${pageIdx}: không thấy khối chữ ký`);
    }
    console.log('[signer-ocr] ⚠️ Không tìm thấy người ký sau khi OCR các trang cuối');
    return null;
}

async function ocrWholeDocument(buffer, maxPages = 2) {
    console.log(`[full-ocr] Fallback OCR tối đa ${maxPages} trang (tránh block event loop)...`);
    const images = await renderPdfToImages(buffer, 2, maxPages);
    if (images.length === 0) return '';
    let fullText = '';
    const count = Math.min(images.length, maxPages);
    for (let i = 0; i < count; i++) {
        const t = await ocrImage(images[i]);
        fullText += t + '\n\n';
    }
    return fullText;
}

function normalizeRankName(signer, catalog) {
    if (!signer || !catalog || !catalog.ranks || catalog.ranks.length === 0) return signer;

    const parts = signer.trim().split(/\s+/);
    for (let n = Math.min(3, parts.length - 1); n >= 2; n--) {
        const rankPart = parts.slice(0, n).join(' ');
        const matched = fuzzyMatch(rankPart, catalog.ranks);
        if (matched) {
            const namePart = parts.slice(n).join(' ');
            return namePart ? `${matched} ${namePart}` : matched;
        }
    }
    return signer;
}

// ═══════════════════════════════════════════════════════════════
// MAIN
// ═══════════════════════════════════════════════════════════════
async function parseDocumentPdf(buffer, deps = {}, options = {}) {
    let catalog = null;
    if (deps.sql && deps.getPool) {
        try { catalog = await loadCatalogs(deps.getPool, deps.sql); }
        catch (err) { console.error('[parseDocumentPdf] Load catalog:', err.message); }
    }
    if (!catalog) {
        catalog = {
            docTypes: [], docTypeMap: {}, ranks: [], positions: [], units: [],
            rankPattern: '', positionPattern: '',
            rootUnits: [], childUnits: [], patterns: [],
        };
    }

    let parsed;
    let sources = {};
    let isDigital = true;
    let pages = [];
    let garbageCount = 0, garbageRatio = 0;

    // [v2026.11] Kiểm tra xem đã có preExtractedText từ OCR Microservice hoặc Router chưa
    if (options.preExtractedText && options.preExtractedText.trim().length > 10) {
        const fullText = options.preExtractedText;
        isDigital = options.source !== 'ocr';
        console.log(`[parse] Sử dụng text nạp sẵn (${fullText.length} ký tự, engine: ${options.engine || 'ocr'})...`);
        parsed = extractMetadata(fullText, catalog);
        const tag = options.engine || (isDigital ? 'text' : 'ocr');
        sources = Object.fromEntries(Object.keys(parsed).filter(k => parsed[k]).map(k => [k, tag]));
    } else {
        const extracted = await extractTextItems(buffer);
        pages = extracted.pages;
        const fullText = extracted.fullText;

        const pageTexts = pages.map(p => p.items.map(it => it.str).join(' '));
        const garbageFlags = pageTexts.map(t => isGarbageText(t));
        garbageCount = garbageFlags.filter(Boolean).length;
        garbageRatio = pages.length > 0 ? garbageCount / pages.length : 0;

        console.log(`[parse] Pages: ${pages.length}, garbage: ${garbageCount}/${pages.length} (${(garbageRatio * 100).toFixed(0)}%)`);

        isDigital = fullText.trim().length > 50 && garbageRatio < 0.5;

        if (isDigital) {
            parsed = extractMetadata(fullText, catalog);
            if (garbageCount > 0) {
                console.log(`[parse] ⚠️ Có ${garbageCount} trang bị garbage (sẽ OCR bổ sung nếu thiếu trường)`);
            }
        } else {
            console.log('[parse] Phát hiện scan/garbage → Fallback OCR an toàn cho trang đầu...');
            const ocrFullText = options.noOcr ? '' : await ocrWholeDocument(buffer, 2);
            if (ocrFullText && ocrFullText.trim().length > 20) {
                parsed = extractMetadata(ocrFullText, catalog);
                sources = Object.fromEntries(Object.keys(parsed).filter(k => parsed[k]).map(k => [k, 'ocr-fallback']));
            } else {
                parsed = {
                    document_code: null, document_number: null,
                    doc_type_code: null, doc_type_name: null,
                    title: null, issued_date: null,
                    signer: null, signer_position: null,
                    issuer_unit_name: null, issuer_parent_unit_name: null,
                };
            }
        }
    }

    const missing = getMissingFields(parsed);

    const earlyMissing = missing.filter(f =>
        ['document_code', 'doc_type_code', 'title', 'issued_date'].includes(f)
    );
    const lateMissing = missing.filter(f =>
        ['signer', 'signer_position'].includes(f)
    );

    // noOcr: đã quá hạn hoặc dịch vụ OCR đang quá tải — không chạy thêm OCR nào (Tesseract chạy trong
    // tiến trình web mất nhiều phút và làm đứng cả máy chủ)
    const mayOcr = () => !options.noOcr && !(options.deadline && Date.now() >= options.deadline);

    if (earlyMissing.length > 0 && !options.preExtractedText && mayOcr()) {
        console.log(`[parse] Thiếu (đầu VB): ${earlyMissing.join(', ')} → OCR page 1`);
        let ocrText = '';
        // Ưu tiên gọi PaddleOCR Service (:8002) cho chất lượng cao và tốc độ nhanh
        try {
            const OCR_SERVICE_URL = process.env.OCR_SERVICE_URL || 'http://127.0.0.1:8002';
            const formData = new FormData();
            formData.append('file', new Blob([buffer], { type: 'application/pdf' }), 'page1.pdf');
            formData.append('pages', '1');
            const ocrResp = await fetch(`${OCR_SERVICE_URL}/api/ocr/extract`, {
                method: 'POST',
                body: formData,
                signal: AbortSignal.timeout(30000),
            });
            if (ocrResp.ok) {
                const data = await ocrResp.json();
                if (data.success && data.combined_text) {
                    ocrText = data.combined_text;
                    console.log(`[parse] ✅ PaddleOCR Page 1 thành công (${data.elapsed_seconds}s)`);
                }
            }
        } catch (e) {
            console.warn('[parse] PaddleOCR Page 1 không phản hồi, fallback Tesseract:', e.message);
        }

        // Fallback Tesseract nếu PaddleOCR offline
        if (!ocrText && mayOcr()) {
            const images = await renderPdfToImages(buffer, PARSER_THRESHOLDS.renderScale);
            if (images.length > 0) {
                ocrText = await ocrImage(images[0]);
            }
        }

        if (ocrText && ocrText.trim().length > 20) {
            const ocrParsed = extractMetadata(ocrText, catalog);
            const merged = mergeMissingFields(parsed, ocrParsed, earlyMissing);
            parsed = merged.merged;
            sources = { ...sources, ...merged.sources };
        }
    }

    if (lateMissing.includes('signer') && !options.preExtractedText && mayOcr()) {
        console.log(`[parse] Thiếu (cuối VB): signer → OCR các trang cuối`);
        // [PATCH 3 — 4.7] không truyền cứng 3 → dùng PARSER_THRESHOLDS.signerTailPages
        const signerResult = await ocrSignerFromTail(buffer, catalog);
        if (signerResult) {
            parsed.signer = signerResult.signer;
            if (!parsed.signer_position && signerResult.signer_position) {
                parsed.signer_position = signerResult.signer_position;
            }
            sources.signer = 'ocr-tail';
            console.log(`[parse] ✅ Signer từ OCR cuối: "${parsed.signer}"`);
        }
    }

    if (
        mayOcr() &&
        parsed.document_code &&
        !parsed.document_number &&
        (parsed.document_code.startsWith('/') || parsed.document_code.startsWith('-'))
    ) {
        console.log('[parse] Số hiệu bị ẩn → OCR vùng header');
        const headerNumber = await ocrNumberFromHeader(buffer, pages);

        if (headerNumber) {
            parsed.document_number = headerNumber;
            parsed.document_code = `${headerNumber}${parsed.document_code}`;
            sources.document_code = 'text+header-ocr';
            sources.document_number = 'header-ocr';
            console.log(`[parse] ✅ Số hiệu: "${parsed.document_code}"`);
        } else {
            console.log('[parse] ⚠️ Header OCR không đọc được — user nhập tay');
        }
    }

    for (const key of Object.keys(parsed)) {
        if (parsed[key] !== null && !sources[key]) {
            sources[key] = isDigital ? 'text' : 'ocr';
        }
    }

    let issuer_parent_unit_id = null, issuer_unit_id = null;
    let parent_matched = false, unit_matched = false;

    if (deps.sql && deps.getPool) {
        if (parsed.issuer_parent_unit_name) {
            const m = await matchUnitByName(deps.getPool, deps.sql, parsed.issuer_parent_unit_name);
            if (m) { issuer_parent_unit_id = m.unit_id; parent_matched = true; }
        }
        if (parsed.issuer_unit_name) {
            const m = await matchUnitByName(deps.getPool, deps.sql, parsed.issuer_unit_name);
            if (m) { issuer_unit_id = m.unit_id; unit_matched = true; }
        }
    }

    let issuer_display = null;
    if (parsed.issuer_parent_unit_name && parsed.issuer_unit_name) {
        issuer_display = `${parsed.issuer_parent_unit_name} — ${parsed.issuer_unit_name}`;
    } else if (parsed.issuer_unit_name) {
        issuer_display = parsed.issuer_unit_name;
    } else if (parsed.issuer_parent_unit_name) {
        issuer_display = parsed.issuer_parent_unit_name;
    }

    if (parsed.signer && catalog) {
        parsed.signer = normalizeRankName(parsed.signer, catalog);
    }

    const finalMissing = getMissingFields(parsed);

    return {
        success: true,
        source: isDigital ? 'digital' : 'scan',
        usedOcr: finalMissing.length < missing.length || missing.length > 0,
        missingFields: finalMissing,
        parsed: {
            ...parsed,
            issuer_parent_unit_id,
            issuer_unit_id,
            issuer_display,
            parent_matched,
            unit_matched,
        },
        sources,
        diagnostics: {
            totalPages: pages.length,
            garbagePages: garbageCount,
            garbageRatio: parseFloat(garbageRatio.toFixed(2)),
            detectedGarbage: garbageCount > 0,
        },
    };
}

// [PATCH 3 — 4.9] Export thêm để test/script bên ngoài dùng
module.exports = {
    parseDocumentPdf,
    extractTextFromDigitalPdf,
    extractMetadata,
    extractSigner,
    loadCatalogs,
    invalidateCatalogCache,
    sanitizeHiddenChars,
    PARSER_THRESHOLDS,
    compileParserRegexes,
};