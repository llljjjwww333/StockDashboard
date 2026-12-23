const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [];
  try {
    for (const width of [1440, 390, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => {
        if (!localStorage.getItem('stock-dashboard-watchlist')) localStorage.setItem('stock-dashboard-watchlist', JSON.stringify({ version: 0, state: {
          watchlist: ['AAPL', 'NVDA', 'TSLA'].map(ticker => ({ ticker, name: ticker, market: 'US' })), selectedTicker: 'AAPL',
        } }));
      });
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url());
        let json = { results: [] };
        if (url.pathname.endsWith('/quote')) json = { ticker: url.pathname.split('/')[4], price: 100, volume: 1000, change_percent: 1 };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/history')) json = { ticker: url.pathname.split('/')[4], data: [], interval: '1m' };
        else if (url.pathname.endsWith('/news')) json = { market: 'ALL', items: [], keywords: [] };
        else if (url.pathname.endsWith('/hotspots')) json = { market: 'US', indices: [], sectors: [], leaders: [], laggards: [], active: [], breadth: { total: 0, advancers: 0, decliners: 0, flat: 0 }, summary: {} };
        await route.fulfill({ json });
      });
      const base = process.env.PREVIEW_URL || 'http://127.0.0.1:5175';
      const tickerIs = ticker => page.waitForFunction(value => document.querySelector('.instrument-title strong')?.textContent === value, ticker);
      await page.goto(`${base}/?ticker=AMD`);
      await tickerIs('AMD');
      await page.keyboard.press('j');
      await tickerIs('AAPL');
      await page.goBack();
      await tickerIs('AMD');
      await page.keyboard.press('k');
      await tickerIs('TSLA');
      await page.keyboard.press('j');
      await tickerIs('AAPL');
      await page.keyboard.press('/');
      const search = page.getByRole('combobox', { name: '搜索股票', exact: true });
      assert(await search.evaluate(el => el === document.activeElement));
      await search.fill('fjk?123');
      assert.equal(await page.locator('dialog[open]').count(), 0);
      assert.equal(await page.locator('.instrument-title strong').innerText(), 'AAPL');
      await search.press('Escape');
      assert.equal(await search.inputValue(), '');
      await page.keyboard.press('f');
      await page.locator('.app-shell.is-immersive').waitFor();
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.app-shell.is-immersive').count(), 0);

      await page.keyboard.press('?');
      await page.getByRole('tabpanel', { name: '使用帮助', exact: true }).waitFor();
      await page.screenshot({ path: `.local/keyboard-help-${width}.png` });
      const size = await page.locator('.settings-content').evaluate(el => ({ width: el.clientWidth, scrollWidth: el.scrollWidth }));
      assert(size.scrollWidth <= size.width + 1);
      await page.getByLabel('启用单键快捷操作', { exact: true }).uncheck();
      await page.getByRole('button', { name: '关闭设置', exact: true }).click();
      for (const key of ['j', 'k', '2', '3', 'f', '?', '/']) await page.keyboard.press(key);
      assert.equal(await page.locator('dialog[open]').count(), 0);
      assert.equal(await page.locator('.instrument-title strong').innerText(), 'AAPL');
      assert.equal(await page.locator('.app-shell.is-immersive').count(), 0);
      await page.reload();
      await page.keyboard.press('?');
      assert.equal(await page.locator('dialog[open]').count(), 0);
      await page.getByRole('button', { name: '设置', exact: true }).click();
      await page.getByRole('tab', { name: '使用帮助', exact: true }).click();
      assert.equal(await page.getByLabel('启用单键快捷操作', { exact: true }).isChecked(), false);
      await page.getByLabel('启用单键快捷操作', { exact: true }).check();
      await page.getByRole('tab', { name: '语言', exact: true }).click();
      await page.getByRole('button', { name: 'English', exact: true }).click();
      await page.getByRole('tab', { name: 'Help', exact: true }).click();
      await page.getByLabel('Enable single-key shortcuts', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Close settings', exact: true }).click();
      await page.keyboard.press('2');
      await page.locator('.markets-page').waitFor();
      assert.deepEqual(errors, []);
      report.push({ width, size, errors, previewEdges: true, typingProtected: true, shortcutsPersisted: true, translated: true });
      await page.close();
    }
    fs.writeFileSync('reports/keyboard-help-check.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
