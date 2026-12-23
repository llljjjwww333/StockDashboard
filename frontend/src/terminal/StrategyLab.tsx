import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useStockQuoteStore, type WatchlistStock } from '../store/stockStore';
import { useLanguage, getLocale } from '../lib/i18n';
import { formatTradingPrice } from '../lib/tradingNumber';
import { changeTone } from '../lib/changePresentation';
import { useAiProfiles, providerSettings } from '../ai/profileStore';
import { useMandates, saveMandate, selectMandate, duplicateMandate, removeMandate, undoMandateRemoval } from './mandateStore';
import { defaultMandate, type Mandate } from './portfolio';
import { buildApiUrl } from '../lib/api';
import { useStockSearch } from './useTerminalData';
import { parseStrategyLibrary, useStrategyWorkspace } from './strategyWorkspace';
import { strategyDefaults, configForStrategy, validateStrategyConfig, type StrategyConfig } from './backtest';
import { getStrategy, strategyCatalog, strategyGroups, defaultRegimeMethods, regimeNames, type StrategyKind, type Regime, type RegimeMethod } from './strategyCatalog';
import { defaultCustomRules, validateStrategyRuleSemantics } from './strategyRules';
import { requestAiJson } from '../ai/requestJson';
import { strategyCapabilityIssues } from './strategyCapabilities';
import { researchPromptPresets } from './strategyHandoff';
import { StagedPlanEditor } from './StagedPlanEditor';
import { StrategyAllocationEditor } from './StrategyAllocationEditor';
import { StrategyDetails } from './StrategyDetails';
import { StrategyRuleEditor } from './StrategyRuleEditor';
import { executableStrategy, applyGeneratedStrategy, editStrategyExecution, withExecution } from './strategyDefinition';
import { mandateEntries, copyMandate, portableMandate } from './mandateLibrary';
import { downloadFile } from '../lib/downloadFile';
import { saveBacktestPreference } from './backtestSessions';
import { backtestEnvironment } from './backtestPreferences';
import './portfolio.css';
import './strategy.css';
const StrategyResearchView=lazy(()=>import('./StrategyResearchView').then(m=>({default:m.StrategyResearchView})));
const starters=[{name:'动态交易',kind:'adaptive',goal:'根据该币种趋势和波动切换交易方法。',maxSingle:30},{name:'趋势跟随',kind:'sma',goal:'短均线高于长均线时持有，否则空仓。',maxSingle:30},{name:'回撤优先',kind:'ema',goal:'跟随该币种EMA趋势，收盘回撤5%止损。',maxSingle:20}];
export function StrategyLab({stock,watchlist,onSettings,onSimulation}:{stock:WatchlistStock|null;watchlist:WatchlistStock[];onSettings:()=>void;onSimulation:()=>void}){
 const {language}=useLanguage(),{draft,library,drafts,removed,error}=useMandates(),{profiles,activeId}=useAiProfiles(),workspace=useStrategyWorkspace();
 const quotes=useStockQuoteStore(s=>s.quotes);
 const [panel,setPanel]=useState<'design'|'backtest'|'experiment'>('design'),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[query,setQuery]=useState(''),[filter,setFilter]=useState(''),[generationFailed,setGenerationFailed]=useState(false);
 const parameterSection=useRef<HTMLElement>(null),pending=useRef<AbortController|null>(null),importInput=useRef<HTMLInputElement>(null),instrument=draft.instrument??workspace.instrument??stock??watchlist[0]??null;
 const market='CRYPTO' as const;
 const search=useStockSearch(query,market),rows=[instrument,...watchlist,...library.flatMap(m=>m.instrument?[m.instrument]:[]),...workspace.library.map(r=>r.snapshot.instrument)].filter((s):s is WatchlistStock=>!!s),instruments=rows.filter((s,i)=>rows.findIndex(n=>n.ticker===s.ticker)===i);
 const entries=mandateEntries(library,drafts,draft),visible=entries.filter(m=>[m.name,m.instrument?.ticker,m.instrument?.name].join(' ').toLowerCase().includes(filter.trim().toLowerCase())),dirty=JSON.stringify(library.find(m=>m.id===draft.id))!==JSON.stringify(draft);
 const capabilityIssues=draft.execution?.plan?[]:strategyCapabilityIssues(draft.goal);
 const execution=draft.execution,definition=execution?getStrategy(execution.kind):null,ready=executableStrategy(draft);
 const liveQuote=instrument?quotes[instrument.ticker]:undefined;
 const activeProfile=profiles.find(p=>p.id===(activeId));
 const [profileId,setProfile]=useState(activeId);
 const chosenProfile=profiles.find(p=>p.id===(profileId||activeId))??activeProfile;
 useEffect(()=>()=>{pending.current?.abort();pending.current=null;},[]);
 const update=(changes:Partial<Mandate>)=>{let next={...draft,...changes,...(changes.maxSingle!==undefined?{maxGross:changes.maxSingle,maxPositions:1}:{})};if(changes.goal!==undefined)next.goalMode=undefined;if(changes.maxSingle!==undefined&&execution&&Number.isFinite(changes.maxSingle)&&instrument)next=editStrategyExecution(next,instrument,{...execution,positionPct:changes.maxSingle},false,language);useMandates.setState({draft:next,error:''});setMessage('');setGenerationFailed(false);};
 const editExecution=(config:StrategyConfig,bind=false)=>{if(!instrument)return;useMandates.setState({draft:editStrategyExecution(draft,instrument,config,bind,language),error:''});setMessage('');setGenerationFailed(false);};
 const choose=(selected:WatchlistStock)=>{update({instrument:selected});useStrategyWorkspace.setState({instrument:selected});setQuery('');};
 const persist=(value=draft)=>{if(!instrument){setMessage('请选择标的');return null;}useMandates.setState({draft:{...value,instrument:value.instrument??instrument}});return saveMandate();};
 const deploy=()=>{if(!ready){setMessage('请先生成或设置规则');return;}const result=persist();if(result){useMandates.setState({deployment:result,deploymentProfileId:profileId||activeId});onSimulation();}};
 const applyExperimentConfig=(config:StrategyConfig)=>{
  if(!instrument)return;
  const next=editStrategyExecution(draft,instrument,config,false,language);
  useMandates.setState({draft:next,error:''});
  saveMandate();
  setPanel('backtest');
  setMessage('已载入实验参数并更新策略');
 };
 const generate=async()=>{
  const profile=profiles.find(p=>p.id===(profileId||activeId));if(!instrument){setMessage('请选择标的');return;}
  const controller=new AbortController();pending.current?.abort();pending.current=controller;setBusy(true);setMessage('');setGenerationFailed(false);
  try{
   const result=await requestAiJson(buildApiUrl('/ai/portfolios/design'),{settings:profile?providerSettings(profile):undefined,goal:draft.goal,ticker:instrument.ticker,market:instrument.market,language},controller.signal);
   const raw=result as {proposal?:unknown}|null;
   const next=applyGeneratedStrategy(draft,instrument,raw?.proposal,language);
   if(pending.current===controller){useMandates.setState({draft:next});const saved=saveMandate();if(next.execution)saveBacktestPreference({id:next.id,ticker:instrument.ticker,period:'1y',environment:backtestEnvironment(next.execution)});setMessage(saved?'已生成并填入全部参数，已保存；可直接进入历史回测验证':'已填入参数，保存失败，请重试');requestAnimationFrame(()=>parameterSection.current?.scrollIntoView({block:'nearest',behavior:'smooth'}));}
  }catch(e){if(!controller.signal.aborted){setGenerationFailed(true);setMessage((e instanceof Error?e.message:'生成失败')+(execution?'。上一次参数已单独保留。':''));}}
  finally{if(pending.current===controller){pending.current=null;setBusy(false);}}
 };
 const template=(kind:StrategyKind)=>{const config=configForStrategy(execution??strategyDefaults,kind);if(kind==='custom')config.rules=execution?.rules??defaultCustomRules();editExecution(config,true);};
 const importReport=async(file:File)=>{try{
  if(entries.length>=20)throw new Error('最多 20 个策略，请先整理策略库');if(file.size>4_000_000)throw new Error('文件过大');const raw=JSON.parse(await file.text());let next:Mandate;
  if(raw&&typeof raw.goal==='string'){next=portableMandate(raw);if(entries.some(m=>m.id===next.id))next=copyMandate(next,crypto.randomUUID(),' 导入');}else{
   const parsed=parseStrategyLibrary(JSON.stringify(Array.isArray(raw)?raw:[raw]));if(!parsed.reports.length||parsed.damaged)throw new Error('策略文件无效');const s=parsed.reports[0].snapshot;if(s.instrument.market!=='CRYPTO')throw new Error('请选择USDT现货策略文件');
   next=withExecution({...defaultMandate,id:crypto.randomUUID(),name:s.name,instrument:s.instrument,goal:s.strategy?.goal??s.ai?.prompt??getStrategy(s.config.kind)!.entry,maxSingle:s.config.positionPct??100},s.config);
   saveBacktestPreference({id:next.id,ticker:s.instrument.ticker,period:s.period,environment:backtestEnvironment(s.config)});useStrategyWorkspace.setState({config:s.config,instrument:s.instrument,period:s.period});
  }
  if(next.instrument&&next.instrument.market!=='CRYPTO')throw new Error('请选择USDT现货策略文件');
  useMandates.setState({draft:next});if(saveMandate()){setPanel('design');setFilter('');setMessage('已导入');}
 }catch(e){setMessage(e instanceof Error?e.message:'导入失败');}finally{if(importInput.current)importInput.current.value='';}};
 let parameterError='';if(execution){try{validateStrategyConfig({...execution,positionPct:draft.maxSingle});if(execution.rules)validateStrategyRuleSemantics(execution.rules);}catch(e){parameterError=e instanceof Error?e.message:'请完善策略参数';}}
 const outdated=!!execution&&(draft.executionGoal!==draft.goal||draft.executionTicker!==instrument?.ticker);
 const createStrategy=()=>{setFilter('');pending.current?.abort();pending.current=null;setBusy(false);useMandates.setState({draft:{...defaultMandate,id:crypto.randomUUID(),name:'新策略',instrument:instrument??undefined}});setPanel('design');setMessage('');setGenerationFailed(false);};
 const exportStrategy=()=>{try{downloadFile(JSON.stringify(portableMandate(draft),null,2),(draft.instrument?.ticker??'strategy')+'-definition.json','application/json');setMessage('已导出');}catch(e){setMessage(e instanceof Error?e.message:'导出失败');}};
 const numeric=(key:keyof StrategyConfig,label:string,min:number,max:number,step=1)=><label key={key}>{label}<input disabled={busy} aria-label={label} type="number" min={min} max={max} step={step} value={typeof execution?.[key]==='number'&&Number.isFinite(execution[key])?execution[key]as number:''} onChange={e=>execution&&editExecution({...execution,[key]:e.target.valueAsNumber})}/></label>;
 const snap=liveQuote?.snapshot;
 const locale=getLocale();
 return <section className="strategy-workbench"><header className="desk-module-header"><div><h1>策略</h1><small className="desk-module-subtitle">AI 研究设计 → 历史回测 → 参数扫描 → 模拟部署</small></div><nav className="workbench-top-tabs" aria-label="策略研究流程"><button aria-pressed={panel==='design'} onClick={()=>setPanel('design')}><b>1</b> 策略设计</button><button aria-pressed={panel==='backtest'} disabled={busy} onClick={()=>setPanel('backtest')}><b>2</b> 历史回测{ready&&<i className="tab-ready-dot" aria-hidden="true"/>}</button><button aria-pressed={panel==='experiment'} disabled={busy} onClick={()=>setPanel('experiment')}><b>3</b> 参数实验</button></nav></header>
 {removed&&<div className="portfolio-undo" role="status"><span>已删除 {removed.name}</span><button disabled={busy} onClick={()=>{if(undoMandateRemoval()){setFilter('');setMessage('');}}}>撤销删除</button></div>}
 {panel!=='design'?<Suspense fallback={<p className="strategy-empty">加载中…</p>}><StrategyResearchView key={draft.id+':'+draft.instrument?.ticker} strategy={draft} mode={panel} onEdit={()=>setPanel('design')} onSwitchMode={setPanel} onDeploy={deploy} onApplyExperiment={applyExperimentConfig}/></Suspense>:<div className="workbench-grid"><aside className="workbench-library"><header><strong>我的策略</strong><span>{entries.length}/20</span></header><button className="workbench-create" disabled={busy||entries.length>=20} onClick={createStrategy}>+ 新建策略</button><input aria-label="查找策略" type="search" placeholder="筛选名称或币种" value={filter} onChange={e=>setFilter(e.target.value)}/><div className="workbench-strategy-list">{visible.map(m=><button key={m.id} className={m.id===draft.id?'workbench-current':''} aria-pressed={m.id===draft.id} disabled={busy} onClick={()=>{selectMandate(m);setMessage('');setGenerationFailed(false);}}><strong>{m.name}</strong><small>{m.instrument?.ticker??'未选标的'} · {m.execution?'V'+(m.revision??1):'待生成规则'}</small></button>)}{!visible.length&&<span className="workbench-list-empty">无匹配策略</span>}</div><input ref={importInput} type="file" accept="application/json,.json" hidden onChange={e=>{const file=e.target.files?.[0];if(file)void importReport(file);}}/><button disabled={busy} onClick={()=>importInput.current?.click()}>导入策略 JSON</button>{workspace.library.length>0&&<div className="workbench-research-strategies"><small>最近回测</small>{workspace.library.slice(0,4).map(r=><button key={r.snapshot.id} disabled={busy||entries.length>=20} onClick={()=>{setFilter('');const s=r.snapshot,next=withExecution({...defaultMandate,id:crypto.randomUUID(),name:s.name,instrument:s.instrument,goal:s.strategy?.goal??s.ai?.prompt??getStrategy(s.config.kind)!.entry,maxSingle:s.config.positionPct??100},s.config);useMandates.setState({draft:next});saveBacktestPreference({id:next.id,ticker:s.instrument.ticker,period:s.period,environment:backtestEnvironment(s.config)});useStrategyWorkspace.setState({config:s.config,instrument:s.instrument,period:s.period});}}>{r.snapshot.name}</button>)}</div>}<div className="workbench-starters"><small>经典模板</small>{starters.map(s=><button key={s.name} disabled={busy||!instrument||entries.length>=20} onClick={()=>{if(!instrument)return;setFilter('');const base={...defaultMandate,...s,id:crypto.randomUUID(),instrument},config=configForStrategy(strategyDefaults,s.kind as StrategyKind);if(s.name==='回撤优先')config.stopLossPct=5;useMandates.setState({draft:withExecution(base,config)});}}>{s.name}</button>)}</div></aside>
 <div className="workbench-editor"><div className="workbench-editor-toolbar"><div className="workbench-editor-heading"><input aria-label="策略名称" maxLength={80} value={draft.name} disabled={busy} onChange={e=>update({name:e.target.value})}/><small className={`workbench-state-pill${ready?' is-ready':parameterError||outdated?' is-warn':''}`}>{busy?'生成中':dirty?'未保存':'已保存'} · {ready?'V'+(draft.revision??1)+' 可执行':parameterError?'参数待修正':execution?'目标已改待同步':'待生成规则'}</small></div><div className="workbench-edit-actions" aria-label="策略操作"><button disabled={busy||!!parameterError} onClick={()=>{if(persist())setMessage('已保存');}}>保存</button><button disabled={busy||!!parameterError||entries.length>=20} onClick={()=>{if(duplicateMandate()){setFilter('');setMessage('');}}}>复制</button><button disabled={busy||!!parameterError} onClick={exportStrategy}>导出</button><button className="danger-action" disabled={busy} onClick={()=>{if(removeMandate()){setFilter('');setMessage('');}}}>删除</button></div></div>
 <section className="workbench-goal">
  <header>
   <div className="workbench-goal-title"><h2>策略目标</h2>{instrument&&liveQuote&&liveQuote.price>0&&<div className="workbench-live-ref" aria-label="实时价格参考"><b>{formatTradingPrice(instrument.ticker,liveQuote.price,locale)}</b><span className={changeTone(liveQuote.changePercent)}>{liveQuote.changePercent>=0?'+':''}{liveQuote.changePercent.toFixed(2)}%</span>{snap?.high_price&&snap?.low_price?<small>24h {formatTradingPrice(instrument.ticker,snap.low_price,locale)} – {formatTradingPrice(instrument.ticker,snap.high_price,locale)}</small>:null}</div>}</div>
   <div className="workbench-stock"><select aria-label="策略标的" disabled={busy} value={instrument?.ticker??''} onChange={e=>{const s=instruments.find(s=>s.ticker===e.target.value);if(s)choose(s);}}><option value="" disabled>选择交易对</option>{instruments.map(s=><option key={s.ticker} value={s.ticker}>{s.ticker} · {s.name}</option>)}</select><details><summary>搜索币种</summary><div className="workbench-stock-search"><input aria-label="搜索策略标的" value={query} placeholder="输入代码或名称，如 SOL" onChange={e=>setQuery(e.target.value)}/>{search.results.map(s=><button key={s.ticker} onClick={e=>{choose({...s,market});e.currentTarget.closest('details')?.removeAttribute('open');}}>{s.ticker} · {s.name}</button>)}</div></details></div>
  </header>
  <div className="workbench-prompt-presets" aria-label="快捷研究意图模板">
   <span>快捷思路</span>
   {researchPromptPresets.map(preset=><button key={preset.id} type="button" disabled={busy||!instrument} title={preset.hint} onClick={()=>{if(!instrument)return;update({goal:preset.goal(instrument.ticker,liveQuote?.price),...(draft.name==='新策略'?{name:`${instrument.ticker.replace(/USDT$/,'')} ${preset.label}`}:{})});}}>{preset.label}</button>)}
  </div>
  <textarea aria-label="动态策略目标" rows={4} maxLength={16000} disabled={busy} placeholder="描述入场条件、离场逻辑、止损与仓位要求；支持自然语言，也支持直接指明目标波动率或分批建仓规则…" value={draft.goal} onChange={e=>update({goal:e.target.value})}/>
  <footer>
   <select aria-label="策略接口" value={profileId||activeId} disabled={busy} onChange={e=>setProfile(e.target.value)}><option value="">{profiles.length?'选择 AI 接口':'未配置 AI（支持分批直解析，其他需先配置）'}</option>{profiles.map(p=><option key={p.id} value={p.id}>{p.name} · {p.model}</option>)}</select>
   <button onClick={onSettings}>{chosenProfile?'接口设置':'去配置 AI'}</button>
   <button className="primary" disabled={busy||!draft.goal.trim()} onClick={()=>void generate()}>{busy?'AI 生成并校验中…':'AI 生成并填入参数'}</button>
   {busy&&<button onClick={()=>{pending.current?.abort();pending.current=null;setBusy(false);}}>取消</button>}
  </footer>
 </section>
 {draft.sourceGoal&&draft.sourceGoal!==draft.goal&&<details className="strategy-original-goal"><summary>原始输入目标</summary><pre>{draft.sourceGoal}</pre><button type="button" disabled={busy} onClick={()=>update({goal:draft.sourceGoal!})}>恢复原始输入到编辑框</button></details>}
 {capabilityIssues.length>0&&<section className="strategy-capability-issues" aria-label="目标执行能力"><strong>目标包含额外执行条件</strong><ul>{capabilityIssues.map(issue=><li key={issue}>{issue}</li>)}</ul><p>生成时会核对这些条件，并保留原始目标。</p></section>}
 {(error||message)&&<p className="strategy-notice" role="status">{error||message}</p>}
 {outdated&&<p className="strategy-error" role="status">目标或标的已修改，请重新生成或同步执行参数后再回测/部署。</p>}
 {(outdated||generationFailed)&&execution&&<details className="strategy-previous-parameters"><summary>上一次的策略参数 · V{draft.revision??1}</summary><StrategyDetails config={execution}/></details>}
 <div hidden={Boolean((outdated||generationFailed)&&execution)}><section ref={parameterSection} className="design-execution"><header><h3>策略参数</h3>{generationFailed&&<span className="strategy-error">生成未完成 · 原有参数</span>}<label className="design-template-label">规则类型<select aria-label="规则模板" disabled={busy} value={execution?.kind??''} onChange={e=>template(e.target.value as StrategyKind)}><option value="" disabled>待生成或选择模板</option><option value="custom">{execution?.plan?'分批量价计划':execution?.allocation?'目标波动率策略':'自定义买卖规则'}</option>{strategyGroups.map(group=><optgroup key={group} label={group}>{strategyCatalog.filter(s=>s.group===group).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>)}</select></label></header>{draft.summary&&<p className="design-summary">{draft.summary}</p>}{!execution&&<p className="strategy-definition-empty">点击上方「AI 生成并填入参数」，或在右上角直接选择经典规则模板手动配置。</p>}<fieldset className="design-rule-fields" disabled={busy}>{execution?.plan?<StagedPlanEditor market={instrument?.market} value={execution.plan} onChange={plan=>{if(!instrument)return;const config={...execution,plan,positionPct:plan.maxPositionPct,stopLossPct:plan.stopLossPct};const next=editStrategyExecution({...draft,maxSingle:plan.maxPositionPct,maxGross:plan.maxPositionPct,news:plan.includeNews},instrument,config,false,language);useMandates.setState({draft:next,error:''});setMessage('');}}/>:execution?.kind==='custom'&&execution.rules?<><StrategyRuleEditor value={execution.rules} onChange={rules=>editExecution({...execution,rules})}/><StrategyAllocationEditor config={{...execution,positionPct:draft.maxSingle}} onChange={editExecution} onPositionChange={maxSingle=>update({maxSingle})}/></>:execution&&definition?<div className="design-rule-parameters">{definition.parameters.map(p=>numeric(p.key,p.label,p.min,p.max,p.step))}</div>:null}{execution?.kind==='adaptive'&&<div className="design-rule-parameters">{(Object.entries(regimeNames)as[Regime,string][]).map(([key,name])=><label key={key}>{name}<select aria-label={name+'策略'} value={execution.regimeMethods?.[key]??defaultRegimeMethods[key]} onChange={e=>editExecution({...execution,regimeMethods:{...defaultRegimeMethods,...execution.regimeMethods,[key]:e.target.value as RegimeMethod}})}><option value="cash">现金</option>{execution.rules&&<option value="custom">AI 规则</option>}{strategyCatalog.filter(s=>s.id!=='adaptive').map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>)}</div>}</fieldset>{parameterError&&<p className="strategy-error" role="status">{parameterError}</p>}</section>
 {!execution?.plan&&<div className="workbench-policy-grid"><section><header><h3>仓位与退出</h3></header><div className="workbench-risk-fields">{!execution?.allocation&&<label>资金比例上限（%）<input disabled={busy} aria-label="资金比例上限（%）" type="number" min={1} max={100} value={Number.isFinite(draft.maxSingle)?draft.maxSingle:''} onChange={e=>update({maxSingle:e.target.valueAsNumber})}/></label>}{execution&&<>{numeric('stopLossPct','收盘止损（%）',0,100,.1)}{numeric('takeProfitPct','收盘止盈（%）',0,1000,.1)}</>}</div></section><section><header><h3>执行节奏</h3></header>{execution?.allocation?<p>每日00:00 UTC · 按完整日K计算目标仓位</p>:execution?<><p>日线规则：每日一次，使用上一根完整日K。</p><details className="strategy-ai-settings"><summary>AI动态模式设置</summary><><label>复核间隔<select disabled={busy} aria-label="策略复核间隔" value={draft.reviewMinutes} onChange={e=>update({reviewMinutes:Number(e.target.value)})}>{[1,5,15,30].map(n=><option key={n} value={n}>{n} 分钟</option>)}</select></label><label className="portfolio-check"><input disabled={busy} type="checkbox" checked={draft.news} onChange={e=>update({news:e.target.checked})}/>跟踪新闻</label></></details></>:<><label>复核间隔<select disabled={busy} aria-label="策略复核间隔" value={draft.reviewMinutes} onChange={e=>update({reviewMinutes:Number(e.target.value)})}>{[1,5,15,30].map(n=><option key={n} value={n}>{n} 分钟</option>)}</select></label><label className="portfolio-check"><input disabled={busy} type="checkbox" checked={draft.news} onChange={e=>update({news:e.target.checked})}/>跟踪新闻</label></>}</section></div>}
 </div>
 <footer className="workbench-editor-footer">
  <span className="workbench-footer-hint">{ready?'规则已就绪：建议先运行历史回测或参数扫描验证，再部署到模拟账户。':'完成策略规则生成或选择模板后即可回测与部署。'}</span>
  <div>
   <button disabled={busy||!ready} onClick={()=>setPanel('experiment')}>参数实验</button>
   <button className={ready?'primary':''} disabled={busy||!ready} onClick={()=>setPanel('backtest')}>进入历史回测 →</button>
   <button disabled={busy||!ready} onClick={deploy}>部署到模拟</button>
  </div>
 </footer></div></div>}
 </section>;
}
