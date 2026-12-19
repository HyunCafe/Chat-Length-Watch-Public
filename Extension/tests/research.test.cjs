'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),R=require('../research.js');
const ID='12345678-1234-4234-9234-123456789abc';
const now=1763640000000;
test('off by default; separate namespace and bounded clean data',()=>{
  assert.equal(R.config(undefined).enabled,false);
  assert.equal(R.config({enabled:'true'}).enabled,false);
  assert.notEqual(R.PREFIX,'chm4_chat_');assert.equal(R.MAX_TURNS,512);
  assert.equal(R.clean({caseId:'https://example.com',samples:[{u:-1,t:10,hour:2}]}).samples.length,0);
});
test('observed turn growth uses previous ledger peak; same-turn stream does not write',()=>{
  let x=R.advance(null,{tokens:0,userTurns:0},{tokens:30,userTurns:1},'epoch',now,ID);
  assert.equal(x.changed,true);assert.equal(x.log.samples[0].t,30);
  const stream=R.advance(x.log,{tokens:30,userTurns:1},{tokens:220,userTurns:1},'epoch',now+1000,ID);
  assert.equal(stream.changed,false);assert.equal(stream.log.samples[0].t,30);
  x=R.advance(stream.log,{tokens:220,userTurns:1},{tokens:225,userTurns:2},'epoch',now+5000,ID);
  assert.equal(x.changed,true);assert.deepEqual(x.log.samples.map(z=>[z.u,z.t]),[[1,220],[2,225]]);
  assert.equal(R.finishLast(x.log,{userTurns:2,tokens:570}).samples.at(-1).t,570);
});
test('warm-start baseline, epoch isolation and bounded samples',()=>{
  let x=R.advance(null,{tokens:90000,userTurns:75},{tokens:90040,userTurns:75},'a',now,ID);
  assert.equal(x.log.startedFromExistingHistory,true);assert.equal(x.log.samples.length,1);
  for(let n=76;n<76+550;n++)x=R.advance(x.log,{tokens:1000+n,userTurns:n-1},{tokens:1001+n,userTurns:n},'a',now+n*1000,ID);
  assert.equal(x.log.samples.length,R.MAX_TURNS);assert.equal(x.log.truncated,true);
  const reset=R.advance(x.log,{userTurns:650,tokens:200000},{userTurns:1,tokens:10},'b',now+900000,ID);
  assert.equal(reset.log.samples.length,1);assert.equal(reset.log.startedFromExistingHistory,false);
});
test('manual label is explicit, clearable, and export lacks IDs/text/URLs',()=>{
  const x=R.advance(null,{}, {userTurns:1,tokens:19},'epoch',now,ID);
  const marked=R.mark(x.log,'C',{userTurns:1,tokens:750},now+1000);
  assert.equal(marked.outcome.code,'C');assert.equal(marked.outcome.attestedByUser,true);
  const report=R.exportCase(marked,{userTurns:1,tokens:750});
  assert.equal(report.samples[0].estimatedVisibleTokens,750);
  assert.doesNotMatch(JSON.stringify(report),/chm4|chatgpt|https|prompt|messageId/i);
  assert.equal(R.mark(marked,'ongoing',{userTurns:1,tokens:755},now+2000).outcome,null);
  assert.throws(()=>R.mark(marked,'unknown',{},now),/invalid_outcome/);
});

test('large jump from history/backfill is flagged, not treated as one ordinary user turn',()=>{
  let x=R.advance(null,{}, {userTurns:4,tokens:1000},'e',now,ID);
  x=R.advance(x.log,{userTurns:4,tokens:1200},{userTurns:52,tokens:25000},'e',now+1000,ID);
  assert.equal(x.log.samples.at(-1).jump,true);
  assert.equal(R.exportCase(x.log,{userTurns:52,tokens:25000}).samples.at(-1).historyJump,true);
});

test('title recovery keeps old samples and distinguishes detection from attestation',()=>{
  const x=R.advance(null,{}, {userTurns:4,tokens:1200},'e',now,ID).log;
  const labeled=R.observeTitle(x,'C',{userTurns:4,tokens:1500},now+1000);
  assert.equal(x.outcome,null);assert.equal(labeled.samples.length,1);
  assert.deepEqual(labeled.outcome,{code:'C',u:4,t:1500,hour:Math.floor((now+1000)/3600000),attestedByUser:false,source:'title',endpointTiming:'label-observation'});
  const later=R.advance(labeled,{userTurns:4,tokens:1800},{userTurns:5,tokens:2000},'e',now+2000,ID).log;
  const out=R.exportCase(later,{userTurns:5,tokens:2100});
  assert.equal(out.outcome.t,1500);assert.equal(out.outcome.u,4);assert.equal(out.outcome.observedGrowthAfterLabel,true);
  assert.equal(R.observeTitle(later,'M',{userTurns:5,tokens:2100},now+3000),null);
});
test('manual mark and clear override automatic titles; old manual outcome migrates safely',()=>{
  const log=R.advance(null,{}, {userTurns:1,tokens:30},'e',now,ID).log;
  const legacy={...log,outcome:{code:'M',u:1,t:30,hour:Math.floor(now/3600000),attestedByUser:true}};
  assert.equal(R.clean(legacy).outcome.source,'manual');
  assert.equal(R.observeTitle(legacy,'C',{userTurns:1,tokens:30},now),null);
  const cleared=R.mark(legacy,'ongoing',{userTurns:1,tokens:30},now);
  assert.equal(cleared.outcome,null);assert.equal(R.observeTitle(cleared,'C',{userTurns:1,tokens:30},now),null);
  assert.equal(R.mark(R.observeTitle(log,'C',{userTurns:1,tokens:30},now),'M',{userTurns:1,tokens:30},now).outcome.source,'manual');
});

test('discounts by observed turns, uses paired clocks for recent load, and distinguishes missing timers',()=>{
 const C=require('../core.js'),policy=[10000,100,70,90],u=C.fingerprint('user','one'),a=C.fingerprint('assistant','one');
 const record={ledger:[[u,50,1],[a,150,0,60,'reported-astra62']],replyPairs:[[1,u,a,'foreground']]};
 const timing=C.timingEstimate(record.ledger),previous={u:1,forecast:R.forecastReading({u:1,t:4500,policy},record,timing)};
 assert.deepEqual(previous.forecast.warnings,[false,true,true,true,true]);
 const gap=R.forecastReading({u:9,t:4500,policy},record,timing,previous);
 assert.equal(gap.discounted,1500);assert.deepEqual(gap.warnings,[false,true,null,false,true]);
});
test('scores future labels on matched chats only and excludes same-turn reports and changed budgets',()=>{
 const policy=[10000,100,70,90],reading={kind:'reading',u:11,policy,forecast:{warnings:[false,true,null,false,true]}};
 const label=(kind,u)=>({kind,u,policy});
 const logs=[{caseId:'one',startedAt:0,events:[reading,label('usable',12),label('usable',13),label('C',13),label('M',13)]},
  {caseId:'two',startedAt:1,events:[reading,label('C',11)]},{caseId:'three',startedAt:2,events:[reading,{...label('C',12),policy:[20000,100,70,90]}]}];
 const comparison=R.compareForecasts(logs);
 assert.equal(comparison.scoredChats,1);
 assert.deepEqual(comparison.allAvailable.adaptive.C,{cases:1,warned:1});
 assert.deepEqual(comparison.allAvailable.adaptive.usable,{cases:1,warned:1});
 assert.equal(comparison.allAvailable.recent.C.cases,0);assert.equal(comparison.allAvailable.visible.M.cases,0);
 assert.equal(comparison.pairedLater.lifetime.C.cases,0);assert.equal(comparison.supportedCandidate,null);
});

test('matched timing comparisons separate onset, closure and usable, including missing and legacy votes',()=>{
 const policy=[10000,100,70,90],base={policy,sessionMode:'work',planningBasis:'visible'};
 const reading=(u,v,t)=>({...base,u,kind:'reading',forecast:{revision:2,warnings:[v,t,null,t,t]}});
 const label=(u,kind)=>({...base,u,kind});
 const logs=[{caseId:'1',startedAt:1,events:[reading(1,false,true),label(2,'usable'),reading(3,false,true),label(4,'D'),reading(5,true,true),label(6,'C')]},
   {caseId:'2',startedAt:2,events:[reading(1,false,null),label(2,'D')]},
   {caseId:'3',startedAt:3,events:[{...reading(1,false,true),forecast:{warnings:[false,true,true,true,true]}},label(2,'C')]},
   {caseId:'4',startedAt:4,events:[reading(2,false,true),label(2,'C')]}];
 const data=R.compareForecasts(logs,'work').timingAdded;
 assert.deepEqual(data.lifetime.D,{paired:1,extraWarnings:1});
 assert.deepEqual(data.lifetime.C,{paired:1,extraWarnings:0});
 assert.deepEqual(data.lifetime.usable,{paired:1,extraWarnings:1});
 assert.equal(data.recent.D.paired,0);
 assert.equal(R.compareForecasts(logs,'chat').timingAdded.lifetime.C.paired,0);
});

test('elapsed comparisons exclude gaps, mixed profiles, wrong links, waits, and zero baselines',()=>{
 const base={kind:'reading',sessionMode:'chat',planningBasis:'visible',policy:[10000,100,70,90]};
 function replay(change){
  const events=[];
  for(let u=1;u<=9;u++){
   const replyClock={clock:'work-clock',model:'gpt-6-pro',effort:'medium',seconds:u<7?10:25};
   const e={...base,u,forecast:{replyClock,warnings:[false]}};
   const sample={model:replyClock.model,effort:replyClock.effort,sessionMode:'chat',replyFingerprint:'a'};
   change(e,sample,replyClock);
   R.attachElapsed(e.forecast,e,events,sample,[e.u,'b','a']);
   events.push(e);
  }
  return events;
 }
 const valid=replay(()=>{});
 assert.equal(valid.at(-1).forecast.elapsed.flag,true);
 const scored=R.compareForecasts([{events:[...valid,{...base,kind:'usable',u:10},{...base,kind:'M',u:11}]}],'chat').elapsed;
 assert.equal(scored.usable.extraWarnings,1);assert.equal(scored.M.extraWarnings,1);
 for(const change of [
  (e,s)=>s.speed='fast',(e,s)=>s.replyFingerprint='b',(e,s,c)=>c.clock='wait',(e,s,c)=>c.clock='reported',
  (e,s,c)=>c.effort=s.effort='high',(e,s,c)=>c.model=s.model='gpt-6-thinking',
  e=>e.u=3,e=>e.policy=[20000,100,70,90],(e,s)=>e.sessionMode=s.sessionMode='work',(e,s)=>delete s.model
 ]){
  const end=replay((e,s,c)=>{if(e.u===4)change(e,s,c);}).at(-1);
  assert.equal(end.forecast.elapsed.flag,null);assert.equal(end.forecast.elapsed.interleaved,undefined);
 }
 assert.equal(replay((e,s,c)=>{if(e.u<7)c.seconds=0;}).at(-1).forecast.elapsed.flag,null);
});

test('all comparisons score the same first usable checkpoint even when later answers differ',()=>{
 const base={sessionMode:'work',policy:[10000,200,70,90],planningBasis:'visible'};
 const reading=(u,vote)=>({...base,u,kind:'reading',forecast:{revision:2,warnings:[false,vote,vote,vote,vote],elapsed:{flag:vote}}});
 const usable=u=>({...base,u,kind:'usable'});
 for(const first of [true,false]){
  const r=R.compareForecasts([{events:[reading(10,first),usable(11),reading(13,!first),usable(14)]}],'work');
  assert.equal(r.elapsed.usable.extraWarnings,+first);
  assert.equal(r.timingAdded.lifetime.usable.extraWarnings,+first);
  assert.deepEqual(r.allAvailable.lifetime.usable,{cases:1,warned:+first});
 }
});

test('send comparison uses the nearest earlier reading, requires identified sends, never rewrites evidence',()=>{
  const base={sessionMode:'work',planningBasis:'visible',policy:[250000,300,70,90]};
  const selected={...base,model:'gpt-6.3-astra',effort:'high',speed:null};
  const earlier={...base,kind:'reading',u:1,seq:1,atSend:selected,forecast:{warnings:[true]}};
  const checkpoint={...base,kind:'D',u:3,seq:4,atSend:selected};
  function compare(events){
    const saved=JSON.stringify(events),[result]=R.compareSends([{caseId:ID,events}]);
    assert.equal(JSON.stringify(events),saved);
    return result;
  }
  assert.equal(compare([earlier,checkpoint]).visibleWarning,true);
  for(const change of [{atSend:undefined},{atSend:{...selected,model:null}},{atSend:{...selected,effort:null}},
    {atSend:{...selected,sessionMode:'unknown'}},{forecast:undefined}]){
    const row=compare([earlier,{...earlier,u:2,seq:2,...change},{...earlier,u:3,seq:3},checkpoint]);
    assert.deepEqual([row.priorTurn,row.status,row.visibleWarning],[2,'unknown',null]);
  }
  assert.equal(compare([earlier,{...checkpoint,u:4}]).status,'unknown');
  assert.equal(compare([earlier,{...checkpoint,atSend:undefined}]).policyChangedByReport,null);
});
test('manual labels, speed, mode and capture-time budget differences stay separate',()=>{
  const base={sessionMode:'work',planningBasis:'visible',policy:[250000,300,70,90]};
  const picked=R.sendSnapshot({policyAtSend:base.policy,sessionMode:'work',model:'gpt-6.3-astra',effort:'high'});
  const prior={...base,kind:'reading',u:1,seq:1,atSend:picked,forecast:{warnings:[true]}};
  const event={...base,kind:'C',u:2,seq:2,atSend:picked};
  for(const [patch,diff] of [[{manualModel:true},'source'],[{manualEffort:true},'source'],[{speed:'fast'},'speed'],
    [{sessionMode:'chat'},'session'],[{policy:[250000,300,71,90]},'policy'],[{policy:[250000,300,70,91]},'policy']]){
    const [row]=R.compareSends([{caseId:ID,events:[prior,{...event,atSend:{...picked,...patch}}]}]);
    assert.deepEqual([row.status,row.differences,row.visibleWarning],['different',[diff],null]);
  }
  const [changed]=R.compareSends([{caseId:ID,events:[{...prior,policy:[200000,300,70,90]},event]}]);
  assert.deepEqual(changed.differences,['capture-policy']);
  assert.equal(changed.visibleWarning,null);
});
test('send policy accepts only supported complete numeric settings and protects old samples',()=>{
  for(const policyAtSend of [null,[],['250000',300,70,90],[250000,300,90,70],[250000,300,70,90,'private'],[0,300,70,90]]){
    assert.equal(R.sendSnapshot({policyAtSend}),null);
    assert.equal(R.clean({samples:[{u:1,t:8,hour:1,policyAtSend}]}).samples[0].policyAtSend,undefined);
  }
  const policyAtSend=[300000,250,60,80];
  const snap=R.sendSnapshot({policyAtSend,model:'gpt-6-pro',chatModel:'gpt-6.3-astra',effort:'high',chatEffort:'max',secret:'private'});
  policyAtSend[0]=400000;
  assert.deepEqual([snap.model,snap.effort,snap.manualModel,snap.manualEffort,snap.policy[0]],['gpt-6.3-astra','max',true,true,300000]);
  assert.equal(Object.hasOwn(snap,'secret'),false);
});

test('untrusted display strings, mismatched versions and ambiguous historic modes never create a selected family',()=>{
 const policyAtSend=[100000,180,70,90];
 const base={policyAtSend,model:'gpt-6-2-thinking',effort:'high',displayEffort:'pro'};
 for(const displayModel of ['gpt-6.1-sol','secret','gpt-6.2-other','gpt-6.2-anything']){
  const send=R.sendSnapshot({...base,displayModel});
  assert.equal(send.visibleModel,undefined);assert.equal(send.visibleEffort,undefined);
  assert.equal(send.pickerGeneration,undefined);
 }
 assert.equal(R.sendSnapshot({...base,displayModel:'gpt-6.2-sol'}).visibleModel,'gpt-6.2-sol');
});
