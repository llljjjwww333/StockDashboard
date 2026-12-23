const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const base = process.env.PREVIEW_URL || 'http://127.0.0.1:5173', results = [];
  try {
    for (const width of process.env.INDICATOR_LAYOUT_WIDTHS ? process.env.INDICATOR_LAYOUT_WIDTHS.split(',').map(Number) : [1440, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 }, hasTouch: width < 1000 });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => {
        localStorage.setItem('stock-dashboard-watchlist', JSON.stringify({ version: 0, state: { watchlist: [
          { ticker: '600519', name: '贵州茅台', market: 'CN' }], selectedTicker: '600519' } }));
        localStorage.setItem('marketdesk:indicators:v1', JSON.stringify({ version: 0, state: { overlays: ['ma20'], panels: ['volume', 'macd', 'rsi'] } }));
      });
      await page.route('**/src/terminal/ProfessionalChart.tsx*', async route => {
        const response = await route.fetch();
        const source = (await response.text()).replace('engine.current = current;', 'engine.current = current; window.__indicatorEngine = current;');
        await route.fulfill({ response, body: source });
      });
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
        let json = { results: [] };
        if (url.pathname.endsWith('/history')) json = { ticker, interval: url.searchParams.get('interval'), price_type: 'ohlc', adjustment: 'none', source: 'LAYOUT FIXTURE',
          data: Array.from({ length: 100 }, (_, i) => ({ timestamp: new Date(Date.UTC(2026, 2, i + 1)).toISOString(), open: 100 + i / 4,
            close: 100.25 + i / 4, high: 101 + i / 4, low: 99 + i / 4, volume: (i + 1) * 100 })) };
        else if (url.pathname.endsWith('/quote')) json = { ticker, price: 125, volume: 10000, change_percent: 1 };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/tags')) json = { industry: '示例行业', boards: [], source: 'Fixture', updated_at: new Date().toISOString() };
        else if (url.pathname.endsWith('/hotspots')) json = { market: 'CN', indices: [], sectors: [], leaders: [], laggards: [], active: [],
          breadth: { total: 2, advancers: 1, decliners: 1, flat: 0 }, summary: { mode: 'proxy', breadth_ratio: 50 }, updated_at: new Date().toISOString() };
        else if (url.pathname.endsWith('/news')) json = { market: 'ALL', keywords: [], items: [], updated_at: new Date().toISOString() };
        await route.fulfill({ json });
      });
      await page.goto(`${base}/?ticker=600519&period=1mo&chart=candles&interval=1d`);
      const chart = page.locator('.professional-chart'), canvas = page.locator('.professional-canvas');
      await page.locator('.professional-chart[data-candle-count="100"][data-pane-count="4"]').waitFor();
      await canvas.scrollIntoViewIfNeeded();
      const box = await canvas.boundingBox();
      await page.mouse.move(box.x + box.width * .5, box.y + 80); await page.mouse.wheel(0, -240);
      await page.getByRole('button', { name: /^指标/ }).click();
      const menu = page.getByRole('group', { name: '指标选择', exact: true });
      await canvas.focus(); await page.keyboard.press('End');
      await page.evaluate(() => {
        const current = window.__indicatorEngine;
        current.chart.panes()[0].setStretchFactor(8);
        current.chart.panes()[1].setStretchFactor(3.4);
        current.chart.panes()[2].setStretchFactor(2.6);
        current.chart.panes()[3].setStretchFactor(1.7);
        window.__savedIndicatorSeries = new Map(current.extra.map(item => [item.key, item.api]));
      });
      await page.waitForTimeout(80);
      const snapshot = () => page.evaluate(() => {
        const current = window.__indicatorEngine;
        return { weights: { main: current.chart.panes()[0].getStretchFactor(), ...Object.fromEntries(current.captions.map((caption, index) =>
          [caption.key, current.chart.panes()[index + 1].getStretchFactor()])) },
          seriesRetained: current.extra.filter(item => window.__savedIndicatorSeries.has(item.key)).every(item => item.api === window.__savedIndicatorSeries.get(item.key)),
          range: current.chart.timeScale().getVisibleLogicalRange(), cursor: current.cursor, count: current.chart.panes().length };
      });
      const before = await snapshot();
      assert(before.cursor, 'The layout checks must begin with an inspected candle');
      await menu.getByRole('checkbox', { name: 'MA5', exact: true }).focus(); await page.keyboard.press('Space');
      await page.locator('.professional-chart[data-overlay-count="2"]').waitFor(); await page.waitForTimeout(80);
      const after = await snapshot();
      if (process.env.INDICATOR_LAYOUT_BASELINE) {
        const result = { width, before, after };
        fs.writeFileSync('reports/indicator-layout-before.json', JSON.stringify(result, null, 2)); console.log(JSON.stringify(result)); return;
      }
      assert.deepEqual(after.weights, before.weights, 'Adding a price overlay must retain all manually sized panes');
      assert(after.seriesRetained, 'Unchanged indicator series must be reused');
      const sameView = current => {
        assert(Math.abs(current.range.from - before.range.from) < .05 && Math.abs(current.range.to - before.range.to) < .05);
        assert.equal(current.cursor?.time, before.cursor?.time, 'Indicator changes must retain the inspected candle');
      };
      sameView(after);
      if (width < 761) await menu.locator('[data-indicator-group="panels"]').click({ timeout: 5000 });
      await menu.getByRole('checkbox', { name: 'KDJ(9,3,3)', exact: true }).check();
      await page.locator('.professional-chart[data-pane-count="5"]').waitFor(); await page.waitForTimeout(80);
      const added = await snapshot(); sameView(added);
      for (const key of Object.keys(before.weights)) assert.equal(added.weights[key], before.weights[key]);
      assert(added.seriesRetained);
      await menu.getByRole('checkbox', { name: 'MACD(12,26,9)', exact: true }).uncheck();
      await page.locator('.professional-chart[data-pane-count="4"]').waitFor(); await page.waitForTimeout(80);
      const removed = await snapshot(); sameView(removed);
      assert.equal(removed.weights.volume, before.weights.volume); assert.equal(removed.weights.rsi, before.weights.rsi);
      assert(removed.seriesRetained);
      await menu.getByRole('checkbox', { name: 'MACD(12,26,9)', exact: true }).check();
      await page.locator('.professional-chart[data-pane-count="5"]').waitFor();
      await menu.getByRole('button', { name: '重置', exact: true }).click();
      await page.locator('.professional-chart[data-pane-count="2"][data-overlay-count="1"]').waitFor();
      const reset = await snapshot(); sameView(reset);
      assert.equal(reset.weights.volume, before.weights.volume); assert.equal(reset.weights.main, before.weights.main);
      assert.deepEqual(errors, []);
      const result = { width, overlayKeepsPaneSizes: true, unchangedSeriesReused: true, addedAndRemovedPanelsPreserveOtherSizes: true,
        cameraRetained: true, cursorRetained: true, selectionResetRetainsLayout: true };
      results.push(result); console.log(JSON.stringify(result)); await page.close();
    }
    fs.writeFileSync('reports/indicator-layout-check.json', JSON.stringify({ checked_at: new Date().toISOString(), controlled: true, results }, null, 2));
  } catch (error) {
    const page = browser.contexts().flatMap(context => context.pages()).at(-1);
    if (page) {
      await page.screenshot({ path: '.local/indicator-layout-failure.png', fullPage: true });
      console.log(await page.evaluate(() => {
        const target = document.querySelector('[data-indicator-group="panels"]'), box = target?.getBoundingClientRect();
        const style = node => ({ tag: node.tagName, class: node.className, z: getComputedStyle(node).zIndex, position: getComputedStyle(node).position,
          transform: getComputedStyle(node).transform, contain: getComputedStyle(node).contain });
        const ancestors = node => { const list = []; for (; node; node = node.parentElement) list.push(style(node)); return list; };
        const hit = box ? document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) : null;
        return { box: box?.toJSON(), target: ancestors(target), hit: ancestors(hit) };
      }));
    }
    throw error;
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
