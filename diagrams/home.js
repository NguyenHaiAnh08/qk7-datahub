// Local filtering and theme preference / Bộ lọc và tùy chọn giao diện cục bộ.
(() => {
  const cards = [...document.querySelectorAll('.diagram-card')];
  const controls = [...document.querySelectorAll('[data-filter]')];
  const search = document.getElementById('search');
  const count = document.getElementById('result-count');
  const empty = document.getElementById('empty');
  const theme = document.getElementById('theme');
  let selected = 'all';
  const normalize = value => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
  const texts = cards.map(card => normalize(card.dataset.search));

  function render() {
    // Match both the selected group and typed words / Khớp đồng thời nhóm và các từ khóa.
    const words = normalize(search.value.trim()).split(/\s+/).filter(Boolean);
    let visible = 0;
    cards.forEach((card, index) => {
      card.hidden = !((selected === 'all' || card.dataset.category === selected)
        && words.every(word => texts[index].includes(word)));
      if (!card.hidden) visible++;
    });
    controls.forEach(control => {
      const active = control.dataset.filter === selected;
      control.classList.toggle('active', active);
      if (control.tagName === 'BUTTON') control.setAttribute('aria-pressed', String(active));
      else if (active) control.setAttribute('aria-current', 'page');
      else control.removeAttribute('aria-current');
    });
    count.textContent = `${visible} / ${cards.length} sơ đồ`;
    empty.hidden = visible !== 0;
  }

  controls.forEach(control => control.addEventListener('click', () => {
    selected = control.dataset.filter;
    render();
  }));
  search.addEventListener('input', render);
  document.getElementById('reset').addEventListener('click', () => {
    selected = 'all'; search.value = ''; render(); search.focus();
  });
  document.addEventListener('keydown', event => {
    if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey
      && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
      event.preventDefault(); search.focus();
    }
  });

  function applyTheme(dark) {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    theme.setAttribute('aria-pressed', String(dark));
    theme.setAttribute('aria-label', dark ? 'Bật giao diện sáng' : 'Bật giao diện tối');
  }
  let saved = null;
  try { saved = localStorage.getItem('rag-atlas-theme'); } catch { /* file: storage may be disabled / Có thể tắt lưu trữ file:. */ }
  const system = matchMedia('(prefers-color-scheme: dark)');
  applyTheme(saved ? saved === 'dark' : system.matches);
  theme.addEventListener('click', () => {
    saved = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(saved === 'dark');
    try { localStorage.setItem('rag-atlas-theme', saved); } catch { /* Preference stays in this page / Giữ tùy chọn trong trang. */ }
  });
  system.addEventListener('change', event => { if (!saved) applyTheme(event.matches); });
  render();
})();
