const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),fs=require('node:fs'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true}),checks=[];
 try{for(const [width,height]of [[1366,768],[1920,1080]]){
  const context=await browser.newContext({viewport:{width,height}}),page=await context.newPage(),errors=[];let releaseReview,reviewStarted;
  const started=new Promise(r=>reviewStarted=r),release=new Promise(r=>releaseReview=r);
  page.on('pageerror',e=>errors.push(e.message));await page.clock.install({time:new Date('2026-11-09T15:00:00Z')});
  await page.addInitScript(()=>{
   if(localStorage.getItem('detach-seeded'))return;localStorage.setItem('detach-seeded','1');
   const config={kind:'sma',fast:5,slow:20,capital:100000,feeBps:5,slippageBps:5,positionPct:30,lotSize:1,stopLossPct:0,takeProfitPct:0},mandate={id:'test',name:'test',goal:'单股测试',maxSingle:70,maxGross:70,maxPositions:1,reviewMinutes:5,news:false};
   const bindings=[['AAPL',70],['MSFT',20]].map(([ticker,allocationPct])=>({ticker,name:ticker,label:ticker+' 策略',mode:'ai',mandate:{...mandate,id:ticker,instrument:{ticker,name:ticker,market:'US'}},config,profileId:'fixture',allocationPct,enabled:false}));
   const account={version:2,id:'us',name:'测试账户',market:'US',capital:100000,cash:99000,fees:0,realized:0,createdAt:'2026-11-09T14:30:00Z',positions:[{ticker:'AAPL',name:'Apple',shares:10,cost:1000,lastPrice:100,lots:[{date:'2026-11-06',quantity:10}]}],orders:[],reviews:[],curve:[],poolMode:'watchlist',pool:[],mandate,mode:'ai',profileId:'fixture',config,strategyLabel:'',bindings};
   localStorage.setItem('marketdesk:portfolios:v2',JSON.stringify([account]));
   localStorage.setItem('marketdesk:ai-profiles:v1',JSON.stringify({activeId:'fixture',profiles:[{id:'fixture',name:'Controlled',baseUrl:'https://fixture.invalid/v1',model:'fixture',protocol:'chat',apiKey:'test-secret',rememberKey:true,updatedAt:1}]}));
   localStorage.setItem('stock-dashboard-watchlist',JSON.stringify({version:0,state:{watchlist:['AAPL','MSFT','NVDA'].map(ticker=>({ticker,name:ticker,market:'US'})),selectedTicker:'AAPL'}}));
  });
  await context.routeWebSocket('**/ws/stock-updates',s=>s.onMessage(raw=>{if(JSON.parse(raw).type==='ping')s.send('{"type":"pong"}');}));
  await context.route('**/api/v1/**',async route=>{
   const u=new URL(route.request().url()),path=u.pathname,quote=ticker=>({ticker,price:100,volume:1000,change_percent:0,as_of:'2026-11-09T15:00:00Z',source:'Controlled',stale:false});let json={results:[]};
   if(path.endsWith('/review')){reviewStarted();await release;json={id:'delayed',reviewed_at:'2026-11-09T15:00:00Z',provider:'Controlled',model:'fixture',decision:{regime:'trend',method:'test',summary:'test',reconsider_when:'test',targets:[{ticker:'AAPL',weight_pct:70,reason:'test'}],evidence_ids:['Q1']},evidence:[{id:'Q1',title:'AAPL',source:'Controlled',timestamp:'2026-11-09T15:00:00Z'}]};}
   if(path.endsWith('/quotes'))json={quotes:(u.searchParams.get('tickers')||'').split(',').filter(Boolean).map(quote),unavailable:[]};if(path.endsWith('/quote'))json=quote(path.split('/').at(-2));await route.fulfill({json});
  });
  const stored=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('marketdesk:portfolios:v2'))[0]);
  await page.goto('http://127.0.0.1:5176/?view=simulation&market=US');await page.waitForFunction(()=>JSON.parse(localStorage.getItem('marketdesk:portfolios:v2'))[0].curve.length>0);
  await page.getByRole('button',{name:/^个股策略/}).click();const row=ticker=>page.locator('.portfolio-table tbody tr').filter({hasText:ticker});const before=await stored();
  await row('AAPL').getByRole('button',{name:'启动',exact:true}).click();await started;
  await page.getByRole('button',{name:'移除策略 AAPL',exact:true}).click();await page.getByText('已移除 AAPL 策略',{exact:true}).waitFor();let removed=await stored();assert.equal(removed.bindings.length,1);assert.deepEqual(removed.positions,before.positions);assert.equal(removed.cash,before.cash);assert.equal(removed.orders.length,0);assert.deepEqual(removed.bindings[0],before.bindings[1]);await page.getByRole('button',{name:'启动全部',exact:true}).waitFor();
  await page.getByRole('button',{name:'撤销',exact:true}).click();assert.equal((await stored()).bindings.find(b=>b.ticker==='AAPL').enabled,false);
  const response=page.waitForResponse(r=>r.url().endsWith('/ai/portfolios/review'));releaseReview();await response;await page.clock.runFor(100);assert.equal((await stored()).orders.length,0);assert.equal((await stored()).reviews.length,0);
  await page.getByRole('button',{name:'移除策略 AAPL',exact:true}).click();await page.getByRole('button',{name:'添加个股策略',exact:true}).first().click();await page.getByLabel('绑定标的',{exact:true}).selectOption('NVDA');await page.getByText('可分配 80%',{exact:true}).waitFor();await page.getByLabel('绑定资金比例',{exact:true}).fill('81');await page.getByRole('button',{name:'保存',exact:true}).click();await page.getByText('最多可分配 80%',{exact:true}).waitFor();assert.equal((await stored()).bindings.length,1);
  await page.getByLabel('绑定资金比例',{exact:true}).fill('80');await page.getByRole('button',{name:'保存',exact:true}).click();
  await page.getByLabel('手动交易标的',{exact:true}).selectOption('NVDA');await page.getByLabel('手动委托数量',{exact:true}).fill('1');await page.getByRole('button',{name:'提交买入',exact:true}).click();const traded=await stored();assert.equal(traded.orders.length,1);
  await page.getByRole('button',{name:'撤销',exact:true}).click();await page.getByText('策略资金比例合计不能超过100%',{exact:true}).waitFor();assert.equal((await stored()).bindings.some(b=>b.ticker==='AAPL'),false);assert.equal((await stored()).cash,traded.cash);
  await row('NVDA').getByRole('button',{name:'编辑',exact:true}).click();await page.getByLabel('绑定资金比例',{exact:true}).fill('10');await page.getByRole('button',{name:'保存',exact:true}).click();await page.getByRole('button',{name:'撤销',exact:true}).click();
  const restored=await stored();assert.equal(restored.bindings.find(b=>b.ticker==='AAPL').enabled,false);assert.equal(restored.cash,traded.cash);assert.deepEqual(restored.orders,traded.orders);assert.deepEqual(restored.positions,traded.positions);assert.equal(restored.bindings.find(b=>b.ticker==='NVDA').allocationPct,10);
  await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:`.local/strategy-detach-${width}.png`,fullPage:true});await page.getByRole('button',{name:'移除策略 AAPL',exact:true}).click();await page.reload();assert.equal((await stored()).bindings.some(b=>b.ticker==='AAPL'),false);assert.deepEqual((await stored()).positions,traded.positions);
  await page.addInitScript(()=>{const account=JSON.parse(localStorage.getItem('marketdesk:portfolios:v2'))[0],instrument={ticker:'AMD',name:'AMD',market:'US'};localStorage.setItem('marketdesk:portfolio-strategies:v1',JSON.stringify([{...account.mandate,id:'amd',name:'AMD 规则',instrument,execution:account.config,executionGoal:account.mandate.goal,executionTicker:'AMD',revision:1}]));localStorage.setItem('marketdesk:portfolios:v2',JSON.stringify([{...account,cash:account.capital,positions:[],orders:[],reviews:[],curve:[],bindings:[],pool:[],fees:0,realized:0}]));localStorage.setItem('stock-dashboard-watchlist',JSON.stringify({version:0,state:{watchlist:[],selectedTicker:''}}));});
  await page.reload();await page.getByRole('button',{name:'添加个股策略',exact:true}).first().click();assert.equal(await page.getByLabel('绑定标的',{exact:true}).inputValue(),'AMD');await page.getByLabel('绑定策略',{exact:true}).selectOption('ai:amd');await page.getByRole('button',{name:'保存',exact:true}).click();assert.equal((await stored()).bindings[0].ticker,'AMD');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.deepEqual(errors,[]);checks.push({width,height,removePreservesHoldingsAndLedger:true,otherBindingPreserved:true,undoRestoresPaused:true,lateAiResponseIgnoredAfterRemove:true,allocationVisibleAndChecked:true,releasedAllocationReusable:true,overBudgetUndoRejected:true,undoPreservesLaterManualTrade:true,removedBindingStaysRemovedAfterReload:true,savedStockSelectableWithoutWatchlist:true,errors});await context.close();
 }
 fs.writeFileSync('reports/strategy-detach-check.json',JSON.stringify(checks,null,2));console.log(JSON.stringify(checks,null,2));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
