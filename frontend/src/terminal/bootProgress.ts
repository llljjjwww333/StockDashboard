export type BootStageStatus = 'done' | 'active' | 'pending' | 'degraded';

export type BootStage = {
  id: 'quote' | 'orderBook' | 'history' | 'market' | 'feed';
  label: string;
  status: BootStageStatus;
  detail: string;
};

export type BootSignals = {
  online: boolean;
  view: string;
  ticker: string;
  /** Primary ticker has a fresh live price (> 0, not stale cache). */
  quoteReady: boolean;
  /** Primary ticker has 10-level bids & asks ready to render. */
  orderBookReady: boolean;
  /** Primary chart has fresh non-empty OHLCV bars loaded. */
  historyReady: boolean;
  /** Market overview (breadth + leaders/laggards) has fresh live data. */
  marketReady: boolean;
  /** News feed items are loaded (or settled). */
  newsReady: boolean;
  /** News request explicitly failed after attempting (so third-party RSS outage won't block forever). */
  newsFailed: boolean;
  /** Number of watchlist instruments with live price > 0. */
  watchlistLoaded: number;
  /** Total watchlist instruments displayed in sidebar. */
  watchlistTotal: number;
  /** Whether any stale cached data already exists for optional manual early entry. */
  hasCachedFallback: boolean;
  elapsedMs: number;
};

export type BootSnapshot = {
  targetProgress: number;
  ready: boolean;
  completedCount: number;
  totalCount: number;
  headline: string;
  coldStartNotice: boolean;
  allowSkip: boolean;
  skipLabel: string;
  stages: BootStage[];
};

export function computeBootSnapshot(signals: BootSignals): BootSnapshot {
  const {
    online,
    view,
    ticker,
    quoteReady,
    orderBookReady,
    historyReady,
    marketReady,
    newsReady,
    newsFailed,
    watchlistLoaded,
    watchlistTotal,
    hasCachedFallback,
    elapsedMs,
  } = signals;

  const watchTarget = Math.max(0, watchlistTotal);
  const watchClamped = Math.min(watchTarget, Math.max(0, watchlistLoaded));
  const watchlistReady = watchTarget === 0 || watchClamped >= watchTarget;
  const watchRatio = watchTarget === 0 ? 1 : watchClamped / watchTarget;

  // Offline mode: cannot fetch live data, finish cleanly once browser confirms offline.
  if (!online) {
    const stages: BootStage[] = [
      { id: 'quote', label: '实时报价', status: hasCachedFallback ? 'degraded' : 'pending', detail: hasCachedFallback ? '离线缓存' : '离线' },
      { id: 'orderBook', label: '十档盘口', status: orderBookReady ? 'degraded' : 'pending', detail: orderBookReady ? '离线缓存' : '离线' },
      { id: 'history', label: 'K线图表', status: historyReady ? 'degraded' : 'pending', detail: historyReady ? '离线缓存' : '离线' },
      { id: 'market', label: '市场全景', status: marketReady ? 'degraded' : 'pending', detail: marketReady ? '离线缓存' : '离线' },
      { id: 'feed', label: '自选快讯', status: hasCachedFallback ? 'degraded' : 'pending', detail: `${watchClamped}/${watchTarget}` },
    ];
    return {
      targetProgress: 100,
      ready: true,
      completedCount: 5,
      totalCount: 5,
      headline: '当前处于离线状态，已切换至本地模式…',
      coldStartNotice: false,
      allowSkip: false,
      skipLabel: '',
      stages,
    };
  }

  // Non-overview landing tabs wait strictly for their own real data + sidebar watchlist.
  if (view !== 'overview') {
    const primaryDone =
      view === 'markets'
        ? marketReady
        : view === 'news'
          ? newsReady || newsFailed
          : quoteReady;
    const primaryLabel = view === 'markets' ? '市场全景' : view === 'news' ? '实时情报' : '实时报价';
    const progress = Math.round((primaryDone ? 65 : 0) + watchRatio * 35);
    const ready = primaryDone && watchlistReady;
    const stages: BootStage[] = [
      { id: 'quote', label: primaryLabel, status: primaryDone ? 'done' : 'active', detail: primaryDone ? '已加载' : '加载中' },
      { id: 'feed', label: '自选行情', status: watchlistReady ? 'done' : 'active', detail: `${watchClamped}/${watchTarget}` },
    ];
    const completedCount = (primaryDone ? 1 : 0) + (watchlistReady ? 1 : 0);
    return {
      targetProgress: ready ? 100 : progress,
      ready,
      completedCount,
      totalCount: 2,
      headline: ready ? '实时数据已就绪，正在进入…' : `正在加载${primaryLabel}与自选行情…`,
      coldStartNotice: !ready && completedCount === 0 && elapsedMs >= 4000,
      allowSkip: !ready && ((hasCachedFallback && elapsedMs >= 3500) || elapsedMs >= 18000),
      skipLabel: hasCachedFallback ? '先看上次缓存' : '跳过等待，后台加载',
      stages,
    };
  }

  // Overview (研究台): 100% strictly bound to all 5 real visible data modules.
  const coreMarketDone = quoteReady && orderBookReady && historyReady && marketReady && watchlistReady;
  const newsSettled = newsReady || (newsFailed && coreMarketDone);
  const feedDone = watchlistReady && newsSettled;

  // Exact real weights summing to 100% — zero fake timer progress.
  const weightQuote = quoteReady ? 20 : 0;
  const weightBook = orderBookReady ? 15 : 0;
  const weightHistory = historyReady ? 25 : 0;
  const weightMarket = marketReady ? 20 : 0;
  const weightWatch = Math.round(watchRatio * 10);
  const weightNews = newsSettled ? 10 : 0;

  const totalProgress = weightQuote + weightBook + weightHistory + weightMarket + weightWatch + weightNews;
  const ready = coreMarketDone && newsSettled;

  const stages: BootStage[] = [
    {
      id: 'quote',
      label: '实时报价',
      status: quoteReady ? 'done' : 'active',
      detail: quoteReady ? '已加载' : elapsedMs >= 4000 ? '等待响应' : '拉取中',
    },
    {
      id: 'orderBook',
      label: '十档盘口',
      status: orderBookReady ? 'done' : quoteReady ? 'active' : 'pending',
      detail: orderBookReady ? '已加载' : quoteReady ? '同步中' : '等待中',
    },
    {
      id: 'history',
      label: 'K线图表',
      status: historyReady ? 'done' : 'active',
      detail: historyReady ? '已加载' : '拉取中',
    },
    {
      id: 'market',
      label: '市场全景',
      status: marketReady ? 'done' : 'active',
      detail: marketReady ? '已加载' : '拉取中',
    },
    {
      id: 'feed',
      label: '自选快讯',
      status: feedDone ? (newsFailed && !newsReady ? 'degraded' : 'done') : 'active',
      detail: feedDone
        ? (newsFailed && !newsReady ? '快讯降级' : '已加载')
        : `${watchClamped}/${watchTarget}${newsReady ? ' · 讯✓' : ''}`,
    },
  ];

  const completedCount = stages.filter((s) => s.status === 'done' || s.status === 'degraded').length;

  let headline = `正在加载 ${ticker} 实时行情与盘面数据…`;
  if (ready) {
    headline = '全部行情数据已加载完成，正在进入研究台…';
  } else if (completedCount === 0) {
    headline = elapsedMs >= 4000
      ? '云端行情节点正在从休眠唤醒，请稍候…'
      : `正在连接云端并拉取 ${ticker} 实时行情…`;
  } else if (!quoteReady || !orderBookReady) {
    headline = `正在同步 ${ticker} 实时报价与十档盘口…`;
  } else if (!historyReady) {
    headline = `正在加载 ${ticker} 分时 / K 线历史数据…`;
  } else if (!marketReady) {
    headline = '正在汇总全市场涨跌分布与领涨榜…';
  } else if (!watchlistReady) {
    headline = `正在同步自选交易对报价（${watchClamped}/${watchTarget}）…`;
  } else if (!newsSettled) {
    headline = '正在拉取最新市场快讯流…';
  }

  return {
    targetProgress: ready ? 100 : Math.min(99, totalProgress),
    ready,
    completedCount,
    totalCount: stages.length,
    headline,
    coldStartNotice: !ready && completedCount === 0 && elapsedMs >= 4000,
    allowSkip: !ready && ((hasCachedFallback && elapsedMs >= 4000) || elapsedMs >= 20000),
    skipLabel: hasCachedFallback ? '先看上次缓存，后台继续同步' : '手动进入（后台继续加载）',
    stages,
  };
}
