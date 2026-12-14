/* Cầu nối giữa gói bài giảng (cổng riêng) và trang chính. Backend chèn vào đầu mỗi trang HTML của gói.
 * Chỉ GỬI vài loại tin: chế độ/slide đang xem, tiến độ SCORM, yêu cầu đổi chế độ. Không nhận lệnh nào. */
(function () {
  'use strict';
  if (window.top === window) return; // chỉ có việc khi nằm trong khung của hệ thống
  var send = function (msg) { try { window.top.postMessage(msg, '*'); } catch (e) { /* khung đã đóng */ } };

  // ── SCORM: gói đòi API trả lời ngay, nên giữ giá trị tại đây và báo cho trang chính ──
  var key = 'qk7_scorm:' + location.pathname.split('/')[2];
  var data = {};
  try { data = JSON.parse(sessionStorage.getItem(key)) || {}; } catch (e) { /* chưa có gì */ }
  var ok = function () { return 'true'; };
  var noError = function () { return '0'; };
  var empty = function () { return ''; };
  var get = function (k) { return data[k] || ''; };
  var set = function (k, v) {
    data[k] = String(v);
    try { sessionStorage.setItem(key, JSON.stringify(data)); } catch (e) { /* đầy bộ nhớ */ }
    send({ type: 'qk7:scorm', key: String(k), value: String(v).slice(0, 4000) });
    return 'true';
  };
  window.API = {
    LMSInitialize: ok, LMSFinish: ok, LMSGetValue: get, LMSSetValue: set, LMSCommit: ok,
    LMSGetLastError: noError, LMSGetErrorString: empty, LMSGetDiagnostic: empty
  };
  window.API_1484_11 = {
    Initialize: ok, Terminate: ok, GetValue: get, SetValue: set, Commit: ok,
    GetLastError: noError, GetErrorString: empty, GetDiagnostic: empty
  };

  // ── ActivePresenter: đọc slide đang xem ──
  var number = function (el) { return el ? parseInt(el.textContent || '0', 10) || 0 : 0; };
  var report = function () {
    var slide = number(document.querySelector('.ap-tool-slide-index'));
    var total = number(document.querySelector('.ap-tool-slide-count'));
    if (!slide) {
      var toc = document.querySelector('.ap-toc-entry.selected, .ap-toc-entry-content-text.selected');
      var entry = toc && toc.closest('.ap-toc-entry');
      slide = number(entry && entry.querySelector('.ap-toc-entry-numbering'));
    }
    var prez = window.AtomiAP && window.AtomiAP.presentations && window.AtomiAP.presentations[0];
    if (!slide && prez) {
      if (typeof prez.slideIndex === 'function') slide = prez.slideIndex() + 1;
      if (typeof prez.slideCount === 'function') total = prez.slideCount();
    }
    var file = new URLSearchParams(location.search).get('file') || location.pathname.split('/').pop();
    if (window.parent === window.top) send({ type: 'qk7:state', file: file, slide: slide, total: total });
  };

  window.addEventListener('load', function () {
    // Menu của ActivePresenter: để trang chính đổi chế độ cho đồng bộ thanh chọn
    if (typeof window.openPrez === 'function') {
      window.openPrez = function (url) {
        if (url) send({ type: 'AP_CHANGE_MODE', file: String(url) });
        return false;
      };
    }
    report();
    setInterval(report, 1000);
  });
})();
