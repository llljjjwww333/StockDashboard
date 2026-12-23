const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [];
  try {
    for (const scenario of [{ mode: 'duplicates', width: 1440 }, { mode: 'duplicates', width: 320 }, { mode: 'write', width: 1440 }, { mode: 'write', width: 320 }, { mode: 'json', width: 1440 }, { mode: 'read', width: 320 }]) {
      const { mode, width } = scenario;
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [], duplicateKeys = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => { if (/same key|unique.*key/i.test(message.text())) duplicateKeys.push(message.text()); });
      await page.addInitScript(({ mode }) => {
        const key = 'marketdesk:indicators:v1';
        if (!localStorage.getItem(key)) localStorage.setItem(key, mode === 'json' ? '{broken' : JSON.stringify({ version: 0, state: mode === 'duplicates'
          ? { overlays: ['ma20', 'ma20', 'invalid', null, 'ma5'], panels: ['volume', 'rsi', 'rsi', 'unknown'] }
          : { overlays: ['ma20'], panels: ['volume'] } }));
        window.__indicatorStorageBlocked = !sessionStorage.getItem('indicator-storage-recovered');
        const read = Storage.prototype.getItem, write = Storage.prototype.setItem;
        Storage.prototype.getItem = function(name) {
          if (mode === 'read' && name === key && window.__indicatorStorageBlocked) throw new Error('Controlled indicator read failure');
          return read.call(this, name);
        };
        Storage.prototype.setItem = function(name, value) {
          if (mode === 'write' && name === key && window.__indicatorStorageBlocked) throw new Error('Controlled indicator write failure');
          return write.call(this, name, value);
        };
      }, { mode });
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
        let json = { results: [] };
        if (url.pathname.endsWith('/quote')) json = { ticker, price: 100, volume: 1000, change_percent: 1 };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/history')) json = { ticker, interval: '1d', price_type: 'ohlc', adjustment: 'none', source: 'Fixture', data: Array.from({ length: 80 }, (_, i) => ({ timestamp: new Date(Date.UTC(2026, 7, 1 + i)).toISOString(), open: 100 + i / 10, close: 100.1 + i / 10, high: 101 + i / 10, low: 99 + i / 10, volume: 1000 })) };
        else if (url.pathname.endsWith('/news')) json = { market: 'ALL', items: [], keywords: [], updated_at: new Date().toISOString() };
        await route.fulfill({ json });
      });
      await page.goto(`${process.env.PREVIEW_URL || 'http://127.0.0.1:5175'}/?ticker=AAPL&period=1mo&chart=candles&interval=1d`);
      const chart = page.locator('.professional-chart');
      await chart.locator('.professional-canvas').waitFor();
      await page.locator('.indicator-trigger').click();
      if (mode === 'duplicates') {
        assert.equal(await chart.getAttribute('data-overlay-count'), '2');
        assert.equal(await chart.getAttribute('data-pane-count'), '3');
        assert.equal(await page.locator('.indicator-trigger').innerText(), '指标 4');
        await page.getByRole('checkbox', { name: 'MA5', exact: true }).uncheck();
      } else {
        if (mode === 'json' || mode === 'read') await page.getByText('无法读取指标偏好，已使用默认指标。', { exact: true }).waitFor();
        await page.getByRole('checkbox', { name: 'MA5', exact: true }).check();
        await page.waitForFunction(() => document.querySelector('.professional-chart')?.getAttribute('data-overlay-count') === '2');
        if (mode === 'write') {
          await page.getByText('指标更改暂未保存，本页仍可使用。', { exact: true }).waitFor();
          await page.screenshot({ path: `.local/indicator-storage-${width}.png` });
        }
        await page.evaluate(() => { window.__indicatorStorageBlocked = false; sessionStorage.setItem('indicator-storage-recovered', '1'); });
        await page.getByRole('checkbox', { name: 'MA10', exact: true }).check();
        assert.equal(await page.locator('.indicator-storage-notice').count(), 0);
      }
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('marketdesk:indicators:v1')).state);
      assert.equal(saved.overlays.length, new Set(saved.overlays).size);
      assert.equal(saved.panels.length, new Set(saved.panels).size);
      const expectedOverlays = saved.overlays.length;
      await page.reload();
      await page.locator('.professional-canvas').waitFor();
      assert.equal(await chart.getAttribute('data-overlay-count'), String(expectedOverlays));
      assert.deepEqual(errors, []);
      assert.deepEqual(duplicateKeys, []);
      report.push({ ...scenario, errors, duplicateKeys, expectedOverlays, chartUsable: true, persistedAfterRecovery: true });
      await page.close();
    }
    fs.writeFileSync('reports/indicator-storage-check.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
