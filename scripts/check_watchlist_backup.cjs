const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [];
  try {
    for (const width of [1440, 390, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => {
        if (!localStorage.getItem('stock-dashboard-watchlist')) localStorage.setItem('stock-dashboard-watchlist', JSON.stringify({ version: 0, state: {
          watchlist: [{ ticker: 'AAPL', name: 'My Apple', market: 'US' }], selectedTicker: 'AAPL',
        } }));
      });
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url());
        let json = { results: [] };
        if (url.pathname.endsWith('/quote')) json = { ticker: url.pathname.split('/')[4], price: 100, volume: 1000, change_percent: 1 };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/history')) json = { ticker: url.pathname.split('/')[4], data: [], interval: '1m' };
        else if (url.pathname.endsWith('/news')) json = { market: 'ALL', items: [], keywords: [] };
        else if (url.pathname.endsWith('/hotspots')) json = { market: 'US', indices: [], sectors: [], leaders: [], laggards: [], active: [], breadth: { total: 0, advancers: 0, decliners: 0, flat: 0 }, summary: {} };
        await route.fulfill({ json });
      });
      await page.goto(process.env.PREVIEW_URL || 'http://127.0.0.1:5175');
      await page.getByRole('button', { name: '设置', exact: true }).click();
      await page.getByRole('tab', { name: '自选备份', exact: true }).click();
      const panel = page.locator('#settings-panel-data');
      const downloadPromise = page.waitForEvent('download');
      await panel.getByRole('button', { name: '导出自选', exact: true }).click();
      const download = await downloadPromise;
      const exported = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
      assert.equal(download.suggestedFilename(), 'zpboard-watchlist.json');
      assert.deepEqual(exported.stocks, [{ ticker: 'AAPL', name: 'My Apple', market: 'US' }]);
      const file = panel.locator('input[type=file]');
      const upload = (content, name = 'watchlist.json') => file.setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(content) });
      const incoming = JSON.stringify({ format: 'zpboard-watchlist', version: 1, stocks: [
        { ticker: 'aapl', name: 'Do not overwrite', market: 'US' },
        { ticker: '600519', name: '贵州茅台', market: 'CN' },
        { ticker: 'NVDA', name: 'NVIDIA', market: 'US' },
        { ticker: 'NVDA', name: 'Duplicate', market: 'US' },
      ] });
      await upload(incoming);
      await panel.getByText('新增 2 只自选股', { exact: true }).waitFor();
      await panel.getByText('跳过 2 个重复标的', { exact: true }).waitFor();
      assert.equal(await page.locator('.watch-item').count(), 1);
      await panel.getByRole('button', { name: '取消', exact: true }).click();
      assert.equal(await page.locator('.watch-item').count(), 1);
      await upload(incoming);
      await panel.getByText('新增 2 只自选股', { exact: true }).waitFor();
      await page.screenshot({ path: `.local/watchlist-backup-${width}.png` });
      const bounds = await panel.evaluate(el => ({ width: el.clientWidth, scrollWidth: el.scrollWidth }));
      assert(bounds.scrollWidth <= bounds.width + 1);
      await panel.getByRole('button', { name: '确认导入', exact: true }).click();
      await panel.getByText('已导入 2 只自选股', { exact: true }).waitFor();
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('stock-dashboard-watchlist')).state);
      assert.equal(saved.selectedTicker, 'AAPL');
      assert.deepEqual(saved.watchlist.map(stock => stock.ticker), ['AAPL', '600519', 'NVDA']);
      assert.equal(saved.watchlist[0].name, 'My Apple');

      await upload(incoming);
      await panel.getByText('所有标的已在自选中', { exact: true }).waitFor();
      assert(await panel.getByRole('button', { name: '确认导入', exact: true }).isDisabled());
      await upload('{broken');
      await panel.getByText('文件不是有效的自选备份', { exact: true }).waitFor();
      assert.equal(await panel.locator('.backup-preview').count(), 0);
      await upload('x'.repeat(2 * 1024 * 1024 + 1));
      await panel.getByText('备份文件不能超过 2 MB', { exact: true }).waitFor();
      assert.equal(await page.locator('.watch-item').count(), 3);
      await page.getByRole('tab', { name: '语言', exact: true }).click();
      await page.getByRole('button', { name: 'English', exact: true }).click();
      await page.getByRole('tab', { name: 'Watchlist backup', exact: true }).click();
      await panel.getByRole('button', { name: 'Export watchlist', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Close settings', exact: true }).click();
      assert.equal(await page.locator('.instrument-title strong').innerText(), 'AAPL');
      await page.reload();
      assert.deepEqual(await page.locator('.watch-name > strong').allTextContents(), ['AAPL', '600519', 'NVDA']);
      assert.deepEqual(errors, []);
      report.push({ width, bounds, errors, roundtrip: true, previewAndCancel: true, invalidFileAtomic: true, persisted: true });
      await page.close();
    }
    fs.writeFileSync('reports/watchlist-backup-check.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
