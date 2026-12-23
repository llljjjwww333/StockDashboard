export type BootStageStatus = 'done' | 'cached' | 'active' | 'pending';

export type BootStage = {
  id: 'engine' | 'node' | 'market' | 'overview';
  label: string;
  status: BootStageStatus;
  detail: string;
};

export type BootSignals = {
  online: boolean;
  view: string;
  ticker: string;
  quoteReady: boolean;
  quoteFresh: boolean;
  historyReady: boolean;
  marketReady: boolean;
  newsReady: boolean;
  streamConnected: boolean;
  hasError: boolean;
  elapsedMs: number;
};

export type BootSnapshot = {
  targetProgress: number;
  ready: boolean;
  headline: string;
  coldStartNotice: boolean;
  allowSkip: boolean;
  skipLabel: string;
  stages: BootStage[];
};

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function computeBootSnapshot(signals: BootSignals): BootSnapshot {
  const {
    online,
    view,
    ticker,
    quoteReady,
    quoteFresh,
    historyReady,
    marketReady,
    newsReady,
    streamConnected,
    hasError,
    elapsedMs,
  } = signals;

  const isOverview = view === 'overview';
  const anyCachedOrLive = quoteReady || historyReady || marketReady || newsReady;
  const nodeConnected = quoteFresh || streamConnected || (!isOverview && (marketReady || newsReady));

  const primaryReady = isOverview
    ? quoteReady && historyReady
    : view === 'markets'
      ? marketReady
      : view === 'news'
        ? newsReady
        : anyCachedOrLive || elapsedMs >= 650;

  const secondaryReady = isOverview ? marketReady : true;

  // Complete cleanly once primary + secondary data are loaded, or gracefully fall through
  // when cached data is already painted / offline / backend temporarily errors.
  const ready =
    !online
      ? elapsedMs >= 750
      : hasError && elapsedMs >= 1600
        ? true
        : primaryReady && (secondaryReady || elapsedMs >= 1350)
          ? quoteFresh || !isOverview || elapsedMs >= 950
          : false;

  const stages: BootStage[] = [
    {
      id: 'engine',
      label: '终端引擎',
      status: 'done',
      detail: anyCachedOrLive && !quoteFresh ? '缓存命中' : '已就绪',
    },
    {
      id: 'node',
      label: '云端节点',
      status: !online
        ? 'cached'
        : nodeConnected
          ? 'done'
          : anyCachedOrLive
            ? 'active'
            : 'active',
      detail: !online
        ? '离线模式'
        : nodeConnected
          ? '已连接'
          : elapsedMs >= 3200
            ? '唤醒中'
            : '连接中',
    },
    {
      id: 'market',
      label: '核心行情',
      status: primaryReady
        ? quoteFresh || !isOverview
          ? 'done'
          : 'cached'
        : nodeConnected
          ? 'active'
          : 'pending',
      detail: primaryReady
        ? quoteFresh || !isOverview
          ? '已同步'
          : '本地缓存'
        : nodeConnected
          ? '拉取 K 线'
          : '待命',
    },
    {
      id: 'overview',
      label: '市场全景',
      status: secondaryReady
        ? quoteFresh || !isOverview
          ? 'done'
          : 'cached'
        : primaryReady
          ? 'active'
          : 'pending',
      detail: secondaryReady
        ? quoteFresh || !isOverview
          ? '已同步'
          : '本地缓存'
        : primaryReady
          ? '汇总广度'
          : '待命',
    },
  ];

  let targetProgress = 12;
  if (ready) {
    targetProgress = 100;
  } else if (!online) {
    targetProgress = clamp(24 + (elapsedMs / 750) * 70, 24, 96);
  } else {
    if (nodeConnected) targetProgress = Math.max(targetProgress, 56);
    if (quoteReady) targetProgress = Math.max(targetProgress, 64);
    if (primaryReady) targetProgress = Math.max(targetProgress, 86);
    if (primaryReady && secondaryReady) targetProgress = Math.max(targetProgress, 94);

    // Smooth asymptotic creep so a sleeping Render cold start never appears frozen.
    const creepCap = primaryReady ? 95 : nodeConnected ? 80 : 48;
    const creepBase = primaryReady ? 86 : nodeConnected ? 56 : 12;
    const timeConstant = nodeConnected ? 2200 : 8500;
    const creep = creepBase + (creepCap - creepBase) * (1 - Math.exp(-Math.max(0, elapsedMs) / timeConstant));
    targetProgress = clamp(Math.max(targetProgress, creep), 12, 96);
  }

  let headline = `正在同步 ${ticker} 实时行情与盘口…`;
  if (ready) {
    headline = !online ? '离线模式就绪，正在进入研究台…' : '数据同步完成，正在进入研究台…';
  } else if (!online) {
    headline = '检测到当前离线，正在载入本地缓存…';
  } else if (!nodeConnected && !anyCachedOrLive) {
    headline = elapsedMs >= 3200
      ? '云端行情节点正在从休眠唤醒…'
      : '正在连接云端行情与策略服务…';
  } else if (!primaryReady) {
    headline = `正在同步 ${ticker} 报价与分时 K 线…`;
  } else if (!secondaryReady) {
    headline = '正在聚合全市场涨跌分布与快讯…';
  } else if (!quoteFresh) {
    headline = '已命中本地缓存，正在校验最新行情…';
  }

  const coldStartNotice = online && !nodeConnected && elapsedMs >= 3200 && !ready;
  const allowSkip = !ready && ((anyCachedOrLive && elapsedMs >= 1100) || elapsedMs >= 7500);
  const skipLabel = anyCachedOrLive ? '立即以缓存进入' : '跳过等待，后台继续加载';

  return {
    targetProgress: Math.round(targetProgress * 10) / 10,
    ready,
    headline,
    coldStartNotice,
    allowSkip,
    skipLabel,
    stages,
  };
}
