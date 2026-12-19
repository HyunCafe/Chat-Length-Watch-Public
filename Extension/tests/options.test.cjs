'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

function deferred(){
  let resolve,reject;
  const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
  return {promise,resolve,reject};
}
function harness({organizerWorker,sendBackup,memory,saveResponse,library=null,saved=[],backup={payload:{chats:{}}},researchCases=[],researchReport={schema:'clw-opt-in-research-v1',cases:[]},sendUsage,sendResearch}={}){
  const requests=[];let lastSave=null;
  const checks=[],imports=[],downloads=[],blobs=[],revoked=[],timers=[];
  class Element{
    constructor(){this.classList={toggle(){},add(){},remove(){}};this.attrs={};this.handlers={};this.textContent='';this.style={};this.disabled=false;this.value='';this.files=[];this.children=[];this.checked=false;}
    append(v){this.appendChild(v);}
    appendChild(v){this.children.push(v);}
    replaceChildren(){this.children=[];this.value='';}
    addEventListener(name,fn){this.handlers[name]=fn;}
    fire(name,event={target:this}){return this.handlers[name](event);}
    click(){downloads.push(this.download);}
    focus(){this.focused=true;}
    setAttribute(k,v){this.attrs[k]=v;}
    removeAttribute(k){delete this.attrs[k];}
    remove(){}
  }
  const elements=Object.fromEntries(['restore-actions','research-scan','status','usage-status','research-status','import-status','import','confirmation','current','export','file','preview','usage-refresh','usage-export','usage-current','research-enabled','research-current','research-refresh','research-case','research-mark-c','research-mark-m','research-mark-ongoing','research-correct-closure','research-export','research-confirm','research-clear','shortcut-index','shortcut-count','shortcut-choices','shortcut-remove','shortcut-empty','shortcut-list','shortcut-add','shortcut-save','shortcut-reload','shortcut-status','library-link','library-unlink','library-download','library-status'].map(id=>[id,new Element()]));
  if(organizerWorker){
    const html=fs.readFileSync(require.resolve('../options.html'),'utf8');
    for(const [,id] of html.matchAll(/ id="([^"]+)"/g))elements[id]??=new Element();
    elements.organizer.hidden=true;elements['show-prompts'].value='manual';
  }
  elements['usage-export'].disabled=true;
  const document={querySelector:()=>null,getElementById:id=>elements[id],createElement:()=>new Element(),body:{appendChild(){}}};
  const chrome={storage:{onChanged:{addListener(){}}},runtime:{sendMessage:m=>{
    if(organizerWorker&&m.type.startsWith('shortcuts-'))return organizerWorker.send(m,{id:'test-extension',url:'chrome-extension://test-extension/options.html'});
    requests.push(m.type);
    if(sendBackup&&m.type.startsWith('backup-'))return sendBackup(m);
    if(sendResearch&&m.type.startsWith("research-"))return sendResearch(m);
    if(m.type==='tracking-count')return Promise.resolve({ok:true,count:2});
    if(m.type==='backup-export')return Promise.resolve({ok:true,count:2,backup});
    if(m.type==='shortcuts-get')return Promise.resolve({ok:true,commands:saved});
    if(m.type==='shortcuts-save'){lastSave=JSON.parse(JSON.stringify(m));return Promise.resolve(saveResponse||{ok:true,commands:m.commands});}
    if(m.type==='research-config')return Promise.resolve({ok:true,config:{enabled:false}});
    if(m.type==='research-list')return Promise.resolve({ok:true,cases:researchCases});
    if(m.type==='research-export')return Promise.resolve({ok:true,report:researchReport});
    if(m.type==='research-enable')return Promise.resolve({ok:true,config:{enabled:m.enabled}});
    if(m.type==='usage-summary')return sendUsage?sendUsage(m):Promise.resolve({ok:true,summary:{conversations:2,estimatedVisibleTextTokens:150000,userTurns:120,messages:250}});
    if(m.type==='backup-check'){
      const d=deferred();checks.push({name:m.backup.name,...d});return d.promise;
    }
    if(m.type==='backup-import'){imports.push(m.backup.name);return Promise.resolve({ok:true,count:1});}
    throw Error('Unexpected action '+m.type);
  }}};
  const URL={createObjectURL:blob=>{blobs.push(blob);return "blob:test-"+blobs.length;},revokeObjectURL:url=>revoked.push(url)};
  vm.runInNewContext(fs.readFileSync(require.resolve('../options.js'),'utf8'),{
    CLWOrganizer:organizerWorker?require('../organizer.js'):undefined,Option:class {constructor(label,value){this.textContent=label;this.value=value;}},
    TextEncoder,crypto:require('node:crypto').webcrypto,chrome,document,URL,Blob,performance:{memory},ChatHandoffMeterCore:require('../core.js'),window:{prompt:()=> 'Daily practice',addEventListener(){},matchMedia:()=>({matches:false,addEventListener(){}}),confirm:()=>true,showSaveFilePicker:async()=>({name:'Example.md',kind:'file'})},ChatLengthWatchPromptLibrary:{...require('../prompt-library.js'),browserController:()=>library},setTimeout(fn,ms){timers.push({fn,ms});},console,
  },{filename:'options.js'});
  return {
    elements,requests,checks,imports,downloads,blobs,revoked,timers,lastSave:()=>lastSave,
    choose(name){elements.file.files=[{size:100,text:async()=>JSON.stringify({name})}];return elements.file.fire('change');},
    valid(name){const entry=checks.find(x=>x.name===name);assert.ok(entry,`No validation started for ${name}`);
      entry.resolve({ok:true,count:1,createdAt:'2026-11-15T12:00:00Z',sourceVersion:'0.5.19'});},
    invalid(name){const entry=checks.find(x=>x.name===name);assert.ok(entry);entry.reject(Error('bad file'));},
  };
}
async function tick(){await new Promise(resolve=>setImmediate(resolve));}

test('later selected backup wins even if earlier validation completes afterward',async()=>{
  const h=harness();
  h.choose('A');await tick();
  h.choose('B');await tick();
  h.valid('B');await tick();
  h.elements.confirmation.value='REPLACE';h.elements.confirmation.fire('input');
  assert.equal(h.elements.import.disabled,false);
  h.valid('A');await tick();
  assert.equal(h.elements.import.disabled,false);
  await h.elements.import.fire('click');
  assert.deepEqual(h.imports,['B']);
});

test('stale rejection cannot hide newer valid backup or change import target',async()=>{
  const h=harness();
  h.choose('A');await tick();h.choose('B');await tick();
  h.valid('B');await tick();h.invalid('A');await tick();
  assert.match(h.elements.preview.textContent,/Validated:/);
  h.elements.confirmation.value='REPLACE';h.elements.confirmation.fire('input');
  await h.elements.import.fire('click');
  assert.deepEqual(h.imports,['B']);
});

test('a new file selection clears the previous confirmation and disables import pending validation',async()=>{
  const h=harness();
  h.choose('A');await tick();h.valid('A');await tick();
  h.elements.confirmation.value='REPLACE';h.elements.confirmation.fire('input');
  assert.equal(h.elements.import.disabled,false);
  h.choose('B');await tick();
  assert.equal(h.elements.import.disabled,true);
  assert.equal(h.elements.confirmation.value,'');
});

test('late file.read result cannot start validation for an old selection',async()=>{
  const h=harness();
  const pending=deferred();
  h.elements.file.files=[{size:100,text:()=>pending.promise}];
  const old=h.elements.file.fire('change');
  h.choose('B');await tick();h.valid('B');await tick();
  pending.resolve(JSON.stringify({name:'A'}));await old;await tick();
  assert.equal(h.checks.some(x=>x.name==='A'),false);
  h.elements.confirmation.value='REPLACE';h.elements.confirmation.fire('input');
  await h.elements.import.fire('click');
  assert.deepEqual(h.imports,['B']);
});

test('export filename includes UTC time instead of day alone',async()=>{
  const h=harness();await tick();
  await h.elements.export.fire('click');
  assert.equal(h.downloads.length,1);
  assert.match(h.downloads[0],/^Chat-Length-Watch-Tracking-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z\.json$/);
});

test('numeric usage snapshot can be read and downloaded without touching import controls',async()=>{
  const h=harness();
  assert.equal(h.elements['usage-export'].disabled,true);
  await h.elements['usage-refresh'].fire('click');
  assert.equal(h.elements['usage-export'].disabled,false);
  assert.match(h.elements['usage-current'].textContent,/150,000/);
  assert.match(h.elements['usage-current'].textContent,/Not daily usage/);
  await h.elements['usage-export'].fire('click');
  assert.equal(h.downloads.length,1);
  assert.match(h.downloads[0],/Numeric-Summary/);
  assert.deepEqual(h.imports,[]);
});


test('numeric export reads the latest worker estimate after a previously refreshed clock changes',async()=>{
 const {worker}=require('./worker-entry.cjs');
 const w=worker({chm4_meta:{epoch:'observed'}});
 const {record,epoch}=await w.send({type:'get',id:'aaaaaaaa'});
 const reply={id:'0011223344556677',role:'assistant',tokens:42};
 const observe=(seconds,reportSource)=>w.send({type:'merge',id:'aaaaaaaa',epoch,revision:record.revision,
   observations:[{...reply,thoughtSeconds:seconds,reportSource}]});
 await observe(216,'work-clock-astra62');
 const h=harness({sendUsage:m=>w.send(m,{id:'test-extension',url:'chrome-extension://test-extension/options.html'})});
 await h.elements['usage-refresh'].fire('click');
 assert.match(h.elements['usage-current'].textContent,/2,376 timing/);
 await observe(12,'reported-astra62');
 await h.elements['usage-export'].fire('click');
 const summary=JSON.parse(await h.blobs[0].text());
 assert.deepEqual([summary.estimatedVisibleTextTokens,summary.estimatedTimingTokens,summary.estimatedTotalTokens],[42,600,642]);
 assert.match(h.elements['usage-current'].textContent,/600 timing/);
});

test('all three JSON download paths preserve distinct payloads, formatting, filenames and URL cleanup',async()=>{
 const researchReport={schema:'clw-opt-in-research-v1',cases:[{caseId:'12345678-1234-4234-9234-123456789abc',samples:[{userTurns:1,estimatedVisibleTokens:42,observedHour:100,historyJump:false}],outcome:null}]};
 const h=harness({researchReport,researchCases:[{caseId:researchReport.cases[0].caseId,observedHour:100,userTurns:1,estimatedTokens:42,outcome:null}]});await tick();
 await h.elements.export.fire('click');
 await h.elements['usage-refresh'].fire('click');await h.elements['usage-export'].fire('click');
 assert.equal(h.elements['research-export'].disabled,false,'populated case list enables export');
 await h.elements['research-export'].fire('click');
 assert.equal(h.downloads.length,3);assert.equal(h.blobs.length,3);
 const names=['Tracking','Numeric-Summary','Prospective-Research'];
 const payloads=[{payload:{chats:{}}},{conversations:2,estimatedVisibleTextTokens:150000,userTurns:120,messages:250},researchReport];
 for(let i=0;i<3;i++){
   assert.ok(h.downloads[i].startsWith('Chat-Length-Watch-'+names[i]+'-'));
   assert.match(h.downloads[i],/\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z\.json$/);
   assert.equal(h.blobs[i].type,'application/json');
   assert.equal(await h.blobs[i].text(),JSON.stringify(payloads[i],null,i===0?0:2)+'\n');
 }
 assert.equal(h.revoked.length,0);assert.equal(h.timers.length,3);
 for(const t of h.timers){assert.equal(t.ms,5000);t.fn();}
 assert.deepEqual(h.revoked,['blob:test-1','blob:test-2','blob:test-3']);
});

test('opening Options shows the saved count without requesting an export',async()=>{
 const h=harness();await tick();
 assert.match(h.elements.current.textContent,/2 saved conversations/);
 assert.equal(h.requests.includes('backup-export'),false);
});

test('Options adds a prompt shortcut and saves explicitly without exporting history',async()=>{
 const h=harness();await tick();
 assert.equal(h.elements['shortcut-add'].disabled,false);
 h.elements['shortcut-add'].fire('click');
 const row=h.elements['shortcut-list'].children[0];
 row.children[1].children[0].value='/review';row.children[2].children[0].value='Review changes.';
 assert.equal(h.requests.includes('shortcuts-save'),false);
 await h.elements['shortcut-save'].fire('click');
 assert.match(h.elements['shortcut-status'].textContent,/Saved 1 shortcut/);
 assert.equal(h.elements['shortcut-list'].children[0].children[1].children[0].value,'/review');
 assert.equal(h.requests.includes('backup-export'),false);
});

test('tracking export mirrors exactly the validated snapshot, not the unsaved editor or another storage read',async()=>{
  const commands=[{command:'/check',prompt:'Saved snapshot'}];
  const backup={createdAt:'2026-12-02T18:00:00Z',payload:{commands,chats:{private:'not markdown'}}};
  const lease={id:'link',handle:{name:'Example.md'}},calls=[];
  const library={get:async()=>lease,access:async()=>lease,sync:async(...args)=>{calls.push(args);return {name:'Example.md',changed:true};}};
  const h=harness({library,backup,saved:[{command:'/check',prompt:'Older editor snapshot'}]});await tick();
  h.elements['shortcut-list'].children[0].children[2].children[0].value='Unsaved text';
  await h.elements.export.fire('click');
  assert.deepEqual(calls,[[lease,commands,backup.createdAt]]);
  assert.equal(await h.blobs[0].text(),JSON.stringify(backup)+'\n');
  assert.equal(h.downloads.length,1);
  assert.match(h.elements['library-status'].textContent,/Updated and verified/);
});

test('denied file access or failed mirror never suppresses the existing tracking backup',async()=>{
  for(const denied of [true,false]){
    const lease={handle:{name:'Example.md'}};
    const library={get:async()=>lease,access:async()=>{if(denied)throw Error('Access denied');return lease;},sync:async()=>{throw Error('Disk write failed');}};
    const h=harness({library});await tick();
    await h.elements.export.fire('click');
    assert.equal(h.downloads.length,1);
    assert.match(h.elements.status.textContent,/Backup prepared/);
    assert.match(h.elements['library-status'].textContent,/Tracking JSON prepared; Markdown not updated/);
    assert.equal(h.elements.export.disabled,false);
  }
});

test('download-only mirror is separate, prompts-only, and available without linking support',async()=>{
  const h=harness({saved:[{command:'/check',prompt:'Private prompt'}]});await tick();
  assert.equal(h.elements['library-link'].disabled,true);
  await h.elements['library-download'].fire('click');
  assert.deepEqual(h.downloads,['Prompt Library.md']);
  assert.match(await h.blobs[0].text(),/# Prompt Library\n[\s\S]*Private prompt/);
  assert.equal(h.requests.includes('backup-export'),false);
});

test('link initializes from saved shortcuts, and unlink does not touch tracking or shortcuts',async()=>{
  const saved=[{command:'/check',prompt:'Saved prompt'}],calls=[];
  const library={get:async()=>null,link:async(h,commands)=>{calls.push([h,commands]);return {name:h.name,changed:true};},unlink:async()=>{calls.push('unlink');}};
  const h=harness({saved,library});await tick();
  h.elements['shortcut-list'].children[0].children[2].children[0].value='Unsaved prompt';
  await h.elements['library-link'].fire('click');
  assert.equal(JSON.stringify(calls[0]),JSON.stringify([{name:'Example.md',kind:'file'},saved]));
  assert.match(h.elements['library-status'].textContent,/Linked and verified: Example.md/);
  await h.elements['library-unlink'].fire('click');
  assert.equal(calls[1],'unlink');
  assert.match(h.elements['library-status'].textContent,/was not deleted/);
  assert.equal(h.requests.includes('backup-export'),false);
});

test('legacy order is indexed alphabetically and renaming preserves the selected draft and worker snapshot',async()=>{
 const saved=[{command:'/resume',prompt:'Resume'},{command:'/clarify',prompt:'Classify'},{command:'/check',prompt:'Check'}];
 const h=harness({saved});await tick();
 const el=h.elements, index=el['shortcut-index'], rows=el['shortcut-list'].children;
 const names=()=>index.children.map(option=>option.textContent);
 assert.deepEqual(names(),['/check','/clarify','/resume']);
 assert.equal(el['shortcut-save'].disabled,true);
 assert.equal(rows[2].hidden,false);
 index.value=index.children[2].value;index.fire('change');
 assert.equal(rows[0].hidden,false);
 const name=rows[0].children[1].children[0],prompt=rows[0].children[2].children[0];
 name.value='/audit';name.fire('input');prompt.value='Preserve\nmy draft';prompt.fire('input');
 assert.deepEqual(names(),['/audit','/check','/clarify']);
 assert.equal(rows[0].hidden,false);
 const oldIndex=index.value;index.value=index.children[2].value;index.fire('change');
 index.value=oldIndex;index.fire('change');assert.equal(prompt.value,'Preserve\nmy draft');
 await el['shortcut-save'].fire('click');
 assert.deepEqual(h.lastSave().expected,saved);
 assert.deepEqual(h.lastSave().commands.map(r=>r.command),['/audit','/check','/clarify']);
 assert.equal(h.lastSave().commands[0].prompt,'Preserve\nmy draft');
 assert.equal(el['shortcut-save'].disabled,true);
});
test('invalid hidden draft is revealed on save and no partial batch is written',async()=>{
 const h=harness({saved:[{command:'/z',prompt:'last'},{command:'/a',prompt:'first'}]});await tick();
 const e=h.elements,rows=e['shortcut-list'].children;
 rows[0].children[2].children[0].value='';
 await e['shortcut-save'].fire('click');
 assert.equal(rows[0].hidden,false);
 assert.match(e['shortcut-status'].textContent,/Not saved/);
 const field=rows[0].children[2].children[0];
 assert.equal(field.focused,true);assert.equal(field.attrs['aria-describedby'],'shortcut-status');assert.equal(field.attrs['aria-invalid'],'true');
 field.value='corrected';field.fire('input');assert.equal(field.attrs['aria-invalid'],undefined);
 assert.equal(h.requests.includes('shortcuts-save'),false);
});


test('both command pickers select the same draft and removal is staged until Save',async()=>{
  const h=harness({saved:[{command:'/z',prompt:'Last'},{command:'/a',prompt:'First'}]});
  await tick();
  const e=h.elements, choices=e['shortcut-choices'], picker=e['shortcut-index'];
  const radio=i=>choices.children[i].children[0];
  assert.equal(radio(0).checked,true);
  radio(1).checked=true;
  radio(1).fire('change');
  assert.equal(picker.value,radio(1).value);
  assert.equal(radio(0).checked,false);
  picker.value=radio(0).value;
  picker.fire('change');
  assert.equal(radio(0).checked,true);
  const remove=e['shortcut-remove'];
  remove.fire('click');
  assert.equal(choices.children.length,1);
  assert.equal(radio(0).focused,true);
  assert.equal(h.lastSave(),null);
  remove.fire('click');
  assert.equal(remove.disabled,true);
  assert.equal(e['shortcut-add'].focused,true);
  await e['shortcut-save'].fire('click');
  assert.deepEqual(h.lastSave().commands,[]);
});

test('changing the restore file clears the old verdict and locks confirmation until validated',async()=>{
 const h=harness();await tick();const e=h.elements;
 assert.equal(e.confirmation.disabled,true);
 h.choose('A');await tick();h.valid('A');await tick();
 assert.match(e.preview.textContent,/Validated/);assert.equal(e['restore-actions'].hidden,false);assert.equal(e.confirmation.disabled,false);
 e['import-status'].textContent='Previous restore completed.';
 h.choose('B');await tick();
 assert.equal(e['import-status'].textContent,'');assert.equal(e.confirmation.disabled,true);assert.equal(e['restore-actions'].hidden,true);
 h.invalid('B');await tick();assert.equal(e.confirmation.disabled,true);assert.equal(e.import.disabled,true);
});

test('usage display distinguishes seconds-only clocks from a fully priced timing estimate',async()=>{
 const h=harness({sendUsage:async()=>({ok:true,summary:{conversations:1,userTurns:3,
  estimatedVisibleTextTokens:500,estimatedTimingTokens:60,estimatedTotalTokens:560,unprofiledTimers:2}})});
 await h.elements['usage-refresh'].fire('click');
 assert.match(h.elements['usage-current'].textContent,/2 timers recorded in seconds only/);
});

test('research download preserves actual worker comparisons, version and privacy boundaries',async()=>{
 const {worker}=require('./worker-entry.cjs'),C=require('../core.js');
 const a=C.fingerprint('assistant','answer'),u=C.fingerprint('user','question');
 const chat={revision:'r',userTurns:1,messages:2,tokens:6500,ledger:[[u,3500,1],[a,3000,0,60,'reported-astra62']],replyPairs:[[1,u,a,'foreground']]};
 const seed={chm4_meta:{epoch:'test'},chm4_chat_aaaaaaaa:chat,clw_research_config_v1:{enabled:true}};
 let w=worker(seed);
 const read={type:'research-event',kind:'observe',id:'aaaaaaaa',epoch:'test',revision:'r',coverage:'partial',policy:[10000,100,70,90],u:1,t:6500};
 assert.equal((await w.send(read)).ok,true);
 const db=w.db();Object.assign(db.chm4_chat_aaaaaaaa,{userTurns:2,tokens:6700});
 w=worker(db);
 assert.equal((await w.send({...read,kind:'D',u:2,t:6700})).ok,true);
 const h=harness({sendResearch:m=>w.send(m,{id:'test-extension',url:'chrome-extension://test-extension/options.html'})});await tick();
 assert.equal(h.elements['research-export'].disabled,false);
 await h.elements['research-export'].fire('click');
 const text=await h.blobs[0].text(),report=JSON.parse(text);
 assert.equal(report.sourceVersion,require('../manifest.json').version);
 assert.deepEqual(report.eventStudy.comparison.timingAdded.lifetime.D,{paired:1,extraWarnings:1});
 assert.equal(report.eventStudy.degradationToClosure[0].closure,null);
 for(const key of ['"aaaaaaaa"',a,u,'chatgpt.com'])assert.ok(!text.includes(key));
});

test('paste and save preserve complete drafts on both sides of the old 8K limit',async()=>{
 for(const n of [7999,8000,8001,65537]){
  const h=harness({saved:[{command:'/review-draft',prompt:'original'}]});await tick();
  const e=h.elements,row=e['shortcut-list'].children[0],field=row.children[2].children[0];
  const end='\n\n끝💡\n  indented\n',long='x'.repeat(n-end.length)+end;
  field.value=field.maxLength>0?long.slice(0,field.maxLength):long;field.fire('input');
  assert.equal(field.value,long);
  assert.doesNotMatch(row.children[2].children[1].textContent,/\/|over limit/i);
  await e['shortcut-save'].fire('click');
  assert.match(e['shortcut-status'].textContent,/Saved 1 shortcut/);
  assert.equal(h.lastSave().commands[0].prompt,long);
  assert.equal(e['shortcut-list'].children[0].children[2].children[0].value,long);
 }
});
test('more than 32 commands, long aliases, and unsuccessful saves preserve drafts',async()=>{
 const saved=Array.from({length:32},(_,i)=>({command:'/p'+i,prompt:'original'}));
 const h=harness({saved,saveResponse:{ok:false,error:'storage_quota',detail:'QUOTA_BYTES'}});await tick();
 const e=h.elements;
 assert.equal(e['shortcut-add'].disabled,false);
 e['shortcut-add'].fire('click');
 const row=e['shortcut-list'].children.at(-1),alias=row.children[1].children[0],field=row.children[2].children[0];
 alias.value='/audit-'+'a'.repeat(60);alias.fire('input');
 const long='🌸'.repeat(40000)+'FINISH';
 field.value=long;field.fire('input');
 await e['shortcut-save'].fire('click');
 assert.match(e['shortcut-status'].textContent,/storage.*full/i);
 assert.equal(h.lastSave().commands.length,33);
 assert.equal(field.value,long);assert.equal(e['shortcut-save'].disabled,false);
 assert.deepEqual(h.lastSave().expected,saved);
 assert.equal(e['shortcut-list'].children.length,33);
});
test('Unicode counter is informational and undoing an edit clears unsaved status',async()=>{
 const h=harness({saved:[{command:'/one',prompt:'a🌊한'}]});await tick();
 const e=h.elements,row=e['shortcut-list'].children[0],field=row.children[2].children[0],count=row.children[2].children[1];
 assert.equal(count.textContent,'3 characters');
 field.value+='!';field.fire('input');assert.equal(e['shortcut-save'].disabled,false);
 field.value='a🌊한';field.fire('input');assert.equal(e['shortcut-save'].disabled,true);
 assert.equal(e['shortcut-status'].textContent,'All changes saved');
});

test('Options distinguishes clearing a label from excluding a timed block through download',async()=>{
 const {worker}=require('./worker-entry.cjs');
 const w=worker({chm4_meta:{epoch:'test'},chm4_chat_aaaaaaaa:{revision:'r',userTurns:1,messages:2,tokens:420},
   clw_research_config_v1:{enabled:true}});
 const sendResearch=m=>w.send(m,{id:'test-extension',url:'chrome-extension://test-extension/options.html'});
 const read={type:'research-event',kind:'observe',id:'aaaaaaaa',epoch:'test',revision:'r',coverage:'partial',policy:[100000,180,70,90],u:1,t:420};
 assert.ok((await w.send(read)).ok);
 assert.ok((await w.send({...read,kind:'C',notice:true})).ok);
 const h=harness({sendResearch});await tick();
 const e=h.elements;
 e['research-case'].value=e['research-case'].children[1].value;
 await e['research-case'].fire('change');
 assert.equal(e['research-correct-closure'].hidden,false);
 await e['research-mark-ongoing'].fire('click');
 assert.match(e['research-current'].textContent,/0 labeled · 1 timed block/);
 assert.equal((await sendResearch({type:'research-export'})).report.eventStudy.comparison.elapsed.C.outcomes,1);
 await e['research-correct-closure'].fire('click');
 assert.match(e['research-current'].textContent,/0 labeled · 0 timed block/);
 assert.equal(e['research-correct-closure'].hidden,true);
 await e['research-export'].fire('click');
 const exported=JSON.parse(await h.blobs[0].text());
 assert.equal(exported.eventStudy.comparison.elapsed.C.outcomes,0);
 assert.equal(exported.eventStudy.cases[0].excludedClosures[0].source,'chatgpt-notice');
});

test('Options exports, validates and restores a >16 MiB tracking file through the worker',async()=>{
 const {worker}=require('./worker-entry.cjs'),C=require('../core.js');
 const sender={id:'test-extension',url:'chrome-extension://test-extension/options.html'};
 const commands=[{command:'/large',prompt:'X'.repeat(17*1024*1024)+' saved end'}];
 const source=worker({chm4_meta:{epoch:'one'},chm4_chat_aaaaaaaa:{tokens:345,ledger:[]},[C.SHORTCUTS_KEY]:commands});
 const old={chm4_meta:{epoch:'two'},chm4_chat_bbbbbbbb:{tokens:4},unrelated:'keep'};
 const dest=worker(old);
 const h=harness({sendBackup:m=>(m.type==='backup-export'?source:dest).send(m,sender)});
 const e=h.elements;await tick();
 await e.export.fire('click');
 assert.equal(h.blobs.length,1,e.status.textContent);
 assert.ok(h.blobs[0].size>16*1024*1024);
 e.file.files=[h.blobs[0]];await e.file.fire('change');
 assert.match(e.preview.textContent,/Validated: 1 saved/);
 assert.deepEqual(dest.db(),old);
 assert.equal(e.import.disabled,true);
 e.confirmation.value='REPLACE';e.confirmation.fire('input');
 assert.equal(e.import.disabled,false);
 await e.import.fire('click');
 assert.match(e['import-status'].textContent,/Restored 1/);
 assert.deepEqual(dest.db()[C.SHORTCUTS_KEY],commands);
 assert.equal(dest.db().chm4_chat_aaaaaaaa.tokens,345);
 assert.equal(dest.db().chm4_chat_bbbbbbbb,undefined);
 assert.equal(dest.db().unrelated,'keep');
 const tampered=JSON.parse(await h.blobs[0].text());
 tampered.payload.chats.aaaaaaaa.tokens++;
 const writes=dest.writes();
 e.file.files=[new Blob([JSON.stringify(tampered)])];await e.file.fire('change');
 assert.match(e['import-status'].textContent,/checksum mismatch/i);
 assert.equal(e.import.disabled,true);assert.equal(dest.writes(),writes);
});
test('insufficient estimated heap blocks the file read and leaves restore disabled',async()=>{
 const h=harness({memory:{jsHeapSizeLimit:1000,usedJSHeapSize:900}});await tick();
 let reads=0;h.elements.file.files=[{size:200,text(){reads++;}}];
 await h.elements.file.fire('change');
 assert.equal(reads,0);assert.equal(h.elements.import.disabled,true);
 assert.match(h.elements['import-status'].textContent,/memory/);
});

test('group editing, drag and drop, favorite, search and backup round-trip against the real worker',async()=>{
 const {worker}=require('./worker-entry.cjs'),C=require('../core.js'),O=require('../organizer.js');
 const commands=[{command:'/quiz',prompt:'Save things'},{command:'/audit',prompt:'Review things'}];
 const w=worker({chm4_meta:{epoch:'test'},[C.SHORTCUTS_KEY]:commands});
 await w.send({type:'shortcut-used',command:'/quiz'});
 const h=harness({organizerWorker:w});await tick();
 const e=h.elements;
 e['group-view'].fire('click');assert.equal(e.columns.children.length,6);
 e['new-group'].fire('click');assert.equal(e.columns.children.length,7);
 const original=e.columns.children[0].children[1],last=e.columns.children.at(-1);
 original.fire('dragstart',{dataTransfer:{setData(){}}});
 last.fire('drop',{preventDefault(){},target:{closest:()=>null}});
 e.columns.children.at(-1).children[1].children[0].children[1].fire('click');
 assert.equal(e['shortcut-save'].disabled,false);await e['shortcut-save'].fire('click');
 assert.match(e['shortcut-status'].textContent,/Saved 2/);
 assert.equal(w.db()[O.LAYOUT].items.find(r=>r.command==='/quiz').group,6);
 assert.equal(w.db()[O.LAYOUT].items.find(r=>r.command==='/quiz').star,true);
 const next=harness({organizerWorker:worker(w.db())});await tick();
 const f=next.elements;f['group-view'].fire('click');
 f['find-prompt'].value='daily save';f['find-prompt'].fire('input');
 assert.match(f['board-help'].textContent,/1 of 2/);
 f.columns.children[6].children[1].children[0].children[0].fire('click');
 assert.equal(f['pick-group'].value,'6');assert.equal(f['star-prompt'].textContent,'★ Favorite');
 assert.match(f['prompt-usage'].textContent,/1 lifetime/);
 await f['board-export'].fire('click');const text=await next.blobs.at(-1).text();
 const target=worker({chm4_meta:{epoch:'another'}}),restore=harness({organizerWorker:target});await tick();
 const file=restore.elements['board-file'];file.files=[{text:async()=>text.replace('Save things','changed')}];
 await file.fire('change');assert.match(restore.elements['shortcut-status'].textContent,/damaged/);assert.equal(target.writes(),0);
 file.files=[{text:async()=>text}];await file.fire('change');
 assert.equal(restore.elements['shortcut-status'].textContent,'Restored shortcuts and usage.');
 for(const k of [C.SHORTCUTS_KEY,O.LAYOUT,O.USAGE])assert.deepEqual(target.db()[k],w.db()[k]);
 assert.equal(target.db().chm4_meta.epoch,'another');
});
