/* Single serialized writer. A separate key per chat avoids rewriting every ledger on a streamed reply. */
'use strict';
importScripts('core.js','organizer.js','backup.js','research.js','research-worker.js');
const C=globalThis.ChatHandoffMeterCore,R=globalThis.ChatLengthWatchResearch;
const META='chm4_meta', SETTINGS='chm4_settings', PREFIX='chm4_chat_';
const CHAT_CHOICES=new Map([
  ['chat-model',['chatModel','model',C.validChatModel,'auto']],
  ['chat-effort',['chatEffort','effort',choice=>C.STUDY_EFFORTS.includes(choice),'auto']],
  ['chat-session',['sessionMode','session',choice=>C.SESSION_MODES.includes(choice),'unknown']]
]);
const CHAT_REQUESTS=new Set(['get','merge','reset','research-event','handoff-checkpoint','chat-auto','chat-manual',...CHAT_CHOICES.keys()]);
let queue=Promise.resolve(), initialized=false;
const researchWorker=globalThis.ChatLengthWatchResearchWorker.create({core:C,research:R,storage:chrome.storage.local,metaKey:META,chatPrefix:PREFIX,buildVersion:chrome.runtime.getManifest().version,isStorageQuotaError});
// Bounded, read-only capacity check. The storage API reports actual usage;
// this never enumerates or exports transcript content and does not add writes.
const STORAGE_CHECK_INTERVAL_MS=120000;
let storageInfo=null,storageCheckedAt=0;
async function refreshStorageInfo(){
  const now=Date.now();
  if(storageCheckedAt&&now-storageCheckedAt<STORAGE_CHECK_INTERVAL_MS)return;
  storageCheckedAt=now;
  try{
    const used=await chrome.storage.local.getBytesInUse(null);
    storageInfo=Number.isFinite(used)&&used>=0?{usedBytes:used,checkedAt:now}:null;
  }catch{storageInfo=null;}// Failure to measure must never block conversation tracking.
}

function normalize(r){
  const counts=C.readCounts(r), checkpoint=r?.handoffCheckpoint;
  const validCheckpoint=Number.isSafeInteger(checkpoint?.turn)&&checkpoint.turn>0&&checkpoint.turn<=counts.userTurns&&
    Number.isSafeInteger(checkpoint.at)&&checkpoint.at>0&&checkpoint.at<=8640000000000000;
  return {...counts,...(validCheckpoint?{handoffCheckpoint:{turn:checkpoint.turn,at:checkpoint.at}}:{}),...(C.STUDY_EFFORTS.includes(r?.chatEffort)?{chatEffort:r.chatEffort}:{}),...(C.validChatModel(r?.chatModel)?{chatModel:r.chatModel}:{}),...(C.SESSION_MODES.includes(r?.sessionMode)?{sessionMode:r.sessionMode}:{}),...(C.validPicker(r?.lastPicker)?{lastPicker:r.lastPicker}:{}),
    ...(C.validPicker(r?.autoPicker)&&!r.autoPicker.mode?{autoPicker:r.autoPicker}:{}),...(Array.isArray(r?.replyPairs)&&r.replyPairs.length?{replyPairs:r.replyPairs.slice(-3).filter(C.validPair)}:{}),...(Array.isArray(r?.replyWaits)&&r.replyWaits.length?{replyWaits:r.replyWaits.slice(-3).filter(C.validWait)}:{}),ledger:C.validLedger(r?.ledger,r?.replyWaits),ledgerCapped:!!r?.ledgerCapped,
    revision:typeof r?.revision==='string'?r.revision.slice(0,80):'',
    updatedAt:Number.isFinite(r?.updatedAt)?r.updatedAt:0,legacy:!!r?.legacy,
    importInfo:r?.importInfo&&typeof r.importInfo==='object'&&r.importInfo.source==='chatgpt-export'?{
      source:'chatgpt-export',importedAt:Number.isFinite(r.importInfo.importedAt)?r.importInfo.importedAt:0,
      exportUpdatedAt:Number.isFinite(r.importInfo.exportUpdatedAt)?r.importInfo.exportUpdatedAt:0,
      idCoverageComplete:!!r.importInfo.idCoverageComplete,liveLinked:!!r.importInfo.liveLinked}:null};
}
async function finishCleanup(meta){
  // This marker and the replacement records are committed in the same storage
  // write. Removing the same obsolete keys twice is safe after a worker restart.
  if(!meta?.restoreCleanup&&!meta?.clearPending)return;
  let keys=meta.restoreCleanup;
  if(meta.clearPending===true){
    keys=Object.keys(await chrome.storage.local.get(null)).filter(k=>
      k.startsWith(PREFIX)||k.startsWith(R.PREFIX)||k.startsWith(globalThis.ChatLengthWatchResearchWorker.EVENT_PREFIX));
  }else if(!Array.isArray(keys)||!keys.every(key=>typeof key==='string'&&key.startsWith(PREFIX))){
    throw Error('Invalid restore cleanup record.');
  }
  if(keys.length)await chrome.storage.local.remove(keys);
  await chrome.storage.local.set({[META]:{epoch:meta.epoch}});
}
async function initialize(){
  if(initialized)return;
  // Normal MV3 wakeups need only metadata, not all historical ledgers.
  const meta=await chrome.storage.local.get(META);
  await finishCleanup(meta[META]);
  if(!meta[META]?.epoch){
    const all=await chrome.storage.local.get(null);
    // Missing initialization metadata does not imply an empty profile.
    // Migrate only gaps. Never replace an existing per-chat ledger.
    const changes={[META]:{epoch:crypto.randomUUID()},
      [SETTINGS]:C.sanitizeSettings(all[SETTINGS]??all.chm_state_v3?.settings??all.chm_settings_v1)};
    const oldChats={...(all.chm_counts_v1||{}),...(all.chm_state_v3?.chats||{})};
    for(const [key,v]of Object.entries(all)) if(key.startsWith('chm_chat_v2_')) oldChats[key.slice(12)]=v;
    for(const [id,r]of Object.entries(oldChats)) if(/^[a-z0-9-]{8,128}$/i.test(id)){
      if(Object.hasOwn(all,PREFIX+id))continue;
      // Historical totals may already include double counts. Keep a clearly labeled floor,
      // but rebuild durable IDs from zero rather than adding unknown overlap to old totals.
      changes[PREFIX+id]={...normalize(r),ledger:[],ledgerCapped:false,legacy:true,revision:crypto.randomUUID()};
    }
    await chrome.storage.local.set(changes);
    const old=Object.keys(all).filter(k=>k==='chm_state_v3'||k==='chm_counts_v1'||k==='chm_settings_v1'||k.startsWith('chm_chat_v2_'));
    if(old.length) await chrome.storage.local.remove(old);
  }
  initialized=true;
}
// Never evict another conversation to make room for a write. A failed save
// must leave previously recorded counts AND their deduplication IDs intact.
// If local storage is full, the sender receives an explicit
// error; the UI keeps new observations pending and retries with backoff.
function isStorageQuotaError(error){
  return /(?:quota|QUOTA_BYTES|MAX_ITEMS|storage.*full|exceeded|disk.*full|no space left|not enough (?:disk )?space|ENOSPC)/i.test(String(error?.message||error||''));
}
async function handle(m,sender){
  if(sender.id!==chrome.runtime.id||!m)return {ok:false};
  if(!sender.tab||sender.frameId!==0)return {ok:false};
  // MessageSender.url can describe the original document while ChatGPT changes
  // conversations with history.pushState() (same-document SPA navigation).
  // The browser's current tab URL is the route authority when available.
  // Keep the sender-origin, own-extension, and top-frame checks independent.
  let documentUrl,tabUrl;
  try{
    documentUrl=new URL(sender.url);
    tabUrl=sender.tab.url?new URL(sender.tab.url):null;
  }catch{return {ok:false};}
  if(documentUrl.origin!=='https://chatgpt.com'||
     (sender.origin&&sender.origin!=='https://chatgpt.com')||
     (tabUrl&&tabUrl.origin!=='https://chatgpt.com')||
     !(CHAT_REQUESTS.has(m.type)||['clear','settings','research-title-sync'].includes(m.type)))return {ok:false};
  // Minimal-permission browsers may omit tab.url. In that case the
  // first-party isolated content script supplies its current path; a trusted
  // sender identity/origin/frame plus a matching chat ID are still required.
  // Do not use the old document URL for a later SPA route if the script has
  // supplied a current path. A present tab.url remains the browser authority.
  const path=typeof m.pagePath==='string'&&m.pagePath.length<=350?m.pagePath:null;
  const claimedId=path?C.chatIdFromPath(path):null;
  const id=C.chatIdFromPath((tabUrl||documentUrl).pathname);
  if(CHAT_REQUESTS.has(m.type)){
    if(!m.id||!C.chatIdFromPath('/c/'+m.id))return {ok:false};
    if(tabUrl){if(id!==m.id||(path&&claimedId!==m.id))return {ok:false};}
    else if(path){if(claimedId!==m.id)return {ok:false};}
    else if(id!==m.id)return {ok:false}; // compatibility with older scripts
  }
  await initialize();
  if(m.type==='research-title-sync')return researchWorker.syncTitleLabels(m);
  // Use the same route that passed validation, including the no-tab.url SPA fallback.
  const storageId=CHAT_REQUESTS.has(m.type)?m.id:id;
  const key=PREFIX+storageId;
  const researchKey=R.PREFIX+storageId;
  const values=await chrome.storage.local.get([META,SETTINGS,key,R.CONFIG,researchKey]);
  const epoch=values[META].epoch, settings=C.sanitizeSettings(values[SETTINGS]);
  const previous=normalize(values[key]);
  let record=previous;
  const researchEnabled=R.config(values[R.CONFIG]).enabled;
  const research=values[researchKey];
  // Avoid parsing/cloning any optional sample history on normal get/streaming messages.
  const researchOutcome=['C','M'].includes(research?.outcome?.code)?research.outcome.code:null;
  const reply=(extra={})=>({ok:true,epoch,settings,record,storageInfo,research:{enabled:researchEnabled,outcome:researchOutcome},...extra});
  if(m.type==='get'){await refreshStorageInfo();return reply();}
  if(m.type==='settings'){
    const patch={};for(const k of [...Object.keys(C.DEFAULTS),...Object.keys(C.PROFILE_DEFAULTS),...Object.keys(C.WORK_DEFAULTS)])if(Object.hasOwn(m.patch||{},k))patch[k]=m.patch[k];
    const next=C.sanitizeSettings({...settings,...patch});await chrome.storage.local.set({[SETTINGS]:next});
    return {...reply(),settings:next};
  }
  if(m.type==='clear'){
    if(m.epoch!==epoch)return reply({stale:true});
    const next=crypto.randomUUID(),meta={epoch:next,clearPending:true};
    await chrome.storage.local.set({[META]:meta});
    initialized=false;
    await finishCleanup(meta);
    initialized=true;
    storageCheckedAt=0;storageInfo=null;
    return {...reply(),epoch:next,record:normalize()};
  }
  if(m.epoch!==epoch||(m.revision||'')!==record.revision)return m.type==='research-event'?{ok:false,error:'stale'}:reply({stale:true});
  if(m.type==='handoff-checkpoint'){
    if(!record.userTurns||m.turn!==record.userTurns)return reply({stale:true});
    record.handoffCheckpoint={turn:record.userTurns,at:Date.now()};
    await chrome.storage.local.set({[key]:record});
    return reply();
  }
  if(m.type==='chat-auto'||m.type==='chat-manual'){
    const manual=m.type==='chat-manual';
    // Older tabs submit all three choices. The unified editor never assigns
    // or clears the historical field that selects an existing budget.
    if(Object.hasOwn(m,'labelsOnly')&&(m.labelsOnly!==true||Object.hasOwn(m,'session')))return {ok:false,error:'invalid_session'};
    const choices=[...CHAT_CHOICES.values()].filter(([,input])=>!m.labelsOnly||input!=='session');
    for(const [field,input,allowed,unset] of choices){
      if(manual&&!allowed(m[input]))return {ok:false,error:'invalid_'+input};
      if(m.expected?.[input]!==(record[field]||unset))return reply({stale:true});
    }
    if(choices.some(([field,input])=>record[field]!==(manual?m[input]:undefined))){
      for(const [field,input] of choices){
        if(manual)record[field]=m[input];
        else delete record[field];
      }
      await chrome.storage.local.set({[key]:record});
    }
    return reply();
  }
  // Keep the old message format for tabs still running the prior content script.
  if(CHAT_CHOICES.has(m.type)){
    const [field,input,allowed,unset]=CHAT_CHOICES.get(m.type);
    const choice=m[input],current=record[field]||unset;
    if(choice!==unset&&!allowed(choice))return {ok:false,error:'invalid_'+input};
    if(current!==choice){
      if(m.expected!==current)return reply({stale:true});
      if(choice===unset)delete record[field];
      else record[field]=choice;
      await chrome.storage.local.set({[key]:record});
    }
    return reply();
  }
  if(m.type==='research-event'){
    if(!researchEnabled)return {ok:false,error:'research_disabled'};
    try{return await researchWorker.recordEvent(m,{research,epoch,record,settings,researchKey});}
    catch(error){return {ok:false,error:isStorageQuotaError(error)?'storage_quota':'event_write_failed'};}
  }
  if(m.type==='reset')record={...normalize(),...(record.chatModel?{chatModel:record.chatModel}:{}),...(record.chatEffort?{chatEffort:record.chatEffort}:{}),...(record.sessionMode?{sessionMode:record.sessionMode}:{}),...(record.lastPicker?{lastPicker:record.lastPicker}:{}),...(record.autoPicker?{autoPicker:record.autoPicker}:{}),revision:crypto.randomUUID(),updatedAt:Date.now()};
  else{
    // An export and today's DOM may use different identifiers for the same
    // historical turns. Never add unmatched DOM IDs on top of a complete
    // imported baseline until at least one shared ID proves reconciliation.
    const incoming=Array.isArray(m.observations)?m.observations:[];
    const importState=record.importInfo;
    let matched=false;
    if(importState&&!importState.liveLinked){
      // normalize() already validated this ledger. The handshake is needed
      // only until a shared imported/live ID has been established.
      const knownImportedIds=new Set(record.ledger.map(row=>row[0]));
      matched=incoming.some(row=>knownImportedIds.has(row?.id));
    }
    if(importState&&!importState.liveLinked&&!matched){
      // Preserve the imported floor; an unmatched visible snapshot may be older
      // material with different IDs. Wait for a shared ID before adding.
      record={...record};
    }else{
      const merged=C.mergeObservations(record,m.observations,m.snapshot,m.replyTiming,m.replyPair);
      record={...record,...merged,updatedAt:Date.now(),
        importInfo:importState?{...importState,liveLinked:true}:null};
    }
  }
  // Store a foreground picker observation only against the state the tab saw.
  // An older tab retry must not overwrite a newer tab's selection.
  const picker=m.picker?.observed;
  const older=C.pickerFor(record);
  if(m.type==='merge'&&C.validPicker(picker)&&!picker.mode&&C.samePicker(m.picker.expected,older)){
    // Keep schema 13's historical picker intact, including the original label.
    // Only these conversations need a separate local cache for newer selections.
    const key=record.lastPicker?.mode?'autoPicker':'lastPicker';
    if(older?.model!==picker.model||picker.effort)record[key]=picker;
  }
  // A normal unchanged merge must not write or trigger a cross-tab feedback loop.
  if(m.type==='merge'&&['tokens','userTurns','messages','ledgerCapped'].every(k=>record[k]===previous[k])&&JSON.stringify(record.ledger)===JSON.stringify(previous.ledger)&&JSON.stringify(record.replyPairs)===JSON.stringify(previous.replyPairs)&&JSON.stringify(record.replyWaits)===JSON.stringify(previous.replyWaits)&&JSON.stringify(record.importInfo)===JSON.stringify(previous.importInfo)&&C.samePicker(C.pickerFor(record),C.pickerFor(previous)))return reply();
  await chrome.storage.local.set({[key]:record});
  await researchWorker.recordPrimaryChange({type:m.type,researchKey,researchEnabled,research,record,previous,epoch,sendSelection:m.sendSelection});
  return reply();
}

// Backup operations are only accepted from this extension's own options page;
// ordinary ChatGPT content-script messages continue through route-bound checks.
const B=globalThis.ChatLengthWatchBackup;
function isOptionsSender(sender){
  return sender?.id===chrome.runtime.id&&typeof sender.url==='string'&&
    sender.url.split('#',1)[0]===chrome.runtime.getURL('options.html');
}
const O=globalThis.CLWOrganizer;
async function shortcutUsed(m,sender){
  if(sender?.id!==chrome.runtime.id||!sender.tab||sender.frameId!==0||!C.validShortcutCommand(m.command))return {ok:false};
  const origin=new URL(sender.url).origin;
  if(!['https://chatgpt.com','https://gemini.google.com'].includes(origin)||
    (sender.origin&&sender.origin!==origin)||(sender.tab.url&&new URL(sender.tab.url).origin!==origin))return {ok:false};
  const data=await chrome.storage.local.get([C.SHORTCUTS_KEY,O.USAGE]);
  const row=C.readShortcuts(data[C.SHORTCUTS_KEY]).find(r=>r.command===m.command);
  if(!row)return {ok:false};
  const usage=data[O.USAGE]||{};
  const chars=row.prompt.length-(row.prompt.match(/[\u{10000}-\u{10ffff}]/gu)||[]).length;
  usage[m.command]=O.record(usage[m.command],origin==='https://chatgpt.com'?'chatgpt':'gemini',Math.max(0,chars-row.command.length));
  await chrome.storage.local.set({[O.USAGE]:usage});
  return {ok:true};
}
async function shortcutOptions(m){
  const data=await chrome.storage.local.get([C.SHORTCUTS_KEY,O.LAYOUT,O.USAGE]);
  const commands=C.readShortcuts(data[C.SHORTCUTS_KEY]);
  const board=O.validate(O.layout(commands,data[O.LAYOUT]),commands);
  const usage=data[O.USAGE]||{};
  if(m.type==='shortcuts-get')return {ok:true,commands,board,usage};
  const expected=C.validateShortcuts(m.expected),next=C.validateShortcuts(m.commands);
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  if(!same(commands,expected)||(m.board&&!same(board,m.expectedBoard))||
      (m.restore&&!same(usage,m.expectedUsage)))return {ok:false,error:'shortcuts_changed',detail:'Shortcuts changed elsewhere. Copy unsaved edits before reloading.'};
  const updated=m.board?O.validate(m.board,next):O.layout(next,board);
  const patch={};
  if(!same(commands,next))patch[C.SHORTCUTS_KEY]=next;
  if(!same(board,updated))patch[O.LAYOUT]=updated;
  // Apply renames to the latest counts in the same serialized write. This
  // preserves expansions from other tabs while the editor was open.
  let stats={};
  if(m.restore){
    if(m.restore!=='REPLACE'||!m.board)throw Error('Confirm shortcut restore.');
    stats=O.validateUsage(m.usage,next);
  }else{
    const available=new Set(commands.map(c=>c.command));
    for(const {command} of next){
      const old=m.previous?m.previous[command]:available.has(command)?command:null;
      if(old===null)continue;
      if(!available.delete(old))throw Error('Invalid shortcut rename.');
      if(usage[old])stats[command]=usage[old];
    }
  }
  if(!same(usage,stats))patch[O.USAGE]=stats;
  if(Object.keys(patch).length){
    await chrome.storage.local.set(patch);
    storageInfo=null;storageCheckedAt=0;
  }
  return {ok:true,commands:next,board:updated,usage:stats};
}
async function handleBackup(m,sender){
  if(!m||!isOptionsSender(sender))
    return {ok:false,error:'unauthorized'};
  if(!['backup-export','backup-check','backup-import','usage-summary','tracking-count','shortcuts-get','shortcuts-save'].includes(m.type)&&!researchWorker.isOptionsType(m.type))
    return {ok:false,error:'unsupported'};
  await initialize();
  if(researchWorker.isOptionsType(m.type))return researchWorker.handleOptions(m);
  if(m.type==='shortcuts-get'||m.type==='shortcuts-save')return shortcutOptions(m);
  if(m.type==='tracking-count'){
    const local=chrome.storage.local;
    const keys=typeof local.getKeys==='function'?await local.getKeys():Object.keys(await local.get(null));
    return {ok:true,count:keys.filter(key=>key.startsWith(PREFIX)).length};
  }
  if(m.type==='usage-summary'){
    // Opt-in numeric aggregates only. Never expose IDs, ledgers, timestamps,
    // settings, URLs, hashes or raw storage. These are saved HIGH-WATER counts,
    // not daily usage, provider tokens, or an active-branch reconstruction.
    const all=await chrome.storage.local.get(null);
    const summary={schema:'clw-observed-numeric-summary-v1',source:'local-browser-observations',
      scope:'saved-high-water-estimates-not-daily-or-total-model-usage',
      conversations:0,estimatedVisibleTextTokens:0,estimatedTimingTokens:0,userTurns:0,messages:0,
      ledgerCappedConversations:0,legacyConversations:0,
      providerTokenUsageKnown:false,completeHistoryKnown:false,dayAttributionKnown:false};
    const bySessionMode=Object.fromEntries([...C.SESSION_MODES,'unknown'].map(mode=>[mode,{
      conversations:0,estimatedVisibleTextTokens:0,estimatedTimingTokens:0,estimatedTotalTokens:0,userTurns:0,messages:0
    }]));
    for(const [key,record] of Object.entries(all)){
      if(!key.startsWith(PREFIX)||!/^[a-z0-9-]{8,128}$/i.test(key.slice(PREFIX.length)))continue;
      const r=C.readCounts(record);
      const timing=C.timingEstimate(C.validLedger(record.ledger,record.replyWaits));
      const mode=C.threadLabel(record);
      for(const totals of [summary,bySessionMode[mode]]){
        totals.conversations++;
        totals.estimatedVisibleTextTokens+=r.tokens;
        totals.estimatedTimingTokens+=timing.point;
        if(timing.unprofiled)totals.unprofiledTimers=(totals.unprofiledTimers||0)+timing.unprofiled;
        totals.userTurns+=r.userTurns;
        totals.messages+=r.messages;
      }
      bySessionMode[mode].estimatedTotalTokens+=r.tokens+timing.point;
      if(record?.ledgerCapped)summary.ledgerCappedConversations++;
      if(record?.legacy)summary.legacyConversations++;
    }
    summary.estimatedTotalTokens=summary.estimatedVisibleTextTokens+summary.estimatedTimingTokens;
    summary.bySessionMode=bySessionMode;
    return {ok:true,summary};
  }
  if(m.type==='backup-export'){
    const all=await chrome.storage.local.get(null);
    const backup=await B.create(all,chrome.runtime.getManifest().version);
    return {ok:true,backup,count:Object.keys(backup.payload.chats).length};
  }
  const checked=await B.validate(m.backup);
  if(m.type==='backup-check')return {ok:true,count:checked.count,createdAt:checked.createdAt,sourceVersion:checked.sourceVersion,shortcutCount:checked.payload.commands?.length??null};
  if(m.confirm!=='REPLACE')return {ok:false,error:'confirmation_required'};
  const all=await chrome.storage.local.get(null);
  const previousKeys=Object.keys(all).filter(k=>k.startsWith(B.PREFIX));
  const imported={};
  for(const [id,r]of Object.entries(checked.payload.chats)) imported[B.PREFIX+id]=r;
  const freshEpoch=crypto.randomUUID();
  // Keep a study attached only when the restored observation history is identical.
  // Rotate its epoch in the same write as the ledger, preserving late-write rejection.
  for(const [id,restored] of Object.entries(checked.payload.chats)){
    const caseKey=R.PREFIX+id,study=all[caseKey],prior=all[B.PREFIX+id];
    if(prior&&
       JSON.stringify(normalize({...prior,autoPicker:undefined,ledger:C.validLedger(prior.ledger,prior.replyWaits),replyWaits:undefined,replyPairs:undefined,handoffCheckpoint:undefined}))===JSON.stringify(normalize(restored))){
      // Local-only state may follow an identical history within the same profile.
      const {handoffCheckpoint:checkpoint,autoPicker}=normalize(prior);
      if(checkpoint||autoPicker)imported[B.PREFIX+id]={...restored,...(checkpoint?{handoffCheckpoint:checkpoint}:{}),...(autoPicker?{autoPicker}:{})};
      if(study&&study.epoch===all[META].epoch)imported[caseKey]={...study,epoch:freshEpoch};
    }
  }
  imported[META]={epoch:freshEpoch};
  imported[SETTINGS]={...checked.payload.settings,...(all[SETTINGS]?.transparentCompact===true?{transparentCompact:true}:{})};
  // Older tracking-only backups must not erase existing custom shortcuts.
  if(Object.hasOwn(checked.payload,'commands')){
    const list=checked.payload.commands;
    imported[C.SHORTCUTS_KEY]=list;
    if(all[O.LAYOUT])imported[O.LAYOUT]=O.layout(list,all[O.LAYOUT]);
    if(all[O.USAGE])imported[O.USAGE]=Object.fromEntries(list.filter(r=>all[O.USAGE][r.command])
      .map(r=>[r.command,all[O.USAGE][r.command]]));
  }
  const obsolete=previousKeys.filter(k=>!Object.hasOwn(imported,k));
  if(obsolete.length)imported[META].restoreCleanup=obsolete;
  // unlimitedStorage leaves QUOTA_BYTES visible but unenforced. Let the
  // browser decide whether the full write fits before deleting old records.
  // One replacement write, then remove only obsolete conversation keys.
  // A new epoch rejects any content-script writes queued before this import.
  await chrome.storage.local.set(imported);
  if(obsolete.length){
    initialized=false;
    await finishCleanup(imported[META]);
    initialized=true;
  }
  storageCheckedAt=0;storageInfo=null;
  return {ok:true,count:checked.count};
}
chrome.action.onClicked.addListener(()=>chrome.runtime.openOptionsPage());
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  const fromOptions=isOptionsSender(sender);
  const job=queue.then(()=>fromOptions?handleBackup(message,sender):message?.type==='shortcut-used'?shortcutUsed(message,sender):handle(message,sender));
  queue=job.catch(()=>{});
  job.then(respond,error=>respond({ok:false,error:isStorageQuotaError(error)?'storage_quota':
    fromOptions?'invalid_backup_or_storage':'storage_io',detail:fromOptions?String(error?.message||error).slice(0,200):undefined}));
  return true;
});
