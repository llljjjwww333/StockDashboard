const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const stocks = Array.from({ length: 100 }, (_, i) => ({ ticker: String(600519 + i), name: `样本 ${i + 1}`, market: 'CN' }));
const start = Date.parse('2026-11-06T02:30:00Z');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [];
  try {
    for (const width of [1440, 390, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [], calls = [];
      const baseline = process.env.VISIBLE_TAGS_BASELINE === '1';
      let generation = 1, dataTime = start;
      page.on('pageerror', error => errors.push(error.message));
      if (baseline) await page.route('**/src/terminal/StockTags.tsx*', async route => {
        const response = await route.fetch();
        const source = await response.text();
        const body = source.replace(/variant\s*!==\s*['"]watch['"]\s*\|\|\s*inView/, 'true');
        assert.notEqual(body, source, 'Expected the development module visibility guard');
        await route.fulfill({ response, body });
      });
      await page.addInitScript(stocks => localStorage.setItem('stock-dashboard-watchlist', JSON.stringify({ version: 0,
        state: { watchlist: stocks, selectedTicker: stocks[0].ticker } })), stocks);
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
        let json = { results: [] };
        if (url.pathname.endsWith('/tags')) {
          calls.push(ticker);
          json = { industry: `${generation === 1 ? '行业' : '更新行业'} ${ticker}`, boards: ['概念'], source: 'Fixture', updated_at: new Date(dataTime).toISOString() };
        } else if (url.pathname.endsWith('/quote')) json = { ticker, price: 100, volume: 1000, change_percent: 1 };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/history')) json = { ticker, data: [], interval: '1m' };
        else if (url.pathname.endsWith('/news')) json = { market: 'ALL', items: [], keywords: [], updated_at: new Date(dataTime).toISOString() };
        await route.fulfill({ json });
      });
      await page.clock.install({ time: new Date(start) });
      await page.goto(process.env.PREVIEW_URL || 'http://127.0.0.1:5175');
      await page.locator('.stock-tags.detail').getByText('行业 600519', { exact: true }).waitFor();
      if (baseline) {
        await page.waitForFunction(count => document.querySelectorAll('.stock-tags.watch .stock-tag.industry').length === count, stocks.length);
        assert.equal(calls.length, stocks.length);
        report.push({ width, stocks: stocks.length, initialTagRequests: calls.length, errors });
        await page.close();
        continue;
      }
      await page.waitForTimeout(150);
      const initial = [...new Set(calls)];
      assert(initial.length > 1 && initial.length < 15, `Initial requests: ${initial.length}`);
      assert.equal(calls.length, initial.length, 'Visible watch entry and detail share one request');
      const tracked = initial.find(ticker => ticker !== '600519');
      assert(tracked);
      const count = ticker => calls.filter(value => value === ticker).length;
      const list = page.locator('.watch-items');
      const last = stocks.at(-1).ticker;
      await list.evaluate(el => { el.scrollLeft = el.scrollWidth; el.scrollTop = el.scrollHeight; });
      await page.locator('.watch-item').last().getByText(`行业 ${last}`, { exact: true }).waitFor();
      const beforeExpiry = count(tracked);
      generation = 2; dataTime = start + 6 * 3600000 + 60000;
      await page.clock.setFixedTime(new Date(dataTime));
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange'));
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange'));
      });
      await page.locator('.watch-item').last().getByText(`更新行业 ${last}`, { exact: true }).waitFor();
      assert.equal(count(tracked), beforeExpiry, 'Offscreen entries do not refresh on resume');
      await list.evaluate(el => { el.scrollLeft = 0; el.scrollTop = 0; });
      await page.locator('.watch-item').filter({ hasText: tracked }).getByText(`更新行业 ${tracked}`, { exact: true }).waitFor();
      assert.equal(count(tracked), beforeExpiry + 1);
      const beforeReturn = calls.length;
      await list.evaluate(el => { el.scrollLeft = el.scrollWidth; el.scrollTop = el.scrollHeight; });
      await page.locator('.watch-item').last().getByText(`更新行业 ${last}`, { exact: true }).waitFor();
      await page.waitForTimeout(100);
      assert.equal(calls.length, beforeReturn, 'Returning to visible entries reuses fresh memberships');
      assert.deepEqual(errors, []);
      report.push({ width, stocks: stocks.length, initialTagRequests: initial.length, totalTagRequests: calls.length, errors,
        offscreenRefreshPaused: true, refreshOnReveal: true, freshReturnReusesCache: true });
      await page.close();
    }
    fs.writeFileSync(`reports/visible-tags-${process.env.VISIBLE_TAGS_BASELINE === '1' ? 'before' : 'check'}.json`, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
