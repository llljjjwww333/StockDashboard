import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeBootSnapshot } from '../src/terminal/bootProgress.ts';

const base = {
  online: true,
  view: 'overview',
  ticker: 'BTCUSDT',
  quoteReady: false,
  orderBookReady: false,
  historyReady: false,
  marketReady: false,
  newsReady: false,
  newsFailed: false,
  watchlistLoaded: 0,
  watchlistTotal: 5,
  hasCachedFallback: false,
  elapsedMs: 0,
};

test('progress stays strictly at 0% until real data loads — zero fake timer creep', () => {
  const t0 = computeBootSnapshot({ ...base, elapsedMs: 100 });
  const t5 = computeBootSnapshot({ ...base, elapsedMs: 5000 });
  const t15 = computeBootSnapshot({ ...base, elapsedMs: 15000 });
  assert.equal(t0.targetProgress, 0);
  assert.equal(t5.targetProgress, 0);
  assert.equal(t15.targetProgress, 0);
  assert.equal(t5.ready, false);
  assert.equal(t5.coldStartNotice, true);
  assert.equal(t15.ready, false);
});

test('progress advances strictly with each real loaded module and only hits 100% when all 5 are ready', () => {
  const s1 = computeBootSnapshot({ ...base, quoteReady: true, orderBookReady: true });
  assert.equal(s1.targetProgress, 35);
  assert.equal(s1.ready, false);
  assert.equal(s1.completedCount, 2);

  const s2 = computeBootSnapshot({ ...base, quoteReady: true, orderBookReady: true, historyReady: true });
  assert.equal(s2.targetProgress, 60);
  assert.equal(s2.ready, false);

  const s3 = computeBootSnapshot({
    ...base,
    quoteReady: true,
    orderBookReady: true,
    historyReady: true,
    marketReady: true,
    watchlistLoaded: 3,
  });
  assert.equal(s3.targetProgress, 86);
  assert.equal(s3.ready, false);

  // Even after 10 seconds, still NOT ready while news & remaining watchlist items are loading!
  const s4 = computeBootSnapshot({
    ...base,
    quoteReady: true,
    orderBookReady: true,
    historyReady: true,
    marketReady: true,
    watchlistLoaded: 5,
    newsReady: false,
    elapsedMs: 10000,
  });
  assert.equal(s4.targetProgress, 90);
  assert.equal(s4.ready, false);

  // All 5 real modules loaded -> 100% and ready!
  const done = computeBootSnapshot({
    ...base,
    quoteReady: true,
    orderBookReady: true,
    historyReady: true,
    marketReady: true,
    watchlistLoaded: 5,
    newsReady: true,
    elapsedMs: 650,
  });
  assert.equal(done.targetProgress, 100);
  assert.equal(done.ready, true);
  assert.equal(done.completedCount, 5);
});

test('explicit third-party news failure does not trap user once all core market data is 100% loaded', () => {
  const snap = computeBootSnapshot({
    ...base,
    quoteReady: true,
    orderBookReady: true,
    historyReady: true,
    marketReady: true,
    watchlistLoaded: 5,
    newsReady: false,
    newsFailed: true,
    elapsedMs: 1200,
  });
  assert.equal(snap.ready, true);
  assert.equal(snap.targetProgress, 100);
  assert.equal(snap.stages.find((s) => s.id === 'feed')?.status, 'degraded');
});

test('cached fallback offers manual skip button during slow cold start without auto-dismissing', () => {
  const snap = computeBootSnapshot({
    ...base,
    hasCachedFallback: true,
    elapsedMs: 4500,
  });
  assert.equal(snap.ready, false);
  assert.equal(snap.targetProgress, 0);
  assert.equal(snap.allowSkip, true);
  assert.match(snap.skipLabel, /先看上次缓存/);
});

test('offline mode enters local view cleanly without hanging', () => {
  const snap = computeBootSnapshot({ ...base, online: false, hasCachedFallback: true, elapsedMs: 200 });
  assert.equal(snap.ready, true);
  assert.equal(snap.targetProgress, 100);
});

test('mergeStoredQuotes preserves order_book whether HTTP quote arrives before or after WS tick', async () => {
  const { mergeStoredQuotes, toStoredQuote } = await import('../src/lib/quotes.ts');
  const book = { bids: [{ level: 1, price: 46600, volume: 1.5 }], asks: [{ level: 1, price: 46601, volume: 1.2 }] };
  const httpSnap = toStoredQuote({ ticker: 'BTCUSDT', price: 46600, change_percent: 2.1, volume: 100, as_of: '2026-12-23T15:00:00Z', order_book: book });
  const wsSnap = toStoredQuote({ ticker: 'BTCUSDT', price: 46605, change_percent: 2.2, volume: 101, as_of: '2026-12-23T15:00:01Z' });

  // Order 1: HTTP with order_book arrives first, newer WS tick without order_book arrives second.
  const s1 = mergeStoredQuotes({}, { BTCUSDT: httpSnap });
  const s2 = mergeStoredQuotes(s1, { BTCUSDT: wsSnap });
  assert.equal(s2.BTCUSDT.price, 46605);
  assert.deepEqual(s2.BTCUSDT.snapshot?.order_book, book);

  // Order 2: Newer WS tick without order_book arrives first, slightly older HTTP quote with order_book arrives second.
  const t1 = mergeStoredQuotes({}, { BTCUSDT: wsSnap });
  const t2 = mergeStoredQuotes(t1, { BTCUSDT: httpSnap });
  assert.equal(t2.BTCUSDT.price, 46605);
  assert.deepEqual(t2.BTCUSDT.snapshot?.order_book, book);
});
