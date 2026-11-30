/**
 * form-scan.js — Điền form đăng tải từ bản quét theo vùng.
 *
 * Dịch vụ OCR chỉ đọc phần đầu trang 1 và khối chữ ký (POST /api/ocr/form).
 * Thiếu thông tin ở phần đầu thì đọc lại cả trang 1. Người ký chỉ lấy từ khối chữ ký.
 */
const { parseDocumentPdf, extractSigner, loadCatalogs } = require('../pdf-parser');

const HEAD_FIELDS = ['document_code', 'doc_type_code', 'title', 'issued_date'];
const LOW_CONFIDENCE = 0.8;
const MIN_RESCAN_MS = 10000;

const squash = (s) => String(s || '').replace(/\s+/g, ' ').trim();

// Trích yếu chạm đúng mép dưới vùng đã quét thì có thể còn dòng bị cắt
function titleMayBeCut(title, headText) {
  const tail = squash(title).slice(-12);
  return tail.length >= 12 && squash(headText).endsWith(tail);
}

async function requestRegions(buffer, { ocrUrl, timeoutMs, fileName, fullFirstPage = false }) {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: 'application/pdf' }), fileName || 'scan_document.pdf');
  if (fullFirstPage) form.append('full_first_page', 'true');
  const response = await fetch(`${ocrUrl}/api/ocr/form`, {
    method: 'POST', body: form, signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  if (!data.success) throw new Error(data.error || 'dịch vụ OCR trả success=false');
  return data;
}

/**
 * @returns {Promise<{result: object|null, confidence: number|null, timedOut: boolean}>}
 *   result = null: không dùng đường quét vùng (văn bản số, dịch vụ tắt/cũ, lỗi) -> dùng luồng cũ.
 */
async function scanForForm(buffer, { deps, ocrUrl, timeoutMs, fileName }) {
  const none = { result: null, confidence: null, timedOut: false };
  if (process.env.OCR_FORM_SCAN === '0') return none;

  const started = Date.now();
  let regions;
  try {
    regions = await requestRegions(buffer, { ocrUrl, timeoutMs, fileName });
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
  const remaining = timeoutMs - (Date.now() - started);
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
  const signature = extractSigner(regions.sign_text, catalog);
  result.parsed.signer = signature?.signer || null;
  result.parsed.signer_position = signature?.position || null;
  if (signature) result.sources = { ...result.sources, signer: `paddleocr-${regions.sign_method}` };
  result.missingFields = [
    ...(result.missingFields || []).filter((f) => f !== 'signer' && !result.parsed[f]),
    ...(signature ? [] : ['signer']),
  ];

  console.log(`[form-scan] Xong sau ${((Date.now() - started) / 1000).toFixed(1)}s `
    + `(trang ký ${regions.sign_page ?? '-'}, cách ${regions.sign_method ?? '-'}, người ký: ${signature ? 'có' : 'để trống'})`);
  return { result, confidence, timedOut: false };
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

module.exports = { scanForForm, buildReview, titleMayBeCut };
