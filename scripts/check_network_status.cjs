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
      let generation = 1, stream;
      page.on('pageerror', error => errors.push(error.message));
      await page.routeWebSocket('**/ws/stock-updates', socket => {
        stream = socket;
        socket.onMessage(raw => { if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}'); });
      });
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
        requests.push(url.pathname);
        let json = { results: [] };
        if (url.pathname.endsWith('/news')) json = { market: 'ALL', keywords: [], updated_at: new Date().toISOString(), items: [{ title: `Headline ${generation}`, summary: 'Retained story', market: 'ALL', source: 'Fixture', published_at: new Date().toISOString() }] };
        else if (url.pathname.endsWith('/quote')) json = { ticker, price: 100, volume: 1000, change_percent: 1 };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/history')) json = { ticker, data: [], interval: '1m' };
        else if (url.pathname.endsWith('/search')) json = { results: [{ ticker: 'AAPL', name: 'Apple' }] };
        await route.fulfill({ json });
      });
      await page.clock.install();
      await page.goto(`${process.env.PREVIEW_URL || 'http://127.0.0.1:5175'}/?view=news&market=US`);
      await page.getByText('Headline 1', { exact: true }).waitFor();
      await page.context().setOffline(true);
      await page.locator('.connection-banner[data-online="false"]').waitFor();
      const retry = page.getByRole('button', { name: '重试资讯', exact: true });
      await retry.waitFor();
      assert(await retry.isDisabled());
      assert.equal(await retry.innerText(), '等待网络');
      assert.equal(await page.locator('.news-feed button').count(), 1);
      assert.equal((await page.locator('.sidebar-footer span').innerText()).trim(), '离线');
      const offlineCount = requests.length;
      await page.clock.runFor(65000);
      assert.equal(requests.length, offlineCount);
      const search = page.getByRole('combobox', { name: '搜索股票', exact: true });
      await search.fill('AAPL');
      await page.clock.runFor(300);
      await page.getByText('当前离线，请恢复网络后搜索', { exact: true }).waitFor();
      assert.equal(requests.length, offlineCount);
      assert(await page.locator('.search-feedback button').isDisabled());
      const offlineRequests = requests.length - offlineCount;
      await page.screenshot({ path: `.local/network-offline-${width}.png` });
      await page.evaluate(() => {
        localStorage.setItem('marketdesk:language:v1', 'en');
        dispatchEvent(new StorageEvent('storage', { key: 'marketdesk:language:v1' }));
      });
      assert((await page.locator('.connection-banner').innerText()).includes('You are offline'));
      assert.equal(await page.locator('.search-feedback button').innerText(), 'Waiting for network');
      generation = 2;
      await page.context().setOffline(false);
      await page.clock.runFor(300);
      await page.getByRole('option').filter({ hasText: 'AAPL' }).waitFor();
      await page.getByText('Headline 2', { exact: true }).waitFor();
      assert.equal(await page.getByRole('combobox', { name: 'Search stocks', exact: true }).inputValue(), 'AAPL');
      assert.equal(await page.locator('.connection-banner[data-online="false"]').count(), 0);
      await page.keyboard.press('Escape');
      stream.close();
      await page.locator('.connection-banner[data-online="true"]').waitFor();
      assert((await page.locator('.connection-banner').innerText()).includes('Live updates are disconnected'));
      assert.equal(await page.locator('.news-feed button').count(), 1);
      assert.deepEqual(errors, []);
      report.push({ width, errors, offlineRequests,
        existingNewsRetained: true, searchResumed: true, streamOutageDistinct: true });
      await page.close();
    }
    fs.writeFileSync('reports/network-status-check.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
