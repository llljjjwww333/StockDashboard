const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const us = { ticker: 'AAPL', name: 'Apple Inc.', market: 'US' };
const cn = { ticker: '600519', name: '贵州茅台', market: 'CN' };
const data = Array.from({ length: 80 }, (_, index) => ({ timestamp: new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
  open: 120 + index * .25, close: 120.25 + index * .25, high: 121 + index * .25, low: 119 + index * .25, volume: 1000 + index }));
const quote = (ticker, price = 140, asOf = '2026-11-04T02:30:00Z') => ({ ticker, price, change_percent: 1, volume: 10000,
  previous_close: 138, as_of: asOf, fetched_at: asOf, source: 'CONTROLLED MARKET SWITCH' });

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [];
  try {
    for (const scenario of [
      { name: 'switch-without-cn-favorites', stocks: [us], selected: us, click: 'A 股', expected: 'SH000001', market: 'CN', width: 1440 },
      { name: 'switch-without-us-favorites', stocks: [cn], selected: cn, click: '美股', expected: 'SPY', market: 'US', width: 390 },
      { name: 'cn-market-link-without-cn-favorites', stocks: [us], selected: us, route: '?market=CN', expected: 'SH000001', market: 'CN', width: 1024 },
      { name: 'switch-in-news-then-return', stocks: [us], selected: us, viaNews: true, click: 'A 股', expected: 'SH000001', market: 'CN', width: 390 },
      { name: 'cn-news-link-then-open-chart', stocks: [us], selected: us, route: '?view=news&market=CN', expected: 'SH000001', market: 'CN', width: 1024 },
      { name: 'switch-in-news-prefers-existing-favorite', stocks: [us, cn], selected: us, viaNews: true, click: 'A 股', expected: '600519', market: 'CN', width: 1440 },
      { name: 'remove-current-favorite', stocks: [cn, us], selected: us, remove: true, expected: 'AAPL', market: 'US', width: 1440 },
      { name: 'remove-final-favorite', stocks: [cn], selected: cn, remove: true, expected: '600519', market: 'CN', width: 390 },
    ]) {
      if (process.env.MARKET_SWITCH_SCENARIO && !scenario.name.includes(process.env.MARKET_SWITCH_SCENARIO)) continue;
      const page = await browser.newPage({ viewport: { width: scenario.width, height: 1000 } });
      const errors = [], subscriptions = [];
      let stream;
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(({ stocks, selected }) => {
        localStorage.setItem('stock-dashboard-watchlist', JSON.stringify({ state: { watchlist: stocks, selectedTicker: selected.ticker }, version: 0 }));
        localStorage.setItem('marketdesk:ai-profiles:v1', JSON.stringify({ activeId: 'fixture', profiles: [
          { id: 'fixture', name: 'Controlled fixture', baseUrl: 'https://fixture.example/v1', model: 'fixture', protocol: 'chat', updatedAt: 1 },
        ] }));
        sessionStorage.setItem('marketdesk:ai-keys:v1', JSON.stringify({ fixture: 'controlled-key' }));
      }, scenario);
      await page.routeWebSocket('**/ws/stock-updates', socket => {
        stream = socket;
        socket.onMessage(raw => {
          const message = JSON.parse(raw);
          subscriptions.push(message);
          if (message.type === 'ping') socket.send('{"type":"pong"}');
        });
      });
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url());
        const ticker = url.pathname.split('/')[4];
        let json = { results: [] };
        if (url.pathname.endsWith('/history')) json = { ticker, data, interval: url.searchParams.get('interval'), source: 'CONTROLLED MARKET SWITCH', price_type: 'ohlc', adjustment: 'none' };
        else if (url.pathname.endsWith('/quote')) json = quote(ticker);
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.includes('/market/')) json = { market: url.searchParams.get('market'), indices: [], sectors: [], leaders: [], laggards: [], active: [],
          breadth: { total: 2, advancers: 1, decliners: 1, flat: 0 }, summary: { mode: 'proxy', breadth_ratio: 50 }, updated_at: new Date().toISOString() };
        else if (url.pathname.endsWith('/news')) json = { market: 'ALL', items: [], keywords: [], updated_at: new Date().toISOString() };
        else if (url.pathname.endsWith('/analyze')) {
          const request = route.request().postDataJSON();
          json = { scope: 'chart', ticker: request.ticker, period: request.period, interval: request.interval, provider: 'Fixture', model: 'fixture',
            analyzed_at: new Date().toISOString(), summary: 'Controlled market-switch analysis', outlook: '', drivers: [], watch: [], data,
            context: { bar_count: data.length, news_count: 0, indicators: {}, news_sources: [], news: [] },
            annotations: [{ id: 'support', index: 10, timestamp: data[10].timestamp, price: data[10].low, kind: 'support', label: '支撑', detail: 'Controlled support' }], trendlines: [] };
        }
        await route.fulfill({ json });
      });
      await page.clock.install({ time: new Date('2026-11-04T02:30:00Z') });
      const route = scenario.route || `?ticker=${scenario.selected.ticker}&period=1mo&chart=candles&interval=1d`;
      await page.goto(`${process.env.PREVIEW_URL || 'http://127.0.0.1:5173'}/${route}`);
      const newsRoute = scenario.route?.includes('view=news');
      if (newsRoute) await page.locator('.news-page').waitFor();
      else await page.locator('.chart-readout strong').first().waitFor();
      let camera;
      if (scenario.viaNews) await page.getByRole('button', { name: '情报', exact: true }).click();
      if (scenario.click) {
        await page.locator('.market-context').getByRole('button', { name: scenario.click, exact: true }).click();
      }
      if (scenario.viaNews || newsRoute) await page.getByRole('button', { name: '研究台', exact: true }).click();
      if (scenario.remove) {
        await page.getByRole('button', { name: 'AI 分析', exact: true }).click();
        await page.locator('.analysis-summary').waitFor();
        const canvas = page.locator('.professional-canvas');
        const bounds = await canvas.boundingBox();
        await page.mouse.move(bounds.x + bounds.width * .5, bounds.y + 100);
        await page.mouse.wheel(0, -300);
        await page.clock.runFor(300);
        camera = await page.locator('.professional-chart').getAttribute('data-visible-from');
        stream.send(JSON.stringify({ type: 'update', data: quote(scenario.selected.ticker, 152, '2026-11-04T02:31:00Z') }));
        await page.waitForFunction(() => document.querySelector('.hero-quote > strong')?.textContent?.includes('152'));
        await page.getByRole('button', { name: `移除 ${scenario.selected.ticker}`, exact: true }).click();
      }
      await page.clock.runFor(150);
      const observed = { name: scenario.name, ticker: await page.locator('.instrument-title strong').count() ? await page.locator('.instrument-title strong').innerText() : null,
        market: await page.locator('.market-context button[aria-pressed="true"]').innerText(),
        route: new URL(page.url()).search, favorites: await page.locator('.watch-item').count() };
      if (scenario.remove) Object.assign(observed, {
        analysisRetained: await page.locator('.analysis-summary').count() === 1,
        cameraRetained: await page.locator('.professional-chart').count() > 0 && await page.locator('.professional-chart').getAttribute('data-visible-from') === camera,
        quote: await page.locator('.hero-quote > strong').count() ? await page.locator('.hero-quote > strong').innerText() : null,
      });
      if (!process.env.MARKET_SWITCH_BASELINE) {
        assert.equal(observed.ticker, scenario.expected);
        assert.equal(observed.market, scenario.market === 'CN' ? 'A 股' : '美股');
        assert.equal(new URL(page.url()).searchParams.get('market'), scenario.market);
        assert.equal(new URL(page.url()).searchParams.get('ticker'), scenario.expected);
        if (scenario.remove) {
          assert(observed.analysisRetained);
          assert(observed.cameraRetained);
          assert(observed.quote.includes('152'));
        }
        assert.equal(observed.favorites, scenario.stocks.length - Number(Boolean(scenario.remove)), 'Preview must not add favorites');
        if (await page.getByRole('button', { name: '加入自选', exact: true }).count()) await page.getByRole('button', { name: '加入自选', exact: true }).click();
        await page.locator('.watch-item.active').filter({ hasText: scenario.expected }).waitFor();
        assert.equal(await page.locator('.instrument-title strong').innerText(), scenario.expected);
        assert(subscriptions.some(message => message.type === 'subscribe' && message.data.ticker === scenario.expected));
      }
      assert.deepEqual(errors, []);
      report.push(observed);
      await page.close();
    }
    fs.writeFileSync('reports/market-switch-browser-check.json', JSON.stringify({ controlled: true, report }, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
