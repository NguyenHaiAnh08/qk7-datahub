// Set Playwright and Chromium paths via environment variables / Đặt đường dẫn qua RAG_PLAYWRIGHT và RAG_TEST_BROWSER.
const { chromium } = require(process.env.RAG_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.RAG_TEST_BROWSER });
  try {
    for (const width of [1280, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 800 } });
      let finishAsk;
      await page.route('http://chat.test/**', async route => {
        const resource = new URL(route.request().url()).pathname;
        if (resource.startsWith('/branding/'))
          return route.fulfill({ path: path.resolve(process.env.RAG_SHARED_ROOT || '..', resource.slice(1)) });
        if (resource === '/api/ask') {
          await new Promise(resolve => { finishAsk = resolve; });
          return route.fulfill({ body: JSON.stringify({event:'error',value:'Lỗi thử nghiệm'}) + '\n' });
        }
        if (resource === '/preview') return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="80" height="120"/>'});
        if (resource.startsWith('/api/')) {
          const state = { docs: [], sessions: [[1, 'Phiên mới'], [2, 'Phiên khác']], models: ['demo'] };
          const value = resource.endsWith('/state') ? state : resource.endsWith('/models') ? ['demo'] : [];
          return route.fulfill({ body: JSON.stringify({ event: 'result', value }) + '\n' });
        }
        return route.fulfill({ path: path.resolve('web', resource.slice(1) || 'index.html') });
      });
      await page.goto('http://chat.test/');
      await page.waitForFunction(() => document.querySelector('#modelStatus .model-check'));
      assert.equal(await page.locator('#modelStatus > div').count(), 1);
      assert.equal(await page.locator('#modelNames').count(), 0);
      await page.waitForFunction(() => !document.querySelector('main').hasAttribute('aria-busy'));
      const toggle = page.locator('#themeToggle');
      const greeting = page.locator('h2.greeting');
      assert.ok(await greeting.isVisible());
      assert.ok(await page.locator('.brand-mark img:visible').first().evaluate(async img => {
        await img.decode();
        return img.naturalWidth > 0;
      }));
      const belowCenter = await greeting.evaluate(el => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const text = range.getBoundingClientRect();
        const transcript = el.parentElement.getBoundingClientRect();
        return text.y + text.height / 2 > transcript.y + transcript.height / 2;
      });
      assert.ok(belowCenter);
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
      for (const mode of ['light', 'dark']) {
        await toggle.focus();
        await page.keyboard.press('Space');
        assert.equal(await toggle.isChecked(), mode === 'dark');
        assert.equal(await page.locator('html').getAttribute('data-theme'), mode);
        await page.waitForFunction(dark => {
          const track = document.querySelector('.theme-track');
          return getComputedStyle(track).backgroundColor === (dark ? 'rgb(0, 0, 0)' : 'rgb(33, 150, 243)')
            && getComputedStyle(track.querySelector('.theme-stars')).opacity === (dark ? '1' : '0');
        }, mode === 'dark');
        const names = await page.locator('section[data-title]').evaluateAll(nodes => nodes.map(n => n.dataset.title));
        for (const name of names) {
          if (await page.locator('#toolbarToggle').getAttribute('aria-expanded') === 'false') await page.locator('#toolbarToggle').click();
          await page.getByRole('navigation').getByRole('button', { name, exact: true }).click();
          await page.waitForFunction(() => !document.querySelector('main').hasAttribute('aria-busy'));
          assert.equal(await page.locator('#screenName').innerText(), name);
          if (name !== 'Hỏi đáp') assert.ok(await page.locator('section:visible .primary').isDisabled());
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          const contrast = await page.locator('section:visible .primary').first().evaluate(e => {
            const luminance = color => color.match(/\d+/g).slice(0,3)
              .map(n => n / 255).map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)
              .reduce((sum, x, i) => sum + x * [.2126,.7152,.0722][i], 0);
            const style = getComputedStyle(e);
            const [a,b] = [style.color, style.backgroundColor].map(luminance).sort((a,b) => b-a);
            return (a+.05)/(b+.05);
          });
          assert.ok(contrast >= 4.5, name + ': ' + contrast);
          if (process.env.RAG_UI_SCREENSHOTS && name === 'Hỏi đáp') {
            await page.screenshot({ path: path.join(process.env.RAG_UI_SCREENSHOTS, `chat-${mode}-${width}.png`) });
          }
        }
      }
      await page.emulateMedia({ colorScheme: 'light' });
      await page.reload();
      await page.waitForFunction(() => !document.querySelector('main').hasAttribute('aria-busy'));
      assert.ok(await toggle.isChecked());
      assert.equal(await page.locator('#screenName').innerText(), 'Hỏi trang PDF');
      if (await page.locator('#toolbarToggle').getAttribute('aria-expanded') === 'false') await page.locator('#toolbarToggle').click();
      await page.getByRole('navigation').getByRole('button', {name:'Hỏi đáp', exact:true}).click();
      await page.locator('#question').fill('Bản nháp');
      await page.locator('#sessionsPanelToggle').click();
      await page.locator('#session').selectOption('2');
      await page.waitForFunction(() => !document.querySelector('main').hasAttribute('aria-busy'));
      assert.equal(await page.locator('#question').inputValue(), '');
      await page.locator('#session').selectOption('1');
      await page.waitForFunction(() => !document.querySelector('main').hasAttribute('aria-busy'));
      assert.equal(await page.locator('#question').inputValue(), 'Bản nháp');
      await page.locator('#sessionsPanelPin').click();
      if (width <= 1000) await page.locator('#sidebarBackdrop').click({position:{x:40,y:360}});
      else await page.locator('#question').click({ position: { x: 8, y: 8 } });
      if (width <= 1000) {
        await page.locator('#session').waitFor({state:'hidden'});
        await page.locator('#sessionsPanelToggle').click();
      } else assert.ok(await page.locator('#session').isVisible());
      await page.locator('#sessionsPanelPin').click();
      assert.ok(await page.locator('#session').isVisible());
      if (width <= 1000) await page.locator('#sidebarBackdrop').click({position:{x:40,y:360}});
      else await page.locator('#question').click({ position: { x: 8, y: 8 } });
      await page.locator('#session').waitFor({state:'hidden'});
      await page.locator('#toolbarToggle').click();
      await page.locator('#toolbarPin').click();
      await page.locator('#models').click();
      await page.locator('.model-check').waitFor();
      assert.equal(await page.locator('#modelStatus > div').count(), 1);
      assert.ok((await page.locator('#modelStatus').boundingBox()).y < (await page.locator('#models').boundingBox()).y);
      await page.locator('#toolbarPin').click();
      if (width <= 1000) await page.locator('#toolbarToggle').click();
      await page.locator('#sessionsPanelToggle').click();
      await page.mouse.move(width / 2 - 100, 490);
      assert.ok(await page.locator('#session').isVisible());
      if (width <= 1000) await page.locator('#sidebarBackdrop').click({position:{x:40,y:360}});
      else await page.locator('#question').click({ position: { x: 8, y: 8 } });
      await page.locator('#sessionsPanel').waitFor({ state: 'hidden' });
      const composer = await page.locator('#askForm').boundingBox();
      await page.locator('#history').evaluate(e => {
        e.textContent = 'Hội thoại dài. '.repeat(4000);
        e.parentElement.scrollTop = e.parentElement.scrollHeight;
      });
      await page.locator('#question').press('Control+Enter');
      await page.waitForFunction(() => document.querySelector('.send').inert);
      assert.equal(await page.locator('.brand-mark:visible').first().evaluate(e =>
        getComputedStyle(e, '::after').animationName), 'brand-trace');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      assert.equal(await page.locator('.brand-mark:visible').first().evaluate(e =>
        getComputedStyle(e, '::after').animationName), 'none');
      await page.locator('.transcript').focus();
      await page.keyboard.press('Control+Home');
      await page.waitForFunction(() => document.querySelector('.transcript').scrollTop === 0);
      await page.keyboard.press('PageDown');
      await page.waitForFunction(() => document.querySelector('.transcript').scrollTop > 0);
      assert.equal(await page.locator('#question').evaluate(e => e.closest('[inert]') === null), true);
      finishAsk();
      await page.waitForFunction(() => !document.querySelector('main').hasAttribute('aria-busy'));
      await page.evaluate(() => {
        appendHistory([{question:'Câu hỏi đã lưu', number:3, answer:'Nội dung', sources:[{text:'Đoạn trích',doc:'demo',file:'a.pdf',page:1,number:1}]}]);
      });
      assert.equal(await page.locator('#history h3').innerText(), 'Câu hỏi đã lưu');
      await page.locator('#history summary').click();
      const preview = page.locator('.source-comparison img');
      await preview.waitFor();
      const viewer = page.locator('.source-comparison .image-viewer');
      const img = await viewer.boundingBox(), pre = await page.locator('.source-comparison pre').boundingBox();
      const original = await preview.boundingBox();
      await viewer.getByRole('button', {name:'Phóng to ảnh'}).click();
      assert.equal(await viewer.locator('output').innerText(), '125%');
      assert.ok((await preview.boundingBox()).width > original.width);
      await viewer.locator('.image-viewport').hover();
      await page.keyboard.down('Control');
      await page.mouse.wheel(0, 100);
      await page.keyboard.up('Control');
      await page.waitForFunction(() => document.querySelector('.image-zoom output').value === '100%');
      assert.equal(img.height, pre.height);
      if (width > 540) assert.ok(img.x >= pre.x + pre.width);
      await page.getByRole('button',{name:'Đóng ảnh trang PDF'}).click();
      assert.equal(await preview.count(), 0);
      assert.equal(await page.locator('h1#title').count(), 0);
      const after = await page.locator('#askForm').boundingBox();
      assert.ok(after.y >= 0 && after.y + after.height <= 800 && after.y === composer.y);
      assert.equal(await page.locator('#question').inputValue(), 'Bản nháp');
      await page.evaluate(() => {
        prose(document.querySelector('#liveAnswer'), '- Một\n-> Hai\n* Ba');
        report = {cac_buoc: { 'Truy xuất': {giay: .125, so_luot: 1} },
          moc_va_trang_thai: {'Nguồn': ['Tài liệu']}, ollama: {Qwen: {eval_count: 20}}};
        showReport();
        document.querySelector('#dev').checked = true;
        devMode();
      });
      await page.locator('#metricsPanelToggle').click();
      assert.equal(await page.locator('#liveAnswer ul li').count(), 3);
      assert.equal(await page.locator('#diag caption').count(), 3);
      assert.ok(await page.getByRole('cell', {name: '0,125', exact: true}).isVisible());
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      console.log(width, 'px: pinned, unpinned, auto-hide, draft, model indicator, composer passed');
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
