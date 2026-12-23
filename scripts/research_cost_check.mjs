import fs from 'node:fs';
import { runBacktest } from '../frontend/src/terminal/backtest.ts';
const original=JSON.parse(fs.readFileSync('reports/920117-stochastic-profitable.json','utf8'));
const cases=[['selected-window',{}],['double-cost',{feeBps:20,slippageBps:20}],['all-available-history',{startDate:'',endDate:''}],['ending-liquidation',{liquidateEnd:true}]];
const results=cases.map(([name,changes])=>{const config={...original.config,...changes},r=runBacktest(original.bars,config);return {name,config,start:r.start,end:r.end,totalReturn:r.totalReturn,benchmarkReturn:r.benchmarkReturn,maxDrawdown:r.maxDrawdown,fills:r.trades.length,closedTrades:r.closedTrades,fees:r.totalFees,finalEquity:r.finalEquity};});
fs.writeFileSync('reports/920117-stochastic-cost-and-window-check.json',JSON.stringify({ticker:'920117',source:original.source,adjustment:original.adjustment,selectedAfterNineParameterTrials:true,cases:results},null,2));
console.log(JSON.stringify(results.map(({name,start,end,totalReturn,maxDrawdown,fills,fees})=>({name,start,end,totalReturn,maxDrawdown,fills,fees})),null,2));
