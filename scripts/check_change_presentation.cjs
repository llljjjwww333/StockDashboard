const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [];
  try {
    for (const width of [1440, 390, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [];
      let stream, sequence = 0;
      let quote = { ticker: 'AAPL', price: 100, previous_close: 100, high_price: 100, low_price: 100, change_percent: 0, volume: 0, amount: 0 };
      page.on('pageerror', error => errors.push(error.message));
      await page.routeWebSocket('**/ws/stock-updates', socket => {
        stream = socket;
        socket.onMessage(raw => {
          const message = JSON.parse(raw);
          if (message.type === 'ping') socket.send('{"type":"pong"}');
          if (message.type === 'subscribe' && message.data.ticker === 'AAPL') socket.send(JSON.stringify({ type: 'update', data: quote }));
        });
      });
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
        let json = { results: [] };
        if (url.pathname.endsWith('/quote')) json = { ...quote, ticker };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/history')) json = { ticker, interval: url.searchParams.get('interval'), reference_price: 100, data: Array.from({ length: 5 }, (_, i) => ({ timestamp: new Date(Date.UTC(2026, 10, 6, 14, i)).toISOString(), open: 100, high: 100, low: 100, close: 100, volume: 0 })) };
        else if (url.pathname.endsWith('/news')) json = { market: 'ALL', items: [], keywords: [], updated_at: new Date().toISOString() };
        else if (url.pathname.endsWith('/hotspots')) json = { market: 'US', indices: [], sectors: [{ ticker: 'FLAT', name: 'Flat sector', price: 100, change_percent: 0, volume: 1000 }], leaders: [], laggards: [], active: [], breadth: { total: 1, advancers: 0, decliners: 0, flat: 1 }, summary: { mode: 'full_market', breadth_ratio: 0 }, updated_at: new Date().toISOString() };
        await route.fulfill({ json });
      });
      await page.goto(process.env.PREVIEW_URL || 'http://127.0.0.1:5175');
      const metric = name => page.locator('.metric').filter({ has: page.locator('span').filter({ hasText: new RegExp(`^${name}$`) }) }).locator('strong');
      const hero = page.locator('.hero-quote > div');
      await hero.waitFor();
      assert.equal(await hero.getAttribute('class'), 'neutral');
      assert.equal(await hero.innerText(), '0.00\n0.00%');
      assert.equal(await metric('成交额').innerText(), '0');
      await page.locator('.market-chart.is-neutral').waitFor();
      assert.equal(await page.locator('.chart-readout em').getAttribute('class'), 'neutral');
      const update = async changes => {
        sequence++;
        quote = { ...quote, ...changes, as_of: new Date(Date.now() + sequence * 1000).toISOString() };
        stream.send(JSON.stringify({ type: 'update', data: quote }));
        await page.waitForFunction(price => document.querySelector('.hero-quote > strong')?.textContent === `$${price.toFixed(2)}`, quote.price);
      };
      await update({ price: 110, change_percent: 10, high_price: 112, low_price: 105, amount: null });
      assert.equal(await hero.getAttribute('class'), 'positive');
      assert.equal(await metric('最高').getAttribute('class'), 'positive');
      assert.equal(await metric('最低').getAttribute('class'), 'positive');
      assert.equal(await metric('成交额').innerText(), '--');
      await update({ price: 90, change_percent: -10, high_price: 95, low_price: 88, amount: 0 });
      assert.equal(await hero.getAttribute('class'), 'negative');
      assert.equal(await metric('最高').getAttribute('class'), 'negative');
      assert.equal(await metric('最低').getAttribute('class'), 'negative');
      await update({ price: 100.00001, change_percent: -.001, high_price: 0, low_price: 0, previous_close: 0 });
      await page.waitForFunction(() => document.querySelector('.hero-quote > div')?.className === 'neutral');
      assert.equal(await hero.locator('span').nth(1).innerText(), '0.00%');
      assert.equal(await metric('昨收').innerText(), '--');
      assert.equal(await metric('最高').innerText(), '--');
      assert.equal(await metric('最高').getAttribute('class'), null);
      await page.screenshot({ path: `.local/change-presentation-${width}.png` });
      await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '市场', exact: true }).click();
      const flat = page.locator('.heatmap-grid button').filter({ hasText: 'Flat sector' });
      await flat.waitFor();
      assert.equal(await flat.getAttribute('data-direction'), 'flat');
      assert.equal(await flat.locator('.delta').getAttribute('class'), 'delta neutral');
      assert.equal(await flat.locator('.delta').innerText(), '0.00%');
      await page.getByRole('button', { name: '设置', exact: true }).click();
      await page.getByRole('tab', { name: '个性化', exact: true }).click();
      await page.getByRole('button', { name: '红涨绿跌', exact: true }).click();
      await page.getByRole('button', { name: '浅色', exact: true }).click();
      await page.getByRole('button', { name: '关闭设置', exact: true }).click();
      const neutralColor = await page.evaluate(() => {
        const sample = document.createElement('span');
        sample.style.color = 'var(--muted)';
        document.body.append(sample);
        const color = getComputedStyle(sample).color;
        sample.remove();
        return color;
      });
      assert.equal(await flat.locator('.delta').evaluate(el => getComputedStyle(el).color), neutralColor);
      assert.deepEqual(errors, []);
      report.push({ width, errors, flatIsNeutral: true, highLowRelativeToClose: true, zeroAmountDistinctFromMissing: true, invalidReferenceUncolored: true });
      await page.close();
    }
    fs.writeFileSync('reports/change-presentation-check.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
