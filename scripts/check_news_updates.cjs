const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const report = [];
  try {
    for (const width of [1440, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      const errors = [], analysisRequests = [];
      let stream, generation = 1, tick = 0;
      const items = Array.from({ length: 80 }, (_, index) => ({ title: `Market headline ${index}`, summary: `Controlled financial story ${index}`,
        source: index % 2 ? 'Second wire' : 'First wire', published_at: new Date(Date.UTC(2026, 10, 4, 2, 30 - index)).toISOString(), market: 'ALL' }));
      const extra = { ...items[0], title: 'Market headline new', published_at: '2026-11-04T02:31:00Z' };
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => {
        localStorage.setItem('marketdesk:ai-profiles:v1', JSON.stringify({ activeId: 'fixture', profiles: [
          { id: 'fixture', name: 'Controlled fixture', baseUrl: 'https://fixture.example/v1', model: 'fixture', protocol: 'chat', updatedAt: 1 },
        ] }));
        sessionStorage.setItem('marketdesk:ai-keys:v1', JSON.stringify({ fixture: 'controlled-key' }));
        window.__newsTimeFormats = 0;
        Intl.DateTimeFormat = new Proxy(Intl.DateTimeFormat, { construct(target, args) {
          const options = args[1];
          if (options?.month === '2-digit' && options.day === '2-digit' && options.hour === '2-digit' && !options.timeZone) window.__newsTimeFormats++;
          return Reflect.construct(target, args);
        } });
      });
      await page.routeWebSocket('**/ws/stock-updates', socket => {
        stream = socket;
        socket.onMessage(raw => { if (JSON.parse(raw).type === 'ping') socket.send('{"type":"pong"}'); });
      });
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url()), ticker = url.pathname.split('/')[4];
        let json = { results: [] };
        if (url.pathname.endsWith('/news')) json = { market: 'ALL', items: generation === 1 ? items : [extra, ...items], keywords: [],
          updated_at: generation === 1 ? '2026-11-04T02:30:00Z' : '2026-11-04T02:31:00Z' };
        else if (url.pathname.endsWith('/quotes')) json = { quotes: [], unavailable: [] };
        else if (url.pathname.endsWith('/quote')) json = { ticker, price: 100, volume: 1000, change_percent: 0 };
        else if (url.pathname.endsWith('/analyze')) {
          const request = route.request().postDataJSON();
          analysisRequests.push(request);
          json = { scope: 'news', ticker: '', period: '1mo', interval: '1d', provider: 'Fixture', model: 'fixture',
            analyzed_at: new Date().toISOString(), summary: 'Controlled visible-news analysis', outlook: '', drivers: [], watch: [], annotations: [], data: [],
            context: { bar_count: 0, news_count: request.news_items.length, indicators: {}, news_sources: [], news: [] } };
        }
        await route.fulfill({ json });
      });
      await page.clock.install({ time: new Date('2026-11-04T02:30:00Z') });
      await page.goto(`${process.env.PREVIEW_URL || 'http://127.0.0.1:5173'}/?view=news&market=US`);
      await page.locator('.news-feed button').last().waitFor();
      assert.equal(await page.locator('.news-feed button').count(), 80);
      const story = page.locator('.news-feed button').nth(40);
      await story.focus();
      const scroll = await page.evaluate(() => scrollY);
      const push = async count => {
        for (let index = 0; index < count; index++) {
          tick++;
          const price = 100 + tick;
          stream.send(JSON.stringify({ type: 'update', data: { ticker: 'AAPL', price, change_percent: tick, volume: 1000 + tick,
            as_of: new Date(Date.UTC(2026, 10, 4, 2, 30, tick)).toISOString(), fetched_at: '2026-11-04T02:30:00Z' } }));
          await page.waitForFunction(price => [...document.querySelectorAll('.watch-item')].some(item =>
            item.textContent.includes('AAPL') && item.querySelector('.watch-value strong')?.textContent === `$${price.toFixed(2)}`), price);
        }
      };
      await page.evaluate(() => { window.__newsTimeFormats = 0; });
      await push(25);
      const formatsForQuotes = await page.evaluate(() => window.__newsTimeFormats);
      assert.equal(await story.evaluate(node => node === document.activeElement), true);
      assert(Math.abs(await page.evaluate(() => scrollY) - scroll) <= 1);
      const search = page.getByRole('textbox', { name: '筛选财经新闻', exact: true });
      await search.fill('headline');
      await page.getByRole('combobox', { name: '新闻来源', exact: true }).selectOption('First wire');
      assert.equal(await page.locator('.news-feed button').count(), 40);
      await page.getByRole('button', { name: 'AI 分析', exact: true }).click();
      await page.locator('.analysis-summary').waitFor();
      assert.equal(analysisRequests.length, 1);
      assert.deepEqual(analysisRequests[0].news_items.map(item => item.title), items.filter(item => item.source === 'First wire').slice(0, 24).map(item => item.title));
      await page.locator('.news-feed button').first().click();
      await page.getByRole('dialog').waitFor();
      await page.evaluate(() => { window.__newsTimeFormats = 0; });
      await push(5);
      const formatsWhileReading = await page.evaluate(() => window.__newsTimeFormats);
      assert.equal(await page.getByRole('dialog').getByRole('heading').innerText(), items[0].title);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.news-feed button').first().evaluate(node => node === document.activeElement), true);
      generation = 2;
      await page.clock.runFor(61000);
      await page.waitForFunction(() => document.querySelector('.news-feed h3')?.textContent === 'Market headline new');
      assert.equal(await page.locator('.news-feed button').count(), 41);
      await search.fill('no matching story');
      assert(await page.getByRole('button', { name: 'AI 分析', exact: true }).isDisabled());
      await page.getByRole('button', { name: '清除筛选', exact: true }).click();
      assert.equal(await page.locator('.news-feed button').count(), 81);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.getByRole('button', { name: '设置', exact: true }).click();
      await page.getByRole('tab', { name: '语言', exact: true }).click();
      await page.getByRole('button', { name: 'English', exact: true }).click();
      await page.getByRole('button', { name: 'Close settings', exact: true }).click();
      assert.equal(await page.locator('.news-page h1').innerText(), 'News');
      await page.getByRole('textbox', { name: 'Filter financial news', exact: true }).waitFor();
      await page.locator('.news-feed button').first().click();
      await page.getByRole('button', { name: 'Close news', exact: true }).waitFor();
      await page.keyboard.press('Escape');
      if (!process.env.NEWS_UPDATES_BASELINE) {
        assert.equal(formatsForQuotes, 0, 'Quote updates must not reformat the unchanged news list');
        assert.equal(formatsWhileReading, 0, 'Quote updates must not reformat the unchanged reading dialog');
      }
      assert.deepEqual(errors, []);
      report.push({ width, quoteUpdates: 30, formatsForQuotes, formatsWhileReading, filterAndAnalysisSnapshot: true, newsRefresh: true, focusAndScrollRetained: true, languageSwitch: true });
      await page.close();
    }
    fs.writeFileSync('reports/news-updates-browser-check.json', JSON.stringify({ controlled: true, report }, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
