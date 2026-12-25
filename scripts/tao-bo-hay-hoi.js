// Sinh bộ câu "người dùng hay hỏi nhất về một văn bản": ai ký, ngày ban hành, hiệu lực, về việc gì, áp dụng cho ai, thay văn bản nào, Điều N nói gì...
// Đáp án (DS bên dưới) đọc trực tiếp từ nội dung từng văn bản, KHÔNG lấy từ cột signer/issued_date của DOCUMENT (có chỗ trống hoặc lệch) và không để model tự nghĩ ra.
// Riêng câu "Điều N quy định gì" lấy tiêu đề Điều trong DOCUMENT_CLAUSE. Chỉ đọc CSDL.
//   node scripts/tao-bo-hay-hoi.js            ghi scripts/bo-cau-hoi/kho/hay-hoi.json
//   node scripts/tao-bo-hay-hoi.js --kiem2    ghi kho/kiem-2.json: cách nói khác nữa
//   node scripts/tao-bo-hay-hoi.js --kiem     ghi kho/kiem-1.json: cùng đáp án, cách nói KHÁC, để dành kiểm tra; đừng nhìn vào bộ này khi sửa chat
'use strict';
const fs = require('fs'); const path = require('path');
const B = path.join(__dirname, '..', 'backend'); process.chdir(B); require(path.join(B, 'node_modules', 'dotenv')).config({ quiet: true });
const { getPool } = require(path.join(B, 'src', 'db'));

// ngay: ngày ban hành; hl: ngày hiệu lực ('ky' = từ ngày ký); ky: họ tên người ký; cd: chủ đề nói như người dùng; tk: cụm phải có khi nói văn bản về việc gì
const DS = {
  '103/2022/NĐ-CP': { g: 'Nghị định 103', ngay: '12/12/2022', hl: '1/2/2023', ky: 'Vũ Đức Đam', cd: 'trường đào tạo, bồi dưỡng của cơ quan nhà nước, tổ chức chính trị', tk: 'đào tạo, bồi dưỡng|trường của cơ quan nhà nước', thay: '125/2011' },
  '116/2026/NĐ-CP': { g: 'Nghị định 116', ngay: '2/4/2026', hl: '8/4/2026', ky: 'Mai Văn Chính', cd: 'sửa đổi thủ tục hành chính thuộc quản lý của Bộ Văn hóa, Thể thao và Du lịch', tk: 'Văn hóa', cc: '63/2025/QH15' },
  '126/2026/TT-BQP': { g: 'Thông tư 126', ngay: '2/9/2026', hl: '2/9/2026', ky: 'Phan Văn Giang', cd: 'danh mục sản phẩm mật mã dân sự có mức độ rủi ro cao', tk: 'mật mã dân sự', cc: '05/2011/QH13|05/2007/QH12' },
  '135/2026/TT-BQP': { g: 'Thông tư 135', ngay: '17/9/2026', hl: '2/11/2026', ky: 'Nguyễn Văn Hiền', cd: 'kiểm định an toàn kỹ thuật xe cơ giới và khí thải xe mô tô trong quân đội', tk: 'kiểm định' },
  '137/2026/TT-BQP': { g: 'Thông tư 137', ngay: '20/9/2026', hl: '5/11/2026', ky: 'Nguyễn Văn Hiền', cd: 'chứng nhận chất lượng an toàn kỹ thuật xe cơ giới nhập khẩu, sản xuất, lắp ráp', tk: 'chứng nhận chất lượng', thay: '67/2024' },
  '14/2026/NĐ-CP': { g: 'Nghị định 14', ngay: '13/1/2026', ky: 'Trần Hồng Hà', cd: 'cắt giảm thủ tục hành chính thuộc quản lý của Bộ Xây dựng', tk: 'Xây dựng', cc: '63/2025/QH15' },
  '15/2026/NĐ-CP': { g: 'Nghị định 15', ngay: '14/1/2026', hl: 'ky', ky: 'Nguyễn Chí Dũng', cd: 'cắt giảm thủ tục hành chính thuộc quản lý của Bộ Khoa học và Công nghệ', tk: 'Khoa học và Công nghệ' },
  '159/2026/TT-BQP': { g: 'Thông tư 159', ngay: '5/10/2026', hl: '19/11/2026', ky: 'Phạm Hoài Nam', cd: 'danh mục các ngành khoa học và công nghệ trong lĩnh vực công nghiệp quốc phòng', tk: 'công nghiệp quốc phòng', dt: 'công nghiệp quốc phòng nòng cốt', cc: '93/2025/QH15' },
  '16/2023/NĐ-CP': { g: 'Nghị định 16', ngay: '25/4/2023', hl: 'ky', ky: 'Lê Minh Khái', cd: 'doanh nghiệp trực tiếp phục vụ quốc phòng, an ninh', tk: 'phục vụ quốc phòng' },
  '166/2026/TT-BQP': { g: 'Thông tư 166', ngay: '19/10/2026', hl: '19/10/2026', ky: 'Nguyễn Quang Ngọc', cd: 'quản lý thu, chi bảo hiểm xã hội, bảo hiểm y tế trong Bộ Quốc phòng', tk: 'bảo hiểm', cc: '41/2024/QH15' },
  '177/2026/TT-BQP': { g: 'Thông tư 177', ngay: '29/10/2026', hl: '12/12/2026', ky: 'Nguyễn Văn Gấu', cd: 'giao dịch điện tử lĩnh vực bảo hiểm xã hội trong Bộ Quốc phòng', tk: 'giao dịch điện tử', thay: '136/2020', cc: '41/2024/QH15' },
  '18/2026/NĐ-CP': { g: 'Nghị định 18', ngay: '14/1/2026', hl: '15/1/2026', ky: 'Hồ Quốc Dũng', cd: 'cắt giảm thủ tục hành chính thuộc quản lý của Bộ Tư pháp', tk: 'Tư pháp', cc: '63/2025/QH15' },
  '181/2026/TT-BQP': { g: 'Thông tư 181', ngay: '4/11/2026', hl: '20/12/2026', ky: 'Nguyễn Văn Hiền', cd: 'quản lý nhiệm vụ khoa học, công nghệ và đổi mới sáng tạo trong Bộ Quốc phòng', tk: 'khoa học, công nghệ', dt: 'cơ quan, đơn vị, doanh nghiệp', thay: '44/2014', cc: '93/2025/QH15' },
  '216/2026/TT-BQP': { g: 'Thông tư 216', ngay: '2/12/2026', hl: '16/1/2027', ky: 'Nguyễn Tân Cương', cd: 'thiết bị phát tín hiệu của xe quân sự được quyền ưu tiên', tk: 'thiết bị phát tín hiệu', dt: 'cơ quan, đơn vị và cá nhân', thay: '167/2018', cc: '36/2024/QH15' },
  '343/2025/NĐ-CP': { g: 'Nghị định 343', ngay: '28/12/2025', hl: '1/1/2026', ky: 'Phạm Minh Chính', cd: 'chế độ ăn điều dưỡng, chăm sóc bệnh hiểm nghèo cho sĩ quan quân đội nghỉ hưu', tk: 'điều dưỡng', dt: 'nghỉ hưu', cc: '63/2025/QH15' },
  '363/2025/NĐ-CP': { g: 'Nghị định 363', ngay: '31/12/2025', hl: '31/12/2025', ky: 'Phạm Thị Thanh Trà', cd: 'thu hút, trọng dụng nhân tài trong Quân đội', tk: 'nhân tài', cc: '63/2025/QH15' },
  '5041/QĐ-BQP': { g: 'Quyết định 5041', ngay: '15/9/2026', hl: 'ky', ky: 'Nguyễn Văn Gấu', cd: 'bộ tiêu chí đánh giá trách nhiệm giải trình', tk: 'giải trình', cc: '36/2018/QH14' },
  '54/2026/VBHN-NĐ-BQP': { g: 'Văn bản hợp nhất 54', ngay: '15/9/2026', ky: 'Nguyễn Văn Gấu', cd: 'chế độ, chính sách đối với sĩ quan thôi phục vụ tại ngũ', tk: 'sĩ quan' },
  '56/2026/VBHN-NĐ-BQP': { g: 'Văn bản hợp nhất 56', ngay: '15/9/2026', ky: 'Nguyễn Văn Gấu', cd: 'chế độ đối với quân nhân chuyên nghiệp, công nhân viên chức quốc phòng chuyển ngành', tk: 'quân nhân chuyên nghiệp' },
  '5834/QĐ-BQP': { g: 'Quyết định 5834', ngay: '16/10/2026', hl: 'ky', ky: 'Nguyễn Văn Gấu', cd: 'quy trình xác minh tài sản, thu nhập', tk: 'xác minh tài sản', cc: '36/2018/QH14', tn: 'Thanh tra' },
  '5997/TSQS-QHNT': { g: 'Công văn 5997', ngay: '23/9/2026', ky: 'Nguyễn Bá Lực', cd: 'tuyển bổ sung vào đào tạo đại học quân sự năm 2026', tk: 'tuyển bổ sung' },
  '62/VBHN-TT-BQP': { g: 'Văn bản hợp nhất 62', ngay: '14/11/2026', ky: 'Nguyễn Văn Gấu', cd: 'hướng dẫn chế độ quân nhân chuyên nghiệp nghỉ hưu, phục viên', tk: 'quân nhân chuyên nghiệp' },
  '63/2024/NĐ-CP': { g: 'Nghị định 63', ngay: '10/6/2024', hl: 'ky', ky: 'Trần Lưu Quang', cd: 'liên thông điện tử đăng ký khai sinh, thường trú, cấp thẻ bảo hiểm y tế cho trẻ em', tk: 'liên thông' },
  '63/VBHN-TT-BQP': { g: 'Văn bản hợp nhất 63', ngay: '14/11/2026', ky: 'Nguyễn Văn Gấu', cd: 'hướng dẫn chế độ, chính sách đối với sĩ quan', tk: 'sĩ quan', dt: 'thôi phục vụ tại ngũ' },
  '65/2026/VBHN-NĐ-BQP': { g: 'Văn bản hợp nhất 65', ngay: '25/11/2026', cd: 'quy chế khu vực biên giới đất liền', tk: 'biên giới', dt: 'Việt Nam và nước ngoài', thay: '34/2000' },
  '6820/QĐ-BQP': { g: 'Quyết định 6820', ngay: '23/11/2026', hl: 'ky', ky: 'Nguyễn Văn Hiền', cd: 'danh mục hóa chất không được sử dụng trong sản phẩm, hàng hóa', tk: 'hóa chất', cc: '63/2025/QH15|69/2025/QH15', tn: 'Hóa học' },
  '6984/QĐ-BQP': { g: 'Quyết định 6984', ngay: '28/11/2026', hl: 'ky', ky: 'Nguyễn Văn Hiền', cd: 'thủ tục hành chính bị bãi bỏ lĩnh vực giáo dục quốc phòng và an ninh', tk: 'giáo dục quốc phòng', cc: '01/2022/NĐ-CP', tn: 'Tổng Tham mưu trưởng' },
  '73/2023/NĐ-CP': { g: 'Nghị định 73', ngay: '29/9/2023', hl: 'ky', ky: 'Trần Lưu Quang', cd: 'bảo vệ cán bộ năng động, sáng tạo, dám nghĩ, dám làm', tk: 'năng động', dt: 'lãnh đạo, quản lý' },
};

// Mỗi loại: các cách hỏi {n} = tên có mã đầy đủ, {g} = tên gọi tắt; câu "mo" hỏi khi đang mở sẵn văn bản, không nêu tên
const CAU = {
  'hh-nguoi-ky': { cach: ['{n} do ai ký?', 'ai kí cái {g} vậy', 'Người ký {n} là ai, chức vụ gì?'], mo: 'Văn bản này ai ký?' },
  'hh-ngay-ban-hanh': { cach: ['{n} ban hành ngày nào?', '{g} ra hồi nào thế?', 'Cho tôi biết ngày, tháng, năm ban hành của {n}'], mo: 'Văn bản này ban hành khi nào?' },
  'hh-hieu-luc': { cach: ['{n} có hiệu lực từ ngày nào?', '{g} bao giờ bắt đầu áp dụng?', 'Hiệu lực thi hành của {n}'], mo: 'Văn bản này có hiệu lực từ khi nào?' },
  'hh-ve-viec-gi': { cach: ['{n} quy định về việc gì?', '{g} nói về cái gì vậy?', '{n} là văn bản gì?'], mo: 'Văn bản này nói về vấn đề gì?' },
  'hh-tom-tat': { cach: ['Tóm tắt {n}', 'Tóm tắt ngắn gọn nội dung chính của {g} giúp tôi', '{g} có những điểm gì đáng chú ý?'], mo: 'Tóm tắt văn bản này giúp tôi' },
  'hh-doi-tuong': { cach: ['{n} áp dụng cho những ai?', '{g} áp dụng với đối tượng nào?'], mo: 'Văn bản này áp dụng cho ai?' },
  'hh-thay-the': { cach: ['{n} thay thế văn bản nào?', '{g} ra đời thì văn bản cũ nào hết hiệu lực?'], mo: 'Văn bản này thay thế văn bản nào?' },
  'hh-can-cu': { cach: ['{n} được ban hành dựa trên căn cứ pháp lý nào?', 'căn cứ ban hành của {g} là gì'], mo: 'Văn bản này căn cứ vào luật nào?' },
  'hh-trach-nhiem': { cach: ['Ai chịu trách nhiệm thi hành {n}?', 'đơn vị nào phải thực hiện {g}?'], mo: 'Ai chịu trách nhiệm thi hành văn bản này?' },
  'hh-tim-van-ban': { cach: ['Văn bản nào quy định về {cd}?', 'tìm giúp tôi văn bản về {cd}', 'Muốn xem quy định về {cd} thì đọc văn bản nào?'] },
};
const KIEM2 = process.argv.includes('--kiem2'); const KIEM = KIEM2 || process.argv.includes('--kiem');
const CAU_KIEM = {
  'hh-nguoi-ky': { cach: ['Cho hỏi {g} là chữ ký của vị lãnh đạo nào?', 'Ai đặt bút ký {n}?', 'đồng chí nào ký {g} thế'] },
  'hh-ngay-ban-hanh': { cach: ['{g} được ban hành từ bao giờ?', '{n} ra đời ngày mấy?', 'ngày ra {g} là ngày nào'] },
  'hh-hieu-luc': { cach: ['Từ khi nào phải áp dụng {g}?', 'bao giờ {g} mới có hiệu lực'] },
  'hh-ve-viec-gi': { cach: ['{g} viết về chuyện gì?', '{g} đề cập vấn đề gì', 'Chủ đề của {n} là gì?'] },
  'hh-tom-tat': { cach: ['Nêu các ý chính của {g}', 'nội dung chủ yếu của {g}', 'Đọc {g} cần lưu ý gì?'] },
  'hh-doi-tuong': { cach: ['Những ai phải tuân theo {g}?', 'đối tượng áp dụng của {g}'] },
  'hh-thay-the': { cach: ['{g} thay cho văn bản nào trước đó?', 'văn bản nào bị {g} thay thế'] },
  'hh-can-cu': { cach: ['{g} viện dẫn những luật nào làm căn cứ?', 'cơ sở pháp lý của {g}'] },
  'hh-trach-nhiem': { cach: ['{g} giao cho ai thực hiện?', 'ai phải thi hành {g}'] },
  'hh-tim-van-ban': { cach: ['Có văn bản nào nói về {cd} không?', 'cho xem tài liệu liên quan đến {cd}'] },
};
// Lượt kiểm tra thứ hai (24/12/2026): bộ --kiem đã được nhìn vào để sửa nên không còn khách quan. {t} = cách viết tắt như "TT 137", "NĐ 103"
const CAU_KIEM2 = {
  'hh-nguoi-ky': { cach: ['{t} ai ký thế?', 'Tôi cần biết họ tên người ký ban hành {n}'] },
  'hh-ngay-ban-hanh': { cach: ['{t} ký ngày bao nhiêu?', 'Thời điểm ban hành {g} là khi nào?'] },
  'hh-hieu-luc': { cach: ['{t} áp dụng từ hôm nào?', 'Ngày {g} chính thức có hiệu lực?'] },
  'hh-ve-viec-gi': { cach: ['{t} là về cái gì?', 'Cho biết trích yếu của {n}'] },
  'hh-tom-tat': { cach: ['Tôi không có thời gian đọc hết, {g} nói những gì chính?', 'khái quát nội dung {t}'] },
  'hh-doi-tuong': { cach: ['{g} dành cho đối tượng nào?', 'Đơn vị tôi có thuộc diện áp dụng {t} không, đối tượng gồm những ai?'] },
  'hh-thay-the': { cach: ['{g} bãi bỏ hay thay thế văn bản nào?', 'Trước khi có {t} thì áp dụng văn bản nào?'] },
  'hh-can-cu': { cach: ['{t} dựa vào luật nào?', 'Liệt kê các căn cứ để ban hành {g}'] },
  'hh-trach-nhiem': { cach: ['Trách nhiệm thực hiện {t} thuộc về ai?', 'cơ quan nào phải tổ chức thi hành {g}'] },
  'hh-tim-van-ban': { cach: ['Tôi đang tìm văn bản quy định {cd}', 'quy định về {cd} nằm ở văn bản nào'] },
};
const VIET_TAT = { 'Thông tư': 'TT', 'Nghị định': 'NĐ', 'Quyết định': 'QĐ', 'Công văn': 'CV', 'Văn bản hợp nhất': 'VBHN' };
const boDau = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
function ngay(s) { // mọi cách viết ngày thường gặp
  const [d, m, y] = s.split('/').map(Number); const p = (x) => String(x).padStart(2, '0'); const out = new Set();
  for (const a of [d, p(d)]) for (const b of [m, p(m)]) { out.add(`${a} tháng ${b} năm ${y}`); out.add(`${a}/${b}/${y}`); out.add(`${a}-${b}-${y}`); }
  return [...out].join('|');
}
const LOAI = { 'TT-BQP': 'Thông tư', 'NĐ-CP': 'Nghị định', 'QĐ-BQP': 'Quyết định', 'TSQS-QHNT': 'Công văn' };

(async () => {
  const pool = await getPool();
  const docs = (await pool.request().query("SELECT file_id, document_code FROM DOCUMENT WHERE deleted_at IS NULL AND file_id NOT LIKE 'DOC-LEC-%'")).recordset;
  const dieu = (await pool.request().query("SELECT file_id, segment_no, label, content, seq FROM DOCUMENT_CLAUSE WHERE level = 'dieu' ORDER BY file_id, seq")).recordset;
  const cau = []; let so = 0;
  const them = (loai, d, q, can, mo) => cau.push({ id: `H${String(++so).padStart(4, '0')}`, loai, van_ban: [d.document_code], file_id: d.file_id, q, can: [can], ...(mo ? { mo_file: true } : {}) });
  for (const d of docs.sort((a, b) => a.document_code.localeCompare(b.document_code))) {
    const v = DS[d.document_code]; if (!v) { console.log('Chưa có đáp án cho', d.document_code); continue; }
    const ten = `${LOAI[d.document_code.replace(/^\d+(\/\d+)?\//, '')] || 'Văn bản hợp nhất'} ${d.document_code}`;
    const ky = ngay(v.ngay);
    const can = { 'hh-nguoi-ky': v.ky, 'hh-ngay-ban-hanh': ky, 'hh-hieu-luc': v.hl && (v.hl === 'ky' ? `ngày ký|ngày ban hành|${ky}` : ngay(v.hl)), 'hh-ve-viec-gi': v.tk, 'hh-tom-tat': v.tk, 'hh-doi-tuong': v.dt, 'hh-thay-the': v.thay, 'hh-can-cu': v.cc, 'hh-trach-nhiem': v.tn, 'hh-tim-van-ban': d.document_code };
    for (const [loai, c] of Object.entries(KIEM2 ? CAU_KIEM2 : KIEM ? CAU_KIEM : CAU)) {
      if (!can[loai]) continue;
      const day = (s) => s.replace('{n}', ten).replace('{g}', v.g).replace('{cd}', v.cd).replace('{t}', v.g.replace(/^\D+(?= \d)/, (x) => VIET_TAT[x] || x));
      c.cach.forEach((s) => them(loai, d, day(s), can[loai]));
      if (c.mo) them(loai, d, c.mo, can[loai], true);
      them(`${loai}-khong-dau`, d, boDau(day(c.cach[1])).toLowerCase(), can[loai]);
    }
    if (KIEM) continue;
    // Điều N: chỉ phần thân đầu tiên, số Điều không trùng, có tiêu đề rõ; văn bản sửa đổi nhiều nghị định thì bỏ (nhiều "Điều N" lồng nhau)
    if (/^(14|15|18|116)\/2026\/NĐ-CP|VBHN-NĐ/.test(d.document_code)) continue;
    const cua = dieu.filter((x) => x.file_id === d.file_id); const than = cua.filter((x) => x.segment_no === cua[0].segment_no);
    const tot = than.map((x) => { const m = x.content.replace(/\s+/g, ' ').match(/^Điều (\d+)\. ([^.;:]{8,140}?)(?= (?:Thông tư|Nghị định|Quyết định) này|[.;:]|$)/); return m && than.filter((y) => y.label === x.label).length === 1 ? { so: m[1], td: m[2].replace(/[?!].*$/, '').replace(/ I$/, '').trim().split(' ').slice(0, 5).join(' ').replace(/,$/, '') } : null; }).filter((x) => x && !/^Pon /.test(x.td)); // bỏ rác OCR ở đuôi tiêu đề
    const chon = [0.25, 0.5, 0.75].map((p) => tot[Math.floor(tot.length * p)]).filter((x, i, a) => x && a.indexOf(x) === i);
    for (const x of chon) {
      them('hh-dieu-n', d, `Điều ${x.so} ${ten} quy định gì?`, x.td); them('hh-dieu-n', d, `điều ${x.so} của ${v.g} nói gì vậy`, x.td); them('hh-dieu-n', d, `Điều ${x.so} quy định gì?`, x.td, true);
    }
  }
  const f = path.join(__dirname, 'bo-cau-hoi', 'kho', KIEM2 ? 'kiem-2.json' : KIEM ? 'kiem-1.json' : 'hay-hoi.json');
  fs.writeFileSync(f, JSON.stringify({ ghi_chu: 'Sinh bởi scripts/tao-bo-hay-hoi.js; đáp án đọc từ nội dung văn bản', cau }, null, 1));
  const h = {}; for (const c of cau) h[c.loai] = (h[c.loai] || 0) + 1; console.log(cau.length, 'câu', h);
  console.log(cau.filter((c) => c.loai === 'hh-dieu-n' && !c.mo_file).map((c) => `${c.q} => ${c.can[0]}`).filter((_, i) => i % 2 === 0).join('\n'));
  process.exit(0);
})();
