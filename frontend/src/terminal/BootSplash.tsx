import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { computeBootSnapshot, type BootSignals } from './bootProgress';
import './bootSplash.css';

type BootSplashProps = Omit<BootSignals, 'elapsedMs'>;

const WAVE_BARS = [
  { height: 10, delay: 0 },
  { height: 17, delay: 90 },
  { height: 24, delay: 180 },
  { height: 15, delay: 270 },
  { height: 21, delay: 360 },
  { height: 27, delay: 450 },
  { height: 14, delay: 540 },
  { height: 22, delay: 630 },
  { height: 26, delay: 720 },
  { height: 18, delay: 810 },
];

export function BootSplash(props: BootSplashProps) {
  const startedAt = useRef(0);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [displayProgress, setDisplayProgress] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [painted, setPainted] = useState(false);
  const [exiting, setExiting] = useState(false);
  const [unmounted, setUnmounted] = useState(false);

  const snapshot = computeBootSnapshot({ ...props, elapsedMs });
  const targetRef = useRef(snapshot.targetProgress);
  const readyRef = useRef(snapshot.ready || dismissed);

  useEffect(() => {
    targetRef.current = dismissed ? 100 : snapshot.targetProgress;
    readyRef.current = snapshot.ready || dismissed;
  }, [snapshot.targetProgress, snapshot.ready, dismissed]);

  // Smoothly interpolate visual progress strictly toward the REAL data-backed targetProgress.
  useEffect(() => {
    if (unmounted) return;
    if (!startedAt.current) startedAt.current = performance.now();
    let frameId = 0;
    let lastTick = startedAt.current;

    const tick = (now: number) => {
      const dt = Math.min(64, Math.max(8, now - lastTick));
      lastTick = now;
      setElapsedMs(Math.max(0, Math.round(now - startedAt.current)));

      setDisplayProgress((current) => {
        const target = targetRef.current;
        if (current >= target) return current;
        const speed = readyRef.current ? 0.22 : 0.14;
        const step = Math.max((target - current) * (1 - Math.exp((-dt * speed) / 16)), 0.4);
        const next = Math.min(target, current + step);
        return target - next < 0.25 ? target : next;
      });

      frameId = requestAnimationFrame(tick);
    };

    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [unmounted]);

  // Once all required data is loaded AND progress has reached 100%, wait two animation
  // frames so the chart, order book, watchlist, and news beneath the overlay are painted.
  const reachedFull = (snapshot.ready || dismissed) && displayProgress >= 99.8;
  useEffect(() => {
    if (!reachedFull || painted) return;
    let raf1 = 0;
    let raf2 = 0;
    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setPainted(true));
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [reachedFull, painted]);

  useEffect(() => {
    if (!reachedFull || !painted || exiting) return;
    const holdTimer = setTimeout(() => setExiting(true), dismissed ? 80 : 220);
    return () => clearTimeout(holdTimer);
  }, [reachedFull, painted, exiting, dismissed]);

  useEffect(() => {
    if (!exiting) return;
    const doneTimer = setTimeout(() => setUnmounted(true), 400);
    return () => clearTimeout(doneTimer);
  }, [exiting]);

  if (unmounted) return null;

  const pct = Math.min(100, Math.round(displayProgress));
  const seconds = (elapsedMs / 1000).toFixed(1);
  const isWaitingFirstByte = pct === 0 && !reachedFull;

  return (
    <div
      className={`boot-splash${exiting ? ' is-exiting' : ''}`}
      role="status"
      aria-live="polite"
      aria-label="ZPBOARD 正在加载实时行情数据"
    >
      <div className={`boot-panel${reachedFull ? ' is-ready' : ''}`}>
        <div className="boot-brand">
          <div className="boot-brand-left">
            <div className="boot-logo-frame">
              <img src="/zpboard.png" alt="ZPBOARD Logo" />
            </div>
            <div className="boot-wordmark">
              <strong>ZPBOARD</strong>
              <span>USDT SPOT · AI QUANT DESK</span>
            </div>
          </div>

          <div className="boot-wave" aria-hidden="true">
            {WAVE_BARS.map((bar, index) => (
              <i
                key={index}
                style={{ '--bar-h': `${bar.height}px`, '--bar-d': `${bar.delay}ms` } as CSSProperties}
              />
            ))}
          </div>
        </div>

        <div className="boot-progress-block">
          <div className="boot-progress-head">
            <p className="boot-headline">{snapshot.headline}</p>
            <span className="boot-percent">{pct}%</span>
          </div>
          <div
            className={`boot-track${isWaitingFirstByte ? ' is-waiting' : ''}`}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
          >
            <div className="boot-fill" style={{ width: `${Math.min(100, displayProgress)}%` }} />
          </div>
        </div>

        <ul className="boot-stages" aria-label="行情数据加载进度">
          {snapshot.stages.map((stage) => (
            <li key={stage.id} className="boot-stage" data-status={stage.status}>
              <div className="boot-stage-top">
                <i className="boot-dot" aria-hidden="true" />
                <span className="boot-stage-label">{stage.label}</span>
              </div>
              <span className="boot-stage-detail">{stage.detail}</span>
            </li>
          ))}
        </ul>

        {snapshot.coldStartNotice && (
          <p className="boot-cold-note">
            云端行情节点正在从休眠唤醒（首次连接约 10–30 秒）。所有实时行情、十档盘口与 K 线数据就绪后将自动平滑进入研究台。
          </p>
        )}

        <footer className="boot-footer">
          <span>
            {props.ticker} · {snapshot.completedCount}/{snapshot.totalCount} 项已就绪 · {seconds}s
          </span>
          {snapshot.allowSkip ? (
            <button type="button" className="boot-skip" onClick={() => setDismissed(true)}>
              {snapshot.skipLabel}
            </button>
          ) : (
            <span>{reachedFull ? 'READY' : 'LOADING'}</span>
          )}
        </footer>
      </div>
    </div>
  );
}
