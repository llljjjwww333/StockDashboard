import type { AnalysisResult } from '../ai/types';
import type { WatchlistStock } from '../store/stockStore';
import { defaultMandate, type Mandate } from './portfolio.ts';
import type { NewsItem } from './types';

export type ResearchPromptPreset = {
  id: string;
  label: string;
  hint: string;
  goal: (ticker: string, price?: number) => string;
};

function formatReferencePrice(value: number): string {
  if (value >= 1000) return String(Math.round(value));
  if (value >= 10) return Number(value.toFixed(2)).toString();
  if (value >= 0.1) return Number(value.toFixed(4)).toString();
  return Number(value.toFixed(6)).toString();
}

export const researchPromptPresets: ResearchPromptPreset[] = [
  {
    id: 'trend-follow',
    label: '趋势跟随',
    hint: '均线多头 + 收盘风控',
    goal: (ticker) =>
      `针对 ${ticker} 设计趋势跟随策略：当收盘价站上20日均线且短周期均线高于长周期均线时做多，跌破趋势均线或收盘回撤超过6%时退出，单标的仓位上限30%。`,
  },
  {
    id: 'vol-target',
    label: '目标波动率控仓',
    hint: '按30日波动动态调仓',
    goal: (ticker) =>
      `针对 ${ticker} 设计目标波动率策略：趋势过滤器为收盘价高于60日均线且20日动量为正时持有；目标波动率12%，按30日对数收益年化波动率计算目标仓位（12%/σ），仓位上限40%，再平衡阈值3%。`,
  },
  {
    id: 'staged-plan',
    label: '分批建仓止盈',
    hint: '首仓 + 突破加仓 + 滞涨减半',
    goal: (ticker, price) => {
      const ref = price && Number.isFinite(price) && price > 0 ? price : null;
      const lower = ref ? formatReferencePrice(ref * 0.94) : '近期震荡下沿';
      const upper = ref ? formatReferencePrice(ref * 1.04) : '近期震荡上沿';
      return `针对 ${ticker} 设计分批量价策略：参考MA5/MA20/MA60均线结构，空仓时收盘站上MA20、量比大于1.3且MACD柱转正建首仓15%-20%；放量突破${lower}-${upper}区间并连续站稳2个交易日加仓至35%；缩量回踩MA20且RSI回升补仓；单次下单不超过20%，跌破均价6%或前15日低点止损，高位放量长上影或MA60滞涨减半仓，总仓位上限40%。`;
    },
  },
  {
    id: 'mean-reversion',
    label: '超卖均值回归',
    hint: 'RSI/布林下轨反弹',
    goal: (ticker) =>
      `针对 ${ticker} 设计均值回归策略：当14日RSI低于30且收盘跌破20日布林下轨时逢低建仓，RSI回升至65以上或收盘回到布林中轨上方时获利了结，收盘止损5%，仓位上限25%。`,
  },
  {
    id: 'volume-breakout',
    label: '放量突破',
    hint: '量价齐升突破前高',
    goal: (ticker) =>
      `针对 ${ticker} 设计量价突破策略：当收盘创近20日新高且当日量比大于1.5时买入，收盘跌破10日均线或止损5%时离场，单标的仓位上限30%。`,
  },
];

export function buildGoalFromChartAnalysis(ticker: string, result: AnalysisResult): string {
  const parts: string[] = [];
  if (result.outlook) parts.push(`AI研判方向：${result.outlook}。`);
  if (result.summary) parts.push(`核心观点：${result.summary.trim()}`);
  if (result.drivers.length) parts.push(`关键驱动：${result.drivers.slice(0, 3).join('；')}。`);
  const levels = result.annotations
    .slice(0, 4)
    .map((point) => `${point.label}(${point.price})`)
    .join('、');
  if (levels) parts.push(`关键价位参考：${levels}。`);
  if (result.watch.length) parts.push(`风控关注：${result.watch.slice(0, 2).join('；')}。`);
  parts.push(`请结合以上 ${ticker} 研判，生成可回测的日线买卖规则与仓位止损参数。`);
  return parts.join('\n').slice(0, 15000);
}

export function buildGoalFromNewsAnalysis(ticker: string, result: AnalysisResult): string {
  const parts: string[] = [`基于 ${ticker} 关联情报的 AI 摘要设计应对策略：`];
  if (result.outlook) parts.push(`情绪判断：${result.outlook}。`);
  if (result.summary) parts.push(result.summary.trim());
  if (result.watch.length) parts.push(`重点监控：${result.watch.slice(0, 2).join('；')}。`);
  parts.push('请结合当前行情趋势与量价结构，转化为可执行的日线入场、离场与止损规则，避免追高。');
  return parts.join('\n').slice(0, 15000);
}

export function buildGoalFromNewsItem(ticker: string, item: NewsItem): string {
  const headline = item.title.trim();
  const detail = item.summary.trim();
  const body = detail && detail !== headline ? `\n摘要：${detail.slice(0, 400)}` : '';
  return `结合快讯事件研究 ${ticker} 交易策略：\n标题：${headline}${body}\n请转化为基于OHLCV量价指标的日线入场确认、仓位上限与收盘止损规则。`.slice(0, 15000);
}

export function createResearchDraft(
  instrument: WatchlistStock,
  options: { name?: string; goal?: string; maxSingle?: number; includeNews?: boolean } = {},
): Mandate {
  const baseSymbol = instrument.ticker.replace(/USDT$/, '');
  return {
    ...defaultMandate,
    id: crypto.randomUUID(),
    name: (options.name?.trim() || `${baseSymbol} AI 研究策略`).slice(0, 80),
    instrument,
    goal: (options.goal?.trim() || defaultMandate.goal).slice(0, 15000),
    maxSingle: options.maxSingle ?? defaultMandate.maxSingle,
    maxGross: options.maxSingle ?? defaultMandate.maxSingle,
    maxPositions: 1,
    news: options.includeNews ?? true,
  };
}
