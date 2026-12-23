const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const fs=require('node:fs'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true}),checks=[];
 try{for(const [width,height]of [[1366,768],[1920,1080]]){
  const context=await browser.newContext({viewport:{width,height},acceptDownloads:true}),page=await context.newPage(),errors=[],requests=[];
  const real=JSON.parse(fs.readFileSync('reports/920117-stochastic-profitable.json','utf8'));
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
   if(localStorage.getItem('marketdesk:ai-profiles:v1'))return;
   localStorage.setItem('marketdesk:ai-profiles:v1',JSON.stringify({activeId:'a',profiles:[{id:'a',name:'Fixture',baseUrl:'http://127.0.0.1:8769/v1',model:'single-a',protocol:'chat',apiKey:'fixture-secret-key',rememberKey:true,updatedAt:1}]}));
   localStorage.setItem('marketdesk:portfolio-strategies:v1',JSON.stringify([{id:'legacy-ai',name:'原AI文字策略',goal:'针对AAPL择时买卖',instrument:{ticker:'AAPL',name:'Apple',market:'US'},maxSingle:30,maxGross:30,maxPositions:1,reviewMinutes:1,news:true}]));
   localStorage.setItem('stock-dashboard-watchlist',JSON.stringify({version:0,state:{watchlist:[{ticker:'AAPL',name:'Apple',market:'US'}],selectedTicker:'AAPL'}}));
  });
  await context.routeWebSocket('**/ws/stock-updates',s=>s.onMessage(raw=>{if(JSON.parse(raw).type==='ping')s.send('{"type":"pong"}');}));
  await context.route('**/api/v1/**',async route=>{
   const u=new URL(route.request().url()),path=u.pathname;
   if(path.includes('/ai/portfolios/')){requests.push(route.request().postDataJSON());const r=await route.fetch({url:'http://127.0.0.1:8002'+path,timeout:90000});return route.fulfill({status:r.status(),json:await r.json()});}
   let json={results:[]};
   if(path.endsWith('/history')){
    const data=[];for(let d=new Date('2026-01-01');d<new Date('2026-11-09');d.setUTCDate(d.getUTCDate()+1)){if([0,6].includes(d.getUTCDay()))continue;const close=100+data.length*.1;data.push({timestamp:d.toISOString(),open:close,high:close+.3,low:close-.3,close,volume:1000});}
    json={data:path.includes('/920117/')?real.bars:data,interval:'1d',price_type:'ohlc',source:'Controlled replay',adjustment:'qfq',stale:false};
   }
   if(path.endsWith('/quotes'))json={quotes:[],unavailable:[]};
   return route.fulfill({json});
  });
  const saved=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('marketdesk:portfolio-strategies:v1'))[0]);
  const download=async()=>{await page.getByText('导出',{exact:true}).click();const pending=page.waitForEvent('download');await page.getByRole('button',{name:'导出完整报告',exact:true}).click();return JSON.parse(fs.readFileSync(await(await pending).path(),'utf8'));};
  await page.goto('http://127.0.0.1:5176/?view=strategy&market=US');
  await page.getByRole('button',{name:'回测',exact:true}).click();await page.getByRole('button',{name:'完善策略规则',exact:true}).waitFor();
  assert.equal((await saved()).execution,undefined);
  await page.getByRole('button',{name:'完善策略规则',exact:true}).click();await page.getByRole('button',{name:'生成并填入参数',exact:true}).click();await page.getByText('已生成并填入全部参数，已保存',{exact:true}).waitFor({timeout:90000});await page.getByRole('button',{name:'回测',exact:true}).click();await page.getByRole('button',{name:'运行回测',exact:true}).click();
  await page.getByRole('button',{name:'保存结果',exact:true}).waitFor({timeout:90000});
  assert.equal(requests.length,1);assert.equal(requests[0].ticker,'AAPL');
  const first=await download(),definition=await saved();
  assert.equal(first.config.kind,'custom');assert.deepEqual(first.config.rules,definition.execution.rules);assert.equal(first.config.rules.entry.conditions[0].right.period,20);assert.equal(first.config.stopLossPct,3);assert.equal(first.config.takeProfitPct,12);assert.equal(first.config.positionPct,30);assert.equal(first.strategy.id,'legacy-ai');assert.equal(first.strategy.revision,definition.revision);
  assert.equal(await page.getByLabel('规则模板',{exact:true}).count(),0);assert.equal(await page.getByLabel('策略标的',{exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'AI 生成',exact:true}).count(),0);
  await page.locator('.strategy-export').evaluate(el=>el.open=false);await page.locator('button').first().blur();await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:`.local/unified-backtest-${width}.png`,fullPage:true});
  await page.getByRole('button',{name:'编辑策略',exact:true}).click();await page.getByLabel('买入规则 1 右值 周期',{exact:true}).fill('10');await page.getByRole('button',{name:'保存策略',exact:true}).click();await page.getByRole('button',{name:'回测',exact:true}).click();await page.getByRole('button',{name:'运行回测',exact:true}).click();
  await page.getByRole('button',{name:'保存结果',exact:true}).waitFor();const second=await download();assert.equal(second.config.rules.entry.conditions[0].right.period,10);assert(second.strategy.revision>first.strategy.revision);
  await page.getByLabel('初始资金',{exact:true}).fill('200000');await page.getByRole('button',{name:'运行回测',exact:true}).click();const third=await download();assert.equal(third.config.capital,200000);assert.equal(third.strategy.revision,second.strategy.revision);assert.deepEqual((await saved()).execution.rules,second.config.rules);
  await page.getByRole('button',{name:'编辑策略',exact:true}).click();await page.screenshot({path:`.local/unified-design-${width}.png`,fullPage:true});
  await page.reload();assert.equal(await page.getByLabel('买入规则 1 右值 周期',{exact:true}).inputValue(),'10');
  await page.getByRole('button',{name:'部署到模拟',exact:true}).click();await page.getByRole('button',{name:'创建并部署',exact:true}).click();
  const binding=await page.evaluate(()=>JSON.parse(localStorage.getItem('marketdesk:portfolios:v2'))[0].bindings[0]);assert.deepEqual(binding.config.rules,third.config.rules);assert.equal(binding.mandate.revision,third.strategy.revision);
  await page.locator('.primary-nav').getByRole('button',{name:'策略',exact:true}).click();
  await page.locator('input[type=file]').setInputFiles('reports/920117-stochastic-profitable.json');await page.getByText('已导入',{exact:true}).waitFor();await page.getByRole('button',{name:'回测',exact:true}).click();await page.getByRole('button',{name:'运行回测',exact:true}).click();
  await page.getByRole('button',{name:'保存结果',exact:true}).waitFor();const replay=await download();assert.equal(replay.config.kind,'stochastic');assert.equal(replay.config.fast,5);assert.equal(replay.config.slow,2);assert(Math.abs(replay.result.totalReturn-real.result.totalReturn)<1e-9);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.deepEqual(errors,[]);
  checks.push({width,height,legacyNoSilentFallback:true,generatedRulesBacktested:true,sourceVersionRetained:true,ruleEditApplied:true,environmentDoesNotMutateRules:true,noRuleTemplateInBacktest:true,reloadPreservesRules:true,simulationSameDefinition:true,realSavedReportReproduced:true,errors});await context.close();
 }
 fs.writeFileSync('reports/strategy-definition-check.json',JSON.stringify(checks,null,2));console.log(JSON.stringify(checks,null,2));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
