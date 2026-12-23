const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs = require('node:fs'), assert = require('node:assert/strict');
const base = process.env.PREVIEW_URL || 'http://127.0.0.1:5176';
const bars = JSON.parse(fs.readFileSync('reports/920117-stochastic-profitable.json', 'utf8')).bars;
const fullGoal = fs.readFileSync('backend/tests/fixtures/strategy_goal_920117.txt', 'utf8');

(async () => {
  const checks = [];
  for (const engine of ['chromium', 'webkit']) {
    const browser = await (engine === 'webkit' ? webkit.launch({ headless: true }) : chromium.launch({ channel: 'msedge', headless: true }));
    try {
      const context = await browser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true, acceptDownloads: true });
      const page = await context.newPage(), errors = [];
      let responseMode = 'html', calls = 0;
      page.on('pageerror', e => { errors.push(e.message); console.error(engine + ': ' + e.stack); });
      await page.addInitScript(() => {
        if (localStorage.getItem('generation-error-seed')) return;
        localStorage.setItem('generation-error-seed', '1');
        const rules = { entry: { mode: 'all', conditions: [{ left: { indicator: 'close' }, operator: 'gt', right: { indicator: 'sma', period: 20 } }, { left: { indicator: 'volume_ratio', period: 20 }, operator: 'gt', right: { indicator: 'sma', period: 20 } }] }, exit: { mode: 'any', conditions: [{ left: { indicator: 'close' }, operator: 'lt', right: { indicator: 'sma', period: 20 } }] } };
        const goal = '仅交易920117，收盘站上MA20且量比大于1，MACD确认，收盘止损8%。';
        const strategy = { id: 'legacy', name: '龙鑫智能原有策略', goal, executionGoal: goal, executionTicker: '920117', instrument: { ticker: '920117', name: '龙鑫智能', market: 'CN' }, execution: { kind: 'custom', fast: 5, slow: 20, capital: 100000, feeBps: 5, slippageBps: 5, positionPct: 25, rules }, maxSingle: 25, maxGross: 25, maxPositions: 1, reviewMinutes: 30, news: true, revision: 3 };
        localStorage.setItem('marketdesk:portfolio-strategies:v1', JSON.stringify([strategy]));
        localStorage.setItem('marketdesk:ai-profiles:v1', JSON.stringify({ activeId: 'fixture', profiles: [{ id: 'fixture', name: 'Controlled', baseUrl: 'https://fixture.invalid/v1', model: 'test', protocol: 'chat', apiKey: 'fixture-secret', rememberKey: true, updatedAt: 1 }] }));
        localStorage.setItem('stock-dashboard-watchlist', JSON.stringify({ version: 0, state: { watchlist: [strategy.instrument], selectedTicker: '920117' } }));
      });
      await context.routeWebSocket('**/ws/stock-updates', s => s.onMessage(raw => { if (JSON.parse(raw).type === 'ping') s.send('{"type":"pong"}'); }));
      await context.route('**/api/v1/**', async route => {
        const path = new URL(route.request().url()).pathname;
        if (path.endsWith('/ai/portfolios/design')) {
          calls++;
          if (responseMode === 'html') return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, status: 502, contentType: 'text/html', body: '<html>Bad Gateway</html>' });
          const conditions = [{ left: { indicator: 'close' }, operator: 'gt', right: { indicator: 'sma', period: 20 } }, { left: { indicator: 'volume_ratio', period: 20 }, operator: 'gt', right: responseMode === 'invalid' ? { indicator: 'sma', period: 20 } : { value: 1 } }, { left: { indicator: 'macd' }, operator: 'gt', right: { indicator: 'macd_signal' } }];
          return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { proposal: { name: '龙鑫智能量价规则', goal: 'model prose', summary: '按实际买卖规则执行', max_single_pct: 25, review_minutes: 30, news: true, execution: { rules: { entry: { mode: 'all', conditions }, exit: { mode: 'any', conditions: [{ left: { indicator: 'close' }, operator: 'lt', right: { indicator: 'sma', period: 20 } }] } }, stop_loss_pct: 8, take_profit_pct: 0 } } } });
        }
        let json = { results: [] };
        if (path.endsWith('/history')) json = { data: bars, interval: '1d', price_type: 'ohlc', source: 'Controlled history', adjustment: 'qfq' };
        if (path.endsWith('/tags')) json = { ticker: '920117', tags: [], source: 'Controlled fixture' };
        if (path.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json });
      });
      const field = name => page.getByLabel(name, { exact: true });
      const button = name => page.getByRole('button', { name, exact: true });
      const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('marketdesk:portfolio-strategies:v1'))[0]);
      await page.goto(base + '/?view=strategy&market=CN');
      await field('策略名称').waitFor();
      const original = await saved();
      assert.equal(await field('策略名称').inputValue(), original.name);
      await page.getByText(/量比应与数值阈值或另一量比比较/).waitFor();
      assert.equal(await button('保存策略').isDisabled(), true);
      assert.equal(await button('部署到模拟').isDisabled(), true);
      const option = field('买入规则 2 右值').locator('option[value=sma]');
      assert.equal(await option.isDisabled(), true);
      await button('生成并填入参数').click();
      await page.getByText(/AI 网关返回异常响应（HTTP 502）.*本次未更新参数/).waitFor();
      await page.getByText('生成未完成 · 原有参数', { exact: true }).waitFor();
      assert.deepEqual(await saved(), original);
      assert.equal(await field('买入规则 2 右值').inputValue(), 'sma');
      assert.equal((await page.locator('.strategy-notice').innerText()).includes('The string did not match'), false);
      await page.evaluate(() => { document.activeElement?.blur(); scrollTo(0, 0); });
      await page.screenshot({ path: `.local/strategy-generation-error-${engine}.png`, fullPage: true });
      responseMode = 'invalid';
      await button('生成并填入参数').click();
      await page.getByText(/买入条件 2：量比.*本次未更新参数/).waitFor();
      assert.deepEqual(await saved(), original);
      responseMode = 'success';
      await button('生成并填入参数').click();
      await page.getByText('已生成并填入全部参数，已保存', { exact: true }).waitFor();
      assert.equal(await field('买入规则 1 右值 周期').inputValue(), '20');
      assert.equal(await field('买入规则 2 左值 周期').inputValue(), '20');
      assert.equal(await field('买入规则 2 右值').inputValue(), 'constant');
      assert.equal(await field('买入规则 2 右值 数值').inputValue(), '1');
      assert.equal(await field('收盘止损（%）').inputValue(), '8');
      assert.equal(await page.getByText('生成未完成 · 原有参数', { exact: true }).count(), 0);
      assert.equal(await button('部署到模拟').isEnabled(), true);
      await page.reload();
      assert.equal(await field('买入规则 2 右值 数值').inputValue(), '1');
      await button('回测').click(); await button('运行回测').click(); await button('保存结果').waitFor();
      assert.equal(calls, 3);
      await button('编辑策略').click();
      await field('动态策略目标').fill(fullGoal);
      assert.equal(await page.getByLabel('目标执行能力', { exact: true }).locator('li').count(), 7);
      assert.equal(await button('部署到模拟').isDisabled(), true);
      await button('生成并填入参数').click();
      await page.getByText(/分批目标必须返回完整分批计划.*本次未更新参数/).waitFor();
      assert.equal(await field('动态策略目标').inputValue(), fullGoal);
      assert.equal(calls, 4);
      await page.reload();
      assert.equal(await field('动态策略目标').inputValue(), fullGoal);
      assert.deepEqual(errors, []);
      checks.push({ engine, base, retainedLegacyStrategy: true, invalidComparisonBlocked: true, htmlGatewayErrorExplained: true, failedGenerationNotApplied: true, incompatibleAiResponseRejected: true, valid20DayPeriodsPreserved: true, ratioNumericThresholdApplied: true, stopLossApplied: true, backtestDoesNotGenerate: true, exactMultistageGoalPreserved: true, unsupportedRequirementsShown: true, incompleteModelCannotReplaceStagedGoal: true, errors });
      await context.close();
    } finally { await browser.close(); }
  }
  fs.writeFileSync(process.env.REPORT_PATH || 'reports/strategy-generation-error-check.json', JSON.stringify(checks, null, 2)); console.log(JSON.stringify(checks, null, 2));
})().catch(e => { console.error(e); process.exitCode = 1; });
