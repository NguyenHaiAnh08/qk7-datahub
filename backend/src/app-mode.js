// backend/src/app-mode.js — Một công tắc cho cả hệ thống: APP_MODE trong backend/.env
//   APP_MODE=dev      phát triển / thử nghiệm
//   APP_MODE=deploy   chạy thật (mặc định, kể cả khi bỏ trống hoặc gõ sai)
// Mọi khác biệt giữa hai chế độ khai báo ở đây. Xác thực, phân quyền, khóa 2 tầng GIỐNG NHAU ở cả hai.
// Chỉ require SAU khi dotenv đã nạp.
'use strict';

const MODE = ['dev', 'development'].includes(String(process.env.APP_MODE || '').trim().toLowerCase()) ? 'dev' : 'deploy';
const isDev = MODE === 'dev';

module.exports = Object.freeze({
  MODE,
  isDev,
  quickLogin: isDev,      // chọn nhanh tài khoản ở trang đăng nhập
  swagger: isDev,         // tài liệu API tại /api-docs
  testEndpoints: isDev,   // đường giả lập lỗi /api/test-http-error/:code
});
