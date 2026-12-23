const {chromium,webkit}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const fs=require('node:fs'),assert=require('node:assert/strict');
const newsMode=process.env.NEWS_MODE||'';
const base=process.env.PREVIEW_URL||'http://127.0.0.1:5176';
const goal=fs.readFileSync('backend/tests/fixtures/strategy_goal_920117.txt','utf8');
const calendar=JSON.parse(fs.readFileSync('frontend/src/lib/marketCalendar.json','utf8')).markets.CN.closures;
function history(closes){const days=[];for(let d=new Date('2026-11-09T00:00:00Z');days.length<closes.length;d.setUTCDate(d.getUTCDate()-1)){const s=d.toISOString().slice(0,10);if(![0,6].includes(d.getUTCDay())&&!calendar.some(([a,b])=>s>=a&&s<=b))days.push(s);}days.reverse();return closes.map((c,i)=>({timestamp:days[i]+'T00:00:00Z',open:c,high:c+.05,low:c-.05,close:c,volume:i===70||i===75?2000:1000}));}
const replay=history([...Array(70).fill(24),24.2,24.3,24.6,24.8,25,25.4,25.6,25.7,25.8,25.8,25.8,25.8,25.8,22,22,22]);
const live=history([...Array(70).fill(24),24.2]);
(async()=>{const checks=[];for(const [engine,width,height]of (newsMode?[['chromium',1366,900]]:[['chromium',1366,900],['webkit',1024,768],['webkit',390,844]])){
 const browser=await(engine==='webkit'?webkit.launch({headless:true}):chromium.launch({channel:'msedge',headless:true}));
 try{const context=await browser.newContext({viewport:{width,height},hasTouch:engine==='webkit',acceptDownloads:true}),page=await context.newPage(),errors=[],requests=[];let liveMode=false,stopMode=false,fixtureTime='2026-11-10T02:00:00Z',fixturePrice=24.3;
 page.on('pageerror',e=>errors.push(e.message));await page.clock.install({time:new Date('2026-11-10T02:00:00Z')});
 await page.addInitScript(({goal,newsMode})=>{if(localStorage.getItem('staged-seeded'))return;localStorage.setItem('staged-seeded','1');if(newsMode)localStorage.setItem('marketdesk:ai-profiles:v1',JSON.stringify({activeId:'fixture',profiles:[{id:'fixture',name:'Controlled',baseUrl:'https://fixture.invalid/v1',model:'test',protocol:'chat',apiKey:'test-only',rememberKey:true,updatedAt:1}]}));const instrument={ticker:'920117',name:'龙鑫智能',market:'CN'};localStorage.setItem('marketdesk:portfolio-strategies:v1',JSON.stringify([{id:'staged-input',name:'用户分批目标',goal,instrument,maxSingle:25,maxGross:25,maxPositions:1,reviewMinutes:30,news:true}]));localStorage.setItem('marketdesk:selected-strategy:v1','staged-input');localStorage.setItem('stock-dashboard-watchlist',JSON.stringify({version:0,state:{watchlist:[instrument],selectedTicker:'920117'}}));},{goal,newsMode});
 await context.routeWebSocket('**/ws/stock-updates',s=>s.onMessage(raw=>{if(JSON.parse(raw).type==='ping')s.send('{"type":"pong"}');}));
 await context.route('**/api/v1/**',async route=>{const u=new URL(route.request().url()),path=u.pathname;
  if(path.includes('/ai/')){const body=route.request().postDataJSON();requests.push({path,body});if(path.endsWith('/review')&&newsMode){if(newsMode==='fail')return route.fulfill({status:502,json:{detail:'Controlled news review failure'}});return route.fulfill({json:{id:'news',reviewed_at:fixtureTime,provider:'Controlled',model:'test',decision:{regime:'news risk',method:'risk-only',summary:newsMode==='pause'?'重大负面消息，暂停新增买入':'无重大负面消息，保持规则目标',reconsider_when:'next close',targets:[{ticker:'920117',weight_pct:newsMode==='pause'?0:body.rule_target_pct,reason:'Controlled risk decision'}],evidence_ids:['N1']},evidence:[{id:'N1',title:'Controlled news',source:'Fixture',timestamp:fixtureTime}]}});}return route.continue();}
  const q={ticker:'920117',name:'龙鑫智能',price:fixturePrice,volume:1000,change_percent:0,as_of:fixtureTime,fetched_at:fixtureTime,source:'Controlled',stale:false,turnover_rate:2.5};let json={results:[]};
  if(path.endsWith('/history'))json={data:stopMode?[...live,{timestamp:'2026-11-10T00:00:00Z',open:23,close:21.9,high:23.1,low:21.8,volume:2000}]:liveMode?live:replay,interval:'1d',price_type:'ohlc',source:'Controlled staged replay',adjustment:'qfq',fetched_at:'2026-11-10T02:00:00Z'};
  if(path.endsWith('/quotes'))json={quotes:[q],unavailable:[]};if(path.endsWith('/quote'))json=q;
  if(path.endsWith('/tags'))json={industry:null,boards:[],source:'Controlled'};if(path.endsWith('/news'))json={items:[],market:'CN',updated_at:'2026-11-10T02:00:00Z',keywords:[]};
  return route.fulfill({headers:{'access-control-allow-origin':'*'},json});
 });
 const button=name=>page.getByRole('button',{name,exact:true}),field=name=>page.getByLabel(name,{exact:true});
 const saved=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('marketdesk:portfolio-strategies:v1'))[0]);
 try{
  await page.goto(base+'/?view=strategy&market=CN');await button('生成并填入参数').click();await page.getByText('已生成并填入全部参数，已保存',{exact:true}).waitFor({timeout:90000});
  assert.equal(requests.length,1);if(!newsMode)assert.equal(requests[0].body.settings,undefined);
  for(const [label,value]of [['入场均线周期','20'],['长期 / 阻力均线周期','60'],['RSI 周期','14'],['量比均量回看周期','5'],['本次选定首仓（%）','7'],['首仓下限（%）','6'],['首仓上限（%）','8'],['突破区上沿','25.3'],['站稳交易日数','3'],['加仓后目标仓位（%）','15'],['相对持仓均价止损（%）','8'],['单股总仓位上限（%）','25'],['普通单次交易上限（%）','10']])assert.equal(await field(label).inputValue(),value,label);
  assert.equal(await field('止损清仓一次退出').isChecked(),true);assert.equal(await field('动态策略目标').inputValue(),goal);
  assert.equal((await saved()).execution.rules,null);assert.equal((await saved()).execution.plan.maLong,60);
  assert.equal(await page.getByLabel('买入规则 2 右值',{exact:true}).count(),0);
  await page.reload();assert.equal(await field('本次选定首仓（%）').inputValue(),'7');assert.equal(await field('动态策略目标').inputValue(),goal);
  await page.evaluate(()=>{document.activeElement?.blur();scrollTo(0,0);});await page.screenshot({path:`.local/staged-strategy-${engine}-${width}${newsMode?'-news-'+newsMode:''}.png`,fullPage:true});
  await field('突破加仓启用').uncheck();await field('突破加仓启用').check();await field('RSI长上影减仓启用').uncheck();
  await field('接近长期均线容差（%）').fill('10');await field('滞涨最大绝对涨跌（%）').fill('0.05');await button('保存策略').click();
  await button('回测').click();await button('运行回测').click();await button('保存结果').waitFor();
  await page.locator('.strategy-export > summary').click();const pending=page.waitForEvent('download');await button('导出完整报告').click();const report=JSON.parse(fs.readFileSync(await(await pending).path(),'utf8'));await page.locator('.strategy-export').evaluate(el=>el.open=false);
  assert.deepEqual(report.result.trades.map(t=>t.stage),['initial','breakout','trim-ma','stop']);assert.equal(report.config.plan.initialPct,7);assert.equal(report.config.plan.maLong,60);assert.equal(report.config.plan.maResistanceTolerancePct,10);assert.equal(requests.length,1);
  await button('保存结果').click();await button('编辑策略').click();await button('部署到模拟').click();await button('创建并部署').click();
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('marketdesk:portfolios:v2')??'[]').length>0);
  const binding=await page.evaluate(()=>JSON.parse(localStorage.getItem('marketdesk:portfolios:v2'))[0].bindings[0]);assert.deepEqual(binding.config.plan,report.config.plan);assert.equal(binding.mode,'rules');
  liveMode=true;
  await page.getByRole('button',{name:/^个股策略/}).click();await page.locator('.portfolio-table tbody tr').first().getByRole('button',{name:'启动',exact:true}).click();
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('marketdesk:portfolios:v2'))[0].reviews.length>0,{},{timeout:30000});
  const account=await page.evaluate(()=>JSON.parse(localStorage.getItem('marketdesk:portfolios:v2'))[0]);
  const paused=newsMode==='pause'||newsMode==='fail';
  if(paused){assert.equal(account.orders.length,0);assert(account.reviews[0].decision.summary.includes(newsMode==='fail'?'复核失败':'暂停本次新增买入'));}
  else{assert.equal(account.orders.length,1);assert.equal(account.orders[0].planStage,'initial');assert.equal(account.orders[0].quantity,300);assert(account.cash<100000);assert.equal(account.reviews[0].provider,newsMode?'分批规则+AI新闻复核':'分批规则引擎');assert(account.reviews[0].decision.summary.includes('2.5%'));}
  await page.clock.runFor(16000);assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('marketdesk:portfolios:v2'))[0].orders.length),paused?0:1);assert.equal(requests.length,newsMode?2:1);
  if(newsMode==='keep'){
   stopMode=true;fixtureTime='2026-11-11T02:00:00Z';fixturePrice=21.8;await page.clock.setFixedTime(new Date(fixtureTime));await page.clock.runFor(16000);
   await page.waitForFunction(()=>JSON.parse(localStorage.getItem('marketdesk:portfolios:v2'))[0].orders.length===2,{},{timeout:30000});
   const stopped=await page.evaluate(()=>JSON.parse(localStorage.getItem('marketdesk:portfolios:v2'))[0]);assert.equal(stopped.orders[1].planStage,'stop');assert.equal(stopped.orders[1].quantity,300);assert.equal(stopped.positions.length,0);assert.equal(requests.length,2);
  }
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.deepEqual(errors,[]);
  checks.push({base,engine,width,height,noAiProfileRequiredForExplicitGoal:true,exactGoalRetained:true,allParametersFilled:true,defaultsDisclosed:true,branchesEditable:true,reloadPreservesPlan:true,backtestStages:['initial','breakout','trim-ma','stop'],backtestNoRegeneration:true,deploymentSamePlan:true,simulationFirstFillShares:paused?0:300,newsMode:newsMode||'no-profile',newsRiskPausesNewBuys:paused,urgentExitSkipsAi:newsMode==='keep',noRepeatedStageFill:true,errors});
 }catch(e){await page.screenshot({path:`.local/staged-strategy-failure-${engine}-${width}${newsMode?'-news-'+newsMode:''}.png`,fullPage:true});throw e;}finally{await context.close();}
 }finally{await browser.close();}
}fs.writeFileSync(process.env.REPORT_PATH||'reports/staged-strategy-check.json',JSON.stringify(checks,null,2));console.log(JSON.stringify(checks,null,2));})().catch(e=>{console.error(e);process.exitCode=1;});
