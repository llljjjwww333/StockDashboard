const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [];
  try {
    for (const width of [1440, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url());
        let json = { results: [] };
        if (url.pathname.endsWith('/news')) json = { market: 'ALL', keywords: [], updated_at: new Date().toISOString(),
          items: Array.from({ length: 100 }, (_, i) => ({ title: `${i % 2 ? 'Bank' : 'Chip'} headline ${i}`,
            summary: `Story ${i}`, market: 'ALL', source: i % 3 ? 'Wire A' : 'Wire B', published_at: new Date(Date.UTC(2026, 10, 8, 3, 30 - i)).toISOString() })) };
        else if (url.pathname.endsWith('/quote')) json = { ticker: url.pathname.split('/')[4], price: 100, volume: 1000, change_percent: 1 };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/history')) json = { ticker: url.pathname.split('/')[4], data: [], interval: '1m' };
        else if (url.pathname.endsWith('/hotspots')) json = { market: 'US', indices: [], sectors: [], leaders: [], laggards: [], active: [], breadth: { total: 0, advancers: 0, decliners: 0, flat: 0 }, summary: {} };
        await route.fulfill({ json });
      });
      await page.goto(`${process.env.PREVIEW_URL || 'http://127.0.0.1:5175'}/?view=news&market=US`);
      await page.locator('.news-feed button').last().waitFor();
      const query = page.getByRole('textbox', { name: '筛选财经新闻', exact: true });
      const source = page.getByRole('combobox', { name: '新闻来源', exact: true });
      const initialHistory = await page.evaluate(() => history.length);
      await query.fill('Chip');
      await source.selectOption('Wire A');
      const count = await page.locator('.news-feed button').count();
      assert.equal(count, 33);
      assert.equal(await page.evaluate(() => history.length), initialHistory);
      await page.locator('.news-feed button').nth(20).focus();
      await page.waitForTimeout(100);
      const scroll = await page.evaluate(() => scrollY);
      assert(scroll > 500);
      await page.keyboard.press('2');
      await page.locator('.markets-page').waitFor();
      await page.goBack();
      await query.waitFor();
      assert.equal(await query.inputValue(), 'Chip');
      assert.equal(await source.inputValue(), 'Wire A');
      assert.equal(await page.locator('.news-feed button').count(), count);
      await page.waitForFunction(top => Math.abs(scrollY - top) <= 2, scroll);
      await page.reload();
      await query.waitFor();
      assert.equal(await query.inputValue(), 'Chip');
      assert.equal(await source.inputValue(), 'Wire A');
      await page.waitForFunction(top => Math.abs(scrollY - top) <= 2, scroll);
      await page.keyboard.press('1');
      await page.locator('.instrument-title').waitFor();
      await page.keyboard.press('3');
      await query.waitFor();
      assert.equal(await query.inputValue(), 'Chip');
      assert.equal(await source.inputValue(), 'Wire A');

      // Each market navigation entry retains its own filter snapshot.
      await page.getByRole('button', { name: 'A 股', exact: true }).click();
      await query.fill('Bank');
      await source.selectOption('Wire B');
      await page.goBack();
      assert.equal(await query.inputValue(), 'Chip');
      assert.equal(await source.inputValue(), 'Wire A');
      await page.goForward();
      assert.equal(await query.inputValue(), 'Bank');
      assert.equal(await source.inputValue(), 'Wire B');
      await page.getByRole('button', { name: '清除筛选', exact: true }).click();
      assert.equal(await query.inputValue(), '');
      assert.equal(await source.inputValue(), 'ALL');
      assert.equal(await page.locator('.news-feed button').count(), 100);
      await page.reload();
      await query.waitFor();
      assert.equal(await query.inputValue(), '');
      assert.equal(await source.inputValue(), 'ALL');
      assert.deepEqual(errors, []);
      report.push({ width, count, scroll, errors, reloadRestored: true, marketEntriesIndependent: true, editsReplaceHistory: true });
      await page.close();
    }
    fs.writeFileSync('reports/news-filters-check.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
