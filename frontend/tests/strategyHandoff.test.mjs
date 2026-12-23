import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGoalFromChartAnalysis,
  buildGoalFromNewsAnalysis,
  buildGoalFromNewsItem,
  createResearchDraft,
  researchPromptPresets,
} from '../src/terminal/strategyHandoff.ts';
import { validMandate } from '../src/terminal/portfolio.ts';
import { volatilityAllocationGoal } from '../src/terminal/strategyCapabilities.ts';

test('research prompt presets cover volatility target and staged plan goals', () => {
  const volPreset = researchPromptPresets.find((p) => p.id === 'vol-target');
  const stagedPreset = researchPromptPresets.find((p) => p.id === 'staged-plan');
  assert.ok(volPreset);
  assert.ok(stagedPreset);
  const volGoal = volPreset.goal('BTCUSDT', 90000);
  assert.equal(volatilityAllocationGoal(volGoal), true);
  const stagedGoal = stagedPreset.goal('BTCUSDT', 100000);
  assert.match(stagedGoal, /94000/);
  assert.match(stagedGoal, /104000/);
});

test('chart and news AI handoff builders produce valid mandate drafts', () => {
  const chartGoal = buildGoalFromChartAnalysis('ETHUSDT', {
    ticker: 'ETHUSDT',
    outlook: '震荡偏多',
    summary: '均线多头排列，量能温和放大',
    drivers: ['突破20日均线', '资金流入'],
    watch: ['关注3200支撑位'],
    annotations: [{ id: 'a1', kind: 'support', label: '支撑', price: 3200, timestamp: '2026-11-10', detail: '前低支撑' }],
    data: [],
    provider: 'DeepSeek',
    model: 'deepseek-chat',
    analyzed_at: '2026-11-16T00:00:00Z',
    context: { bar_count: 120, news_count: 5 },
  });
  assert.match(chartGoal, /震荡偏多/);
  assert.match(chartGoal, /支撑\(3200\)/);

  const newsGoal = buildGoalFromNewsItem('SOLUSDT', {
    title: 'Solana 生态交易量创季度新高',
    summary: '链上活跃地址与 DEX 成交额持续增长',
    source: 'PANews',
    published_at: '2026-11-16T00:00:00Z',
  });
  assert.match(newsGoal, /SOLUSDT/);
  assert.match(newsGoal, /Solana 生态交易量创季度新高/);

  const newsAnalysisGoal = buildGoalFromNewsAnalysis('BTCUSDT', {
    ticker: 'BTCUSDT',
    outlook: '偏乐观',
    summary: 'ETF 净流入推动市场情绪改善',
    drivers: [],
    watch: ['注意宏观数据波动'],
    annotations: [],
    data: [],
    provider: 'DeepSeek',
    model: 'deepseek-chat',
    analyzed_at: '2026-11-16T00:00:00Z',
    context: { bar_count: 0, news_count: 20 },
  });
  assert.match(newsAnalysisGoal, /ETF 净流入/);

  const draft = createResearchDraft(
    { ticker: 'ETHUSDT', name: 'Ethereum / USDT', market: 'CRYPTO' },
    { name: 'ETH AI 研判策略', goal: chartGoal },
  );
  assert.doesNotThrow(() => validMandate(draft));
  assert.equal(draft.instrument?.ticker, 'ETHUSDT');
});
