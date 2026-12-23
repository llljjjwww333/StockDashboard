const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [];
  try {
    for (const scenario of [
      { ticker: '600519', start: '2026-10-01T10:30:00+08:00', quoteAt: '2026-09-30T15:00:00+08:00', phase: '休市', active: false, width: 1440 },
      { ticker: '510300', start: '2026-02-23T10:30:00+08:00', quoteAt: '2026-02-13T15:00:00+08:00', phase: '休市', active: false, width: 390 },
      { ticker: '600519', start: '2026-02-24T10:30:00+08:00', phase: '交易时段', active: true, width: 1024 },
      { ticker: 'AAPL', start: '2026-11-26T10:30:00-05:00', quoteAt: '2026-11-25T16:00:00-05:00', phase: '休市', active: false, width: 390 },
      { ticker: 'AAPL', start: '2026-11-27T12:59:00-05:00', phase: '交易时段', active: true, early: true, width: 1440 },
      { ticker: 'AAPL', start: '2026-07-02T14:00:00-04:00', phase: '交易时段', active: true, width: 1024 },
    ]) {
      const page = await browser.newPage({ viewport: { width: scenario.width, height: 1000 } });
      const errors = [];
      let histories = 0;
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => {
        window.__historyStarts = [];
        const original = window.fetch;
        window.fetch = (...args) => {
          if (String(args[0]).includes('/history?')) window.__historyStarts.push(Date.now());
          return original(...args);
        };
      });
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
        const now = scenario.start;
        let json = { results: [] };
        if (url.pathname.endsWith('/history')) {
          histories++;
          const start = Date.parse(scenario.quoteAt || scenario.start) - 119 * 60000;
          json = { ticker, source: 'Controlled calendar', interval: '1m', price_type: 'snapshot', data: Array.from({ length: 120 }, (_, index) => ({
            timestamp: new Date(start + index * 60000).toISOString(), open: 100, high: 100, low: 100, close: 100, volume: 10 })) };
        } else if (url.pathname.endsWith('/quote')) json = { ticker, price: 100, volume: 1200, change_percent: 0,
          as_of: scenario.quoteAt || now, fetched_at: now, source: 'Controlled calendar' };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/tags')) json = { industry: null, boards: [], source: 'Fixture' };
        else if (url.pathname.endsWith('/hotspots')) json = { indices: [], sectors: [], leaders: [], laggards: [], active: [],
          breadth: { total: 2, advancers: 1, decliners: 1, flat: 0 }, summary: { mode: 'proxy', breadth_ratio: 50 }, updated_at: now };
        else if (url.pathname.endsWith('/news')) json = { market: 'ALL', items: [], keywords: [], updated_at: now };
        try { await route.fulfill({ json }); } catch { /* Context cleanup may cancel the last refresh. */ }
      });
      await page.clock.install({ time: new Date(scenario.start) });
      await page.goto(`${process.env.PREVIEW_URL || 'http://127.0.0.1:5173'}/?ticker=${scenario.ticker}&period=1d&chart=line`);
      await page.locator('.price-svg').waitFor();
      const phase = page.locator('.instrument-title [data-session]');
      assert.equal(await phase.getAttribute('data-session'), scenario.phase);
      await page.clock.runFor(41000);
      await page.waitForTimeout(30);
      const firstWindow = histories;
      const starts = await page.evaluate(() => window.__historyStarts);
      const gaps = starts.slice(1).map((start, index) => start - starts[index]);
      assert(scenario.active ? firstWindow >= 5 : firstWindow <= 2, `Unexpected refresh cadence: ${JSON.stringify({ scenario, firstWindow, gaps })}`);
      assert(gaps.every(gap => gap >= (scenario.active ? 5000 : 30000)), 'Refresh timers must not generate duplicate requests');
      if (!scenario.active) assert.equal(await page.locator('.instrument-title [data-quote-freshness="old"]').count(), 0);
      if (scenario.early) {
        await page.clock.runFor(40000);
        assert.equal(await phase.getAttribute('data-session'), '盘后');
        const afterClose = histories;
        await page.clock.runFor(40000);
        assert(histories - afterClose <= 2, 'Early close must switch history to the inactive refresh cadence');
        await page.clock.setFixedTime(new Date('2026-11-27T17:00:00-05:00'));
        await page.clock.runFor(5100);
        assert.equal(await phase.getAttribute('data-session'), '已收盘');
      }
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(errors, []);
      report.push({ ticker: scenario.ticker, start: scenario.start, expectedPhase: scenario.phase, historyRequestsIn41Seconds: firstWindow,
        requestGaps: gaps, oldHolidayQuoteNotMislabeled: !scenario.active, earlyCloseAndLateClose: Boolean(scenario.early), width: scenario.width });
      await page.close();
    }
    fs.writeFileSync('reports/market-calendar-browser-check.json', JSON.stringify({ controlled: true, report }, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
