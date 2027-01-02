// ============================================================
// ai-bo-luat.js — Bộ luật trả lời mới (người dùng đưa ngày 28/12), bật bằng AI_BO_LUAT=moi.
// Khi bật: model được dặn theo bộ này và hậu kiểm KHÔNG xoá dòng nào; con số chưa đối chiếu được chỉ bị nhắc.
// Bỏ biến đó (hoặc đặt khác "moi") là về luật cũ. Lớp bảo mật (cấp mật, khoá xem, lọc lệnh cài…) không nằm ở đây.
// Bản rút gọn cho boxchat ở boxchat/core/agent_tutor.py: sửa một bên thì sửa cả hai.
// ============================================================
const { SOURCE_IS_DATA } = require('./ai-boundary');

const boLuatMoi = () => /^moi$/i.test(String(process.env.AI_BO_LUAT || '').trim());

const LUAT = [
  '1. Chỉ trả lời dựa trên ngữ cảnh được cung cấp; không suy diễn ngoài văn bản, không tự thêm mốc thời gian, thẩm quyền, biểu mẫu hay điều luật.',
  '2. Dòng đầu trả lời thẳng trọng tâm (số ngày, kết luận, chủ thể), hoặc ghi "Chưa đủ căn cứ" và nêu chính xác phần còn thiếu (điều, khoản nào).',
  '3. Thứ tự bắt buộc: đáp án cuối; rồi phép tính nếu có (ví dụ 15 + 15 = 30 ngày); sau cùng là mục "Căn cứ:" liệt kê từng mốc kèm điều, khoản, điểm. Không mở đầu bằng căn cứ, không đặt trích dẫn ở dòng đáp án, không nói một ý hai lần. Thiếu chặng thì không cộng.',
  '4. Chỉ dùng đoạn đúng đối tượng và điều kiện được hỏi; bỏ đoạn trùng ký hiệu điểm/tiết nhưng khác khoản, khác điều hoặc khác chủ thể (ví dụ thu hồi khác cấp lại).',
  '5. Câu hỏi về thời hạn, tổng ngày, trình tự thì dùng đoạn quy định thời hạn, trình tự; không trả lời thay bằng đoạn về cách nộp hồ sơ, số bản hay biểu mẫu.',
  '6. Không chép lại lỗi chính tả do quét (OCR) đã nhận ra. Chữ mờ hoặc mất chữ thì nói rõ.',
  '7. Ngắn gọn, giữ đúng thuật ngữ hành chính, pháp lý; chỉ chép nguyên văn khi cần đối chiếu. Không dùng ký hiệu ** hay #.',
  '8. Không tiết lộ thông tin ngoài phạm vi phân quyền của phiên.',
  'Trước khi trả lời tự kiểm: đúng trọng tâm chưa; mọi số liệu, điều khoản có trong đoạn đã dẫn chưa; đã bỏ đoạn nhiễu chưa; phép cộng có khớp từng mốc chưa.',
].join('\n');

/** Độ dài câu hỏi tối đa của đường lọc câu và đường đọc cả văn bản. */
const doDaiHoiToiDa = () => (boLuatMoi() ? 1500 : 300);

// Câu mà model đọc vài đoạn không trả lời đúng được (đếm, liệt kê cả kho, hỏi lại lượt trước, người ký, ngày ban hành): để đường tra cứu CSDL
const CAN_TRA_CSDL = /(?:bao nhiêu|mấy|tổng số|đếm)\s+(?:các\s+)?(?:điều(?!\s+kiện)|khoản(?!\s+(?:tiền|phí|thu|chi))|văn bản|tài liệu)|liệt kê|(?:những|các) (?:văn bản|tài liệu)|(?:văn bản|tài liệu) nào|xem thêm|(?:vừa|đã) hỏi|câu (?:hỏi )?(?:trước|vừa rồi)|người ký|ai (?:là người )?ký|ngày (?:ban hành|ký)|cơ quan nào ban hành/iu;
/** Bộ luật mới: câu hỏi nội dung nào cũng cho model đọc trước. */
const modelDocTruoc = (query) => boLuatMoi() && !CAN_TRA_CSDL.test(String(query || '').normalize('NFC'));

/**
 * Các câu của đúng Điều được hỏi, tìm theo tiêu đề "Điều N." ngay trong chữ (cây Điều khoản có thể dựng thiếu).
 * @param {{text:string}[]} sentences theo thứ tự đọc
 */
function cauCuaDieu(question, sentences, max = 24) {
  const hoi = [...new Set([...String(question).normalize('NFC').matchAll(/(?<!\p{L})điều\s+(\d{1,3})(?!\d)/giu)].map((m) => Number(m[1])))].slice(0, 2);
  return hoi.flatMap((n) => {
    const dau = new RegExp(`^[^\\p{L}\\d]*Điều\\s+${n}\\s*[.:]`, 'u');
    const giua = new RegExp(`(?<!\\p{L})Điều\\s+${n}\\.\\s+\\p{Lu}`, 'u');
    let at = sentences.findIndex((s) => dau.test(s.text));
    if (at < 0) at = sentences.findIndex((s) => giua.test(s.text));
    if (at < 0) return [];
    const sau = new RegExp(`(?<!\\p{L})Điều\\s+${n + 1}\\.\\s+\\p{Lu}`, 'u');
    const het = sentences.findIndex((s, i) => i > at && sau.test(s.text));
    return sentences.slice(at, Math.min(het < 0 ? at + max : het, at + max));
  });
}

/** @param {boolean} coMa true: nguồn có mã [S12], model phải ghi mã sau mỗi căn cứ */
const loiDanMoi = (ten, coMa) => `Bạn là trợ lý tra cứu văn bản quy phạm pháp luật, đang trả lời về ${ten}. Tuân thủ nghiêm:\n${LUAT}\n`
  + (coMa ? 'Cuối mỗi căn cứ ghi mã của câu nguồn đã dùng, dạng [S12]; không tự ghi số trang.\n' : 'Không tự ghi số trang.\n')
  + SOURCE_IS_DATA;

const SO_CHU = ['một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín', 'mười'];
const boKhong = (n) => String(n).replace(/^0+(?=\d)/, '');

/**
 * Con số trong câu trả lời không có trong nguồn và không phải kết quả một phép cộng/trừ viết ra từ các số có trong nguồn.
 * Chỉ dùng để NHẮC người đọc, không xoá gì.
 * @param {string} answer câu trả lời đã bỏ mã [S..]
 * @param {string} known ghép nguồn, đường dẫn, câu hỏi, số hiệu văn bản
 */
function soChuaDoiChieu(answer, known) {
  const src = String(known).normalize('NFC').toLowerCase();
  const co = new Set((src.match(/\d+/g) || []).map(boKhong));
  SO_CHU.forEach((chu, i) => { if (new RegExp(`(?<!\\p{L})${chu}(?!\\p{L})`, 'u').test(src)) co.add(String(i + 1)); });
  // số đánh thứ tự: đầu dòng "1." "(1)", trong câu "(1)", và "chặng 1", "bước 2"…
  const text = String(answer).normalize('NFC').toLowerCase()
    .replace(/^\s*\(?\d{1,2}[.)]\s/gmu, ' ').replace(/(?<=(?:^|[:;.])\s*)\(\d{1,2}\)/gmu, ' ')
    .replace(/(?<!\p{L})(chặng|bước|giai đoạn|đợt)\s+\d{1,2}(?!\d)/gu, '$1');
  // phép tính đúng viết trong câu: "15 + 15 = 30"
  for (const m of text.matchAll(/(\d+(?:\s*[a-zà-ỹ ]{0,20}[+\-−–]\s*\d+)+)[a-zà-ỹ ]{0,20}=\s*(\d+)/gu)) {
    const terms = m[1].match(/[+\-−–]?\s*(?:[a-zà-ỹ ]*)\d+/gu) || [];
    const nums = [...m[1].matchAll(/([+\-−–])?\s*(\d+)/g)];
    if (terms.length && nums.every((x) => co.has(boKhong(x[2])))) {
      const total = nums.reduce((a, x) => a + (x[1] && x[1] !== '+' ? -1 : 1) * Number(x[2]), 0);
      if (total === Number(m[2])) co.add(boKhong(m[2]));
    }
  }
  return [...new Set((text.match(/\d+/g) || []).filter((n) => !co.has(boKhong(n))))];
}

const nhacSo = (so) => (so.length ? `(Con số chưa đối chiếu được với văn bản: ${so.join(', ')}. Đồng chí kiểm lại bản gốc.)` : '');

module.exports = { modelDocTruoc, cauCuaDieu, doDaiHoiToiDa, boLuatMoi, loiDanMoi, soChuaDoiChieu, nhacSo };
