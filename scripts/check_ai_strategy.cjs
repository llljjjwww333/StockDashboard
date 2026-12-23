const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const base = process.env.PREVIEW_URL || 'http://127.0.0.1:5177';
const bars = Array.from({ length: 260 }, (_, i) => { const close = 100 + i * .2 + Math.sin(i / 5) * 10; return { timestamp: new Date(Date.UTC(2024, 0, i + 1)).toISOString(), open: close - .2, close, high: close + .5, low: close - .5, volume: 1000 + i * 5 }; });
(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const checks = [];
  try {
    for (const [width, height] of [[1366, 768], [1920, 1080]]) {
      const page = await browser.newPage({ viewport: { width, height } });
      const errors = [], requests = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.addInitScript(() => localStorage.setItem('marketdesk:ai-profiles:v1', JSON.stringify({ activeId: 'good', profiles: [
        ['good', 'Fixture chat', 'strategy-test', 'chat'], ['slow', 'Fixture slow', 'slow-model', 'chat'], ['bad', 'Fixture invalid', 'bad-strategy', 'chat'], ['anthropic', 'Fixture messages', 'strategy-test', 'anthropic'],
      ].map(([id, name, model, protocol]) => ({ id, name, model, protocol, baseUrl: 'http://127.0.0.1:8769/v1', apiKey: 'fixture-secret-key', rememberKey: true, updatedAt: 1 })) })));
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => { if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}'); }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url());
        if (url.pathname.startsWith('/api/v1/ai/')) {
          if (url.pathname.endsWith('strategies/generate')) requests.push(route.request().postDataJSON());
          const response = await route.fetch({ url: 'http://127.0.0.1:8002' + url.pathname, timeout: 90000 });
          return route.fulfill({ response });
        }
        let json = { results: [] };
        if (url.pathname.endsWith('/history')) json = { data: bars, interval: '1d', price_type: 'ohlc', source: 'Controlled browser history', adjustment: 'qfq' };
        if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        await route.fulfill({ json });
      });
      await page.goto(base + '/?view=strategy&market=US');
      await page.getByRole('button', { name: '历史验证', exact: true }).click();
      const tab = text => page.locator('.strategy-workspace-tabs button').filter({ hasText: text });
      await tab('AI 生成').click();
      await page.getByLabel('策略目标', { exact: true }).fill('生成中期趋势，使用新闻和量价确认 ' + width);
      await page.getByRole('button', { name: '生成策略', exact: true }).click();
      await page.getByLabel('生成策略名称', { exact: true }).waitFor({ timeout: 30000 });
      assert.equal(await page.getByLabel('生成策略名称', { exact: true }).inputValue(), 'AI 趋势与量价策略');
      assert.equal(requests[0].ticker, 'AAPL');
      assert.equal(requests[0].chart_history.data.length, 260);
      assert(Number.isFinite(requests[0].chart_history.indicators.ma20));
      assert.equal(requests[0].settings.protocol, 'chat');
      await page.getByLabel('买入规则 1 右值 周期', { exact: true }).fill('10');
      await page.getByLabel('生成策略名称', { exact: true }).fill('自编量价策略');
      await tab('策略目录').click(); await tab('AI 生成').click();
      assert.equal(await page.getByLabel('买入规则 1 右值 周期', { exact: true }).inputValue(), '10');
      assert.equal(await page.getByLabel('生成策略名称', { exact: true }).inputValue(), '自编量价策略');
      await page.screenshot({ path: '.local/ai-strategy-' + width + '.png', fullPage: true });
      await page.getByRole('button', { name: '载入并回测', exact: true }).click();
      await page.getByRole('img', { name: '策略与买入持有收益曲线' }).waitFor();
      assert.equal(await page.getByLabel('策略模板', { exact: true }).inputValue(), 'custom');
      assert.equal(await page.getByLabel('报告名称', { exact: true }).inputValue(), '自编量价策略');
      await page.getByRole('button', { name: '保存结果', exact: true }).click();
      await page.getByText('导出', { exact: true }).click();
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: '导出完整报告', exact: true }).click();
      const snapshot = JSON.parse(fs.readFileSync(await (await download).path(), 'utf8'));
      assert.equal(snapshot.config.rules.entry.conditions[0].right.period, 10);
      assert.equal(snapshot.ai.generation.proposal.rules.entry.conditions[0].right.period, 20);
      assert(!JSON.stringify(snapshot).includes('fixture-secret-key'));
      assert(snapshot.result.trades.length > 0);
      assert(snapshot.result.trades.every(t => t.signalDate < t.date));
      await tab('研究库').click(); await page.reload();
      await page.getByRole('button', { name: '历史验证', exact: true }).click(); await tab('研究库').click();
      await page.getByRole('button', { name: '打开快照', exact: true }).click();
      assert.equal(await page.getByLabel('报告名称', { exact: true }).inputValue(), '自编量价策略');
      await tab('参数实验').click();
      assert.equal(await page.getByLabel('X 轴参数', { exact: true }).inputValue(), 'positionPct');
      await page.getByRole('button', { name: '运行实验', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('.strategy-experiment-summary')?.textContent.includes('已完成'));
      assert(await page.locator('.strategy-experiment-table tbody tr').count() > 0);
      await tab('AI 生成').click();
      await page.getByLabel('策略生成接口', { exact: true }).selectOption('bad');
      await page.getByRole('button', { name: '生成策略', exact: true }).click();
      await page.getByRole('alert').filter({ hasText: '模型策略格式不正确，请重新生成' }).waitFor();
      assert.equal(await page.getByLabel('生成策略名称', { exact: true }).inputValue(), '自编量价策略');
      await page.getByLabel('策略生成接口', { exact: true }).selectOption('slow');
      await page.getByRole('button', { name: '生成策略', exact: true }).click();
      await page.getByRole('button', { name: '取消生成', exact: true }).click();
      await new Promise(resolve => setTimeout(resolve, 2300));
      assert.equal(await page.getByLabel('生成策略名称', { exact: true }).inputValue(), '自编量价策略');
      await page.getByLabel('策略生成接口', { exact: true }).selectOption('anthropic');
      for (const name of ['新闻', '实时行情', '市场概览']) await page.getByRole('group', { name: '分析数据源', exact: true }).getByRole('checkbox', { name, exact: true }).uncheck();
      await page.getByRole('button', { name: '生成策略', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('[aria-label="生成策略名称"]')?.value === 'AI 趋势与量价策略');
      const last = requests.at(-1);
      assert.equal(last.settings.protocol, 'anthropic');
      assert.equal(last.include_news, false); assert.equal(last.include_quote, false); assert.equal(last.include_market, false);
      assert.equal(await page.locator('.ai-strategy-evidence > details').count(), 1);
      await page.getByLabel('买入规则 1 右值 周期', { exact: true }).fill('1');
      await page.getByRole('button', { name: '载入并回测', exact: true }).click();
      await page.getByRole('alert').filter({ hasText: '规则指标周期应为2至200。' }).waitFor();
      assert.equal(await page.locator('.strategy-results').count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
      const calls = await (await page.request.get('http://127.0.0.1:8002/test-calls')).json();
      assert(calls.some(c => c.scope === 'strategy' && c.strategy_bar_count === 260 && c.strategy_news_count === 2));
      assert(calls.some(c => c.scope === 'strategy' && c.protocol === 'anthropic' && c.strategy_news_count === 0));
      assert.deepEqual(errors, []);
      checks.push({ width, height, endToEndProviderTransport: true, evidenceFromServer: true, dailySnapshotAndIndicators: true, editableCompositeRules: true, editorRetainedAcrossTabs: true, applyBacktestSaveExportReplay: true, noSecretsInExports: true, customRiskSweep: true, invalidProviderOutputRejected: true, cancelledLateResultIgnored: true, chatAndMessages: true, contextSwitches: true, invalidRuleCannotApply: true, errors });
      await page.close();
    }
    fs.writeFileSync('reports/ai-strategy-check.json', JSON.stringify(checks, null, 2)); console.log(JSON.stringify(checks, null, 2));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
