const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const fs=require('node:fs'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true}),checks=[];
 try{for(const [width,height]of [[1366,768],[1920,1080]]){
  const context=await browser.newContext({viewport:{width,height},acceptDownloads:true}),page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
   if(localStorage.getItem('draft-test-seeded'))return;
   localStorage.setItem('draft-test-seeded','1');
   const mandates=['AAPL','MSFT'].map(ticker=>({id:ticker,name:ticker+' 策略',goal:'测试目标',instrument:{ticker,name:ticker,market:'US'},maxSingle:30,maxGross:30,maxPositions:1,reviewMinutes:5,news:false}));
   localStorage.setItem('marketdesk:portfolio-strategies:v1',JSON.stringify(mandates));
   localStorage.setItem('marketdesk:selected-strategy:v1','AAPL');
   localStorage.setItem('stock-dashboard-watchlist',JSON.stringify({version:0,state:{watchlist:mandates.map(m=>m.instrument),selectedTicker:'AAPL'}}));
  });
  await context.routeWebSocket('**/ws/stock-updates',s=>s.onMessage(raw=>{if(JSON.parse(raw).type==='ping')s.send('{"type":"pong"}');}));
  await context.route('**/api/v1/**',async route=>{
   const path=new URL(route.request().url()).pathname;let json={results:[]};
   if(path.endsWith('/history'))json={data:Array.from({length:120},(_,i)=>({timestamp:new Date(Date.UTC(2026,1,i+1)).toISOString(),open:100+i,close:100+i,high:101+i,low:99+i,volume:1000})),interval:'1d',price_type:'ohlc',source:'Controlled history'};
   if(path.endsWith('/quotes'))json={quotes:[],unavailable:[]};
   await route.fulfill({json});
  });
  const saved=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('marketdesk:portfolio-strategies:v1')).find(m=>m.id==='AAPL'));
  await page.goto('http://127.0.0.1:5176/?view=strategy&market=US');
  await page.getByLabel('规则模板',{exact:true}).selectOption('sma');
  await page.getByLabel('短周期（交易日）',{exact:true}).fill('9');
  await page.getByLabel('策略名称',{exact:true}).fill('AAPL 修改中');
  assert.equal((await saved()).execution,undefined);
  await page.reload();assert.equal(await page.getByLabel('策略名称',{exact:true}).inputValue(),'AAPL 修改中');assert.equal(await page.getByLabel('短周期（交易日）',{exact:true}).inputValue(),'9');
  await page.getByRole('button',{name:/MSFT 策略/}).click();await page.getByLabel('动态策略目标',{exact:true}).fill('MSFT 新目标');
  await page.getByRole('button',{name:/AAPL 修改中/}).click();assert.equal(await page.getByLabel('短周期（交易日）',{exact:true}).inputValue(),'9');
  await page.getByRole('button',{name:'回测',exact:true}).click();assert.equal(await page.getByLabel('回测策略',{exact:true}).count(),0);assert.equal(await page.getByLabel('规则模板',{exact:true}).count(),0);
  assert.equal(await page.locator('.design-details-fold').evaluate(el=>el.open),false);
  await page.getByRole('button',{name:'运行回测',exact:true}).click();await page.getByRole('button',{name:'保存结果',exact:true}).waitFor();
  await page.locator('.strategy-export summary').click();const pending=page.waitForEvent('download');await page.getByRole('button',{name:'导出完整报告',exact:true}).click();const report=JSON.parse(fs.readFileSync(await(await pending).path(),'utf8'));assert.equal(report.config.fast,9);assert.equal(report.strategy.id,'AAPL');
  await page.getByRole('button',{name:'编辑策略',exact:true}).click();await page.getByRole('button',{name:'保存策略',exact:true}).click();assert.equal((await saved()).execution.fast,9);
  await page.getByRole('button',{name:/MSFT 策略/}).click();assert.equal(await page.getByLabel('动态策略目标',{exact:true}).inputValue(),'MSFT 新目标');
  await page.getByRole('button',{name:'新建策略',exact:true}).click();await page.getByLabel('策略名称',{exact:true}).fill('未保存的新策略');await page.reload();assert.equal(await page.getByLabel('策略名称',{exact:true}).inputValue(),'未保存的新策略');
  await page.getByRole('button',{name:/AAPL 修改中/}).click();await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:`.local/strategy-draft-design-${width}.png`,fullPage:true});
  await page.getByLabel('动态策略目标',{exact:true}).fill('已变更的策略目标');await page.getByLabel('收盘止损（%）',{exact:true}).fill('5');
  assert.equal(await page.getByRole('button',{name:'部署到模拟',exact:true}).isDisabled(),true);
  await page.getByRole('button',{name:'回测',exact:true}).click();await page.getByRole('button',{name:'完善策略规则',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'运行回测',exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.deepEqual(errors,[]);
  checks.push({width,height,unsavedRulesSurviveReload:true,separateDraftsSurviveSwitch:true,newStrategySurvivesReload:true,savedLibraryUnchangedUntilSave:true,backtestUsesCurrentDraft:true,backtestCannotPickStrategy:true,duplicateParametersCollapsed:true,riskEditCannotReactivateOutdatedRules:true,errors});await context.close();
 }
 fs.writeFileSync('reports/strategy-draft-check.json',JSON.stringify(checks,null,2));console.log(JSON.stringify(checks,null,2));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
