/**
 * form-scan.js — Điền form đăng tải từ bản quét theo vùng.
 *
 * Dịch vụ OCR đọc phần đầu trang 1 rồi từng trang cần dò chữ ký (POST /api/ocr/form).
 * Thiếu thông tin ở phần đầu thì đọc lại cả trang 1. Người ký chỉ lấy từ khối chữ ký ở nửa phải trang,
 * dò theo thứ tự dịch vụ OCR đề xuất: từ trên xuống, vì văn bản ban hành đứng trước phụ lục và biểu mẫu.
 * Mọi lời gọi nằm trong một hạn chung (deadline); hết hạn thì trả những gì đã đọc được.
 */
const { parseDocumentPdf, extractSigner, loadCatalogs } = require('../pdf-parser');

const HEAD_FIELDS = ['document_code', 'doc_type_code', 'title', 'issued_date'];
const LOW_CONFIDENCE = 0.8;
const MIN_RESCAN_MS = 10000;
const SIGN_PAGE_MIN_MS = 3000;     // còn ít hơn mức này thì không gửi thêm trang

const squash = (s) => String(s || '').replace(/\s+/g, ' ').trim();

// Trích yếu chạm đúng mép dưới vùng đã quét thì có thể còn dòng bị cắt
function titleMayBeCut(title, headText) {
  const tail = squash(title).slice(-12);
  return tail.length >= 12 && squash(headText).endsWith(tail);
}

async function requestRegions(buffer, { ocrUrl, timeoutMs, fileName, fullFirstPage = false, signPage = null, skipSign = false }) {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: 'application/pdf' }), fileName || 'scan_document.pdf');
  if (fullFirstPage) form.append('full_first_page', 'true');
  if (signPage) form.append('sign_page', String(signPage));
  if (skipSign) form.append('skip_sign', 'true');
  const response = await fetch(`${ocrUrl}/api/ocr/form`, {
    method: 'POST', body: form, signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  if (!data.success) throw new Error(data.error || 'dịch vụ OCR trả success=false');
  return data;
}

/**
 * Tìm người ký: đọc lần lượt các trang theo thứ tự đề xuất, dừng ở trang đầu tiên có dấu hiệu khối chữ ký
 * kèm một dòng chỉ ghi họ tên. Riêng trang cuối chỉ cần dấu hiệu khối chữ ký.
 * @returns {Promise<{signature: object|null, page: number|null, method: string|null, reads: number, timedOut: boolean}>}
 */
async function findSignature(buffer, regions, { catalog, ocrUrl, fileName, deadline }) {
  // Dịch vụ OCR bản cũ đọc sẵn trang đầu danh sách; bản mới chỉ gửi danh sách trang
  const queue = [...(regions.sign_candidates || [])];
  if (regions.sign_page) {
    queue.unshift({ page: regions.sign_page, method: regions.sign_method, text: regions.sign_text });
  }
  let fallback = { signature: null, page: null, method: null };
  let reads = 0;
  for (const candidate of queue) {
    let { text } = candidate;
    if (text === undefined) {
      const remaining = deadline - Date.now();
      if (remaining < SIGN_PAGE_MIN_MS) return { ...fallback, reads, timedOut: true };
      try {
        const data = await requestRegions(buffer, { ocrUrl, timeoutMs: remaining, fileName, signPage: candidate.page });
        text = data.sign_text;
      } catch (err) {
        console.warn(`[form-scan] Dừng dò trang ký ở trang ${candidate.page}: ${err.message}`);
        return { ...fallback, reads, timedOut: err.name === 'TimeoutError' };
      }
    }
    reads += 1;
    const found = extractSigner(text, catalog);
    const hit = { signature: found, page: candidate.page, method: candidate.method };
    if (candidate.method === 'last_page') {
      if (found?.anchored) return { ...hit, reads, timedOut: false };
      fallback = hit; // không trang nào chắc chắn thì dùng kết quả (nếu có) của trang cuối
    } else if (found?.anchored && found.standalone) {
      // Trang giữa tài liệu dễ nhận nhầm hơn nên đòi đủ cả hai dấu hiệu
      return { ...hit, reads, timedOut: false };
    }
  }
  return { ...fallback, reads, timedOut: false };
}

/**
 * @returns {Promise<{result: object|null, confidence: number|null, timedOut: boolean, signTimedOut?: boolean}>}
 *   result = null: không dùng đường quét vùng (văn bản số, dịch vụ tắt/cũ, lỗi) -> dùng luồng cũ.
 *   timedOut: chưa đọc được gì vì hết giờ. signTimedOut: đọc được phần đầu nhưng hết giờ khi tìm người ký.
 */
async function scanForForm(buffer, { deps, ocrUrl, timeoutMs, fileName, deadline = Date.now() + timeoutMs * 2 }) {
  const none = { result: null, confidence: null, timedOut: false };
  const within = (ms) => Math.max(1, Math.min(ms, deadline - Date.now()));
  if (process.env.OCR_FORM_SCAN === '0') return none;

  const started = Date.now();
  let regions;
  try {
    regions = await requestRegions(buffer, { ocrUrl, timeoutMs: within(timeoutMs), fileName, skipSign: true });
  } catch (err) {
    console.warn(`[form-scan] Không quét theo vùng được: ${err.message}`);
    return { ...none, timedOut: err.name === 'TimeoutError' };
  }
  if (regions.mode !== 'ocr' || squash(regions.head_text).length <= 10) return none;

  const parse = (text) => parseDocumentPdf(buffer, deps, { preExtractedText: text, source: 'ocr', engine: 'paddleocr' });
  let result = await parse(regions.head_text);
  let confidence = regions.head_confidence;

  const incomplete = HEAD_FIELDS.some((f) => !result.parsed[f])
    || titleMayBeCut(result.parsed.title, regions.head_text);
  const remaining = within(timeoutMs - (Date.now() - started));
  if (incomplete && remaining >= MIN_RESCAN_MS) {
    try {
      const page = await requestRegions(buffer, { ocrUrl, timeoutMs: remaining, fileName, fullFirstPage: true });
      const wider = await parse(page.head_text);
      // Bản đọc cả trang được ưu tiên; trường nào nó để trống thì giữ giá trị của lần đọc đầu
      for (const [key, value] of Object.entries(result.parsed)) {
        if (!wider.parsed[key] && value) wider.parsed[key] = value;
      }
      result = wider;
      confidence = page.head_confidence;
    } catch (err) {
      console.warn(`[form-scan] Không đọc lại được cả trang 1: ${err.message}`);
    }
  }

  let catalog = null;
  try { catalog = await loadCatalogs(deps.getPool, deps.sql); } catch (err) {
    console.warn('[form-scan] Không nạp được danh mục:', err.message);
  }
  const { signature, page: signPage, method: signMethod, reads, timedOut: signTimedOut } = await findSignature(
    buffer, regions, { catalog, ocrUrl, fileName, deadline },
  );
  result.parsed.signer = signature?.signer || null;
  result.parsed.signer_position = signature?.position || null;
  if (signature) result.sources = { ...result.sources, signer: `paddleocr-${signMethod}` };
  result.missingFields = [
    ...(result.missingFields || []).filter((f) => f !== 'signer' && !result.parsed[f]),
    ...(signature ? [] : ['signer']),
  ];

  console.log(`[form-scan] Xong sau ${((Date.now() - started) / 1000).toFixed(1)}s `
    + `(đọc ${reads} trang tìm chữ ký, ${signature ? `thấy ở trang ${signPage}, cách ${signMethod}` : 'để trống người ký'})`);
  return { result, confidence, timedOut: false, signTimedOut: signTimedOut && !signature };
}

/**
 * Đánh dấu trường người đăng phải xem lại.
 * @returns {Record<string, 'missing'|'check'>}
 */
function buildReview(parsed, { fromOcr, confidence } = {}) {
  const p = parsed || {};
  const values = {
    document_code: p.document_code,
    title: p.title,
    doc_type_code: p.doc_type_code,
    issued_date: p.issued_date,
    signer: p.signer,
    issuing_unit_id: p.issuer_unit_id || p.issuer_parent_unit_id,
  };
  const unsure = fromOcr && typeof confidence === 'number' && confidence < LOW_CONFIDENCE;
  const review = {};
  for (const [field, value] of Object.entries(values)) {
    if (!value) review[field] = 'missing';
    // Người ký suy từ bố cục, số hiệu hay có chữ số viết tay hoặc đóng sau: luôn cần đối chiếu
    else if (field === 'signer' || (fromOcr && field === 'document_code') || unsure) review[field] = 'check';
  }
  // Số hiệu không bắt đầu bằng số thường là bị mất số viết tay hoặc số đóng sau
  if (values.document_code && !/^\s*\d+\s*[/-]/.test(values.document_code)) review.document_code = 'check';
  return review;
}

/** Thông báo cho người đăng khi bước đọc tự động phải dừng vì thời gian; không dừng thì trả null */
function buildTimeNotice(parsed, formScan, overDeadline) {
  const missing = !parsed?.signer || !parsed?.document_code || !parsed?.title;
  if (!missing || !(formScan.timedOut || formScan.signTimedOut || overDeadline)) return null;
  const read = parsed?.document_code || parsed?.title;
  return {
    code: 'PARSE_TIME_LIMIT',
    message: read
      ? `Đã hết thời gian đọc tự động, chưa tìm được ${parsed?.signer ? 'đủ thông tin' : 'người ký'}. Đồng chí nhập tay các ô còn trống.`
      : 'Máy quét quá thời gian chờ, chưa đọc được văn bản. Đồng chí nhập tay hoặc chọn lại tệp sau ít phút.',
  };
}

/**
 * So số hiệu đọc được với số trong tên tệp (QD5834BQP.pdf, TT137.2026BQP.pdf, 14-2026-ND-CP.pdf).
 * Chỉ CẢNH BÁO: tên tệp do người đặt, có thể đặt tắt hoặc sai, không chặn đăng. Không so được thì trả null.
 * @returns {{message: string, file_number: string, code_number: string} | null}
 */
function codeNameMismatch(documentCode, fileName) {
  const code = String(documentCode || '').match(/^\s*(\d{1,6})\s*\/\s*(?:(\d{4})\s*\/)?/);
  const base = String(fileName || '').replace(/\.[A-Za-z0-9]{2,4}$/, '');
  // Chỉ so khi tên tệp có dạng số hiệu: loại văn bản đứng trước số (QD5834, TT-137), hoặc có cả năm (14-2026-ND-CP)
  const kind = '(?:QĐ|QD|TT|NĐ|ND|NQ|CT|CV|TB|KH|HD|HĐ|BC|TTr|QC|QH|PL|LUAT|LUẬT|CTr|Nghi\\s*dinh)';
  const name = base.match(new RegExp(`${kind}[\\s._-]*(\\d{1,6})(?:\\s*[._/\\-]\\s*((?:19|20)\\d{2}))?(?!\\d)`, 'i'))
    || base.match(/(?:^|[^\d])(\d{1,6})\s*[._/\-]\s*((?:19|20)\d{2})(?!\d)/);
  if (!code || !name) return null;
  const sameNumber = Number(code[1]) === Number(name[1]);
  const sameYear = !code[2] || !name[2] || code[2] === name[2];
  if (sameNumber && sameYear) return null;
  const fileNumber = name[2] ? `${name[1]}/${name[2]}` : name[1];
  const codeNumber = code[2] ? `${code[1]}/${code[2]}` : code[1];
  return {
    file_number: fileNumber,
    code_number: codeNumber,
    message: `Tên tệp ghi số ${fileNumber} nhưng số hiệu đọc được là ${codeNumber}. Đồng chí đối chiếu lại với bản giấy.`,
  };
}

module.exports = { scanForForm, buildReview, buildTimeNotice, titleMayBeCut, codeNameMismatch };
