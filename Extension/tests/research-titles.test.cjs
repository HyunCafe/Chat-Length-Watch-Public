'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),T=require('../research-titles.js'),C=require('../core.js');
const anchor=(href,text,excluded=false)=>({getAttribute:()=>href,textContent:text,closest:()=>excluded?{}:null});
const sidebar=(links,excluded=false)=>({querySelectorAll:()=>links,closest:()=>excluded?{}:null});
const doc=(roots)=>({querySelectorAll:()=>roots});
test('only explicit terminal C/M convention is recognized',()=>{
  for(const [title,code] of [['Project (Degraded-C)','C'],['Project - Degraded-M','M'],['[Degraded-C]','C'],['Project — degraded-m','M']])assert.equal(T.codeFromTitle(title),code,title);
  for(const title of ['Project Degraded','Degraded-C discussion','NotDegraded-M','Project (Degraded-C]','Project Degraded-C Degraded-M','Project Degraded-C extra'])assert.equal(T.codeFromTitle(title),null,title);
});
test('bulk scan binds mounted sidebar titles to their own routes, excludes transcript and foreign links',()=>{
  const a=anchor('/c/aaaaaaaa','PRIVATE TITLE (Degraded-C)'),b=anchor('/g/proj/c/bbbbbbbb','PRIVATE TITLE (Degraded-M)');
  const result=T.collect(doc([sidebar([a,b,anchor('/c/cccccccc','Degraded-C',true),anchor('https://other.example/c/dddddddd','Degraded-M'),anchor('/share/eeeeeeee','Degraded-C'),anchor('/c/ffffffff','Degraded-M')]),sidebar([a,anchor('/c/ffffffff','Degraded-C')]),sidebar([anchor('/c/gggggggg','Degraded-C')],true)]),C);
  assert.deepEqual(result.labels,[{id:'aaaaaaaa',code:'C'},{id:'bbbbbbbb',code:'M'}]);
  assert.equal(JSON.stringify(result).includes('PRIVATE TITLE'),false);
});
test('scan bounds links and suppresses duplicate or conflicting copies',()=>{
  const links=Array.from({length:T.LIMIT+1},(_,i)=>anchor('/c/'+String(i).padStart(8,'0'),'Degraded'));
  const result=T.collect(doc([sidebar(links)]),C);assert.equal(result.inspected,T.LIMIT);assert.equal(result.limited,true);assert.deepEqual(result.labels,[]);
});
test('disabled recorder never scans; enabled scan retries after a case appears, skips unchanged data and hidden tabs',async()=>{
  let change,timer,active=false,hidden=false,reads=0;const requests=[];
  const page={get hidden(){return hidden;},addEventListener(){},querySelectorAll(){reads++;return [sidebar([anchor('/c/aaaaaaaa','Degraded-C')])];}};
  const chrome={storage:{local:{get:async()=>({clw_research_config_v1:{enabled:false}})},onChanged:{addListener(fn){change=fn;}}},runtime:{sendMessage:async m=>{requests.push(m);return {ok:true};}}};
  const clock={setInterval(fn){timer=fn;active=true;return 1;},clearInterval(){active=false;}};
  const ctl=T.start(page,chrome,C,clock);await new Promise(setImmediate);await ctl.scan();assert.equal(reads,0);assert.equal(active,false);
  change({clw_research_config_v1:{newValue:{enabled:true}}},'local');await new Promise(setImmediate);assert.equal(requests.length,1);
  await timer();assert.equal(requests.length,1);
  change({clw_research_case_v1_aaaaaaaa:{newValue:{caseId:'new'}}},'local');await timer();assert.equal(requests.length,2);
  hidden=true;await timer();assert.equal(requests.length,2);hidden=false;
  change({clw_research_config_v1:{newValue:{enabled:false}}},'local');await ctl.scan();assert.equal(active,false);assert.equal(requests.length,2);
});
