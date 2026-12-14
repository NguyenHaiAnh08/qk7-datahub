/* Test real UI with Chromium and a test HTTP server / Kiểm tra UI thật bằng Chromium và HTTP thử nghiệm.
 * Select Playwright/Chromium via RAG_PLAYWRIGHT/RAG_TEST_BROWSER / Chọn Playwright và Chromium bằng biến môi trường.
 * node tests/ui_review.cjs URL before|after OUTPUT_DIRECTORY
 */
const { chromium } = require(process.env.RAG_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const [baseURL, phase = 'after', output = 'dianostics/ui'] = process.argv.slice(2);
const screens = ['Hỏi đáp', 'Tóm tắt', 'Tài liệu', 'VLM ảnh', 'So sánh OCR', 'Bảng & sơ đồ', 'Hỏi trang PDF'];
(async () => {
  fs.mkdirSync(output, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.RAG_TEST_BROWSER, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const ready = () => page.waitForFunction(() => !document.querySelector('main').hasAttribute('aria-busy'));
    const nav = async name => {
      await page.getByRole('navigation').getByRole('button', { name, exact: true }).click();
      await ready();
    };
    await page.goto(baseURL);
    await ready();
    await page.screenshot({ path: path.join(output, `${phase}-qa-1440.png`), fullPage: true });
    const observations = [];
    for (const width of [1440, 1024, 761, 760, 759, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const screen of screens) {
        await nav(screen);
        const geometry = await page.evaluate(() => ({
          overflow: document.documentElement.scrollWidth > innerWidth,
          width: innerWidth,
          title: document.querySelector('main').getAttribute('aria-label'),
          smallTargets: [...document.querySelectorAll('button')].filter(e => e.getClientRects().length && e.getBoundingClientRect().height < 44).map(e => e.textContent),
        }));
        observations.push({ screen, ...geometry });
        if (phase !== 'before') {
          assert.equal(geometry.overflow, false, `${screen} overflow at ${width}`);
          assert.deepEqual(geometry.smallTargets, [], `${screen} small targets at ${width}`);
        }
        if (width === 1440 || width === 390)
          await page.screenshot({ path: path.join(output, `${phase}-${screens.indexOf(screen)}-${width}.png`), fullPage: true });
        if (phase !== 'before') {
          await page.locator('#toolbarToggle').click();
          assert.equal(await page.locator('#toolbar').isVisible(), false);
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `Collapsed ${screen} at ${width}`);
          const toggleBounds = await page.locator('#toolbarToggle').boundingBox();
          assert.ok(toggleBounds.y >= 0 && toggleBounds.y + toggleBounds.height <= 1000);
          if (screen === 'Tài liệu' && (width === 1440 || width === 390))
            await page.screenshot({ path: path.join(output, `${phase}-collapsed-${width}.png`), fullPage: true });
          await page.locator('#toolbarToggle').click();
        }
      }
    }
    fs.writeFileSync(path.join(output, `${phase}-observations.json`), JSON.stringify(observations, null, 2));
    if (phase !== 'before') {
      const interactions = require('./ui_interactions.cjs');
      await interactions({ page, nav, ready, output, workflow: phase === 'workflow' });
    }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ phase, layouts: observations.length, overflow: observations.filter(x => x.overflow), smallTargets: observations.filter(x => x.smallTargets.length), errors }));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
