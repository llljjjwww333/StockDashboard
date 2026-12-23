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
      const failing = new Set(['quote', 'history', 'news', 'market', 'indices', 'trend', 'boards', 'members']);
      const gates = new Map();
      page.on('pageerror', error => errors.push(error.message));
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
        let group = '', json = { results: [] };
        if (url.pathname.endsWith('/quote')) { group = 'quote'; json = { ticker, price: 100, change_percent: 1, volume: 1000 }; }
        else if (url.pathname.endsWith('/history')) { group = ticker === 'SH000001' ? 'trend' : 'history'; json = { ticker, interval: url.searchParams.get('interval'), data: Array.from({ length: 5 }, (_, i) => ({ timestamp: new Date(Date.UTC(2026, 10, 6, 14, i)).toISOString(), open: 100, high: 102, low: 99, close: 101, volume: 1000 })) }; }
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/hotspots')) { group = 'market'; json = { market: url.searchParams.get('market'), indices: [], sectors: [], leaders: [], laggards: [], active: [], breadth: { total: 0, advancers: 0, decliners: 0, flat: 0 }, summary: { mode: 'full_market', breadth_ratio: 50 }, updated_at: new Date().toISOString() }; }
        else if (url.pathname.endsWith('/indices')) { group = 'indices'; json = { rows: [{ ticker: 'SH000001', name: '上证指数', price: 3600, change_percent: 1, volume: 1000 }] }; }
        else if (url.pathname.endsWith('/boards')) { group = 'boards'; json = { rows: [{ ticker: 'BK1001', name: '半导体', price: 1000, change_percent: 1, volume: 1000, amount: 1e6 }], total: 1, page: 1, page_size: 24, source: 'Fixture', updated_at: new Date().toISOString() }; }
        else if (url.pathname.endsWith('/members')) { group = 'members'; json = { rows: [{ ticker: '600001', name: '成员', price: 10, change_percent: 1, volume: 1000 }], total: 1, page: 1, page_size: 12, source: 'Fixture', updated_at: new Date().toISOString() }; }
        else if (url.pathname.endsWith('/news')) { group = 'news'; json = { market: 'ALL', keywords: [], updated_at: new Date().toISOString(), items: [{ title: 'Recovered headline', summary: 'Recovered story', source: 'Fixture', market: 'ALL', published_at: new Date().toISOString() }] }; }
        if (group) requests.push(group);
        if (failing.has(group)) { await route.fulfill({ status: 503, json: { detail: 'Temporary failure' } }); return; }
        const gate = gates.get(group);
        if (gate) { gate.started(); await gate.wait; }
        await route.fulfill({ json });
      });
      const recover = async (group, label) => {
        const button = page.getByRole('button', { name: label, exact: true });
        await button.waitFor();
        let started, release;
        const began = new Promise(resolve => { started = resolve; });
        const wait = new Promise(resolve => { release = resolve; });
        gates.set(group, { started, wait });
        const before = requests.filter(value => value === group).length;
        failing.delete(group);
        await button.click();
        await began;
        await page.waitForFunction(label => [...document.querySelectorAll('button')].find(button => button.getAttribute('aria-label') === label)?.disabled, label);
        assert(await button.isDisabled());
        assert.equal(await button.getAttribute('aria-busy'), 'true');
        await page.waitForTimeout(100);
        assert.equal(requests.filter(value => value === group).length, before + 1);
        release();
        gates.delete(group);
        await button.waitFor({ state: 'hidden' });
      };
      const base = process.env.PREVIEW_URL || 'http://127.0.0.1:5175';
      await page.goto(base);
      await recover('quote', '重试行情');
      await page.locator('.hero-quote > strong').filter({ hasText: '$100.00' }).waitFor();
      await recover('history', '重试图表');
      await recover('news', '重试资讯');
      failing.add('history');
      await page.context().setOffline(true);
      await page.getByRole('button', { name: '重试图表', exact: true }).waitFor();
      await page.context().setOffline(false);
      await recover('history', '重试图表');
      await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '情报', exact: true }).click();
      await page.getByText('Recovered headline', { exact: true }).waitFor();
      failing.add('news');
      await page.context().setOffline(true);
      await page.getByRole('button', { name: '重试资讯', exact: true }).waitFor();
      assert.equal(await page.locator('.news-feed button').count(), 1);
      await page.context().setOffline(false);
      await page.getByText('保留上次数据', { exact: false }).first().waitFor();
      await page.screenshot({ path: `.local/resource-retry-news-${width}.png` });
      await recover('news', '重试资讯');
      assert.equal(await page.locator('.news-feed button').count(), 1);
      await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '市场', exact: true }).click();
      await recover('market', '重试市场');
      await page.getByRole('button', { name: 'A 股', exact: true }).click();
      await page.getByRole('button', { name: '重试板块', exact: true }).waitFor();
      const size = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth }));
      assert(size.scrollWidth <= width + 1);
      await page.screenshot({ path: `.local/resource-retry-market-${width}.png`, fullPage: true });
      await recover('indices', '重试指数');
      await recover('trend', '重试指数走势');
      await recover('boards', '重试板块');
      await recover('members', '重试成分股');
      await page.locator('.cn-stock-rows').getByText('成员', { exact: true }).waitFor();
      assert.deepEqual(errors, []);
      report.push({ width, errors, recovered: ['quote', 'history', 'news', 'market', 'indices', 'trend', 'boards', 'members'], retainedCachedNews: true, manualRefreshBypassesFreshHistory: true, singleRequestWhileBusy: true });
      await page.close();
    }
    fs.writeFileSync('reports/resource-retry-check.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
