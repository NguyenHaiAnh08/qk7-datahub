// theme-init.js — Khởi tạo Theme giao diện trước khi render SPA và gán nonce cho Dynamic Style Tags
// Mặc định luôn khởi động ở Light Mode khi mở mới / khởi chạy lại hệ thống;
// lựa chọn trong phiên làm việc hiện tại được lưu tại sessionStorage ('qk7_theme_session').
(function() {
  try {
    // Dọn khóa localStorage cũ để không bị kẹt Dark Mode giữa các lần mở trình duyệt / khởi chạy lại hệ thống
    localStorage.removeItem('qk7_theme');
    localStorage.removeItem('qk7_theme_default_light_v1');

    var SESSION_KEY = 'qk7_theme_session';
    var stored = sessionStorage.getItem(SESSION_KEY);
    var theme = stored === 'dark' ? 'dark' : 'light';
    var root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
      root.classList.remove('light');
      root.setAttribute('data-theme', 'dark');
      root.style.colorScheme = 'dark';
    } else {
      root.classList.remove('dark');
      root.classList.add('light');
      root.setAttribute('data-theme', 'light');
      root.style.colorScheme = 'light';
    }

    // Auto-attach CSP nonce to dynamically created <style> tags (Ant Design v5 CSS-in-JS)
    var origCreate = document.createElement;
    document.createElement = function(tagName, options) {
      var el = origCreate.call(document, tagName, options);
      if (el && typeof tagName === 'string' && tagName.toLowerCase() === 'style') {
        var n = (typeof window !== 'undefined' && window.__CSP_NONCE__) ||
                (document.querySelector('meta[name="csp-nonce"]')?.getAttribute('content'));
        if (n) {
          try { el.nonce = n; el.setAttribute('nonce', n); } catch(e) {}
        }
      }
      return el;
    };
  } catch (e) {}
})();
