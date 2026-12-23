const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const bars = (count, minute = false) => Array.from({ length: count }, (_, i) => ({
  timestamp: minute ? new Date(Date.UTC(2026, 10, 6, 1, 31 + i)).toISOString() : new Date(Date.UTC(2026, 10, 1 + i)).toISOString(),
  open: 4.092, high: 4.1, low: 4.09, close: Number((4.092 + i * .001).toFixed(3)), volume: (i + 1) * 50, average_price: 4.093,
}));

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [];
  try {
    for (const width of [1440, 390, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [];
      let releaseHistory;
      const historyWait = new Promise(resolve => { releaseHistory = resolve; });
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => localStorage.setItem('stock-dashboard-watchlist', JSON.stringify({ version: 0, state: {
        watchlist: [{ ticker: '510300', name: '沪深300ETF', market: 'CN' }], selectedTicker: '510300',
      } })));
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
        let json = { results: [] };
        if (url.pathname.endsWith('/history')) {
          const period = url.searchParams.get('period');
          if (ticker === '510300' && period === '1mo') await historyWait;
          json = { ticker, interval: url.searchParams.get('interval'), data: ticker === 'EMPTY' ? [] : bars(period === '1y' ? 30 : period === '1d' ? 3 : 6, period === '1d'),
            source: 'Controlled source', price_type: period === '1d' ? 'snapshot' : 'ohlc', adjustment: period === '1d' ? 'none' : 'qfq' };
        } else if (url.pathname.endsWith('/quote')) json = { ticker, price: 4.123, previous_close: 4.1, volume: 1000, change_percent: 1 };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/news')) json = { market: 'ALL', items: [], keywords: [], updated_at: new Date().toISOString() };
        await route.fulfill({ json });
      });
      const base = process.env.PREVIEW_URL || 'http://127.0.0.1:5175';
      await page.goto(`${base}/?ticker=510300&period=1mo&chart=candles&interval=1d`);
      const button = page.getByRole('button', { name: '导出 CSV', exact: true });
      await button.waitFor();
      assert(await button.isDisabled());
      releaseHistory();
      await page.waitForFunction(() => !document.querySelector('.chart-data-export button')?.disabled);
      const download = async expectedName => {
        const ready = page.waitForEvent('download');
        await button.click();
        const file = await ready;
        assert.equal(file.suggestedFilename(), expectedName);
        const text = fs.readFileSync(await file.path(), 'utf8');
        assert(await button.evaluate(el => el === document.activeElement), `Export lost focus to ${await page.evaluate(() => document.activeElement.className)}`);
        assert(text.startsWith('\uFEFF'));
        const [header, ...lines] = text.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
        return lines.map(line => Object.fromEntries(header.split(',').map((key, index) => [key, line.split(',')[index]])));
      };
      const candles = await download('510300-1mo-1d.csv');
      assert.equal(candles.length, 6, 'Warmup history must not enter the selected range export');
      assert.equal(candles[0].open, '4.092');
      assert.equal(candles[0].volume_shares, '50');
      assert.equal(candles[0].average_price, '4.093');
      assert.equal(candles[0].timestamp, bars(6)[0].timestamp);
      assert.equal(candles[0].price_type, 'ohlc');
      assert.equal(candles[0].adjustment, 'qfq');
      assert.equal(candles[0].source, 'Controlled source');
      await page.evaluate(() => {
        window.__originalAnchorClick = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function() { throw new Error('Controlled download failure'); };
      });
      await button.click();
      await page.getByText('导出失败，请重试', { exact: true }).waitFor();
      assert.equal(await page.locator('a[download]').count(), 0);
      await page.evaluate(() => { HTMLAnchorElement.prototype.click = window.__originalAnchorClick; });
      await page.getByRole('button', { name: '折线', exact: true }).click();
      const line = await download('510300-1mo-1d.csv');
      assert.equal(line.length, 6);
      await page.getByRole('group', { name: '时间范围', exact: true }).getByRole('button', { name: '分时', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('.chart-data-export > small')?.textContent === '当前周期 3 条');
      const intraday = await download('510300-1d-1m.csv');
      assert.equal(intraday.length, 3);
      assert.equal(intraday[0].price_type, 'snapshot');
      assert.equal(intraday[0].interval, '1m');
      await page.context().setOffline(true);
      await page.getByRole('button', { name: '重试图表', exact: true }).waitFor();
      const cached = await download('510300-1d-1m.csv');
      assert.equal(cached[0].cached, 'true');
      await page.screenshot({ path: `.local/chart-csv-${width}.png`, fullPage: true });
      await page.context().setOffline(false);
      await page.goto(`${base}/?ticker=EMPTY&period=1mo&chart=line`);
      await button.waitFor();
      assert(await button.isDisabled());
      await page.evaluate(() => {
        localStorage.setItem('marketdesk:language:v1', 'en');
        dispatchEvent(new StorageEvent('storage', { key: 'marketdesk:language:v1' }));
      });
      assert(await page.getByRole('button', { name: 'Export CSV', exact: true }).isDisabled());
      assert.deepEqual(errors, []);
      report.push({ width, errors, candleRows: candles.length, intradayRows: intraday.length, rawSharesAndPrecision: true, excludesWarmup: true, cachedDataExportable: true, emptyDisabled: true });
      await page.close();
    }
    fs.writeFileSync('reports/chart-csv-check.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
