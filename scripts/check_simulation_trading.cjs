const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const fs=require('node:fs'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true}),checks=[];
 try{for(const [width,height]of [[1366,768],[1920,1080]]){
  const context=await browser.newContext({viewport:{width,height}}),page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));await page.clock.install({time:new Date('2026-11-09T15:00:00Z')});
  await page.addInitScript(()=>{
   if(localStorage.getItem('trading-seeded'))return;localStorage.setItem('trading-seeded','1');
   const config={kind:'sma',fast:5,slow:20,capital:100000,feeBps:5,slippageBps:5,positionPct:30,lotSize:1,stopLossPct:0,takeProfitPct:0},mandate={id:'saved-msft',name:'MSFT 双均线',goal:'均线趋势',instrument:{ticker:'MSFT',name:'Microsoft',market:'US'},maxSingle:30,maxGross:30,maxPositions:1,reviewMinutes:5,news:false,execution:config,executionGoal:'均线趋势',executionTicker:'MSFT',revision:1};
   const base={version:2,name:'美元账户',market:'US',capital:100000,cash:100000,createdAt:'2026-11-09T14:30:00Z',fees:0,realized:0,positions:[],orders:[],reviews:[],curve:[],poolMode:'watchlist',pool:[],mandate,mode:'ai',profileId:'',config,strategyLabel:'',bindings:[]};
   const us={...base,id:'us',bindings:[{ticker:'AAPL',name:'Apple',label:'AAPL AI',mode:'ai',mandate:{...mandate,id:'aapl',instrument:{ticker:'AAPL',name:'Apple',market:'US'},execution:undefined},config,profileId:'',allocationPct:20,enabled:false}]};
   const cn={...base,id:'cn',name:'人民币账户',market:'CN',mandate:{...mandate,instrument:{ticker:'600519',name:'贵州茅台',market:'CN'},execution:undefined},config:{...config,lotSize:100}};
   localStorage.setItem('marketdesk:portfolios:v2',JSON.stringify([us,cn]));localStorage.setItem('marketdesk:selected-portfolio:v2','us');localStorage.setItem('marketdesk:portfolio-strategies:v1',JSON.stringify([mandate]));
   localStorage.setItem('stock-dashboard-watchlist',JSON.stringify({version:0,state:{watchlist:[{ticker:'AAPL',name:'Apple',market:'US'},{ticker:'MSFT',name:'Microsoft',market:'US'},{ticker:'600519',name:'贵州茅台',market:'CN'}],selectedTicker:'AAPL'}}));
  });
  await context.routeWebSocket('**/ws/stock-updates',s=>s.onMessage(raw=>{if(JSON.parse(raw).type==='ping')s.send('{"type":"pong"}');}));
  await context.route('**/api/v1/**',async route=>{
   const u=new URL(route.request().url()),path=u.pathname,quote=ticker=>({ticker,price:100,volume:1000,change_percent:0,as_of:'2026-11-09T15:00:00Z',source:'Controlled quote',stale:false});let json={results:[]};
   if(path.endsWith('/quotes'))json={quotes:(u.searchParams.get('tickers')||'').split(',').filter(Boolean).map(quote),unavailable:[]};
   if(path.endsWith('/quote'))json=quote(path.split('/').at(-2));await route.fulfill({json});
  });
  const stored=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('marketdesk:portfolios:v2')).find(p=>p.id==='us'));
  await page.goto('http://127.0.0.1:5176/?view=simulation&market=US');
  const submit=page.getByRole('button',{name:'提交买入',exact:true});await submit.waitFor();await page.waitForFunction(()=>!document.querySelector('.manual-ticket button.primary')?.disabled);
  await page.getByLabel('手动委托数量',{exact:true}).fill('10000');assert(await submit.isDisabled());await page.getByText('可用资金不足',{exact:true}).waitFor();assert.equal((await stored()).orders.length,0);
  await page.locator('.manual-sizes').getByRole('button',{name:'25%',exact:true}).click();assert.equal(await page.getByLabel('手动委托数量',{exact:true}).inputValue(),'249');await submit.click();
  await page.getByText('已买入 AAPL · 249 股',{exact:true}).waitFor();assert.equal((await stored()).positions[0].shares,249);
  const filled=await stored();assert.equal(filled.curve.at(-1).equity,filled.cash+24900);
  await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:`.local/simulation-ticket-filled-${width}.png`,fullPage:true});
  await page.getByRole('button',{name:'查看成交',exact:true}).click();assert.equal(await page.getByRole('button',{name:/^委托与成交/}).getAttribute('aria-pressed'),'true');
  await page.getByRole('button',{name:/^持仓/}).click();await page.getByRole('button',{name:'卖出 AAPL',exact:true}).click();assert.equal(await page.getByLabel('手动交易标的',{exact:true}).inputValue(),'AAPL');assert.equal(await page.getByLabel('手动委托数量',{exact:true}).inputValue(),'249');assert.equal(await page.locator('.manual-side').getByRole('button',{name:'卖出',exact:true}).getAttribute('aria-pressed'),'true');await page.getByRole('button',{name:'提交卖出',exact:true}).click();assert.equal((await stored()).positions.length,0);
  await page.getByRole('button',{name:'添加个股策略',exact:true}).first().click();const dialog=page.getByRole('dialog',{name:'个股策略',exact:true});await dialog.waitFor();assert.equal(await page.getByLabel('绑定标的',{exact:true}).inputValue(),'MSFT');assert.equal(await page.getByLabel('绑定标的').locator('option[value=AAPL]').count(),0);
  await dialog.getByRole('button',{name:'保存',exact:true}).click();await dialog.getByText('请选择 AI 接口',{exact:true}).waitFor();assert.equal((await stored()).bindings.length,1);
  await page.screenshot({path:`.local/simulation-binding-error-${width}.png`,fullPage:true});
  await page.getByLabel('绑定策略',{exact:true}).selectOption('ai:saved-msft');assert.equal(await page.getByLabel('绑定接口',{exact:true}).count(),0);await dialog.getByRole('button',{name:'保存',exact:true}).click();assert.equal((await stored()).bindings.find(b=>b.ticker==='MSFT').mode,'rules');
  await page.getByRole('button',{name:'新建账户',exact:true}).click();const accountDialog=page.getByRole('dialog',{name:'新建账户',exact:true});await accountDialog.waitFor();assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'账户名称');
  for(let i=0;i<12;i++){await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>!!document.activeElement?.closest('dialog')),true);}
  await page.keyboard.press('Escape');assert.equal(await accountDialog.count(),0);assert.equal(await page.evaluate(()=>document.activeElement?.textContent),'新建账户');
  await page.getByRole('button',{name:'新建账户',exact:true}).click();await page.locator('dialog').evaluate(el=>{el.style.width='300px';});await page.mouse.click(2,2);assert.equal(await accountDialog.count(),0);
  await page.getByLabel('资金账户',{exact:true}).selectOption('cn');await page.reload();assert.equal(await page.getByLabel('资金账户',{exact:true}).inputValue(),'cn');
  await page.getByLabel('资金账户',{exact:true}).selectOption('us');await page.getByRole('button',{name:/^个股策略/}).click();const row=page.locator('.portfolio-table tbody tr').filter({hasText:'AAPL'});await row.getByRole('button',{name:'启动',exact:true}).click();await page.getByText('请为 AAPL 选择 AI 接口',{exact:true}).waitFor();assert.equal((await stored()).bindings.find(b=>b.ticker==='AAPL').enabled,false);
  const msft=page.locator('.portfolio-table tbody tr').filter({hasText:'MSFT'});await msft.getByRole('button',{name:'启动',exact:true}).click();await page.getByRole('button',{name:'暂停全部',exact:true}).waitFor();
  await msft.getByRole('button',{name:'暂停',exact:true}).click();await page.getByRole('button',{name:'启动全部',exact:true}).waitFor();
  await msft.getByRole('button',{name:'启动',exact:true}).click();await page.getByLabel('手动交易标的',{exact:true}).selectOption('MSFT');await page.locator('.manual-side').getByRole('button',{name:'买入',exact:true}).click();await page.getByLabel('手动委托数量',{exact:true}).fill('1');await page.getByRole('button',{name:'提交买入',exact:true}).click();await page.getByText('已买入 MSFT · 1 股',{exact:true}).waitFor();await page.getByRole('button',{name:'启动全部',exact:true}).waitFor();assert.equal((await stored()).bindings.find(b=>b.ticker==='MSFT').enabled,false);
  await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:`.local/simulation-ticket-${width}.png`,fullPage:true});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.deepEqual(errors,[]);
  checks.push({width,height,overBudgetBlockedBeforeSubmit:true,percentageSizing:true,inlineFillReceipt:true,immediateEquityCurve:true,openFillLedger:true,sellFromHolding:true,addSkipsExistingBindings:true,missingInterfaceShownInsideDialog:true,savedClassicStrategyUsesRules:true,modalFocusContained:true,escapeReturnsFocus:true,backdropDismiss:true,selectedAccountSurvivesReload:true,individualStartNeedsInterface:true,lastStrategyPauseStopsAccount:true,manualLastStrategyTradeStopsAccount:true,errors});await context.close();
 }
 fs.writeFileSync('reports/simulation-trading-check.json',JSON.stringify(checks,null,2));console.log(JSON.stringify(checks,null,2));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
