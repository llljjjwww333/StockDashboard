const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [];
  try {
    for (const width of [1440, 390, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [], subscriptions = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => {
        const stocks = [{ ticker: 'AAPL', name: 'Apple', market: 'US' }, { ticker: 'NVDA', name: 'NVIDIA', market: 'US' },
          { ticker: '600519', name: 'Kweichow Moutai', market: 'CN' }, { ticker: '300059', name: 'East Money', market: 'CN' },
          ...Array.from({ length: 30 }, (_, i) => ({ ticker: `STK${i}`, name: `Stock ${i}`, market: 'US' }))];
        localStorage.setItem('stock-dashboard-watchlist', JSON.stringify({ version: 0, state: { watchlist: stocks, selectedTicker: 'AAPL' } }));
      });
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        const message = JSON.parse(raw);
        subscriptions.push(message);
        if (message.type === 'ping') socket.send('{"type":"pong"}');
        if (message.type === 'subscribe') socket.send(JSON.stringify({ type: 'update', data: {
          ticker: message.data.ticker, price: 100, volume: 1000, change_percent: 1,
          ...(message.data.ticker === '600519' ? { name: '贵州茅台' } : {}),
        } }));
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
        let json = { results: [] };
        if (url.pathname.endsWith('/quote')) json = { ticker, price: 100, volume: 1000, change_percent: 1 };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/history')) json = { ticker, data: [], interval: '1m' };
        else if (url.pathname.endsWith('/news')) json = { market: 'ALL', items: [], keywords: [], updated_at: new Date().toISOString() };
        else if (url.pathname.endsWith('/hotspots')) json = { market: url.searchParams.get('market'), indices: [], sectors: [], leaders: [], laggards: [], active: [], breadth: { total: 0, advancers: 0, decliners: 0, flat: 0 }, summary: {} };
        await route.fulfill({ json });
      });
      await page.goto(process.env.PREVIEW_URL || 'http://127.0.0.1:5175');
      const query = page.getByRole('searchbox', { name: '筛选自选股', exact: true });
      const market = page.getByRole('combobox', { name: '自选市场', exact: true });
      const tickers = () => page.locator('.watch-name > strong').allTextContents();
      const title = () => page.locator('.instrument-title strong').innerText();
      await page.locator('.watch-name small').filter({ hasText: '贵州茅台' }).waitFor();
      const subscribedBefore = subscriptions.filter(message => message.type === 'subscribe').length;
      await query.fill('ａａｐｌ');
      assert.deepEqual(await tickers(), ['AAPL']);
      await query.fill('茅台');
      assert.deepEqual(await tickers(), ['600519']);
      await query.fill('Moutai');
      assert.deepEqual(await tickers(), ['600519']);
      await market.selectOption('US');
      await page.getByText('没有匹配的自选股', { exact: true }).waitFor();
      await query.blur();
      await page.keyboard.press('j');
      assert.equal(await title(), 'AAPL');
      await page.getByRole('button', { name: '清除自选筛选', exact: true }).click();
      await market.selectOption('CN');
      await market.blur();
      assert.deepEqual(await tickers(), ['600519', '300059']);
      assert.equal(subscriptions.filter(message => message.type === 'subscribe').length, subscribedBefore);
      await page.keyboard.press('j');
      assert.equal(await title(), '600519');
      await page.keyboard.press('j');
      assert.equal(await title(), '300059');
      await page.keyboard.press('k');
      assert.equal(await title(), '600519');
      await query.fill('Moutai');
      await page.getByRole('button', { name: '移除 600519', exact: true }).click();
      await page.getByText('没有匹配的自选股', { exact: true }).waitFor();
      await page.getByRole('button', { name: '撤销移除', exact: true }).click();
      assert.deepEqual(await tickers(), ['600519']);
      await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '情报', exact: true }).click();
      assert.equal(await query.inputValue(), 'Moutai');
      assert.equal(await market.inputValue(), 'CN');
      await page.getByRole('button', { name: '清除自选筛选', exact: true }).click();
      await page.locator('.watch-select').filter({ hasText: 'AAPL' }).click();
      await query.blur();
      await page.keyboard.press('k');
      assert.equal(await title(), 'STK29');
      const selectedBounds = await page.locator('.watch-item.active').boundingBox();
      const listBounds = await page.locator('.watch-items').boundingBox();
      assert(selectedBounds.x >= listBounds.x - 1 && selectedBounds.x + selectedBounds.width <= listBounds.x + listBounds.width + 1);
      assert(selectedBounds.y >= listBounds.y - 1 && selectedBounds.y + selectedBounds.height <= listBounds.y + listBounds.height + 1);
      await query.fill('STK2');
      await page.screenshot({ path: `.local/watchlist-filter-${width}.png` });
      await page.evaluate(() => {
        localStorage.setItem('marketdesk:language:v1', 'en');
        dispatchEvent(new StorageEvent('storage', { key: 'marketdesk:language:v1' }));
      });
      await page.getByRole('searchbox', { name: 'Filter watchlist', exact: true }).waitFor();
      assert.equal(await page.getByRole('combobox', { name: 'Watchlist market', exact: true }).inputValue(), 'ALL');
      await page.screenshot({ path: `.local/watchlist-filter-en-${width}.png` });
      const size = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth }));
      assert(size.scrollWidth <= width + 1);
      assert.deepEqual(errors, []);
      report.push({ width, size, errors, visibleNavigation: true, localFilterPreservesSubscriptions: true, undoWhileFiltered: true });
      await page.close();
    }
    fs.writeFileSync('reports/watchlist-filter-check.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
