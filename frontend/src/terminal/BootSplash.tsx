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
  const [displayProgress, setDisplayProgress] = useState(10);
  const [dismissed, setDismissed] = useState(false);
  const [exiting, setExiting] = useState(false);
  const [unmounted, setUnmounted] = useState(false);

  const snapshot = computeBootSnapshot({ ...props, elapsedMs });
  const targetRef = useRef(snapshot.targetProgress);
  const readyRef = useRef(snapshot.ready || dismissed);

  useEffect(() => {
    targetRef.current = dismissed ? 100 : snapshot.targetProgress;
    readyRef.current = snapshot.ready || dismissed;
  }, [snapshot.targetProgress, snapshot.ready, dismissed]);

  // Smoothly advance elapsed clock and interpolate progress bar at 60fps.
  useEffect(() => {
    if (unmounted) return;
    if (!startedAt.current) startedAt.current = performance.now();
    let frameId = 0;
    let lastTick = startedAt.current;

    const tick = (now: number) => {
      const dt = Math.min(64, Math.max(8, now - lastTick));
      lastTick = now;
      const nextElapsed = Math.max(0, Math.round(now - startedAt.current));
      setElapsedMs(nextElapsed);

      setDisplayProgress((current) => {
        const target = targetRef.current;
        if (current >= target) return current;
        const speed = readyRef.current ? 0.18 : 0.08;
        const step = Math.max((target - current) * (1 - Math.exp((-dt * speed) / 16)), 0.35);
        const next = Math.min(target, current + step);
        return target - next < 0.2 ? target : next;
      });

      frameId = requestAnimationFrame(tick);
    };

    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [unmounted]);

  // Once visually at 100% and ready (or skipped), hold briefly so the green completion
  // beat registers cleanly, then fade out and unmount.
  const isComplete = (snapshot.ready || dismissed) && displayProgress >= 99.5;
  useEffect(() => {
    if (!isComplete || exiting) return;
    const holdTimer = setTimeout(() => setExiting(true), dismissed ? 80 : 220);
    return () => clearTimeout(holdTimer);
  }, [isComplete, exiting, dismissed]);

  useEffect(() => {
    if (!exiting) return;
    const doneTimer = setTimeout(() => setUnmounted(true), 400);
    return () => clearTimeout(doneTimer);
  }, [exiting]);

  if (unmounted) return null;

  const pct = Math.min(100, Math.round(displayProgress));
  const seconds = (elapsedMs / 1000).toFixed(1);

  return (
    <div
      className={`boot-splash${exiting ? ' is-exiting' : ''}`}
      role="status"
      aria-live="polite"
      aria-label="ZPBOARD 正在初始化研究终端"
    >
      <div className={`boot-panel${isComplete ? ' is-ready' : ''}`}>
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
            className="boot-track"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
          >
            <div className="boot-fill" style={{ width: `${Math.min(100, displayProgress)}%` }} />
          </div>
        </div>

        <ul className="boot-stages" aria-label="启动阶段">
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
            云端行情节点正在从休眠唤醒（首次连接约 10–30 秒）。连接完成后会自动同步实时盘口并写入本地缓存，后续访问将秒开。
          </p>
        )}

        <footer className="boot-footer">
          <span>{props.ticker} · {seconds}s</span>
          {snapshot.allowSkip ? (
            <button type="button" className="boot-skip" onClick={() => setDismissed(true)}>
              {snapshot.skipLabel}
            </button>
          ) : (
            <span>{isComplete ? 'READY' : 'SYNCING'}</span>
          )}
        </footer>
      </div>
    </div>
  );
}
