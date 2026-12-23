const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [];
  try {
    for (const fixture of [
      { ticker: '600519', base: 100, step: 1, digits: 2, width: 1440, utcHour: 2, zone: '+08:00', barHour: '00:00:00' },
      { ticker: '510300', base: 4.092, step: .001, digits: 3, width: 390, utcHour: 2, zone: '+08:00', barHour: '00:00:00' },
      { ticker: 'AAPL', base: 100, step: 1, digits: 2, width: 1024, utcHour: 15, zone: '-05:00', barHour: '09:30:00' },
    ]) {
      if (process.env.DAILY_TICKER && process.env.DAILY_TICKER !== fixture.ticker) continue;
      const { ticker, base, step, digits, utcHour } = fixture;
      const page = await browser.newPage({ viewport: { width: fixture.width, height: 1000 } });
      const errors = [], analysisRequests = [];
      let stream, historyCalls = 0, failQuotes = false;
      const stamp = second => new Date(Date.UTC(2026, 10, 4, utcHour, 30, second)).toISOString();
      let currentQuote = { ticker, price: base, open_price: base, high_price: base + 2 * step, low_price: base - step, volume: 1000,
        previous_close: base, change_percent: 0, as_of: stamp(0), fetched_at: stamp(0), source: 'Controlled daily quote' };
      const data = Array.from({ length: 80 }, (_, index) => ({ timestamp: `${new Date(Date.UTC(2026, 10, 4 - 79 + index)).toISOString().slice(0, 10)}T${fixture.barHour}${fixture.zone}`,
        open: base, high: base + 2 * step, low: base - step, close: base, volume: 1000 }));
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => {
        localStorage.setItem('marketdesk:ai-profiles:v1', JSON.stringify({ activeId: 'fixture', profiles: [
          { id: 'fixture', name: 'Controlled fixture', baseUrl: 'https://fixture.example/v1', model: 'fixture', protocol: 'chat', updatedAt: 1 },
        ] }));
        sessionStorage.setItem('marketdesk:ai-keys:v1', JSON.stringify({ fixture: 'controlled-key' }));
        window.__dailyText = [];
        const original = CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText = function (...args) {
          window.__dailyText.push(String(args[0]));
          if (window.__dailyText.length > 10000) window.__dailyText.splice(0, 5000);
          return original.apply(this, args);
        };
      });
      await page.routeWebSocket('**/ws/stock-updates', socket => {
        stream = socket;
        socket.onMessage(raw => { if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}'); });
      });
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url());
        let json = { results: [] };
        if (url.pathname.endsWith('/history')) {
          if (url.searchParams.get('period') === '1mo') historyCalls++;
          json = { ticker, data, interval: '1d', price_type: 'ohlc', adjustment: 'none', source: 'Controlled daily history', fetched_at: stamp(0) };
        } else if (url.pathname.endsWith('/quote')) {
          if (failQuotes) return route.fulfill({ status: 503, json: { detail: 'Controlled outage' } });
          json = { ...currentQuote, ticker: url.pathname.split('/')[4] };
        } else if (url.pathname.includes('/market/')) json = { market: 'CN', indices: [], leaders: [], laggards: [], active: [], sectors: [],
          breadth: { advancers: 1, decliners: 1, flat: 0, total: 2 }, summary: { mode: 'proxy', breadth_ratio: 50 }, updated_at: stamp(0) };
        else if (url.pathname.endsWith('/news')) json = { market: 'ALL', items: [], keywords: [], updated_at: stamp(0) };
        else if (url.pathname.endsWith('/analyze')) {
          const request = route.request().postDataJSON();
          analysisRequests.push(request);
          json = { scope: 'chart', ticker, period: request.period, interval: request.interval, provider: 'Fixture', model: 'fixture',
            analyzed_at: stamp(80), summary: 'Controlled live-daily analysis', outlook: '', drivers: [], watch: [], annotations: [], trendlines: [],
            data: request.chart_history.data, context: { bar_count: data.length, news_count: 0, indicators: {}, news_sources: [], news: [] } };
        }
        await route.fulfill({ json });
      });
      await page.clock.install({ time: new Date(stamp(0)) });
      await page.goto(`${process.env.PREVIEW_URL || 'http://127.0.0.1:5173'}/?ticker=${ticker}&period=1mo&chart=candles&interval=1d`);
      const chart = page.locator('.professional-chart');
      await page.locator('.professional-chart[data-candle-count="80"]').waitFor();
      const readout = () => page.locator('.chart-readout strong').first();
      const push = async (multiple, volume, second) => {
        currentQuote = { ...currentQuote, price: base + multiple * step, high_price: base + (multiple + 1) * step,
          low_price: base - (multiple - 1) * step, volume, as_of: stamp(second), fetched_at: stamp(second) };
        await page.clock.setFixedTime(new Date(stamp(second)));
        stream.send(JSON.stringify({ type: 'update', data: currentQuote }));
        await page.locator('.hero-quote > strong').filter({ hasText: currentQuote.price.toFixed(digits) }).waitFor();
      };
      const callsBefore = historyCalls;
      await push(3, 1500, 3);
      assert.equal(await readout().innerText(), currentQuote.price.toFixed(digits));
      await page.waitForFunction(price => window.__dailyText.includes(price), currentQuote.price.toFixed(digits));
      const stats = await chart.locator('.chart-readout dl > div').evaluateAll(nodes => Object.fromEntries(nodes.map(node => [node.querySelector('dt').textContent, node.querySelector('dd').textContent])));
      assert.equal(stats['高'], currentQuote.high_price.toFixed(digits));
      assert.equal(stats['低'], currentQuote.low_price.toFixed(digits));
      assert.equal(stats['量'], '1500');
      assert.equal(historyCalls, callsBefore, 'Quote updates must not fetch another full history');
      const bounds = await page.locator('.professional-canvas').boundingBox();
      await page.mouse.move(bounds.x + bounds.width * .5, bounds.y + 100);
      await page.mouse.wheel(0, -350);
      await page.clock.runFor(200);
      await page.mouse.down();
      await page.mouse.move(bounds.x + bounds.width * .8, bounds.y + 100, { steps: 5 });
      await page.mouse.up();
      await page.clock.runFor(200);
      const camera = await chart.getAttribute('data-visible-from');
      await push(4, 1800, 6);
      assert.equal(await chart.getAttribute('data-visible-from'), camera);
      await page.getByRole('button', { name: '回到最新', exact: true }).click();
      await page.clock.runFor(100);
      await page.waitForFunction(() => document.querySelector('.professional-chart')?.getAttribute('data-active-index') === '79');
      await push(5, 2000, 9);
      assert.equal(await readout().innerText(), currentQuote.price.toFixed(digits));
      await page.clock.runFor(61000);
      await page.waitForFunction(() => document.querySelector('.professional-chart')?.getAttribute('data-candle-count') === '80');
      const afterRefresh = await readout().innerText();
      if (afterRefresh !== currentQuote.price.toFixed(digits)) {
        await page.screenshot({ path: '.local/live-daily-refresh-failure.png', fullPage: true });
        console.log(JSON.stringify({ ticker, currentQuote, afterRefresh, active: await chart.getAttribute('data-active-index'),
          readout: await page.locator('.chart-readout').innerText(), meta: await page.locator('.chart-meta-row').innerText(),
          canvasText: await page.evaluate(() => window.__dailyText.slice(-35)) }));
      }
      assert.equal(afterRefresh, currentQuote.price.toFixed(digits), 'Cached history must not erase a newer observed candle');
      failQuotes = true;
      stream.send(JSON.stringify({ type: 'error', data: { ticker } }));
      await page.clock.runFor(20);
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await page.locator('.chart-heading .quote-tag').filter({ hasText: '缓存' }).waitFor();
      assert.equal(await readout().innerText(), currentQuote.price.toFixed(digits));
      failQuotes = false;
      await push(6, 2500, 80);
      assert.equal(await readout().innerText(), currentQuote.price.toFixed(digits));
      await page.waitForFunction(() => window.__dailyText.some(text => text.includes('成交量') && text.includes('2500')));
      await page.getByRole('button', { name: '折线', exact: true }).click();
      await page.locator('.price-svg').waitFor();
      assert.equal(await readout().innerText(), currentQuote.price.toFixed(digits));
      await page.getByRole('button', { name: 'AI 分析', exact: true }).click();
      await page.locator('.analysis-summary').waitFor();
      const snapshot = analysisRequests.at(-1).chart_history;
      assert.equal(snapshot.data.at(-1).close, currentQuote.price);
      assert.equal(snapshot.data.at(-1).high, currentQuote.high_price);
      assert.equal(snapshot.data.at(-1).volume, 2500);
      assert(Math.abs(snapshot.indicators.ma20 - (base + 6 * step / 20)) < 1e-10);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(errors, []);
      report.push({ ticker, width: fixture.width, immediateCandleAndVolume: true, extraHistoryRequestsForQuotes: 0,
        historicalViewPreserved: true, cachedHistoryAndQuoteOutageDoNotRewind: true, bothChartTypes: true, analysisUsesDisplayedValues: true });
      await page.close();
    }
    fs.writeFileSync('reports/live-daily-browser-check.json', JSON.stringify({ controlled: true, report }, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
