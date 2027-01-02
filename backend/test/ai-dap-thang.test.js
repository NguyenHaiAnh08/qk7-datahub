const test = require('node:test');
const assert = require('node:assert');
const { dapThang } = require('../src/ai-dap-thang');

const S = (text) => ({ sent_no: 1, page_no: 2, path: 'Điều 3', text });
const DOC = [S('Danh mục này không thay thế Bảng phân loại lĩnh vực khoa học và công nghệ do Bộ Khoa học và Công nghệ ban hành và chỉ sử dụng trong Bộ Quốc phòng.')];

test('điền đúng chỗ được hỏi', () => {
  const r = dapThang('Theo 1/TT-BQP, danh mục này không thay thế Bảng phân loại lĩnh vực khoa học và công nghệ do cơ quan nào ban hành?', DOC);
  assert.equal(r.answer, 'Bộ Khoa học và Công nghệ');
});

test('lời hỏi không khớp câu nào, hoặc không phải câu hỏi ai/ngày: để đường khác', () => {
  assert.equal(dapThang('Cơ quan nào cấp giấy phép sử dụng thiết bị?', DOC), null);
  assert.equal(dapThang('Bảng phân loại lĩnh vực khoa học và công nghệ là gì?', DOC), null);
});

test('hai câu cho hai đáp án khác nhau thì không đoán', () => {
  const two = [...DOC, S('Bảng phân loại lĩnh vực khoa học và công nghệ do Bộ Công Thương ban hành.')];
  assert.equal(dapThang('Bảng phân loại lĩnh vực khoa học và công nghệ do cơ quan nào ban hành?', two), null);
});

test('chủ thể liệt kê bằng dấu phẩy được lấy trọn', () => {
  const doc = [S('Cơ quan, tổ chức, cá nhân liên quan có trách nhiệm cung cấp tài liệu cho Tổ xác minh.')];
  const r = dapThang('Cơ quan nào có trách nhiệm cung cấp tài liệu cho Tổ xác minh?', doc);
  assert.equal(r.answer, 'Cơ quan, tổ chức, cá nhân liên quan');
});
