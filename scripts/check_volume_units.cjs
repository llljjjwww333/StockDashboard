const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const cases = [
  { ticker: '600519', market: 'CN', name: '贵州茅台', volume: 4284800, zh: '4.28万手', en: '42.85K lots' },
  { ticker: '510300', market: 'CN', name: '沪深300ETF', volume: 1262937000, zh: '1262.94万手', en: '12.63M lots' },
  { ticker: 'SH000001', market: 'CN', name: '上证指数', volume: 47704256100, zh: '4.77亿手', en: '477.04M lots' },
  { ticker: 'AAPL', market: 'US', name: 'Apple Inc.', volume: 4284800, zh: '428.48万股', en: '4.28M shares' },
];
(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const base = process.env.PREVIEW_URL || 'http://127.0.0.1:5173', results = [], measure = base.endsWith(':5173');
  try {
    for (const width of [1440, 390, 320]) {
      const context = await browser.newContext({ viewport: { width, height: 1000 }, hasTouch: width < 1000 });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(stocks => {
        localStorage.setItem('stock-dashboard-watchlist', JSON.stringify({ version: 0, state: { watchlist: stocks, selectedTicker: '600519' } }));
        localStorage.setItem('marketdesk:indicators:v1', JSON.stringify({ version: 0, state: { overlays: ['ma20'], panels: ['volume', 'obv'] } }));
      }, cases.map(({ ticker, market, name }) => ({ ticker, market, name })));
      if (measure) await page.route('**/src/terminal/ProfessionalChart.tsx*', async route => {
        const response = await route.fetch();
        const source = (await response.text()).replace('engine.current = current;', 'engine.current = current; window.__volumeEngine = current;');
        await route.fulfill({ response, body: source });
      });
      const snapshot = ticker => ({ ticker, name: cases.find(item => item.ticker === ticker)?.name, price: 120, change_percent: 1,
        volume: cases.find(item => item.ticker === ticker)?.volume ?? 1000, source: 'VOLUME FIXTURE', as_of: new Date().toISOString(), fetched_at: new Date().toISOString(),
        order_book: /^\d/.test(ticker) ? { bids: [{ level: 1, price: 119, volume: 123 }], asks: [{ level: 1, price: 121, volume: 150 }] } : null });
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        const message = JSON.parse(raw);
        if (message.type === 'ping') socket.send('{"type":"pong"}');
        if (message.type === 'subscribe') socket.send(JSON.stringify({ type: 'update', data: snapshot(message.data.ticker) }));
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
        let json = { results: [] };
        if (url.pathname.endsWith('/quote')) json = snapshot(ticker);
        else if (url.pathname.endsWith('/quotes')) json = { quotes: url.searchParams.get('tickers').split(',').map(snapshot), unavailable: [] };
        else if (url.pathname.endsWith('/history')) json = { ticker, interval: url.searchParams.get('interval'), price_type: 'ohlc', adjustment: 'none', source: 'VOLUME FIXTURE',
          data: Array.from({ length: 40 }, (_, i) => ({ timestamp: new Date(Date.UTC(2026, 7, i + 1)).toISOString(), open: 100 + i / 10,
            close: 100.1 + i / 10, high: 101 + i / 10, low: 99 + i / 10, volume: (i + 1) * 100 })) };
        else if (url.pathname.endsWith('/tags')) json = { industry: '示例行业', boards: [], source: 'Fixture', updated_at: new Date().toISOString() };
        else if (url.pathname.endsWith('/hotspots')) json = { market: 'CN', indices: [], sectors: [], leaders: [], laggards: [], active: [],
          breadth: { total: 3, advancers: 3, decliners: 0, flat: 0 }, summary: { mode: 'proxy', breadth_ratio: 100 }, updated_at: new Date().toISOString() };
        else if (url.pathname.endsWith('/news')) json = { market: 'ALL', keywords: [], items: [], updated_at: new Date().toISOString() };
        await route.fulfill({ json });
      });
      await page.goto(`${base}/?ticker=600519&period=1mo&chart=candles&interval=1d`);
      for (const language of ['zh', 'en']) {
        if (language === 'en') {
          await page.getByRole('button', { name: '设置', exact: true }).click();
          await page.getByRole('tab', { name: '语言', exact: true }).click();
          await page.getByRole('button', { name: 'English', exact: true }).click();
          await page.getByRole('button', { name: 'Close settings', exact: true }).click();
        }
        for (const item of cases) {
          await page.locator('.watch-select').filter({ hasText: item.ticker }).click();
          await page.locator('.chart-readout > div > span').filter({ hasText: new RegExp(`^${item.ticker}$`) }).waitFor({ state: 'attached' });
          const metric = page.locator('.metric').filter({ has: page.locator('span').filter({ hasText: new RegExp(`^${language === 'zh' ? '成交量' : 'Volume'}$`) }) }).locator('strong');
          await metric.filter({ hasText: item[language] }).waitFor();
          assert.equal(await metric.textContent(), item[language]);
          const cn = item.market === 'CN';
          const barVolume = language === 'zh' ? cn ? '40手' : '4000股' : cn ? '40 lots' : '4K shares';
          const obvVolume = language === 'zh' ? cn ? '819手' : '8.19万股' : cn ? '819 lots' : '81.9K shares';
          const candleButton = language === 'zh' ? 'K线' : 'Candles';
          await page.getByRole('button', { name: candleButton, exact: true }).click();
          await page.locator('.professional-chart[data-candle-count="40"]').waitFor();
          await page.waitForFunction(expected => document.querySelector('.professional-chart .chart-readout dl > div:last-child dd')?.textContent === expected, barVolume);
          if (measure) {
            const axis = language === 'en' && !cn ? '4K' : cn ? '40' : '4000';
            await page.waitForFunction(expected => window.__volumeEngine?.extra.find(item => item.panel === 'volume')?.api.options().priceFormat.formatter?.(4000) === expected, axis);
            const raw = await page.evaluate(() => Object.fromEntries(['volume', 'obv'].map(key => {
              const api = window.__volumeEngine.extra.find(item => item.panel === key).api;
              return [key, api.data().at(-1).value];
            })));
            assert.deepEqual(raw, { volume: 4000, obv: 81900 }, 'Unit formatting must not change histogram values or OBV calculations');
          }
          if (item.ticker === '510300') assert.equal(await page.locator('.book-row[data-level="1"] small').first().textContent(), '1.23');
          if (language === 'en' && item.ticker === 'SH000001') await page.locator('.professional-chart').screenshot({ path: `.local/volume-candles-${width}.png` });
          await page.getByRole('button', { name: language === 'zh' ? '折线' : 'Line', exact: true }).click();
          await page.locator('.price-svg').waitFor();
          await page.locator('[data-volume-caption]').filter({ hasText: barVolume }).waitFor();
          await page.locator('[data-indicator="obv"] header').filter({ hasText: obvVolume }).waitFor();
          assert.equal(await metric.textContent(), item[language]);
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          if (language === 'en' && item.ticker === 'AAPL') await page.locator('.market-chart').screenshot({ path: `.local/volume-line-${width}.png` });
          results.push({ width, ticker: item.ticker, language, quoteVolume: item[language], barVolume, obvVolume,
            candleAndLineAgree: true, nativeRawValuesMeasured: measure });
        }
      }
      assert.deepEqual(errors, []);
      console.log(JSON.stringify({ width, cases: 8, bothChartModes: true, nativeRawValuesMeasured: measure, errors }));
      await context.close();
    }
    fs.writeFileSync('reports/volume-units-check.json', JSON.stringify({ checked_at: new Date().toISOString(), controlled: true, preview_url: base, results }, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
