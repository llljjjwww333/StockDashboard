const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [];
  try {
    for (const width of [1440, 390, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [], views = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => {
        localStorage.setItem('stock-dashboard-watchlist', JSON.stringify({ version: 0, state: {
          watchlist: Array.from({ length: 40 }, (_, i) => ({ ticker: `STK${i}`, name: `Stock ${i}`, market: 'US' })), selectedTicker: 'STK0',
        } }));
      });
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
        let json = { results: [] };
        if (url.pathname.endsWith('/quote')) json = { ticker, price: 100, volume: 1000, change_percent: 1 };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/history')) json = { ticker, data: [], interval: '1m' };
        else if (url.pathname.endsWith('/news')) json = { market: 'ALL', items: [{ title: 'Headline', summary: 'Story', source: 'Fixture', market: 'ALL', published_at: new Date().toISOString() }], keywords: [], updated_at: new Date().toISOString() };
        else if (url.pathname.endsWith('/hotspots')) json = { market: 'US', indices: [], sectors: [], leaders: [], laggards: [], active: [], breadth: { total: 0, advancers: 0, decliners: 0, flat: 0 }, summary: { mode: 'full_market', breadth_ratio: 0 }, updated_at: new Date().toISOString() };
        await route.fulfill({ json });
      });
      const base = process.env.PREVIEW_URL || 'http://127.0.0.1:5175';
      for (const view of ['overview', 'markets', 'news']) {
        await page.goto(`${base}/?view=${view}&market=US`);
        await page.locator('main h1').waitFor();
        const skip = page.getByRole('link', { name: '跳到主内容', exact: true });
        const before = await skip.boundingBox();
        assert(before.y + before.height < 0);
        await page.keyboard.press('Tab');
        assert(await skip.evaluate(el => el === document.activeElement));
        const shown = await skip.boundingBox();
        assert(shown.y >= 0 && shown.x >= 0 && shown.x + shown.width <= width);
        const historyLength = await page.evaluate(() => history.length);
        const url = page.url();
        await page.keyboard.press('Enter');
        assert(await page.locator('main').evaluate(el => el === document.activeElement));
        assert.equal(await page.evaluate(() => history.length), historyLength);
        assert.equal(page.url(), url);
        const heading = await page.locator('main h1').boundingBox();
        const stickyBottom = width > 760 ? (await page.locator('.topbar').boundingBox()).y + (await page.locator('.topbar').boundingBox()).height : 0;
        assert(heading.y >= stickyBottom - 1 && heading.y + heading.height <= 900);
        await page.keyboard.press('Tab');
        assert(await page.evaluate(() => document.activeElement.closest('main') !== null));
        views.push({ view, noExtraHistory: true, headingVisible: true, nextTabInMain: true });
      }
      // Native selects and source links share the visible keyboard focus treatment.
      const scope = page.getByRole('combobox', { name: '资讯市场', exact: true });
      await scope.focus();
      const outline = await scope.evaluate(el => getComputedStyle(el).outlineStyle);
      assert.equal(outline, 'solid');
      await page.evaluate(() => {
        localStorage.setItem('marketdesk:language:v1', 'en');
        dispatchEvent(new StorageEvent('storage', { key: 'marketdesk:language:v1' }));
      });
      await page.getByRole('link', { name: 'Skip to main content', exact: true }).focus();
      await page.screenshot({ path: `.local/skip-navigation-${width}.png` });
      assert.deepEqual(errors, []);
      report.push({ width, views, outline, errors });
      await page.close();
    }
    fs.writeFileSync('reports/skip-navigation-check.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
