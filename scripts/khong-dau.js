// Cửa sổ đen (phông Raster) không hiện được dấu tiếng Việt: bỏ dấu ngay lúc in ra màn hình.
// Chỉ đổi chữ in ra; tệp và dữ liệu gửi lên trang web vẫn giữ nguyên dấu.
'use strict';

const boDau = (text) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');

for (const stream of [process.stdout, process.stderr]) {
  const write = stream.write.bind(stream);
  stream.write = (chunk, ...rest) => write(typeof chunk === 'string' ? boDau(chunk) : chunk, ...rest);
}
