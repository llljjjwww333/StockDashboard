const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [];
  try {
    for (const scenario of [{ mode: 'local-write', width: 1440 }, { mode: 'session-write', width: 1440 }, { mode: 'session-read', width: 1440 }, { mode: 'local-write', width: 320 }]) {
      const { mode, width } = scenario;
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [], tests = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(({ mode }) => {
        const localKey = 'marketdesk:ai-profiles:v1', sessionKey = 'marketdesk:ai-keys:v1';
        if (!localStorage.getItem(localKey)) localStorage.setItem(localKey, JSON.stringify({ activeId: 'fixture', profiles: [null,
          { id: 'fixture', name: 'Fixture', baseUrl: 'https://fixture.example/v1', model: 'fixture', rememberKey: mode === 'session-read', apiKey: mode === 'session-read' ? 'fixture-remembered-key' : '', updatedAt: 1 },
          { id: 'broken', name: {} },
        ] }));
        window.__profileStorageFails = true;
        const read = Storage.prototype.getItem, write = Storage.prototype.setItem;
        Storage.prototype.getItem = function(key) {
          if (mode === 'session-read' && key === sessionKey) throw new Error('Controlled blocked session read');
          return read.call(this, key);
        };
        Storage.prototype.setItem = function(key, value) {
          if (window.__profileStorageFails && ((mode === 'local-write' && key === localKey) || (mode === 'session-write' && key === sessionKey))) throw new Error('Controlled storage quota failure');
          return write.call(this, key, value);
        };
      }, { mode });
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
        let json = { results: [] };
        if (url.pathname.endsWith('/quote')) json = { ticker, price: 100, volume: 1000, change_percent: 1 };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/history')) json = { ticker, data: [], interval: '1m' };
        else if (url.pathname.endsWith('/news')) json = { market: 'ALL', items: [], keywords: [], updated_at: new Date().toISOString() };
        else if (url.pathname.endsWith('/providers/test')) {
          tests.push(route.request().postDataJSON());
          json = { ok: true, model: 'fixture' };
        }
        await route.fulfill({ json });
      });
      await page.goto(process.env.PREVIEW_URL || 'http://127.0.0.1:5175');
      await page.getByRole('button', { name: '设置', exact: true }).click();
      assert.equal(await page.locator('.provider-list button').count(), 1);
      await page.getByRole('button', { name: 'Fixture', exact: true }).click();
      if (mode === 'session-read') {
        assert.equal(await page.getByLabel('API Key', { exact: true }).inputValue(), 'fixture-remembered-key');
        assert.equal(await page.getByLabel('接口协议', { exact: true }).inputValue(), 'chat');
        await page.getByRole('button', { name: '测试连接', exact: true }).click();
        await page.getByText('连接成功', { exact: true }).waitFor();
        assert.equal(tests[0].settings.api_key, 'fixture-remembered-key');
      } else {
        await page.getByLabel('接口名称', { exact: true }).fill('Changed fixture');
        await page.getByLabel('API Key', { exact: true }).fill('fixture-new-key');
        await page.getByRole('button', { name: '保存并使用', exact: true }).click();
        const warning = mode === 'local-write' ? '浏览器未能保存配置更改，本页仍可使用。' : '密钥未能保存在当前会话，刷新后需要重新填写。';
        await page.getByText(warning, { exact: true }).waitFor();
        assert(!(await page.locator('#settings-panel-ai').innerText()).includes('fixture-new-key'));
        await page.screenshot({ path: `.local/profile-storage-${mode}-${width}.png` });
        await page.getByRole('button', { name: 'Changed fixture', exact: true }).click();
        assert.equal(await page.getByLabel('API Key', { exact: true }).inputValue(), 'fixture-new-key');
        await page.getByRole('button', { name: '测试连接', exact: true }).click();
        await page.getByText('连接成功', { exact: true }).waitFor();
        assert.equal(tests[0].settings.api_key, 'fixture-new-key');
        await page.evaluate(() => { window.__profileStorageFails = false; });
        await page.getByRole('button', { name: '保存并使用', exact: true }).click();
        assert.equal(await page.getByText(warning, { exact: true }).count(), 0);
        await page.reload();
        await page.getByRole('button', { name: '设置', exact: true }).click();
        await page.getByRole('button', { name: 'Changed fixture', exact: true }).click();
        assert.equal(await page.getByLabel('API Key', { exact: true }).inputValue(), 'fixture-new-key');
      }
      assert.deepEqual(errors, []);
      report.push({ ...scenario, errors, validProfileRetained: true, usableInCurrentPage: true, warningClearsAfterSuccessfulSave: mode !== 'session-read' });
      await page.close();
    }
    fs.writeFileSync('reports/profile-storage-check.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
