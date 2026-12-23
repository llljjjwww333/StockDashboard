const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const base = process.env.PREVIEW_URL || 'https://groups-recycling-songs-reasoning.trycloudflare.com';
const snapshot = JSON.parse(fs.readFileSync('reports/920117-stochastic-profitable.json', 'utf8'));
(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    const errors = [], ai = [], histories = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('response', r => { if (new URL(r.url()).pathname.endsWith('/history')) histories.push({ url: r.url(), status: r.status() }); });
    await page.route('**/api/v1/ai/**', route => { ai.push(route.request().url()); return route.abort(); });
    await page.addInitScript(s => {
      if (localStorage.getItem('marketdesk:portfolio-strategies:v1')) return;
      const goal = '按已保存的Stochastic规则检验真实历史行情';
      localStorage.setItem('marketdesk:portfolio-strategies:v1', JSON.stringify([{ id: 'live-backtest', name: '龙鑫智能真实行情回测验证', goal, instrument: s.instrument, execution: s.config, executionTicker: s.instrument.ticker, executionGoal: goal, revision: 1, maxSingle: s.config.positionPct, maxGross: s.config.positionPct, maxPositions: 1, reviewMinutes: 30, news: false }]));
      localStorage.setItem('stock-dashboard-watchlist', JSON.stringify({ version: 0, state: { watchlist: [s.instrument], selectedTicker: s.instrument.ticker } }));
    }, snapshot);
    await page.goto(base + '/?view=strategy&market=CN');
    await page.getByRole('button', { name: '回测', exact: true }).click();
    const run = page.getByRole('button', { name: '运行回测', exact: true });
    await run.waitFor();
    await run.click({ timeout: 60000 });
    await page.getByRole('button', { name: '保存结果', exact: true }).waitFor({ timeout: 60000 });
    await page.locator('.strategy-export > summary').click();
    const pending = page.waitForEvent('download');
    await page.getByRole('button', { name: '导出完整报告', exact: true }).click();
    const report = JSON.parse(fs.readFileSync(await (await pending).path(), 'utf8'));
    assert.equal(report.instrument.ticker, '920117');
    assert.equal(report.config.kind, 'stochastic');
    assert.equal(report.config.fast, 5);
    assert.equal(report.config.slow, 2);
    assert(report.result.testedBars > 0);
    assert(Number.isFinite(report.result.finalEquity));
    assert.equal(ai.length, 0);
    assert.deepEqual(errors, []);
    assert(histories.some(h => h.status === 200));
    await page.locator('.strategy-export').evaluate(el => el.open = false);
    await page.evaluate(() => { document.activeElement?.blur(); scrollTo(0, 0); });
    await page.screenshot({ path: '.local/strategy-separated-public-live.png', fullPage: true });
    const result = { base, liveHistory: true, histories, aiCalls: ai.length, source: report.source, adjustment: report.adjustment, cached: report.stale, dailyBars: report.bars.length, testedBars: report.result.testedBars, strategyId: report.strategy.id, rulesReused: true, errors };
    fs.writeFileSync('reports/strategy-separation-live-check.json', JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
