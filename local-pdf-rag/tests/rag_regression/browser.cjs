// Test real chat/preview UI with fixed local API replies / Kiểm tra UI chat/xem trước thật bằng phản hồi API cục bộ cố định.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium, expect } = require(process.env.RAG_PLAYWRIGHT || 'playwright/test');
const root = path.resolve(__dirname, '../..');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAOsBQXcAAAAASUVORK5CYII=', 'base64');
const source = 'Chuong trinh hoi nghi.pdf';
const sizes = [[390, 740], [720, 540], [900, 640], [1280, 800], [1440, 900]];
const readOnly = process.env.RAG_BROWSER_LAN === '1';

async function check(browser, width, height, scenario) {
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  let polls = 0;
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.route('http://localhost:18181/**', async route => {
      const url = new URL(route.request().url()).pathname;
      const reply = json => route.fulfill({ json });
      if (url === '/api/chat') {
        assert.equal(route.request().postDataJSON().question, 'Ai phát biểu chỉ đạo?');
        return reply({ id: 'test' });
      }
      if (url === '/api/task/test') {
        if (++polls < 2) return reply({ name: 'Ai phát biểu chỉ đạo?', status: 'running', stage: 'Kiểm chứng câu trả lời' });
        if (scenario === 'failed') return reply({ status: 'failed', error: 'Không thể xác minh dữ liệu.' });
        const claim = 'Đồng chí Tô Lâm phát biểu chỉ đạo [1].';
        const text = scenario === 'cited' ? claim + '\n\nTài liệu đã dùng\n[1] ' + source +
          ' · phiên bản 7 · trang 1, 2 · đoạn 25' : 'Chưa đủ bằng chứng đã kiểm tra.';
        const running = scenario === 'cited' && polls < 4;
        return reply({ status: running ? 'running' : 'ready', text, typing_rate: 180 });
      }
      if (url === '/api/evidence/7/25') return reply({ text: 'Phát biểu chỉ đạo Hội nghị', page: 2 });
      if (url === '/api/preview/7') return reply({ name: source, pages: 2, sizes: [[595, 842], [595, 842]] });
      if (url.startsWith('/api/preview/7/')) return route.fulfill({ body: png, contentType: 'image/png' });
      if (url.startsWith('/api/')) return reply(url === '/api/settings/generator' ? { models: [] } : []);
      if (url.startsWith('/branding/')) return route.fulfill({ path: path.resolve(root, '..', '.' + url) });
      if (url === '/' && readOnly) {
        const html = require('node:fs').readFileSync(path.join(root, 'web', 'index.html'), 'utf8');
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html.replace('<html lang="vi">', '<html lang="vi" data-readonly>') });
      }
      return route.fulfill({ path: path.join(root, 'web', url === '/' ? 'index.html' : url.slice(1)) });
    });
    await page.goto('http://localhost:18181/');
    await (readOnly ? expect(page.locator('#intake')).toBeHidden() : expect(page.locator('#intake')).toBeVisible());
    const question = page.locator('#question');
    await question.fill('Ai phát biểu chỉ đạo?');
    await question.press('Enter');
    await expect(page.locator('.send')).toBeDisabled();
    if (scenario === 'cited') {
      await expect(page.getByRole('button', { name: 'Đến nguồn [1]' })).toBeVisible();
      await expect(page.locator('.send')).toBeDisabled();
      await expect(page.locator('.send')).toBeEnabled();
      await page.getByRole('button', { name: 'Đến nguồn [1]' }).click();
      await expect(page.locator('.answer-sources li')).toBeFocused();
      const excerpt = page.getByText('Xem nguyên văn', { exact: true });
      await excerpt.focus();
      await excerpt.press('Enter');
      await expect(page.locator('.source-excerpt blockquote')).toHaveText('Phát biểu chỉ đạo Hội nghị');
      await page.locator('.source-page').filter({ hasText: /^2$/ }).click();
      await expect(page.locator('#pdfTitle')).toHaveText(source);
      await expect(page.locator('#pdfPage')).toHaveValue('2');
      const targetPage = page.locator('.pdf-sheet[data-page="2"] img');
      await expect(targetPage).toBeVisible();
      await expect.poll(() => targetPage.evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
      await page.locator('#pdfClose').click();
      await expect(page.locator('#pdfPreview')).toBeHidden();
    } else {
      await expect(page.locator('.send')).toBeEnabled();
      const message = scenario === 'failed' ? 'Không thể xác minh dữ liệu.' : 'Chưa đủ bằng chứng đã kiểm tra.';
      await expect(page.locator('#messages')).toContainText(message);
      await expect(page.locator('.answer-citation')).toHaveCount(0);
    }
    await question.scrollIntoViewIfNeeded();
    const geometry = await question.evaluate(node => {
      const box = node.getBoundingClientRect();
      return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, innerWidth, innerHeight };
    });
    assert.ok(geometry.left >= 0 && geometry.right <= width + 1 &&
      geometry.top >= 0 && geometry.bottom <= height + 1, JSON.stringify(geometry));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, []);
    console.log(`PASS ${width}x${height} ${scenario} ${readOnly ? 'LAN' : 'local'} (${polls} polls, no layout overflow or JS errors)`);
  } finally {
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.RAG_TEST_BROWSER });
  try {
    for (const [width, height] of sizes) {
      for (const scenario of ['cited', 'abstained', 'failed']) await check(browser, width, height, scenario);
    }
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
