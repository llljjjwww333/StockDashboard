const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [];
  try {
    for (const scenario of [{ mode: 'corrupt', width: 1440 }, { mode: 'shape', width: 320 }, { mode: 'write', width: 1440 }, { mode: 'write', width: 320 }, { mode: 'json', width: 1440 }, { mode: 'read', width: 320 }]) {
      const { mode, width } = scenario;
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(({ mode }) => {
        const key = 'stock-dashboard-watchlist';
        if (!localStorage.getItem(key)) {
          const watchlist = mode === 'corrupt' ? [null, { ticker: ' aapl ', name: 'Apple', market: 'CN', price: 999 },
            { ticker: 'AAPL', name: 'Duplicate', market: 'US' }, { ticker: '600519', name: '茅台', market: 'US' }, { ticker: '../bad' }]
            : mode === 'shape' ? null : [{ ticker: 'AAPL', name: 'Apple', market: 'US' }, { ticker: 'NVDA', name: 'NVIDIA', market: 'US' }];
          localStorage.setItem(key, mode === 'json' ? '{broken' : JSON.stringify({ version: 0, state: { watchlist, selectedTicker: 'missing', selectStock: 'invalid-action' } }));
        }
        window.__watchlistStorageBlocked = true;
        const read = Storage.prototype.getItem, write = Storage.prototype.setItem;
        Storage.prototype.getItem = function(name) {
          if (mode === 'read' && name === key) throw new Error('Controlled read failure');
          return read.call(this, name);
        };
        Storage.prototype.setItem = function(name, value) {
          if (mode === 'write' && name === key && window.__watchlistStorageBlocked) throw new Error('Controlled quota failure');
          return write.call(this, name, value);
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
        await route.fulfill({ json });
      });
      await page.goto(process.env.PREVIEW_URL || 'http://127.0.0.1:5175');
      const tickers = () => page.locator('.watch-name > strong').allTextContents();
      await page.locator('.instrument-title').waitFor();
      if (mode === 'corrupt') {
        assert.deepEqual(await tickers(), ['AAPL', '600519']);
        await page.locator('.watch-select').filter({ hasText: '600519' }).click();
        assert.equal(await page.locator('.market-context button[aria-pressed="true"]').innerText(), 'A 股');
        await page.getByRole('button', { name: '移除 600519', exact: true }).click();
        await page.getByRole('button', { name: '撤销移除', exact: true }).click();
        const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('stock-dashboard-watchlist')).state);
        assert.deepEqual(Object.keys(saved).sort(), ['selectedTicker', 'watchlist']);
        assert.deepEqual(Object.keys(saved.watchlist[0]).sort(), ['market', 'name', 'ticker']);
      } else if (mode === 'write') {
        await page.getByRole('button', { name: '移除 AAPL', exact: true }).click();
        await page.getByText('自选更改暂未保存，刷新前可导出备份。', { exact: true }).waitFor();
        assert.deepEqual(await tickers(), ['NVDA']);
        assert.equal(await page.locator('.instrument-title strong').innerText(), 'AAPL');
        await page.getByRole('button', { name: '撤销移除', exact: true }).click();
        assert.deepEqual(await tickers(), ['AAPL', 'NVDA']);
        await page.getByRole('button', { name: '移除 AAPL', exact: true }).click();
        await page.locator('.watch-storage-notice').getByRole('button', { name: '自选备份', exact: true }).click();
        const panel = page.getByRole('tabpanel', { name: '自选备份', exact: true });
        await panel.waitFor();
        const downloadPromise = page.waitForEvent('download');
        await panel.getByRole('button', { name: '导出自选', exact: true }).click();
        const download = await downloadPromise;
        const backup = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
        assert.deepEqual(backup.stocks.map(stock => stock.ticker), ['NVDA']);
        await page.getByRole('button', { name: '关闭设置', exact: true }).click();
        await page.screenshot({ path: `.local/watchlist-storage-${width}.png` });
        await page.evaluate(() => { window.__watchlistStorageBlocked = false; });
        await page.getByRole('button', { name: '撤销移除', exact: true }).click();
        assert.equal(await page.locator('.watch-storage-notice').count(), 0);
        await page.reload();
        assert.deepEqual(await tickers(), ['AAPL', 'NVDA']);
      } else {
        assert.equal((await tickers()).length, 5);
        if (mode !== 'shape') {
          await page.getByText('无法读取保存的自选，可在此导入备份。', { exact: true }).waitFor();
          await page.locator('.watch-storage-notice').getByRole('button', { name: '自选备份', exact: true }).click();
          await page.getByRole('tabpanel', { name: '自选备份', exact: true }).waitFor();
        }
      }
      assert.deepEqual(errors, []);
      report.push({ ...scenario, errors, appUsable: true });
      await page.close();
    }
    fs.writeFileSync('reports/watchlist-storage-check.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
