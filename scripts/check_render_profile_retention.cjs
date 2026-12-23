const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const fs=require('node:fs'),assert=require('node:assert/strict');
const base='https://stock-dashboard-web-rf7v.onrender.com',api='https://stock-dashboard-api-trec.onrender.com',marker='.local/render-release-sha.txt';
(async()=>{
 const browser=await chromium.launch({headless:true,channel:'msedge'});let context=await browser.newContext({viewport:{width:1440,height:1000}});
 try{
  const page=await context.newPage();await page.goto(base,{timeout:60000});
  const oldAsset=await page.locator('script[type=module]').getAttribute('src'),started=Date.now();
  await page.evaluate(()=>localStorage.setItem('marketdesk:ai-profiles:v1',JSON.stringify({activeId:'retention-test',profiles:[{id:'retention-test',name:'配置保留检查',baseUrl:'https://example.invalid/v1',model:'retention-fixture',protocol:'chat',apiKey:'test-only-not-a-real-key',rememberKey:true,updatedAt:1}]})));
  console.log('Configuration fixture saved on the fixed public origin; waiting for the release.');
  let commit='',ready=false;
  while(Date.now()-started<1200000){
   if(fs.existsSync(marker)&&fs.statSync(marker).mtimeMs>=started){
    commit=fs.readFileSync(marker,'utf8').trim();
    try{
     const health=await(await page.request.get(api+'/health',{timeout:15000})).json();
     const html=await(await page.request.get(base,{timeout:15000})).text();
     if(health.commit===commit.slice(0,12)&&!html.includes(oldAsset)){ready=true;break;}
    }catch{}
   }
   await new Promise(resolve=>setTimeout(resolve,10000));
  }
  assert(ready,'Fixed-site deployment did not become ready within the verification window');
  await page.reload({timeout:60000});await page.getByRole('button',{name:'虚拟币',exact:true}).waitFor();
  const stored=await page.evaluate(()=>JSON.parse(localStorage.getItem('marketdesk:ai-profiles:v1')).profiles[0]);
  assert.equal(stored.apiKey,'test-only-not-a-real-key');assert.equal(stored.rememberKey,true);
  await page.getByRole('button',{name:'设置',exact:true}).click();await page.getByRole('button',{name:'配置保留检查',exact:true}).click();
  assert.equal(await page.getByLabel('API Key',{exact:true}).inputValue(),'test-only-not-a-real-key');
  const state=await context.storageState();await context.close();context=await browser.newContext({storageState:state,viewport:{width:1440,height:1000}});
  const fresh=await context.newPage();await fresh.goto(base,{timeout:60000});await fresh.getByRole('button',{name:'设置',exact:true}).click();await fresh.getByRole('button',{name:'配置保留检查',exact:true}).click();
  assert.equal(await fresh.getByLabel('API Key',{exact:true}).inputValue(),'test-only-not-a-real-key');
  const report={url:base,api,commit,originUnchanged:true,configurationSurvivedDeployment:true,rememberedKeySurvivedReload:true,rememberedKeySurvivedNewSession:true,fixtureOnly:true};
  fs.writeFileSync('reports/render-profile-retention-check.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
 }finally{await context.close();await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
