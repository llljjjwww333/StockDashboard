const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const base = process.env.PREVIEW_URL || 'http://127.0.0.1:5173';
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [], batches = [], sockets = [], prices = { '600519': 100, '300059': 20, '601318': 50 };
    let now = Date.parse('2026-11-06T10:00:00+08:00'), hold = null, release;
    const quote = ticker => ({ ticker, price: prices[ticker], volume: 10000, change_percent: 1, source: 'RECOVERY FIXTURE',
      as_of: new Date(now).toISOString(), fetched_at: new Date(now).toISOString(), stale: false });
    const push = ticker => sockets.at(-1).send(JSON.stringify({ type: 'update', data: quote(ticker) }));
    const fail = ticker => sockets.at(-1).send(JSON.stringify({ type: 'error', data: { ticker, message: 'fixture interruption' } }));
    page.on('pageerror', error => errors.push(error.message));
    await page.clock.install({ time: new Date(now) });
    await page.addInitScript(() => localStorage.setItem('stock-dashboard-watchlist', JSON.stringify({ version: 0, state: {
      watchlist: [{ ticker: '600519', name: '贵州茅台', market: 'CN' }, { ticker: '300059', name: '东方财富', market: 'CN' },
        { ticker: '601318', name: '中国平安', market: 'CN' }], selectedTicker: '600519',
    } })));
    await page.routeWebSocket('**/ws/stock-updates', socket => {
      sockets.push(socket);
      socket.onMessage(raw => {
        const message = JSON.parse(raw);
        if (message.type === 'ping') socket.send('{"type":"pong"}');
        if (message.type === 'subscribe') socket.send(JSON.stringify({ type: 'update', data: quote(message.data.ticker) }));
      });
    });
    await page.route('**/api/v1/**', async route => {
      const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
      let json = { results: [] };
      if (url.pathname.endsWith('/quote')) json = quote(ticker);
      else if (url.pathname.endsWith('/quotes')) {
        const tickers = url.searchParams.get('tickers').split(',');
        batches.push(tickers);
        json = { quotes: tickers.map(quote), unavailable: [] };
        if (hold) await hold;
      } else if (url.pathname.endsWith('/history')) json = { ticker, interval: url.searchParams.get('interval'), price_type: 'ohlc', source: 'RECOVERY FIXTURE',
        data: Array.from({ length: 30 }, (_, i) => ({ timestamp: new Date(now - (30 - i) * 86400000).toISOString(),
          open: 99, high: 102, low: 98, close: 100, volume: 1000 })) };
      else if (url.pathname.endsWith('/tags')) json = { industry: '示例行业', boards: [], source: 'Fixture', updated_at: new Date(now).toISOString() };
      else if (url.pathname.endsWith('/hotspots')) json = { market: 'CN', indices: [], sectors: [], leaders: [], laggards: [], active: [],
        breadth: { total: 3, advancers: 3, decliners: 0, flat: 0 }, summary: { mode: 'proxy', breadth_ratio: 100 }, updated_at: new Date(now).toISOString() };
      else if (url.pathname.endsWith('/news')) json = { market: 'ALL', keywords: [], items: [], updated_at: new Date(now).toISOString() };
      await route.fulfill({ json }).catch(() => {});
    });
    await page.goto(`${base}/?ticker=600519&period=1mo&chart=candles&interval=1d`);
    const price = ticker => page.locator('.watch-item').filter({ hasText: ticker }).locator('.watch-value > strong');
    await page.locator('.professional-chart[data-candle-count="30"]').waitFor();
    await price('300059').filter({ hasText: '20.00' }).waitFor();
    await page.locator('[data-status="connected"]').waitFor();
    await page.waitForTimeout(100);
    const initialBatches = batches.length;
    const initialSockets = sockets.length;
    prices['300059'] = 22; fail('300059');
    if (process.env.WATCHLIST_RECOVERY_BASELINE) {
      await page.clock.fastForward(5000); await page.waitForTimeout(200);
      const result = { connected: await page.locator('[data-status="connected"]').count() > 0,
        batchesAfterFailure: batches.slice(initialBatches), displayedPrice: await price('300059').textContent(), expectedPrice: 22 };
      fs.writeFileSync('reports/watchlist-recovery-before.json', JSON.stringify(result, null, 2));
      console.log(JSON.stringify(result)); return;
    }
    await price('300059').filter({ hasText: '22.00' }).waitFor();
    assert.deepEqual(batches.slice(initialBatches), [['300059']], 'Only the interrupted subscription should be polled');
    assert.equal(await page.locator('[data-status="connected"]').count(), 1);
    now += 1000; prices['300059'] = 23; push('300059');
    await price('300059').filter({ hasText: '23.00' }).waitFor();
    const afterRecovery = batches.length;
    for (let i = 0; i < 4; i++) {
      now += 4000; for (const ticker of Object.keys(prices)) push(ticker);
      await page.clock.fastForward(4000); await page.waitForTimeout(30);
    }
    assert.equal(batches.length, afterRecovery, 'Recovered streams should stop HTTP polling');
    hold = new Promise(resolve => { release = resolve; });
    prices['300059'] = 24; fail('300059');
    for (let i = 0; i < 250 && batches.length === afterRecovery; i++) await page.waitForTimeout(20);
    assert.equal(batches.length, afterRecovery + 1);
    now += 1000; prices['300059'] = 25; push('300059');
    await price('300059').filter({ hasText: '25.00' }).waitFor();
    release(); hold = null; await page.waitForTimeout(100);
    assert((await price('300059').textContent()).includes('25.00'), 'A delayed fallback cannot replace the recovered stream');
    // Keep the socket and other symbols alive while this one stops sending updates silently.
    const silentStart = batches.length;
    prices['300059'] = 26;
    for (let i = 0; i < 4; i++) {
      now += 4000; push('600519'); push('601318');
      await page.clock.fastForward(4000); await page.waitForTimeout(30);
    }
    await price('300059').filter({ hasText: '26.00' }).waitFor();
    assert(batches.length > silentStart, 'A silent symbol must recover even when socket pings and other symbols still work');
    now += 1000; prices['300059'] = 27; push('300059');
    await price('300059').filter({ hasText: '27.00' }).waitFor();
    const beforeStale = batches.length;
    now += 1000; const stale = { ...quote('300059'), price: 28, stale: true };
    prices['300059'] = 29;
    sockets.at(-1).send(JSON.stringify({ type: 'update', data: stale }));
    await price('300059').filter({ hasText: '29.00' }).waitFor();
    assert(batches.length > beforeStale, 'An explicitly cached stream update must trigger fresh HTTP retrieval');
    assert(batches.slice(initialBatches).every(batch => batch.length === 1 && batch[0] === '300059'));
    assert((await price('601318').textContent()).includes('50.00'));
    assert.equal(sockets.length, initialSockets, 'A per-symbol failure must not reconnect the healthy socket');
    assert.deepEqual(errors, []);
    const result = { checked_at: new Date().toISOString(), controlled: true, preview_url: base, connectedSymbolErrorRecovered: true,
      silentSymbolRecovered: true, cachedStreamRecovered: true, healthySymbolsNotPolled: true, pollingStopsOnStreamRecovery: true,
      delayedFallbackDoesNotRegressPrice: true, socketNotRestarted: true, batches };
    fs.writeFileSync('reports/watchlist-recovery-check.json', JSON.stringify(result, null, 2)); console.log(JSON.stringify(result));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
