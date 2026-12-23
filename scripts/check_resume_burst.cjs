const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [];
  try {
    for (const width of [1440, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      const requests = [], errors = [];
      let generation = 1;
      const mainPath = '/stocks/600519/history?period=1d&interval=1m&candles=true';
      page.on('pageerror', e => errors.push(e.message));
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
        const path = url.pathname.replace('/api/v1', '') + url.search;
        requests.push({ path, generation });
        let json = { results: [] };
        if (url.pathname.endsWith('/history')) json = { ticker, interval: url.searchParams.get('interval'), price_type: 'ohlc', source: 'Fixture', adjustment: 'none',
          data: Array.from({ length: generation === 1 ? 80 : 81 }, (_, i) => ({ timestamp: new Date(Date.UTC(2026, 10, 6, 1, 30 + i)).toISOString(),
            open: 100 + i / 10, close: 100.1 + i / 10, high: 101 + i / 10, low: 99 + i / 10, volume: 1000 })) };
        else if (url.pathname.endsWith('/quote')) json = { ticker, price: 108, change_percent: 1, volume: 1000 };
        else if (url.pathname.endsWith('/tags')) json = { industry: '白酒', boards: ['融资融券'], source: 'Fixture' };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/hotspots')) json = { market: url.searchParams.get('market'), indices: [], sectors: [], leaders: [], laggards: [], active: [],
          breadth: { total: 2, advancers: 1, decliners: 1, flat: 0 }, summary: { mode: 'full_market', breadth_ratio: 50 }, updated_at: new Date().toISOString() };
        else if (url.pathname.endsWith('/news')) json = { market: 'ALL', keywords: [], items: [], updated_at: new Date().toISOString() };
        await route.fulfill({ json });
      });
      await page.clock.install({ time: new Date('2026-11-06T02:00:00Z') });
      await page.goto(`${process.env.PREVIEW_URL || 'http://127.0.0.1:5173'}/?ticker=600519&period=1d&chart=candles&interval=1m`);
      const chart = page.locator('.professional-chart');
      await page.locator('.professional-chart[data-candle-count="80"]').waitFor();
      await page.clock.runFor(100);
      const initial = requests.filter(r => r.path === mainPath).length;
      const bounds = await page.locator('.professional-canvas').boundingBox();
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 100);
      await page.mouse.wheel(0, -300);
      await page.clock.runFor(200);
      await page.mouse.move(bounds.x + bounds.width * .5, bounds.y + 100);
      await page.mouse.down();
      await page.mouse.move(bounds.x + bounds.width * .8, bounds.y + 100, { steps: 5 });
      await page.mouse.up();
      await page.clock.runFor(200);
      const camera = await chart.getAttribute('data-visible-from');
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      generation = 2;
      await page.clock.setFixedTime(new Date('2026-11-06T02:10:00Z'));
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('online'));
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      });
      for (let frame = 0; frame < 3; frame++) { await page.clock.runFor(100); await page.waitForTimeout(20); }
      const delta = requests.filter(r => r.path === mainPath).length - initial;
      const observed = { width, historyRequestsForOneRestore: delta, candles: Number(await chart.getAttribute('data-candle-count')),
        cameraRetained: await chart.getAttribute('data-visible-from') === camera };
      if (!process.env.RESUME_BURST_BASELINE) assert.equal(delta, 1, 'One restore must start one fresh history request');
      assert.equal(observed.candles, 81);
      assert(observed.cameraRetained);
      if (!process.env.RESUME_BURST_BASELINE) {
        const count = () => requests.filter(r => r.path === mainPath).length;
        const quoteCalls = requests.filter(r => r.generation === 2 && r.path === '/stocks/600519/quote').length;
        assert.equal(quoteCalls, 1, 'The active quote should also refresh only once');
        await page.evaluate(() => {
          window.dispatchEvent(new Event('online'));
          window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
        });
        await page.clock.runFor(50);
        await page.waitForTimeout(30);
        assert.equal(count(), initial + 1, 'A duplicate signal after completion must not start a second request');
        await page.evaluate(() => {
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
          document.dispatchEvent(new Event('visibilitychange'));
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await page.clock.runFor(50);
        // Network delivery uses real time; keep the virtual clock inside the 500ms event window.
        for (let attempt = 0; count() < initial + 2 && attempt < 30; attempt++) await page.waitForTimeout(10);
        assert.equal(count(), initial + 2, 'A genuine new activation must refresh even within 500ms');
        await page.clock.runFor(5500);
        for (let attempt = 0; count() < initial + 3 && attempt < 30; attempt++) await page.waitForTimeout(10);
        assert(count() >= initial + 3, 'Coalescing must preserve scheduled live refreshes');
        Object.assign(observed, { quoteRequestsForOneRestore: quoteCalls, duplicateAfterCompletionIgnored: true,
          rapidSecondActivationRefreshed: true, scheduledRefreshContinues: true });
      }
      assert.deepEqual(errors, []);
      report.push(observed);
      console.log(JSON.stringify(observed));
      await page.close();
    }
    fs.writeFileSync(`reports/resume-burst-${process.env.RESUME_BURST_BASELINE ? 'before' : 'check'}.json`, JSON.stringify({ controlled: true,
      preview_url: process.env.PREVIEW_URL || 'http://127.0.0.1:5173', checked_at: new Date().toISOString(), report }, null, 2));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
