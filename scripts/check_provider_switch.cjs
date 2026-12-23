const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [];
  try {
    for (const width of [1440, 390, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [], requests = [], tests = [];
      let releaseFirst, firstStarted;
      const firstBegan = new Promise(resolve => { firstStarted = resolve; });
      const firstWait = new Promise(resolve => { releaseFirst = resolve; });
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => {
        if (!localStorage.getItem('marketdesk:ai-profiles:v1')) localStorage.setItem('marketdesk:ai-profiles:v1', JSON.stringify({ activeId: 'one', profiles: [
          { id: 'one', name: 'First provider', baseUrl: 'https://first.example/v1', model: 'model-one', protocol: 'chat', apiKey: '', rememberKey: false, updatedAt: 1 },
          { id: 'two', name: 'Second provider', baseUrl: 'https://second.example/v1', model: 'model-two', protocol: 'anthropic', apiKey: '', rememberKey: false, updatedAt: 2 },
        ] }));
        sessionStorage.setItem('marketdesk:ai-keys:v1', JSON.stringify({ one: 'fixture-one', two: 'fixture-two' }));
      });
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
        let json = { results: [] };
        if (url.pathname.endsWith('/news')) json = { market: 'ALL', updated_at: new Date().toISOString(), keywords: [], items: [{ title: 'Headline', summary: 'Story', market: 'ALL', source: 'Fixture', published_at: new Date().toISOString() }] };
        else if (url.pathname.endsWith('/analyze')) {
          const body = route.request().postDataJSON(); requests.push(body);
          json = { scope: 'news', ticker: '', period: '1mo', interval: '1d', provider: body.settings.provider, model: body.settings.model,
            analyzed_at: new Date().toISOString(), summary: 'Selected provider response', outlook: '', drivers: [], watch: [], annotations: [], data: [], context: { bar_count: 0, news_count: 1, indicators: {}, news_sources: [], news: [] } };
        } else if (url.pathname.endsWith('/providers/test')) {
          const body = route.request().postDataJSON(); tests.push(body);
          if (tests.length === 1) { firstStarted(); await firstWait; }
          json = { ok: true, model: body.settings.model };
        } else if (url.pathname.endsWith('/quote')) json = { ticker, price: 100, volume: 1000, change_percent: 1 };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/history')) json = { ticker, data: [], interval: '1m' };
        await route.fulfill({ json });
      });
      await page.goto(`${process.env.PREVIEW_URL || 'http://127.0.0.1:5175'}/?view=news&market=US`);
      await page.getByRole('button', { name: '设置', exact: true }).click();
      const before = await page.evaluate(() => JSON.parse(localStorage.getItem('marketdesk:ai-profiles:v1')).profiles);
      await page.getByRole('button', { name: '使用 Second provider', exact: true }).click();
      assert.equal(await page.locator('.provider-form').count(), 0);
      const second = page.getByRole('button', { name: 'Second provider', exact: true });
      assert.equal(await second.getAttribute('aria-current'), 'true');
      assert(await second.evaluate(el => el === document.activeElement));
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('marketdesk:ai-profiles:v1')));
      assert.equal(saved.activeId, 'two');
      assert.deepEqual(saved.profiles, before);
      await page.screenshot({ path: `.local/provider-switch-${width}.png` });
      const bounds = await page.locator('.settings-content').evaluate(el => ({ width: el.clientWidth, scrollWidth: el.scrollWidth }));
      assert(bounds.scrollWidth <= bounds.width + 1);
      await second.click();
      await page.getByLabel('接口名称', { exact: true }).fill('Unsaved second');
      await page.getByRole('button', { name: '测试连接', exact: true }).click();
      await firstBegan;
      await page.getByRole('button', { name: '取消测试', exact: true }).click();
      await page.getByText('连接测试已取消', { exact: true }).waitFor();
      assert.equal(await page.getByLabel('接口名称', { exact: true }).inputValue(), 'Unsaved second');
      assert.equal(await page.getByLabel('API Key', { exact: true }).inputValue(), 'fixture-two');
      releaseFirst();
      await page.waitForTimeout(100);
      await page.getByText('连接测试已取消', { exact: true }).waitFor();
      await page.getByRole('button', { name: '测试连接', exact: true }).click();
      await page.getByText('连接成功', { exact: true }).waitFor();
      assert.equal(tests.length, 2);
      await page.getByRole('button', { name: '返回接口列表', exact: true }).click();
      await page.getByRole('button', { name: '关闭设置', exact: true }).click();
      await page.getByRole('button', { name: 'AI 分析', exact: true }).click();
      await page.locator('.analysis-summary').waitFor();
      assert.equal(requests[0].settings.provider, 'Second provider');
      assert.equal(requests[0].settings.protocol, 'anthropic');
      assert.equal(requests[0].settings.api_key, 'fixture-two');
      await page.reload();
      assert.equal(await page.getByRole('combobox', { name: '分析接口', exact: true }).inputValue(), 'two');
      await page.getByRole('button', { name: '设置', exact: true }).click();
      await page.getByRole('tab', { name: '语言', exact: true }).click();
      await page.getByRole('button', { name: 'English', exact: true }).click();
      await page.getByRole('tab', { name: 'AI settings', exact: true }).click();
      await page.getByRole('button', { name: 'Use First provider', exact: true }).waitFor();
      assert.deepEqual(errors, []);
      report.push({ width, bounds, errors, switchWithoutEditing: true, cancelledTestKeepsDraft: true, lateTestIgnored: true, actualAnalysisUsesSelection: true, restoredAfterReload: true });
      await page.close();
    }
    fs.writeFileSync('reports/provider-switch-check.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
