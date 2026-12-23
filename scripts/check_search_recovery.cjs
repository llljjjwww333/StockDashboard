const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [];
  try {
    for (const width of [1440, 390, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [], requests = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url());
        let json = { results: [] };
        if (url.pathname.endsWith('/search')) {
          const query = url.searchParams.get('query'), market = url.searchParams.get('market');
          requests.push({ query, market });
          if (query === 'AAPL' && requests.filter(r => r.query === query).length === 1) {
            await route.fulfill({ status: 503, json: { detail: 'Temporary failure' } });
            return;
          }
          if (query === 'SLOW') await new Promise(resolve => setTimeout(resolve, 900));
          json = { results: query === 'NONE' ? [] : market === 'CN'
            ? [{ ticker: '600519', name: '贵州茅台' }]
            : [{ ticker: 'AAPL', name: 'Apple' }, { ticker: 'NVDA', name: 'NVIDIA' }] };
        } else if (url.pathname.endsWith('/quote')) json = { ticker: url.pathname.split('/')[4], price: 100, volume: 1000, change_percent: 1 };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/history')) json = { data: [], interval: '1m', ticker: url.pathname.split('/')[4] };
        else if (url.pathname.endsWith('/news')) json = { market: 'ALL', items: [], keywords: [] };
        else if (url.pathname.endsWith('/hotspots')) json = { market: url.searchParams.get('market'), indices: [], sectors: [], leaders: [], laggards: [], active: [], breadth: { total: 0, advancers: 0, decliners: 0, flat: 0 }, summary: {} };
        await route.fulfill({ json });
      });
      await page.goto(process.env.PREVIEW_URL || 'http://127.0.0.1:5173');
      const search = page.getByRole('combobox', { name: '搜索股票', exact: true });
      await search.fill('AAPL');
      await page.getByText('搜索暂不可用', { exact: true }).waitFor();
      assert.equal(await search.inputValue(), 'AAPL');
      await page.getByRole('button', { name: '重新搜索', exact: true }).click();
      await page.getByRole('option').filter({ hasText: 'AAPL' }).waitFor();
      assert.equal(requests.filter(r => r.query === 'AAPL').length, 2);
      assert(await search.evaluate(el => el === document.activeElement));
      await search.press('ArrowDown');
      await search.press('Enter');
      await page.locator('.instrument-title strong').filter({ hasText: /^NVDA$/ }).waitFor();
      assert.equal(await search.inputValue(), '');

      await search.fill('SLOW');
      const clearBounds = await page.getByRole('button', { name: '清空搜索', exact: true }).boundingBox();
      const searchBounds = await page.locator('.command-search').boundingBox();
      assert(clearBounds.x >= searchBounds.x && clearBounds.x + clearBounds.width <= searchBounds.x + searchBounds.width);
      await page.waitForFunction(() => document.querySelector('.search-results [role="status"]')?.textContent === '正在检索');
      await page.waitForTimeout(300);
      await page.getByRole('button', { name: '清空搜索', exact: true }).click();
      assert.equal(await search.inputValue(), '');
      assert(await search.evaluate(el => el === document.activeElement));
      await page.waitForTimeout(1000);
      assert.equal(await search.getAttribute('aria-expanded'), 'false');
      assert.equal(await page.locator('.search-options').getByRole('option').count(), 0);

      await search.fill('NONE');
      await page.getByText('没有找到匹配标的', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'A 股', exact: true }).click();
      assert.equal(await search.inputValue(), '');
      await search.fill('茅台');
      await page.getByRole('option').filter({ hasText: '600519' }).waitFor();
      assert.equal(await page.locator('.search-options').getByRole('option').count(), 1);
      assert.deepEqual(requests.at(-1), { query: '茅台', market: 'CN' });
      const dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
      assert(dimensions.document <= dimensions.viewport + 1);
      await page.screenshot({ path: `.local/search-recovery-${width}.png`, fullPage: true });
      await search.press('Escape');
      assert.equal(await search.getAttribute('aria-expanded'), 'false');

      const beforeComposition = requests.length;
      await search.focus();
      await search.dispatchEvent('compositionstart');
      await search.fill('maotai');
      await search.press('Enter');
      await page.waitForTimeout(300);
      assert.equal(requests.length, beforeComposition);
      assert.equal(await search.getAttribute('aria-expanded'), 'false');
      await search.fill('茅台');
      await search.dispatchEvent('compositionend', { data: '茅台' });
      await page.getByRole('option').filter({ hasText: '600519' }).waitFor();
      await search.press('Escape');

      await page.evaluate(() => {
        localStorage.setItem('marketdesk:language:v1', 'en');
        dispatchEvent(new StorageEvent('storage', { key: 'marketdesk:language:v1' }));
      });
      await page.getByRole('button', { name: 'US', exact: true }).click();
      await page.getByRole('combobox', { name: 'Search stocks', exact: true }).fill('NONE');
      await page.getByText('No matching stocks', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Clear search', exact: true }).click();
      assert.deepEqual(errors, []);
      report.push({ width, requests, dimensions, errors });
      await page.close();
    }
    fs.writeFileSync('reports/search-recovery-check.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
