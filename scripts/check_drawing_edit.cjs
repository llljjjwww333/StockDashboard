const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const results = [], base = process.env.PREVIEW_URL || 'http://127.0.0.1:5173';
  try {
    for (const width of [1440, 768, 390, 320]) {
      const context = await browser.newContext({ viewport: { width, height: 1000 }, hasTouch: width <= 768 });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      if (process.env.DRAWING_DEBUG) await page.route('**/src/terminal/ProfessionalChart.tsx*', async route => {
        const response = await route.fetch();
        const source = (await response.text()).replace('engine.current = current;', 'engine.current = current; window.__drawingDebug = current;')
          .replace('const selectAtPoint = (event) => {', 'const selectAtPoint = (event) => { (window.__drawingEvents ||= []).push({ drawing: current.drawing, point: event.point, pane: event.paneIndex, levels: [...levelStore.getState().present] });');
        await route.fulfill({ response, body: source });
      });
      await page.addInitScript(() => {
        if (sessionStorage.getItem('drawing-edit-seeded')) return;
        sessionStorage.setItem('drawing-edit-seeded', '1');
        localStorage.setItem('stock-dashboard-watchlist', JSON.stringify({ version: 0, state: { watchlist: [
          { ticker: '600519', name: '贵州茅台', market: 'CN' },
        ], selectedTicker: '600519' } }));
        localStorage.setItem('marketdesk:levels:600519', '[110,115]');
      });
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
        let json = { results: [] };
        if (url.pathname.endsWith('/history')) json = { ticker, interval: url.searchParams.get('interval'), price_type: 'ohlc', adjustment: 'none', source: 'Fixture',
          data: Array.from({ length: 80 }, (_, i) => ({ timestamp: new Date(Date.UTC(2026, 6, i + 1)).toISOString(), open: 100 + i / 4,
            close: 100.25 + i / 4, high: 101 + i / 4, low: 99 + i / 4, volume: 1000 + i })) };
        else if (url.pathname.endsWith('/quote')) json = { ticker, price: 120, volume: 1000, change_percent: 1 };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/tags')) json = { industry: '示例行业', boards: [], source: 'Fixture', updated_at: new Date().toISOString() };
        else if (url.pathname.endsWith('/hotspots')) json = { market: 'CN', indices: [], sectors: [], leaders: [], laggards: [], active: [],
          breadth: { total: 2, advancers: 1, decliners: 1, flat: 0 }, summary: { mode: 'proxy', breadth_ratio: 50 }, updated_at: new Date().toISOString() };
        else if (url.pathname.endsWith('/news')) json = { market: 'ALL', keywords: [], items: [], updated_at: new Date().toISOString() };
        await route.fulfill({ json });
      });
      await page.goto(`${base}/?ticker=600519&period=1mo&chart=candles&interval=1d`);
      const chart = page.locator('.professional-chart'), canvas = page.locator('.professional-canvas');
      const editor = page.getByRole('form', { name: '编辑水平线', exact: true });
      const input = page.getByRole('spinbutton', { name: '水平线价格', exact: true });
      const values = () => page.evaluate(() => JSON.parse(localStorage.getItem('marketdesk:levels:600519')));
      const action = async label => {
        if (width <= 600 && ['重做画线', '全屏图表'].includes(label)) {
          await page.getByRole('button', { name: '更多图表工具', exact: true }).tap();
          await page.getByRole('menuitem', { name: label, exact: true }).click();
        } else await page.getByRole('button', { name: label, exact: true }).click();
      };
      await page.locator('.professional-chart[data-candle-count="80"]').waitFor();
      for (const scale of ['normal', 'log', 'percent']) {
        await page.getByRole('combobox', { name: '价格刻度', exact: true }).selectOption(scale);
        await page.getByRole('button', { name: '水平线', exact: true }).click();
        await canvas.scrollIntoViewIfNeeded();
        const box = await canvas.boundingBox(), x = box.x + box.width * .38, y = box.y + 150;
        const tapLine = async () => width <= 768 ? page.touchscreen.tap(x, y) : page.mouse.click(x, y);
        await tapLine();
        await page.locator('.professional-chart[data-level-count="3"]').waitFor();
        const original = await values(), camera = await chart.getAttribute('data-visible-from');
        await tapLine(); await editor.waitFor({ timeout: 5000 }).catch(async error => {
          await page.screenshot({ path: '.local/drawing-edit-failure.png', fullPage: true });
          console.log(await page.evaluate(() => ({ selected: document.querySelector('.professional-chart')?.dataset.selectedLevel,
            error: document.querySelector('.chart-empty')?.textContent, drawing: document.querySelector('.professional-chart')?.className,
            lines: window.__drawingDebug?.manualLines.map(line => ({ price: line.options().price, y: window.__drawingDebug.price.priceToCoordinate(line.options().price) })) })));
          console.log({ width, scale, box, x, y, original, errors }); throw error;
        });
        assert.equal(await chart.getAttribute('data-selected-level'), '2');
        assert.equal(Number(await input.inputValue()), original[2], 'The edit field must use the raw price in every scale');
        const bounds = await editor.boundingBox();
        assert(bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.y >= 0 && bounds.y + bounds.height <= 1000);
        for (const invalid of ['', '0', '-1', '1e12']) {
          await input.fill(invalid);
          assert(await page.getByRole('button', { name: '应用价格', exact: true }).isDisabled());
          assert.deepEqual(await values(), original);
        }
        await input.fill('113.126');
        await page.keyboard.press('Enter');
        await editor.waitFor({ state: 'detached' });
        assert.deepEqual(await values(), [110, 115, 113.13]);
        assert.equal(await chart.getAttribute('data-visible-from'), camera);
        await action('撤销画线'); assert.deepEqual(await values(), original);
        await action('重做画线'); assert.deepEqual(await values(), [110, 115, 113.13]);
        await action('撤销画线'); await tapLine(); await editor.waitFor();
        await input.fill('112'); await page.keyboard.press('Backspace');
        assert.equal((await values()).length, 3, 'Typing Delete/Backspace must not delete the selected drawing');
        await page.keyboard.press('Escape'); await editor.waitFor({ state: 'detached' });
        assert.deepEqual(await values(), original);
        await tapLine(); await editor.waitFor();
        await page.getByRole('button', { name: '删除水平线', exact: true }).click();
        await editor.waitFor({ state: 'detached' }); assert.deepEqual(await values(), [110, 115]);
        await action('撤销画线'); assert.deepEqual(await values(), original);
        await tapLine(); await editor.waitFor(); await page.keyboard.press('Delete');
        assert.deepEqual(await values(), [110, 115]);
        assert.equal(await chart.getAttribute('data-visible-from'), camera);
      }
      // Editing blocks the page's market navigation shortcuts; Escape closes the editor first.
      await action('全屏图表');
      await page.waitForFunction(() => {
        const plot = document.querySelector('.professional-canvas');
        return Math.abs(plot.getBoundingClientRect().height - plot.querySelector('table').getBoundingClientRect().height) < 2;
      });
      // The chart reserves 500 ms for its previous click/double-click gesture, even across a fullscreen resize.
      await page.waitForTimeout(510);
      await page.getByRole('button', { name: '水平线', exact: true }).click();
      const fullBox = await canvas.boundingBox(), fullX = fullBox.x + fullBox.width * .4, fullY = fullBox.y + 160;
      await page.mouse.click(fullX, fullY); await page.mouse.click(fullX, fullY); await editor.waitFor();
      await page.keyboard.press('2');
      assert.equal(await page.locator('.professional-chart.is-expanded').count(), 1);
      await page.keyboard.press('Escape'); await editor.waitFor({ state: 'detached' });
      assert.equal(await page.locator('.professional-chart.is-expanded').count(), 1);
      await page.keyboard.press('Escape'); assert.equal(await page.locator('.professional-chart.is-expanded').count(), 0);
      await page.waitForTimeout(510);
      // A second tab replacing a selected line must close its stale edit form permanently.
      await page.getByRole('button', { name: '水平线', exact: true }).click();
      await canvas.scrollIntoViewIfNeeded();
      const box = await canvas.boundingBox(), x = box.x + box.width * .4, y = box.y + 165;
      await page.mouse.click(x, y); await page.mouse.click(x, y); await editor.waitFor();
      const beforeExternal = await values();
      const peer = await context.newPage(); await peer.goto(`${base}/zpboard.png`);
      await peer.evaluate(() => localStorage.setItem('marketdesk:levels:600519', '[111]'));
      await page.bringToFront(); await editor.waitFor({ state: 'detached' });
      await peer.evaluate(levels => localStorage.setItem('marketdesk:levels:600519', JSON.stringify(levels)), beforeExternal);
      await page.waitForTimeout(100); assert.equal(await editor.count(), 0);
      await peer.close();
      await page.getByRole('button', { name: '水平线', exact: true }).click();
      await page.mouse.click(x, y); await page.mouse.click(x, y); await editor.waitFor();
      await page.getByRole('button', { name: '设置', exact: true }).click();
      await page.keyboard.press('Escape'); assert.equal(await editor.count(), 1, 'Settings Escape must not close the underlying chart editor');
      await page.getByRole('button', { name: '设置', exact: true }).click();
      await page.getByRole('tab', { name: '语言', exact: true }).click();
      await page.getByRole('button', { name: 'English', exact: true }).click();
      await page.getByRole('button', { name: 'Close settings', exact: true }).click();
      await page.getByRole('form', { name: 'Edit horizontal line', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Delete horizontal line', exact: true }).waitFor();
      await chart.screenshot({ path: `.local/drawing-edit-${width}.png` });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(errors, []);
      const result = { width, rawPriceAcrossAllScales: true, individualEditAndDelete: true, undoRedo: true, invalidPricesIgnored: true,
        textEditingIsolated: true, cameraRetained: true, fullscreenEscapeOrder: true, staleExternalSelectionClosed: true, englishLabels: true };
      results.push(result); console.log(JSON.stringify(result));
      await context.close();
    }
    fs.writeFileSync('reports/drawing-edit-check.json', JSON.stringify({ checked_at: new Date().toISOString(), controlled: true, preview_url: base, results }, null, 2));
  } catch (error) {
    const page = browser.contexts().flatMap(context => context.pages()).find(page => page.url().includes('ticker='));
    if (page) {
      await page.screenshot({ path: '.local/drawing-edit-failure.png', fullPage: true });
      console.log(await page.evaluate(() => ({ state: { ...document.querySelector('.professional-chart')?.dataset },
        values: localStorage.getItem('marketdesk:levels:600519'), events: window.__drawingEvents?.slice(-8),
        plot: document.querySelector('.professional-canvas')?.getBoundingClientRect().toJSON(),
        lines: window.__drawingDebug?.manualLines.map(line => ({ price: line.options().price, y: window.__drawingDebug.price.priceToCoordinate(line.options().price) })) })));
    }
    throw error;
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
