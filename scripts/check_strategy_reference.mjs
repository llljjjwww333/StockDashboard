import fs from 'node:fs';
import { adxSeries, atrSeries, bollingerSeries, cciSeries, ema, rangePosition, rsiSeries, sma } from '../frontend/src/terminal/technicalSeries.ts';
const data = Array.from({ length: 300 }, (_, i) => {
  const close = 100 + i * .07 + Math.sin(i / 7) * 13 + Math.cos(i / 3) * 4;
  return { timestamp: new Date(Date.UTC(2024, 0, i + 1)).toISOString(), open: close - .2, high: close + .8, low: close - .7, close, volume: 1000 + i * 7 };
});
const closes = data.map(p => p.close), fast = ema(closes, 12), slow = ema(closes, 26);
const macd = fast.map((v, i) => v === null || slow[i] === null ? null : v - slow[i]);
const bands = bollingerSeries(closes, 20, 2), di = adxSeries(data, 14);
const series = { sma: sma(closes, 20), ema: ema(closes, 12), rsi: rsiSeries(closes, 14), atr: atrSeries(data, 14), cci: cciSeries(data, 20), adx: di.adx, plus: di.plus, minus: di.minus, macd, signal: ema(macd, 9), bollUpper: bands.upper, bollLower: bands.lower, williams: rangePosition(data, 14).map(v => v === null ? null : v - 100) };
fs.writeFileSync('.local/strategy-reference-input.json', JSON.stringify({ data, series }));
