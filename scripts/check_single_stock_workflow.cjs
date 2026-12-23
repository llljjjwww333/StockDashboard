const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),fs=require('node:fs'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true}),checks=[];
 try{for(const [width,height]of [[1366,768],[1920,1080]]){
  const context=await browser.newContext({viewport:{width,height}}),page=await context.newPage(),errors=[],requests=[];let now=Date.parse('2026-11-09T15:00:00Z');
  await page.clock.install({time:now});page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{if(!localStorage.getItem('marketdesk:ai-profiles:v1'))localStorage.setItem('marketdesk:ai-profiles:v1',JSON.stringify({activeId:'a',profiles:['a','b'].map(id=>({id,name:'Fixture '+id,baseUrl:'http://127.0.0.1:8769/v1',model:'single-'+id,protocol:'chat',apiKey:'fixture-secret-key',rememberKey:true,updatedAt:1}))}));if(!localStorage.getItem('stock-dashboard-watchlist'))localStorage.setItem('stock-dashboard-watchlist',JSON.stringify({version:0,state:{watchlist:['AAPL','MSFT','NVDA'].map(ticker=>({ticker,name:ticker,market:'US'})),selectedTicker:'AAPL'}}));});
  await context.routeWebSocket('**/ws/stock-updates',s=>s.onMessage(raw=>{if(JSON.parse(raw).type==='ping')s.send('{"type":"pong"}');}));
  const quote=ticker=>({ticker,price:100,volume:1000,change_percent:0,as_of:new Date(now).toISOString(),source:'Controlled quote',stale:false});
  await context.route('**/api/v1/**',async route=>{const u=new URL(route.request().url()),path=u.pathname;
   if(path.includes('/ai/portfolios/')){requests.push({path,body:route.request().postDataJSON()});const response=await route.fetch({url:'http://127.0.0.1:8002'+path,timeout:90000}),json=await response.json();if(json.reviewed_at)json.reviewed_at=new Date(now).toISOString();return route.fulfill({status:response.status(),json});}
   let json={results:[]};if(path.endsWith('/quotes'))json={quotes:(u.searchParams.get('tickers')||'').split(',').filter(Boolean).map(quote),unavailable:[]};if(path.endsWith('/quote'))json=quote(path.split('/').at(-2));if(path.endsWith('/search'))json={results:[{ticker:'TSLA',name:'Tesla'}]};if(path.endsWith('/history')){const data=[];for(let d=new Date('2026-01-01T00:00:00Z');d<new Date('2026-11-10T00:00:00Z');d.setUTCDate(d.getUTCDate()+1)){if([0,6].includes(d.getUTCDay()))continue;const close=100+data.length*.1;data.push({timestamp:d.toISOString(),open:close,high:close+.3,low:close-.3,close,volume:1000});}json={data,interval:'1d',price_type:'ohlc',source:'Fixture'};}await route.fulfill({json});
  });
  const stored=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('marketdesk:portfolios:v2'))[0]);
  await page.goto('http://127.0.0.1:5176/?view=strategy&market=US');
  for(const [ticker,profile]of [['AAPL','a'],['MSFT','b']]){
   if(ticker==='MSFT'){await page.locator('.primary-nav').getByRole('button',{name:'策略',exact:true}).click();await page.getByRole('button',{name:'新建策略',exact:true}).click();}
   await page.getByLabel('策略标的',{exact:true}).selectOption(ticker);await page.getByLabel('策略接口',{exact:true}).selectOption(profile);await page.getByLabel('动态策略目标',{exact:true}).fill(ticker+' 个股动态交易，买卖依据本股行情及持仓判断。');await page.getByRole('button',{name:'生成规则',exact:true}).click();
   await page.waitForFunction(t=>document.querySelector('[aria-label="策略名称"]')?.value===t+' 动态策略',ticker);
   await page.screenshot({path:`.local/single-stock-strategy-${width}.png`,fullPage:true});
   await page.getByRole('button',{name:'部署到模拟',exact:true}).click();await page.getByRole('dialog',{name:'部署策略',exact:true}).waitFor();
   if(ticker==='AAPL'){assert.equal(await page.getByLabel('部署账户',{exact:true}).inputValue(),'new');await page.getByLabel('账户初始资金',{exact:true}).fill('200000');await page.getByRole('button',{name:'创建并部署',exact:true}).click();}else await page.getByRole('button',{name:'部署',exact:true}).click();
  }
  assert.equal((await stored()).bindings.length,2);assert.equal((await stored()).positions.length,0);assert.equal((await stored()).cash,200000);
  await page.getByRole('button',{name:'启动全部',exact:true}).click();
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('marketdesk:portfolios:v2'))[0].reviews.length===2,{timeout:30000});
  assert.equal((await stored()).orders.length,0);
  now+=65000;await page.clock.fastForward(65000);
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('marketdesk:portfolios:v2'))[0].reviews.length===4,{timeout:30000});
  const auto=await stored();assert.equal(auto.positions.length,2);assert(auto.cash>125000&&auto.cash<140000);assert(auto.reviews.some(r=>r.ticker==='AAPL')&&auto.reviews.some(r=>r.ticker==='MSFT'));
  const reviews=requests.filter(r=>r.path.endsWith('/review'));assert(reviews.every(r=>r.body.universe.length===1&&r.body.holdings.every(h=>h.ticker===r.body.universe[0])));assert.equal(new Set(reviews.map(r=>r.body.settings.model)).size,2);
  await page.getByLabel('手动交易标的',{exact:true}).selectOption('NVDA');await page.getByLabel('手动委托数量',{exact:true}).fill('10');await page.getByRole('button',{name:'提交买入',exact:true}).click();
  const manual=await stored();assert.equal(manual.positions.length,3);assert.equal(manual.orders.at(-1).strategy,'手动');assert(manual.bindings.every(b=>b.enabled));
  await page.getByLabel('手动交易标的',{exact:true}).selectOption('AAPL');await page.locator('.manual-side').getByRole('button',{name:'卖出',exact:true}).click();await page.getByLabel('手动委托数量',{exact:true}).fill('1');await page.getByRole('button',{name:'提交卖出',exact:true}).click();
  const after=await stored();assert.equal(after.bindings.find(b=>b.ticker==='AAPL').enabled,false);assert.equal(after.bindings.find(b=>b.ticker==='MSFT').enabled,true);assert.equal(after.positions.find(h=>h.ticker==='MSFT').shares,manual.positions.find(h=>h.ticker==='MSFT').shares);
  await page.getByRole('button',{name:'暂停全部',exact:true}).click();await page.getByRole('button',{name:/^持仓/}).click();await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:`.local/single-stock-simulation-${width}.png`,fullPage:true});
  await page.getByRole('button',{name:/^个股策略/}).click();await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:`.local/single-stock-bindings-${width}.png`,fullPage:true});
  const pending=page.waitForEvent('download');await page.getByRole('button',{name:'导出账户',exact:true}).click();const data=JSON.parse(fs.readFileSync(await(await pending).path(),'utf8'));assert(!JSON.stringify(data).includes('fixture-secret-key'));
  await page.reload();await page.getByRole('button',{name:'启动全部',exact:true}).waitFor();assert.equal((await stored()).bindings.length,2);assert.equal((await stored()).positions.length,3);
  await page.getByRole('button',{name:/^个股策略/}).click();const row=page.locator('.portfolio-table tbody tr').filter({hasText:'MSFT'});await row.getByRole('button',{name:'编辑',exact:true}).click();await page.getByLabel('绑定策略',{exact:true}).selectOption('current-rule');await page.getByRole('button',{name:'保存',exact:true}).click();assert.equal((await stored()).bindings.find(b=>b.ticker==='MSFT').mode,'rules');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.deepEqual(errors,[]);
  checks.push({width,height,individualTickerDesign:true,twoStocksDifferentModels:true,noMacroUniverseRequests:true,sharedCash:true,waitDoesNotBuy:true,independentTargets:true,manualThirdStock:true,manualPausesOnlySameStock:true,otherStrategyPreserved:true,ruleStrategyBinding:true,reloadKeepsPositionsAndBindings:true,noCredentialsInAccount:true,errors});await context.close();
 }
 fs.writeFileSync('reports/single-stock-workflow-check.json',JSON.stringify(checks,null,2));console.log(JSON.stringify(checks,null,2));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
