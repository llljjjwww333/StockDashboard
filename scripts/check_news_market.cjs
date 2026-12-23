const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [];
  try {
    for (const width of [1440, 390, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [], markets = [], analyses = [];
      let releaseUS, usStarted;
      const usBegan = new Promise(resolve => { usStarted = resolve; });
      const usWait = new Promise(resolve => { releaseUS = resolve; });
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => {
        localStorage.setItem('marketdesk:ai-profiles:v1', JSON.stringify({ activeId: 'fixture', profiles: [{ id: 'fixture', name: 'Fixture', baseUrl: 'https://fixture.example/v1', model: 'fixture', protocol: 'chat', updatedAt: 1 }] }));
        sessionStorage.setItem('marketdesk:ai-keys:v1', JSON.stringify({ fixture: 'controlled-key' }));
      });
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
        let json = { results: [] };
        if (url.pathname.endsWith('/news')) {
          const market = url.searchParams.get('market');
          markets.push(market);
          if (market === 'US') { usStarted(); await usWait; }
          json = { market, updated_at: new Date().toISOString(), keywords: [], items: Array.from({ length: 2 }, (_, i) => ({
            title: `${market} Headline ${i}`, summary: `${market} Story ${i}`, source: `Wire ${market}`, market, published_at: new Date().toISOString(),
          })) };
        } else if (url.pathname.endsWith('/analyze')) {
          const body = route.request().postDataJSON();
          analyses.push(body);
          json = { scope: 'news', ticker: '', period: '1mo', interval: '1d', provider: 'Fixture', model: 'fixture',
            analyzed_at: new Date().toISOString(), summary: 'Selected market snapshot', outlook: '', drivers: [], watch: [], annotations: [], data: [],
            context: { bar_count: 0, news_count: body.news_items.length, indicators: {}, news_sources: [], news: [] } };
        } else if (url.pathname.endsWith('/quote')) json = { ticker, price: 100, volume: 1000, change_percent: 1 };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/history')) json = { ticker, data: [], interval: '1m' };
        else if (url.pathname.endsWith('/hotspots')) json = { market: url.searchParams.get('market'), indices: [], sectors: [], leaders: [], laggards: [], active: [], breadth: { total: 0, advancers: 0, decliners: 0, flat: 0 }, summary: { mode: 'full_market', breadth_ratio: 0 }, updated_at: new Date().toISOString() };
        await route.fulfill({ json });
      });
      await page.goto(`${process.env.PREVIEW_URL || 'http://127.0.0.1:5175'}/?view=news&market=US`);
      const scope = page.getByRole('combobox', { name: '资讯市场', exact: true });
      const source = page.getByRole('combobox', { name: '新闻来源', exact: true });
      const query = page.getByRole('textbox', { name: '筛选财经新闻', exact: true });
      await page.getByText('ALL Headline 0', { exact: true }).waitFor();
      await source.selectOption('Wire ALL');
      await scope.selectOption('US');
      await usBegan;
      assert.equal(await source.inputValue(), 'ALL');
      await scope.selectOption('CN');
      await page.getByText('CN Headline 0', { exact: true }).waitFor();
      releaseUS();
      await page.waitForTimeout(150);
      assert.equal(await page.getByText('US Headline 0', { exact: true }).count(), 0);
      await query.fill('Headline 0');
      await source.selectOption('Wire CN');
      await page.getByRole('button', { name: 'AI 分析', exact: true }).click();
      await page.locator('.analysis-summary').waitFor();
      assert.equal(analyses[0].market, 'CN');
      assert.equal(analyses[0].news_items.length, 1);
      assert.equal(analyses[0].news_items[0].title, 'CN Headline 0');
      await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '市场', exact: true }).click();
      await page.goBack();
      await scope.waitFor();
      assert.equal(await scope.inputValue(), 'CN');
      assert.equal(await source.inputValue(), 'Wire CN');
      assert.equal(await query.inputValue(), 'Headline 0');
      await page.reload();
      await scope.waitFor();
      assert.equal(await scope.inputValue(), 'CN');
      await page.getByText('CN Headline 0', { exact: true }).waitFor();
      const size = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth }));
      assert(size.scrollWidth <= width + 1);
      await page.screenshot({ path: `.local/news-market-${width}.png` });
      await page.getByRole('button', { name: '清除筛选', exact: true }).click();
      assert.equal(await scope.inputValue(), 'ALL');
      await page.getByText('ALL Headline 0', { exact: true }).waitFor();
      await page.evaluate(() => {
        localStorage.setItem('marketdesk:language:v1', 'en');
        dispatchEvent(new StorageEvent('storage', { key: 'marketdesk:language:v1' }));
      });
      await page.getByRole('combobox', { name: 'News market', exact: true }).waitFor();
      assert.deepEqual(errors, []);
      report.push({ width, markets, size, errors, lateOtherMarketIgnored: true, selectedMarketInAnalysis: true, historyAndReload: true });
      await page.close();
    }
    fs.writeFileSync('reports/news-market-check.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
