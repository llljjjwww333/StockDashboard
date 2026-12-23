const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [], releases = [];
  const failureKind = process.env.CHART_MODULE_FAILURE === 'css' ? 'css' : 'js';
  const buildDir = path.resolve(process.env.CHART_MODULE_BUILD || 'frontend/dist');
  const html = fs.readFileSync(path.join(buildDir, 'index.html'), 'utf8');
  const oldHtml = html.replace(/(src="\/assets\/index-[^"]+\.js)(")/, '$1?release=old$2');
  try {
    const scenarios = process.env.CHART_MODULE_SCENARIOS?.split(',') || (process.env.CHART_MODULE_BASELINE ? ['same-version'] : ['new-version', 'same-version', 'persistent-failure', 'leave-during-probe', 'dialog-during-probe']);
    for (const width of [1440, 390]) for (const scenario of scenarios) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      const errors = [];
      let navigations = 0, probes = 0, releaseProbe;
      const heldProbe = new Promise(resolve => { releaseProbe = resolve; releases.push(resolve); });
      page.on('pageerror', e => errors.push(e.message));
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.pathname.startsWith('/api/v1/')) {
          const ticker = url.pathname.split('/')[4];
          let json = { results: [] };
          if (url.pathname.endsWith('/history')) json = { ticker, interval: '1d', price_type: 'ohlc', source: 'Fixture', data: Array.from({ length: 80 }, (_, i) => ({
            timestamp: new Date(Date.UTC(2026, 6, i + 1)).toISOString(), open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i, volume: 1000 })) };
          else if (url.pathname.endsWith('/quote')) json = { ticker, price: 180, change_percent: 1, volume: 1000 };
          else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
          else if (url.pathname.endsWith('/news')) json = { market: 'ALL', items: [], keywords: [], updated_at: new Date().toISOString() };
          else if (url.pathname.endsWith('/hotspots')) json = { market: 'US', indices: [], sectors: [], leaders: [], laggards: [], active: [],
            breadth: { total: 2, advancers: 1, decliners: 1, flat: 0 }, summary: { mode: 'proxy', breadth_ratio: 50 }, updated_at: new Date().toISOString() };
          return route.fulfill({ json });
        }
        if (url.pathname === '/') {
          if (route.request().isNavigationRequest()) navigations++;
          else { probes++; if (scenario === 'leave-during-probe' || scenario === 'dialog-during-probe') await heldProbe; }
          const body = scenario !== 'same-version' && navigations === 1 && route.request().isNavigationRequest() ? oldHtml : html;
          try { return await route.fulfill({ contentType: 'text/html', body }); } catch { return; }
        }
        if (/\/ProfessionalChart-[^/]+\.(js|css)$/.test(url.pathname) && url.pathname.endsWith(`.${failureKind}`) &&
          (navigations === 1 || scenario === 'persistent-failure')) {
          return route.fulfill({ status: 404, contentType: 'text/plain', body: 'Previous chart module unavailable' });
        }
        const file = path.resolve(buildDir, `.${decodeURIComponent(url.pathname)}`);
        if (file.startsWith(buildDir + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) return route.fulfill({ path: file });
        return route.continue();
      });
      await page.goto('http://127.0.0.1:5175/?ticker=AAPL&period=3mo&chart=line');
      await page.locator('.market-chart svg').first().waitFor();
      await page.getByRole('group', { name: '图表类型', exact: true }).getByRole('button', { name: 'K线', exact: true }).click();
      if (process.env.CHART_MODULE_BASELINE) {
        await page.waitForFunction(() => document.querySelector('#root')?.children.length === 0);
        const observed = { width, scenario, appVisible: await page.locator('.app-shell').count() > 0, errors };
        report.push(observed); console.log(JSON.stringify(observed)); await page.close(); continue;
      }
      if (scenario === 'new-version') {
        await page.locator('.professional-chart[data-candle-count="80"]').waitFor();
        assert.equal(navigations, 2);
        assert.equal(new URL(page.url()).searchParams.get('ticker'), 'AAPL');
        assert.equal(new URL(page.url()).searchParams.get('chart'), 'candles');
        assert.equal(new URL(page.url()).searchParams.get('period'), '3mo');
      } else if (scenario === 'same-version') {
        await page.getByRole('button', { name: '重新加载', exact: true }).waitFor();
        assert.equal(await page.locator('.app-shell').count(), 1);
        assert.equal(navigations, 1);
        if (process.env.CHART_MODULE_ENGLISH) {
          await page.getByRole('button', { name: '设置', exact: true }).click();
          await page.getByRole('tab', { name: '语言', exact: true }).click();
          await page.getByRole('button', { name: 'English', exact: true }).click();
          await page.getByRole('button', { name: 'Close settings', exact: true }).click();
          await page.getByText('Candlestick chart unavailable', { exact: true }).waitFor();
        }
        await page.getByRole('button', { name: process.env.CHART_MODULE_ENGLISH ? 'Reload' : '重新加载', exact: true }).click();
        await page.locator('.professional-chart[data-candle-count="80"]').waitFor();
        assert.equal(navigations, 2);
      } else if (scenario === 'persistent-failure') {
        await page.waitForFunction(() => {
          const src = document.querySelector('script[type="module"]')?.src;
          return src && !src.includes('release=old');
        });
        await page.getByRole('button', { name: '重新加载', exact: true }).waitFor();
        await page.waitForTimeout(500);
        assert.equal(navigations, 2, 'Persistent failure must not enter a reload loop');
        assert.equal(await page.locator('.primary-nav').count(), 1);
      } else if (scenario === 'dialog-during-probe') {
        for (let i = 0; probes === 0 && i < 100; i++) await page.waitForTimeout(10);
        assert.equal(probes, 1);
        await page.getByRole('button', { name: '设置', exact: true }).click();
        await page.locator('dialog[open]').waitFor();
        await page.getByRole('button', { name: '添加接口', exact: true }).click();
        await page.getByRole('textbox', { name: '接口名称', exact: true }).fill('Unsaved recovery fixture');
        await page.getByLabel('API Key', { exact: true }).fill('controlled-unsaved-key');
        releaseProbe();
        await page.waitForTimeout(600);
        assert.equal(navigations, 1, 'Automatic recovery must not discard an open settings dialog');
        assert.equal(await page.locator('dialog[open]').count(), 1);
        assert.equal(await page.getByRole('textbox', { name: '接口名称', exact: true }).inputValue(), 'Unsaved recovery fixture');
        assert.equal(await page.getByLabel('API Key', { exact: true }).inputValue(), 'controlled-unsaved-key');
      } else {
        for (let i = 0; probes === 0 && i < 100; i++) await page.waitForTimeout(10);
        assert.equal(probes, 1);
        await page.locator('.primary-nav').getByRole('button', { name: '情报', exact: true }).click();
        await page.locator('.news-page').waitFor();
        releaseProbe();
        await page.waitForTimeout(500);
        assert.equal(navigations, 1, 'Leaving the chart must cancel automatic recovery');
        assert.equal(await page.locator('.news-page').count(), 1);
      }
      assert.deepEqual(errors, []);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const observed = { width, scenario, failureKind, navigations, versionProbes: probes, appVisible: true, errors };
      report.push(observed); console.log(JSON.stringify(observed));
      await page.close();
    }
    fs.writeFileSync(`reports/chart-module-${process.env.CHART_MODULE_BASELINE ? 'before' : failureKind === 'css' ? 'css-check' : 'check'}.json`,
      JSON.stringify({ controlled: true, buildDir, checked_at: new Date().toISOString(), report }, null, 2));
  } finally { for (const release of releases) release(); await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
