const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [];
  const baseline = Boolean(process.env.CHART_PREFERENCES_BASELINE);
  try {
    for (const width of baseline ? [390, 1440] : [320, 390, 1024, 1440]) {
      const context = await browser.newContext({ viewport: { width, height: 1000 }, hasTouch: width <= 1024 });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.addInitScript(() => {
        if (!localStorage.getItem('stock-dashboard-watchlist')) localStorage.setItem('stock-dashboard-watchlist', JSON.stringify({ version: 0, state: {
          watchlist: [{ ticker: 'AAPL', name: 'Apple', market: 'US' }, { ticker: 'NVDA', name: 'NVIDIA', market: 'US' }], selectedTicker: 'AAPL',
        } }));
        window.__chartText = [];
        const fillText = CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
          window.__chartText.push(String(text));
          if (window.__chartText.length > 4000) window.__chartText.splice(0, 2000);
          return fillText.call(this, text, ...args);
        };
      });
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
        const base = ticker === 'NVDA' ? 200 : 100;
        let json = { results: [] };
        if (url.pathname.endsWith('/history')) {
          const intraday = ['1d', '5d'].includes(url.searchParams.get('period'));
          json = { ticker, interval: url.searchParams.get('interval'), price_type: 'ohlc', adjustment: 'none', source: 'Fixture', data: Array.from({ length: 80 }, (_, i) => ({
            timestamp: new Date(intraday ? Date.UTC(2026, 10, 6, 14, 30 + i) : Date.UTC(2026, 6, i + 1)).toISOString(),
            open: base + i / 4, high: base + 1 + i / 4, low: base - 1 + i / 4, close: base + .25 + i / 4, volume: 1000 + i })) };
        } else if (url.pathname.endsWith('/quote')) json = { ticker, price: base + 20, volume: 1000, change_percent: 1 };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/hotspots')) json = { market: 'US', indices: [], sectors: [], leaders: [], laggards: [], active: [],
          breadth: { total: 2, advancers: 1, decliners: 1, flat: 0 }, summary: { mode: 'proxy', breadth_ratio: 50 }, updated_at: new Date().toISOString() };
        else if (url.pathname.endsWith('/news')) json = { market: 'ALL', keywords: [], items: [], updated_at: new Date().toISOString() };
        await route.fulfill({ json });
      });
      const base = process.env.PREVIEW_URL || 'http://127.0.0.1:5173';
      await page.goto(`${base}/?ticker=AAPL&period=1mo&chart=candles&interval=1d`);
      const chartReady = () => page.locator('.professional-chart[data-candle-count="80"]').waitFor();
      const scale = () => page.getByRole('combobox', { name: '价格刻度', exact: true });
      const interval = () => page.getByRole('combobox', { name: 'K线周期', exact: true });
      const checkScale = async expected => {
        assert.equal(await scale().inputValue(), expected);
        if (expected === 'percent') {
          await page.evaluate(() => { window.__chartText = []; });
          await page.setViewportSize({ width: width + 1, height: 1000 });
          await page.waitForFunction(() => window.__chartText.some(text => text.includes('%')));
          await page.setViewportSize({ width, height: 1000 });
        }
      };
      await chartReady();
      const canvasBounds = await page.locator('.professional-canvas').boundingBox();
      await page.mouse.move(canvasBounds.x + canvasBounds.width * .4, canvasBounds.y + 100);
      await page.mouse.wheel(0, -240);
      await page.waitForTimeout(150);
      const camera = await page.locator('.professional-chart').getAttribute('data-visible-from');
      await scale().selectOption('log');
      await page.waitForTimeout(100);
      assert.equal(await page.locator('.professional-chart').getAttribute('data-visible-from'), camera, 'Changing the price scale must retain horizontal zoom');
      await scale().selectOption('percent');
      await checkScale('percent');
      await page.locator('.watch-select').filter({ hasText: 'NVDA' }).click();
      await page.locator('.instrument-title strong').filter({ hasText: 'NVDA' }).waitFor();
      await chartReady();
      const afterStockSwitch = await scale().inputValue();
      await interval().selectOption('1m');
      await chartReady();
      const controlsHeight = Math.round((await page.locator('.chart-controls').boundingBox()).height);
      const range = page.getByRole('group', { name: '时间范围', exact: true });
      const observed = { width, afterStockSwitch, afterIntervalSwitch: await scale().inputValue(), singleRangeControlsHeight: controlsHeight,
        rangeButtons: await range.getByRole('button').count(), rangeLabel: await range.innerText() };
      if (!baseline) {
        await checkScale('percent');
        assert.equal(afterStockSwitch, 'percent');
        assert.equal(observed.rangeButtons, 0, 'A fixed range should not look like a full row of choices');
        assert.equal(observed.rangeLabel, '1日');
        if (width === 390) assert(controlsHeight <= 44, 'Single-session controls should fit one mobile row');
        await page.screenshot({ path: `.local/chart-preferences-single-${width}.png`, fullPage: true });
        await page.getByRole('group', { name: '图表类型', exact: true }).getByRole('button', { name: '折线', exact: true }).click();
        await page.locator('.market-chart[data-mode="line"]').waitFor();
        await page.getByRole('group', { name: '图表类型', exact: true }).getByRole('button', { name: 'K线', exact: true }).click();
        await chartReady();
        await checkScale('percent');
        await interval().selectOption('1d');
        await chartReady();
        await page.getByRole('group', { name: '时间范围', exact: true }).getByRole('button', { name: '3月', exact: true }).click();
        await chartReady();
        await checkScale('percent');
        for (const mode of ['percent', 'log', 'normal']) {
          await scale().selectOption(mode);
          await page.reload();
          await chartReady();
          await checkScale(mode);
        }
        const peer = await page.context().newPage();
        await peer.goto(`${base}/zpboard.png`);
        await peer.evaluate(() => localStorage.setItem('marketdesk:chart-preferences:v1', JSON.stringify({ priceScale: 'percent' })));
        await page.bringToFront();
        await page.waitForFunction(() => document.querySelector('.professional-tools select')?.value === 'percent');
        await checkScale('percent');
        await peer.close();
        Object.assign(observed, { typeAndRangeChangesRetainScale: true, allScaleChoicesSurviveReload: true,
          renderedPercentAxisVerified: true, horizontalZoomRetainedOnScaleChange: true, crossTabChoiceSynced: true });
        await page.screenshot({ path: `.local/chart-preferences-${width}.png`, fullPage: true });
      }
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(errors, []);
      report.push(observed); console.log(JSON.stringify(observed));
      await context.close();
    }
    fs.writeFileSync(`reports/chart-preferences-${baseline ? 'before' : 'check'}.json`, JSON.stringify({ controlled: true,
      preview_url: process.env.PREVIEW_URL || 'http://127.0.0.1:5173', report }, null, 2));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
