"""Isolated localhost test harness. No real model, keys or market claims."""
import json
import os
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading
import time

from fastapi import FastAPI
from app.api import routes
from app.schemas.stock import FinanceNewsItem, FinanceNewsResponse, StockDataPoint, StockHistoryResponse, StockUpdate

os.environ["AI_ALLOW_LOCAL_PROVIDER"] = "1"
calls = []


class ModelHandler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        content = json.loads(payload["messages"][-1]["content"])
        protocol = "anthropic" if self.path.endswith("/messages") else "chat"
        evidence_context = content.get("context", content)
        key = self.headers.get("x-api-key") or self.headers.get("Authorization", "").removeprefix("Bearer ")
        if key != "fixture-secret-key":
            self.send_response(401)
            self.end_headers()
            self.wfile.write(b'{"error":"test authentication failure"}')
            return
        calls.append({"scope": "strategy" if "output_schema" in content else content.get("scope", "test"), "period": evidence_context.get("period"),
                      "interval": content.get("interval"), "bar_count": len(content.get("bars", [])),
                      "first_close": (content.get("bars") or [{}])[0].get("close"),
                      "indicators": content.get("indicators", {}),
                      "news_count": len(content.get("news", [])), "news_titles": [item["title"] for item in content.get("news", [])],
                      "model": payload["model"], "protocol": protocol,
                      "strategy_bar_count": len(evidence_context.get("bars", [])),
                      "strategy_news_count": len(evidence_context.get("news", [])), "user_goal": content.get("user_goal")})
        if payload["model"] == "slow-model":
            time.sleep(2)
        if 'targets' in content.get('output_schema', {}).get('properties', {}):
            rows = evidence_context.get('instruments', [])
            previous = evidence_context.get('previous_summary', '')
            targets = [] if not previous else [{'ticker': r['ticker'], 'weight_pct': 10 if payload['model'] == 'single-b' else 25, 'reason': '环境变化后的目标组合'} for r in rows]
            result = {'regime': '趋势确认' if previous else '等待确认', 'method': '动态轮动' if previous else '现金观察', 'summary': '等待确认，不立即买入' if not previous else '环境变化，退出AAPL并转配NVDA' if '确认信号后配置两只股票' in previous else '确认信号后配置两只股票', 'reconsider_when': '趋势减弱或新闻变化时重新判断', 'targets': targets, 'evidence_ids': [evidence_context['evidence'][0]['id']]}
            if payload['model'] == 'bad-portfolio': result['targets'] = [{'ticker': 'AAPL', 'weight_pct': 99, 'reason': 'Invalid cap'}]
            text = json.dumps(result, ensure_ascii=False)
        elif 'max_single_pct' in content.get('output_schema', {}).get('properties', {}):
            result = {'name': evidence_context.get('ticker', 'TEST') + ' 动态策略', 'goal': '仅对 ' + evidence_context.get('ticker', 'TEST') + ' 根据行情、相关新闻及持仓判断买卖时机。', 'max_single_pct': 30, 'review_minutes': 1, 'news': True, 'summary': '使用20日均线规则。', 'execution': {'rules': {'entry': {'mode': 'all', 'conditions': [{'left': {'indicator': 'close'}, 'operator': 'gt', 'right': {'indicator': 'sma', 'period': 20}}]}, 'exit': {'mode': 'any', 'conditions': [{'left': {'indicator': 'close'}, 'operator': 'lt', 'right': {'indicator': 'sma', 'period': 20}}]}}, 'stop_loss_pct': 3, 'take_profit_pct': 12}}
            if payload['model'] == 'parameter-sync':
                result.update(name='龙鑫智能量价策略', goal='不应直接显示的旧文字目标，分档加仓', max_single_pct=25, review_minutes=15, news=False, summary='采用均线、量比及MACD确认；分档加仓简化为单次开仓。')
                result['execution'] = {'rules': {'entry': {'mode': 'all', 'conditions': [
                    {'left': {'indicator': 'close'}, 'operator': 'gt', 'right': {'indicator': 'sma', 'period': 23}},
                    {'left': {'indicator': 'volume_ratio', 'period': 7}, 'operator': 'gte', 'right': {'value': 1.6}},
                    {'left': {'indicator': 'macd'}, 'operator': 'gt', 'right': {'indicator': 'macd_signal'}}]},
                    'exit': {'mode': 'any', 'conditions': [
                    {'left': {'indicator': 'close'}, 'operator': 'lt', 'right': {'indicator': 'sma', 'period': 23}},
                    {'left': {'indicator': 'rsi', 'period': 14}, 'operator': 'lt', 'right': {'value': 45}}]}},
                    'stop_loss_pct': 8, 'take_profit_pct': 20}
            text = json.dumps(result, ensure_ascii=False)
        elif "output_schema" in content:
            result = {"name": "AI 趋势与量价策略", "summary": "受控模型依据新闻、日线与指标生成趋势和量能组合。",
                      "rules": {"entry": {"mode": "all", "conditions": [{"left": {"indicator": "close"}, "operator": "gt", "right": {"indicator": "sma", "period": 20}}, {"left": {"indicator": "volume_ratio", "period": 5}, "operator": "gt", "right": {"value": .5}}]}, "exit": {"mode": "any", "conditions": [{"left": {"indicator": "close"}, "operator": "lt", "right": {"indicator": "sma", "period": 20}}]}},
                      "risk": {"position_pct": 50, "stop_loss_pct": 5, "take_profit_pct": 15},
                      "evidence": [{"id": "H1", "reason": "基于传入日线趋势"}] + ([{"id": "N1", "reason": "结合传入新闻材料"}] if evidence_context.get("news") else [])}
            if payload["model"] == "bad-strategy":
                result["rules"]["entry"]["conditions"][0]["left"] = {"indicator": "execute"}
            text = json.dumps(result, ensure_ascii=False)
        elif content.get("scope"):
            candidates = content.get("candidates", [])
            points = [{"id": point["id"], "label": "关键支撑" if point["kind"] == "support" else "关键阻力", "detail": "依据当前周期真实候选位置生成的受控测试结果。"} for point in candidates[:2]]
            # Deliberately include an invented marker to exercise the server's rejection.
            points.append({"id": "invented-999", "price": 999999, "label": "INVALID"})
            result = {"summary": "受控测试：当前区间呈现震荡上行。", "outlook": "测试走势", "drivers": ["成交量与区间均线配合"], "watch": ["观察关键支撑位置"],
                      "annotations": points if content["scope"] == "chart" else []}
            system = payload.get("system", "") or next((m["content"] for m in payload["messages"] if m.get("role") == "system"), "")
            if "Return concise JSON in English" in system:
                result.update(summary="Controlled fixture: the selected period trends higher.", outlook="Test trend", drivers=["Volume and moving averages"], watch=["Watch key support"])
                for point in result["annotations"]:
                    if point["id"] != "invented-999":
                        point.update(label="Support", detail="Controlled fixture anchored to a supplied candle.")
            text = json.dumps(result, ensure_ascii=False)
        else:
            text = "OK"
        response = {"content": [{"type": "text", "text": text}]} if protocol == "anthropic" else {"choices": [{"message": {"content": text}}]}
        body = json.dumps(response, ensure_ascii=False).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


class FixtureService:
    def get_stock_market(self, ticker):
        return "CN" if ticker.isdigit() else "US"

    async def get_finance_news(self, market, limit):
        return FinanceNewsResponse(market="ALL", updated_at="2026-11-01T08:00:00Z", keywords=[], items=[
            FinanceNewsItem(title="利率与市场", summary="测试财经材料", source="测试来源", market="ALL", published_at="2026-11-01T08:00:00Z"),
            FinanceNewsItem(title="公司业绩", summary="测试公司材料", source="测试来源", market="ALL", published_at="2026-11-01T07:00:00Z"),
        ])

    async def get_market_hotspots(self, market):
        return {"summary": {"mode": "proxy"}, "indices": []}

    async def get_historical_data(self, ticker, period, interval, candles=False):
        count = 40 if period == "1d" else 80
        start = datetime(2026, 10, 30, 13, 30, tzinfo=timezone.utc) if period == "1d" else datetime(2026, 6, 1, tzinfo=timezone.utc)
        step = timedelta(minutes=5) if period == "1d" else timedelta(days=1)
        points = [StockDataPoint(timestamp=(start + i * step).isoformat(), open=300 + i * .3,
                    close=300.2 + i * .3, high=301 + i * .3, low=299 + i * .3, volume=10000 + i * 100) for i in range(count)]
        return StockHistoryResponse(ticker=ticker, data=points, source="TEST FIXTURE", interval=interval)

    async def get_real_time_data(self, ticker):
        return StockUpdate(ticker=ticker, price=320, volume=10000, change_percent=1, source="QuoteFixture", as_of=datetime.now(timezone.utc).isoformat())


model_server = ThreadingHTTPServer(("127.0.0.1", 8769), ModelHandler)
threading.Thread(target=model_server.serve_forever, daemon=True).start()
routes.stock_service = FixtureService()
app = FastAPI()
app.include_router(routes.router, prefix="/api/v1")


@app.get("/test-calls")
async def test_calls():
    return calls


@app.on_event("shutdown")
async def shutdown():
    model_server.shutdown()
