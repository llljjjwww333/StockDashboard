const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [];
  try {
    for (const width of [1440, 1024, 768, 640, 390, 320]) {
      const context = await browser.newContext({ viewport: { width, height: 1000 }, hasTouch: width <= 1024, acceptDownloads: true });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.addInitScript(() => {
        if (sessionStorage.getItem('drawing-fixture-seeded')) return;
        sessionStorage.setItem('drawing-fixture-seeded', '1');
        localStorage.setItem('stock-dashboard-watchlist', JSON.stringify({ version: 0, state: { watchlist: [
          { ticker: '600519', name: '贵州茅台', market: 'CN' }, { ticker: '300059', name: '东方财富', market: 'CN' },
        ], selectedTicker: '600519' } }));
        localStorage.setItem('marketdesk:levels:600519', '[110]');
        localStorage.setItem('marketdesk:levels:300059', '[15]');
      });
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
        const base = ticker === '300059' ? 10 : 100;
        let json = { results: [] };
        if (url.pathname.endsWith('/history')) json = { ticker, interval: url.searchParams.get('interval'), price_type: 'ohlc', adjustment: 'none', source: 'Fixture',
          data: Array.from({ length: 80 }, (_, i) => ({ timestamp: new Date(Date.UTC(2026, 6, i + 1)).toISOString(), open: base + i / 4,
            close: base + .25 + i / 4, high: base + 1 + i / 4, low: base - 1 + i / 4, volume: 1000 + i })) };
        else if (url.pathname.endsWith('/quote')) json = { ticker, price: base + 20, volume: 1000, change_percent: 1 };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/tags')) json = { industry: '示例行业', boards: [], source: 'Fixture', updated_at: new Date().toISOString() };
        else if (url.pathname.endsWith('/hotspots')) json = { market: 'CN', indices: [], sectors: [], leaders: [], laggards: [], active: [],
          breadth: { total: 2, advancers: 1, decliners: 1, flat: 0 }, summary: { mode: 'proxy', breadth_ratio: 50 }, updated_at: new Date().toISOString() };
        else if (url.pathname.endsWith('/news')) json = { market: 'ALL', keywords: [], items: [], updated_at: new Date().toISOString() };
        await route.fulfill({ json });
      });
      const base = process.env.PREVIEW_URL || 'http://127.0.0.1:5173';
      await page.goto(`${base}/?ticker=600519&period=1mo&chart=candles&interval=1d`);
      const chart = page.locator('.professional-chart');
      const count = async expected => page.waitForFunction(value => document.querySelector('.professional-chart')?.dataset.levelCount === String(value), expected);
      const ready = async () => page.locator('.professional-chart[data-candle-count="80"]').waitFor();
      const more = () => page.getByRole('button', { name: '更多图表工具', exact: true });
      const action = async label => {
        if (label === '清除画线') {
          await action('画线列表');
          await page.getByRole('button', { name: '清除画线', exact: true }).click();
          await page.getByRole('button', { name: '关闭画线列表', exact: true }).click();
        } else if (width <= 600 && ['重做画线', '画线列表', '保存图表', '全屏图表'].includes(label)) {
          await more().tap();
          await page.getByRole('menuitem', { name: label, exact: true }).click();
        } else await page.getByRole('button', { name: label, exact: true }).click();
      };
      const draw = async () => {
        await page.getByRole('button', { name: '水平线', exact: true }).click();
        const canvas = page.locator('.professional-canvas');
        await canvas.scrollIntoViewIfNeeded();
        const bounds = await canvas.boundingBox();
        await page.mouse.click(bounds.x + bounds.width * .45, bounds.y + 120);
      };
      await ready(); await count(1);
      if (width <= 1024) {
        const button = await page.getByRole('button', { name: '水平线', exact: true }).boundingBox();
        assert(button.width >= 40 && button.height >= 40, 'Touch drawing controls must remain easy to tap');
      }
      assert(await page.getByRole('button', { name: '撤销画线', exact: true }).isDisabled());
      await draw(); await count(2);
      await action('撤销画线'); await count(1);
      await action('重做画线'); await count(2);
      const cameraBounds = await canvasBoundsFor(page);
      await page.mouse.move(cameraBounds.x + cameraBounds.width * .4, cameraBounds.y + 100);
      await page.mouse.wheel(0, -240);
      await page.waitForTimeout(150);
      const savedCamera = await chart.getAttribute('data-visible-from');
      await action('清除画线'); await count(0);
      await action('撤销画线'); await count(2);
      assert.equal(await chart.getAttribute('data-visible-from'), savedCamera, 'Editing drawings must retain the chart zoom');
      const canvas = page.locator('.professional-canvas');
      await canvas.focus();
      for (const [key, expected] of [['Control+Shift+z', 0], ['Control+z', 2], ['Control+y', 0], ['Meta+z', 2]]) {
        await page.keyboard.press(key); await count(expected);
      }
      await page.getByRole('button', { name: '设置', exact: true }).click();
      await page.getByRole('button', { name: '添加接口', exact: true }).click();
      await page.getByRole('textbox', { name: '接口名称', exact: true }).fill('Drawing fixture');
      await page.keyboard.press('Control+z');
      await count(2);
      assert.equal(await page.locator('dialog[open]').count(), 1);
      await page.getByRole('button', { name: '关闭设置', exact: true }).click();
      await page.getByRole('group', { name: '时间范围', exact: true }).getByRole('button', { name: '3月', exact: true }).click();
      await ready(); await count(2);
      await action('撤销画线'); await count(1);
      await action('重做画线'); await count(2);
      await page.locator('.watch-select').filter({ hasText: '300059' }).click();
      await ready(); await count(1);
      assert(await page.getByRole('button', { name: '撤销画线', exact: true }).isDisabled());
      await draw(); await count(2);
      await page.locator('.watch-select').filter({ hasText: '600519' }).click();
      await ready(); await count(2);
      await action('撤销画线'); await count(1);
      await page.reload(); await ready(); await count(1);
      assert(await page.getByRole('button', { name: '撤销画线', exact: true }).isDisabled());

      if (width <= 600) {
        await more().tap();
        const menu = page.getByRole('menu', { name: '图表工具', exact: true });
        const bounds = await menu.boundingBox();
        assert(bounds.x >= 0 && bounds.x + bounds.width <= width);
        assert(bounds.y >= 0 && bounds.y + bounds.height <= 1000);
        await page.keyboard.press('End');
        assert.equal(await page.evaluate(() => document.activeElement.textContent), '全屏图表');
        await page.keyboard.press('Escape');
        assert.equal(await more().getAttribute('aria-expanded'), 'false');
        await action('全屏图表');
        await page.locator('.professional-chart.is-expanded').waitFor();
        await more().tap(); await page.keyboard.press('Escape');
        assert.equal(await page.locator('.professional-chart.is-expanded').count(), 1, 'Escape should close the menu before leaving fullscreen');
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('.professional-chart.is-expanded').count(), 0);
        const download = page.waitForEvent('download');
        await action('保存图表');
        assert((await download).suggestedFilename().startsWith('600519-'));
      }
      await draw(); await count(2);
      const peer = await context.newPage();
      await peer.goto(`${base}/zpboard.png`);
      await peer.evaluate(() => localStorage.setItem('marketdesk:levels:600519', '[112.5]'));
      await page.bringToFront(); await count(1);
      assert(await page.getByRole('button', { name: '撤销画线', exact: true }).isDisabled());
      await peer.evaluate(() => localStorage.setItem('marketdesk:levels:600519', '{bad'));
      await page.waitForTimeout(100); await count(1);
      await peer.evaluate(() => localStorage.setItem('marketdesk:levels:600519', '[112.5]'));
      await peer.close();
      await page.getByRole('button', { name: '设置', exact: true }).click();
      await page.getByRole('tab', { name: '语言', exact: true }).click();
      await page.getByRole('button', { name: 'English', exact: true }).click();
      await page.getByRole('button', { name: 'Close settings', exact: true }).click();
      assert.equal(await page.getByRole('button', { name: 'Undo drawing', exact: true }).count(), 1);
      if (width <= 600) {
        await page.getByRole('button', { name: 'More chart tools', exact: true }).tap();
        await page.getByRole('menuitem', { name: 'Drawing list', exact: true }).waitFor();
      }
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(errors, []);
      await chart.screenshot({ path: `.local/drawing-tools-${width}.png` });
      const observed = { width, undoRedoAndClear: true, keyboardShortcuts: true, settingsTypingIsolated: true, chartZoomRetained: true,
        historyAcrossPeriodsAndStocks: true, savedLinesSurviveReload: true, externalEditsDoNotReuseUndo: true,
        corruptExternalEditsIgnored: true, englishLabels: true, compactMenu: width <= 600 };
      report.push(observed); console.log(JSON.stringify(observed));
      await context.close();
    }
    fs.writeFileSync('reports/drawing-history-check.json', JSON.stringify({ controlled: true,
      preview_url: process.env.PREVIEW_URL || 'http://127.0.0.1:5173', report }, null, 2));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });

async function canvasBoundsFor(page) {
  const canvas = page.locator('.professional-canvas');
  await canvas.scrollIntoViewIfNeeded();
  return canvas.boundingBox();
}
