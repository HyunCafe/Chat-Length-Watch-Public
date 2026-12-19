'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{worker}=require('./worker-entry.cjs'),C=require('../core.js');
const obs=(id,t=100)=>({id:C.fingerprint('user',id),tokens:t,role:'user'});
test('single writer unions simultaneous same-chat tabs',async()=>{
 const w=worker(),g=await w.send({type:'get',id:'aaaaaaaa'}),base={type:'merge',id:'aaaaaaaa',epoch:g.epoch,revision:g.record.revision};
 await Promise.all([w.send({...base,observations:[obs('a'),obs('b')]}),w.send({...base,observations:[obs('b'),obs('c')]})]);
 const r=await w.send({type:'get',id:'aaaaaaaa'});assert.equal(r.record.tokens,300);
 const before=w.writes();await w.send({...base,observations:[obs('a')]});assert.equal(w.writes(),before);
});
test('reset and clear reject late writes and preserve settings',async()=>{
 const w=worker(),g=await w.send({type:'get',id:'aaaaaaaa'}),base={id:'aaaaaaaa',epoch:g.epoch,revision:g.record.revision};
 await w.send({...base,type:'merge',observations:[obs('a')]});
 await w.send({...base,type:'reset'});const late=await w.send({...base,type:'merge',observations:[obs('b')]});assert.equal(late.stale,true);assert.equal(late.record.tokens,0);
 await w.send({type:'settings',patch:{turnBudget:200}});const clear=await w.send({type:'clear',epoch:g.epoch});assert.notEqual(clear.epoch,g.epoch);
 assert.equal((await w.send({...base,type:'merge',observations:[obs('b')]})).stale,true);assert.equal((await w.send({type:'get',id:'aaaaaaaa'})).settings.turnBudget,200);
});
test('SPA route change uses current tab URL, not stale document sender.url',async()=>{
 const w=worker();
 const sender={id:'test-extension',frameId:0,origin:'https://chatgpt.com',
   tab:{id:1,url:'https://chatgpt.com/c/bbbbbbbb'},
   url:'https://chatgpt.com/c/aaaaaaaa'};
 const b=await w.send({type:'get',id:'bbbbbbbb'},sender);
 assert.equal(b.ok,true,'same-document navigation must not require F5');
 const saved=await w.send({type:'merge',id:'bbbbbbbb',epoch:b.epoch,revision:b.record.revision,
   observations:[obs('bb')]},sender);
 assert.equal(saved.ok,true);
 assert.equal(saved.record.tokens,100);
 assert.equal((await w.send({type:'get',id:'aaaaaaaa'},sender)).ok,false,
   'old document route must not authorize writes for the previous conversation');
 // Navigate back and verify that B did not contaminate A.
 sender.tab.url='https://chatgpt.com/c/aaaaaaaa';
 const a=await w.send({type:'get',id:'aaaaaaaa'},sender);
 assert.equal(a.ok,true);assert.equal(a.record.tokens,0);
 sender.tab.url='https://chatgpt.com/c/bbbbbbbb';
 assert.equal((await w.send({type:'get',id:'bbbbbbbb'},sender)).record.tokens,100);
});
test('SPA routes work without tab.url if the isolated content script reports its current pagePath',async()=>{
 const w=worker();
 const sender={id:'test-extension',frameId:0,origin:'https://chatgpt.com',
   tab:{id:1},url:'https://chatgpt.com/c/aaaaaaaa'};
 const b=await w.send({type:'get',id:'bbbbbbbb',pagePath:'/c/bbbbbbbb'},sender);
 assert.equal(b.ok,true,'fallback route must work without Brave tab URL access');
 assert.equal((await w.send({type:'get',id:'aaaaaaaa',pagePath:'/c/bbbbbbbb'},sender)).ok,false);
 assert.equal((await w.send({type:'get',id:'bbbbbbbb',pagePath:'/c/cccccccc'},sender)).ok,false);
 assert.equal((await w.send({type:'get',id:'bbbbbbbb'},sender)).ok,false,'no path means old route only');
});
test('SPA route check rejects forged route and foreign browser origins',async()=>{
 const w=worker();
 const base={id:'test-extension',frameId:0,origin:'https://chatgpt.com',
   url:'https://chatgpt.com/c/aaaaaaaa',tab:{id:1,url:'https://chatgpt.com/c/bbbbbbbb'}};
 for(const altered of [
   {...base,origin:'https://evil.example'},
   {...base,tab:{id:1,url:'https://evil.example/c/bbbbbbbb'}},
   {...base,frameId:1},
   {...base,id:'other-extension'}
 ])assert.equal((await w.send({type:'get',id:'bbbbbbbb'},altered)).ok,false);
 assert.equal((await w.send({type:'get',id:'cccccccc'},base)).ok,false);
});
test('reject origin, frame, extension and route mismatch',async()=>{
 const w=worker(),s={id:'test-extension',frameId:0,tab:{},url:'https://chatgpt.com/c/aaaaaaaa'};
 for(const patch of [{url:'https://evil.example/c/aaaaaaaa'},{frameId:1},{id:'other'},{url:'https://chatgpt.com/c/bbbbbbbb'}])assert.equal((await w.send({type:'get',id:'aaaaaaaa'},{...s,...patch})).ok,false);
});
test('migration quarantines legacy overlap instead of trusting a capped ledger',async()=>{
 const w=worker({chm_state_v3:{settings:{turnBudget:220},chats:{aaaaaaaa:{tokens:1000,messages:10,userTurns:5,ledgerCapped:true,ledger:[[C.fingerprint('user','a'),100,1]]}}}});
 const g=await w.send({type:'get',id:'aaaaaaaa'});assert.equal(g.record.tokens,1000);assert.equal(g.record.legacy,true);assert.equal(g.record.ledger.length,0);assert.equal(g.settings.turnBudget,220);assert.ok(!w.db().chm_state_v3);
});
test('worker restart retains opaque-ID union',async()=>{
 let w=worker(),g=await w.send({type:'get',id:'aaaaaaaa'});await w.send({type:'merge',id:'aaaaaaaa',epoch:g.epoch,revision:g.record.revision,observations:[obs('a')]});
 w=worker(w.db());g=await w.send({type:'get',id:'aaaaaaaa'});const r=await w.send({type:'merge',id:'aaaaaaaa',epoch:g.epoch,revision:g.record.revision,observations:[obs('a'),obs('b')]});assert.equal(r.record.tokens,200);
});
test('missing tab.url: SPA fallback writes and resets only the validated current conversation',async()=>{
 const w=worker();
 const sender={id:'test-extension',frameId:0,origin:'https://chatgpt.com',tab:{id:1},url:'https://chatgpt.com/c/aaaaaaaa'};
 const a=await w.send({type:'get',id:'aaaaaaaa',pagePath:'/c/aaaaaaaa'},sender);
 await w.send({type:'merge',id:'aaaaaaaa',pagePath:'/c/aaaaaaaa',epoch:a.epoch,revision:a.record.revision,observations:[obs('a',25)]},sender);
 const b=await w.send({type:'get',id:'bbbbbbbb',pagePath:'/g/project/c/bbbbbbbb'},sender);
 assert.equal(b.record.tokens,0,'B must not inherit A');
 await w.send({type:'merge',id:'bbbbbbbb',pagePath:'/g/project/c/bbbbbbbb',epoch:b.epoch,revision:b.record.revision,observations:[obs('b',80)]},sender);
 assert.equal(w.db().chm4_chat_aaaaaaaa.tokens,25);
 assert.equal(w.db().chm4_chat_bbbbbbbb.tokens,80);
 await w.send({type:'reset',id:'bbbbbbbb',pagePath:'/c/bbbbbbbb',epoch:b.epoch,revision:b.record.revision},sender);
 assert.equal(w.db().chm4_chat_aaaaaaaa.tokens,25);
 assert.equal(w.db().chm4_chat_bbbbbbbb.tokens,0);
});
test('missing tab.url: home-origin document stores first saved conversation under its own ID',async()=>{
 const w=worker(),sender={id:'test-extension',frameId:0,tab:{id:1},url:'https://chatgpt.com/'};
 const g=await w.send({type:'get',id:'cccccccc',pagePath:'/c/cccccccc'},sender);
 await w.send({type:'merge',id:'cccccccc',pagePath:'/c/cccccccc',epoch:g.epoch,revision:g.record.revision,observations:[obs('c',45)]},sender);
 assert.equal(w.db().chm4_chat_cccccccc?.tokens,45);
 assert.equal(w.db().chm4_chat_null,undefined);
});

// Regression for the 0.5.7 storage-pruning defect: enough retained ledgers to
// cross the old 7-MiB pruning trigger must not silently erase other chats.
test('storage pressure preserves all existing chat records and their hashed-ID ledgers',async()=>{
 const seed={chm4_meta:{epoch:'test-epoch'},chm4_settings:C.DEFAULTS};
 for(let chat=0;chat<96;chat++){
   const id='d'+chat.toString(16).padStart(7,'0');
   seed['chm4_chat_'+id]={tokens:3000,userTurns:10,messages:3800,revision:'r',
     updatedAt:chat,ledger:Array.from({length:3800},(_,n)=>[
       chat.toString(16).padStart(4,'0')+n.toString(16).padStart(12,'0'),1,0])};
 }
 assert.ok(JSON.stringify(seed).length>7*1024*1024);
 const initialKeys=Object.keys(seed).filter(k=>k.startsWith('chm4_chat_'));
 const w=worker(seed),id='eeeeeeee',sender={id:'test-extension',frameId:0,tab:{id:1},url:'https://chatgpt.com/c/eeeeeeee'};
 const get=await w.send({type:'get',id},sender);
 const saved=await w.send({type:'merge',id,epoch:get.epoch,revision:get.record.revision,observations:[obs('new')]},sender);
 assert.equal(saved.ok,true);
 const db=w.db();
 for(const key of initialKeys){
   assert.ok(Object.hasOwn(db,key),`previously recorded chat ${key} must survive`);
   assert.equal(db[key].ledger.length,3800,`deduplication data for ${key} must survive`);
 }
 assert.equal(db.chm4_chat_eeeeeeee.tokens,100);
});

test('quota-rejected write reports storage quota without destroying or rewriting saved readings',async()=>{
 const seed={chm4_meta:{epoch:'fixed'},chm4_settings:C.DEFAULTS,
   chm4_chat_aaaaaaaa:{tokens:150,userTurns:1,messages:1,updatedAt:100,
     revision:'r1',ledger:[[C.fingerprint('user','one'),150,1]]}};
 const maxBytes=JSON.stringify(seed).length+15;
 const w=worker(seed,{maxBytes}),before=structuredClone(w.db());
 const response=await w.send({type:'get',id:'aaaaaaaa'});
 const attempted=await w.send({type:'merge',id:'aaaaaaaa',epoch:response.epoch,revision:response.record.revision,
   observations:[obs('two',99)]});
 assert.equal(attempted.ok,false);
 assert.equal(attempted.error,'storage_quota');
 assert.deepEqual(w.db(),before,'failed save must not alter other records or deduplication IDs');
 assert.equal((await w.send({type:'get',id:'aaaaaaaa'})).record.tokens,150);
});

// Capacity is measured read-only and cached so seven active tabs do not
// trigger a full storage measurement on every merged text update.
test('get returns bounded, read-only local storage capacity and reuses cached sample',async()=>{
 const w=worker({}, {quotaBytes:1000,reportedBytes:875});
 const before=w.writes();
 const first=await w.send({type:'get',id:'aaaaaaaa'});
 assert.equal(first.storageInfo.usedBytes,875);
 assert.equal(Object.hasOwn(first.storageInfo,'quotaBytes'),false);
 assert.ok(first.storageInfo.checkedAt>0);
 assert.equal(w.usageChecks(),1);
 await w.send({type:'get',id:'aaaaaaaa'});
 assert.equal(w.usageChecks(),1,'repeated requests must reuse capacity sample');
 assert.equal(w.writes(),before+1,'only normal initial metadata initialization may write');
});
test('storage capacity lookup failure does not block reading or saving observations',async()=>{
 const w=worker({}, {failUsage:true});
 const get=await w.send({type:'get',id:'aaaaaaaa'});
 assert.equal(get.ok,true);
 assert.equal(get.storageInfo,null);
 const result=await w.send({type:'merge',id:'aaaaaaaa',epoch:get.epoch,
   revision:get.record.revision,observations:[obs('safe')]});
 assert.equal(result.ok,true);
 assert.equal(result.record.tokens,100);
});

test('initialized worker wakes without loading every saved conversation',async()=>{
 const w=worker({chm4_meta:{epoch:'existing'},chm4_chat_aaaaaaaa:{tokens:123,revision:'r'}},{forbidFullRead:true});
 const g=await w.send({type:'get',id:'aaaaaaaa'});assert.equal(g.ok,true);assert.equal(g.record.tokens,123);assert.equal(w.writes(),0);
});

// Prospective research is a separate opt-in data layer; no new live warning logic.
const optionsSender={id:'test-extension',url:'chrome-extension://test-extension/options.html'};
test('prospective research is off by default and creates no additional storage keys',async()=>{
 const w=worker(),g=await w.send({type:'get',id:'aaaaaaaa'});
 const result=await w.send({type:'merge',id:'aaaaaaaa',epoch:g.epoch,revision:g.record.revision,observations:[obs('aa',55)]});
 assert.equal(result.ok,true);assert.equal(result.record.tokens,55);
 assert.equal(Object.keys(w.db()).filter(k=>k.startsWith('clw_research_case_')).length,0);
 assert.deepEqual((await w.send({type:'research-config'},optionsSender)).config,{enabled:false});
});
test('opt-in samples at per-turn boundaries, not at every streamed response',async()=>{
 const w=worker();await w.send({type:'research-enable',enabled:true},optionsSender);
 let g=await w.send({type:'get',id:'aaaaaaaa'});
 const sendMerge=async observation=>{
  const v=await w.send({type:'merge',id:'aaaaaaaa',epoch:g.epoch,revision:g.record.revision,observations:[observation]});
  assert.equal(v.ok,true);g=v;
 };
 const user=id=>({id:C.fingerprint('user',id),tokens:40,role:'user'});
 const assistant=t=>({id:C.fingerprint('assistant','answer'),tokens:t,role:'assistant'});
 await sendMerge(user('1'));
 const key='clw_research_case_v1_aaaaaaaa';assert.equal(w.db()[key].samples.length,1);
 await sendMerge(assistant(200));
 assert.equal(w.db()[key].samples[0].t,40,'same-turn streaming is not saved per chunk');
 await sendMerge(assistant(400));
 assert.equal(w.db()[key].samples[0].t,40);
 await sendMerge(user('2'));
 assert.equal(w.db()[key].samples.length,2);
 assert.equal(w.db()[key].samples[0].t,440,'prior turn is finished from the primary ledger');
 assert.equal(w.db()[key].samples[1].u,2);
 const report=await w.send({type:'research-export'},optionsSender);
 assert.equal(report.ok,true);assert.equal(report.report.cases.length,1);
 assert.equal(report.report.cases[0].samples.at(-1).estimatedVisibleTokens,480);
 assert.equal(JSON.stringify(report.report).includes('aaaaaaaa'),false,'no platform IDs or stored message hashes in research report');
});
test('research marks require options origin and enablement; historical labels stay local',async()=>{
 const w=worker(),g=await w.send({type:'get',id:'aaaaaaaa'});
 await w.send({type:'research-enable',enabled:true},optionsSender);
 await w.send({type:'merge',id:'aaaaaaaa',epoch:g.epoch,revision:g.record.revision,observations:[obs('turn',90)]});
 const cases=(await w.send({type:'research-list'},optionsSender)).cases;
 assert.equal(cases.length,1);const caseId=cases[0].caseId;
 assert.equal((await w.send({type:'research-mark',caseId,code:'C'},optionsSender)).ok,true);
 const report=(await w.send({type:'research-export'},optionsSender)).report;
 assert.equal(report.cases[0].outcome.code,'C');
 assert.equal((await w.send({type:'research-mark',caseId,code:'M'})).ok,false,'ChatGPT content script cannot mark');
 await w.send({type:'research-enable',enabled:false},optionsSender);
 assert.equal((await w.send({type:'research-mark',caseId,code:'M'},optionsSender)).error,'research_disabled');
});
test('research clear is research-only and protected by explicit confirmation',async()=>{
 const w=worker(),g=await w.send({type:'get',id:'aaaaaaaa'});
 await w.send({type:'research-enable',enabled:true},optionsSender);
 await w.send({type:'merge',id:'aaaaaaaa',epoch:g.epoch,revision:g.record.revision,observations:[obs('turn',90)]});
 assert.equal((await w.send({type:'research-clear'},optionsSender)).error,'confirmation_required');
 assert.equal((await w.send({type:'research-clear',confirm:'DELETE RESEARCH'},optionsSender)).count,1);
 assert.equal(w.db().chm4_chat_aaaaaaaa.tokens,90);
 assert.equal((await w.send({type:'research-list'},optionsSender)).cases.length,0);
});
test('reset one chat removes its research case while preserving other tracked chats',async()=>{
 const w=worker();await w.send({type:'research-enable',enabled:true},optionsSender);
 let a=await w.send({type:'get',id:'aaaaaaaa'});
 await w.send({type:'merge',id:'aaaaaaaa',epoch:a.epoch,revision:a.record.revision,observations:[obs('a')]});
 a=await w.send({type:'get',id:'aaaaaaaa'});
 await w.send({type:'reset',id:'aaaaaaaa',epoch:a.epoch,revision:a.record.revision});
 assert.equal((await w.send({type:'research-list'},optionsSender)).cases.length,0);
});

test('bulk sidebar title sync labels existing research cases without visiting their routes or changing normal records',async()=>{
 const w=worker();await w.send({type:'research-enable',enabled:true},optionsSender);
 for(const id of ['aaaaaaaa','bbbbbbbb']){
   const sender={id:'test-extension',frameId:0,tab:{id:1,url:'https://chatgpt.com/c/'+id},url:'https://chatgpt.com/c/'+id};
   const g=await w.send({type:'get',id},sender);await w.send({type:'merge',id,epoch:g.epoch,revision:g.record.revision,observations:[obs(id,123)]},sender);
 }
 const before=w.db();const m={type:'research-title-sync',labels:[{id:'aaaaaaaa',code:'C'},{id:'bbbbbbbb',code:'M'},{id:'cccccccc',code:'C'}],inspected:3,limited:false};
 const r=await w.send(m);assert.equal(r.ok,true);assert.equal(r.updated,2);assert.equal(r.matched,2);
 const after=w.db();assert.deepEqual(after.chm4_chat_aaaaaaaa,before.chm4_chat_aaaaaaaa);assert.deepEqual(after.chm4_chat_bbbbbbbb,before.chm4_chat_bbbbbbbb);assert.equal(after.clw_research_case_v1_cccccccc,undefined);
 const writes=w.writes();assert.equal((await w.send(m)).updated,0);assert.equal(w.writes(),writes);
 const report=(await w.send({type:'research-export'},optionsSender)).report;
 assert.equal(report.cases.length,2);assert.deepEqual(Array.from(report.cases,x=>x.outcome.code).sort(),['C','M']);assert.ok(report.cases.every(x=>x.outcome.source==='title'&&!x.outcome.attestedByUser));assert.doesNotMatch(JSON.stringify(report),/aaaaaaaa|bbbbbbbb|cccccccc/);
 const caseId=report.cases.find(x=>x.outcome.code==='C').caseId;await w.send({type:'research-mark',caseId,code:'ongoing'},optionsSender);assert.equal((await w.send(m)).updated,0);
});
test('title sync rejects foreign or non-top-frame senders, malformed payloads and disabled recording',async()=>{
 const w=worker();const m={type:'research-title-sync',labels:[{id:'aaaaaaaa',code:'C'}],inspected:1,limited:false};
 assert.equal((await w.send(m)).ok,false);await w.send({type:'research-enable',enabled:true},optionsSender);
 for(const sender of [{id:'other',frameId:0,tab:{},url:'https://chatgpt.com/'},{id:'test-extension',frameId:1,tab:{},url:'https://chatgpt.com/'},{id:'test-extension',frameId:0,tab:{},url:'https://evil.example/'}])assert.equal((await w.send(m,sender)).ok,false);
 for(const labels of [[{id:'aaaaaaaa',code:'X'}],[{id:'aaaaaaaa',code:'C',title:'private'}],[{id:'aaaaaaaa',code:'C'},{id:'aaaaaaaa',code:'M'}]])assert.equal((await w.send({...m,labels})).ok,false);
 assert.equal((await w.send(m)).matched,0);assert.equal(Object.keys(w.db()).filter(k=>k.startsWith('clw_research_case_')).length,0);
});

test('research storage failure does not fail or roll back a primary observation',async()=>{
 const options={failResearchWrite:true},w=worker({},options);
 await w.send({type:'research-enable',enabled:true},optionsSender);
 const g=await w.send({type:'get',id:'aaaaaaaa'}),base={type:'merge',id:'aaaaaaaa',epoch:g.epoch,revision:g.record.revision};
 const first=await w.send({...base,observations:[obs('first',80)]});
 assert.equal(first.ok,true);assert.equal(first.record.tokens,80);
 assert.equal(w.db().chm4_chat_aaaaaaaa.tokens,80);
 assert.equal(w.db().clw_research_case_v1_aaaaaaaa,undefined);
 assert.equal((await w.send({type:'research-list'},optionsSender)).issue,'sample_write_failed');
 options.failResearchWrite=false;
 const next=await w.send({...base,observations:[obs('second',20)]});
 assert.equal(next.ok,true);assert.equal(next.record.tokens,100);
 const report=(await w.send({type:'research-export'},optionsSender)).report;
 assert.equal(report.cases.length,1);assert.equal(report.cases[0].startedFromExistingHistory,true);
 assert.equal(report.cases[0].samples.at(-1).estimatedVisibleTokens,100);
});

test('title recovery and manual overrides share the primary writer queue, including after restart',async()=>{
 const w=worker();await w.send({type:'research-enable',enabled:true},optionsSender);
 const g=await w.send({type:'get',id:'aaaaaaaa'});
 await w.send({type:'merge',id:'aaaaaaaa',epoch:g.epoch,revision:g.record.revision,observations:[obs('first',80)]});
 const caseId=w.db().clw_research_case_v1_aaaaaaaa.caseId;
 const title={type:'research-title-sync',labels:[{id:'aaaaaaaa',code:'C'}],inspected:1,limited:false};
 const [auto,manual]=await Promise.all([w.send(title),w.send({type:'research-mark',caseId,code:'M'},optionsSender)]);
 assert.equal(auto.updated,1);assert.equal(manual.outcome,'M');
 const seed=structuredClone(w.db()),restarted=worker(seed);
 assert.equal((await restarted.send(title)).updated,0);
 const report=(await restarted.send({type:'research-export'},optionsSender)).report;
 assert.equal(report.cases[0].outcome.code,'M');assert.equal(report.cases[0].outcome.source,'manual');
 assert.equal(report.cases[0].caseId,caseId);assert.equal(report.cases[0].outcome.t,80);
 assert.deepEqual(restarted.db(),seed,'read-only export and ignored title must preserve the persisted data');
});

test('existing research records are readable without migrating or writing them',async()=>{
 const researchKey='clw_research_case_v1_aaaaaaaa';
 const seed={chm4_meta:{epoch:'existing'},clw_research_config_v1:{enabled:true},
   chm4_chat_aaaaaaaa:{tokens:300,userTurns:2,messages:4},
   [researchKey]:{schema:1,caseId:'12345678-1234-4234-9234-123456789abc',epoch:'existing',
     startedFromExistingHistory:false,truncated:false,lastSeenHour:42,
     samples:[{u:1,t:100,hour:40,jump:false},{u:2,t:200,hour:42,jump:false}],
     outcome:{code:'C',u:2,t:250,hour:42,attestedByUser:false,source:'title',endpointTiming:'label-observation'}}};
 const w=worker(seed);
 const r=(await w.send({type:'research-export'},optionsSender)).report;
 assert.equal(r.cases.length,1);assert.equal(r.cases[0].caseId,seed[researchKey].caseId);
 assert.deepEqual(r.cases[0].samples.map(s=>[s.userTurns,s.estimatedVisibleTokens]),[[1,100],[2,300]]);
 assert.equal(r.cases[0].outcome.t,250);assert.equal(r.cases[0].outcome.observedGrowthAfterLabel,true);
 assert.equal(w.writes(),0);assert.deepEqual(w.db(),seed);
});


test('worker merge normalizes its saved ledger once, preserves the previous record and avoids unchanged writes',async()=>{
 const w=worker({}, {measureLedger:true});
 await w.send({type:'research-enable',enabled:true},optionsSender);
 const g=await w.send({type:'get',id:'aaaaaaaa'}),base={type:'merge',id:'aaaaaaaa',epoch:g.epoch,revision:g.record.revision};
 await w.send({...base,observations:[obs('one',100)]});
 await w.send({...base,observations:[obs('one',150)]});
 const start=w.ledgerValidations();
 const next=await w.send({...base,observations:[obs('two',200)]});
 assert.equal(next.record.tokens,350);assert.equal(next.record.userTurns,2);
 assert.equal(w.ledgerValidations()-start,1,'worker should reuse its normalized pre-merge record and ledger');
 const report=(await w.send({type:'research-export'},optionsSender)).report;
 assert.deepEqual(report.cases[0].samples.map(s=>[s.userTurns,s.estimatedVisibleTokens]),[[1,150],[2,350]],'previous turn must retain completed counts');
 const writes=w.writes(),before=w.ledgerValidations();
 await w.send({...base,observations:[obs('two',200)]});
 assert.equal(w.writes(),writes,'duplicate merge must remain read-only');
 assert.equal(w.ledgerValidations()-before,1);
});

test('truncated research records only one update per later user turn',async()=>{
 const samples=Array.from({length:512},(_,i)=>({u:i+1,t:i+1,hour:1,jump:false}));
 const key='clw_research_case_v1_aaaaaaaa';
 const w=worker({chm4_meta:{epoch:'epoch'},chm4_chat_aaaaaaaa:{userTurns:512,tokens:512},
   clw_research_config_v1:{enabled:true},[key]:{epoch:'epoch',caseId:'12345678-1234-4234-9234-123456789abc',samples}});
 const merge=(u,t)=>w.send({type:'merge',id:'aaaaaaaa',epoch:'epoch',revision:'',snapshot:{userTurns:u,tokens:t,messages:u}});
 await merge(513,520);
 assert.equal(w.db()[key].truncated,true);
 const before=w.writes();
 await merge(513,530);
 assert.equal(w.writes()-before,1,'only the primary ledger should be written during streaming');
 await merge(514,540);
 assert.equal(w.db()[key].lastTokens,540);
 assert.equal(w.db()[key].samples.length,512);
});

test('review: capped research metadata retries after transient failure',async()=>{
 const samples=Array.from({length:512},(_,i)=>({u:i+1,t:i+1,hour:1,jump:false}));
 const key='clw_research_case_v1_aaaaaaaa';
 const options={};
 const w=worker({chm4_meta:{epoch:'epoch'},chm4_chat_aaaaaaaa:{userTurns:513,tokens:520},clw_research_config_v1:{enabled:true},[key]:{epoch:'epoch',caseId:'12345678-1234-4234-9234-123456789abc',samples,truncated:true,lastTokens:520}},options);
 const merge=(u,t)=>w.send({type:'merge',id:'aaaaaaaa',epoch:'epoch',revision:'',snapshot:{userTurns:u,tokens:t,messages:u}});
 options.failResearchWrite=true; await merge(514,540);
 assert.equal(w.db()[key].lastTokens,520);
 options.failResearchWrite=false; await merge(514,550);
 assert.equal(w.db()[key].lastTokens,550);
 assert.equal(w.db()[key].samples.length,512);
 const before=w.writes();
 await merge(514,560);
 assert.equal(w.writes()-before,1,'successful retry must restore same-turn suppression');
 await merge(515,570);
 assert.equal(w.db()[key].lastTokens,570);
});

// Event study uses a distinct schema and never edits the existing research trajectory.
const studyId='12345678-1234-4234-9234-123456789abc',studyKey='clw_research_events_v1_'+studyId;
function eventSeed(enabled=true){return {chm4_meta:{epoch:'epoch'},chm4_chat_aaaaaaaa:{tokens:95000,userTurns:160,messages:320,revision:'r'},
 clw_research_config_v1:{enabled},clw_research_case_v1_aaaaaaaa:{epoch:'epoch',caseId:studyId,samples:[{u:160,t:95000,hour:42,jump:false}],outcome:{code:'C',u:160,t:95000,hour:43,source:'title'}}};}
const event=(overrides={})=>({type:'research-event',id:'aaaaaaaa',epoch:'epoch',revision:'r',kind:'observe',u:120,t:70000,coverage:'partial',policy:[100000,180,70,90],...overrides});
const reportEvents=async w=>(await w.send({type:'research-export'},optionsSender)).report;
test('event study is opt-in, route/epoch/revision bound, strictly typed and rejects injected content',async()=>{
 const disabled=worker(eventSeed(false));assert.equal((await disabled.send(event())).error,'research_disabled');assert.ok(!disabled.db()[studyKey]);
 const w=worker(eventSeed());const before=structuredClone(w.db());
 for(const m of [event({id:'bbbbbbbb'}),event({epoch:'old'}),event({revision:'old'}),event({kind:'banner'}),event({text:'secret'}),event({t:95001}),event({policy:[100000,180,70,71]}),event({coverage:'unavailable'})])assert.equal((await w.send(m)).ok,false);
 for(const sender of [{id:'other',url:'https://chatgpt.com/c/aaaaaaaa',frameId:0,tab:{id:1}},{id:'test-extension',url:'https://chatgpt.com/c/aaaaaaaa',frameId:1,tab:{id:1}},{id:'test-extension',url:'https://chatgpt.com/c/aaaaaaaa',frameId:0,tab:{id:1,url:'https://chatgpt.com/c/bbbbbbbb'}},optionsSender])assert.equal((await w.send(event(),sender)).ok,false);
 assert.deepEqual(w.db(),before);
});
test('foreground warning transitions and per-turn readings dedupe streaming, concurrent tabs and restart',async()=>{
 const w=worker(eventSeed());await w.send(event({u:100,t:60000}));
 await Promise.all([w.send(event()),w.send(event())]);
 const before=w.writes();await w.send(event({t:71000}));assert.equal(w.writes(),before);
 const r=worker(w.db());await r.send(event({t:72000}));assert.equal(r.writes(),0);
 await r.send(event({u:121,t:90000}));await r.send(event({u:121,t:90000,policy:[200000,360,70,90]}));
 const events=r.db()[studyKey].events;
 assert.deepEqual(events.map(e=>[e.seq,e.kind,e.u,e.level]),[[1,'reading',100,'monitoring'],[2,'reading',120,'soon'],[3,'warning',120,'soon'],[4,'reading',121,'prepare'],[5,'warning',121,'prepare'],[6,'warning',121,'monitoring']]);
 assert.deepEqual(r.db().clw_research_case_v1_aaaaaaaa,eventSeed().clw_research_case_v1_aaaaaaaa);
 assert.deepEqual(r.db().chm4_chat_aaaaaaaa,eventSeed().chm4_chat_aaaaaaaa);
});
test('explicit outcome reports are distinct from title labels and never mutate tracking backups',async()=>{
 const w=worker(eventSeed()),old=await reportEvents(w);
 assert.equal((await w.send(event({kind:'usable'}))).ok,true);
 assert.equal((await w.send(event({kind:'C',coverage:'unavailable',u:160,t:95000}))).ok,true);
 assert.equal((await w.send(event({kind:'C',coverage:'unavailable',u:160,t:95000}))).duplicate,true);
 assert.equal((await w.send(event({kind:'M',u:160,t:95000}))).ok,true);
 const r=await reportEvents(w);assert.deepEqual(r.cases,old.cases);
 const study=r.eventStudy.cases[0];assert.equal(study.caseId,studyId);assert.equal(study.linked,true);
 assert.deepEqual(study.events.map(e=>[e.kind,e.level]),[['usable','soon'],['C',null],['M','prepare']]);
 assert.equal(JSON.stringify(r).includes('aaaaaaaa'),false);
 const backup=(await w.send({type:'backup-export'},optionsSender)).backup;
 assert.ok(backup);assert.equal(JSON.stringify(backup).includes(studyId),false);
 await w.send({type:'research-clear',confirm:'DELETE RESEARCH'},optionsSender);
 assert.equal((await reportEvents(w)).eventStudy.cases.length,0);assert.equal(w.db().chm4_chat_aaaaaaaa.tokens,95000);
});
test('event caps reserve separate terminal slots and mark missing observations',async()=>{
 const seed=eventSeed();seed[studyKey]={schema:1,caseId:studyId,startedAt:0,truncated:[],events:Array.from({length:512},(_,i)=>({kind:'reading',seq:i+1,u:i+1,t:i+1,minute:0}))};
 seed.chm4_chat_aaaaaaaa.userTurns=600;
 const w=worker(seed);await w.send(event({u:513,t:90000}));
 assert.deepEqual(w.db()[studyKey].truncated,['reading']);
 assert.equal(w.db()[studyKey].events.length,513);
 for(let i=0;i<32;i++)await w.send(event({kind:'usable',u:513,t:90000+i}));
 assert.equal((await w.send(event({kind:'usable',u:513,t:90040}))).error,'event_cap');
 assert.equal((await w.send(event({kind:'C',u:513,t:90040,coverage:'unavailable'}))).ok,true);
 assert.deepEqual(w.db()[studyKey].truncated,['reading','usable']);
 assert.equal(w.db()[studyKey].events.at(-1).kind,'C');
});
test('event write failure leaves all prior samples intact and retries safely; reset rejects late events',async()=>{
 const options={failEventWrite:true},w=worker(eventSeed(),options),before=structuredClone(w.db());
 assert.equal((await w.send(event())).error,'event_write_failed');assert.deepEqual(w.db(),before);
 options.failEventWrite=false;assert.equal((await w.send(event())).ok,true);
 await w.send({type:'reset',id:'aaaaaaaa',epoch:'epoch',revision:'r'});
 assert.ok(!w.db()[studyKey]);assert.equal((await w.send(event())).error,'stale');
});

test('identical restore preserves event linkage; differing restore retains old evidence without attaching it to the replacement',async()=>{
 const w=worker(eventSeed());await w.send(event());const old=(await reportEvents(w)).eventStudy.cases[0];
 const backup=(await w.send({type:'backup-export'},optionsSender)).backup;
 const same=await w.send({type:'backup-import',backup,confirm:'REPLACE'},optionsSender);assert.equal(same.ok,true);
 assert.deepEqual((await reportEvents(w)).eventStudy.cases[0],old);
 assert.equal((await w.send(event())).error,'stale');
 const other=worker({chm4_meta:{epoch:'other'},chm4_chat_aaaaaaaa:{tokens:100,userTurns:1,messages:2,revision:'other'}});
 const otherBackup=(await other.send({type:'backup-export'},optionsSender)).backup;
 assert.equal((await w.send({type:'backup-import',backup:otherBackup,confirm:'REPLACE'},optionsSender)).ok,true);
 const result=await reportEvents(w);assert.equal(result.cases.length,0);assert.deepEqual(result.eventStudy.cases[0],{...old,linked:false});
});

test('workload is additive, bounded, fixed-enum and does not rewrite legacy events or primary tracking',async()=>{
 const seed=eventSeed();seed[studyKey]={schema:1,caseId:studyId,startedAt:0,truncated:[],events:[{seq:1,minute:0,kind:'reading',u:100,t:60000,coverage:'partial',policy:[100000,180,70,90],captureVersion:'0.5.31',source:'foreground-render',level:'monitoring',driver:'tokens'}]};
 const w=worker(seed),before=structuredClone(w.db());
 const workload={mounted:{user:[120,2],assistant:[700,3],tool:[80,1]},selectedModel:'gpt-6.2-astra',selectedEffort:'medium',selectedSpeed:'fast'};
 const req=event({workload});
 for(const invalid of [null,{...workload,selectedSpeed:'private'},
 {...workload,inferredModel:'latest'},{...workload,selectedModel:null,inferredModel:'private'},
 {...workload,selectedModel:null,selectedEffort:null,inferredModel:'latest'}, {...workload,transcript:'secret'},{...workload,selectedModel:'private data'},{...workload,selectedEffort:'unsupported'},
 {...workload,mounted:{...workload.mounted,user:[1,121]}},{...workload,mounted:{...workload.mounted,assistant:[1e8,1]}},
 {...workload,mounted:{...workload.mounted,tool:[80,0]}},{...workload,mounted:{...workload.mounted,tool:[1,1,1]}},
 {...workload,mounted:{...workload.mounted,other:[0,0]}}])assert.equal((await w.send({...req,workload:invalid})).error,'invalid_event');
 assert.equal((await w.send({...req,kind:'C'})).error,'invalid_event');
 assert.equal((await w.send({...req,coverage:'saved-only'})).error,'invalid_event');
 assert.deepEqual(w.db(),before);
 assert.equal((await w.send(req)).ok,true);
 const r=await reportEvents(w),events=r.eventStudy.cases[0].events;
 assert.deepEqual(events[0],before[studyKey].events[0]);assert.equal(Object.hasOwn(events[0],'workload'),false);
 assert.deepEqual(events[1].workload,workload);assert.equal(events[1].captureVersion,require('../manifest.json').version);assert.deepEqual(events[2].workload,workload);
 assert.deepEqual(w.db().chm4_chat_aaaaaaaa,before.chm4_chat_aaaaaaaa);assert.deepEqual(w.db().clw_research_case_v1_aaaaaaaa,before.clw_research_case_v1_aaaaaaaa);
 const writes=w.writes();await w.send(req);assert.equal(w.writes(),writes);
 assert.equal(JSON.stringify(r).includes('aaaaaaaa'),false);
});

test('timings survive restart, expire at three, deduplicate and respect research opt-in and backup boundaries',async()=>{
  let w=worker();const g=await w.send({type:'get',id:'aaaaaaaa'});
  const base={type:'merge',id:'aaaaaaaa',epoch:g.epoch,revision:g.record.revision};
  for(let i=1;i<=4;i++){
    if(i===2)await w.send({type:'research-enable',enabled:true},optionsSender);
    const u=obs('u'+i),a={id:C.fingerprint('assistant','a'+i),role:'assistant',tokens:120};
    const m={...base,observations:[u,a],replyTiming:[i,60+i,u.id,a.id]};
    await w.send(m);const written=w.writes();await w.send(m);assert.equal(w.writes(),written);
  }
  w=worker(w.db());
  const r=await w.send({type:'get',id:'aaaaaaaa'});
  assert.deepEqual(r.record.replyWaits.map(s=>s[0]),[2,3,4]);assert.equal(r.record.tokens,880);
  const study=(await w.send({type:'research-export'},optionsSender)).report.cases[0];
  assert.deepEqual(study.samples.map(s=>s.observedReplyWaitSeconds),[62,63,64]);
  const backup=(await w.send({type:'backup-export'},optionsSender)).backup;
  assert.ok(!('replyWaits' in backup.payload.chats.aaaaaaaa));
  const restored=await w.send({type:'backup-import',backup,confirm:'REPLACE'},optionsSender);
  assert.ok(restored.ok);assert.equal((await w.send({type:'get',id:'aaaaaaaa'})).record.replyWaits,undefined);
  assert.deepEqual((await w.send({type:'research-export'},optionsSender)).report.cases[0].samples,study.samples);
});

test('multi-tab open, recovered reply and streaming updates produce one opted-in research sample',async()=>{
  let w=worker();await w.send({type:'research-enable',enabled:true},optionsSender);
  const g=await w.send({type:'get',id:'aaaaaaaa'}),base={type:'merge',id:'aaaaaaaa',epoch:g.epoch,revision:g.record.revision};
  const u=obs('new'),a={id:C.fingerprint('assistant','a'),role:'assistant',tokens:1};
  const open={...base,observations:[u],replyPair:[1,u.id,null,'open'],sendSelection:{selectedModel:'gpt-6.2-sol',selectedEffort:'high',chatEffort:'extra-high'}};
  await w.send(open);w=worker(w.db());const finished={...base,observations:[a],replyPair:[1,u.id,a.id,'revisited']};
  await Promise.all([w.send(finished),w.send(finished)]);await w.send(open);
  const updated=await w.send({...base,observations:[{...a,tokens:300}]});
  assert.equal(updated.record.replyPairs.length,1);assert.equal(updated.record.replyPairs[0][3],'revisited');
  const samples=(await w.send({type:'research-export'},optionsSender)).report.cases[0].samples;
  assert.equal(samples.length,1);assert.equal(samples[0].observedAssistantReply,'revisited');assert.equal(samples[0].observedPairTextTokens,400);
  assert.equal(samples[0].selectedModelAtSend,'gpt-6.2-sol');assert.equal(samples[0].selectedEffortAtSend,'high');assert.equal(samples[0].manualEffortAtSend,'extra-high');
  assert.ok(!('observedReplyWaitSeconds' in samples[0]));assert.ok(!JSON.stringify(samples).includes(u.id));
  const backup=(await w.send({type:'backup-export'},optionsSender)).backup;
  assert.ok(!('replyPairs' in backup.payload.chats.aaaaaaaa));
  await w.send({type:'research-enable',enabled:false},optionsSender);
  const next=obs('new2'),nextA={...a,id:C.fingerprint('assistant','b')};
  await w.send({...base,observations:[next,nextA],replyPair:[2,next.id,nextA.id,'tool']});
  assert.equal((await w.send({type:'research-export'},optionsSender)).report.cases[0].samples.length,1);
});

test('opted-in early warnings record one transition per change before the budget threshold',async()=>{
 const w=worker(eventSeed());
 const m=event({t:55000,u:30});
 await w.send(m);
 assert.equal((await w.send({...m,earlyCue:'untrusted'})).ok,false);
 assert.equal((await w.send({...m,earlyCue:true})).ok,true);
 await w.send({...m,earlyCue:true});
 await w.send({...m,kind:'usable',earlyCue:true});
 await w.send(m);
 const events=w.db()[studyKey].events;
 assert.deepEqual(events.filter(e=>e.kind==='warning').map(e=>[e.level,!!e.earlyCue]),[['monitoring',true],['monitoring',false]]);
 assert.equal(events.find(e=>e.kind==='usable').earlyCue,true);
});

test('export scores a frozen Astra forecast against the next reported turn, across worker restarts',async()=>{
 const seed=eventSeed(),chat=seed.chm4_chat_aaaaaaaa;
 Object.assign(chat,{tokens:6800,userTurns:1,messages:2,ledger:[]});
 const u=C.fingerprint('user','u'),a=C.fingerprint('assistant','a');
 chat.ledger=[[u,3400,1],[a,3400,0,60,'reported-astra62']];chat.replyPairs=[[1,u,a,'foreground']];
 let w=worker(seed);
 const read=event({u:1,t:6800,policy:[10000,100,70,90]});assert.equal((await w.send(read)).ok,true);
 const first=w.db()[studyKey].events[0].forecast;
 assert.deepEqual(first.warnings,[false,true,true,true,true]);
 assert.equal(first.lifetime,3000);assert.equal(first.replyTimed,true);
 const next=w.db();next.chm4_chat_aaaaaaaa.userTurns=2;next.chm4_chat_aaaaaaaa.tokens=7000;
 w=worker(next);assert.equal((await w.send({...read,u:2,t:7000,kind:'M'})).ok,true);
 const report=await reportEvents(w);assert.equal(report.eventStudy.comparison.scoredChats,1);
 assert.deepEqual(report.eventStudy.comparison.allAvailable.visible.M,{cases:1,warned:0});
 assert.deepEqual(report.eventStudy.comparison.allAvailable.recent.M,{cases:1,warned:1});
 assert.equal(report.eventStudy.comparison.supportedCandidate,null);
});

test('degradation-to-closure export compares timing at both endpoints across restarts',async()=>{
 const seed=eventSeed(),chat=seed.chm4_chat_aaaaaaaa;
 const user=C.fingerprint('user','prior'),reply=C.fingerprint('assistant','prior');
 Object.assign(chat,{tokens:6600,userTurns:1,ledger:[[user,3300,1],[reply,3300,0,60,'reported-astra62']],replyPairs:[[1,user,reply,'foreground']]});
 let w=worker(seed);
 const read=event({u:1,t:6600,policy:[10000,100,70,90]});
 assert.equal((await w.send(read)).ok,true);
 const next=w.db();Object.assign(next.chm4_chat_aaaaaaaa,{tokens:6700,userTurns:2});
 w=worker(next);
 assert.equal((await w.send({...read,kind:'D',u:1,t:6600})).ok,false);
 assert.equal((await w.send({...read,kind:'D',u:2,t:6700,coverage:'saved-only'})).ok,false);
 assert.equal((await w.send({...read,kind:'D',u:2,t:6700})).ok,true);
 const later=w.db();Object.assign(later.chm4_chat_aaaaaaaa,{tokens:7100,userTurns:5});
 later[studyKey].startedAt=Date.now()-13*60000;
 w=worker(later);
 assert.equal((await w.send({...read,kind:'D',u:5,t:7100})).duplicate,true);
 assert.equal((await w.send({...read,u:5,t:7100})).ok,true);
 const blocked=w.db();Object.assign(blocked.chm4_chat_aaaaaaaa,{tokens:7200,userTurns:6});
 w=worker(blocked);
 assert.equal((await w.send({...read,kind:'C',notice:true,u:6,t:7200})).ok,true);
 const study=(await reportEvents(w)).eventStudy;
 assert.equal(study.degradationToClosure.length,1);
 const [episode]=study.degradationToClosure;
 assert.equal(episode.caseId,studyId);
 assert.equal(episode.turnsBetween,4);
 assert.deepEqual(study.comparison.timingAdded.lifetime.D,{paired:1,extraWarnings:1});
 assert.deepEqual(study.comparison.timingAdded.lifetime.C,{paired:1,extraWarnings:0});
 assert.equal(episode.approxMinutesBetween,13);
 assert.deepEqual([episode.onset.priorForecast.turn,episode.onset.priorForecast.warnings],
   [1,{visible:false,lifetime:true,recent:true,discounted:true,adaptive:true}]);
 assert.deepEqual([episode.closure.source,episode.closure.priorForecast.turn,episode.closure.priorForecast.warnings],
   ['chatgpt-notice',5,{visible:true,lifetime:true,recent:null,discounted:true,adaptive:true}]);
 assert.deepEqual(study.comparison.allAvailable.visible.C,{cases:1,warned:1});
});

test('chat model is scoped, survives restart and restore, rejects stale edits, and Auto removes it',async()=>{
 let w=worker(),g=await w.send({type:'get',id:'aaaaaaaa'});
 const msg={type:'chat-model',id:'aaaaaaaa',epoch:g.epoch,revision:g.record.revision,expected:'auto',model:'gpt-6.2-astra'};
 assert.equal((await w.send({...msg,id:'bbbbbbbb'})).ok,false);
 assert.equal((await w.send({...msg,model:'private text'})).ok,false);
 assert.equal((await w.send(msg)).record.chatModel,msg.model);
 assert.equal((await w.send({...msg,model:'other'})).stale,true);
 assert.equal(w.db().chm4_chat_bbbbbbbb,undefined);
 w=worker(w.db());assert.equal((await w.send({type:'get',id:msg.id})).record.chatModel,msg.model);
 const b=(await w.send({type:'backup-export'},optionsSender)).backup;assert.equal(b.schemaVersion,7);
 const restored=worker();assert.equal((await restored.send({type:'backup-import',backup:b,confirm:'REPLACE'},optionsSender)).ok,true);
 g=await restored.send({type:'get',id:msg.id});assert.equal(g.record.chatModel,msg.model);
 const changed=await restored.send({...msg,model:'auto',expected:msg.model,epoch:g.epoch,revision:g.record.revision});
 assert.equal(changed.record.chatModel,undefined);
});

test('thinking override is per chat, guards stale edits and round-trips only valid effort in schema 8',async()=>{
 let w=worker(),g=await w.send({type:'get',id:'aaaaaaaa'});
 const msg={type:'chat-effort',id:'aaaaaaaa',epoch:g.epoch,revision:g.record.revision,expected:'auto',effort:'extra-high'};
 assert.equal((await w.send({...msg,id:'bbbbbbbb'})).ok,false);
 assert.equal((await w.send({...msg,effort:'arbitrary text'})).ok,false);
 assert.equal((await w.send(msg)).record.chatEffort,'extra-high');
 assert.equal((await w.send({...msg,effort:'medium'})).stale,true);
 w=worker(w.db());const b=(await w.send({type:'backup-export'},optionsSender)).backup;assert.equal(b.schemaVersion,8);
 const restored=worker();
 assert.equal((await restored.send({type:'backup-import',backup:b,confirm:'REPLACE'},optionsSender)).ok,true);
 g=await restored.send({type:'get',id:msg.id});assert.equal(g.record.chatEffort,'extra-high');
 assert.equal((await restored.send({...msg,effort:'auto',expected:'extra-high',epoch:g.epoch,revision:g.record.revision})).record.chatEffort,undefined);
});

test('picker writes reject stale tab observations while still merging their counts',async()=>{
 const w=worker(),g=await w.send({type:'get',id:'aaaaaaaa'});
 const merge={type:'merge',id:'aaaaaaaa',epoch:g.epoch,revision:g.record.revision};
 const saved={model:'gpt-6.2-astra',effort:'max'};
 const first=await w.send({...merge,snapshot:{tokens:100,userTurns:1,messages:1},picker:{expected:null,observed:saved}});
 assert.deepEqual(first.record.lastPicker,saved);
 const stale=await w.send({...merge,snapshot:{tokens:200,userTurns:2,messages:2},
   picker:{expected:null,observed:{model:'gpt-6.2-sol',effort:'low'}}});
 assert.deepEqual(stale.record.lastPicker,saved);
 assert.deepEqual(C.readCounts(stale.record),{tokens:200,userTurns:2,messages:2});
 const invalid=await w.send({...merge,picker:{expected:saved,observed:{...saved,text:'arbitrary content'}}});
 assert.deepEqual(invalid.record.lastPicker,saved);
 assert.equal(Object.hasOwn(w.db().chm4_chat_aaaaaaaa.lastPicker,'text'),false);
 const reset=await w.send({...merge,type:'reset'});
 assert.deepEqual(reset.record.lastPicker,saved);
 assert.equal(reset.record.tokens,0);
});

test('research agrees with the live warning at an exact custom 58 percent boundary',async()=>{
 const policy=[100000,100,58,90];
 const smaller=eventSeed();Object.assign(smaller.chm4_chat_aaaaaaaa,{userTurns:58,tokens:500});
 const service=worker(smaller);
 assert.equal((await service.send(event({u:58,t:500,policy}))).ok,true);
 const first=(await reportEvents(service)).eventStudy.cases[0].events[0];
 assert.equal(first.level,'soon');
 assert.equal(first.forecast.warnings[0],true);
});

test('a long chat retains the first 512 observations and prior forecasts for late D and C across restart',async()=>{
 const seed=eventSeed(),key='clw_research_case_v1_aaaaaaaa';
 Object.assign(seed.chm4_chat_aaaaaaaa,{tokens:51200,userTurns:512,messages:512});
 seed[key].samples=Array.from({length:512},(_,i)=>({u:i+1,t:(i+1)*100,hour:1,jump:false}));
 const original=Array.from({length:512},(_,i)=>({kind:'reading',seq:i+1,u:i+1,t:(i+1)*100,minute:0}));
 seed[studyKey]={schema:1,caseId:studyId,startedAt:Date.now(),truncated:[],events:original};
 let w=worker(seed);
 for(let u=513;u<=550;u++){
   const t=u*100;
   const response=await w.send({type:'merge',id:'aaaaaaaa',epoch:'epoch',revision:'r',snapshot:{userTurns:u,tokens:t,messages:u}});
   assert.equal(response.record.userTurns,u);
   assert.ok((await w.send(event({u,t}))).ok);
   if(u===515)assert.ok((await w.send(event({u,t,kind:'D'}))).ok);
   if(u===535)w=worker(w.db());
 }
 assert.ok((await w.send(event({u:550,t:55000,kind:'C',notice:true}))).ok);
 const {eventStudy,cases}=await reportEvents(w);
 const episode=eventStudy.degradationToClosure[0];
 assert.equal(episode.onset.priorForecast?.turn,514);
 assert.equal(episode.closure.priorForecast?.turn,549);
 assert.equal(episode.turnsBetween,35);
 assert.equal(eventStudy.comparison.allAvailable.visible.C.cases,1);
 const events=eventStudy.cases[0].events;
 assert.deepEqual(events.slice(0,512),original);
 assert.ok(events.length<=524);
 assert.ok(events.every((e,i)=>!i||events[i-1].seq<e.seq));
 assert.equal(cases[0].samples.at(-1).userTurns,550);
 assert.equal(cases[0].samples[512].historyJump,true);
});

test('late four-way effort rotation still compares matching seconds beyond turn 512',async()=>{
 const seed=eventSeed(),key='clw_research_case_v1_aaaaaaaa';
 const initial=Array.from({length:512},(_,i)=>({u:i+1,t:i+1,hour:1,jump:false}));
 Object.assign(seed.chm4_chat_aaaaaaaa,{tokens:512,userTurns:512,messages:512,sessionMode:'work'});
 seed[key].samples=initial;
 seed[studyKey]={schema:1,caseId:studyId,startedAt:Date.now(),truncated:[],events:initial.map(r=>({kind:'reading',seq:r.u,u:r.u,t:r.t,minute:0}))};
 let w=worker(seed);
 for(let u=513;u<=562;u++){
  const effort=['medium','high','extra-high','max'][u%4],model='gpt-6.3-astra';
  const a=C.fingerprint('assistant','a'+u),b=C.fingerprint('user','u'+u);
  const seconds=u>=553?21:10;
  const res=await w.send({type:'merge',epoch:'epoch',id:'aaaaaaaa',revision:'r',
   snapshot:{userTurns:u,tokens:u*10,messages:u*2},
   observations:[{id:b,role:'user',tokens:5},{id:a,role:'assistant',tokens:5,thoughtSeconds:seconds,reportSource:'work-clock'}],
   replyPair:[u,b,a,'foreground',null,[model,effort,'picker','picker'].join('/')],
   sendSelection:{sessionMode:'work',selectedModel:model,selectedEffort:effort}});
  assert.equal(res.record.userTurns,u);
  const read=event({u,t:res.record.tokens,sessionMode:'work',policy:[150000,180,70,90]});
  assert.ok((await w.send(read)).ok);
  if(u===543)w=worker(w.db());
  if(u===562)assert.ok((await w.send({...read,kind:'D'})).ok);
 }
 const study=(await reportEvents(worker(w.db()))).eventStudy;
 assert.equal(study.cases[0].events.filter(e=>e.kind==='reading').length,548);
 assert.deepEqual(study.degradationToClosure[0].onset.priorForecast.elapsed.interleaved,
  {baselineSeconds:10,recentSeconds:21,ratio:2.1,flag:true,spanTurns:33});
});

test('one-click Auto cannot clear overrides changed by another tab',async()=>{
 const w=worker(),id='aaaaaaaa',g=await w.send({type:'get',id});
 const base={id,epoch:g.epoch,revision:g.record.revision};
 await w.send({...base,type:'chat-session',session:'work',expected:'unknown'});
 const before=w.writes();
 for(const expected of [null,{session:'chat',model:'auto',effort:'auto'},{session:'work'}]){
  const result=await w.send({...base,type:'chat-auto',expected});
  assert.equal(result.stale,true);assert.equal(w.writes(),before);
  assert.equal(w.db().chm4_chat_aaaaaaaa.sessionMode,'work');
 }
});
test('startup with missing metadata preserves current Work settings and readings ahead of legacy records',async()=>{
 const settings={workTokenBudget:200000,workTurnBudget:300,tokenBudget:122000};
 const record={tokens:77700,userTurns:130,sessionMode:'work',lastPicker:{model:'gpt-6.3-astra',mode:'work',effort:'max'}};
 const w=worker({chm4_settings:settings,chm4_chat_aaaaaaaa:record,
  chm_state_v3:{settings:{tokenBudget:30000},chats:{aaaaaaaa:{tokens:42},bbbbbbbb:{tokens:24}}}});
 const result=await w.send({type:'get',id:'aaaaaaaa'});
 assert.deepEqual([result.settings.tokenBudget,result.settings.workTokenBudget,result.settings.workTurnBudget],[122000,200000,300]);
 assert.deepEqual(w.db().chm4_chat_aaaaaaaa,record);
 assert.equal(w.db().chm4_chat_bbbbbbbb.tokens,24);
 assert.ok(result.epoch);
});

test('opening notices honor manual outcomes, reject invalid flags and keep title chronology separate',async()=>{
 const notice=event({kind:'C',notice:true,onOpen:true,u:160,t:95000});
 for(const m of [event({onOpen:true}),{...notice,onOpen:'true'},{...notice,kind:'M'},{...notice,notice:false}]){
   assert.equal((await worker(eventSeed()).send(m)).error,'invalid_event');
 }
 for(const code of ['C','M','ongoing']){
  const w=worker(eventSeed());
  await w.send({type:'research-mark',caseId:studyId,code},optionsSender);
  const before=structuredClone(w.db());
  assert.equal((await w.send(notice)).protected,true);
  const {onOpen,...live}=notice;
  assert.equal((await w.send(live)).protected,true);
  assert.deepEqual(w.db(),before);
 }
 const title=worker(eventSeed()),before=structuredClone(title.db());
 assert.equal((await title.send(notice)).onOpen,true);
 assert.deepEqual(title.db(),before);
});
