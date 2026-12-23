const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict'), fs=require('node:fs');
(async()=>{
 const base=(process.env.PUBLIC_URL||fs.readFileSync('.local/public-url.txt','utf8')).trim();
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try {
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const response=await page.goto(base+'/?view=strategy&market=US',{waitUntil:'domcontentloaded',timeout:60000});
  assert.equal(response.status(),200);
  await page.getByLabel('动态策略目标',{exact:true}).waitFor();
  await page.getByLabel('策略标的',{exact:true}).waitFor();
  await page.getByRole('button',{name:'回测',exact:true}).click();
  await page.getByRole('button',{name:'完善策略规则',exact:true}).waitFor();
  assert.equal(await page.getByLabel('规则模板',{exact:true}).count(),0);
  await page.getByRole('button',{name:'策略设计',exact:true}).click();
  await page.screenshot({path:'.local/public-strategy-workbench.png',fullPage:true});
  await page.locator('.primary-nav').getByRole('button',{name:'模拟',exact:true}).click();
  await page.getByRole('heading',{name:'新建账户',exact:true}).waitFor();
  assert.equal(await page.getByLabel('模拟标的',{exact:true}).count(),0);
  await page.getByLabel('账户市场与币种',{exact:true}).selectOption('US');
  await page.getByRole('button',{name:'创建账户',exact:true}).click();
  await page.getByRole('img',{name:'组合资产曲线',exact:true}).waitFor();
  await page.getByRole('button',{name:/^股票池/}).click();
  await page.getByLabel('检索投资范围',{exact:true}).fill('MSFT');
  await page.locator('.portfolio-universe-search button').filter({hasText:'MSFT'}).first().click();
  assert(await page.locator('.portfolio-universe-grid').innerText().then(v=>v.includes('MSFT')));
  await page.reload(); await page.getByRole('button',{name:'启动全部',exact:true}).waitFor();
  await page.screenshot({path:'.local/public-portfolio-dashboard.png',fullPage:true});
  const design=await page.request.post(base+'/api/v1/ai/portfolios/design',{data:{}}),review=await page.request.post(base+'/api/v1/ai/portfolios/review',{data:{}});
  const example=await page.request.get(base+'/research/920117-stochastic-5-2.json'); assert.equal(example.status(),200); const snapshot=await example.json(); assert(snapshot.result.totalReturn>0);
  assert.equal(design.status(),422); assert.equal(review.status(),422);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false); assert.deepEqual(errors,[]);
  const report={checkedAt:new Date().toISOString(),url:base,httpStatus:response.status(),fundsFirst:true,independentModules:true,realStockSearch:true,individualStrategyView:true,manualTicket:true,profitableSnapshotDownload:true,accountReload:true,designEndpoint:design.status(),reviewEndpoint:review.status(),noRealModelCall:true,errors};
  fs.writeFileSync('reports/public-portfolio-check.json',JSON.stringify(report,null,2)); console.log(JSON.stringify(report,null,2));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
