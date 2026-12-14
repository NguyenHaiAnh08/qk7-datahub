const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

module.exports = async ({ page, nav, ready, output, workflow }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await nav('Hỏi đáp');
  await page.locator('#dev').check();
  await page.locator('#options summary').click();
  await page.locator('#style').selectOption({ label: 'Chi tiết' });
  await page.locator('#question').fill('Bản nháp tiếng Việt cần giữ khi đóng mở thanh công cụ');
  const session = await page.locator('#session').inputValue();
  const expandedWidth = await page.locator('section:visible').evaluate(e => e.clientWidth);
  const toggle = page.locator('#toolbarToggle');
  await toggle.focus();
  await page.keyboard.press('Enter');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.locator('#toolbar').isVisible(), false);
  assert.ok(await page.locator('section:visible').evaluate(e => e.clientWidth) > expandedWidth);
  assert.equal(await page.locator('#question').inputValue(), 'Bản nháp tiếng Việt cần giữ khi đóng mở thanh công cụ');
  assert.equal(await page.locator('#session').inputValue(), session);
  assert.equal(await page.locator('#style').inputValue(), 'Chi tiết');
  assert.equal(await page.locator('#dev').isChecked(), true);
  // Hidden controls must not receive keyboard focus / Điều khiển ẩn không được nhận tiêu điểm bàn phím.
  for (let i = 0; i < 16; i++) {
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.querySelector('#toolbar').contains(document.activeElement)), false);
  }
  await toggle.focus();
  await page.keyboard.press('Space');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  await page.locator('#dev').focus();
  await page.keyboard.press('Escape');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await toggle.evaluate(e => e === document.activeElement), true);
  const focus = await toggle.evaluate(e => ({ style: getComputedStyle(e).outlineStyle, width: getComputedStyle(e).outlineWidth }));
  assert.equal(focus.style, 'solid');
  assert.equal(focus.width, '3px');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await toggle.evaluate(e => e === document.activeElement), true);
  await toggle.click();
  await nav('Tài liệu');
  await page.locator('#filter').fill('Không có tên PDF này để kiểm tra bộ lọc');
  assert.equal(await page.getByText('Lọc theo tên PDF', { exact: true }).isVisible(), true);
  await toggle.click();
  await toggle.click();
  assert.equal(await page.locator('#filter').inputValue(), 'Không có tên PDF này để kiểm tra bộ lọc');
  assert.match(await page.locator('#catalog').innerText(), /Không có PDF/);
  await page.locator('#filter').fill('');
  const rendered = await page.evaluate(() => {
    const sample = selector => {
      const s = getComputedStyle(document.querySelector(selector));
      return { color: s.color, background: s.backgroundColor, border: s.borderTopColor };
    };
    return { input: sample('#filter'), action: sample('#index'), selected: sample('nav button[aria-current="true"]'), sidebar: sample('#toolbar') };
  });
  assert.equal(rendered.input.background, 'rgb(252, 253, 249)');
  assert.equal(rendered.input.border, 'rgb(124, 137, 110)');
  assert.equal(rendered.action.color, 'rgb(255, 255, 255)');
  assert.equal(rendered.action.background, 'rgb(64, 85, 45)');
  fs.writeFileSync(path.join(output, 'rendered-colors.json'), JSON.stringify(rendered, null, 2));
  // Keep reads pending and collapse tables while busy / Giữ yêu cầu đọc chờ và thu gọn bảng khi ứng dụng bận.
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/api/models', async route => {
    await gate;
    await route.fulfill({ contentType: 'application/x-ndjson', body: JSON.stringify({ event: 'result', value: [] }) + '\n' });
  });
  await page.locator('#models').click();
  await page.waitForFunction(() => document.querySelector('main').getAttribute('aria-busy') === 'true');
  await toggle.click();
  assert.equal(await page.locator('main').getAttribute('aria-busy'), 'true');
  release();
  await ready();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  await toggle.click();
  await page.unroute('**/api/models');
  // Test API error feedback without loading models / Kiểm tra phản hồi lỗi API mà không nạp model.
  await page.route('**/api/models', route => route.fulfill({ contentType: 'application/x-ndjson', body: JSON.stringify({ event: 'error', value: 'Không kết nối được Ollama. Hãy kiểm tra dịch vụ rồi thử lại.' }) + '\n' }));
  await page.locator('#models').click();
  await ready();
  assert.match(await page.locator('#notice').innerText(), /^Lỗi:/);
  assert.equal(await page.locator('#notice').evaluate(e => getComputedStyle(e).borderInlineStartWidth), '3px');
  await page.screenshot({ path: path.join(output, 'after-error-1440.png'), fullPage: true });
  const errorColors = await page.locator('#notice').evaluate(e => ({ color: getComputedStyle(e).color, background: getComputedStyle(e).backgroundColor }));
  assert.equal(errorColors.color, 'rgb(140, 48, 41)');
  assert.equal(errorColors.background, 'rgb(255, 240, 236)');
  await page.unroute('**/api/models');
  // Cancel deletion without sending a request and restore focus / Hủy xóa không gửi yêu cầu và trả tiêu điểm về nút cũ.
  if (await page.locator('#catalog button').count()) {
    const remove = page.locator('#catalog button').first();
    await remove.focus();
    page.once('dialog', dialog => dialog.dismiss());
    await page.keyboard.press('Enter');
    await ready();
    assert.equal(await remove.evaluate(e => e === document.activeElement), true);
  }
  // Constrain long labels and 12-column Markdown scrolling / Giữ nhãn dài và bảng Markdown 12 cột cuộn trong bảng.
  await nav('Hỏi đáp');
  await page.evaluate(() => {
    document.querySelector('#newSession').textContent = 'Tạo phiên hỏi đáp mới với nhãn tiếng Việt dài để kiểm tra xuống dòng';
    const head = '| ' + Array.from({ length: 12 }, (_, i) => `Cột ${i + 1}`).join(' | ') + ' |';
    const row = '| ' + Array.from({ length: 12 }, () => 'Nội dung dữ liệu tiếng Việt').join(' | ') + ' |';
    const target = document.createElement('div');
    target.id = 'tableProbe';
    document.querySelector('section').append(target);
    prose(target, head + '\n' + row);
  });
  await page.setViewportSize({ width: 320, height: 1000 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  assert.equal(await page.locator('#tableProbe th[scope="col"]').count(), 12);
  const table = page.locator('#tableProbe table');
  assert.ok(await table.evaluate(e => e.scrollWidth > e.clientWidth));
  await table.focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.querySelector('#tableProbe table').scrollLeft > 0);
  await page.screenshot({ path: path.join(output, 'after-table-320.png'), fullPage: true });
  await page.evaluate(() => document.querySelector('#tableProbe').remove());
  // Read the displayed theme during hover and button press / Đọc chủ đề đang hiện cả khi rê chuột và nhấn nút chính.
  const pairs = await page.evaluate(() => {
    const s = getComputedStyle(document.documentElement);
    const c = n => s.getPropertyValue('--color-' + n).trim();
    return [
      ['Body / background', c('text'), c('background'), 4.5],
      ['Body / panel', c('text'), c('surface'), 4.5],
      ['Muted / panel', c('text-muted'), c('surface'), 4.5],
      ['Muted / background', c('text-muted'), c('background'), 4.5],
      ['Primary', c('on-primary'), c('primary'), 4.5],
      ['Primary hover', c('on-primary'), c('primary-hover'), 4.5],
      ['Primary active', c('on-primary'), c('primary-active'), 4.5],
      ['Sidebar', c('on-sidebar'), c('sidebar'), 4.5],
      ['Selected text', c('on-sidebar'), c('selected'), 4.5],
      ['Selected marker', c('selection-marker'), c('selected'), 3],
      ['Sidebar muted', c('sidebar-muted'), c('sidebar'), 4.5],
      ['Control border / panel', c('control-border'), c('surface'), 3],
      ['Control border / background', c('control-border'), c('background'), 3],
      ['Focus / panel', c('focus'), c('surface'), 3],
      ['Focus / background', c('focus'), c('background'), 3],
      ['Status', c('on-status'), c('status'), 4.5],
      ['Error', c('error'), c('error-surface'), 4.5],
      ['Disabled text', c('on-disabled'), c('disabled'), 4.5],
    ];
  });
  const luminance = hex => {
    const channels = hex.match(/[a-f\d]{2}/gi).map(n => parseInt(n, 16) / 255).map(n => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4);
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  };
  const contrast = pairs.map(([name, foreground, background, threshold]) => {
    const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
    const ratio = (values[0] + 0.05) / (values[1] + 0.05);
    assert.ok(ratio >= threshold, `${name}: ${ratio.toFixed(2)} < ${threshold}`);
    return { name, foreground, background, ratio: +ratio.toFixed(2), threshold };
  });
  fs.writeFileSync(path.join(output, 'contrast.json'), JSON.stringify(contrast, null, 2));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await toggle.evaluate(e => getComputedStyle(e).transitionDuration), '0s, 0s');
  if (workflow) await require('./ui_workflow.cjs')({ page, nav, ready, output });
  console.log(JSON.stringify({ keyboard: 'Tab Shift+Tab Enter Space Escape ArrowRight', toolbar: 'draft/filter/selection/busy preserved', contrast }));
};
