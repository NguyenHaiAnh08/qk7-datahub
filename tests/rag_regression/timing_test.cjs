// Exercise the timing probe with real web assets and local fixtures.
// Kiểm tra bộ đo bằng giao diện thật và phản hồi mô phỏng cục bộ.
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require(process.env.RAG_PLAYWRIGHT || 'playwright');
const installTiming = require('./ui_timing.cjs');

(async () => {
  const browser = await chromium.launch({executablePath: process.env.RAG_TEST_BROWSER});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const lead = 'Thưa đồng chí, về câu hỏi này:\n\n';
    let status = 'needs_review', polls = 0, failed = false;
    await page.route('**/*', route => {
      const url = new URL(route.request().url()).pathname;
      const reply = json => route.fulfill({json});
      if (url === '/api/chat') return reply({id: 'test'});
      if (url === '/api/task/test' && failed) return reply({status: 'failed', error: 'Lỗi'});
      if (url === '/api/task/test') return reply(++polls === 1 ?
        {status: 'running', stage: 'Kiểm chứng'} :
        {status: 'ready', text: lead + 'Hội nghị diễn ra vào sáng thứ hai.', typing_rate: 35});
      if (url === '/api/upload') return reply({id: 'doc-7'});
      if (url === '/api/docs') return reply([
        {id: 'doc-8', name: 'other.pdf', status: 'ready'},
        {id: 'doc-7', name: 'test.pdf', status, total: 3, pending_reviews: 1}]);
      if (url.startsWith('/api/')) return reply(url === '/api/settings/generator' ? {models: []} : []);
      if (url.startsWith('/branding/')) return route.fulfill({status: 404});
      return route.fulfill({path: path.join(__dirname, '../../web', url === '/' ? 'index.html' : url.slice(1))});
    });
    await page.goto('http://localhost:18181/');
    await page.evaluate(installTiming);
    await page.evaluate(() => uiTiming.armChat());
    await page.fill('#question', 'Hội nghị diễn ra lúc nào?');
    await page.press('#question', 'Enter');
    await page.waitForFunction(() => uiTiming.chat().renderedMs !== null);
    const times = await page.evaluate(prefix => [uiTiming.chat(''), uiTiming.chat(prefix),
      uiTiming.chat(null), uiTiming.chat('wrong')], lead);
    assert.equal(times[1].status, 'ready');
    assert.ok(times[0].firstContentMs >= 300);
    assert.ok(times[1].firstContentMs > times[0].firstContentMs);
    assert.ok(times[1].renderedMs >= times[1].firstContentMs);
    assert.equal(times[2].firstContentMs, null);
    assert.equal(times[3].firstContentMs, null);
    failed = true;
    await page.evaluate(() => uiTiming.armChat());
    await page.fill('#question', 'Thử lỗi');
    await page.press('#question', 'Enter');
    await page.waitForFunction(() => uiTiming.chat().status === 'failed');
    assert.equal(await page.evaluate(() => uiTiming.chat('').firstContentMs), null);
    await assert.rejects(page.evaluate(() => uiTiming.armFile(0)), /Invalid page count/);
    await page.evaluate(() => uiTiming.armFile(3));
    await page.setInputFiles('#file', {name: 'test.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF')});
    await page.click('#upload');
    await page.waitForFunction(() => uiTiming.file().status === 'needs_review');
    assert.equal(await page.evaluate(() => uiTiming.file().msPerPage), null);
    status = 'ready';
    await page.evaluate(() => docs());
    const file = await page.evaluate(() => uiTiming.file());
    assert.deepEqual(file.transitions.map(t => t.status), ['needs_review', 'ready']);
    assert.ok(file.readyMs > 0 && file.msPerPage === file.readyMs / 3);
    assert.deepEqual(errors, []);
    console.log('PASS', times[1], file);
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
