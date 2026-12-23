const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const universe = Array.from({ length: 3890 }, (_, index) => ({ ticker: String(600001 + index), name: `成员 ${index + 1}`,
  price: index < 2 ? null : 10 + index / 100, change_percent: index < 2 ? null : (index % 100 - 50) / 10,
  volume: index < 2 ? null : 1000 + index, amount: index < 2 ? null : 1000000 + index * 1000 }));
const boards = Array.from({ length: 72 }, (_, index) => ({ ticker: `BK${1000 + index}`, name: `板块 ${index + 1}`,
  price: 1000 + index, change_percent: 5 - index / 10, volume: 100000, amount: 1e9, advancers: 10, flat: 1, decliners: 5 }));
const memberRows = (sort, page, total) => [...universe.slice(0, total)].sort((a, b) => Number(a.price === null) - Number(b.price === null)
  || (sort === 'amount' ? b.amount - a.amount
    : (sort === 'weak' ? a.change_percent - b.change_percent : b.change_percent - a.change_percent)) || a.ticker.localeCompare(b.ticker))
  .slice((page - 1) * 12, page * 12);

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [], releases = [];
  try {
    for (const width of [1440, 1024, 390, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      const errors = [], requests = [];
      let total = 3890, gate, release, held = false;
      page.on('pageerror', error => errors.push(error.message));
      await page.routeWebSocket('**/ws/stock-updates', socket => socket.onMessage(raw => {
        if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}');
      }));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), code = url.pathname.split('/')[4];
        const boardPage = Number(url.searchParams.get('page') || 1);
        const sort = url.searchParams.get('sort') || 'strong';
        let json = { results: [] };
        if (url.pathname.endsWith('/members')) {
          requests.push({ page: boardPage, sort });
          json = { rows: memberRows(sort, boardPage, total), total, page: boardPage, page_size: 12, source: 'Fixture', updated_at: new Date().toISOString() };
          if (gate && sort === 'weak') { held = true; await gate; }
        } else if (url.pathname.endsWith('/boards')) {
          const query = url.searchParams.get('query') || '';
          const matching = boards.filter(board => board.ticker.includes(query) || board.name.includes(query));
          json = { rows: matching.slice((boardPage - 1) * 24, boardPage * 24), total: matching.length, page: boardPage, page_size: 24, source: 'Fixture', updated_at: new Date().toISOString() };
        } else if (url.pathname.endsWith('/indices')) json = { rows: [{ ticker: 'SH000001', name: '上证指数', price: 3600, change_percent: 1, volume: 10000 }] };
        else if (url.pathname.endsWith('/hotspots')) json = { market: 'CN', indices: [], sectors: [], leaders: [], laggards: [], active: [],
          breadth: { advancers: 10, decliners: 5, flat: 1, total: 16 }, summary: { mode: 'full_market', breadth_ratio: 62.5 }, updated_at: new Date().toISOString() };
        else if (url.pathname.endsWith('/history')) json = { ticker: code, interval: url.searchParams.get('interval'), price_type: 'ohlc', source: 'Fixture', data: Array.from({ length: 120 }, (_, index) => ({
          timestamp: new Date(Date.UTC(2026, 10, 4, 1, 30 + index)).toISOString(), open: 3600 + index / 10, high: 3601 + index / 10,
          low: 3599 + index / 10, close: 3600 + index / 10, volume: 1000 + index })) };
        else if (url.pathname.endsWith('/quote')) json = { ticker: code, price: 10, volume: 1000, change_percent: 1 };
        else if (url.pathname.endsWith('/tags')) json = { industry: null, boards: [], source: 'Fixture' };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/news')) json = { market: 'ALL', items: [], keywords: [], updated_at: new Date().toISOString() };
        try { await route.fulfill({ json }); } catch { /* Superseded requests may have been canceled. */ }
      });
      await page.clock.install({ time: new Date('2026-11-04T02:30:00Z') });
      await page.goto(`${process.env.PREVIEW_URL || 'http://127.0.0.1:5173'}/?view=markets&market=CN`);
      const focus = page.locator('.cn-board-focus');
      const memberPager = page.getByRole('navigation', { name: '成分股分页', exact: true });
      const boardPager = page.getByRole('navigation', { name: '板块分页', exact: true });
      const selectedPage = () => memberPager.getByRole('combobox', { name: '页码', exact: true });
      const codes = () => focus.locator('.cn-stock-rows button').evaluateAll(nodes => nodes.map(node => node.dataset.marketTicker));
      const expectRows = async (sort, currentPage) => {
        const expected = memberRows(sort, currentPage, total).map(row => row.ticker);
        await page.waitForFunction(expected => JSON.stringify([...document.querySelectorAll('.cn-board-focus .cn-stock-rows button')].map(node => node.dataset.marketTicker)) === JSON.stringify(expected), expected);
        assert.deepEqual(await codes(), expected);
        assert.equal(await selectedPage().inputValue(), String(currentPage));
      };
      await expectRows('strong', 1);
      await boardPager.getByRole('combobox', { name: '页码', exact: true }).selectOption('3');
      await focus.getByRole('heading', { name: '板块 49', exact: true }).waitFor();
      await selectedPage().selectOption('101');
      await expectRows('strong', 101);
      const sorting = page.getByRole('group', { name: '成分股排序', exact: true });
      await sorting.getByRole('button', { name: '跌幅', exact: true }).click();
      await expectRows('weak', 1);
      await selectedPage().selectOption('101');
      await expectRows('weak', 101);
      await sorting.getByRole('button', { name: '成交额', exact: true }).click();
      await expectRows('amount', 1);
      await selectedPage().selectOption('325');
      await expectRows('amount', 325);
      assert.deepEqual(await focus.locator('.cn-row-value b').allInnerTexts(), ['—', '—']);
      assert.deepEqual(await focus.locator('.cn-row-change').allInnerTexts(), ['—', '—']);
      assert.equal(await focus.locator('.cn-row-rank').first().innerText(), '3889');
      assert(await memberPager.getByRole('button', { name: '下一页', exact: true }).isDisabled());
      await memberPager.getByRole('button', { name: '上一页', exact: true }).click();
      await expectRows('amount', 324);
      await memberPager.getByRole('button', { name: '下一页', exact: true }).click();
      await expectRows('amount', 325);
      await focus.locator('.cn-stock-rows button').first().click();
      await page.locator('.hero-quote > strong').filter({ hasText: /^¥10\.00$/ }).waitFor();
      await page.getByRole('button', { name: '返回板块', exact: true }).click();
      await expectRows('amount', 325);
      assert.equal(await boardPager.getByRole('combobox', { name: '页码', exact: true }).inputValue(), '3');
      assert.equal(await sorting.getByRole('button', { name: '成交额', exact: true }).getAttribute('aria-pressed'), 'true');
      total = 1200;
      await page.clock.runFor(31000);
      await expectRows('amount', 100);
      gate = new Promise(resolve => { release = resolve; releases.push(resolve); });
      await sorting.getByRole('button', { name: '跌幅', exact: true }).click();
      for (let attempt = 0; !held && attempt < 100; attempt++) await page.waitForTimeout(10);
      assert(held);
      await sorting.getByRole('button', { name: '涨幅', exact: true }).click();
      await expectRows('strong', 1);
      gate = null;
      release();
      await page.clock.runFor(100);
      await expectRows('strong', 1);
      await page.getByRole('button', { name: '设置', exact: true }).click();
      await page.getByRole('tab', { name: '语言', exact: true }).click();
      await page.getByRole('button', { name: 'English', exact: true }).click();
      await page.getByRole('button', { name: 'Close settings', exact: true }).click();
      await page.getByRole('group', { name: 'Sort constituents', exact: true }).waitFor();
      assert.equal(await page.getByRole('navigation', { name: 'Constituent pages', exact: true }).getByRole('combobox', { name: 'Page number', exact: true }).inputValue(), '1');
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Market controls must fit the viewport');
      await focus.screenshot({ path: `.local/board-members-${width}.png` });
      assert(requests.some(request => request.page === 101 && request.sort === 'weak'));
      assert.deepEqual(errors, []);
      report.push({ width, sorts: ['strong', 'weak', 'amount'], directPages: [101, 325], sortResetsPage: true,
        returnRetainsSortAndPages: true, shrinkingTotalClampsPage: true, supersededSortIgnored: true, unquotedMembersRemainVisible: true, englishLabels: true });
      await page.close();
    }
    fs.writeFileSync('reports/board-members-browser-check.json', JSON.stringify({ controlled: true, report }, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    for (const release of releases) release();
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
