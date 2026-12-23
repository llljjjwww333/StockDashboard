const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const bars = Array.from({ length: 80 }, (_, index) => ({ timestamp: new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
  open: 120 + index / 4, high: 121 + index / 4, low: 119 + index / 4, close: 120.25 + index / 4, volume: 1000 + index }));
const nextBar = { ...bars.at(-1), timestamp: new Date(Date.parse(bars.at(-1).timestamp) + 86400000).toISOString(), close: 140.5 };

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const releases = [], report = [];
  try {
    for (const scenario of ['pending-visibility-restore', 'pending-phase-change-restore', 'persisted-page-restore']) {
      const page = await browser.newPage({ viewport: { width: scenario.startsWith('pending') ? 1440 : 390, height: 1000 } });
      const errors = [];
      let calls = 0, sockets = 0, generation = 1, release, pending;
      page.on('pageerror', error => errors.push(error.message));
      await page.routeWebSocket('**/ws/stock-updates', socket => {
        sockets++;
        socket.onMessage(raw => { if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}'); });
      });
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
        let json;
        if (url.pathname.endsWith('/history')) {
          const main = url.searchParams.get('period') === '1mo';
          if (main) calls++;
          const data = generation === 1 ? bars : [...bars, nextBar];
          if (main && pending) await pending;
          json = { ticker, data, interval: '1d', source: 'CONTROLLED RESUME', price_type: 'ohlc', adjustment: 'none' };
        } else if (url.pathname.endsWith('/quote')) json = { ticker, price: 140, volume: 1000, change_percent: 1,
          source: 'CONTROLLED RESUME', as_of: '2026-11-04T02:30:00Z', fetched_at: '2026-11-04T02:30:00Z' };
        else if (url.pathname.includes('/market/')) json = { market: 'CN', indices: [], leaders: [], laggards: [], active: [], sectors: [],
          summary: { mode: 'proxy', breadth_ratio: 50 }, breadth: { advancers: 1, decliners: 1, flat: 0, total: 2 }, updated_at: new Date().toISOString() };
        else if (url.pathname.endsWith('/news')) json = { market: 'ALL', items: [], keywords: [], updated_at: new Date().toISOString() };
        else json = { results: [] };
        try { await route.fulfill({ json }); } catch { /* A canceled test request can no longer be fulfilled. */ }
      });
      await page.clock.install({ time: new Date('2026-11-04T02:30:00Z') });
      await page.goto(`${process.env.PREVIEW_URL || 'http://127.0.0.1:5173'}/?ticker=SH000001&period=1mo&chart=candles&interval=1d`);
      const chart = page.locator('.professional-chart');
      await page.locator('.professional-chart[data-candle-count="80"]').waitFor();
      const bounds = await page.locator('.professional-canvas').boundingBox();
      await page.mouse.move(bounds.x + bounds.width * .5, bounds.y + 100);
      await page.mouse.wheel(0, -350);
      await page.clock.runFor(200);
      await page.mouse.move(bounds.x + bounds.width * .5, bounds.y + 100);
      await page.mouse.down();
      await page.mouse.move(bounds.x + bounds.width * .8, bounds.y + 100, { steps: 5 });
      await page.mouse.up();
      await page.clock.runFor(200);
      const camera = await chart.getAttribute('data-visible-from');
      if (scenario.startsWith('pending')) {
        pending = new Promise(resolve => { release = resolve; releases.push(resolve); });
        await page.clock.runFor(61000);
        assert.equal(calls, 2);
        await page.evaluate(() => {
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
          document.dispatchEvent(new Event('visibilitychange'));
        });
      } else {
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false })));
        await page.clock.runFor(50);
        assert.equal(calls, 1, 'A normal pageshow must not duplicate initial requests');
      }
      const before = { calls, sockets };
      generation = 2;
      await page.clock.setFixedTime(new Date(scenario.includes('phase-change') ? '2026-11-04T08:01:00Z' : '2026-11-04T02:41:00Z'));
      if (scenario.startsWith('pending')) {
        await page.evaluate(() => {
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await page.clock.runFor(10);
        pending = null;
        release();
      } else {
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
      }
      // Allow response delivery and the zero-delay follow-up without reaching a normal refresh interval.
      for (let frame = 0; frame < 6; frame++) {
        await page.clock.runFor(100);
        await page.waitForTimeout(20);
      }
      const observed = { scenario, callsBefore: before.calls, callsAfter: calls, socketsBefore: before.sockets, socketsAfter: sockets,
        candles: Number(await chart.getAttribute('data-candle-count')), cameraRetained: await chart.getAttribute('data-visible-from') === camera };
      if (!process.env.RESUME_BASELINE) {
        assert.equal(calls, before.calls + 1, 'Restoring the page must fetch one fresh snapshot without waiting another interval');
        assert.equal(observed.candles, 81);
        assert(observed.cameraRetained, 'Background recovery must retain the historical view');
        assert(sockets > before.sockets, 'A stale streaming connection must reconnect on page restoration');
      }
      assert.deepEqual(errors, []);
      report.push(observed);
      await page.close();
    }
    fs.writeFileSync('reports/page-resume-browser-check.json', JSON.stringify({ controlled: true, report }, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    for (const release of releases) release();
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
