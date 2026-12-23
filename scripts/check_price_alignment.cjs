const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const data = Array.from({ length: 80 }, (_, i) => ({ timestamp: new Date(Date.UTC(2026, 6, i + 1)).toISOString(),
  open: 100 + i / 2, close: 100.25 + i / 2, high: 101 + i / 2, low: 99 + i / 2, volume: 1000 + i }));
(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [];
  try {
    for (const width of [1440, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      const errors = [];
      let generation = 1;
      page.on('pageerror', e => errors.push(e.message));
      await page.addInitScript(() => {
        localStorage.setItem('marketdesk:ai-profiles:v1', JSON.stringify({ activeId: 'fixture', profiles: [{ id: 'fixture', name: 'Fixture', baseUrl: 'https://fixture.example/v1', model: 'fixture', protocol: 'chat', updatedAt: 1 }] }));
        sessionStorage.setItem('marketdesk:ai-keys:v1', JSON.stringify({ fixture: 'controlled-key' }));
      });
      // Expose public chart APIs only in the intercepted development module; production has no debug export.
      await page.route('**/src/terminal/ProfessionalChart.tsx*', async route => {
        const response = await route.fetch(), source = await response.text();
        const instrumented = source.replace('engine.current = current;', 'engine.current = current; window.__alignmentChart = current;');
        assert.notEqual(instrumented, source);
        await route.fulfill({ response, body: instrumented });
      });
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
        let json = { results: [] };
        if (url.pathname.endsWith('/history')) json = { ticker, interval: '1d', price_type: 'ohlc', adjustment: 'none', source: 'Fixture',
          data: generation === 1 ? data : [...data, { ...data.at(-1), timestamp: new Date(Date.parse(data.at(-1).timestamp) + 86400000).toISOString(),
            open: 140, close: 140.25, high: 141, low: 139, volume: 1100 }] };
        else if (url.pathname.endsWith('/quote')) json = { ticker, price: 140, change_percent: 1, volume: 1000 };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/news')) json = { market: 'ALL', items: [], keywords: [], updated_at: new Date().toISOString() };
        else if (url.pathname.endsWith('/hotspots')) json = { market: 'US', indices: [], sectors: [], leaders: [], laggards: [], active: [],
          breadth: { total: 2, advancers: 1, decliners: 1, flat: 0 }, summary: { mode: 'proxy', breadth_ratio: 50 }, updated_at: new Date().toISOString() };
        else if (url.pathname.endsWith('/analyze')) json = { scope: 'chart', ticker: 'AAPL', period: '1mo', interval: '1d', provider: 'Fixture', model: 'fixture',
          analyzed_at: new Date().toISOString(), summary: 'Controlled chart alignment', outlook: '', drivers: [], watch: [], data,
          context: { bar_count: data.length, news_count: 0, indicators: {}, news_sources: [], news: [] },
          annotations: [{ id: 'support', index: 10, timestamp: data[10].timestamp, price: data[10].low, kind: 'support', label: '支撑', detail: 'Fixture support' }],
          trendlines: [{ id: 'trend', kind: 'support', label: '支撑趋势线', detail: 'Fixture rising lows',
            start: { timestamp: data[10].timestamp, price: data[10].low }, end: { timestamp: data[64].timestamp, price: data[64].low } }] };
        await route.fulfill({ json });
      });
      await page.goto(`${process.env.PREVIEW_URL || 'http://127.0.0.1:5173'}/?ticker=AAPL&period=1mo&chart=candles&interval=1d`);
      await page.locator('.professional-chart[data-candle-count="80"]').waitFor();
      await page.getByRole('button', { name: 'AI 分析', exact: true }).click();
      await page.locator('.professional-chart[data-trend-count="1"]').waitFor();
      const observations = [];
      const measure = mode => page.evaluate(mode => {
        const c = window.__alignmentChart, price = 120;
        const expected = c.price.priceToCoordinate(price);
        const overlays = c.extra.filter(item => !item.panel).map(item => ({ name: item.key, error: Math.abs(item.api.priceToCoordinate(price) - expected) }));
        const trends = [...c.trends].map(([name, api]) => ({ name, error: Math.abs(api.priceToCoordinate(price) - expected) }));
        return { mode, overlays, trends, maxErrorPixels: Math.max(...overlays.map(row => row.error), ...trends.map(row => row.error)) };
      }, mode);
      for (const mode of ['normal', 'log', 'percent']) {
        await page.getByRole('combobox', { name: '价格刻度', exact: true }).selectOption(mode);
        await page.waitForTimeout(100);
        const observed = await measure(mode);
        if (!process.env.PRICE_ALIGNMENT_BASELINE) assert(observed.maxErrorPixels < .01, `${mode} overlays must use the candle price coordinates`);
        observations.push(observed);
      }
      if (!process.env.PRICE_ALIGNMENT_BASELINE) {
        await page.evaluate(() => window.__alignmentChart.chart.timeScale().setVisibleLogicalRange({ from: 20.25, to: 55.25 }));
        await page.waitForTimeout(120);
        const verifyReference = async () => {
          const observed = await page.evaluate(() => {
            const c = window.__alignmentChart;
            return { reference: c.percentageLine?.options().price, zero: c.price.priceFormatter().format(110.25),
              formatted: c.price.priceFormatter().format(120), roundTrip: c.price.coordinateToPrice(c.price.priceToCoordinate(117.5)),
              range: c.chart.timeScale().getVisibleLogicalRange() };
          });
          assert.equal(observed.reference, 110.25);
          assert.equal(observed.zero, '0.00%');
          assert.equal(observed.formatted, '8.84%');
          assert(Math.abs(observed.roundTrip - 117.5) < 1e-8, 'Drawing coordinates must still return raw prices');
          assert(Math.abs(observed.range.from - 20.25) < .01, 'Axis formatting must retain the historical view');
          return observed;
        };
        await verifyReference();
        observations.push(await measure('percent-after-pan'));
        generation = 2;
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        await page.locator('.professional-chart[data-candle-count="81"]').waitFor();
        await page.waitForTimeout(120);
        await verifyReference();
        observations.push(await measure('percent-after-refresh'));
        for (const observation of observations) assert(observation.maxErrorPixels < .01);
        await page.getByRole('combobox', { name: '价格刻度', exact: true }).selectOption('normal');
        await page.waitForTimeout(100);
        assert.equal(await page.evaluate(() => window.__alignmentChart.price.priceFormatter().format(120)), '120.00');
        assert.equal(await page.evaluate(() => window.__alignmentChart.percentageLine), null);
      }
      assert.deepEqual(errors, []);
      const observed = { width, observations };
      report.push(observed); console.log(JSON.stringify(observed));
      await page.close();
    }
    fs.writeFileSync(`reports/price-alignment-${process.env.PRICE_ALIGNMENT_BASELINE ? 'before' : 'check'}.json`, JSON.stringify({ controlled: true, report }, null, 2));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
