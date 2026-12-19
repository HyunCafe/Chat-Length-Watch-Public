'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),C=require('../core.js');
const row=(id,tokens=100,role='user')=>({id:C.fingerprint(role,id),tokens,role});
test('normal, project and GPT routes; never sidebar or shared pages',()=>{
  for(const route of ['/c/aaaaaaaa','/g/g-project/c/aaaaaaaa','/g/g-custom/c/aaaaaaaa'])assert.equal(C.chatIdFromPath(route),'aaaaaaaa');
  for(const route of ['/','/g/project','/share/aaaaaaaa','/c/short','/c/aaaaaaaa/more'])assert.equal(C.chatIdFromPath(route),null);
});
test('cross-tab overlapping observations form a union, never a sum of snapshots',()=>{
  let r=C.mergeObservations({},[row('a'),row('b',200,'assistant')],{tokens:300,messages:2,userTurns:1});
  r=C.mergeObservations(r,[row('b',200,'assistant'),row('c',30)],{tokens:230,messages:2,userTurns:1});
  assert.deepEqual(C.readCounts(r),{tokens:330,messages:3,userTurns:2});
  r=C.mergeObservations(r,[row('a'),row('b',200,'assistant')],{});assert.equal(r.tokens,330);
});
test('streaming and edits keep a conservative high water per stable message',()=>{
  let r=C.mergeObservations({},[row('a',50)],{});r=C.mergeObservations(r,[row('a',150)],{});r=C.mergeObservations(r,[row('a',20)],{});assert.equal(r.tokens,150);assert.equal(r.messages,1);
});
test('4096-ID cap cannot double count old IDs after restart',()=>{
  const rows=Array.from({length:C.LEDGER_LIMIT+100},(_,i)=>row(String(i),1));
  let r=C.mergeObservations({},rows,{});assert.equal(r.messages,C.LEDGER_LIMIT);assert.equal(r.ledgerCapped,true);
  r=JSON.parse(JSON.stringify(r));r=C.mergeObservations(r,rows.slice(0,1000),{});assert.equal(r.tokens,C.LEDGER_LIMIT);
  r=C.mergeObservations(r,[row('new',100)],{tokens:50});assert.equal(r.tokens,C.LEDGER_LIMIT);
});
test('ID-less snapshots and migrated legacy peaks are not added twice',()=>{
  let r=C.mergeObservations({tokens:1000,userTurns:10,messages:20},[row('a',100)],{tokens:100});assert.equal(r.tokens,1000);
  r=C.mergeObservations(r,[row('a',100),row('b',50)],{tokens:1000});assert.equal(r.tokens,1000);
});
test('malformed input is bounded and settings remain ordered',()=>{
  const r=C.mergeObservations(null,[{id:'bad',tokens:100},row('a',Infinity),row('b',-5)],{tokens:NaN,messages:-1});assert.equal(r.tokens,0);assert.equal(r.messages,1);
  const s=C.sanitizeSettings({warnPercent:100,criticalPercent:0,tokenBudget:'oops'});assert.ok(s.criticalPercent>s.warnPercent);assert.equal(s.tokenBudget,100000);
});
test('budget crossing is independent of rounding and dominant metric',()=>{
  assert.equal(C.computeProgress(69999,0).status,'monitoring');assert.equal(C.computeProgress(70000,0).status,'soon');assert.equal(C.computeProgress(0,162).status,'prepare');
});
test('English and non-ASCII estimator; no claim of model tokenization',()=>{assert.equal(C.approximateTokens('abcd'),1);assert.equal(C.approximateTokens('한글'),2);assert.equal(C.approximateTokens(''),0);});


test('structured v2 estimator preserves plain-text scale while recognizing token-dense structures',()=>{
  assert.equal(C.TOKEN_ESTIMATOR,'structured-text-v2');
  assert.equal(C.approximateTokens('x'.repeat(400)),100); // existing ordinary text behavior
  assert.equal(C.approximateTokens('The quick brown fox jumps over the lazy dog.'),11);
  const code='{\n  "a": 123,\n  "b": []\n}';
  const old=Math.ceil(code.length/4);
  assert.ok(C.approximateTokens(code)>old,'JSON syntax should not be treated like English letters');
  assert.equal(C.approximateTokens('🙂🙂🙂'),6);
  assert.equal(C.approximateTokens('한글'),2);
  assert.ok(C.approximateTokens('résumé café')<Math.ceil(9/4+2), 'accented Latin should not count one full token per character');
  assert.equal(C.approximateTokens(''),0);
  assert.equal(C.approximateTokens(null),0);
});

test('a higher refreshed estimate can update old per-message high water without erasing observations',()=>{
  const key=C.fingerprint('assistant','same-old-message');
  const legacy={tokens:7,userTurns:0,messages:1,ledger:[[key,7,0]]};
  const refreshed=C.mergeObservations(legacy,[{id:key,role:'assistant',tokens:12}],{});
  assert.equal(refreshed.tokens,12);
  assert.equal(refreshed.messages,1);
  const smaller=C.mergeObservations(refreshed,[{id:key,role:'assistant',tokens:4}],{});
  assert.equal(smaller.tokens,12,'past high water must survive a smaller v2 reestimate');
});

test('study UI labels normalize only bounded recognized categories',()=>{
 assert.deepEqual(C.studyModelLabel('GPT-6.2 Astra Medium'),{model:'gpt-6.2-astra',effort:'medium'});
 assert.deepEqual(C.studyModelLabel('6.2 Sol Extra High'),{model:'gpt-6.2-sol',effort:'extra-high'});
 assert.deepEqual(C.studyModelLabel('Model: GPT-6.2'),{model:'gpt-6.2',effort:null});
 assert.equal(C.studyModelLabel('GPT-6.2 private chat'),null);assert.equal(C.studyModelLabel('x'.repeat(81)),null);
 assert.equal(C.studyEffortLabel('Thinking effort: Extra High'),'extra-high');assert.equal(C.studyEffortLabel('private data'),null);assert.equal(C.studyEffortLabel('low'),'low');
});

test('structured estimates round the total once, including at exact fractional boundaries',()=>{
  for(const [text,expected] of [['1'.repeat(33),11],[' '.repeat(15),3],['\n'.repeat(20),11],['!'.repeat(20),13],['1'.repeat(34),12]]){
    assert.equal(C.approximateTokens(text),expected);
  }
});
test('exact budget crossings trigger on either driver and displayed boundaries agree',()=>{
  const settings={tokenBudget:100000,turnBudget:100,warnPercent:57,criticalPercent:63};
  for(const [tokens,turns,percent,status] of [
    [56999,0,56,'monitoring'],[57000,0,57,'soon'],[62999,0,62,'soon'],[0,63,63,'prepare'],
    [0,57,57,'soon'],[99999,0,99,'prepare'],[100000,0,100,'prepare']
  ]){
    const p=C.computeProgress(tokens,turns,settings);
    assert.equal(p.status,status);assert.equal(p.percent,percent);
    assert.equal(Math.max(p.ratios.tokens,p.ratios.turns),percent);
  }
});

test('timing and growth can prompt an earlier handoff without changing the budget',()=>{
  const users=[1,2,3].map(n=>row('u'+n,100)), replies=[1,2,3].map(n=>row('a'+n,1100,'assistant'));
  const samples=users.map((u,i)=>[i+1,[75,20,80][i],u.id,replies[i].id]);
  const ledger=C.mergeObservations({},[...users,...replies],{}).ledger;
  const cue=(tokens,turns=3,waits=samples)=>C.handoffCue(C.computeProgress(tokens,turns),{},turns,waits,ledger);
  assert.equal(cue(39000),'');assert.match(cue(40000),/2 of the last 3/);
  const fast=samples.map(s=>[s[0],8,s[2],s[3]]);
  assert.equal(cue(40000,3,fast),'');assert.equal(cue(40000,4),'');
  assert.equal(cue(40000,3,[samples[0],...fast.slice(1)]),'');
  assert.equal(cue(67599,3,fast),'');assert.match(cue(67600,3,fast),/Two more exchanges/);
  assert.equal(cue(70000),'');assert.equal(cue(95000),'');
  assert.equal(C.computeProgress(150000,0).percent,150);
});

test('growth projection accepts three consecutive matched replies even with zero timed replies',()=>{
  const users=[1,2,3].map(i=>row('user'+i,100)),replies=[1,2,3].map(i=>row('reply'+i,1100,'assistant'));
  const pairs=users.map((u,i)=>[i+1,u.id,replies[i].id,['revisited','tool','revisited'][i]]);
  const ledger=C.mergeObservations({},[...users,...replies],{}).ledger;
  assert.match(C.handoffCue(C.computeProgress(67600,3),{},3,[],ledger,pairs),/Two more exchanges/);
  assert.equal(C.handoffCue(C.computeProgress(40000,3),{},3,[],ledger,pairs),'');
  assert.equal(C.handoffCue(C.computeProgress(68000,4),{},4,[],ledger,pairs),'');
  assert.equal(C.handoffCue(C.computeProgress(68000,3),{},3,[],ledger,[...pairs.slice(0,2),[3,users[2].id,null,'open']]),'');
});

test('timing tokens persist past the three-wait window and a reported duration replaces the wait',()=>{
  let record={};
  for(let i=1;i<=5;i++){
    const u=row('u'+i),a=row('a'+i,200,'assistant'),wait=[i,60,u.id,a.id];
    record=C.mergeObservations(record,[u,a],{},wait);
    record=C.mergeObservations(JSON.parse(JSON.stringify(record)),[a],{},wait);
  }
  assert.equal(record.replyWaits.length,3);assert.equal(C.timingTokens(record.ledger),1375);
  const a=row('a1',250,'assistant');record=C.mergeObservations(record,[{...a,thoughtSeconds:12}],{});
  assert.equal(record.tokens,1550);assert.equal(C.timingTokens(record.ledger),1220);
  assert.equal(C.timingTokens([[a.id,1,0,7200,'reported']]),4096);
  assert.equal(C.timingTokens([[a.id,1,0,5,'wait']]),0);
  const u=row('u1');
  assert.equal(C.timingTokens(C.validLedger([[a.id,1,0],[u.id,1,1]],[[1,60,u.id,a.id]])),275);
  assert.equal(C.parseThoughtTime('Thought for 1m 20s'),80);
  assert.equal(C.parseThoughtTime('Thought for 1 minute and 2 seconds'),62);
  assert.equal(C.parseThoughtTime('Answer: Thought for 30s'),null);
});

test('three paired timers can predict net thinking seconds for a comparable foreground wait',()=>{
 function replay(offsets,last){
  let r={};
  [30,50,70,last].forEach((seconds,i)=>{
    const u=row('wu'+i,20,'user'),a=row('wa'+i,40,'assistant');
    if(i<3)a.thoughtSeconds=seconds-offsets[i];
    r=C.mergeObservations(r,[u,a],{},[i+1,seconds,u.id,a.id]);
  });
  return r.ledger.at(-1).slice(3);
 }
 assert.deepEqual(replay([3,5,4],45),[41,'adjusted-wait']);
 assert.deepEqual(replay([3,5,4],75),[75,'wait']);
 assert.deepEqual(replay([2,37,4],45),[45,'wait']);
 assert.deepEqual(replay([-2,4,4],45),[45,'wait']);
});

test('forecast profiles honor explicit controls, persistent per-model defaults and unsupported selections',()=>{
 const resolve=(model,effort,settings={})=>C.planningProfile({selectedModel:model,selectedEffort:effort},settings);
 assert.deepEqual(resolve(null,null),{model:'gpt-6.2-sol',effort:'high',modelAssumed:true,effortAssumed:true});
 assert.equal(resolve('gpt-6.2-astra',null).effort,'high');
 assert.equal(resolve('gpt-6.2-astra',null,{astraEffort:'medium'}).effort,'medium');
 assert.equal(resolve('gpt-6.2-astra','medium').effort,'medium');
 assert.equal(resolve('auto','high'),null);
 assert.equal(resolve(null,null,{fallbackModel:'unknown'}),null);
 assert.equal(C.studyModelLabel('GPT-6.2 Astra Max').effort,'max');
 assert.equal(C.planningProfile({},true,'gpt-6.2-astra').model,'gpt-6.2-astra');
 assert.equal(C.planningProfile({},true,'other'),null);
 assert.equal(C.planningProfile({ambiguous:true},true),null);
 assert.equal(C.studyModelLabel('GPT-6.2 Sol XHigh').effort,'extra-high');
});
test('coding scenarios predict two upcoming turns without adding examples to cumulative tokens',()=>{
 const pairs=[],ledger=[],codeIds=new Set();
 for(let i=1;i<=3;i++){
  const u=row('profile-u'+i,100),a=row('profile-a'+i,300,'assistant');
  pairs.push([i,u.id,a.id,'foreground']);ledger.push([u.id,100,1],[a.id,300,0]);codeIds.add(a.id);
 }
 const cue=(start,model,effort,ids=codeIds)=>C.handoffCue(C.computeProgress(start,3),{},3,[],ledger,pairs,{profile:C.planningProfile({selectedModel:model,selectedEffort:effort},true),codeIds:ids});
 assert.equal(cue(55000,'gpt-6.2-sol','high'),'');
 assert.match(cue(55000,'gpt-6.2-sol','extra-high'),/Sol extra-high/);
 assert.equal(cue(55000,'gpt-6.2-sol','extra-high',new Set()),'');
 assert.match(cue(60000,null,null),/inferred profile/);
 assert.equal(cue(68200,'gpt-6.2-astra','medium'),'');
 assert.match(cue(68200,'gpt-6.2-astra','high'),/Astra high/);
 assert.equal(C.timingTokens(ledger),0);
 ledger[1].push(90,'reported-sol62');ledger[3].push(90,'reported-sol62');
 assert.match(cue(55000,null,null,new Set()),/including estimated reasoning/);
});

test('native sensitivity ranges, long extrapolation and weak-timer guard',()=>{
 const estimate=(seconds,source)=>C.timingEstimate([['a',0,0,seconds,source]]);
 assert.deepEqual(estimate(60,'reported-astra62'),{point:3000,low:600,high:4200,astra:1,longNative:0,fallbackCapped:0});
 assert.equal(estimate(600,'reported-sol62').point,54000);
 assert.equal(estimate(600,'reported-sol62').longNative,1);
 assert.equal(estimate(86400,'reported-sol62').high,128000);
 assert.equal(estimate(86400,'reported').point,4096);
 assert.equal(estimate(86400,'reported').fallbackCapped,1);
});
test('model-switch scenario scales upcoming assistant output only with matched coding evidence',()=>{
 const ledger=[],pairs=[],sendProfiles=new Map(),codeIds=new Set();
 const baseline=C.planningProfile({selectedModel:'gpt-6.2-astra',selectedEffort:'medium'});
 const profile=C.planningProfile({selectedModel:'gpt-6.2-astra',selectedEffort:'max'});
 for(let n=1;n<=3;n++){
  const u=row('user'+n),a=row('answer'+n,1000,'assistant');pairs.push([n,u.id,a.id,'foreground']);codeIds.add(a.id);
  ledger.push([u.id,100,1],[a.id,1000,0,20,'reported-astra62']);sendProfiles.set(a.id,baseline);
 }
 const cue=()=>C.handoffCue(C.computeProgress(60000,3),{},3,[],ledger,pairs,{profile,codeIds,sendProfiles});
 assert.match(cue(),/benchmark output ratios/);
 sendProfiles.clear();assert.equal(cue(),'');
 assert.equal(C.timingTokens(ledger),3000);
});
