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
          watchlist: ['AAPL', 'NVDA', 'TSLA'].map(ticker => ({ ticker, name: ticker, market: 'US' })), selectedTicker: 'AAPL',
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
      const tickers = () => page.locator('.watch-name > strong').allTextContents();
      const title = () => page.locator('.instrument-title strong').innerText();
      const open = ticker => page.locator('.watch-select').filter({ hasText: ticker }).click();
      const remove = ticker => page.getByRole('button', { name: `移除 ${ticker}`, exact: true }).click();
      const undo = () => page.getByRole('button', { name: '撤销移除', exact: true }).click();
      await open('NVDA');
      await remove('NVDA');
      assert.equal(await title(), 'NVDA');
      assert.deepEqual(await tickers(), ['AAPL', 'TSLA']);
      await open('TSLA');
      await remove('TSLA');
      await undo();
      assert.equal(await title(), 'TSLA');
      await undo();
      assert.deepEqual(await tickers(), ['AAPL', 'NVDA', 'TSLA']);
      assert.equal(await title(), 'TSLA');
      assert.equal(await page.locator('.watch-undo').count(), 0);
      await page.reload();
      assert.deepEqual(await tickers(), ['AAPL', 'NVDA', 'TSLA']);

      // Re-adding from the open chart must invalidate its old undo receipt.
      await open('NVDA');
      await remove('NVDA');
      await page.getByRole('button', { name: '加入自选', exact: true }).click();
      assert.equal(await page.locator('.watch-undo').count(), 0);
      assert.deepEqual(await tickers(), ['AAPL', 'TSLA', 'NVDA']);
      for (const ticker of await tickers()) { await open(ticker); await remove(ticker); }
      await page.getByText('暂无自选股', { exact: true }).waitFor();
      await page.getByRole('button', { name: '搜索并添加股票', exact: true }).click();
      assert(await page.getByRole('combobox', { name: '搜索股票', exact: true }).evaluate(el => el === document.activeElement));
      await undo();
      assert.deepEqual(await tickers(), ['NVDA']);
      await undo();
      await undo();
      assert.deepEqual(await tickers(), ['AAPL', 'TSLA', 'NVDA']);
      await open('NVDA');
      await remove('NVDA');
      await page.screenshot({ path: `.local/watchlist-undo-${width}.png`, fullPage: true });
      const dimensions = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth }));
      assert(dimensions.scrollWidth <= width + 1);
      await page.getByRole('button', { name: '关闭移除提示', exact: true }).click();
      assert.equal(await page.locator('.watch-undo').count(), 0);
      assert.deepEqual(await tickers(), ['AAPL', 'TSLA']);
      assert.deepEqual(errors, []);
      report.push({ width, dimensions, errors, restoredOrder: ['AAPL', 'TSLA', 'NVDA'] });
      await page.close();
    }
    fs.writeFileSync('reports/watchlist-undo-check.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
