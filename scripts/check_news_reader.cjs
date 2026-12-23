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
      await page.context().route('https://news.example.com/**', route => route.fulfill({ contentType: 'text/html', body: '<title>Original fixture</title><p>Controlled source page</p>' }));
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
        let json = { results: [] };
        if (url.pathname.endsWith('/news')) json = { market: 'ALL', keywords: [], updated_at: new Date().toISOString(), items: Array.from({ length: 80 }, (_, i) => ({
          title: `Headline ${i}`, summary: i === 42 ? '' : ('新闻摘要内容，保留阅读位置。\n'.repeat(40)), market: 'ALL', source: 'Fixture', published_at: new Date().toISOString(),
          url: i === 41 ? 'javascript:alert(1)' : i === 42 ? null : `https://news.example.com/story/${i}?from=fixture`,
        })) };
        else if (url.pathname.endsWith('/quote')) json = { ticker, price: 100, volume: 1000, change_percent: 1 };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/history')) json = { ticker, data: [], interval: '1m' };
        else if (url.pathname.endsWith('/hotspots')) json = { market: 'US', indices: [], sectors: [], leaders: [], laggards: [], active: [], breadth: { total: 0, advancers: 0, decliners: 0, flat: 0 }, summary: {} };
        else if (url.pathname.endsWith('/search')) json = { results: [{ ticker: 'AAPL', name: 'Apple' }, { ticker: 'NVDA', name: 'NVIDIA' }] };
        await route.fulfill({ json });
      });
      await page.goto(`${process.env.PREVIEW_URL || 'http://127.0.0.1:5175'}/?view=news&market=US`);
      const story = page.locator('.news-feed button').nth(40);
      await story.focus();
      const scroll = await page.evaluate(() => scrollY);
      await story.click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      assert.equal(page.context().pages().length, 1);
      assert.equal(await dialog.getByRole('heading').innerText(), 'Headline 40');
      const link = dialog.getByRole('link', { name: '阅读原文（新窗口）', exact: true });
      assert.equal(await link.getAttribute('href'), 'https://news.example.com/story/40?from=fixture');
      const layout = await dialog.evaluate(el => {
        const article = el.querySelector('article'), footer = el.querySelector('footer');
        return { width: el.clientWidth, scrollWidth: el.scrollWidth, articleScrolls: article.scrollHeight > article.clientHeight,
          footerVisible: footer.getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom };
      });
      assert(layout.width + 1 >= layout.scrollWidth && layout.articleScrolls && layout.footerVisible);
      await page.screenshot({ path: `.local/news-reader-${width}.png` });
      const popupPromise = page.waitForEvent('popup');
      await link.click();
      const popup = await popupPromise;
      await popup.waitForLoadState();
      assert.equal(await popup.title(), 'Original fixture');
      assert.equal(await popup.evaluate(() => window.opener), null);
      await popup.close();
      await page.getByRole('button', { name: '关闭新闻', exact: true }).click();
      assert(await story.evaluate(el => el === document.activeElement));
      assert(Math.abs(await page.evaluate(() => scrollY) - scroll) <= 2);
      await page.locator('.news-feed button').nth(41).click();
      assert.equal(await dialog.getByRole('link').count(), 0);
      await page.keyboard.press('Escape');
      await page.locator('.news-feed button').nth(42).click();
      await page.getByText('该资讯未提供摘要', { exact: true }).waitFor();
      assert.equal(await dialog.getByRole('link').count(), 0);
      await page.keyboard.press('Escape');
      await story.click();
      await page.evaluate(() => {
        localStorage.setItem('marketdesk:language:v1', 'en');
        dispatchEvent(new StorageEvent('storage', { key: 'marketdesk:language:v1' }));
      });
      await dialog.getByRole('link', { name: 'Read original (new window)', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Close news', exact: true }).click();
      const search = page.getByRole('combobox', { name: 'Search stocks', exact: true });
      await search.fill('AAPL');
      const options = page.locator('.search-options');
      await options.getByRole('option').first().waitFor();
      const shadow = option => option.evaluate(el => getComputedStyle(el).boxShadow);
      assert.notEqual(await shadow(options.getByRole('option').first()), 'none');
      await search.press('ArrowDown');
      assert.equal(await shadow(options.getByRole('option').first()), 'none');
      assert.notEqual(await shadow(options.getByRole('option').nth(1)), 'none');
      await search.press('Enter');
      await page.locator('.instrument-title strong').filter({ hasText: /^NVDA$/ }).waitFor();
      assert.deepEqual(errors, []);
      report.push({ width, layout, errors, summaryBeforeExternal: true, sourcePopup: true, focusAndScrollRestored: true, searchHighlight: true });
      await page.close();
    }
    fs.writeFileSync('reports/news-reader-check.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
