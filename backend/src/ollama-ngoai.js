'use strict';
// ============================================================
// ollama-ngoai.js — Ollama đặt ngoài mạng của đơn vị (Kaggle qua đường hầm, máy thuê) thì nội dung Cấp 3-5
// không được gửi sang đó. Coi là trong mạng: máy này, dải IP riêng, tên không có dấu chấm, đuôi .local/.lan/.internal.
// Máy chủ AI nội bộ mang tên miền riêng thì đặt OLLAMA_NOI_BO=1.
// Cùng quy tắc ở boxchat/core/ollama_ngoai.py: sửa một bên thì sửa cả hai.
// ============================================================
const TRONG_MANG = /^(localhost|0\.0\.0\.0|127(\.\d+){3}|10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2}|\[::1\]|[a-z0-9_-]+|[a-z0-9_.-]+\.(local|lan|internal))$/i;

function ollamaNgoai(url = process.env.OLLAMA_BASE_URL) {
  if (/^(1|true|on)$/i.test(String(process.env.OLLAMA_NOI_BO || '').trim())) return false;
  if (!url) return false; // không đặt thì dùng Ollama trên máy này
  try { return !TRONG_MANG.test(new URL(url).hostname); } catch { return true; }
}

module.exports = { ollamaNgoai };
