const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs = require('node:fs'), assert = require('node:assert/strict');
const base = process.env.PREVIEW_URL || 'http://127.0.0.1:5176';
const snapshot = JSON.parse(fs.readFileSync('reports/920117-stochastic-profitable.json', 'utf8'));
const screenshotPrefix = process.env.SCREENSHOT_PREFIX || 'strategy-parameter-sync';
const output = process.env.REPORT_PATH || 'reports/strategy-parameter-sync-check.json';

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true }), checks = [];
  try {
    for (const [width, height] of [[1366, 900], [1024, 768], [390, 844]]) {
      const context = await browser.newContext({ viewport: { width, height }, acceptDownloads: true });
      const page = await context.newPage(), errors = [], calls = [];
      let incompleteResponse = false;
      page.on('pageerror', e => errors.push(e.message));
      await page.addInitScript(() => {
        if (localStorage.getItem('parameter-test-seeded')) return;
        localStorage.setItem('parameter-test-seeded', '1');
        const legacy = { id: 'legacy', name: '龙鑫智能原有策略', goal: '仅交易920117：收盘高于SMA23，量比至少1.6且MACD确认；RSI跌破45退出。', instrument: { ticker: '920117', name: '龙鑫智能', market: 'CN' }, maxSingle: 30, maxGross: 30, maxPositions: 1, reviewMinutes: 30, news: true, execution: { kind: 'sma', fast: 5, slow: 20, capital: 100000, feeBps: 5, slippageBps: 5, positionPct: 30 }, revision: 3 };
        legacy.executionGoal = legacy.goal; legacy.executionTicker = '920117';
        const other = { ...legacy, id: 'other', name: 'Apple备用策略', instrument: { ticker: 'AAPL', name: 'Apple', market: 'US' }, executionTicker: 'AAPL' };
        localStorage.setItem('marketdesk:portfolio-strategies:v1', JSON.stringify([legacy, other]));
        localStorage.setItem('marketdesk:selected-strategy:v1', 'legacy');
        localStorage.setItem('marketdesk:ai-profiles:v1', JSON.stringify({ activeId: 'fixture', profiles: [{ id: 'fixture', name: '参数同步测试', baseUrl: 'http://127.0.0.1:8769/v1', model: 'parameter-sync', protocol: 'chat', apiKey: 'fixture-secret-key', rememberKey: true, updatedAt: 1 }] }));
        localStorage.setItem('stock-dashboard-watchlist', JSON.stringify({ version: 0, state: { watchlist: [legacy.instrument, other.instrument], selectedTicker: '920117' } }));
      });
      await context.routeWebSocket('**/ws/stock-updates', s => s.onMessage(raw => { if (JSON.parse(raw).type === 'ping') s.send('{"type":"pong"}'); }));
      await context.route('**/api/v1/**', async route => {
        const path = new URL(route.request().url()).pathname;
        if (path.includes('/ai/')) {
          calls.push(path);
          if (incompleteResponse) return route.fulfill({ json: { proposal: { name: '不完整策略', goal: '不应覆盖旧目标', max_single_pct: 99, review_minutes: 1, news: true } } });
          const response = await route.fetch({ url: 'http://127.0.0.1:8002' + path, timeout: 90000 });
          return route.fulfill({ status: response.status(), json: await response.json() });
        }
        let json = { results: [] };
        if (path.endsWith('/history')) json = { data: snapshot.bars, interval: '1d', price_type: 'ohlc', source: 'Historical replay fixture', adjustment: 'qfq' };
        if (path.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        if (path.endsWith('/news')) json = { items: [], keywords: [], market: 'ALL' };
        return route.fulfill({ json });
      });
      const button = name => page.getByRole('button', { name, exact: true });
      const field = name => page.getByLabel(name, { exact: true });
      const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('marketdesk:portfolio-strategies:v1')));
      const select = async name => { await field('查找策略').fill(''); await page.locator('.workbench-strategy-list button').filter({ has: page.getByText(name, { exact: true }) }).click(); };
      try {
        await page.goto(base + '/?view=strategy&market=CN');
        await button('生成并填入参数').waitFor();
        assert.equal(await page.locator('.workbench-actions').count(), 0);
        assert.equal(await page.locator('.workbench-editor .design-details').count(), 0);
        for (const name of ['新建策略', '保存策略', '复制策略', '删除策略', '导入策略', '导出策略', '生成并填入参数']) assert.equal(await button(name).count(), 1);
        await button('生成并填入参数').click();
        await page.getByText('已生成并填入全部参数，已保存', { exact: true }).waitFor({ timeout: 90000 });
        assert.equal(calls.length, 1);
        assert.equal(await field('规则模板').inputValue(), 'custom');
        assert.equal(await field('买入规则 1 右值 周期').inputValue(), '23');
        assert.equal(await field('买入规则 2 左值').inputValue(), 'volume_ratio');
        assert.equal(await field('买入规则 2 左值 周期').inputValue(), '7');
        assert.equal(await field('买入规则 2 比较').inputValue(), 'gte');
        assert.equal(await field('买入规则 2 右值').inputValue(), 'constant');
        assert.equal(await field('买入规则 2 右值 数值').inputValue(), '1.6');
        assert.equal(await field('买入规则 3 左值').inputValue(), 'macd');
        assert.equal(await field('买入规则 3 右值').inputValue(), 'macd_signal');
        assert.equal(await field('卖出规则 2 左值').inputValue(), 'rsi');
        assert.equal(await field('卖出规则 2 右值 数值').inputValue(), '45');
        for (const [name, value] of [['资金比例上限（%）', '25'], ['收盘止损（%）', '8'], ['收盘止盈（%）', '20'], ['策略复核间隔', '15']]) assert.equal(await field(name).inputValue(), value);
        assert.equal(await page.locator('.workbench-policy-grid input[type=checkbox]').isChecked(), false);
        const goal = await field('动态策略目标').inputValue();
        assert.match(goal, /量比\(7\) 大于等于 1.6/); assert.match(goal, /RSI\(14\) 小于 45/); assert.doesNotMatch(goal, /分档加仓/);
        const generated = (await saved()).find(m => m.id === 'legacy');
        assert.equal(generated.execution.rules.entry.conditions.length, 3);
        await page.reload();
        assert.equal(await field('买入规则 2 右值 数值').inputValue(), '1.6');
        await page.evaluate(() => { document.activeElement?.blur(); scrollTo(0, 0); });
        await page.screenshot({ path: `.local/${screenshotPrefix}-${width}.png`, fullPage: true });
        // A text-only or malformed success response must not partially replace anything.
        incompleteResponse = true;
        await button('生成并填入参数').click();
        await page.getByText('模型未返回可执行规则', { exact: true }).waitFor();
        assert.deepEqual((await saved()).find(m => m.id === 'legacy'), generated);
        assert.equal(await field('动态策略目标').inputValue(), goal);
        assert.equal(await field('资金比例上限（%）').inputValue(), '25');
        incompleteResponse = false;
        await field('策略名称').fill('量价策略已改名'); await button('保存策略').click();
        await field('查找策略').fill('Apple'); assert.equal(await page.locator('.workbench-strategy-list button').count(), 1);
        await select('量价策略已改名');
        await button('复制策略').click();
        assert.equal(await field('策略名称').inputValue(), '量价策略已改名 副本');
        await field('买入规则 2 右值 数值').fill('1.9'); await button('保存策略').click();
        assert.match(await field('动态策略目标').inputValue(), /量比\(7\) 大于等于 1.9/);
        const copied = (await saved()).find(m => m.name === '量价策略已改名 副本');
        assert.equal((await saved()).find(m => m.id === 'legacy').execution.rules.entry.conditions[1].right.value, 1.6);
        const download = page.waitForEvent('download'); await button('导出策略').click();
        const exported = JSON.parse(fs.readFileSync(await (await download).path(), 'utf8'));
        assert.equal(exported.execution.rules.entry.conditions[1].right.value, 1.9);
        assert.equal(JSON.stringify(exported).includes('fixture-secret-key'), false);
        await button('删除策略').click(); assert.equal((await saved()).some(m => m.id === copied.id), false);
        await button('撤销删除').click(); assert.equal(await field('策略名称').inputValue(), copied.name);
        await page.locator('input[type=file]').setInputFiles({ name: 'strategy.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(exported)) });
        await page.getByText('已导入', { exact: true }).waitFor();
        assert.equal(await field('策略名称').inputValue(), copied.name + ' 导入');
        await select('量价策略已改名');
        // All rule CRUD remains visible; deleting the last condition stays deleted after reload.
        await button('新建策略').click(); await field('策略名称').fill('手动条件策略');
        await field('规则模板').selectOption('custom');
        await button('删除条件 买入规则 1').click();
        assert.equal(await page.getByRole('region', { name: '买入规则', exact: true }).locator('.strategy-rule-row').count(), 0);
        assert.equal(await button('保存策略').isDisabled(), true);
        assert.equal(await button('部署到模拟').isDisabled(), true);
        await page.reload();
        assert.equal(await page.getByRole('region', { name: '买入规则', exact: true }).locator('.strategy-rule-row').count(), 0);
        await field('买入规则 新增指标').selectOption('volume_ratio'); await button('添加买入条件').click();
        assert.equal(await field('买入规则 1 右值').inputValue(), 'constant');
        await field('买入规则 1 左值 周期').fill('7'); await field('买入规则 1 右值 数值').fill('1.2');
        await button('保存策略').click();
        await button('回测').click(); await button('运行回测').click(); await button('保存结果').waitFor();
        assert.equal(calls.length, 2); // One explicit successful generation and one explicit rejected response.
        await button('保存结果').click();
        await page.locator('.backtest-history > summary').click();
        const record = page.locator('[data-backtest-record]').first();
        await record.getByRole('button', { name: '查看', exact: true }).click();
        await record.getByRole('button', { name: /^删除记录 / }).click();
        await button('撤销删除记录').click();
        assert.equal(await page.locator('[data-backtest-record]').count(), 1);
        await button('编辑策略').click();
        await select('量价策略已改名');
        await field('动态策略目标').fill('新目标等待同步');
        await field('买入规则 2 右值 数值').fill('1.7');
        assert.equal(await button('部署到模拟').isDisabled(), true);
        await page.getByText(/目标或标的已修改，下方仍是原来的参数/).waitFor();
        await select('Apple备用策略'); await select('量价策略已改名');
        assert.equal(await field('买入规则 2 右值 数值').inputValue(), '1.7');
        await field('动态策略目标').fill(goal);
        await page.evaluate(() => { document.activeElement?.blur(); scrollTo(0, 0); });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        assert.deepEqual(errors, []);
        checks.push({ base, width, height, completeGenerationApplied: true, goalMatchesStructuredRules: true, manualParameterEditsUpdateDescription: true, noTemplateFallback: true, riskAndReviewAutofilled: true, malformedResponsePreservesStrategy: true, singleVisibleActionPerOperation: true, strategyCrudAndSearch: true, independentCopyAndImport: true, explicitRuleCrud: true, emptyRuleDraftSurvivesReload: true, staleGoalCannotReactivateFromEdits: true, backtestDoesNotGenerate: true, backtestRecordCrud: true, errors });
      } catch (e) {
        await page.screenshot({ path: `.local/${screenshotPrefix}-failure-${width}.png`, fullPage: true });
        throw e;
      } finally { await context.close(); }
    }
    fs.writeFileSync(output, JSON.stringify(checks, null, 2)); console.log(JSON.stringify(checks, null, 2));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
