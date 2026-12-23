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
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url());
        let json = { results: [] };
        if (url.pathname.endsWith('/news')) json = { market: 'ALL', keywords: [], updated_at: new Date().toISOString(),
          items: Array.from({ length: 80 }, (_, i) => ({ title: `Headline ${i}`, summary: `Story ${i}`,
            market: 'ALL', source: 'Fixture', published_at: new Date().toISOString() })) };
        else if (url.pathname.endsWith('/quote')) json = { ticker: url.pathname.split('/')[4], price: 100, volume: 1000, change_percent: 1 };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/history')) json = { ticker: url.pathname.split('/')[4], data: [], interval: '1m' };
        else if (url.pathname.endsWith('/hotspots')) json = { market: 'US', indices: [], sectors: [], leaders: [], laggards: [], active: [], breadth: { total: 0, advancers: 0, decliners: 0, flat: 0 }, summary: {} };
        await route.fulfill({ json });
      });
      await page.goto(`${process.env.PREVIEW_URL || 'http://127.0.0.1:5175'}/?view=news&market=US`);
      const top = page.getByRole('button', { name: '返回顶部', exact: true });
      const nav = page.getByRole('navigation', { name: '主导航', exact: true });
      await page.locator('.news-feed button').last().waitFor();
      assert.equal(await top.count(), 0);
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      await top.waitFor();
      const layout = await page.evaluate(() => {
        const nav = document.querySelector('.primary-nav').getBoundingClientRect();
        const top = document.querySelector('.back-to-top').getBoundingClientRect();
        const last = [...document.querySelectorAll('.news-feed button')].at(-1).getBoundingClientRect();
        return { nav: nav.toJSON(), top: top.toJSON(), last: last.toJSON(), width: innerWidth, scrollWidth: document.documentElement.scrollWidth };
      });
      assert(layout.scrollWidth <= width + 1);
      if (width < 760) {
        assert.equal(layout.nav.bottom, 900);
        assert(layout.top.bottom < layout.nav.top);
        assert(layout.last.bottom <= layout.nav.top);
      }
      await page.screenshot({ path: `.local/mobile-navigation-${width}.png` });
      await page.locator('.news-feed button').last().click();
      await page.locator('dialog[open]').waitFor();
      assert.equal(await top.isVisible(), false);
      await page.getByRole('button', { name: '关闭新闻', exact: true }).click();
      await top.waitFor();
      await top.click();
      await page.waitForFunction(() => scrollY === 0);
      assert(await page.locator('main').evaluate(el => el === document.activeElement));
      await page.waitForFunction(() => !document.querySelector('.back-to-top'));
      await page.locator('.news-feed button').nth(40).focus();
      await top.waitFor();
      const readingScroll = await page.evaluate(() => scrollY);
      await nav.getByRole('button', { name: '市场', exact: true }).click();
      await page.locator('.markets-page').waitFor();
      await page.goBack();
      await page.waitForFunction(y => Math.abs(scrollY - y) <= 2, readingScroll);
      assert.equal(await nav.getByRole('button', { name: '情报', exact: true }).getAttribute('aria-current'), 'page');
      await nav.getByRole('button', { name: '研究台', exact: true }).click();
      await page.locator('.instrument-title').waitFor();
      await page.keyboard.press('f');
      await page.locator('.app-shell.is-immersive').waitFor();
      assert.equal(await nav.isVisible(), false);
      assert.equal(await top.count(), 0);
      await page.keyboard.press('Escape');
      assert.equal(await nav.isVisible(), true);
      assert.deepEqual(errors, []);
      report.push({ width, layout, errors, topFocus: true, modalHidden: true, readingRestored: true, focusModeHidden: true });
      await page.close();
    }
    fs.writeFileSync('reports/mobile-navigation-check.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report.map(({ layout, ...item }) => ({ ...item, viewportWidth: layout.width })), null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
