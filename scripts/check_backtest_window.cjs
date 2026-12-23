const {chromium,webkit}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const fs=require('node:fs'),assert=require('node:assert/strict');
const base=process.env.PREVIEW_URL||'http://127.0.0.1:5176';
const raw=JSON.parse(fs.readFileSync('.local/920117-window-history.json','utf8'));
const old=JSON.parse(fs.readFileSync('reports/staged-live-backtest.json','utf8'));
const goal=fs.readFileSync('backend/tests/fixtures/strategy_goal_920117.txt','utf8');
const plan=JSON.parse(fs.readFileSync('backend/tests/fixtures/staged_plan.json','utf8'));
(async()=>{const checks=[];
for(const [engine,width,height]of [['chromium',1366,900],['webkit',1024,768],['webkit',390,844]]){
 const browser=await(engine==='webkit'?webkit.launch({headless:true}):chromium.launch({headless:true,channel:'msedge'}));
 try{const context=await browser.newContext({viewport:{width,height},hasTouch:engine==='webkit',acceptDownloads:true}),page=await context.newPage(),errors=[],ai=[];
  page.on('pageerror',e=>errors.push(e.message));await page.clock.install({time:new Date('2026-11-10T08:30:00Z')});
  await page.addInitScript(({old,plan,goal})=>{
   if(localStorage.getItem('window-seeded'))return;localStorage.setItem('window-seeded','1');
   const instrument={ticker:'920117',name:'龙鑫智能',market:'CN'},id='window920117';
   const config={...old.config,plan,positionPct:25,stopLossPct:8,lotSize:100,startDate:'',endDate:''};
   const strategy={id,name:'920117分批量价策略',goal,instrument,maxSingle:25,maxGross:25,maxPositions:1,reviewMinutes:30,news:true,execution:config,executionGoal:goal,executionTicker:'920117',revision:4};
   localStorage.setItem('marketdesk:portfolio-strategies:v1',JSON.stringify([strategy]));localStorage.setItem('marketdesk:selected-strategy:v1',id);
   localStorage.setItem('stock-dashboard-watchlist',JSON.stringify({version:0,state:{watchlist:[instrument],selectedTicker:'920117'}}));
   const snapshot={...old,id:'previous920117',name:'上次11月结果',config:{...config,startDate:'2026-11-02',endDate:'2026-11-10'},strategy:{...old.strategy,id,revision:4,goal}};delete snapshot.result;
   localStorage.setItem('marketdesk:strategy-library:v2',JSON.stringify([snapshot]));
   localStorage.setItem('marketdesk:backtest-preferences:v1',JSON.stringify([{id,ticker:'920117',period:'1y',environment:{capital:100000,feeBps:5,slippageBps:5,startDate:'2026-10-01',endDate:'2026-11-10',lotSize:100,liquidateEnd:false}}]));
  },{old,plan,goal});
  await context.routeWebSocket('**/ws/stock-updates',s=>s.onMessage(raw=>{if(JSON.parse(raw).type==='ping')s.send('{"type":"pong"}');}));
  await context.route('**/api/v1/**',async route=>{
   const u=new URL(route.request().url());let json={results:[]};
   if(u.pathname.includes('/ai/')){ai.push(u.pathname);return route.fulfill({status:500,json:{detail:'Backtest must not call AI'}});}
   if(u.pathname.endsWith('/history'))json={...raw,data:u.searchParams.get('period')==='3mo'?raw.data.filter(p=>p.timestamp.slice(0,10)>'2026-08-10'):raw.data};
   if(u.pathname.endsWith('/quotes'))json={quotes:[],unavailable:[]};
   await route.fulfill({json});
  });
  const button=name=>page.getByRole('button',{name,exact:true}),field=name=>page.getByLabel(name,{exact:true});
  await page.goto(base+'/?view=strategy&market=CN');await button('回测').click();
  await button('按可用区间回测').waitFor();
  const range=page.getByRole('status',{name:'回测数据范围'});
  assert((await range.innerText()).includes('2026-10-21'));assert((await range.innerText()).includes('63'));assert((await range.innerText()).includes('15 个交易日'));
  assert.equal(await page.locator('.backtest-previous').getAttribute('open'),null);
  assert.equal(await page.locator('[data-strategy-metric]:visible').count(),0);
  await page.screenshot({path:`.local/backtest-window-before-${engine}-${width}.png`,fullPage:true});
  await button('按可用区间回测').click();await button('保存结果').waitFor();
  assert.equal(await field('开始日期').inputValue(),'2026-10-21');assert.equal(await field('结束日期').inputValue(),'2026-11-10');
  assert.equal(await page.locator('.backtest-previous').count(),0);assert.equal(await page.getByRole('alert').count(),0);
  await page.locator('.strategy-export > summary').click();const pending=page.waitForEvent('download');await button('导出完整报告').click();
  const report=JSON.parse(fs.readFileSync(await(await pending).path(),'utf8'));await page.locator('.strategy-export').evaluate(el=>el.open=false);
  assert.equal(report.result.start.slice(0,10),'2026-10-21');assert.equal(report.result.testedBars,15);assert.equal(report.result.bars,78);assert.deepEqual(report.config.plan,plan);assert.equal(report.strategy.goal,goal);
  await button('保存结果').click();await page.reload();await button('回测').click();await button('保存结果').waitFor();assert.equal(await field('开始日期').inputValue(),'2026-10-21');
  await field('历史范围').selectOption('3mo');await button('加载1年历史').waitFor();assert.equal(await page.locator('[data-strategy-metric]:visible').count(),0);await button('加载1年历史').click();await button('运行回测').waitFor();
  assert.equal(await field('历史范围').inputValue(),'1y');assert.equal(await field('开始日期').inputValue(),'2026-10-21');
  await field('开始日期').fill('');await field('结束日期').fill('2026-09-30');await button('按可用区间回测').click();await button('保存结果').waitFor();
  assert.equal(await field('开始日期').inputValue(),'2026-10-21');assert.equal(await field('结束日期').inputValue(),'2026-11-10');
  await page.screenshot({path:`.local/backtest-window-after-${engine}-${width}.png`,fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.deepEqual(errors,[]);assert.deepEqual(ai,[]);
  checks.push({base,engine,width,historyBars:78,warmupBars:63,earliest:'2026-10-21',testedBars:15,screenshotDatesRecovered:true,oldReportCollapsed:true,parametersUnchanged:true,datesPersistAfterReload:true,shortHistoryCanLoadLongerRange:true,outsideEndRecovered:true,noAiCalls:true,errors});
  await context.close();
 }finally{await browser.close();}
}
fs.writeFileSync(process.env.REPORT_PATH||'reports/backtest-window-check.json',JSON.stringify(checks,null,2));console.log(JSON.stringify(checks,null,2));
})().catch(e=>{console.error(e);process.exitCode=1;});
