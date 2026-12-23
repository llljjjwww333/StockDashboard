const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

// Exercise both rendered chart engines with small, controlled price movements.
(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const results = [];
  try {
    for (const fixture of [
      { ticker: '510300', base: 4.092, tick: .001, digits: 3, width: 1440 },
      { ticker: 'PENNY', base: .4092, tick: .0001, digits: 4, width: 390 },
      { ticker: 'AAPL', base: 170.92, tick: .01, digits: 2, width: 1024 },
    ]) {
      const { ticker, base, tick, digits } = fixture;
      const indicatorDigits = Math.max(4, digits + 1);
      const data = Array.from({ length: 80 }, (_, i) => {
        const close = base + (i % 13 - 6) * tick;
        return { timestamp: new Date(Date.UTC(2026, 6, i + 1)).toISOString(),
          open: close, high: close + tick, low: close - tick, close, volume: 1000 + i };
      });
      const page = await browser.newPage({ viewport: { width: fixture.width, height: 1100 } });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => {
        localStorage.setItem('marketdesk:indicators:v1', JSON.stringify({ state: { overlays: ['ma20'], panels: ['macd', 'atr', 'rsi'] }, version: 0 }));
        localStorage.setItem('marketdesk:ai-profiles:v1', JSON.stringify({ activeId: 'fixture', profiles: [
          { id: 'fixture', name: 'Controlled fixture', baseUrl: 'https://fixture.example/v1', model: 'fixture', protocol: 'chat', updatedAt: 1 },
        ] }));
        sessionStorage.setItem('marketdesk:ai-keys:v1', JSON.stringify({ fixture: 'controlled-key' }));
        window.__chartText = [];
        const fillText = CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText = function (...args) {
          window.__chartText.push(String(args[0]));
          if (window.__chartText.length > 10000) window.__chartText.splice(0, 5000);
          return fillText.apply(this, args);
        };
      });
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url());
        let json = { results: [] };
        if (url.pathname.endsWith('/history')) json = { ticker, data, interval: '1d', source: 'CONTROLLED PRECISION', price_type: 'ohlc', adjustment: 'none' };
        else if (url.pathname.endsWith('/quote')) json = { ticker, price: data.at(-1).close, previous_close: base, change_percent: 0,
          volume: 1079, as_of: data.at(-1).timestamp, fetched_at: new Date().toISOString() };
        else if (url.pathname.includes('/market/')) json = { indices: [], sectors: [], leaders: [], laggards: [], active: [], breadth: { total: 0 }, summary: {} };
        else if (url.pathname.endsWith('/news')) json = { items: [], keywords: [] };
        else if (url.pathname.endsWith('/analyze')) {
          const request = route.request().postDataJSON();
          json = { scope: 'chart', ticker, period: request.period, interval: request.interval, provider: 'Fixture', model: 'fixture',
            analyzed_at: new Date().toISOString(), summary: 'Controlled precision fixture', outlook: '', drivers: [], watch: [], data,
            context: { bar_count: data.length, news_count: 0, indicators: {}, news_sources: [], news: [] },
            annotations: [{ id: 'support', index: 70, timestamp: data[70].timestamp, price: data[70].low,
              kind: 'support', label: '支撑', detail: 'Controlled support' }], trendlines: [] };
        }
        await route.fulfill({ json });
      });
      await page.goto(`${process.env.PREVIEW_URL || 'http://127.0.0.1:5173'}/?ticker=${ticker}&period=1mo&chart=line`);
      await page.locator('.indicator-panel[data-indicator="macd"] header').waitFor();
      await page.getByRole('button', { name: 'AI 分析', exact: true }).click();
      await page.locator('.analysis-points button').click();
      const observed = {
        ticker, width: fixture.width,
        ma: await page.locator('.indicator-legend').innerText(),
        macd: await page.locator('.indicator-panel[data-indicator="macd"] header').innerText(),
        atr: await page.locator('.indicator-panel[data-indicator="atr"] header').innerText(),
        rsi: await page.locator('.indicator-panel[data-indicator="rsi"] header').innerText(),
        ai: await page.locator('.analysis-points small').innerText(),
        annotation: await page.locator('.chart-annotation').getAttribute('aria-label'),
        detail: await page.locator('.annotation-detail strong').innerText(),
      };
      const price = data[70].low.toFixed(digits);
      // Selecting the annotation also moves the cursor and indicator readouts to its bar.
      const ma = (data.slice(51, 71).reduce((sum, bar) => sum + bar.close, 0) / 20).toFixed(digits);
      if (!process.env.PRECISION_BASELINE) {
        assert.equal(observed.ma, `MA20 ${ma}`);
        assert.equal(observed.ai, price);
        assert.equal(observed.annotation, `支撑 ${price}`);
        assert(observed.detail.includes(price));
        assert.match(observed.macd, new RegExp(`DIF -?0\\.\\d{${indicatorDigits}}(?:\\s|$)`));
        assert(!/DIF -?0\.0+(?:\s|$)/.test(observed.macd), 'Small MACD must remain distinguishable from zero');
        assert.match(observed.atr, new RegExp(`ATR 0\\.\\d{${indicatorDigits}}(?:\\s|$)`));
        assert.match(observed.rsi, /RSI \d+\.\d{2}(?:\s|$)/);
      }
      await page.getByRole('button', { name: 'K线', exact: true }).click();
      await page.getByRole('combobox', { name: 'K线周期', exact: true }).selectOption('1d');
      await page.locator('.professional-chart[data-pane-count="4"]').waitFor();
      await page.waitForFunction(() => window.__chartText.some(text => text.includes('MACD(')));
      observed.canvas = await page.evaluate(() => window.__chartText.filter(text => /MACD\(|ATR\(|RSI\(/.test(text)).slice(-3));
      if (!process.env.PRECISION_BASELINE) {
        const macd = observed.canvas.find(text => text.includes('MACD('));
        assert.match(macd, new RegExp(`DIF -?0\\.\\d{${indicatorDigits}}(?:\\s|$)`));
        assert(!/DIF -?0\.0+(?:\s|$)/.test(macd));
        assert.match(observed.canvas.find(text => text.includes('ATR(')), new RegExp(`ATR 0\\.\\d{${indicatorDigits}}(?:\\s|$)`));
        assert.match(observed.canvas.find(text => text.includes('RSI(')), /RSI \d+\.\d{2}(?:\s|$)/);
      }
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Chart must fit the viewport');
      await page.locator('.professional-chart').screenshot({ path: `reports/chart-precision-${ticker}.png` });
      assert.deepEqual(errors, []);
      results.push(observed);
      await page.close();
    }
    fs.writeFileSync('reports/chart-precision-browser-check.json', JSON.stringify({ controlled: true, results }, null, 2));
    console.log(JSON.stringify(results, null, 2));
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
