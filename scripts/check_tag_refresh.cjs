const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const stocks = Array.from({ length: 12 }, (_, i) => ({ ticker: String(600519 + i), name: `样本 ${i + 1}`, market: 'CN' }));
const started = Date.parse('2026-11-06T02:30:00Z');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [];
  try {
    for (const width of [1440, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      const errors = [], requests = [];
      let generation = 1, apiFailure = false, dataTime = started;
      page.on('pageerror', e => errors.push(e.message));
      await page.addInitScript(stocks => {
        if (!localStorage.getItem('stock-dashboard-watchlist')) localStorage.setItem('stock-dashboard-watchlist', JSON.stringify({ version: 0,
          state: { watchlist: stocks, selectedTicker: stocks[0].ticker } }));
      }, stocks);
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
        requests.push(url.pathname);
        if (apiFailure) return route.fulfill({ status: 503, json: { detail: 'Fixture outage' } });
        let json = { results: [] };
        if (url.pathname.endsWith('/tags')) json = { industry: `${generation === 1 ? '行业' : '更新行业'} ${ticker}`,
          boards: ['融资融券', '概念一', '概念二'], source: 'Fixture', stale: false, updated_at: new Date(dataTime).toISOString() };
        else if (url.pathname.endsWith('/quote')) json = { ticker, price: 100, change_percent: 1, volume: 1000 };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/history')) json = { ticker, interval: '1m', price_type: 'ohlc', adjustment: 'none', source: 'Fixture', data: Array.from({ length: 80 }, (_, i) => ({
          timestamp: new Date(Date.UTC(2026, 10, 6, 1, 30 + i)).toISOString(), open: 100 + i / 10, close: 100.1 + i / 10, high: 101 + i / 10, low: 99 + i / 10, volume: 1000 })) };
        else if (url.pathname.endsWith('/hotspots')) json = { market: 'CN', indices: [], sectors: [], leaders: [], laggards: [], active: [],
          breadth: { total: 2, advancers: 1, decliners: 1, flat: 0 }, summary: { mode: 'full_market', breadth_ratio: 50 }, updated_at: new Date().toISOString() };
        else if (url.pathname.endsWith('/news')) json = { market: 'ALL', keywords: [], items: [], updated_at: new Date().toISOString() };
        try { await route.fulfill({ json }); } catch { /* Offline or superseded fixture requests can be canceled. */ }
      });
      await page.clock.install({ time: new Date(started) });
      const base = process.env.PREVIEW_URL || 'http://127.0.0.1:5173';
      await page.goto(`${base}/?ticker=600519&period=1d&chart=candles&interval=1m`);
      const tagCalls = () => requests.filter(path => path.endsWith('/tags')).length;
      const tagPaths = () => requests.filter(path => path.endsWith('/tags'));
      const noRepeats = paths => assert.equal(paths.length, new Set(paths).size, 'Fresh or simultaneously refreshed memberships must not repeat per ticker');
      const historyCalls = () => requests.filter(path => path.endsWith('/history')).length;
      const settle = async () => { for (let i = 0; i < 3; i++) { await page.clock.runFor(100); await page.waitForTimeout(20); } };
      await page.locator('.stock-tags.detail').getByText('行业 600519', { exact: true }).waitFor();
      await settle();
      const initial = tagCalls();
      for (const ticker of ['600520', '600519', '600520']) {
        await page.locator('.watch-select').filter({ hasText: ticker }).click();
        await page.locator('.instrument-title strong').filter({ hasText: ticker }).waitFor();
        await settle();
      }
      const afterSwitch = tagCalls(), beforeResumeHistory = historyCalls();
      const hide = () => page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      const show = () => page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      for (let i = 0; i < 3; i++) { await hide(); await page.clock.runFor(1000); await show(); await settle(); }
      const afterResume = tagCalls();
      const resumedHistory = historyCalls() - beforeResumeHistory;
      await page.reload();
      await page.locator('.stock-tags.detail').getByText('行业 600520', { exact: true }).waitFor();
      await settle();
      const afterReload = tagCalls();
      const observed = { width, initialTagCalls: initial, afterThreeStockSwitches: afterSwitch,
        afterThreeRestores: afterResume, afterReload, historyRefreshesDuringRestores: resumedHistory };
      if (!process.env.TAG_REFRESH_BASELINE) {
        assert(initial > 0 && initial < stocks.length, 'Only visible memberships should load initially');
        noRepeats(tagPaths());
        assert.equal(afterResume, afterSwitch, 'Page restores must reuse fresh visible memberships');
        assert(resumedHistory >= 3, 'Active chart history must still refresh on every real activation');
        generation = 2;
        dataTime = started + 6 * 3600000 + 60000;
        const beforeExpiry = tagCalls();
        await hide();
        await page.clock.setFixedTime(new Date(started + 6 * 3600000 + 60000));
        await show();
        await page.locator('.stock-tags.detail').getByText('更新行业 600520', { exact: true }).waitFor();
        await settle();
        const refreshedPaths = tagPaths().slice(beforeExpiry);
        assert(refreshedPaths.includes('/api/v1/stocks/600520/tags'), 'The selected detail must refresh when its membership expires');
        noRepeats(refreshedPaths);
        const selectedCalls = () => tagPaths().filter(path => path === '/api/v1/stocks/600520/tags').length;
        const beforeOutage = selectedCalls();
        apiFailure = true;
        await page.reload();
        await page.locator('.stock-tags.detail').getByText('更新行业 600520', { exact: true }).waitFor();
        await settle();
        assert.equal(selectedCalls(), beforeOutage, 'A new page can reuse its valid selected membership while APIs are unavailable');
        apiFailure = false;
        const beforeOldSnapshot = tagCalls();
        await hide();
        await page.clock.setFixedTime(new Date(started + 12 * 3600000 + 120000));
        await show();
        await settle();
        const expiredCalls = tagCalls();
        assert(expiredCalls > beforeOldSnapshot);
        noRepeats(tagPaths().slice(beforeOldSnapshot));
        await page.clock.runFor(1500);
        await settle();
        assert.equal(tagCalls(), expiredCalls, 'An already expired server snapshot must not start a one-second request loop');
        Object.assign(observed, { expiryRefreshesVisibleTags: true, cachedTagsSurviveApiOutage: true, oldSourceSnapshotDoesNotCauseRequestLoop: true });
      }
      assert.deepEqual(errors, []);
      report.push(observed); console.log(JSON.stringify(observed));
      await page.close();
    }
    fs.writeFileSync(`reports/tag-refresh-${process.env.TAG_REFRESH_BASELINE ? 'before' : 'check'}.json`, JSON.stringify({ controlled: true,
      preview_url: process.env.PREVIEW_URL || 'http://127.0.0.1:5173', report }, null, 2));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
