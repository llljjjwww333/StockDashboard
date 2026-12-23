const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const bars = Array.from({ length: 80 }, (_, i) => ({ timestamp: new Date(Date.UTC(2026, 6, i + 1)).toISOString(),
  open: 100 + i / 10, close: 100.1 + i / 10, high: 101 + i / 10, low: 99 + i / 10, volume: 1000 + i }));
const boards = Array.from({ length: 48 }, (_, i) => ({ ticker: `BK${1000 + i}`, name: `板块 ${i + 1}`,
  price: 1000 + i, change_percent: i / 10, volume: 100000, amount: 1e9 }));
const members = Array.from({ length: 60 }, (_, i) => ({ ticker: String(600001 + i), name: `成员 ${i + 1}`,
  price: 10 + i, change_percent: i / 10, volume: 1000, amount: 1e6 }));

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [];
  try {
    for (const width of process.env.NAVIGATION_WIDTH ? [Number(process.env.NAVIGATION_WIDTH)] : [1440, 1024, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 }, hasTouch: width <= 1024 });
      const errors = [], subscriptions = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.addInitScript(() => { if (!localStorage.getItem('stock-dashboard-watchlist')) localStorage.setItem('stock-dashboard-watchlist', JSON.stringify({ version: 0, state: {
        watchlist: [{ ticker: 'AAPL', name: 'Apple', market: 'US' }, { ticker: 'NVDA', name: 'NVIDIA', market: 'US' }], selectedTicker: 'AAPL',
      } })); });
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        const message = JSON.parse(raw);
        subscriptions.push(message);
        if (message.type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
        const current = Number(url.searchParams.get('page') || 1);
        let json = { results: [] };
        if (url.pathname.endsWith('/history')) json = { ticker, data: bars, interval: url.searchParams.get('interval'), price_type: 'ohlc', adjustment: 'none', source: 'Fixture' };
        else if (url.pathname.endsWith('/quote')) json = { ticker, price: 108, change_percent: 1, volume: 1000 };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/boards')) json = { rows: boards.slice((current - 1) * 24, current * 24), total: 48, page: current, page_size: 24, source: 'Fixture', updated_at: new Date().toISOString() };
        else if (url.pathname.endsWith('/members')) json = { rows: members.slice((current - 1) * 12, current * 12), total: 60, page: current, page_size: 12, source: 'Fixture', updated_at: new Date().toISOString() };
        else if (url.pathname.endsWith('/indices')) json = { rows: [{ ticker: 'SH000001', name: '上证指数', price: 3600, change_percent: 1, volume: 10000 }] };
        else if (url.pathname.endsWith('/tags')) json = { industry: null, boards: [], source: 'Fixture' };
        else if (url.pathname.endsWith('/hotspots')) json = { market: url.searchParams.get('market'), indices: [], sectors: [], leaders: [], laggards: [], active: [],
          breadth: { total: 2, advancers: 1, decliners: 1, flat: 0 }, summary: { mode: 'full_market', breadth_ratio: 50 }, updated_at: new Date().toISOString() };
        else if (url.pathname.endsWith('/news')) json = { market: 'ALL', keywords: [], updated_at: new Date().toISOString(),
          items: Array.from({ length: 80 }, (_, i) => ({ title: `Headline ${i}`, summary: `Story ${i}`, market: 'ALL', source: 'Fixture', published_at: new Date(Date.UTC(2026, 10, 4, 2, 30 - i)).toISOString() })) };
        await route.fulfill({ json });
      });
      const base = process.env.PREVIEW_URL || 'http://127.0.0.1:5173';
      await page.goto(`${base}/?ticker=AAPL&period=3mo&chart=candles&interval=1d`);
      const tickerIs = ticker => page.waitForFunction(value => document.querySelector('.instrument-title strong')?.textContent === value, ticker);
      const activePeriod = () => page.locator('.period-tabs button[aria-pressed="true"]').innerText();
      const historyLength = () => page.evaluate(() => history.length);
      const nav = name => page.locator('.primary-nav').getByRole('button', { name, exact: true }).click();
      await tickerIs('AAPL');
      await page.locator('.professional-canvas').waitFor();
      const initialLength = await historyLength();
      await page.locator('.watch-select').filter({ hasText: 'NVDA' }).click();
      await tickerIs('NVDA');
      await page.getByRole('group', { name: '时间范围', exact: true }).getByRole('button', { name: '1年', exact: true }).click();
      assert.equal(await historyLength(), initialLength + 1);
      await page.goBack();
      await tickerIs('AAPL');
      assert.equal(await activePeriod(), '3月');
      await page.goForward();
      await tickerIs('NVDA');
      assert.equal(await activePeriod(), '1年');
      await page.getByRole('button', { name: '设置', exact: true }).click();
      await page.locator('dialog[open]').waitFor();
      await page.goBack();
      await tickerIs('AAPL');
      assert.equal(await page.locator('dialog[open]').count(), 0);
      await page.getByRole('button', { name: '移除 AAPL', exact: true }).click();
      await page.goForward();
      await tickerIs('NVDA');
      await page.goBack();
      await tickerIs('AAPL');
      assert.equal(await page.locator('.watch-item').count(), 1);
      await page.getByRole('button', { name: '加入自选', exact: true }).waitFor();

      await nav('情报');
      const story = page.locator('.news-feed button').nth(40);
      await story.focus();
      await page.waitForTimeout(100);
      const newsScroll = await page.evaluate(() => scrollY);
      assert(newsScroll > 500);
      await page.keyboard.press('2');
      await page.locator('.markets-page').waitFor();
      await page.goBack();
      await page.locator('.news-page').waitFor();
      await page.waitForFunction(y => Math.abs(scrollY - y) < 3, newsScroll);
      await page.reload();
      await page.locator('.news-feed button').last().waitFor();
      await page.waitForFunction(y => Math.abs(scrollY - y) < 3, newsScroll);
      await page.goForward();
      await page.locator('.markets-page').waitFor();
      await page.locator('.market-context').getByRole('button', { name: 'A 股', exact: true }).click();
      const focus = page.locator('.cn-board-focus');
      const boardPage = page.getByRole('navigation', { name: '板块分页', exact: true }).getByRole('combobox', { name: '页码', exact: true });
      const memberPage = page.getByRole('navigation', { name: '成分股分页', exact: true }).getByRole('combobox', { name: '页码', exact: true });
      await boardPage.selectOption('2');
      await focus.getByRole('heading', { name: '板块 25', exact: true }).waitFor();
      await page.getByRole('group', { name: '成分股排序', exact: true }).getByRole('button', { name: '成交额', exact: true }).click();
      await memberPage.selectOption('3');
      await focus.locator('[data-market-ticker="600025"]').waitFor();
      const row = focus.locator('[data-market-ticker="600025"]');
      await row.scrollIntoViewIfNeeded();
      await page.waitForTimeout(100);
      const origin = await row.evaluate(node => ({ id: node.id, top: node.getBoundingClientRect().top }));
      const marketLength = await historyLength();
      await row.click();
      await tickerIs('600025');
      await page.goBack();
      await focus.getByRole('heading', { name: '板块 25', exact: true }).waitFor();
      assert.equal(await boardPage.inputValue(), '2');
      assert.equal(await memberPage.inputValue(), '3');
      await page.waitForFunction(({ id, top }) => document.activeElement?.id === id &&
        Math.abs(document.getElementById(id).getBoundingClientRect().top - top) < 3, origin);
      await page.goForward();
      await tickerIs('600025');
      await page.reload();
      await tickerIs('600025');
      assert.equal(await page.getByRole('button', { name: '返回板块', exact: true }).count(), 1, 'Reload should keep the market return path');
      await page.getByRole('button', { name: '返回板块', exact: true }).click();
      await focus.getByRole('heading', { name: '板块 25', exact: true }).waitFor();
      assert.equal(await historyLength(), marketLength + 1, 'Return button should traverse the existing entry');
      assert.equal(await memberPage.inputValue(), '3');
      await page.reload();
      await focus.getByRole('heading', { name: '板块 25', exact: true }).waitFor();
      assert.equal(await boardPage.inputValue(), '2', 'Reload should retain the board page');
      assert.equal(await memberPage.inputValue(), '3', 'Reload should retain the member page');
      assert.equal(await page.getByRole('group', { name: '成分股排序', exact: true }).getByRole('button', { name: '成交额', exact: true }).getAttribute('aria-pressed'), 'true');
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert(subscriptions.some(message => message.type === 'subscribe' && message.data.ticker === '600025'));
      assert.deepEqual(errors, []);
      report.push({ width, stockBackForward: true, independentChartRanges: true, dialogsCloseOnBack: true,
        removedFavoriteAsPreview: true, newsScrollRestored: true, newsReloadScrollRestored: true, boardAndMemberPagesRestored: true,
        memberFocusAndOffsetRestored: true, returnButtonTraversesHistory: true, reloadRetainsMarketState: true });
      console.log(JSON.stringify(report.at(-1)));
      await page.close();
    }
    fs.writeFileSync('reports/navigation-browser-check.json', JSON.stringify({ controlled: true,
      preview_url: process.env.PREVIEW_URL || 'http://127.0.0.1:5173', report }, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
