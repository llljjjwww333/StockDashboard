const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const entry = html => html.match(/src="(\/assets\/index-[^"]+\.js)"/)?.[1];
(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
      if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
    }));
    await page.route('**/api/v1/**', async route => {
      const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
      let json = { results: [] };
      if (url.pathname.endsWith('/history')) json = { ticker, interval: '1d', price_type: 'ohlc', source: 'Fixture', data: Array.from({ length: 80 }, (_, i) => ({
        timestamp: new Date(Date.UTC(2026, 6, i + 1)).toISOString(), open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i, volume: 1000 })) };
      else if (url.pathname.endsWith('/quote')) json = { ticker, price: 180, change_percent: 1, volume: 1000 };
      else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
      else if (url.pathname.endsWith('/news')) json = { market: 'ALL', items: [], keywords: [], updated_at: new Date().toISOString() };
      else if (url.pathname.endsWith('/hotspots')) json = { market: 'US', indices: [], sectors: [], leaders: [], laggards: [], active: [],
        breadth: { total: 2, advancers: 1, decliners: 1, flat: 0 }, summary: { mode: 'proxy', breadth_ratio: 50 }, updated_at: new Date().toISOString() };
      await route.fulfill({ json });
    });
    const response = await page.goto('http://127.0.0.1:5175/?ticker=AAPL&period=3mo&chart=line');
    const oldEntry = entry(await response.text());
    await page.locator('.market-chart svg').first().waitFor();
    console.log(JSON.stringify({ ready: true, oldEntry }));
    let newEntry;
    for (let i = 0; i < 120; i++) {
      const html = await page.request.get('http://127.0.0.1:5175/');
      newEntry = entry(await html.text());
      if (newEntry && newEntry !== oldEntry) break;
      await page.waitForTimeout(500);
    }
    assert(newEntry && newEntry !== oldEntry, 'Waiting for the verified staged build to be published');
    await page.getByRole('group', { name: '图表类型', exact: true }).getByRole('button', { name: 'K线', exact: true }).click();
    await page.locator('.professional-chart[data-candle-count="80"]').waitFor();
    assert.equal(await page.evaluate(() => new URL(document.querySelector('script[type="module"]').src).pathname), oldEntry,
      'The already-open page must keep working without a forced reload');
    assert.deepEqual(errors, []);
    const result = { checked_at: new Date().toISOString(), controlled_market_data: true, real_asset_delivery: true,
      oldEntry, newEntry, oldPageChartLoadedAfterUpdate: true, forcedReload: false, errors };
    fs.writeFileSync('reports/open-chart-update-check.json', JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
