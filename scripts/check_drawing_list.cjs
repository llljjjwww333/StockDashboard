const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const base = process.env.PREVIEW_URL || 'http://127.0.0.1:5173', results = [];
  try {
    for (const width of process.env.DRAWING_LIST_WIDTHS ? process.env.DRAWING_LIST_WIDTHS.split(',').map(Number) : [1440, 768, 390, 320]) {
      const context = await browser.newContext({ viewport: { width, height: 1000 }, hasTouch: width <= 768 });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => {
        if (sessionStorage.getItem('drawing-list-seeded')) return;
        sessionStorage.setItem('drawing-list-seeded', '1');
        localStorage.setItem('stock-dashboard-watchlist', JSON.stringify({ version: 0, state: { watchlist: [
          { ticker: '600519', name: '贵州茅台', market: 'CN' },
        ], selectedTicker: '600519' } }));
        localStorage.setItem('marketdesk:levels:600519', JSON.stringify([110, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 999999]));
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
      const chart = page.locator('.professional-chart'), list = page.getByRole('dialog', { name: '画线列表', exact: true });
      const editor = page.getByRole('form', { name: '编辑水平线', exact: true });
      const values = () => page.evaluate(() => JSON.parse(localStorage.getItem('marketdesk:levels:600519')));
      const open = async () => {
        if (width <= 600) {
          await page.getByRole('button', { name: '更多图表工具', exact: true }).tap();
          await page.getByRole('menuitem', { name: '画线列表', exact: true }).click();
        } else await page.getByRole('button', { name: '画线列表', exact: true }).click();
        await list.waitFor();
      };
      const fullscreen = async () => {
        if (width <= 600) {
          await page.getByRole('button', { name: '更多图表工具', exact: true }).tap();
          await page.getByRole('menuitem', { name: '全屏图表', exact: true }).click();
        } else await page.getByRole('button', { name: '全屏图表', exact: true }).click();
      };
      const choose = number => list.getByRole('button', { name: `编辑水平线 ${number}`, exact: true }).click();
      const boundsCheck = async () => {
        const bounds = await list.boundingBox();
        assert(bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.y >= 0 && bounds.y + bounds.height <= 1000, JSON.stringify(bounds));
        assert(bounds.height <= 302);
      };
      await page.locator('.professional-chart[data-candle-count="80"]').waitFor();
      const camera = await chart.getAttribute('data-visible-from');
      await open(); await boundsCheck();
      assert.equal(await list.locator('.professional-level-rows button').count(), 12);
      await page.keyboard.press('End');
      assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), '编辑水平线 12');
      await page.keyboard.press('Enter'); await editor.waitFor();
      assert.equal(await page.getByRole('spinbutton', { name: '水平线价格', exact: true }).inputValue(), '999999.00');
      await page.getByRole('spinbutton', { name: '水平线价格', exact: true }).fill('118.88');
      await page.keyboard.press('Enter'); await editor.waitFor({ state: 'detached' });
      assert.equal((await values())[11], 118.88);
      assert.equal(await chart.getAttribute('data-visible-from'), camera, 'Retrieving an offscreen line must not change the camera');
      await open(); await choose(1); await editor.waitFor();
      await page.getByRole('spinbutton', { name: '水平线价格', exact: true }).fill('109');
      await page.keyboard.press('Enter'); await editor.waitFor({ state: 'detached' });
      assert.deepEqual((await values()).slice(0, 2), [109, 110], 'Overlapping lines must remain individually editable');
      await open(); await list.getByRole('button', { name: '清除画线', exact: true }).click();
      assert.deepEqual(await values(), []);
      assert(await list.evaluate(node => node === document.activeElement), 'Clearing must retain keyboard focus in the drawing list');
      await page.keyboard.press('Control+z');
      await page.waitForFunction(() => document.querySelectorAll('.professional-level-rows button').length === 12);
      assert.equal(await list.locator('.professional-level-rows button').count(), 12);
      await choose(2); await editor.waitFor();
      await page.getByRole('button', { name: '删除水平线', exact: true }).click();
      assert.equal((await values()).length, 11);
      assert.equal((await values())[0], 109);
      await open();
      await page.keyboard.press('Escape'); assert.equal(await list.count(), 0);
      await open();
      const tools = await page.locator('.professional-tools').boundingBox();
      await page.mouse.move(tools.x + 10, tools.y + 10); await page.mouse.wheel(0, 100);
      await list.waitFor({ state: 'detached' });
      await open(); await page.getByRole('combobox', { name: '搜索股票', exact: true }).click();
      assert.equal(await list.count(), 0, 'Clicking outside should dismiss the list without stealing search focus');
      await open(); await page.getByRole('combobox', { name: '搜索股票', exact: true }).focus();
      await page.keyboard.press('Escape'); assert.equal(await list.count(), 0, 'Escape must dismiss the list after keyboard focus leaves it');
      if (width > 600) {
        await open(); await page.getByRole('button', { name: '画线列表', exact: true }).click();
        assert.equal(await list.count(), 0, 'The list trigger must toggle closed');
      }
      if (width <= 768) {
        await open(); await page.setViewportSize({ width, height: 420 });
        await page.waitForFunction(() => {
          const box = document.querySelector('.professional-level-list').getBoundingClientRect();
          return box.top >= 0 && box.bottom <= innerHeight;
        });
        await list.screenshot({ path: `.local/drawing-list-short-${width}.png` });
        await page.keyboard.press('Escape'); await page.setViewportSize({ width, height: 1000 });
      }
      await fullscreen(); await page.locator('.professional-chart.is-expanded').waitFor();
      await open(); await boundsCheck(); await page.keyboard.press('Escape');
      assert.equal(await page.locator('.professional-chart.is-expanded').count(), 1, 'Escape closes the list before fullscreen');
      await page.keyboard.press('Escape'); assert.equal(await page.locator('.professional-chart.is-expanded').count(), 0);
      await open();
      const saved = await values(), peer = await context.newPage(); await peer.goto(`${base}/zpboard.png`);
      await peer.evaluate(() => localStorage.setItem('marketdesk:levels:600519', '[113.33,777]'));
      await page.bringToFront();
      await page.waitForFunction(() => document.querySelectorAll('.professional-level-rows button').length === 2);
      assert((await list.textContent()).includes('777.00'));
      await peer.evaluate(levels => localStorage.setItem('marketdesk:levels:600519', JSON.stringify(levels)), saved);
      await page.waitForFunction(() => document.querySelectorAll('.professional-level-rows button').length === 11);
      await peer.close(); await page.keyboard.press('Escape');
      await page.getByRole('button', { name: '设置', exact: true }).click();
      await page.getByRole('tab', { name: '个性化', exact: true }).click();
      await page.getByRole('button', { name: '浅色', exact: true }).click();
      await page.getByRole('tab', { name: '语言', exact: true }).click();
      await page.getByRole('button', { name: 'English', exact: true }).click();
      await page.getByRole('button', { name: 'Close settings', exact: true }).click();
      if (width <= 600) {
        await page.getByRole('button', { name: 'More chart tools', exact: true }).tap();
        await page.getByRole('menuitem', { name: 'Drawing list', exact: true }).click();
      } else await page.getByRole('button', { name: 'Drawing list', exact: true }).click();
      await page.getByRole('dialog', { name: 'Drawing list', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Edit horizontal line 1', exact: true }).waitFor();
      await chart.screenshot({ path: `.local/drawing-list-${width}.png` });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(errors, []);
      const result = { width, offscreenLineRetrieved: true, overlappingLinesEditedSeparately: true, rawPrices: true, keyboardNavigation: true,
        boundedScrollableList: true, clearUndoAndSingleDelete: true, cameraRetained: true, outsideDismissAndEscape: true,
        fullscreenEscapeOrder: true, shortViewport: width <= 768, externalListUpdates: true, lightThemeAndEnglish: true };
      results.push(result); console.log(JSON.stringify(result));
      await context.close();
    }
    fs.writeFileSync('reports/drawing-list-check.json', JSON.stringify({ checked_at: new Date().toISOString(), controlled: true, preview_url: base, results }, null, 2));
  } catch (error) {
    const page = browser.contexts().flatMap(context => context.pages()).find(page => page.url().includes('ticker='));
    if (page) {
      await page.screenshot({ path: '.local/drawing-list-failure.png', fullPage: true });
      console.log(await page.evaluate(() => ({ viewport: [innerWidth, innerHeight], scrollY,
        list: document.querySelector('.professional-level-list')?.getBoundingClientRect().toJSON(),
        listStyle: document.querySelector('.professional-level-list')?.getAttribute('style'),
        plot: document.querySelector('.professional-plot')?.getBoundingClientRect().toJSON() })));
    }
    throw error;
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
