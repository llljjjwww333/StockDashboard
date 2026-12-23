import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeBootSnapshot } from '../src/terminal/bootProgress.ts';

const base = {
  online: true,
  view: 'overview',
  ticker: 'BTCUSDT',
  quoteReady: false,
  quoteFresh: false,
  historyReady: false,
  marketReady: false,
  newsReady: false,
  streamConnected: false,
  hasError: false,
  elapsedMs: 0,
};

test('cold start creeps smoothly, surfaces cold-start note after 3.2s, and allows skip after 7.5s', () => {
  const t0 = computeBootSnapshot({ ...base, elapsedMs: 100 });
  const t4 = computeBootSnapshot({ ...base, elapsedMs: 4000 });
  const t8 = computeBootSnapshot({ ...base, elapsedMs: 8000 });
  assert.equal(t0.ready, false);
  assert.equal(t0.coldStartNotice, false);
  assert.equal(t0.allowSkip, false);
  assert(t4.targetProgress > t0.targetProgress && t4.targetProgress < 50);
  assert.equal(t4.coldStartNotice, true);
  assert.equal(t4.stages.find((s) => s.id === 'node')?.detail, '唤醒中');
  assert.equal(t8.allowSkip, true);
  assert.match(t8.skipLabel, /后台继续加载/);
});

test('live overview signals complete cleanly to 100% once quote, history, and market breadth arrive', () => {
  const partial = computeBootSnapshot({ ...base, quoteReady: true, quoteFresh: true, elapsedMs: 400 });
  assert.equal(partial.ready, false);
  assert(partial.targetProgress >= 64);

  const done = computeBootSnapshot({
    ...base,
    quoteReady: true,
    quoteFresh: true,
    historyReady: true,
    marketReady: true,
    elapsedMs: 420,
  });
  assert.equal(done.ready, true);
  assert.equal(done.targetProgress, 100);
  assert(done.stages.every((s) => s.status === 'done'));
});

test('cached return visit completes swiftly even if cloud backend is still waking up', () => {
  const early = computeBootSnapshot({
    ...base,
    quoteReady: true,
    quoteFresh: false,
    historyReady: true,
    marketReady: true,
    elapsedMs: 300,
  });
  assert.equal(early.ready, false);
  assert(early.targetProgress >= 90);
  assert.equal(early.stages.find((s) => s.id === 'market')?.status, 'cached');

  const settled = computeBootSnapshot({
    ...base,
    quoteReady: true,
    quoteFresh: false,
    historyReady: true,
    marketReady: true,
    elapsedMs: 1000,
  });
  assert.equal(settled.ready, true);
  assert.equal(settled.targetProgress, 100);
});

test('offline mode finishes promptly without trapping the user on the splash screen', () => {
  const snap = computeBootSnapshot({ ...base, online: false, elapsedMs: 800 });
  assert.equal(snap.ready, true);
  assert.equal(snap.targetProgress, 100);
  assert.equal(snap.stages.find((s) => s.id === 'node')?.detail, '离线模式');
});
