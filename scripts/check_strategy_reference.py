"""Independent numerical replay against Backtrader's built-in indicators."""
import json
import math
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / '.local' / 'strategy-reference'))
import backtrader as bt
import pandas as pd

payload = json.loads((root / '.local' / 'strategy-reference-input.json').read_text(encoding='utf-8'))
frame = pd.DataFrame(payload['data'])
frame.index = pd.DatetimeIndex(pd.to_datetime(frame.pop('timestamp'))).tz_localize(None)

class Reference(bt.Strategy):
    def __init__(self):
        d = self.data
        direction = bt.ind.DirectionalMovementIndex(d, period=14)
        macd = bt.ind.MACD(d, period_me1=12, period_me2=26, period_signal=9)
        bands = bt.ind.BollingerBands(d, period=20, devfactor=2)
        self.series = {
            'sma': bt.ind.SMA(d, period=20), 'ema': bt.ind.EMA(d, period=12),
            'rsi': bt.ind.RSI_Safe(d, period=14), 'atr': bt.ind.ATR(d, period=14),
            'cci': bt.ind.CCI(d, period=20), 'adx': direction.adx,
            'plus': direction.plusDI, 'minus': direction.minusDI,
            'macd': macd.macd, 'signal': macd.signal,
            'bollUpper': bands.top, 'bollLower': bands.bot,
            'williams': bt.ind.WilliamsR(d, period=14),
        }

engine = bt.Cerebro(stdstats=False)
engine.adddata(bt.feeds.PandasData(dataname=frame))
engine.addstrategy(Reference)
strategy = engine.run()[0]
report = []
for name, line in strategy.series.items():
    # Backtrader CCI smooths deviations from historical rolling means. Our CCI
    # uses each window's single contemporaneous mean, replayed independently.
    if name == 'cci':
        typical = (frame.high + frame.low + frame.close) / 3
        actual = typical.rolling(20).apply(lambda x: (x.iloc[-1] - x.mean()) / (.015 * (x - x.mean()).abs().mean())).tolist()
        reference = 'pandas rolling-window mean absolute deviation'
    else:
        actual = list(line.lines[0].array) if hasattr(line, 'lines') else list(line.array)
        reference = 'Backtrader ' + bt.__version__
    expected = payload['series'][name]
    mismatches = []
    errors = []
    for i, (a, b) in enumerate(zip(actual, expected)):
        if b is None:
            if math.isfinite(a):
                mismatches.append(i)
        elif not math.isfinite(a):
            mismatches.append(i)
        else:
            delta = abs(a - b)
            errors.append(delta)
            if delta > 1e-7 * max(1, abs(a)):
                mismatches.append(i)
    report.append({'indicator': name, 'reference': reference, 'points': len(expected), 'maxAbsoluteError': max(errors, default=0), 'mismatchCount': len(mismatches), 'firstMismatches': mismatches[:5]})
result = {'reference': 'Backtrader ' + bt.__version__, 'checks': report, 'passed': all(r['mismatchCount'] == 0 for r in report)}
(root / 'reports' / 'strategy-indicator-reference-check.json').write_text(json.dumps(result, indent=2), encoding='utf-8')
print(json.dumps(result, indent=2))
sys.exit(0 if result['passed'] else 1)
