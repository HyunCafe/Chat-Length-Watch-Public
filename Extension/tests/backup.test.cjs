'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {loadWorker}=require('./worker-entry.cjs');
const {webcrypto}=require('node:crypto');
const C=require('../core.js');
const Backup=require('../backup.js');
const CHROME_ORIGIN='chrome-extension://test-extension/options.html';
function example(id='aaaaaaaa'){
 return {tokens:2450,userTurns:7,messages:12,ledger:[[C.fingerprint('user',id),2450,1]],
   ledgerCapped:false,revision:'safe-revision',updatedAt:1763220000000,legacy:false,importInfo:null};
}
function worker(seed={},options={}){
 let db=structuredClone(seed),listener,writeCalls=0,removeCalls=0;
 const chrome={
  runtime:{id:'test-extension',getURL:path=>'chrome-extension://test-extension/'+path,
   getManifest:()=>({version:'0.5.20'}),onMessage:{addListener(fn){listener=fn;}}},
  action:{onClicked:{addListener(){} }},
  storage:{local:{QUOTA_BYTES:options.quota??10485760,
   ...(options.keysOnly?{getKeys:async()=>Object.keys(db)}:{}),
   async get(keys){if(options.keysOnly&&keys===null)throw Error('unexpected full storage read');return keys===null?structuredClone(db):Object.fromEntries((typeof keys==='string'?[keys]:keys).filter(k=>k in db).map(k=>[k,structuredClone(db[k])]));},
   async set(patch){const next={...db,...structuredClone(patch)};
     if(options.failSet)throw Error(options.failSet===true?'disk failure':options.failSet);db=next;writeCalls++;},
   async remove(keys){removeCalls++;if(options.failRemoveOnce&&removeCalls===1)throw Error('disk busy');for(const k of (typeof keys==='string'?[keys]:keys))delete db[k];},
   async getBytesInUse(){return JSON.stringify(db).length;}}
  }
 };
 loadWorker({chrome,crypto:webcrypto,TextEncoder,URL,console});
 const sender={id:'test-extension',url:CHROME_ORIGIN};
 return {send:(m,s=sender)=>new Promise(r=>listener(m,s,v=>r(structuredClone(v)))),db:()=>structuredClone(db),
   writes:()=>writeCalls,removes:()=>removeCalls};
}
test('prompt shortcuts are editable, portable, validated and isolated from tracking records',async()=>{
 const seed={chm4_meta:{epoch:'x'},chm4_chat_aaaaaaaa:example(),unrelated:'keep'};
 const w=worker(seed),initial=(await w.send({type:'shortcuts-get'})).commands;
 assert.equal(initial[0].command,'/resume');assert.equal(w.writes(),0);
 const commands=[{command:'/resume',prompt:'Updated resume.'},{command:'/review',prompt:'Review changes.\nReport evidence.'}];
 assert.equal((await w.send({type:'shortcuts-save',expected:initial,commands})).ok,true);
 assert.deepEqual(w.db()[C.SHORTCUTS_KEY],commands);assert.deepEqual(w.db().chm4_chat_aaaaaaaa,seed.chm4_chat_aaaaaaaa);
 const before=w.db(),writes=w.writes();
 for(const bad of [[...commands,commands[0]],[{command:'/bad name',prompt:'x'}],[{command:'/empty',prompt:'   '}],[{command:'/self',prompt:'/self'}],[{command:'/bad',prompt:'x\rtext'}],[{command:'/name\n',prompt:'invalid'}],[{command:'/x',prompt:'x',extra:true}]]){
   assert.equal((await w.send({type:'shortcuts-save',expected:commands,commands:bad})).ok,false);
 }
 assert.equal((await w.send({type:'shortcuts-save',expected:initial,commands:[]})).error,'shortcuts_changed');
 const tab={id:'test-extension',frameId:0,tab:{id:1,url:'https://chatgpt.com/c/aaaaaaaa'},url:'https://chatgpt.com/c/aaaaaaaa'};
 assert.equal((await w.send({type:'shortcuts-save',expected:commands,commands:[]},tab)).ok,false);
 assert.equal((await w.send({type:'shortcuts-get'},tab)).ok,false);
 assert.deepEqual(w.db(),before);assert.equal(w.writes(),writes);
 assert.equal((await w.send({type:'shortcuts-save',expected:commands,commands})).ok,true);assert.equal(w.writes(),writes);
 const backup=(await w.send({type:'backup-export'})).backup;assert.equal(backup.schemaVersion,2);assert.deepEqual(backup.payload.commands,commands);
 const target=worker({chm4_meta:{epoch:'other'},[C.SHORTCUTS_KEY]:[{command:'/other',prompt:'Other'}]});
 assert.equal((await target.send({type:'backup-check',backup})).shortcutCount,2);
 assert.equal((await target.send({type:'backup-import',backup,confirm:'REPLACE'})).ok,true);
 assert.deepEqual(target.db()[C.SHORTCUTS_KEY],commands);assert.deepEqual(target.db().chm4_chat_aaaaaaaa,seed.chm4_chat_aaaaaaaa);
 const numeric=(await w.send({type:'usage-summary'})).summary;
 assert.equal(JSON.stringify(numeric).includes('Updated resume.'),false);
 assert.equal((await w.send({type:'shortcuts-save',expected:commands,commands:[]})).ok,true);
 assert.deepEqual((await w.send({type:'shortcuts-get'})).commands,[]);
});
test('old v1 backup preserves local shortcuts; v2 tampering and invalid templates fail closed',async()=>{
 const commands=[{command:'/test',prompt:'Keep local.'}];
 const w=worker({chm4_meta:{epoch:'x'},[C.SHORTCUTS_KEY]:commands});
 const backup=await Backup.create({chm4_chat_aaaaaaaa:example()},'0.5.33');
 const hash=async p=>Array.from(new Uint8Array(await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(p)))),b=>b.toString(16).padStart(2,'0')).join('');
 const v1=structuredClone(backup);v1.schemaVersion=1;delete v1.payload.commands;v1.sha256=await hash(v1.payload);
 assert.equal((await w.send({type:'backup-check',backup:v1})).shortcutCount,null);
 assert.equal((await w.send({type:'backup-import',backup:v1,confirm:'REPLACE'})).ok,true);
 assert.deepEqual(w.db()[C.SHORTCUTS_KEY],commands);
 const before=w.db();const tampered=structuredClone(backup);tampered.payload.commands[0].prompt='Changed';
 assert.equal((await w.send({type:'backup-import',backup:tampered,confirm:'REPLACE'})).ok,false);
 tampered.payload.commands=[{command:'/bad space',prompt:'Invalid'}];tampered.sha256=await hash(tampered.payload);
 assert.equal((await w.send({type:'backup-import',backup:tampered,confirm:'REPLACE'})).ok,false);
 assert.deepEqual(w.db(),before);
});
test('portable backup exports only supported tracking records, not unrelated data',async()=>{
 const seed={chm4_meta:{epoch:'x'},chm4_settings:C.sanitizeSettings({turnBudget:350}),
   chm4_chat_aaaaaaaa:example(),unrelated_private_value:{secret:'must never export'}};
 const w=worker(seed);const result=await w.send({type:'backup-export'});
 assert.equal(result.ok,true);assert.equal(result.count,1);
 const output=JSON.stringify(result.backup);
 assert.equal(output.includes('must never export'),false);
 assert.equal(result.backup.payload.settings.turnBudget,350);
 assert.equal(result.backup.payload.chats.aaaaaaaa.messages,12);
 assert.equal(result.backup.payload.chats.aaaaaaaa.ledger[0][0],example().ledger[0][0]);
 assert.equal((await Backup.validate(result.backup)).count,1);
});
test('compact transparency stays local, preserves prior backup shape and survives an import',async()=>{
 const data={chm4_chat_aaaaaaaa:example(),chm4_settings:{turnBudget:350}};
 const b=await Backup.create(data,'0.5.74');
 const local={...data,chm4_settings:{turnBudget:350,transparentCompact:true}};
 const display=await Backup.create(local,'0.5.75');
 assert.equal(display.schemaVersion,b.schemaVersion);
 assert.deepEqual(display.payload,b.payload);assert.equal(display.sha256,b.sha256);
 assert.ok(!Object.hasOwn(display.payload.settings,'transparentCompact'));
 display.payload.settings.transparentCompact=true;
 display.sha256=require('node:crypto').createHash('sha256').update(JSON.stringify(display.payload)).digest('hex');
 await assert.rejects(Backup.validate(display),/Invalid backup settings/);
 const w=worker({...local,chm4_meta:{epoch:'prior'}});
 assert.equal((await w.send({type:'backup-import',backup:b,confirm:'REPLACE'})).ok,true);
 assert.equal(w.db().chm4_settings.transparentCompact,true);
 assert.equal(w.db().chm4_settings.turnBudget,350);
});
test('cross-browser import restores conversations and settings and replaces stale chat keys',async()=>{
 const source=worker({chm4_meta:{epoch:'before'},chm4_settings:C.sanitizeSettings({turnBudget:410}),
  chm4_chat_aaaaaaaa:example('a'),chm4_chat_bbbbbbbb:example('b')});
 const backup=(await source.send({type:'backup-export'})).backup;
 const target=worker({chm4_meta:{epoch:'other'},chm4_settings:C.sanitizeSettings({turnBudget:150}),
  chm4_chat_cccccccc:example('c'),auxiliary:'keep'});
 const status=await target.send({type:'backup-check',backup});
 assert.equal(status.count,2);assert.equal(status.ok,true);
 const reply=await target.send({type:'backup-import',backup,confirm:'REPLACE'});
 assert.equal(reply.ok,true);assert.equal(reply.count,2);
 assert.equal(target.db().chm4_chat_cccccccc,undefined);
 assert.equal(target.db().chm4_chat_aaaaaaaa.tokens,2450);
 assert.equal(target.db().chm4_chat_bbbbbbbb.ledger.length,1);
 assert.equal(target.db().chm4_settings.turnBudget,410);
 assert.equal(target.db().auxiliary,'keep');
 assert.notEqual(target.db().chm4_meta.epoch,'other');
});
test('backup import invalidates stale tabs and keeps fresh reads valid',async()=>{
 const w=worker({chm4_meta:{epoch:'original'},chm4_settings:C.sanitizeSettings()});
 const tab={id:'test-extension',frameId:0,tab:{id:1,url:'https://chatgpt.com/c/aaaaaaaa'},url:'https://chatgpt.com/c/aaaaaaaa'};
 const old=await w.send({type:'get',id:'aaaaaaaa'},tab);
 const backup=(await Backup.create({chm4_chat_aaaaaaaa:example(),chm4_settings:C.sanitizeSettings()},'0.5.18'));
 const r=await w.send({type:'backup-import',backup,confirm:'REPLACE'});
 assert.equal(r.ok,true);
 const stale=await w.send({type:'merge',id:'aaaaaaaa',epoch:old.epoch,revision:old.record.revision,
   observations:[{id:C.fingerprint('user','new'),tokens:5,role:'user'}]},tab);
 assert.equal(stale.stale,true);assert.equal(w.db().chm4_chat_aaaaaaaa.tokens,2450);
 assert.equal((await w.send({type:'get',id:'aaaaaaaa'},tab)).record.tokens,2450);
});
test('foreign, content script, and incorrectly located extension callers cannot import',async()=>{
 const w=worker();const backup=await Backup.create({chm4_settings:C.sanitizeSettings(),chm4_chat_aaaaaaaa:example()},'0.5.18');
 const before=JSON.stringify(w.db());
 for(const sender of [{id:'other',url:CHROME_ORIGIN},
   {id:'test-extension',url:'https://chatgpt.com/c/aaaaaaaa',tab:{id:1},frameId:0},
   {id:'test-extension',url:'chrome-extension://test-extension/other.html'}]){
  const response=await w.send({type:'backup-import',backup,confirm:'REPLACE'},sender);
  assert.equal(response.ok,false);
 }
 assert.equal(JSON.stringify(w.db()),before);
});
test('bad checksum and unsupported version are rejected without touching saved data',async()=>{
 const backup=await Backup.create({chm4_settings:C.sanitizeSettings(),chm4_chat_aaaaaaaa:example()},'0.5.18');
 const w=worker({chm4_meta:{epoch:'saved'},chm4_chat_bbbbbbbb:example('b')});
 const before=JSON.stringify(w.db());
 const bad=structuredClone(backup);bad.payload.chats.aaaaaaaa.tokens=99999;
 assert.equal((await w.send({type:'backup-import',backup:bad,confirm:'REPLACE'})).ok,false);
 const wrong=structuredClone(backup);wrong.schemaVersion=45;
 assert.equal((await w.send({type:'backup-import',backup:wrong,confirm:'REPLACE'})).ok,false);
 assert.equal(JSON.stringify(w.db()),before);
});
test('invalid data shape and extra transcript field fail closed',async()=>{
 const backup=await Backup.create({chm4_settings:C.sanitizeSettings(),chm4_chat_aaaaaaaa:example()},'0.5.18');
 const unsafe=structuredClone(backup);
 unsafe.payload.chats.aaaaaaaa.transcript='private content';
 unsafe.sha256=await (async()=>{
   const bytes=new TextEncoder().encode(JSON.stringify(unsafe.payload));
   return Array.from(new Uint8Array(await webcrypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
 })();
 await assert.rejects(()=>Backup.validate(unsafe),/Unrecognized conversation field/);
});
test('replacement requires typed confirmation and preserves state on disk exhaustion',async()=>{
 const backup=await Backup.create({chm4_settings:C.sanitizeSettings(),chm4_chat_aaaaaaaa:example()},'0.5.18');
 const w=worker({chm4_meta:{epoch:'before'}},{failSet:'No space left on device'});
 const before=JSON.stringify(w.db()),writes=w.writes();
 assert.equal((await w.send({type:'backup-import',backup})).error,'confirmation_required');
 assert.equal((await w.send({type:'backup-import',backup,confirm:'REPLACE'})).error,'storage_quota');
 assert.equal(JSON.stringify(w.db()),before);assert.equal(w.writes(),writes);
});
test('failed storage write does not remove existing conversation records',async()=>{
 const backup=await Backup.create({chm4_settings:C.sanitizeSettings(),chm4_chat_aaaaaaaa:example()},'0.5.18');
 const w=worker({chm4_meta:{epoch:'existing'},chm4_chat_bbbbbbbb:example('old')},{failSet:true});
 const r=await w.send({type:'backup-import',backup,confirm:'REPLACE'});
 assert.equal(r.ok,false);assert.equal(w.db().chm4_chat_bbbbbbbb.tokens,2450);
 assert.equal(w.removes(),0);
});
test('backup format is deterministic for integrity and remains portable across extension IDs',async()=>{
 const all={chm4_chat_bbbbbbbb:example('b'),chm4_chat_aaaaaaaa:example('a'),chm4_settings:C.sanitizeSettings()};
 const a=await Backup.create(all,'0.5.18'),b=await Backup.create(all,'0.5.19');
 assert.equal(a.sha256,b.sha256);
 assert.equal(Object.keys(a.payload.chats).join(','),'aaaaaaaa,bbbbbbbb');
 assert.equal(JSON.stringify(a).includes('test-extension'),false);
 assert.equal((await Backup.validate(a)).count,2);
});

test('numeric summary is read-only, never exports identifiers, ledger, timestamps or unrelated data',async()=>{
 const seed={chm4_meta:{epoch:'stored'},chm4_settings:C.sanitizeSettings(),
   chm4_chat_aaaaaaaa:example('a'),chm4_chat_bbbbbbbb:{...example('b'),tokens:8000,userTurns:10,legacy:true,ledgerCapped:true},
   secret:{private:'do-not-include'}};
 const w=worker(seed);
 const before=JSON.stringify(w.db()),writes=w.writes();
 const r=await w.send({type:'usage-summary'});
 assert.equal(r.ok,true);
 const empty={conversations:0,estimatedVisibleTextTokens:0,estimatedTimingTokens:0,estimatedTotalTokens:0,userTurns:0,messages:0};
 assert.deepEqual(JSON.parse(JSON.stringify(r.summary)),{
   schema:'clw-observed-numeric-summary-v1',source:'local-browser-observations',
   scope:'saved-high-water-estimates-not-daily-or-total-model-usage',
   conversations:2,estimatedVisibleTextTokens:10450,estimatedTimingTokens:0,estimatedTotalTokens:10450,userTurns:17,messages:24,
   ledgerCappedConversations:1,legacyConversations:1,
   providerTokenUsageKnown:false,completeHistoryKnown:false,dayAttributionKnown:false,
   bySessionMode:{chat:empty,work:empty,unknown:{...empty,conversations:2,estimatedVisibleTextTokens:10450,
     estimatedTotalTokens:10450,userTurns:17,messages:24}}
 });
 const output=JSON.stringify(r);
 for(const privateTerm of ['aaaaaaaa','bbbbbbbb','do-not-include','updatedAt','ledger','chm4_chat_']) {
   if(privateTerm==='ledger')continue; // The allowed aggregate name ledgerCappedConversations is not a ledger.
   assert.equal(output.includes(privateTerm),false,privateTerm);
 }
 assert.equal(JSON.stringify(w.db()),before);
 assert.equal(w.writes(),writes);
});
test('numeric summary is not accessible from ChatGPT content scripts or foreign callers',async()=>{
 const w=worker({chm4_meta:{epoch:'saved'},chm4_chat_aaaaaaaa:example()});
 for(const sender of [
  {id:'other',url:CHROME_ORIGIN},
  {id:'test-extension',url:'https://chatgpt.com/c/aaaaaaaa',tab:{id:1,url:'https://chatgpt.com/c/aaaaaaaa'},frameId:0},
  {id:'test-extension',url:'chrome-extension://test-extension/other.html'}]) {
    const result=await w.send({type:'usage-summary'},sender);
    assert.equal(result.ok,false);
 }
});

test('Options can count saved chats without creating a backup, including on older browsers',async()=>{
 const seed={chm4_meta:{epoch:'x'},chm4_chat_aaaaaaaa:example(),unrelated:'ignore'};
 for(const keysOnly of [true,false]){
   const w=worker(seed,{keysOnly});
   assert.deepEqual(await w.send({type:'tracking-count'}),{ok:true,count:1});
   assert.equal(w.writes(),0);
 }
});

test('restoring an equivalent ledger preserves its research case and manual outcome',async()=>{
 const researchKey='clw_research_case_v1_aaaaaaaa';
 const log={epoch:'before',caseId:'12345678-1234-4234-9234-123456789abc',
   samples:[{u:7,t:2450,hour:1}],manualOverride:true,outcome:{code:'C',u:7,t:2450,hour:1,source:'manual'}};
 const w=worker({chm4_meta:{epoch:'before'},chm4_chat_aaaaaaaa:example(),[researchKey]:log});
 const backup=(await w.send({type:'backup-export'})).backup;
 assert.equal((await w.send({type:'backup-import',backup,confirm:'REPLACE'})).ok,true);
 const epoch=w.db().chm4_meta.epoch;
 assert.notEqual(epoch,'before');
 assert.deepEqual(w.db()[researchKey],{...log,epoch});
 assert.equal((await w.send({type:'research-list'})).cases[0].outcome,'C');
});

test('an unrelated restore never attaches old research measurements to a different ledger',async()=>{
 const key='clw_research_case_v1_aaaaaaaa';
 const study={epoch:'before',caseId:'12345678-1234-4234-9234-123456789abc',samples:[{u:7,t:2450,hour:1}]};
 const w=worker({chm4_meta:{epoch:'before'},chm4_chat_aaaaaaaa:example(),[key]:study});
 const backup=await Backup.create({chm4_chat_aaaaaaaa:example('different')},'0.5.28');
 assert.equal((await w.send({type:'backup-import',backup,confirm:'REPLACE'})).ok,true);
 assert.deepEqual(w.db()[key],study);
 assert.deepEqual((await w.send({type:'research-list'})).cases,[]);
});

test('options section links support the exact options document and preserve source restrictions',async()=>{
 const w=worker({chm4_meta:{epoch:'current'}});
 const request={type:'shortcuts-get'};
 const send=url=>w.send(request,{id:'test-extension',url});
 assert.equal((await send(CHROME_ORIGIN+'#shortcut-heading')).ok,true);
 for(const url of [CHROME_ORIGIN+'.old#shortcut-heading',CHROME_ORIGIN+'?other#x','chrome-extension://other/options.html#x']){
   assert.equal((await send(url)).ok,false);
 }
});
test('restore finishes interrupted obsolete-key cleanup before the next read, including after a restart',async()=>{
 const backup=await Backup.create({chm4_chat_aaaaaaaa:example()},'0.5.39');
 for(const restart of [false,true]){
   const w=worker({chm4_meta:{epoch:'old'},chm4_chat_bbbbbbbb:example(),unrelated:'keep'},{failRemoveOnce:true});
   const result=await w.send({type:'backup-import',backup,confirm:'REPLACE'});
   assert.equal(result.ok,false);
   assert.ok(w.db().chm4_meta.restoreCleanup);
   const next=restart?worker(w.db()):w;
   const exported=await next.send({type:'backup-export'});
   assert.deepEqual(Object.keys(exported.backup.payload.chats),['aaaaaaaa']);
   assert.equal(next.db().unrelated,'keep');
   assert.equal(next.db().chm4_meta.restoreCleanup,undefined);
 }
});
test('an older tab cannot clear a restored profile; an interrupted confirmed clear finishes without deleting templates',async()=>{
 const seed={chm4_meta:{epoch:'before'},chm4_chat_aaaaaaaa:example(),[C.SHORTCUTS_KEY]:[{command:'/quiz',prompt:'My template'}]};
 const tab={id:'test-extension',frameId:0,tab:{id:1},url:'https://chatgpt.com/c/aaaaaaaa'};
 const w=worker(seed,{failRemoveOnce:true});
 assert.equal((await w.send({type:'clear',epoch:'older'},tab)).stale,true);
 assert.deepEqual(w.db(),seed);
 assert.equal((await w.send({type:'clear',epoch:'before'},tab)).ok,false);
 const recovered=worker(w.db());
 const backup=(await recovered.send({type:'backup-export'})).backup;
 assert.deepEqual(backup.payload.chats,{});
 assert.deepEqual(backup.payload.commands,seed[C.SHORTCUTS_KEY]);
 assert.equal(recovered.db().chm4_meta.clearPending,undefined);
});

test('timing-aware backups survive export, restore and a duplicate observation',async()=>{
 const a=C.fingerprint('assistant','timed'),r=example();r.ledger.push([a,10,0,60,'reported']);
 const w=worker({chm4_meta:{epoch:'x'},chm4_chat_aaaaaaaa:r});
 const backup=(await w.send({type:'backup-export'})).backup;assert.equal(backup.schemaVersion,3);
 const target=worker({chm4_meta:{epoch:'y'}});
 assert.equal((await target.send({type:'backup-import',backup,confirm:'REPLACE'})).ok,true);
 const restored=target.db().chm4_chat_aaaaaaaa;
 assert.equal(C.timingTokens(C.mergeObservations(restored,[{id:a,role:'assistant',tokens:12,thoughtSeconds:60}],{}).ledger),600);
 const tampered=structuredClone(backup);tampered.payload.chats.aaaaaaaa.ledger.at(-1)[4]='invented';
 await assert.rejects(Backup.validate(tampered),/Invalid message ledger/);
});

test('model-aware backup preserves the estimate and enforces the format boundary',async()=>{
 const id=C.fingerprint('assistant','sol'),r=example();r.ledger.push([id,10,0,300,'reported-sol62']);
 const w=worker({chm4_meta:{epoch:'x'},chm4_chat_aaaaaaaa:r});
 const backup=(await w.send({type:'backup-export'})).backup;assert.equal(backup.schemaVersion,4);
 const target=worker({chm4_meta:{epoch:'y'}});
 assert.equal((await target.send({type:'backup-import',backup,confirm:'REPLACE'})).ok,true);
 const merged=C.mergeObservations(target.db().chm4_chat_aaaaaaaa,[{id,role:'assistant',tokens:20,thoughtSeconds:301}],{});
 assert.equal(C.timingTokens(merged.ledger),27090);
 await assert.rejects(Backup.validate({...backup,schemaVersion:3}),/Invalid message ledger/);
});

test('new timer attribution survives backup and another tab can correct the personal assumption',async()=>{
 const id=C.fingerprint('assistant','personal'),r=example();r.ledger.push([id,20,0,30,'assumed-sol62']);
 const w=worker({chm4_meta:{epoch:'x'},chm4_chat_aaaaaaaa:r});
 const backup=(await w.send({type:'backup-export'})).backup;assert.equal(backup.schemaVersion,5);
 await assert.rejects(Backup.validate({...backup,schemaVersion:4}),/Invalid message ledger/);
 const target=worker({chm4_meta:{epoch:'y'}});
 assert.equal((await target.send({type:'backup-import',backup,confirm:'REPLACE'})).ok,true);
 let restored=target.db().chm4_chat_aaaaaaaa;
 assert.equal(C.timingTokens(restored.ledger),2700);
 for(const reportSource of ['reported-other','assumed-sol62','reported']){
  restored=C.mergeObservations(restored,[{id,tokens:20,role:'assistant',thoughtSeconds:30,reportSource}],{});
  assert.equal(C.timingTokens(restored.ledger),300);
 }
});

test('schema 6 preserves configurable defaults and distinguishes Astra, unknown and mixed clocks',async()=>{
 const r=example();r.ledger.push([C.fingerprint('assistant','a47'),20,0,60,'reported-astra62']);
 const settings=C.sanitizeSettings({fallbackModel:'unknown',astraEffort:'medium',solEffort:'extra-high'});
 const b=await Backup.create({chm4_chat_aaaaaaaa:r,chm4_settings:settings},'0.5.47');
 assert.equal(b.schemaVersion,6);
 const checked=await Backup.validate(b);
 assert.deepEqual(checked.payload.settings,settings);
 await assert.rejects(Backup.validate({...b,schemaVersion:5}),/Invalid message ledger/);
 for(const [source,estimate] of [['reported-astra62',3000],['selected-astra62',3000],['assumed-astra62',3000],['reported-other',600],['mixed-tool',600]]){
  assert.equal(C.timingTokens([['x',0,0,60,source]]),estimate);
 }
 assert.equal(C.reportSource('reported-other','reported-astra62'),'reported-astra62');
 assert.equal(C.reportSource('mixed-tool','reported-astra62'),'mixed-tool');
});

test('schema 9 preserves Work elapsed seconds and replaces an earlier wait for the same reply',async()=>{
 const r=example(),id=C.fingerprint('assistant','work-answer');
 r.ledger.push([id,20,0,19,'wait']);
 assert.equal(C.timingTokens(r.ledger),70);
 const updated={...r,...C.mergeObservations(r,[{id,role:'assistant',tokens:20,thoughtSeconds:216,reportSource:'work-clock'}],{})};
 const backup=await Backup.create({chm4_chat_aaaaaaaa:updated},'0.5.52');
 assert.equal(backup.schemaVersion,9);
 const result=await Backup.validate(backup);
 assert.equal(C.timingTokens(result.payload.chats.aaaaaaaa.ledger),2160);
 await assert.rejects(Backup.validate({...backup,schemaVersion:8}),/Invalid message ledger/);
});
test('Latest backup label is confined to Chat picker observations with recognized effort',async()=>{
 const make=lastPicker=>Backup.create({chm4_chat_aaaaaaaa:{...example(),lastPicker}},'0.5.74');
 const good={model:'latest',effort:'high',mode:'chat'};
 const backup=await make(good);
 assert.equal(backup.schemaVersion,13);
 await Backup.validate(backup);
 assert.equal(C.validVersionedModel('latest'),false);
 assert.equal(C.validChatModel('latest'),false);
 assert.equal(C.planningProfile(null,{},null,null,null,good),null);
 for(const bad of [{...good,mode:'work'},{...good,effort:'unrecognized'}, {model:'latest',mode:'chat'},
   {...good,raw:'private'},{model:'latest',effort:'high'}]){
  await assert.rejects(make(bad),/Unrecognized conversation field/);
 }
 await assert.rejects(Backup.validate({...backup,schemaVersion:12}),/newer backup schema/);
});

test('worker accepts large libraries and preserves every byte across export, restore, restart and invalid import',async()=>{
 const seed={chm4_meta:{epoch:'old'},chm4_chat_aaaaaaaa:example(),chm4_settings:C.sanitizeSettings({tokenBudget:187654})};
 const w=worker(seed),expected=(await w.send({type:'shortcuts-get'})).commands;
 const commands=Array.from({length:40},(_,i)=>({command:'/template-'+i+'-x'.repeat(i),prompt:' '+i+' 🌈\n  \n'+('작업  \n'.repeat(2500))+'END-'+i+'\n'}));
 assert.equal((await w.send({type:'shortcuts-save',commands,expected})).ok,true);
 assert.deepEqual((await worker(w.db()).send({type:'shortcuts-get'})).commands,commands);
 const {backup}=await w.send({type:'backup-export'});
 assert.deepEqual(backup.payload.commands,commands);
 assert.equal(backup.sha256,require('node:crypto').createHash('sha256').update(JSON.stringify(backup.payload)).digest('hex'));
 const dest=worker({chm4_meta:{epoch:'new'}});
 assert.equal((await dest.send({type:'backup-check',backup})).shortcutCount,commands.length);
 assert.equal((await dest.send({type:'backup-import',backup,confirm:'REPLACE'})).ok,true);
 assert.deepEqual(dest.db()[C.SHORTCUTS_KEY],commands);
 assert.deepEqual(dest.db().chm4_chat_aaaaaaaa,seed.chm4_chat_aaaaaaaa);
 assert.equal(dest.db().chm4_settings.tokenBudget,187654);
 const before=dest.db();backup.payload.commands.at(-1).prompt+='changed';
 assert.equal((await dest.send({type:'backup-import',backup,confirm:'REPLACE'})).ok,false);
 assert.deepEqual(dest.db(),before);
});
test('simulated quota rejection leaves shortcuts and readings intact and permits retry',async()=>{
 const seed={chm4_meta:{epoch:'old'},chm4_chat_aaaaaaaa:example(),[C.SHORTCUTS_KEY]:[{command:'/quiz',prompt:'private'}]};
 const w=require('./worker-entry.cjs').worker(seed,{maxBytes:15000});
 const sender={id:'test-extension',url:CHROME_ORIGIN},save=prompt=>w.send({type:'shortcuts-save',expected:seed[C.SHORTCUTS_KEY],commands:[{command:'/quiz',prompt}]},sender);
 const failure=await save('x'.repeat(20000));
 assert.equal(failure.error,'storage_quota');assert.deepEqual(w.db(),seed);assert.equal(w.writes(),0);
 assert.equal((await save('x'.repeat(9000))).ok,true);assert.equal(w.db()[C.SHORTCUTS_KEY][0].prompt.length,9000);
 assert.deepEqual(w.db().chm4_chat_aaaaaaaa,seed.chm4_chat_aaaaaaaa);
});
test('restore ignores the obsolete quota but never cleans up old records before a successful write',async()=>{
 const seed={chm4_meta:{epoch:'old'},chm4_chat_bbbbbbbb:example('bbbbbbbb')};
 const commands=[{command:'/audit',prompt:'🎨'.repeat(20000)}];
 const backup=await Backup.create({[C.SHORTCUTS_KEY]:commands},'0.5.77');
 const request={type:'backup-import',backup,confirm:'REPLACE'};
 const full=worker(seed,{failSet:'QUOTA_BYTES exceeded'});
 assert.equal((await full.send(request)).error,'storage_quota');
 assert.equal(full.writes(),0);assert.equal(full.removes(),0);assert.deepEqual(full.db(),seed);
 const fits=worker(seed,{quota:1});
 assert.equal((await fits.send(request)).ok,true);
 assert.deepEqual(fits.db()[C.SHORTCUTS_KEY],commands);assert.ok(!fits.db().chm4_chat_bbbbbbbb);
});
