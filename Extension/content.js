/* Isolated-world UI and observer. Never reads cookies, auth, React state, or network responses. */
(function(){
'use strict';
if(window!==window.top||window.__chm4)return;window.__chm4=true;
const C=globalThis.ChatHandoffMeterCore,D=globalThis.ChatHandoffMeterDetector,B=globalThis.ChatHandoffMeterBackfill;
const PROMPT='Prepare an accurate handoff for a fresh conversation. Include the original objective, constraints and preferences, verified work completed, exact current state, decisions and reasons, unresolved issues and side investigations, the next executable step, and required files or commands. Preserve the return point to the original goal. Distinguish verified facts, assumptions, and unknowns. Identify files I need to attach; do not claim the next session can access unprovided files or this transcript. Exclude credentials and private identifiers unless essential. State any missing context rather than inventing it.';
const CONTINUITY_PROMPT='Without performing more work, briefly identify the original objective, the latest accepted decisions and requirements, the last verified state, and the exact next unfinished action. Flag anything uncertain or missing.';
const {shortcutEditor,shortcutDraft,closeShortcutHint,SHORTCUT_CANDIDATES,SHORTCUT_EXCLUDED}=globalThis.CLWShortcuts;
const BUILD_VERSION=chrome.runtime.getManifest?.().version||'unknown';
// The first send can start before ChatGPT assigns a conversation URL.
const FIRST_PROMPT_LIMIT=32000,SEND_CONFIRM_MS=15000;
let timedSend=null,pendingReplyTiming=null,pendingPair=null,pairSelection=null;
let pendingPicker=null,seenPicker=null;
function firstPromptSignature(text){
  if(typeof text!=='string'||text.length>FIRST_PROMPT_LIMIT)return null;
  const normalized=text.trim().replace(/\s+/g,' ');
  // A short-lived comparison with this tab's first visible user message.
  return normalized?normalized.length+':'+textSignature(normalized):null;
}
function startReplyClock(editor){
  timedSend=null;
  const pathname=location.pathname;
  if(active!==C.chatIdFromPath(pathname)||active&&!epoch||document.hidden||historyPass||
     summary?.idless||summary?.quarantined||summary?.limited||record.ledgerCapped||
     loadFailure||saveFailure||record.importInfo&&!record.importInfo.liveLinked)return;
  const counts=C.mergeCounts(record,summary);
  const visible=D.collect().rows;
  const initial=!visible.length&&!counts.messages&&!counts.userTurns&&!counts.tokens&&!record.legacy&&!pending.size;
  if((!initial&&(!active||!summary?.loaded||!visible.length))||visible.length>5000||visible.some(row=>!row.id))return;
  let promptSignature=null;
  if(initial){
    const composer=editor||shortcutEditor(document.querySelector('[id="prompt-textarea"],'+SHORTCUT_CANDIDATES));
    promptSignature=firstPromptSignature(composer&&shortcutDraft(composer));
    if(!promptSignature)return;
  }
  const start=performance.now();
  const before=new Set([...(record.ledger||[]).map(row=>row[0]),...pending.keys()]);
  // Include mounted placeholders and unflushed history so that a remount cannot finish a new send.
  for(const row of visible)before.add(C.fingerprint(row.role,row.id));
  const selection=studySelection(true,researchEnabled);
  selection.sessionMode='unknown';
  // Freeze the active budget at the gesture, before the picker or settings can change.
  if(researchEnabled&&epoch&&appliedSettingsSequence)selection.policyAtSend=policyValues(C.planningSettings(settings,C.budgetFor(record)));
  const profile=currentPlanningProfile(selection,summary?.lastReplyModel);
  const key=C.profileKey(profile,record.chatEffort);
  const attribution=key?[record.chatModel||null,key]:record.chatModel?[record.chatModel]:[];
  timedSend={before,start,profile,attribution,chatModel:record.chatModel,chatEffort:record.chatEffort,turn:counts.userTurns+1,user:null,away:false,tool:false,selection,initial,pathname,promptSignature};
  if(initial){
    const clock=timedSend;
    setTimeout(()=>{if(timedSend===clock&&!clock.user)timedSend=null;},SEND_CONFIRM_MS);
  }
}
document.addEventListener('keydown',event=>{
  if(event.isTrusted&&!event.defaultPrevented&&event.key==='Enter'&&!event.repeat&&!event.isComposing&&!event.shiftKey&&!event.ctrlKey&&
     !event.altKey&&!event.metaKey&&event.target===document.activeElement&&shortcutEditor(event.target))startReplyClock(event.target);
},true);
document.addEventListener('click',event=>{
  if(!event.isTrusted)return;
  if(event.target?.closest?.('[data-testid="stop-button"]')){
    const open=pendingPair||record.replyPairs?.at(-1);
    if(open?.[3]==='open'){
      pendingPair=[open[0],open[1],null,'cancelled'];dirty=true;void persist();
    }
    timedSend=null;
  }
  else if(event.target?.closest?.('[data-testid="send-button"]')||
    event.target?.closest?.('form button[type="submit"],form button[aria-label="Send prompt"],form button[data-composer-navigation-target="send"]')?.closest('form')?.querySelector('#prompt-textarea,'+SHORTCUT_CANDIDATES))startReplyClock();
},true);
function observeReplyClock(rows,unique,invalid){
  if(timedSend?.user&&performance.now()-timedSend.start>1800000)timedSend=null;
  const clock=timedSend;
  if(!clock){
    // The sending tab may have closed. An acknowledged user ID ties the reply to its chat.
    const open=record.replyPairs?.at(-1);
    if(invalid||historyPass||pendingPair||open?.[3]!=='open'||open[0]!==record.userTurns)return;
    const users=rows.filter(row=>row.role==='user'&&row.id&&C.fingerprint('user',row.id)===open[1]);
    if(users.length!==1)return;
    const after=rows.filter(row=>(users[0].node.compareDocumentPosition(row.node)&4)!==0);
    if(after.some(row=>row.role==='user'||!row.id))return;
    const replies=after.filter(row=>row.role==='assistant'&&unique.has(C.fingerprint(row.role,row.id)));
    if(replies.length===1){
      const source=after.some(row=>row.role==='tool')?'tool':'revisited';
      pendingPair=[open[0],open[1],C.fingerprint('assistant',replies[0].id),source,...open.slice(4)];dirty=true;
    }
    return;
  }
  const elapsed=performance.now()-clock.start;
  if(invalid||historyPass||elapsed>1800000||(!clock.user&&(clock.initial||!clock.away)&&elapsed>SEND_CONFIRM_MS)){timedSend=null;return;}
  if(clock.initial&&!epoch)return;
  const fresh=rows.filter(row=>row.id&&!clock.before.has(C.fingerprint(row.role,row.id)));
  if(fresh.some(row=>row.role==='tool'))clock.tool=true;
  const users=fresh.filter(row=>row.role==='user');
  if(users.length>1){timedSend=null;return;}
  if(!users.length)return;
  const user=users[0],uid=C.fingerprint('user',user.id);
  // History loaded above the current exchange is never a new send.
  const anchors=rows.filter(row=>row.id&&clock.before.has(C.fingerprint(row.role,row.id)));
  if(clock.initial&&!clock.user){
    const counts=C.readCounts(record);
    if(counts.messages||counts.userTurns||counts.tokens||record.legacy||record.ledger?.length||
       !unique.has(uid)||firstPromptSignature(user.node.innerText??user.node.textContent)!==clock.promptSignature||
       fresh.some(row=>row!==user&&!(user.node.compareDocumentPosition(row.node)&4))){
      timedSend=null;return;
    }
    clock.promptSignature=null;
  }
  if((!anchors.length&&!clock.user&&!clock.initial)||(clock.user&&clock.user!==uid)||
     anchors.some(row=>(user.node.compareDocumentPosition(row.node)&4)!==0)){
    timedSend=null;return;
  }
  if(!clock.user){
    pairSelection=clock.selection?{sessionMode:clock.selection.sessionMode,
    ...(clock.selection.policyAtSend?{policyAtSend:clock.selection.policyAtSend}:{}),
    ...(clock.selection.displayModel?{displayModel:clock.selection.displayModel}:{}),
    ...(clock.selection.displayEffort?{displayEffort:clock.selection.displayEffort}:{}),
    ...(clock.selection.selectedSpeed?{selectedSpeed:clock.selection.selectedSpeed}:{}),
    selectedModel:clock.selection.selectedModel,selectedEffort:clock.selection.selectedEffort,...(clock.chatEffort?{chatEffort:clock.chatEffort}:{}),...(clock.chatModel?{chatModel:clock.chatModel}:{})}:null;
    pendingPair=[clock.turn,uid,null,'open',...clock.attribution];dirty=true;
  }
  clock.user=uid;
  const replies=fresh.filter(row=>row.role==='assistant'&&unique.has(C.fingerprint('assistant',row.id)));
  if(!replies.length)return;
  if(replies.length===1&&(user.node.compareDocumentPosition(replies[0].node)&4)){
    const aid=C.fingerprint('assistant',replies[0].id);
    const source=clock.away?'revisited':clock.tool?'tool':'foreground';
    const profile=clock.profile||(clock.chatModel==='other'?{model:'other',manual:true}:null);
    if(profile&&source!=='tool'&&!clock.tool){
      sendProfiles.set(aid,profile);
      if(sendProfiles.size>3)sendProfiles.delete(sendProfiles.keys().next().value);
    }
    pendingPair=[clock.turn,uid,aid,source,...clock.attribution];
    if(source==='foreground')pendingReplyTiming=[clock.turn,Math.floor(elapsed/1000),uid,aid];
    dirty=true;
  }
  timedSend=null;
}
const META='chm4_meta',SETTINGS='chm4_settings',PREFIX='chm4_chat_';
let settings=C.sanitizeSettings(),active=null,generation=0,epoch=null,revision='',record={},busy=false,saving=false;
let observationSequence=0,appliedSettingsSequence=0,appliedRecordSequence=0;
let reloadAfterRead=false;
let loadFailure=false,saveFailure=false,saveFailureReason='',pending=new Map(),cache=new WeakMap(),owners=new WeakMap();
let saveRetryAt=0,saveRetryDelay=2000,saveRetryTimer=0;
const sendProfiles=new Map();
let savedRange=null,timingRecord=null,savedTimingTokens=0,savedSolReplies=0,savedAssumedReplies=0,savedSelectedReplies=0;
let lastGoodPlanning=null,ledgerPlanningSource=null,ledgerPlanning=null;
let summary=null,storageInfo=null,timer=0,timerDue=0,retry=0,dirty=false,lastRead=0,lastDuration=0,lastContact=0,observer,ui;
let researchEnabled=false,eventSignature='',eventRecheckAt=Infinity,eventFlight=null,eventRetryAt=0,eventReading=null;
let drag=null,loadingRetry=1000,historyPass=null,lastHistoryPass=null,lastHeartbeatStale=false;
// Short-lived in-memory safety net for observations interrupted by same-tab SPA navigation.
// No transcript content or raw IDs are persisted here; the background worker still validates routes.
const interruptedByChat=new Map();let carriedSnapshot=null;
const CHAT_PAGE_LOAD_ERROR='Could not load this ChatGPT conversation';

const css=`
:host{color-scheme:dark}
*{box-sizing:border-box}
.wrap{--pad:14px;display:flex;flex-direction:column;color-scheme:dark;font:12px/1.48 system-ui,-apple-system,"Segoe UI",sans-serif;color:#edf2fa;background:#151e2a;border:1px solid #46556c;border-radius:13px;padding:0;width:350px;max-width:calc(100vw - 16px);max-height:calc(100dvh - 16px);overflow:hidden;box-shadow:0 12px 34px #0007}
.panelScroll{min-height:0;overflow:auto;overscroll-behavior:contain;padding:0 var(--pad) var(--pad)}
header{flex:none;padding:var(--pad) var(--pad) 2px;display:flex;align-items:center;gap:8px;cursor:move;min-height:30px}
header strong{flex:1;font-size:13px;font-weight:690;min-width:0}
.headerStatus{color:#c1d2e6;font-size:11px;white-space:nowrap;font-variant-numeric:tabular-nums;background:#253448;border:1px solid #3a4a60;border-radius:999px;padding:3px 8px}
button,input,textarea{font:inherit;color:inherit}button{background:#202e3f;border:1px solid #52657d;border-radius:7px;min-height:32px;padding:5px 10px;cursor:pointer;line-height:1.35}
button:hover{background:#2b3d51;border-color:#8099b5}button:active{background:#34495e}button:disabled{opacity:.48;cursor:not-allowed}
button:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible,summary:focus-visible{outline:2px solid #a3cdff;outline-offset:2px}
header button{min-width:40px;font-size:11px;background:transparent;padding:4px 8px}
.backgroundToggle{display:grid;place-items:center;min-width:32px;padding:4px;border-color:transparent;color:#c1d2e6}
.backgroundToggle:before{content:"";width:12px;height:12px;border:1.5px solid currentColor;border-radius:50%;background:linear-gradient(90deg,currentColor 50%,transparent 50%)}
p{margin:7px 0}.muted{color:#afbed1;font-size:11px;line-height:1.5}
.compact{margin:12px 0 2px}.metric{display:grid;grid-template-columns:46px minmax(65px,1fr) 42px;align-items:center;gap:9px;margin:10px 0}
.metricLabel{color:#d5e2f2;font-size:11px;font-weight:700;letter-spacing:.025em}
.metricBar{height:8px;border-radius:999px;background:#334155;overflow:hidden}.metricFill{height:100%;max-width:100%;background:#5dd0a4;border-radius:inherit}.metric.turns .metricFill{background:#81acff}
.metricValue{font-weight:700;text-align:right;font-variant-numeric:tabular-nums;font-size:12px}
.metricBar.unknown{background:repeating-linear-gradient(110deg,#344358 0 7px,#5d6c80 7px 11px)}.metricBar.unknown .metricFill{display:none}
.trackingBar{display:flex;align-items:center;gap:5px;border-top:1px solid #35445a;padding-top:6px;margin-top:5px}
.trackingBar button{background:transparent;border-color:transparent;min-height:32px;padding:4px;color:#c8d8eb;font-size:12px}
.trackingBar button:hover{border-color:#8099b5;background:#202e3f}
.trackingBar .autoSwitch{flex:none;display:flex;align-items:center;gap:5px;font-size:11px;font-weight:650}
.autoSwitch[aria-checked=true]{color:var(--accent,#9adfc9)}
.autoTrack{display:flex;align-items:center;box-sizing:border-box;width:26px;height:15px;padding:2px;border-radius:10px;background:#41516a;box-shadow:0 0 0 1px #9aabc2}
.autoTrack:before{content:'';width:11px;height:11px;border-radius:50%;background:#fff}
.autoSwitch[aria-checked=true] .autoTrack{background:#61d5ac;box-shadow:0 0 0 1px #0b322b;justify-content:flex-end}
.autoSwitch[aria-checked=true] .autoTrack:before{background:#10352f}
@media(forced-colors:active){.autoTrack{border:1px solid ButtonText}.autoTrack:before,.autoSwitch[aria-checked=true] .autoTrack:before{background:ButtonText}}
.trackingToggle{flex:1;min-width:0;display:flex;align-items:center;gap:6px;text-align:left}
.trackingSummary{min-width:0;color:#edf2fa;line-height:1.42;white-space:normal;overflow-wrap:anywhere}
.trackingToggle:after{content:'';flex:none;width:6px;height:6px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:rotate(45deg);margin:-3px 4px 0 auto}
.trackingToggle[aria-expanded=true]:after{transform:rotate(225deg);margin-top:3px}
.modelTools{padding:6px 2px 3px}
.detectedValues,.manualFields{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:7px 10px;margin-top:10px}
.detectedValues span:nth-child(odd){color:#afbed1}
.detectedValues span{overflow-wrap:anywhere}
.manualActions{grid-column:1/-1;display:flex;justify-content:flex-end;gap:8px}
.manualActions .saveManual{background:#2c5b87;border-color:#6292c1}
.modelTools label{display:block;margin:0;color:#c8d8eb}.modelTools select{width:100%;min-width:0;max-width:100%;min-height:32px}
.modelTools .showChoices{grid-column:1/-1;display:flex;align-items:center;justify-content:flex-start;gap:7px;min-height:28px;cursor:pointer}
.showChoices input{width:16px;height:16px;margin:0;accent-color:#5dd0a4}
.modelTools p,.modelTools button{grid-column:1/-1;margin:0}.modelTools p{font-size:12px;overflow-wrap:anywhere}
@media(max-width:360px){.manualFields{grid-template-columns:minmax(0,1fr);gap:4px}.modelTools label{margin-top:4px}}
.compactCounts{color:#f5f8fc;font-size:12px;font-weight:620;font-variant-numeric:tabular-nums;line-height:1.4;margin:12px 0 4px}
.noticeStatus{color:var(--accent,#9adfc9);font-weight:600;margin:5px 0 0}
.compactNote{color:#aebfd2;font-size:11px;line-height:1.4;margin:4px 0 0}
.compactNote.warning{color:#ffd18b}.compactNote.error,.error{color:#ffc0ae}

.body .muted,.body summary{font-size:12px}.body input{color:inherit}.body{margin-top:12px;border-top:1px solid #35445a;padding-top:12px}
.status{margin:0 0 12px;padding:8px 10px;border-left:3px solid #a7bad4;background:#223047;border-radius:0 6px 6px 0;font-size:11px;line-height:1.48}
.status.warning{border-left-color:#e5b96a;background:#302b25}.status.error{border-left-color:#e99384;background:#352a30}
.actions{display:flex;gap:7px;flex-wrap:wrap}.actions + .actions{margin-top:8px}
.actions button{flex:0 0 auto}.actions .primary{background:#325f91;border-color:#598ac0;color:#fff;font-weight:620}.actions .primary:hover{background:#3c74aa;border-color:#a2c3e7}
.historyStatus{color:#b8c8dc;font-size:11px;margin:9px 0 0;line-height:1.4}.historyStatus.warning{color:#ffd18b}
.detailsGroup{margin-top:12px}details{margin-top:9px;border-top:1px solid #35445a;padding-top:7px}summary{cursor:pointer;min-height:31px;display:list-item;padding:6px 0;color:#d6e3f3;font-size:11px;font-weight:600}summary:hover{color:#fff}
.historyDisclosure{margin:4px 0 2px;padding:0;border:0}
.historyDisclosure>summary{display:flex;align-items:center;justify-content:space-between;gap:8px;list-style:none;padding:4px 0;min-height:27px;font-size:11px;font-weight:500;line-height:1.4;color:#aebfd2}
.historyDisclosure>summary::-webkit-details-marker{display:none}
.historyDisclosure>summary:after{content:'+';font-size:16px;line-height:1;color:#aebfd2;font-weight:400}
.historyDisclosure[open]>summary:after{content:'−'}
.historyDisclosure>summary.warning{color:#ffd18b}.historyDisclosure>summary.error{color:#ffc0ae}
.historyInside{padding:4px 0 8px}.historyInside p{margin:7px 0}
.historyInside .actions{margin:12px 0 0}
.historyLoaded{display:flex;align-items:center;justify-content:space-between;gap:8px;color:#b8c8dc;font-size:11px;font-variant-numeric:tabular-nums}
.budgetCaption{margin:0 0 11px}
.settingGroup{border:0;padding:0;margin:8px 0 12px;min-width:0}.settingGroup legend{padding:0;color:#c1d2e6;font-weight:650}.maintenance>summary{color:#b8c8dc}.maintenance .danger{color:#ffc0ae}
.footer{margin-top:12px;border-top:1px solid #35445a;padding-top:8px;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:start;gap:8px}
.footerSaved{margin:7px 0;font-size:10px}
.footerDiagnostics{border:0;padding:0;margin:0}
.footerDiagnostics>summary{display:block;list-style:none;text-decoration:underline;text-underline-offset:2px;font-weight:500;font-size:10px;text-align:right;white-space:nowrap}.footerDiagnostics>summary::-webkit-details-marker{display:none}
.footerDiagnostics[open]{grid-column:1/-1}
.footerDiagnostics pre{margin:8px 0;max-height:240px;overflow:auto}
.detailsGroup>summary{font-weight:650}
.stats{font-variant-numeric:tabular-nums;font-size:11px}.bar{height:7px;background:#334155;border-radius:8px;overflow:hidden;margin:10px 0}.fill{height:100%;background:#86b6fa;max-width:100%}.soon{background:#edc06c}.prepare{background:#ff998e}.unknown{background:repeating-linear-gradient(110deg,#344358 0 7px,#5d6c80 7px 11px)}.unknown .fill{display:none}.partial .fill{background-image:repeating-linear-gradient(110deg,transparent 0 7px,#ffffff28 7px 11px)}
label{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:9px 0}select{color:#edf2fa;font:inherit;background:#253448;border:1px solid #6c809a;border-radius:5px;padding:5px;max-width:50%}input{width:94px;background:#253448;border:1px solid #6c809a;border-radius:5px;padding:5px}textarea{width:100%;height:130px;background:#253448;user-select:text}pre{font:11px/1.45 ui-monospace,monospace;white-space:pre-wrap;user-select:text;overflow-wrap:anywhere}
.hidden{display:none!important}.collapsed .body{display:none}.collapsed{width:350px}.expanded .compact{padding-bottom:0}
/* No card or page filters behind a compact reading. Keep text and bars opaque and let
   pointer input pass through unused space to the conversation. */
.transparent{--halo:#0a111c;background:transparent;border-color:transparent;box-shadow:none}
.transparent header,.transparent button,.transparent summary{pointer-events:auto}
.transparent .trackingBar{border-color:transparent}
.transparent .headerStatus,.transparent header button:not(:hover):not(:focus-visible){background:none;border-color:transparent}
.transparent .backgroundToggle:before,.transparent .trackingToggle:after{filter:drop-shadow(1px 1px 0 var(--halo)) drop-shadow(-1px -1px 0 var(--halo))}
.transparent .metricBar{box-shadow:0 0 0 1px #101827,0 0 0 2px #ffffff42}
.transparent :is(strong,button,summary,.headerStatus,.metricLabel,.metricValue,.compactCounts,.noticeStatus,.error){
  -webkit-text-stroke:2.5px var(--halo);paint-order:stroke fill
}
:host-context(html:is(.light,[data-theme=light])) .transparent{--halo:#fff;--ink:#142035;--accent:#00664e;--warn:#854100;--error:#a31919}
.transparent :is(strong,.headerStatus,.metricLabel,.metricValue,.compactCounts,summary,button,.trackingSummary),.transparent .historyDisclosure>summary:after{color:var(--ink,#edf2fa)}
.transparent .autoSwitch[aria-checked=true]{color:var(--accent,#9adfc9)}
.transparent :is(summary.warning){color:var(--warn,#ffd18b)}
.transparent :is(summary.error,.error){color:var(--error,#ffc0ae)}
.transparent :is(button,summary):is(:hover,:focus-visible){--halo:#0a111c;--ink:#edf2fa;--accent:#9adfc9;--warn:#ffd18b;--error:#ffc0ae;background-color:#151e2a}
.transparent :is(button,summary):focus-visible{box-shadow:0 0 0 5px #101827}
@media(max-height:360px){.transparent .panelScroll{pointer-events:auto}}
@media(max-width:360px){.wrap{--pad:11px}.metric{gap:6px}}
@media(forced-colors:active){.wrap,button,.headerStatus{border:1px solid CanvasText}.metricBar,.bar{border:1px solid CanvasText}.metricFill,.fill{background:Highlight}.status{border:1px solid CanvasText}}
`;
function el(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
function applySettings(value,sequence){
  if(!(sequence>appliedSettingsSequence))return;
  appliedSettingsSequence=sequence;
  settings=C.sanitizeSettings(value);
}
async function request(message){
  const sequenceAtSend=++observationSequence;
  let timeout;
  // Browser sender.url can retain the initial document route across
  // same-document navigation. pagePath records the route at dispatch time;
  // the service worker validates it against tab.url when available.
  try{
    const response=await Promise.race([chrome.runtime.sendMessage({...message,pagePath:location.pathname}),new Promise(resolve=>{timeout=setTimeout(()=>resolve(null),8000);})]);
    return response?.settings?{...response,sequenceAtSend}:response;
  }
  catch{return null;}finally{clearTimeout(timeout);}
}
// Message virtualization can unmount a newly visible section well before an
// 800 ms debounce fires. Prefer near-term structural reads, while bounding CPU
// on continuously streaming replies. An urgent observation may preempt a slower
// queued scan; it never creates an independent polling loop.
function schedule(delay=800){
  if(document.hidden)return;
  const now=Date.now();
  const wait=Math.max(0,delay,lastRead?lastRead+80-now:0);
  const due=now+wait;
  if(timer&&due>=timerDue)return;
  if(timer)clearTimeout(timer);
  timerDue=due;
  timer=setTimeout(()=>{timer=0;timerDue=0;scan();},wait);
}
function position(){
  if(!ui)return;const host=ui.host;host.style.right='auto';
  const x=settings.x===null?innerWidth-host.offsetWidth-12:settings.x;
  const y=settings.y===null?72:settings.y;
  host.style.left=Math.max(8,Math.min(innerWidth-host.offsetWidth-8,x))+'px';
  host.style.top=Math.max(8,Math.min(innerHeight-host.offsetHeight-8,y))+'px';
}
const forcedColors=window.matchMedia?.('(forced-colors: active)');
function renderBackground(){
  const compact=settings.collapsed&&!ui.historyDetails.open&&ui.trackingToggle.getAttribute('aria-expanded')!=='true';
  const available=compact&&!forcedColors?.matches;
  const transparent=available&&!!settings.transparentCompact;
  ui.backgroundToggle.classList.toggle('hidden',!available);
  ui.backgroundToggle.setAttribute('aria-pressed',String(transparent));
  ui.backgroundToggle.title=transparent?'Restore solid background':'Make compact background transparent';
  ui.wrap.classList.toggle('transparent',transparent);
  ui.host.style.pointerEvents=transparent?'none':'auto';
}
async function toggleBackground(){
  const button=ui.backgroundToggle;
  if(button.getAttribute('aria-busy')==='true')return;
  button.setAttribute('aria-busy','true');
  const transparentCompact=!settings.transparentCompact;
  const result=await request({type:'settings',patch:{transparentCompact}});
  if(result?.ok)applySettings(result.settings,result.sequenceAtSend);
  const saved=result?.ok&&!!settings.transparentCompact===transparentCompact;
  ui.backgroundError.textContent=saved?'':'Background change failed. Try again.';
  ui.backgroundError.classList.toggle('hidden',!!saved);
  button.removeAttribute('aria-busy');
  renderBackground();position();
}
function makeUI(){
  const host=el('div');host.setAttribute('data-chm-host','');host.className='chm-overlay';
  // Explicit font on the wrapper avoids the host all:initial vs :host cascade bug in v0.3.1.
  host.style.cssText='all:initial;position:fixed;z-index:2147483000;pointer-events:auto;';
  const shadow=host.attachShadow({mode:'closed'}),style=el('style',css),wrap=el('section',undefined,'wrap');
  wrap.setAttribute('aria-label','Chat Length Watch');shadow.append(style,wrap);
  const header=el('header'),title=el('strong','Handoff'),headStatus=el('span','Plan —','headerStatus'),collapse=el('button','Details');
  const backgroundToggle=el('button',undefined,'backgroundToggle'),backgroundError=el('p','','error hidden');
  backgroundToggle.setAttribute('aria-label','Transparent compact view');
  backgroundToggle.onclick=toggleBackground;
  backgroundError.setAttribute('role','status');
  collapse.setAttribute('aria-label','Expand handoff details');header.append(title,headStatus,backgroundToggle,collapse);wrap.append(header);
  const panelScroll=el('div',undefined,'panelScroll');wrap.append(panelScroll);
  const compact=el('div',undefined,'compact'),meters={};
  for(const [key,label] of [['tokens','VISIBLE TEXT'],['turns','TURNS']]){
    const line=el('div',undefined,'metric '+key),name=el('span',label,'metricLabel'),track=el('div',undefined,'metricBar unknown'),fillMetric=el('div',undefined,'metricFill'),value=el('span','—','metricValue');
    track.setAttribute('role','progressbar');track.setAttribute('aria-label',label+' percentage of personal planning budget');track.setAttribute('aria-valuemin','0');track.setAttribute('aria-valuemax','100');track.append(fillMetric);line.append(name,track,value);compact.append(line);
    meters[key]={track,fill:fillMetric,value};
  }
  const noticeStatus=el('p','','noticeStatus hidden');
  noticeStatus.setAttribute('role','status');
  const compactCounts=el('p','No observed messages yet','compactCounts');
  const historyDetails=el('details',undefined,'historyDisclosure');
  const compactNote=el('summary','Partial history · cutoff unknown','compactNote');
  const historyInside=el('div',undefined,'historyInside');
  const historyExplainer=el('p','Saved readings include previously seen messages. Older messages may be missing.','muted');
  const historyCaveat=el('p','Edited or regenerated replies can add to the visible count. File contents, images and hidden context are unknown.','muted');
  const historyActions=el('div',undefined,'actions'),historyButton=el('button','Scan older history'),historyStatus=el('p','', 'historyStatus hidden');
  historyActions.append(historyButton);
  const historyHelp=el('p','The scan scrolls through older messages, then tries to return you here.','muted');
  const historyLoaded=el('p',undefined,'historyLoaded'),historyLoadedLabel=el('span','Currently loaded'),historyLoadedValue=el('span','—');
  historyLoaded.append(historyLoadedLabel,historyLoadedValue);
  historyInside.append(historyExplainer,historyCaveat,historyActions,historyHelp,historyStatus,historyLoaded);
  historyDetails.append(compactNote,historyInside);
  compact.append(compactCounts,historyDetails,noticeStatus,backgroundError);panelScroll.append(compact);
  const body=el('div',undefined,'body'),status=el('p','Checking loaded messages…','status');status.setAttribute('role','status');
  const bar=el('div',undefined,'bar unknown'),fill=el('div',undefined,'fill');bar.append(fill);bar.setAttribute('role','progressbar');bar.setAttribute('aria-label','Observed share of personal handoff budget');bar.setAttribute('aria-valuemin','0');bar.setAttribute('aria-valuemax','100');
  const stats=el('p','—','stats'),coverage=el('p','History coverage unknown.','muted'),saved=el('p','','muted footerSaved');
  const actions=el('div',undefined,'actions'),copy=el('button','Copy handoff prompt','primary'),refresh=el('button','Check now');actions.append(copy,refresh);
  const fallback=el('textarea',PROMPT,'hidden');fallback.value=PROMPT;fallback.readOnly=true;fallback.setAttribute('aria-label','Handoff prompt: select and copy');
  const readiness=el('details',undefined,'detailsGroup'),readinessActions=el('div',undefined,'actions');
  const continuity=el('button','Copy continuity check'),checkpoint=el('button','Checkpoint verified');
  const checkpointNote=el('p','No verified checkpoint for this chat.','muted');checkpointNote.setAttribute('role','status');
  readinessActions.append(continuity,checkpoint);
  readiness.append(el('summary','Handoff readiness'),el('p','Compare the continuity answer with your project records. Mark a checkpoint after saving and checking a usable handoff.','muted'),readinessActions,checkpointNote);
  const budgetCaption=el('p','Percentages use your personal budget. ChatGPT’s limit is unknown.','muted budgetCaption');
  const method=el('details');method.append(el('summary','How estimates work'));
  const disclaimer=el('p','GPT-6.2 Thought scenarios use 90 tokens/sec for Sol (45–95) and 50 for Astra (10–70). “Worked for” includes tools and waiting. Its estimated rate depends on the reply’s model and effort. Tracking diagnostics shows the rule for recent replies. Generic timers and eligible waits cap at 4,096 tokens per reply. These estimates describe generated work. Retained context and subscription usage are unknown.','muted');
  const readingDetails=el('details',undefined,'detailsGroup'),readingTitle=el('summary','Measurement details');
  const profileNote=el('p','','muted hidden');
  method.append(el('p','Visible text uses estimator v2. Some older saved high-water values may still use v1.','muted'),disclaimer);readingDetails.append(readingTitle,bar,stats,coverage,profileNote,method);
  body.append(status,budgetCaption,actions,fallback,readiness,readingDetails);
  const compare=el('details'),compareTitle=el('summary','Compare long conversations'),compareInstructions=el('p','Copy a reading for the outcome you saw. It excludes the transcript and chat ID.','muted'),compareActions=el('div',undefined,'actions'),usableButton=el('button','Copy usable example'),slowButton=el('button','Copy degraded example'),cappedButton=el('button','Copy max-length example');
  compareActions.append(usableButton,slowButton,cappedButton);compare.append(compareTitle,compareInstructions,compareActions);body.append(compare);
  const study=el('details',undefined,'hidden'),studyTitle=el('summary','Research checkpoint'),studyActions=el('div',undefined,'actions'),studyNote=el('p','Record what happened in this chat.','muted');
  const degradationButton=el('button','Degradation noticed');
  degradationButton.onclick=e=>{if(e?.isTrusted&&!degradationButton.disabled)void reportStudyEvent('D');};
  for(const [kind,label] of [['usable','Still usable'],['M','Handoff: degraded'],['C','Length blocked']]){
    const button=el('button',label);button.onclick=e=>{if(e?.isTrusted)void reportStudyEvent(kind);};studyActions.append(button);
  }
  studyActions.append(degradationButton);
  study.append(studyTitle,studyActions,studyNote);body.append(study);
  const config=el('details'),configTitle=el('summary','Settings');config.append(configTitle);
  const modelTools=el('div',undefined,'modelTools'),modelRow=el('label','Model'),chatModel=el('select');
  const trackingBar=el('div',undefined,'trackingBar'),trackingToggle=el('button',undefined,'trackingToggle');
  const autoSwitch=el('button',undefined,'autoSwitch'),trackingSummary=el('span','Checking…','trackingSummary');
  autoSwitch.setAttribute('role','switch');
  autoSwitch.setAttribute('aria-checked','true');
  autoSwitch.setAttribute('aria-label','Auto tracking for this chat');
  autoSwitch.setAttribute('aria-controls','tracking-options');
  autoSwitch.append(el('span',undefined,'autoTrack'),el('span','Auto'));
  const trackingHint=el('p','','muted'),detectedValues=el('div',undefined,'detectedValues');
  const detectedModel=el('span','','detectedModel'),detectedEffort=el('span','','detectedEffort');
  detectedValues.append(el('span','Model'),detectedModel,el('span','Thinking'),detectedEffort);
  const manualFields=el('div',undefined,'manualFields hidden'),manualActions=el('div',undefined,'manualActions');
  const cancelManual=el('button','Cancel'),saveManual=el('button','Save labels','saveManual');
  manualActions.append(cancelManual,saveManual);
  const showChoices=el('label',undefined,'showChoices'),showAll=el('input');
  showChoices.title='Tracking labels may differ from the options available in ChatGPT.';
  showAll.type='checkbox';showAll.setAttribute('id','all-tracking-choices');
  showChoices.append(showAll,el('span','Show all models and levels'));
  showAll.onchange=()=>{render();position();};
  const openSettings=el('button','Settings'),modelNote=el('p','','muted hidden');
  trackingToggle.setAttribute('aria-controls','tracking-options');
  trackingToggle.setAttribute('aria-expanded','false');
  trackingToggle.append(trackingSummary);
  trackingBar.append(autoSwitch,trackingToggle,openSettings);
  modelTools.setAttribute('id','tracking-options');
  modelTools.setAttribute('role','group');
  modelTools.setAttribute('aria-label','Tracking for this conversation');
  modelTools.classList.add('hidden');
  trackingToggle.onclick=()=>openTracking(trackingToggle.getAttribute('aria-expanded')!=='true',hasPins());
  autoSwitch.onclick=()=>{
    if(modelWrite||!epoch)return;
    if(hasPins())return saveTracking(false);
    if(manualDraft)openTracking(false);
    else openTracking(true,true);
  };
  cancelManual.onclick=()=>{openTracking(false);autoSwitch.focus();};
  saveManual.onclick=()=>saveTracking(true);
  openSettings.setAttribute('aria-label','Open handoff settings');
  const effortLabel=el('label','Thinking'),chatEffort=el('select');
  function manualSelect(field,label,key,name,placeholder,choices){
    label.setAttribute('for','chat-'+key);
    field.setAttribute('id','chat-'+key);
    field.setAttribute('aria-label',name);
    const empty=el('option',placeholder);
    empty.value='';empty.hidden=empty.disabled=true;field.append(empty);
    for(const [value,text] of choices){
      const option=el('option',text);option.value=value;field.append(option);
    }
    field.onchange=()=>{
      if(!manualDraft||modelWrite)return;
      manualDraft[key]=field.value;
      render();
    };
  }
  manualSelect(chatModel,modelRow,'model','Model for this chat','Choose a model',
    C.CHAT_MODELS.map(model=>[model,C.modelLabel(model)||'Other / generic']));
  manualSelect(chatEffort,effortLabel,'effort','Thinking effort for this chat','Choose a level',
    C.STUDY_EFFORTS.map(value=>[value,effortName(value)]));
  chatModel.title='Manual tracking label. A reply’s own model label takes priority.';
  modelNote.setAttribute('role','status');
  manualFields.append(modelRow,chatModel,effortLabel,chatEffort,showChoices,manualActions);
  modelTools.append(trackingHint,detectedValues,manualFields);
  compact.append(trackingBar,modelTools,modelNote);
  openSettings.onclick=async()=>{
    if(settings.collapsed)await saveSettings({collapsed:false});
    if(!settings.collapsed){config.open=true;position();configTitle.focus();}
  };
  const inputs={},budgetInputs={},budgetGroup=el('fieldset',undefined,'settingGroup');
  const budgetScope=el('p','','muted');
  budgetGroup.append(el('legend','Planning budget'),budgetScope);config.append(budgetGroup);
  const policyFields=[['tokenBudget','Token budget',10000,1000000,5000],['turnBudget','Turn budget',20,2000,10],['warnPercent','Consider handoff at %',20,90,5],['criticalPercent','Prepare handoff at %',25,99,5]];
  for(const [field,label,min,max,step] of policyFields){
    const row=el('label',label),input=el('input');
    Object.assign(input,{type:'number',min:String(min),max:String(max),step:String(step)});
    row.append(input);budgetGroup.append(row);budgetInputs[field]=input;
    input.addEventListener('change',()=>{
      if(epoch&&active===C.chatIdFromPath(location.pathname)&&input.id===budgetKey(field))
        void saveSettings({[input.id]:input.value});
    });
  }
  const defaults=el('fieldset',undefined,'settingGroup');
  defaults.append(el('legend','Model defaults'));config.append(defaults);
  for(const [key,label] of Object.entries({fallbackModel:'When the model is unknown',solEffort:'Default 6.2 Sol effort',astraEffort:'Default 6.2 Astra effort'})){
    const row=el('label',label),input=el('select');input.setAttribute('id',key);
    for(const value of C.PROFILE_OPTIONS[key]){
      const option=el('option',value==='unknown'?'Leave unknown':C.modelLabel(value)||value);
      option.value=value;input.append(option);
    }
    row.append(input);defaults.append(row);inputs[key]=input;
    input.addEventListener('change',()=>{void saveSettings({[key]:input.value});});
  }
  const resetPos=el('button','Reset position'),moveSide=el('button','Move to other side'),placement=el('div',undefined,'actions');
  placement.append(moveSide,resetPos);config.append(placement);
  const reset=el('button','Rebuild this reading'),clear=el('button','Clear all readings','danger'),maintenance=el('details',undefined,'maintenance'),dataActions=el('div',undefined,'actions');
  dataActions.append(reset,clear);maintenance.append(el('summary','Manage saved readings'),dataActions);config.append(maintenance);
  const diagnostics=el('details',undefined,'footerDiagnostics'),diagTitle=el('summary','Tracking diagnostics'),diagText=el('pre'),diagCopy=el('button','Copy diagnostics');diagnostics.append(diagTitle,diagText,diagCopy);
  const footer=el('div',undefined,'footer');footer.append(saved,diagnostics);
  body.append(config,footer);panelScroll.append(body);document.body.append(host);
  ui={host,shadow,wrap,noticeStatus,panelScroll,header,title,headStatus,collapse,backgroundToggle,backgroundError,compactCounts,compactNote,historyDetails,historyLoadedValue,meters,body,status,budgetCaption,bar,fill,stats,coverage,profileNote,saved,inputs,config,budgetInputs,budgetScope,modelTools,showAll,trackingToggle,autoSwitch,trackingSummary,trackingHint,detectedValues,detectedModel,detectedEffort,manualFields,saveManual,cancelManual,chatModel,chatEffort,modelNote,fallback,diagText,historyButton,historyStatus,study,studyNote,studyActions,degradationButton,checkpoint,checkpointNote};
  collapse.onclick=()=>saveSettings({collapsed:!settings.collapsed});
  const sections=[readiness,readingDetails,compare,study,config,diagnostics];
  for(const section of sections){
    section.setAttribute('name','handoff-section');
    section.ontoggle=()=>{
      if(section.open){
        for(const other of sections)if(other!==section&&other.open)other.open=false;
        if(section===config)schedule(0);
      }
      position();
    };
  }
  historyDetails.ontoggle=()=>{renderBackground();position();};
  maintenance.ontoggle=()=>position();
  forcedColors?.addEventListener('change',()=>{renderBackground();position();});
  copy.onclick=()=>copyText(buildHandoffPrompt(),copy,fallback);diagCopy.onclick=()=>copyText(JSON.stringify(diagnostic(),null,2),diagCopy,fallback);
  continuity.onclick=e=>{if(e?.isTrusted)void copyText(CONTINUITY_PROMPT,continuity,fallback);};
  checkpoint.onclick=e=>{if(e?.isTrusted)void saveHandoffCheckpoint();};
  usableButton.onclick=()=>copyText(JSON.stringify(comparison('still_usable'),null,2),usableButton,fallback);
  slowButton.onclick=()=>copyText(JSON.stringify(comparison('slow_or_degraded'),null,2),slowButton,fallback);
  cappedButton.onclick=()=>copyText(JSON.stringify(comparison('maximum_length_banner'),null,2),cappedButton,fallback);
  historyButton.onclick=()=>historyPass?(historyPass.abort=true,historyPass.reason='Stopped on request',render()):void backfillHistory();
  refresh.onclick=()=>{cache=new WeakMap();clearTimeout(timer);timer=0;void load();scan();};
  reset.onclick=()=>resetReading('reset');clear.onclick=()=>resetReading('clear');resetPos.onclick=()=>saveSettings({x:null,y:null});
  moveSide.onclick=()=>saveSettings({x:host.getBoundingClientRect().left+host.offsetWidth/2>=innerWidth/2?8:null});
  header.onpointerdown=e=>{if(e.button!==0||e.target.closest('button'))return;e.preventDefault();const r=host.getBoundingClientRect();drag={id:e.pointerId,x:e.clientX,y:e.clientY,left:r.left,top:r.top};header.setPointerCapture(e.pointerId);};
  header.onpointermove=e=>{if(!drag||drag.id!==e.pointerId)return;settings.x=drag.left+e.clientX-drag.x;settings.y=drag.top+e.clientY-drag.y;position();};
  header.onpointerup=header.onpointercancel=e=>{if(!drag||drag.id!==e.pointerId)return;drag=null;saveSettings({x:settings.x,y:settings.y});};
  window.addEventListener('resize',position);render();
}
// A compact, transcript-free observation accompanies the handoff instruction.
// It is generated on demand, not persisted or sent to a server. The next chat
// must still produce the actual project handoff from its own visible context.
function buildHandoffPrompt(){
  const {counts,hidden,total,progress,cue,savedOnly,held,unavailable,pageFailed,policy}=planningReading();
  const lines=[PROMPT,'','Chat Length Watch observation (local estimate, not ChatGPT context usage):'];
  if(unavailable){
    lines.push('No reliable current reading is available. Do not infer conversation length from the extension.');
  }else{
    lines.push('Observed text: approximately '+Math.round(counts.tokens).toLocaleString('en-US')+' estimated tokens; observed user turns: '+Math.round(counts.userTurns).toLocaleString('en-US')+'.');
    lines.push('Timing-based estimate: '+hidden.toLocaleString('en-US')+'. Combined research estimate: '+total.toLocaleString('en-US')+'.');
    lines.push('Personal planning budget: '+progress.percent+'% (visible text and turns; timing kept separately).');
    lines.push(policy.tokenBudget.toLocaleString('en-US')+' token budget · '+policy.turnBudget+' turn budget.');
    if(cue)lines.push('Early handoff check: '+cue);
    if(record.handoffCheckpoint)lines.push('Last user-verified checkpoint: observed turn '+record.handoffCheckpoint.turn+'.');
    lines.push(held?'Source: previously saved reading held while message IDs are incomplete.':savedOnly?'Source: previously saved observations; current chat messages are not visible.':'Source: locally observed message text; some history may not have been loaded.');
    if(summary?.idless||summary?.limited||record.ledgerCapped){
      lines.push('Counting limitation: '+(summary?.idless?'message identity incomplete; ':'')+((summary?.limited||record.ledgerCapped)?'tracking limit reached; ':'')+'reading may miss or double-count parts of the conversation.');
    }
    if(pageFailed)lines.push('ChatGPT could not load this conversation at the time the prompt was copied.');
  }
  lines.push('The accumulated reading may include edited or regenerated alternatives; it is not a verified active-branch count.');
  lines.push('Coverage is never guaranteed complete. Attach necessary project files and independently verify the handoff state.');
  return lines.join('\n');
}
async function copyText(text,button,fallback){
  const originalLabel=button.getAttribute('data-original-label')||button.textContent;button.setAttribute('data-original-label',originalLabel);
  try{await navigator.clipboard.writeText(text);fallback.classList.add('hidden');button.textContent='Copied';}
  catch{fallback.value=text;fallback.setAttribute('aria-label',originalLabel+' manually');fallback.classList.remove('hidden');fallback.focus();fallback.select();button.textContent='Use Copy on selected text';position();}
  setTimeout(()=>{button.textContent=originalLabel;},2200);
}
let manualDraft=null,modelWrite=null,modelError='',checkpointWrite=null,checkpointError='';
async function saveHandoffCheckpoint(){
  if(ui.checkpoint.disabled||active!==C.chatIdFromPath(location.pathname))return;
  const ticket={};checkpointWrite=ticket;checkpointError='';render();
  const value=await request({type:'handoff-checkpoint',id:active,epoch,revision,turn:record.userTurns});
  if(checkpointWrite!==ticket)return;
  checkpointWrite=null;
  if(value?.ok)accept(value);
  if(!value?.ok||value.stale)checkpointError=value?.stale?'Reading changed. Verify the current checkpoint and try again.':'Checkpoint could not be saved.';
  render();
}
function effortName(value){return value==='extra-high'?'Extra high':value.charAt(0).toUpperCase()+value.slice(1);}
// Keep the old settings keys for backup compatibility. Bind only the active set.
function budgetKey(field){
  return C.budgetFor(record)==='work'?'work'+field[0].toUpperCase()+field.slice(1):field;
}
function hasPins(){return !!(record.chatModel||record.chatEffort);}
function currentChoices(){
  return {model:record.chatModel||'auto',effort:record.chatEffort||'auto'};
}
function setTrackingPanel(open){
  ui.trackingToggle.setAttribute('aria-expanded',String(open));
  ui.modelTools.classList.toggle('hidden',!open);
  if(!open){manualDraft=null;ui.showAll.checked=false;}
}
function openTracking(open,edit=false){
  if(modelWrite||!epoch)return;
  modelError='';
  if(open&&edit){
    // Do not turn a fallback or Latest into a version.
    const seen=summary?.selection?.ambiguous?null:summary?.selection;
    manualDraft={expected:currentChoices(),epoch,revision,
      model:record.chatModel||seen?.displayModel||(C.validVersionedModel(seen?.selectedModel)?seen.selectedModel:''),
      effort:record.chatEffort||(C.STUDY_EFFORTS.includes(seen?.selectedEffort)?seen.selectedEffort:'')};
    ui.showAll.checked=!manualDraft.model;
  }
  setTrackingPanel(open);
  render();position();
}
async function saveTracking(manual){
  if(!active||active!==C.chatIdFromPath(location.pathname)||!epoch||modelWrite)return;
  if(manual&&(!manualDraft||ui.saveManual.disabled))return;
  const ticket={};modelWrite=ticket;modelError='';
  // A draft is local until both choices are saved together. Check the
  // original snapshot so a second tab cannot silently replace a newer edit.
  const snapshot=manualDraft||{epoch,revision,expected:currentChoices()};
  const change=manual?snapshot:{epoch:snapshot.epoch,revision:snapshot.revision,expected:snapshot.expected};
  render();
  const value=await request({type:manual?'chat-manual':'chat-auto',labelsOnly:true,id:active,...change});
  if(modelWrite!==ticket)return;
  modelWrite=null;
  if(value?.ok){
    setTrackingPanel(false);
    accept(value);
    if(value.stale)modelError='Tracking changed in another tab. Review the current settings.';
  }else modelError='Tracking could not be saved. Try again.';
  render();position();schedule(0);
  (manual&&manualDraft?ui.saveManual:ui.autoSwitch).focus();
}
async function saveSettings(patch){
  const value=await request({type:'settings',patch});
  if(value?.ok){applySettings(value.settings,value.sequenceAtSend);clearSaveFailure();if(Object.keys(patch).some(k=>k in C.PROFILE_DEFAULTS))schedule(0);}else{saveFailure=true;saveFailureReason=value?.error||'storage_io';}
  render();
}
// Reading state belongs to a single epoch/revision. DOM ownership survives
// resets and route changes so old mounted content cannot leak into a new chat.
function discardReading(){
  sendProfiles.clear();timedSend=null;pendingReplyTiming=null;pendingPair=null;pairSelection=null;pending.clear();cache=new WeakMap();summary=null;carriedSnapshot=null;dirty=false;
  lastGoodPlanning=null;ledgerPlanningSource=null;ledgerPlanning=null;
  pendingPicker=null;seenPicker=null;
}
function resetSaveRetry(){
  clearTimeout(saveRetryTimer);saveRetryTimer=0;saveRetryAt=0;saveRetryDelay=2000;
}
function clearSaveFailure(){saveFailure=false;saveFailureReason='';}
function accept(value){
  applySettings(value.settings,value.sequenceAtSend);
  if(value.sequenceAtSend<=appliedRecordSequence){
    // A delayed read must not undo a confirmed choice. Read again in case
    // the older request was also a write that finished after the newer read.
    void load(true);return;
  }
  appliedRecordSequence=value.sequenceAtSend;
  const changed=epoch!==null&&(value.epoch!==epoch||(value.record?.revision||'')!==revision);
  if(changed){discardReading();resetStudy();checkpointWrite=null;checkpointError='';}
  if(!epoch||changed)blockedOnLoad=value.research?.outcome==='C';
  if(Object.hasOwn(value,'research'))researchEnabled=value.research?.enabled===true;
  epoch=value.epoch;revision=value.record?.revision||'';record=value.record||{};
  // Close a read-only Auto disclosure if another tab has pinned this chat.
  // An active draft keeps its original snapshot for the worker's stale check.
  if(ui&&!manualDraft&&hasPins()&&ui.trackingToggle.getAttribute('aria-expanded')==='true')setTrackingPanel(false);
  if(Object.hasOwn(value,'storageInfo'))storageInfo=value.storageInfo;
}
async function load(afterCurrent=false){
  if(!active||document.hidden)return;
  if(busy){
    if(afterCurrent)reloadAfterRead=true;
    return;
  }
  const ticket=generation,id=active;busy=true;reloadAfterRead=false;
  const value=await request({type:'get',id});
  if(ticket!==generation)return;busy=false;
  if(!value?.ok){loadFailure=true;render();clearTimeout(retry);retry=setTimeout(()=>{retry=0;load();},loadingRetry);loadingRetry=Math.min(15000,loadingRetry*2);return;}
  lastContact=Date.now();loadFailure=false;loadingRetry=1000;clearTimeout(retry);retry=0;accept(value);
  // Recover any unacknowledged observations captured before a route change.
  // A worker reset invalidates them; never revive readings across an epoch/revision change.
  recoverInterruptedReading(id);
  render();schedule(50);
  if(reloadAfterRead)void load();
}
function recoverInterruptedReading(id){
  const interrupted=interruptedByChat.get(id);
  if(!interrupted)return;
  interruptedByChat.delete(id);
  if(interrupted.epoch!==epoch||interrupted.revision!==revision)return;
  const known=new Map(C.validLedger(record.ledger).map(e=>[e[0],e[1]]));
  for(const row of interrupted.observations){
    if(row.tokens>(known.get(row.id)??-1)||row.thoughtSeconds!==undefined||row.replyProfile){
      queueObservation(pending,row);
    }
  }
  carriedSnapshot=interrupted.snapshot;
  pendingPair=interrupted.pair||null;
  pairSelection=researchEnabled&&pendingPair?interrupted.selection??null:null;
  pendingReplyTiming=interrupted.timing||null;
  pendingPicker=interrupted.picker||null;
  if(pending.size||pendingPair||pendingReplyTiming||pendingPicker){dirty=true;void persist();}
}
async function persist(){
  if(!active||!epoch||saving||Date.now()<saveRetryAt||(!dirty&&!pending.size))return;
  const id=active,ticket=generation,observations=[...pending.values()],snapshot=C.readCounts(summary);
  saving=true;dirty=false;
  const replyTiming=pendingReplyTiming,replyPair=pendingPair,picker=pendingPicker;
  const value=await request({type:'merge',id,epoch,revision,observations,snapshot,...(picker?{picker}:{}),...(replyTiming?{replyTiming}:{}),...(replyPair?{replyPair}:{}),...(replyPair&&researchEnabled&&pairSelection?{sendSelection:pairSelection}:{})});
  if(ticket!==generation)return;saving=false;
  if(!value?.ok){
    saveFailure=true;saveFailureReason=value?.error||'storage_io';dirty=true;
    saveRetryAt=Date.now()+saveRetryDelay;
    const delay=saveRetryDelay;saveRetryDelay=Math.min(60000,saveRetryDelay*2);
    clearTimeout(saveRetryTimer);
    saveRetryTimer=setTimeout(()=>{saveRetryTimer=0;if(!document.hidden)void persist();},delay);
    render();return;
  }
  resetSaveRetry();
  lastContact=Date.now();clearSaveFailure();
  if(value.stale){accept(value);schedule(50);render();return;}
  if(pendingPair===replyPair){pendingPair=null;pairSelection=null;}
  if(pendingReplyTiming===replyTiming)pendingReplyTiming=null;
  if(pendingPicker===picker)pendingPicker=null;
  else if(picker&&pendingPicker&&C.samePicker(pendingPicker.expected,picker.expected)){
    const saved=C.pickerFor(value.record);
    if(saved?.model===picker.observed.model&&(!picker.observed.effort||saved.effort===picker.observed.effort))
      pendingPicker={...pendingPicker,expected:saved};
  }
  const newlyLinked=!!value.record?.importInfo?.liveLinked&&!record.importInfo?.liveLinked;
  // Remove only acknowledged versions; a streamed revision may have arrived meanwhile.
  for(const row of observations)if(pending.get(row.id)===row)pending.delete(row.id);
  const completedThirdPair=replyPair?.[2]&&value.record?.replyPairs?.length===3&&record.replyPairs?.at(-1)?.[2]!==replyPair[2];
  accept(value);render();if(newlyLinked||completedThirdPair)schedule(60);if(dirty||pending.size)void persist();
}
async function resetReading(type){
  const question=type==='clear'?'Delete all saved chat readings, research samples and research events? Open tabs will collect their loaded messages again.':'Rebuild this reading and clear this chat’s linked research? Counts from messages no longer loaded will be lost.';
  if(!confirm(question))return;
  const ticket=generation;
  const value=await request({type,id:active,epoch,revision});
  if(ticket!==generation)return;
  if(!value?.ok){saveFailure=true;saveFailureReason=value?.error||'storage_io';render();return;}
  if(value.stale){accept(value);schedule(50);render();window.alert('The saved history changed in another tab. Review the current reading before trying again.');return;}
  accept(value);discardReading();clearSaveFailure();resetSaveRetry();schedule(50);render();
}
// Preserve observations interrupted by a route change, bounded to 12 chats.
// The worker remains the authority on the route, epoch and revision.
function bufferInterruptedReading(){
  if(!active||!epoch||(!pending.size&&!dirty&&!saving))return;
  const existing=interruptedByChat.get(active);
  const observations=new Map(existing?.observations?.map(row=>[row.id,row])||[]);
  for(const row of pending.values())queueObservation(observations,row);
  interruptedByChat.delete(active);
  const selection=researchEnabled?(pendingPair?pairSelection:existing?.selection):null;
  interruptedByChat.set(active,{epoch,revision,pair:pendingPair||existing?.pair,selection,
    timing:pendingReplyTiming||existing?.timing,picker:pendingPicker||existing?.picker,
    observations:[...observations.values()],snapshot:C.mergeCounts(existing?.snapshot,summary)});
  while(interruptedByChat.size>12)interruptedByChat.delete(interruptedByChat.keys().next().value);
}
// A new route invalidates in-flight completions via generation. Keep global
// settings, node ownership and other chats' interrupted readings intact.
function resetRoute(id){
  active=id;generation++;manualDraft=null;modelWrite=null;modelError='';epoch=null;revision='';record={};resetStudy();researchEnabled=false;
  checkpointWrite=null;checkpointError='';
  discardReading();busy=false;reloadAfterRead=false;saving=false;loadFailure=false;clearSaveFailure();
  lastRead=0;lastContact=0;lastHeartbeatStale=false;
  clearTimeout(retry);retry=0;resetSaveRetry();
}
function navigate(){
  const pathname=location.pathname,id=C.chatIdFromPath(pathname);
  if(id===active){
    if(!id&&timedSend?.pathname!==pathname)timedSend=null;
    return false;
  }
  const opening=!active&&id&&timedSend?.initial&&performance.now()-timedSend.start<=SEND_CONFIRM_MS?timedSend:null;
  if(active&&researchEnabled)visibleLengthNotice();
  closeShortcutHint();bufferInterruptedReading();
  if(historyPass){historyPass.abort=true;historyPass.reason='Conversation changed';historyPass.noRestore=true;}
  resetRoute(id);timedSend=opening;
  if(ui){
    ui.host.style.display=id?'':'none';
    setTrackingPanel(false);
    render();
  }
  if(id)void load();return true;
}
function textSignature(text){
  // Ephemeral provenance for ID-less recycled DOM nodes; this hash never leaves this tab.
  let hash=2166136261;for(let i=0;i<text.length;i++)hash=Math.imul(hash^text.charCodeAt(i),16777619);
  return text.length+':'+(hash>>>0);
}
// Read a completed duration only from a UI control associated with one assistant row.
function reportedThoughtTimes(rows){
  const times=new Map(),workTimes=new Map(),visibility=new WeakMap();
  const wrap='[data-turn-id],[data-turn-key],[data-testid^="conversation-turn"]';
  const groups=[wrap,D.UNIT_SELECTOR];
  const scope=(wrap+','+D.UNIT_SELECTOR+',[data-message-author-role="assistant"]').split(',');
  const selectors=scope.flatMap(parent=>['button','[role="button"]','summary'].map(tag=>parent+' '+tag));
  const controls=document.querySelectorAll(['button[aria-expanded]','[role="button"][aria-expanded]','button[aria-label^="Thought for "]','button[aria-label^="Worked for "]','button[data-testid="thinking-summary"]','button[data-testid="reasoning-summary"]',...selectors].join(','));
  let byNode,byTurn,recognized=0;
  const toolTurns=new Set();
  for(const control of controls){
    if(control.closest('pre,code,.markdown,form,[contenteditable="true"],nav,aside,[data-chm-host]'))continue;
    const timer=C.parseTimer(control.getAttribute('aria-label'))??C.parseTimer(control.textContent);
    if(!timer||D.hidden(control,visibility))continue;
    recognized++;
    if(!byNode){
      byNode=new Map();byTurn=new Map();
      for(const row of rows){
        byNode.set(row.node,row);
        for(const turn of new Set(groups.map(selector=>row.node.closest(selector)))){
          if(!turn)continue;
          if(row.role==='tool')toolTurns.add(turn);
          else if(row.role==='assistant')byTurn.set(turn,byTurn.has(turn)?null:row);
        }
      }
    }
    let node=control;
    while(node&&!byNode.has(node))node=node.parentElement;
    const unit=control.closest(D.UNIT_SELECTOR),turn=control.closest(wrap);
    const carrier=control.closest(D.ROLE_SELECTOR+','+D.UNIT_SELECTOR);
    if(carrier&&['user','tool'].includes(D.roleOf(carrier)))continue;
    const row=byNode.get(node)||(unit&&byTurn.has(unit)?byTurn.get(unit):byTurn.get(turn));
    if(row?.role==='assistant'&&row.id){
      const mixed=toolTurns.has(row.node.closest(wrap))||toolTurns.has(turn)||toolTurns.has(unit);
      const clocks=timer.work?workTimes:times;
      clocks.set(row.node,clocks.has(row.node)?null:{...timer,mixed});
    }
  }
  for(const [node,clock] of workTimes)if(!times.has(node))times.set(node,clock);
  return {times,recognized,associated:[...times.values()].filter(Boolean).length};
}
function queueObservation(map,row){
  const old=map.get(row.id);
  const combined={...old,...row,tokens:Math.max(old?.tokens||0,row.tokens)};
  if(row.thoughtSeconds!==undefined){
    [combined.thoughtSeconds,combined.reportSource]=C.mergeTimer(old?.thoughtSeconds,old?.reportSource,row.thoughtSeconds,row.reportSource);
  }
  if(old&&old.replyProfile===combined.replyProfile&&old.tokens===combined.tokens&&old.thoughtSeconds===combined.thoughtSeconds&&old.reportSource===combined.reportSource)return;
  map.set(row.id,combined);
}
function scan(){
  navigate();if(!active||document.hidden)return;
  if(!ui)makeUI();if(!ui.host.isConnected)document.body.append(ui.host);ui.host.style.display='';
  const started=performance.now(),found=D.collect();
  const clocks=reportedThoughtTimes(found.rows.slice(0,5000)),thoughtTimes=clocks.times;
  let chars=0,limited=false,quarantined=0,idless=0;
  const known=new Map(C.validLedger(record.ledger).map(e=>[e[0],e]));
  const recent=new Set(record.replyPairs?.length===3?record.replyPairs.flatMap(pair=>pair.slice(1,3)):[]);
  const codeIds=new Set();
  const latestReplyId=record.replyPairs?.at(-1)?.[2];
  let lastReplyModel=null;
  const slots=new Map();
  const unique=new Map();let snapshot={tokens:0,userTurns:0,messages:0};
  // These totals describe this mounted scan only, not accumulated active context.
  const mounted=researchEnabled?{user:[0,0],assistant:[0,0],tool:[0,0]}:null;
  function addMounted(role,tokens){if(mounted&&Object.hasOwn(mounted,role)){mounted[role][0]+=tokens;mounted[role][1]++;}}
  // The two-million-character ceiling includes cached samples, not just
  // newly read nodes. Otherwise every incremental scan can count another 2M
  // characters while retaining a misleading uncapped coverage indicator.
  const SCAN_CHAR_LIMIT=2000000,ROW_CHAR_LIMIT=1000000;
  for(const row of found.rows.slice(0,5000)){
    if(chars>=SCAN_CHAR_LIMIT){limited=true;continue;}
    let value=cache.get(row.node);
    if(value){
      if(value.sampledChars>SCAN_CHAR_LIMIT-chars){limited=true;continue;}
      chars+=value.sampledChars;
    }else{
      const text=row.node.textContent||'';
      const sample=text.slice(0,Math.min(ROW_CHAR_LIMIT,SCAN_CHAR_LIMIT-chars));
      chars+=sample.length;
      value={tokens:C.approximateTokens(sample),signature:textSignature(sample),
        sampledChars:sample.length,limited:sample.length<text.length};
      // A row shortened only by the remaining TOTAL budget must not be
      // cached. If earlier virtualized rows disappear, its full content can
      // be measured on the next scan without a DOM mutation on this node.
      if(sample.length===Math.min(text.length,ROW_CHAR_LIMIT))cache.set(row.node,value);
    }
    limited ||= value.limited;
    const key=row.role+':'+(row.id||value.signature);
    const previous=owners.get(row.node);
    // A virtualized DOM node can be reused for a different conversation
    // without changing its turn key. Quarantine unchanged old content, but
    // let a changed content signature establish ownership for the new route.
    const owner=previous?.key===key&&previous.signature===value.signature?previous.owner:active;
    owners.set(row.node,{key,signature:value.signature,owner});
    if(owner!==active){quarantined++;continue;}
    // Empty assistant placeholders are not evidence of readable text; empty users still count (attachments).
    if(!value.tokens&&row.role!=='user')continue;
    if(row.id){
      const hash=C.fingerprint(row.role,row.id),old=unique.get(hash);
      if(row.id.startsWith('m:')&&row.role!=='tool'&&(found.stats.turnMarkers||found.stats.modernTurnMarkers)){
        const slot=row.node.closest('[data-turn-id],[data-turn-key]');
        const key=slot?.getAttribute('data-turn-id')||slot?.getAttribute('data-turn-key');
        if(key&&key.length<=200&&!/^fallback-turn-/i.test(key)){
          const name=C.fingerprint(row.role,'t:'+key);
          slots.set(name,slots.has(name)&&slots.get(name)!==hash?null:hash);
        }
      }
      const slug=row.role==='assistant'&&row.node.getAttribute('data-message-author-role')==='assistant'&&modelSlug(row.node.getAttribute('data-message-model-slug'));
      const versioned=C.validVersionedModel(slug),unprofiled=versioned&&!C.CALIBRATED_MODELS.includes(slug);
      if(hash===latestReplyId&&slug)lastReplyModel=versioned?slug:'other';
      if(recent.has(hash)&&value.tokens>=128){
        if(value.substantialCode===undefined){
          const block=row.node.querySelector('pre');
          value.substantialCode=!!block&&!block.closest('[hidden],[aria-hidden="true"]')&&(block.textContent||'').length>=256;
        }
        if(value.substantialCode)codeIds.add(hash);
      }
      const timer=thoughtTimes.get(row.node);
      const effort=(timer||unprofiled)&&C.studyEffortLabel(row.node.getAttribute('data-message-reasoning-effort')||row.node.getAttribute('data-reasoning-effort'));
      const replyProfile=unprofiled||versioned&&C.STUDY_EFFORTS.includes(effort)?[slug,effort||'unknown','reply','reply'].join('/'):null;
      if(timer){
        // Use the model on this assistant message, including on historical mounts.
        // The model picker may already refer to a different exchange.
        const workSource=slug==='gpt-6.2-sol'?'work-clock-sol62':slug==='gpt-6.2-astra'?'work-clock-astra62':slug&&!unprofiled?'work-clock-other':'work-clock';
        const source=timer.work?workSource:timer.mixed?'mixed-tool':slug==='gpt-6.2-sol'?'reported-sol62':slug==='gpt-6.2-astra'?'reported-astra62':slug&&!unprofiled?'reported-other':'reported';
        queueObservation(unique,{id:hash,role:row.role,tokens:value.tokens,thoughtSeconds:timer.seconds,reportSource:source,...(replyProfile?{replyProfile}:{})});
      }
      else if(replyProfile)queueObservation(unique,{id:hash,role:row.role,tokens:value.tokens,replyProfile});
      else if(!old||old.tokens<value.tokens)queueObservation(unique,{id:hash,role:row.role,tokens:value.tokens});
    }else{idless++;snapshot.tokens+=value.tokens;snapshot.messages++;snapshot.userTurns+=row.role==='user'?1:0;addMounted(row.role,value.tokens);}
  }
  observeReplyClock(found.rows,unique,limited||found.rows.length>5000||idless||quarantined||record.ledgerCapped);
  const manualReplies=new Map();
  for(const pair of [...(record.replyPairs||[]),pendingPair]){
    if(pair?.[2]&&pair[3]!=='tool'&&C.validChatModel(pair[4]))manualReplies.set(pair[2],pair[4]);
  }
  for(const row of unique.values()){
    const savedModel=manualReplies.get(row.id);
    const sent=sendProfiles.get(row.id)||(savedModel?{manual:true,model:savedModel}:null);
    if(row.replyProfile?.endsWith('/unknown/reply/reply')){
      // Keep a same-model effort and its original provenance when the reply omits effort.
      const matchingPair=[pendingPair,...(record.replyPairs||[])].find(pair=>pair?.[2]===row.id);
      const prior=known.get(row.id)?.[5]||matchingPair?.[5];
      if(prior){
        const [model,effort,,origin]=prior.split('/');
        if(model===row.replyProfile.split('/')[0]&&effort!=='unknown'){
          row.replyProfile=[model,effort,'reply',origin].join('/');
        }
      }
    }
    if(row.reportSource==='reported'&&sent&&(sent.model==='other'||C.CALIBRATED_MODELS.includes(sent.model))){
      const model=sent.model==='gpt-6.2-sol'?'sol62':sent.model==='gpt-6.2-astra'?'astra62':'other';
      row.reportSource=(sent.manual?'manual-':sent.modelAssumed?'assumed-':'selected-')+model;
    }
    snapshot.tokens+=row.tokens;snapshot.messages++;snapshot.userTurns+=row.role==='user'?1:0;addMounted(row.role,row.tokens);
    // Store only new or growing IDs in the outgoing queue.
    const old=pending.get(row.id),savedRow=known.get(row.id),knownTokens=savedRow?.[1];
    const savedTimer=savedRow&&!savedRow[4]?.includes('wait')?savedRow:null;
    const timer=row.thoughtSeconds!==undefined&&C.mergeTimer(savedTimer?.[3],savedTimer?.[4],row.thoughtSeconds,row.reportSource);
    const timerChanged=timer&&(timer[0]!==savedTimer?.[3]||timer[1]!==savedTimer?.[4]);
    // Once retention is capped, continue refreshing existing IDs but do not
    // repeatedly attempt to insert unseen IDs that the worker cannot retain.
    const importNeedsMatch=!!record.importInfo&&!record.importInfo.liveLinked;
    if(importNeedsMatch){
      // Only known imported IDs may establish a safe identity match. Replaying
      // a previously imported ID unchanged is useful as a one-time handshake.
      if(knownTokens!==undefined&&!old)pending.set(row.id,row);
    }else if((knownTokens!==undefined||!record.ledgerCapped)&&
        (row.tokens>(knownTokens??-1)||timerChanged||row.replyProfile&&row.replyProfile!==savedRow?.[5]))queueObservation(pending,row);
  }
  limited ||= found.rows.length>5000;

  const codingPairs=(record.replyPairs||[]).filter(pair=>pair[3]!=='tool'&&(codeIds.has(pair[1])||codeIds.has(pair[2])));
  const selection=studySelection(true);
  if(epoch&&!quarantined&&!selection.ambiguous){
    const picker={model:selection.selectedModel,...(selection.selectedEffort?{effort:selection.selectedEffort}:{})};
    if(!C.validPicker(picker))delete picker.effort;
    if(C.validPicker(picker)&&!C.samePicker(picker,seenPicker)){
      seenPicker=picker;
      const previous=C.pickerFor(record);
      if(pendingPicker||picker.model!==previous?.model||picker.effort&&picker.effort!==previous.effort)
        pendingPicker={observed:picker,expected:previous??null};
    }
  }
  const forecast=codingPairs.length>=2?{codeIds,sendProfiles,profile:currentPlanningProfile(selection,lastReplyModel)}:null;
  const lastAnswer=found.rows.findLast(row=>row.role==='assistant'&&row.id);
  let possibleAlternatives=!!summary?.possibleAlternatives||!!found.stats.alternativeGroups;
  if(!quarantined&&summary?.slots&&!possibleAlternatives){
    for(const [slot,id] of slots){
      const prior=summary.slots.get(slot);
      if(id&&prior&&id!==prior){possibleAlternatives=true;break;}
    }
  }
  summary={slots,possibleAlternatives,latestAssistant:lastAnswer?C.fingerprint('assistant',lastAnswer.id):null,clockControls:clocks.recognized,associatedClocks:clocks.associated,forecast,selection,lastReplyModel,...C.mergeCounts(carriedSnapshot,snapshot),loaded:snapshot.messages,idless,quarantined,limited,stats:found.stats,mounted};lastRead=Date.now();lastDuration=performance.now()-started;
  // A virtualizer can replace a large mounted viewport with a smaller one.
  // That changes the transient snapshot, but does NOT change already saved
  // high-water counts. Avoid a worker merge on every such viewport transition.
  // New durable message IDs still flow through pending even below that floor.
  const saved=C.readCounts(record),observed=C.mergeCounts(record,summary);
  const advanced=['tokens','userTurns','messages'].some(k=>observed[k]>saved[k]);
  if(advanced||pending.size||pendingReplyTiming||pendingPair||pendingPicker||saveFailure){dirty=true;void persist();}
  render();
}
// Detect ChatGPT's visible failure without copying the full conversation text.
// A large chat can contain megabytes of DOM text; always bound the work.
// This observes a UI string, never an HTTP status or a response body.
function errorWithin(node){
  if(!node)return false;
  const stack=[node];let visited=0,remaining=12000,tail='';
  while(stack.length&&visited++<350&&remaining>0){
    const n=stack.pop();
    if(n.nodeType===1&&n.hasAttribute?.('data-chm-host'))continue;
    const kids=n.childNodes?.length?n.childNodes:n.children;
    if(kids?.length){for(let i=kids.length-1;i>=0;i--)stack.push(kids[i]);continue;}
    const raw=n.nodeType===3?n.nodeValue:n.textContent;
    if(typeof raw!=='string'||!raw.length)continue;
    const text=raw.slice(0,remaining);remaining-=text.length;
    const joined=tail+text;
    if(joined.includes(CHAT_PAGE_LOAD_ERROR))return true;
    tail=joined.slice(-CHAT_PAGE_LOAD_ERROR.length+1);
  }
  return false;
}
function chatPageLoadFailed(){
  if(!active||summary?.loaded)return false;
  const main=document.querySelector('main');
  return errorWithin(main)||!!(main&&errorWithin(document.body));
}
function diagnostic(){
  const reading=planningReading(),ledger=record.ledger||[],policy=reading.policy;
  const byId=new Map((record.replyPairs||[]).filter(pair=>pair[2]).map(pair=>[pair[2],pair[0]]));
  const recentTiming=[];
  for(let i=ledger.length-1;i>=0&&recentTiming.length<3;i--){
    const row=ledger[i];
    if(row[2]===0&&(summary?.latestAssistant===row[0]||byId.has(row[0])||row[5]||C.validTimedRow(row))){
      recentTiming.unshift({userTurn:byId.get(row[0])??null,...C.timingContribution(row)});
    }
  }
  const picker=C.pickerFor(record);
  return {budgetSource:C.budgetFor(record)==='work'?'saved':'default',
    lastSeenPicker:picker?{model:picker.model,effort:picker.effort}:null,livePicker:summary?.selection??null,
    planningPolicy:{basis:'visible',tokenBudget:policy.tokenBudget,turnBudget:policy.turnBudget,warnPercent:policy.warnPercent,criticalPercent:policy.criticalPercent},
    handoffCheckpoint:record.handoffCheckpoint||null,
    mountedClocks:{recognized:summary?.clockControls??0,associatedReplies:summary?.associatedClocks??0},recentTiming,timingTotals:{visible:reading.counts.tokens,timing:reading.hidden,total:reading.total},version:BUILD_VERSION,estimator:C.TOKEN_ESTIMATOR,previouslySavedValuesMayBeLegacy:true,routeRecognized:!!active,documentVisible:!document.hidden,chatPageLoadFailed:chatPageLoadFailed(),coverage:'partial; full history unknown',
    recentReplyObservations:(record.replyPairs||[]).map(([turn,,,source])=>({turn,source})),
    recentObservedReplyWaitSeconds:(record.replyWaits||[]).map(row=>row[1]),
    solProfileReplies:savedSolReplies,
    assumedSolTimerReplies:savedAssumedReplies,selectedSolTimerReplies:savedSelectedReplies,
    possibleAlternatives:!!summary?.possibleAlternatives,candidates:summary?.stats||null,readableLoaded:summary?.loaded??0,withoutDurableIds:summary?.idless??0,quarantined:summary?.quarantined??0,
    scanCapped:!!summary?.limited,ledgerCapped:!!record.ledgerCapped,savedMessages:C.readCounts(record).messages,
    legacyBaseline:!!record.legacy,saveFailed:saveFailure,saveError:saveFailure?saveFailureReason:null,loadFailed:loadFailure,pending:pending.size,
    lastScanAgeSeconds:lastRead?Math.round((Date.now()-lastRead)/1000):null,lastScanMilliseconds:Math.round(lastDuration),
    chatTag:active?C.fingerprint('conversation',active).slice(0,8):null,
    bufferedInterruptedChats:interruptedByChat.size,
    storageUsedBytes:storageInfo?.usedBytes??null,
    storageSampleAgeSeconds:storageInfo?.checkedAt?Math.round((Date.now()-storageInfo.checkedAt)/1000):null,
    manualHistoryPass:lastHistoryPass?.chat===active?lastHistoryPass.result:null,
    offlineHistoryImported:!!record.importInfo,offlineExportUpdatedAt:record.importInfo?.exportUpdatedAt||null,offlineLiveIdsLinked:!!record.importInfo?.liveLinked};
}
function comparison(classification){
  const counts=C.mergeCounts(record,summary);
  const reading=planningReading(),policy=reading.policy;
  return {schema:'chat-handoff-meter-comparison-v1',classification,sessionMode:'unknown',recordedAt:new Date().toISOString(),
    observed:{approxTextTokens:counts.tokens,userTurns:counts.userTurns,messages:counts.messages,estimatorForNewObservations:C.TOKEN_ESTIMATOR,olderSavedValuesMayBeLegacy:true},
    planning:{basis:'visible',textTokenBudget:policy.tokenBudget,visibleTextTokens:reading.counts.tokens,estimatedTimingTokens:reading.hidden,estimatedTotalTokens:reading.total,turnBudget:policy.turnBudget,percent:reading.unavailable?null:reading.progress.percent,source:reading.unavailable?'unavailable':reading.savedOnly?'saved-only':'observed'},
    uncertainty:{historyCoverageUnknown:true,loadedNow:summary?.loaded??0,withoutDurableIds:summary?.idless??0,
      trackingCapped:!!(summary?.limited||record.ledgerCapped),legacyBaseline:!!record.legacy,saveFailed:saveFailure,
      manualHistoryPass:lastHistoryPass?.chat===active?lastHistoryPass.result:null,
      offlineHistoryImported:!!record.importInfo,offlineExportUpdatedAt:record.importInfo?.exportUpdatedAt||null,offlineLiveIdsLinked:!!record.importInfo?.liveLinked},
    note:'Observed ledger may include edited/regenerated branches; not an active-branch count. Unverified cutoff correlation only. Note the model, approximate active working time, tool workload, and whether the actual new-chat/maximum-length banner was shown. A slow chat is not a confirmed cutoff. No chat ID or text included.'};
}
function format(n){return n>=1000?new Intl.NumberFormat(undefined,{notation:'compact',maximumFractionDigits:1}).format(n):n.toLocaleString();}
// Read dedicated control labels only on an eligible research observation.
// Selector support is experimental; unrecognized, hidden, conflicting or absent
// labels remain unknown. Never inspect a menu's arbitrary text or transcript.
function currentPlanningProfile(selection,lastModel){
  return C.planningProfile(selection,settings,lastModel,record.chatModel,record.chatEffort,C.pickerFor(record));
}
const modelControlOwners=new WeakMap(),effortControlOwners=new WeakMap(),composerEffortOwners=new WeakMap();
const nearbyOwners=new WeakMap();
const composerButtons='button,[role="button"]';
function pickerScope(){
  const editor=document.querySelector('[id="prompt-textarea"]');
  if(!editor||editor.closest(SHORTCUT_EXCLUDED))return null;
  const form=editor.closest('form,[role="form"]');
  if(form)return form;
  // Some Work layouts use a compact wrapper without a form.
  let scope=editor.parentElement;
  for(let i=0;scope&&i<6&&!scope.matches('body,main,html');i++,scope=scope.parentElement){
    if(scope.querySelector(D.MARKER_SELECTOR))break;
    if(scope.querySelector(composerButtons)&&scope.querySelector('[data-testid="send-button"],[data-composer-navigation-target="send"]'))return scope;
    if(i===0&&scope.querySelector(composerButtons))return scope;
  }
  return null;
}
function composerLabel(raw){
  // Adjacent spans may render with a CSS gap but have no text separator.
  const label=raw?.replace(/(astra|sol|terra|luna|thinking|pro)(?=medium|high|extra|xhigh|max|low|ultra|persistent|none|minimal|light|heavy|standard|extended)/i,'$1 ')
    .replace(/extraHigh$/i,'Extra High');
  const parsed=C.studyModelLabel(label);
  if(parsed&&C.validVersionedModel(parsed.model))return parsed;
  const effort=C.studyEffortLabel(label);
  return C.STUDY_EFFORTS.includes(effort)?{model:null,effort}:null;
}
function modelSlug(raw){
  return C.modelIdentity(raw)?.model??raw;
}
// The unified picker can show "6.2 Sol" for gpt-6-2-thinking. The friendly
// name supplements, never replaces, the structured ID and its timer profile.
// Never map a generic ID to a family without evidence in this same control.
function pickerDisplayModel(id,node,visibility){
  const base=C.modelIdentity(id);
  if(!base||!['thinking','instant'].includes(base.family))return null;
  // Model and level can be adjacent spans. Ignore the hidden animation
  // alternatives even when the marker wraps the whole button.
  let visited=0;
  function visibleText(el){
    if(++visited>64)return '';
    if(el.nodeType===3)return el.nodeValue;
    if(el.nodeType!==1||el.matches('[data-reasoning-effort],[inert],svg,.sr-only')||
      D.hidden(el,visibility,true)||getComputedStyle(el).opacity==='0')return '';
    return el.childNodes?Array.from(el.childNodes,visibleText).join(' '):el.textContent;
  }
  const text=visibleText(node).trim();
  if(visited>64||!text||text.length>80)return null;
  const label=text.replace(/(\d)(?=astra|sol|terra|luna)/i,'$1 ').replace(/(astra)\s+pro$/i,'$1 Ultra');
  const parsed=composerLabel(label)??C.studyModelLabel(label);
  const shown=C.modelIdentity(parsed?.model);
  if(shown?.version===base.version&&C.MODEL_FAMILIES.includes(shown.family))return shown.model;
  return C.MODEL_FAMILIES.includes(parsed?.model)?'gpt-'+base.version+'-'+parsed.model:null;
}
const structuredOwners=new WeakMap();
const HEADER_MODELS='button[data-testid="model-switcher"],button[data-testid="model-selector"]';
// Read a single agreed identity from a dedicated control. Never persist
// its raw attributes or turn a relative name into a version.
function controlIdentity(labels,visibility,button){
  const models=new Set(),names=new Set();
  for(const label of labels){
    if(D.hidden(label,visibility,true)||getComputedStyle(label).opacity==='0')continue;
    const id=label.getAttribute('data-model-selection-label');
    const identity=id==='latest'?{model:'latest'}:C.modelIdentity(id);
    if(!identity)return null;
    models.add(identity.model);
    const name=pickerDisplayModel(identity.model,label,visibility);
    if(name)names.add(name);
  }
  if(models.size!==1)return null;
  const [model]=models;
  if(!names.size&&labels.length===1&&labels[0]!==button){
    const name=pickerDisplayModel(model,button,visibility);
    if(name)names.add(name);
  }
  return names.size===1?{model,displayModel:[...names][0]}:{model};
}
function modelMarkers(button){
  const labels=Array.from(button.querySelectorAll('[data-model-selection-label]'));
  if(button.hasAttribute('data-model-selection-label'))labels.push(button);
  return labels;
}
// Pro on the unified Astra reasoning slider is the renamed Ultra level.
// A versioned model such as "6 Pro" remains a model, never an effort.
function pickerEffort(value){
  return value?.trim().toLowerCase()==='pro'?'ultra':C.studyEffortLabel(value);
}
function structuredPicker(){
  const buttons=document.querySelectorAll('button[data-composer-navigation-target="reasoning"]');
  const unknown=reason=>({selectedModel:null,selectedEffort:null,ambiguous:true,pickerSource:reason});
  if(buttons.length>8)return unknown('too-many-controls');
  const visibility=new WeakMap();
  let found=null,retained=false,skipped=null;
  for(const button of buttons){
    const labels=modelMarkers(button);
    const attr=button.getAttribute('data-selected-reasoning-effort');
    if(!labels.length&&button.getAttribute('aria-label')!=='Select ChatGPT model')continue;
    // A composer can share the conversation region, but never a message.
    if(button.closest(D.MARKER_SELECTOR+',article,aside,nav,pre,code,[contenteditable="true"],[data-chm-host],#app-shell-sidebar,[inert],[role="menu"],[role="listbox"],[role="dialog"]')){
      skipped='excluded-container';continue;
    }
    if(D.hidden(button,visibility,true)||!button.getClientRects().length||getComputedStyle(button).opacity==='0'){
      skipped='hidden-control';continue;
    }
    const identity=labels.length?controlIdentity(labels,visibility,button):null;
    if(labels.length&&!identity)return unknown('model-unreadable');
    // Animated spans may contain every effort at once. Prefer the selected
    // attribute, even during a re-render or while the menu is open.
    const text=(!labels.length||attr===null&&!button.querySelector('[data-reasoning-effort]'))?
      button.textContent?.trim():'';
    const visibleEffort=pickerEffort(text);
    const inline=!visibleEffort&&text?C.studyModelLabel(text.replace(/(astra)\s+pro$/i,'$1 Ultra')):null;
    if(identity&&inline&&C.validVersionedModel(inline.model)&&identity.model!==inline.model&&identity.displayModel!==inline.model)return unknown('picker-conflict');
    const effort=attr===null?(visibleEffort||inline?.effort||null):pickerEffort(attr);
    const model=identity?.model??inline?.model??null;
    const previous=structuredOwners.get(button);
    if(active&&previous&&previous.chat!==active&&previous.model===model&&previous.effort===effort){
      retained=true;continue;
    }
    if(active)structuredOwners.set(button,{chat:active,model,effort});
    if(found&&(found.selectedModel!==model||found.selectedEffort!==effort))return unknown('picker-conflict');
    const pickerSource=!model?'effort-only':!effort?'unsupported-effort':
      identity?'composer-attributes':'composer-label';
    const displayModel=identity?.displayModel;
    const displayEffort=effort==='ultra'&&(/^pro$/i.test(attr?.trim()||'')||
      attr===null&&/(?:^|astra\s+)pro$/i.test(text))?'pro':null;
    if(!found)found={selectedModel:model,selectedEffort:effort,ambiguous:false,pickerSource,...(displayModel?{displayModel}:{}),...(displayEffort?{displayEffort}:{})};
    else{
      if(found.displayModel!==displayModel)delete found.displayModel;
      if(found.displayEffort!==displayEffort)delete found.displayEffort;
    }
  }
  if(found)return found;
  if(retained)return {selectedModel:null,selectedEffort:null,ambiguous:false,pickerSource:'previous-route'};
  return skipped;
}
function studySelection(forPlanning=false,withSpeed=false){
  let ambiguous=false;
  const excluded=D.EXCLUDE+','+D.CONVERSATION+','+D.MARKER_SELECTOR+',#app-shell-sidebar';
  const visibility=new WeakMap();
  function controls(selector,parse,attributes=['aria-label','textContent'],exclude=excluded,requireReasoningTarget=false,optional=false){
    const nearby=parse===composerLabel;
    const nodes=nearby?selector:document.querySelectorAll(selector);
    if(nodes.length>(nearby?32:8)){ambiguous=true;return [];}
    const values=[];
    const owners=nearby?nearbyOwners:parse===C.studyModelLabel?modelControlOwners:parse===C.studyEffortLabel?(requireReasoningTarget?composerEffortOwners:effortControlOwners):null;
    for(const node of nodes){
      // Never let an excluded structured picker re-enter via the older text path.
      if(node.matches('button[data-composer-navigation-target="reasoning"]')&&
         (node.hasAttribute('data-model-selection-label')||node.querySelector('[data-model-selection-label]')||
          node.getAttribute('aria-label')==='Select ChatGPT model'))continue;
      if(node.closest(exclude)||D.hidden(node,visibility)||
        (requireReasoningTarget&&node.getAttribute('data-composer-navigation-target')!=='reasoning'))continue;
      const header=selector===HEADER_MODELS;
      if(header&&(!node.getClientRects().length||getComputedStyle(node).opacity==='0'))continue;
      const markers=header?modelMarkers(node):[];
      const identity=markers.length?controlIdentity(markers,visibility,node):null;
      if(markers.length&&!identity){ambiguous=true;continue;}
      const rawLabels=attributes.map(attribute=>(attribute==='textContent'?node.textContent:node.getAttribute(attribute))?.slice(0,81));
      if(active&&owners){
        // A composer can outlive the transcript in a same-tab navigation.
        // Reuse a control only after its label changes or it remounts.
        const signature=JSON.stringify([identity,...rawLabels]),previous=owners.get(node);
        if(previous?.signature===signature&&previous.chat!==active)continue;
        owners.set(node,{signature,chat:active});
      }
      const before=values.length;
      if(identity)values.push({...identity,effort:null});
      for(const label of rawLabels){
        const value=parse(label);
        if(value!==null)values.push(identity?.displayModel&&value.model===identity.displayModel?
          {...value,model:identity.model}:value);
      }
      // A generic ChatGPT heading supplies no version. Treat any other
      // unreadable dedicated selector as conflicting evidence.
      if(!optional&&values.length===before){
        const neutral=header&&rawLabels.some(v=>v?.trim()==='ChatGPT')&&
          rawLabels.every(v=>!v||['ChatGPT','Select ChatGPT model'].includes(v.trim()));
        if(!neutral)ambiguous=true;
      }
    }
    return values;
  }
  const consensus=values=>{
    const set=new Set(values.filter(v=>v!==null));
    if(set.size>1)ambiguous=true;
    return set.size===1?[...set][0]:null;
  };
  const structured=structuredPicker();
  // Remember ownership even if a complete composer currently takes priority.
  // A retained header on the next route must not fill an effort-only picker.
  const headers=controls(HEADER_MODELS,C.studyModelLabel,
    ['aria-label','textContent'],excluded+',article,[role="menu"],[role="listbox"],[role="dialog"],[inert]');
  function legacySelection(){
    const models=[...headers];
    const efforts=controls('button[data-testid="thinking-effort-selector"],button[data-testid="reasoning-effort-selector"],button[data-testid="thinking-effort-button"]',C.studyEffortLabel);
    // Live composer control can be inside a form; allow only its dedicated
    // reasoning attribute, never composer text or transcript descendants.
    const composerExcluded=excluded.split(',').filter(s=>s!=='form').join(',');
    const composerModels=controls('button[data-composer-navigation-target="reasoning"]',C.studyModelLabel,['aria-label','textContent'],composerExcluded,false,true);
    models.push(...composerModels);
    const composerEfforts=controls('button[data-selected-reasoning-effort]',C.studyEffortLabel,['data-selected-reasoning-effort'],composerExcluded,true);
    const scope=pickerScope();
    if(scope){
      const controlsHere=[...scope.querySelectorAll(composerButtons)].filter(n=>
        !n.querySelector('[id="prompt-textarea"],[contenteditable="true"],textarea'));
      const local=controls(controlsHere,composerLabel,['aria-label','title','textContent'],
        composerExcluded+',article,[role="menu"],[role="listbox"],[role="dialog"],[inert]',false,true);
      for(const entry of local){
        if(entry.model)models.push(entry);
        else efforts.push(entry.effort);
      }
    }
    // Join a compact family label to a version only when controls agree on one generation.
    const labels=C.resolveModelLabels(models.map(v=>v.model));
    const planningLabels=labels.every(label=>label==='gpt-6.2')?[]:labels;
    const selectedModel=consensus(forPlanning?planningLabels:labels);
    const selectedEffort=consensus([...composerEfforts,...efforts,...models.map(v=>v.effort)]);
    return {selectedModel,selectedEffort,ambiguous,pickerSource:'legacy'};
  }
  let selection=structured&&typeof structured==='object'?structured:legacySelection();
  if(selection.pickerSource==='effort-only'&&headers.length){
    // An explicit, unambiguous model control may complement the composer.
    // A generic Latest label never implies a generation or a session type.
    const model=consensus(C.resolveModelLabels(headers.map(v=>v.model)));
    consensus([selection.selectedEffort,...headers.map(v=>v.effort)]);
    if(!ambiguous&&model)selection={...selection,selectedModel:model,pickerSource:'split-controls'};
  }
  if(!selection.ambiguous&&['legacy','split-controls'].includes(selection.pickerSource)){
    const names=new Set(headers.filter(h=>h.model===selection.selectedModel&&h.displayModel).map(h=>h.displayModel));
    if(names.size===1)selection.displayModel=[...names][0];
  }
  if(typeof structured==='string')selection.skippedControl=structured;
  if(forPlanning&&!withSpeed)return selection;
  const {selectedModel,selectedEffort}=selection;
  // Speed describes the visible control at observation only. No inferred tier.
  ambiguous=false;
  const speed=controls('button[data-testid="speed-selector"],button[data-testid="response-speed-selector"]',raw=>{
    const value=raw?.trim().toLowerCase().replace(/^(?:response )?speed:\s*/,'').replace(/^ultra[ -]fast$/,'ultrafast');
    return C.SPEEDS.includes(value)?value:null;
  });
  const selectedSpeed=consensus(speed);
  return {...(forPlanning?selection:{selectedModel,selectedEffort}),
    ...(!ambiguous&&selectedSpeed?{selectedSpeed}:{})};
}
// Only a visible app notice with explicit conversation-length wording qualifies.
// User and assistant message text can quote the same wording without a block.
const NOTICE_SELECTOR='[role="alert"],[role="alertdialog"],[data-sonner-toast],[data-testid="conversation-error"]';
const NOTICE_EXCLUDED=D.MARKER_SELECTOR+',nav,aside,article,.markdown,pre,code,blockquote,[contenteditable="true"],[data-chm-host]';
const noticeOwners=new WeakMap();
const LENGTH_NOTICE=/^you(?:['’]ve| have) reached the maximum length for this conversation(?:, but you can keep talking by starting a new chat)?[.!]?$/i;
// Read only the notice body. Action labels such as “Start new chat” are
// separate controls. Do not search for a phrase inside arbitrary page text.
function lengthNoticeText(root,visibility){
  let text='',visited=0;
  function visit(node){
    if(++visited>64||text.length>240)return false;
    if(node.nodeType===3){text+=node.nodeValue.slice(0,241);return true;}
    if(node.nodeType!==1)return true;
    if(node.matches('button,a,[role="button"],[role="link"],svg')||
       D.hidden(node,visibility)||getComputedStyle(node).opacity==='0')return true;
    const children=node.childNodes||node.children;
    if(!children.length)text+=node.textContent.slice(0,241);
    else for(const child of children)if(!visit(child))return false;
    return true;
  }
  return visit(root)&&text.length<=240?text.replace(/\s+/g,' ').trim():'';
}
function visibleLengthNotice(){
  const visibility=new WeakMap();
  const nodes=document.querySelectorAll(NOTICE_SELECTOR);
  for(let i=0;i<Math.min(nodes.length,24);i++){
    const node=nodes[i];
    if(node.closest(NOTICE_EXCLUDED)||node.querySelector(D.MARKER_SELECTOR)||D.hidden(node,visibility)||
       getComputedStyle(node).opacity==='0')continue;
    if(node.querySelector('pre,code,blockquote,.markdown,[contenteditable="true"]'))continue;
    const descriptions=node.querySelectorAll('[data-description]');
    const body=descriptions[0]||node;
    let transparent=false;
    for(let parent=body.parentElement;parent;parent=parent.parentElement){
      if(getComputedStyle(parent).opacity==='0'){transparent=true;break;}
    }
    if(transparent)continue;
    if(descriptions.length>1||body.closest('button,a,[role="button"],[role="link"]')||
       !LENGTH_NOTICE.test(lengthNoticeText(body,visibility)))continue;
    const owner=noticeOwners.get(node);
    if(owner&&owner!==active)continue;
    noticeOwners.set(node,active);return true;
  }
  return false;
}
let noticeRequest=null,noticeSaved=false,noticeRetryAt=0,noticeArmed=false,blockedOnLoad=false;
function showNoticeStatus(text,error=false){
  if(!ui)return;
  ui.noticeStatus.textContent=text;
  ui.noticeStatus.classList.toggle('hidden',!text);
  ui.noticeStatus.classList.toggle('error',error);
  if(text)ui.studyNote.textContent=text;
  position();
}
// Event research shares the existing opt-in, but never changes normal tracking.
function resetStudy(){
  eventSignature='';eventRecheckAt=Infinity;eventFlight=null;eventRetryAt=0;eventReading=null;
  noticeRequest=null;noticeSaved=false;noticeRetryAt=0;noticeArmed=false;blockedOnLoad=false;
  showNoticeStatus('');
  if(ui)ui.studyNote.textContent='Record what happened in this chat.';
}
function policyValues(policy){
  return [policy.tokenBudget,policy.turnBudget,policy.warnPercent,policy.criticalPercent];
}
function studyPayload(counts,coverage,policy){
  return {type:'research-event',id:active,epoch,revision,u:counts.userTurns,t:counts.tokens,coverage,
    sessionMode:'unknown',
    policy:policyValues(policy)};
}
function captureStudy(counts,progress,unavailable,pageFailed,savedOnly,cue,policy,total){
  ui.study.classList.toggle('hidden',!researchEnabled);
  const eligible=researchEnabled&&active&&epoch&&C.chatIdFromPath(location.pathname)===active&&!document.hidden&&ui.host.isConnected;
  const coverage=unavailable||pageFailed?'unavailable':savedOnly?'saved-only':'partial';
  const saved=C.readCounts(record);
  const observationReady=eligible&&coverage!=='unavailable'&&!historyPass&&!saving&&!dirty&&!pending.size&&
    saved.userTurns===counts.userTurns&&saved.tokens===counts.tokens&&saved.userTurns>0;
  // Manual reports remain possible when a length block makes the page unavailable.
  eventReading=eligible?studyPayload(savedOnly&&!unavailable?counts:saved,coverage,policy):null;
  if(eventReading&&summary?.possibleAlternatives)eventReading.possibleAlternatives=true;
  if(eventReading&&coverage==='partial'&&cue)eventReading.earlyCue=true;
  for(const button of ui.studyActions.children)button.disabled=!eventReading;
  ui.degradationButton.disabled=!observationReady||coverage!=='partial';
  if(eligible&&summary&&!noticeSaved&&!noticeRequest&&!summary.quarantined&&Date.now()>=noticeRetryAt){
    // Require a loaded, unblocked chat first. A block already present on
    // opening a chat has no reliable onset. Keep the manual fallback.
    if(!visibleLengthNotice()){
      if(summary.loaded&&!pageFailed&&!blockedOnLoad)noticeArmed=true;
    }else if(!saving&&(!dirty&&!pending.size||saveFailure)){
      void reportLengthNotice();
    }
  }
  if(!observationReady)return;
  const m=studyPayload(saved,coverage,policy);
  if(summary?.possibleAlternatives)m.possibleAlternatives=true;
  const pair=record.replyPairs?.at(-1);
  const replyId=pair?.[0]===m.u?pair[2]:null;
  const clock=replyId&&record.ledger?.findLast(row=>row[0]===replyId)?.slice(3);
  const sig=JSON.stringify([m.u,m.sessionMode,m.policy,progress.status,coverage,!!m.possibleAlternatives,!!cue,replyId,clock,savedTimingTokens]);
  if(eventFlight||(sig===eventSignature&&m.t<eventRecheckAt)||Date.now()<eventRetryAt)return;
  if(coverage==='partial'&&cue)m.earlyCue=true;
  if(coverage==='partial'){
    const legacyProgress=C.computeProgress(total,counts.userTurns,policy);
    if(C.handoffCue(legacyProgress,policy,counts.userTurns,record.replyWaits,record.ledger,record.replyPairs,summary?.forecast))m.adaptiveCue=true;
    if(summary?.mounted)m.workload={mounted:summary.mounted,...studySelection()};
  }
  const ticket={};eventFlight=ticket;
  void request({...m,kind:'observe'}).then(value=>{
    if(eventFlight!==ticket)return;eventFlight=null;
    if(value?.ok){
      eventSignature=sig;eventRetryAt=0;
      eventRecheckAt=Number.isSafeInteger(value.recheckAt)&&value.recheckAt>m.t?value.recheckAt:Infinity;
      render();
    }
    else{eventRetryAt=Date.now()+15000;ui.studyNote.textContent='Research observation not saved; normal tracking is unchanged.';}
  });
}
async function reportLengthNotice(){
  const ticket={};noticeRequest=ticket;
  const value=await request({...eventReading,kind:'C',notice:true,...(!noticeArmed?{onOpen:true}:{})});
  if(noticeRequest!==ticket)return;
  noticeRequest=null;
  if(value?.ok){
    noticeSaved=true;
    showNoticeStatus(value.duplicate?'Length block already recorded.':value.onOpen?
      'Length block already visible on open. Timing unknown.':value.protected?
      'Length notice seen. Earlier research choice kept.':'Length block recorded.');
  }else{
    noticeRetryAt=Date.now()+15000;
    showNoticeStatus('Length block not saved. Use Research checkpoint → Length blocked.',true);
  }
}
async function reportStudyEvent(kind){
  const m=eventReading;
  if(!m||!researchEnabled||document.hidden||C.chatIdFromPath(location.pathname)!==m.id)return;
  if(kind==='C'&&!confirm('Confirm ChatGPT explicitly blocked a send because this conversation reached its length limit (not a usage quota, network error or advisory banner)?'))return;
  if(kind==='M'&&!confirm('Confirm you are handing off this conversation now because answers became unreliable, not merely because the length meter warned?'))return;
  if(kind==='D'&&!confirm('Record the first noticeable drop in answer quality while you continue using this chat?'))return;
  const ticket=generation;
  const value=await request({...m,kind});
  if(ticket!==generation||epoch!==m.epoch||revision!==m.revision)return;
  if(value?.ok&&kind==='C'){
    noticeSaved=true;noticeRequest=null;
    showNoticeStatus(value.duplicate?'Length block already recorded.':'Length block recorded.');
  }else if(value?.ok&&kind==='D')ui.studyNote.textContent=value.duplicate?'First degradation checkpoint already saved.':'First degradation checkpoint saved. You can keep using this chat.';
  else ui.studyNote.textContent=value?.ok?'Research checkpoint saved.':`Checkpoint not saved (${value?.error||'storage unavailable'}). Try again.`;
}
// On a reload only the durable ledger can back an ID-incomplete observation.
function durablePlanning(){
  if(ledgerPlanningSource!==record){
    ledgerPlanningSource=record;
    const rows=C.validLedger(record.ledger);
    ledgerPlanning=rows.length?C.readCounts({
      tokens:rows.reduce((n,row)=>n+row[1],0),
      userTurns:rows.reduce((n,row)=>n+row[2],0),messages:rows.length
    }):null;
  }
  return ledgerPlanning;
}
function planningReading(){
  const observed=C.mergeCounts(record,summary);
  const trackingCap=!!summary?.limited||!!record.ledgerCapped;
  const imported=!!record.importInfo;
  const importedDate=imported&&record.importInfo.exportUpdatedAt?new Date(record.importInfo.exportUpdatedAt*1000).toLocaleDateString():null;
  const stale=!!lastContact&&Date.now()-lastContact>45000;
  const identityLimited=!!summary?.idless;
  const pageFailed=chatPageLoadFailed();
  const identityFallback=identityLimited&&!imported;
  const hardUnavailable=loadFailure||saveFailure||!epoch||document.hidden||!!summary?.quarantined||(trackingCap&&!imported)||stale;
  const held=identityFallback&&!hardUnavailable&&!pageFailed?(lastGoodPlanning||durablePlanning()):null;
  if(timingRecord!==record){
    timingRecord=record;savedRange=C.timingEstimate(record.ledger);savedTimingTokens=savedRange.point;
    savedSolReplies=0;savedAssumedReplies=0;savedSelectedReplies=0;
    for(const row of record.ledger||[]){
      if(row[4]==='reported-sol62')savedSolReplies++;
      if(row[4]==='assumed-sol62')savedAssumedReplies++;
      if(row[4]==='selected-sol62')savedSelectedReplies++;
    }
  }
  const counts=held||observed,hidden=held?.timingTokens??savedTimingTokens;
  const policy=C.planningSettings(settings,C.budgetFor(record));
  const total=counts.tokens+hidden,progress=C.computeProgress(counts.tokens,counts.userTurns,policy);
  const previouslySaved=counts.tokens>0||counts.userTurns>0||counts.messages>0;
  const savedOnly=!!held||(previouslySaved&&!summary?.loaded);
  const unavailable=(!summary?.loaded&&!previouslySaved)||hardUnavailable||(identityFallback&&!held);
  const cue=!unavailable&&!pageFailed&&!savedOnly&&!trackingCap&&(!imported||record.importInfo.liveLinked)?
    C.handoffCue(progress,policy,counts.userTurns,record.replyWaits,record.ledger,record.replyPairs,null,true):'';
  return {counts,hidden,total,progress,cue,policy,trackingCap,identityLimited,pageFailed,stale,held,previouslySaved,savedOnly,unavailable,imported,importedDate};
}
// The short list follows this conversation. Always keep the live and
// manually pinned options reachable, even for a newly detected model.
function trackingChoices(select,include){
  for(const option of select.children){
    if(!option.value)continue;
    const hide=!ui.showAll.checked&&!include.has(option.value);
    if(!!option.hidden!==hide){option.hidden=hide;option.disabled=hide;}
  }
}
// Keep the effective values readable even when the detailed selector labels
// include provenance, or the model is hidden behind a generic ChatGPT picker.
function renderTracking({ready,selection,autoName,source,liveEffort,effortProfile}){
  const custom=hasPins(),partial=custom&&!(record.chatModel&&record.chatEffort);
  const editing=!!manualDraft,locked=!epoch||!!modelWrite;
  const model=record.chatModel?(C.modelLabel(record.chatModel)?.slice(4)||'Other'):
    ['default','last seen','last reply','saved inference'].includes(source)?autoName+' ('+source+')':
    source==='unclear'?'Model unclear':['unknown','effort only'].includes(source)?'Model hidden':autoName;
  const level=record.chatEffort||liveEffort;
  const effort=level?effortName(record.chatEffort||selection?.displayEffort||level)+(!record.chatEffort&&effortProfile?.effortAssumed?
    (effortProfile.effortFromSaved?' (saved)':' (default)'):''):'Effort unknown';
  const text=!epoch?'Loading…':!ready&&!custom?'Checking…':[model,effort].join(' · ');
  const badge=partial?'Partial':custom?'Manual':'Auto';
  const shown=partial?'Partial · '+text:text;
  if(ui.trackingSummary.textContent!==shown)ui.trackingSummary.textContent=shown;
  const name=(custom||editing?'Edit':'View')+' tracking for this chat. '+badge+'. '+text;
  if(ui.trackingToggle.getAttribute('aria-label')!==name)ui.trackingToggle.setAttribute('aria-label',name);
  ui.autoSwitch.setAttribute('aria-checked',String(!custom&&!editing));
  ui.autoSwitch.title=custom?'Follow the ChatGPT picker':editing?'Cancel manual setup':'Set model and thinking manually';
  ui.autoSwitch.disabled=ui.trackingToggle.disabled=locked;
  ui.manualFields.classList.toggle('hidden',!editing);
  ui.detectedValues.classList.toggle('hidden',editing);
  ui.chatModel.disabled=ui.chatEffort.disabled=ui.showAll.disabled=ui.cancelManual.disabled=!editing||locked;
  ui.saveManual.disabled=locked||!manualDraft?.model||!manualDraft.effort;
  let hint=partial?'One label is pinned. Save both or switch on Auto.':
    editing?custom?'These labels only affect tracking in this chat.':'Tracking stays automatic until you save both labels.':
    'Auto follows the model and thinking level.';
  if(!editing){
    if(source==='saved inference')hint+=' Latest was inferred by an earlier build. The exact version is hidden.';
    else if(selection?.pickerSource==='effort-only')hint+=selection.selectedEffort?
      ' Only the thinking level is visible.':' The picker does not identify a model.';
    if(selection?.selectedModel==='latest')hint+=' Latest does not identify a model version.';
  }
  if(ui.trackingHint.textContent!==hint)ui.trackingHint.textContent=hint;
}
function render(){
  if(!ui)return;
  ui.host.style.display=active?'':'none';
  if(settings.collapsed&&ui.collapse.getAttribute('aria-expanded')==='true')ui.panelScroll.scrollTop=0;
  ui.wrap.classList.toggle('collapsed',settings.collapsed);ui.wrap.classList.toggle('expanded',!settings.collapsed);
  ui.collapse.textContent=settings.collapsed?'Details':'Less';ui.collapse.setAttribute('aria-label',settings.collapsed?'Expand handoff details':'Collapse handoff details');ui.collapse.setAttribute('aria-expanded',String(!settings.collapsed));
  for(const [k,input]of Object.entries(ui.inputs))if(input!==ui.shadow.activeElement)input.value=String(settings[k]??C.PROFILE_DEFAULTS[k]);
  const lastPicker=C.pickerFor(record);
  for(const [field,input] of Object.entries(ui.budgetInputs)){
    const key=budgetKey(field);
    input.disabled=!epoch;
    if(input.id!==key||input!==ui.shadow.activeElement){
      if(input.id!==key)input.setAttribute('id',key);
      input.value=String(settings[key]??C.WORK_DEFAULTS[key]);
    }
  }
  const selection=summary?.selection,lastModel=summary?.lastReplyModel;
  const autoProfile=C.planningProfile(selection,settings,lastModel,null,null,lastPicker);
  const modelChoices=['other',manualDraft?.model,record.chatModel,lastPicker?.model,autoProfile?.model,lastModel];
  const extraModels=new Set(modelChoices.filter(model=>C.validVersionedModel(model)&&!C.CHAT_MODELS.includes(model)));
  for(const option of Array.from(ui.chatModel.children)){
    if(C.validVersionedModel(option.value)&&!C.CHAT_MODELS.includes(option.value)&&!extraModels.has(option.value))option.remove();
    extraModels.delete(option.value);
  }
  for(const model of extraModels){
    const option=el('option',C.modelLabel(model));option.value=model;ui.chatModel.append(option);
  }
  trackingChoices(ui.chatModel,new Set(modelChoices));
  ui.chatModel.value=manualDraft?.model??record.chatModel??'';
  const visibleLabel=selection?.selectedModel;
  const savedLatest=lastPicker?.model==='latest'&&(!selection||selection.pickerSource==='legacy'&&
    !selection.ambiguous&&!visibleLabel&&!selection.selectedEffort&&!selection.skippedControl);
  const autoName=savedLatest?'Latest':selection?.pickerSource==='effort-only'?'unknown':visibleLabel==='latest'?'Latest':
    /^gpt-\d+(?:\.\d+)?$/.test(visibleLabel)?visibleLabel.slice(4):
    C.modelLabel(selection?.displayModel??autoProfile?.model)?.slice(4)||(C.MODEL_FAMILIES.includes(visibleLabel)?effortName(visibleLabel)+' · version unknown':'Generic');
  const source=savedLatest?'saved inference':
    selection?.pickerSource==='effort-only'?'effort only':selection?.ambiguous?'unclear':selection?.selectedModel?'picker':autoProfile?.modelFromSaved?'last seen':lastModel?'last reply':autoProfile?'default':'unknown';
  const autoLabel=epoch&&(selection||lastPicker)?autoName+' ('+source+')':'checking…';
  if(ui.detectedModel.textContent!==autoLabel)ui.detectedModel.textContent=autoLabel;
  const effortProfile=record.chatModel?C.planningProfile(selection,settings,lastModel,record.chatModel,null,lastPicker):
    savedLatest?{effort:lastPicker.effort,effortAssumed:true,effortFromSaved:true}:autoProfile;
  const ready=!!epoch&&!!(selection||lastPicker);
  const liveEffort=(!record.chatModel&&!selection?.ambiguous&&selection?.selectedEffort)||effortProfile?.effort;
  const effortLabel=!ready?'checking…':!liveEffort?'unknown':
    effortName(selection?.displayEffort||liveEffort)+(effortProfile?.effortFromSaved?' (last seen)':effortProfile?.effortAssumed?' (default)':'');
  if(ui.detectedEffort.textContent!==effortLabel)ui.detectedEffort.textContent=effortLabel;
  trackingChoices(ui.chatEffort,new Set(['medium','high','extra-high','max','ultra',
    manualDraft?.effort,record.chatEffort,liveEffort,selection?.selectedEffort]));
  ui.chatEffort.value=manualDraft?.effort??record.chatEffort??'';
  ui.detectedEffort.title=!effortProfile?'Effort can be tracked even when the model is hidden.':effortProfile.effortFromSaved?'Last effort seen for this model in this chat.':effortProfile.effortAssumed?'Effort from your browser default.':'Effort from the ChatGPT picker.';
  ui.modelNote.classList.toggle('hidden',!modelError);
  if(ui.modelNote.textContent!==modelError)ui.modelNote.textContent=modelError;
  renderTracking({ready,selection,autoName,source,liveEffort,effortProfile});
  const {counts,hidden,total,progress,cue,policy,trackingCap,identityLimited,pageFailed,stale,held,previouslySaved,savedOnly,unavailable,imported,importedDate}=planningReading();
  const scope=C.budgetFor(record)==='work'?'Changes apply to all older conversations sharing this saved budget.':
    'Changes apply to new conversations and those using the default budget.';
  if(ui.budgetScope.textContent!==scope)ui.budgetScope.textContent=scope;
  ui.budgetCaption.textContent='Planning budget · '+policy.tokenBudget.toLocaleString()+' visible tokens or '+policy.turnBudget+' turns. ChatGPT’s limit is unknown.';
  if(!unavailable&&!pageFailed&&!identityLimited&&!trackingCap&&summary?.loaded)lastGoodPlanning={...counts,timingTokens:hidden};
  const profile=!unavailable&&!savedOnly&&summary?.forecast?.profile;
  const examples=C.codingExamples(profile);
  const notes=[];
  if(hidden&&!held&&savedRange)notes.push('Timing scenarios: '+format(savedRange.low)+'–'+format(savedRange.high)+' generated tokens.');
  if(!held&&savedRange?.astra)notes.push(savedRange.astra+' Astra timer(s) at the provisional rate.');
  if(!held&&savedRange?.longNative)notes.push(savedRange.longNative+' long timer(s) extrapolate beyond the Sol coding sample.');
  if(!held&&savedRange?.fallbackCapped)notes.push(savedRange.fallbackCapped+' fallback estimate(s) hit the guard.');
  if(!held&&savedRange?.unprofiled)notes.push(savedRange.unprofiled+' timer(s) recorded in seconds only. No calibrated rate for this model and effort.');
  if(savedAssumedReplies)notes.push('Sol was assumed on '+savedAssumedReplies+' timed '+(savedAssumedReplies===1?'reply.':'replies.'));
  if(examples){
    const amount=examples[0]===examples[1]?format(examples[0]):format(examples[0])+'–'+format(examples[1]);
    const label=(profile.model==='gpt-6.2-sol'?'Sol ':'Astra ')+profile.effort;
    notes.push('Next coding reply · '+label+(profile.modelAssumed||profile.effortAssumed?' (inferred profile)':'')+' · '+amount+' hidden tokens in published examples.');
  }
  ui.profileNote.textContent=notes.join(' ');ui.profileNote.classList.toggle('hidden',!notes.length);
  ui.compactCounts.textContent=previouslySaved?(saveFailure?'Unsaved changes · ':savedOnly?'Saved · ':'Observed · ')+
    '~'+format(counts.tokens)+' visible tokens · '+format(counts.userTurns)+(counts.userTurns===1?' turn':' turns'):'No observed messages yet';
  if(summary?.possibleAlternatives&&previouslySaved)ui.compactCounts.textContent+=' · May include alternatives';
  const high=progress.status==='prepare'?'Prepare handoff':progress.status==='soon'?'Consider handoff':null;
  const threshold=progress.status==='prepare'?policy.criticalPercent:policy.warnPercent;
  const reasons=[progress.textPercent>=threshold?'visible text':'',counts.userTurns*100/policy.turnBudget>=threshold?'turns':''].filter(Boolean);
  // Two independent planning bars mirror the compact Codex monitor, not its authoritative quota semantics.
  for(const [key,ratio]of Object.entries(progress.ratios)){
    const metric=ui.meters[key];metric.track.classList.toggle('unknown',unavailable);metric.fill.style.width=Math.min(ratio,100)+'%';
    metric.value.textContent=unavailable?'—':ratio+'%';
    if(unavailable){metric.track.removeAttribute('aria-valuenow');metric.track.setAttribute('aria-valuetext','Unknown coverage');}
    else{metric.track.setAttribute('aria-valuenow',String(Math.min(100,ratio)));metric.track.setAttribute('aria-valuetext',ratio+' percent of personal planning budget, '+(held?'saved reading; ':'')+'partial history');}
  }
  ui.title.textContent=high||(cue?'Early handoff check':'Handoff');
  ui.headStatus.textContent=unavailable?'Plan —':(savedOnly?'Saved ':'Plan ')+progress.percent+'%';
  ui.compactNote.textContent=pageFailed?(previouslySaved?'ChatGPT could not load · saved reading retained':'ChatGPT could not load · no reading yet'):unavailable?(loadFailure?'Tracking disconnected':saveFailure?(saveFailureReason==='storage_quota'?'Storage full · readings protected':'Save failed'):identityLimited?'Snapshot-only · message IDs incomplete':trackingCap?'Tracking cap reached':summary?.quarantined?'Switching chats · verifying':!summary?.loaded?'No messages detected · open details':stale?'Tracking stale · open details':'Coverage unknown · open details'):(held?(high?high+' · planning threshold':'Partial history · cutoff unknown'):savedOnly?'Saved reading · '+(high?high+' · ':'')+'partial history · cutoff unknown':high?high+' · planning threshold':imported?'Imported '+(trackingCap?'snapshot · updates capped':identityLimited?'snapshot · live uncertain':record.importInfo?.liveLinked?'history + live':'snapshot')+(importedDate?' · '+importedDate:'')+' · cutoff unknown':'Partial history · cutoff unknown');
  if(high&&!unavailable&&!pageFailed&&!savedOnly)ui.compactNote.textContent=high+' · '+reasons.join(' and ');
  if(cue)ui.compactNote.textContent=cue;
  ui.compactNote.classList.toggle('error',loadFailure||saveFailure);ui.compactNote.classList.toggle('warning',!!(high||cue)&&!loadFailure&&!saveFailure);
  ui.status.textContent=pageFailed?(previouslySaved?'ChatGPT could not load this conversation. The earlier local reading is retained, but no new messages can be observed until the page loads.':'ChatGPT could not load this conversation. No messages are available to measure; the extension cannot determine the server error.'):unavailable?(loadFailure?'Connection failed. Reload this tab if the extension was updated.':saveFailure?(saveFailureReason==='storage_quota'?'Local extension storage is full. Previously saved readings are preserved; new observations are not saved. Check available disk space and retry.':'Reading not saved. Retrying with backoff while this tab is active.'):!epoch?'Connecting to local storage…':!summary?'Reading loaded messages…':trackingCap?'Tracking cap reached. Saved reading only; coverage unknown.':identityLimited?'Snapshot-only reading: some messages lack stable IDs. Counts may miss older history.':stale?'Tracking connection is stale. Check now or reload this tab.':summary.quarantined?'Chat switch in progress: old messages excluded.':document.hidden?'Paused in background; rechecks on return.':'No readable messages detected. Coverage unknown; open Tracking diagnostics.'):(held?'Showing the last reliable reading while message IDs are incomplete.':savedOnly?'Restored earlier local reading'+(high?' at personal warning threshold':'')+'. Full history remains unverified.':high?high+' · personal budget reached.':imported?(record.importInfo?.liveLinked?'Imported history and matched live message IDs; cutoff unknown.':'Imported history snapshot; new-message ID matching not yet verified.'):'Observed '+progress.percent+'% of your planning budget.');
  if(unavailable&&high)ui.status.textContent+=' Saved reading: '+high.toLowerCase()+'.';
  ui.status.classList.toggle('hidden',!pageFailed&&!unavailable&&!high&&!savedOnly&&!imported);
  ui.status.classList.toggle('warning',!!high&&!loadFailure&&!saveFailure&&!pageFailed);
  ui.status.classList.toggle('error',pageFailed||loadFailure||saveFailure);
  ui.bar.className='bar '+(unavailable?'unknown':'partial');ui.fill.className='fill '+progress.status;ui.fill.style.width=Math.min(100,progress.percent)+'%';
  if(unavailable){ui.bar.removeAttribute('aria-valuenow');ui.bar.setAttribute('aria-valuetext','Unknown coverage');}else{ui.bar.setAttribute('aria-valuenow',String(Math.min(100,progress.percent)));ui.bar.setAttribute('aria-valuetext',progress.percent+' percent of personal budget, '+(held?'saved reading; ':'')+'partial history');}
  ui.stats.textContent=counts.messages?'~'+format(counts.tokens)+' text tokens · '+format(counts.userTurns)+(counts.userTurns===1?' user turn':' user turns'):'Text — · user turns —';
  ui.coverage.textContent=(summary?.loaded??0)+' loaded messages · '+(summary?.idless?'Identity coverage incomplete ('+summary.idless+' without stable IDs); '+(held?'planning bars show the saved reading.':'do not trust the bar as complete.'):imported?'Imported historical branch; '+(record.importInfo?.liveLinked?'matched live IDs':'live ID matching unverified')+'; coverage unknown'+(importedDate?' (export '+importedDate+')':'')+'.':savedOnly?'Saved observations restored; no messages presently mounted. Full coverage unknown.':'Observed history retained; full coverage unknown.');
  if(summary?.possibleAlternatives)ui.coverage.textContent+=' Possible alternatives observed. The meter retains previously seen messages.';
  ui.stats.textContent+=counts.messages?' · Timing estimate ~'+hidden.toLocaleString()+' · Combined research estimate ~'+total.toLocaleString():'';
  ui.coverage.textContent+=' Edited or regenerated replies can contribute to the total. Remaining context is unknown.';
  if(summary?.limited||record.ledgerCapped)ui.coverage.textContent+=' Tracking cap reached.';
  const time=record.updatedAt?new Date(record.updatedAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}):null;
  const bytes=storageInfo?.usedBytes;
  const usage=!Number.isFinite(bytes)||bytes<0?null:bytes<1024?bytes+' B':
    bytes<1048576?(bytes/1024).toFixed(1)+' KiB':(bytes/1048576).toFixed(1)+' MiB';
  const storageSummary=usage===null?'':' · Storage '+usage+' used';
  ui.saved.textContent=(saveFailure?'Local save failed':loadFailure?'Local connection failed':pending.size||saving?'Saving local observations…':time?'Saved '+time+(record.legacy?' · older baseline unverified':''):'No saved observations yet')+storageSummary;
  ui.saved.classList.toggle('error',saveFailure||loadFailure);
  ui.historyButton.textContent=historyPass?'Stop scan':'Scan older history';
  ui.historyButton.disabled=pageFailed&&!historyPass;
  ui.historyLoadedValue.textContent=(summary?.loaded??0).toLocaleString()+' messages';
  // An active scan must remain visible and interruptible even if the main actions are collapsed.
  if(historyPass)ui.historyDetails.open=true;
  renderBackground();
  const note=historyPass?`Scanning older rendered messages · step ${historyPass.steps}/${HISTORY_STEP_LIMIT}. Click Stop or scroll manually to cancel.`:
    pageFailed?(lastHistoryPass?.chat===active&&lastHistoryPass.result.message.includes('ChatGPT loading failed')?
      lastHistoryPass.result.message+' Scan unavailable until the conversation loads.':
      'History scan unavailable while ChatGPT cannot load this conversation.'):
    lastHistoryPass?.chat===active?lastHistoryPass.result.message:
    'Optional: scan older messages in this chat. A complete unseen history cannot be inferred from the page without loading it.';
  ui.historyStatus.textContent=note;ui.historyStatus.classList.toggle('warning',!!historyPass||!!(lastHistoryPass?.chat===active&&lastHistoryPass.result.incomplete));
  ui.historyStatus.classList.toggle('hidden',!historyPass&&!pageFailed&&lastHistoryPass?.chat!==active);
  const checkpoint=record.handoffCheckpoint,elapsed=checkpoint?Math.max(0,counts.userTurns-checkpoint.turn):0;
  ui.checkpoint.disabled=!!checkpointWrite||unavailable||pageFailed||savedOnly||saving||dirty||!!pending.size||!record.userTurns;
  ui.checkpointNote.textContent=checkpointError||(checkpointWrite?'Saving checkpoint…':checkpoint?
    'Verified at turn '+checkpoint.turn+' · '+elapsed+' observed '+(elapsed===1?'turn':'turns')+' since':'No verified checkpoint for this chat.');
  ui.diagText.textContent=JSON.stringify(diagnostic(),null,2);position();
  captureStudy(counts,progress,unavailable,pageFailed,savedOnly,cue,policy,total);
}
// A manual, bounded history pass is the only feature that deliberately changes the chat scroll position.
const HISTORY_STEP_LIMIT=160,HISTORY_TIME_LIMIT=60000;
function delay(ms){return new Promise(resolve=>setTimeout(resolve,ms));}
async function backfillHistory(){
  if(historyPass||!active||document.hidden||chatPageLoadFailed()){return;}
  const found=D.collect(),scroller=B.findScroller(found.rows,document,getComputedStyle);
  if(!scroller){
    lastHistoryPass={chat:active,result:{incomplete:true,message:'No conversation scrollbar detected. Continue normal scrolling; existing observations are retained.'}};render();return;
  }
  const startGeneration=generation,startChat=active,previous=B.capturePosition(scroller,getComputedStyle);
  timedSend=null;
  const pass={abort:false,reason:'',noRestore:false,steps:0};historyPass=pass;
  const begin=Date.now();let stalls=0,endReason='Safety limit reached',incomplete=true;
  const interrupt=()=>{pass.abort=true;pass.noRestore=true;pass.reason='Interrupted by your scrolling or keyboard';};
  const onKey=e=>{if(['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(e.key))interrupt();};
  window.addEventListener('wheel',interrupt,{capture:true,passive:true});
  window.addEventListener('touchstart',interrupt,{capture:true,passive:true});
  window.addEventListener('keydown',onKey,{capture:true});
  const previousBehavior=scroller.style.scrollBehavior;scroller.style.scrollBehavior='auto';
  render();
  try{
    for(let i=0;i<HISTORY_STEP_LIMIT;i++){
      if(pass.abort||generation!==startGeneration||active!==startChat||document.hidden){endReason=pass.reason||'Interrupted or tab became inactive';break;}
      if(Date.now()-begin>HISTORY_TIME_LIMIT){endReason='Stopped at 60-second safety limit';break;}
      scan();
      if(chatPageLoadFailed()){
        endReason='ChatGPT loading failed; stopped to avoid further history loading';break;
      }
      pass.steps++;render();
      const moved=B.moveEarlier(scroller);
      await delay(moved?260:750);
      if(generation!==startGeneration||active!==startChat||document.hidden)continue;
      scan();
      if(chatPageLoadFailed()){
        endReason='ChatGPT loading failed; stopped to avoid further history loading';break;
      }
      if(!moved){
        if(++stalls>=4){endReason='Reached a stable older edge; full coverage remains unverified';break;}
      }else stalls=0;
    }
  }catch{endReason='Page scrolling failed; earlier observations were retained';}
  finally{
    window.removeEventListener('wheel',interrupt,true);
    window.removeEventListener('touchstart',interrupt,true);
    window.removeEventListener('keydown',onKey,true);
    scroller.style.scrollBehavior=previousBehavior;
    // Do not fight navigation, hidden tabs, or manual user scrolling. Restoration is approximate.
    if(!pass.noRestore&&generation===startGeneration&&active===startChat&&!document.hidden)B.restore(scroller,previous);
    if(generation===startGeneration&&active===startChat&&!document.hidden)scan();
    if(historyPass===pass)historyPass=null;
    lastHistoryPass={chat:startChat,result:{steps:pass.steps,incomplete:incomplete||!!pass.abort,
      message:`History scan: ${endReason}. ${pass.steps} steps, ${Math.round((Date.now()-begin)/1000)} seconds. Saved observations persist; full history cannot be guaranteed.`}};
    render();
  }
}
// Preserve high-confidence messages that appear only briefly during normal
// virtualized scrolling. Read *only* newly mounted, individually identified
// message nodes; never inspect network state or persist transcript contents.
// The ordinary full scan still handles grouped/ID-less/edited messages.
function captureBriefMounts(records){
  // Most observer callbacks are streaming text or attributes, not new mounts.
  // Avoid rebuilding a potentially 4,096-entry ledger on those hot paths.
  if(!active||!epoch||document.hidden||!records.some(r=>r.type==='childList'&&r.addedNodes.length))return;
  // Defer building the saved-ID index until an eligible observation exists.
  let known;
  const seen=new Set(),visibility=new WeakMap();
  let examined=0,characters=0;
  const MAX_NODES=48,MAX_CHARS=220000,MAX_PER_ROW=64000;
  const roleSelector='[data-message-author-role],[data-message-role],[data-author],[data-role]';
  const candidateSelector=roleSelector+',[data-chatgpt-search-unit-key],[data-content-search-unit-key],'+D.BUBBLE_SELECTOR;
  for(const r of records){
    if(r.type!=='childList')continue;
    const parent=r.target.nodeType===1?r.target:r.target.parentElement;
    if(!parent||parent.closest('nav,aside,form,[contenteditable="true"],[data-chm-host]'))continue;
    // Skip unrelated app/sidebar churn before traversing any inserted subtree.
    if(!parent.closest('main,[data-app-action-timeline-scroll]')&&
       ![...r.addedNodes].some(n=>n.nodeType===1&&(n.matches('main,[data-app-action-timeline-scroll]')||n.querySelector('main,[data-app-action-timeline-scroll]'))))continue;
    for(const added of r.addedNodes){
      if(added.nodeType!==1)continue;
      const nodes=[];
      if(added.matches(candidateSelector))nodes.push(added);
      // Cap work on large reconstructed transcript containers.
      for(const found of added.querySelectorAll(candidateSelector)){
        if(nodes.length>=MAX_NODES-examined)break;
        nodes.push(found);
      }
      for(const node of nodes){
        if(examined>=MAX_NODES||characters>=MAX_CHARS)return;
        if(seen.has(node))continue;seen.add(node);examined++;
        // A detached node may have changed while no mutation was observable.
        cache.delete(node);
        if(!node.isConnected||!node.closest('main,[data-app-action-timeline-scroll]')||
           node.closest(D.EXCLUDE))continue;
        // Parent aggregates are not independent messages. Leave such markup
        // to the existing detector's overlap and grouped-ID safeguards.
        if(node.querySelector(candidateSelector))continue;
        // Weak role attributes need the same conversation evidence as the full detector.
        if(node.matches(roleSelector)&&!node.hasAttribute('data-message-author-role')&&
           !node.hasAttribute('data-message-role')&&!node.closest(D.CONVERSATION))continue;
        const role=D.roleOf(node),id=D.stableId(node);
        if((role!=='user'&&role!=='assistant')||!id?.startsWith('m:'))continue;
        if(D.hidden(node,visibility))continue;
        const key=role+':'+id,previousOwner=owners.get(node);
        // The short sample below cannot establish changed content ownership:
        // its signature differs from the full scan for messages over 64k.
        // Let the full scan decide whether a reused node belongs to this route.
        if(previousOwner&&previousOwner.owner!==active)continue;
        const text=(node.textContent||'').slice(0,Math.min(MAX_PER_ROW,MAX_CHARS-characters));
        characters+=text.length;
        const tokens=C.approximateTokens(text);
        if(!tokens&&role!=='user')continue;
        const signature=textSignature(text);
        const owner=previousOwner?.key===key&&previousOwner.signature===signature?previousOwner.owner:active;
        owners.set(node,{key,signature,owner});
        if(owner!==active)continue;
        known??=new Map(C.validLedger(record.ledger).map(row=>[row[0],row[1]]));
        const hash=C.fingerprint(role,id),saved=known.get(hash),queued=pending.get(hash);
        if(record.importInfo&&!record.importInfo.liveLinked&&saved===undefined)continue;
        if((saved!==undefined||!record.ledgerCapped)&&tokens>(saved??-1)&&(!queued||queued.tokens<tokens)){
          queueObservation(pending,{id:hash,role,tokens});dirty=true;
        }
      }
    }
  }
}
const PICKER_LAYOUT_ATTRIBUTES=['aria-expanded','aria-haspopup','data-state','data-composer-dropdown-presentation'];
const PROFILE_CONTROLS='button[data-testid="model-switcher"],button[data-testid="model-selector"],button[data-testid="thinking-effort-selector"],button[data-testid="reasoning-effort-selector"],button[data-testid="thinking-effort-button"],button[data-selected-reasoning-effort],button[data-composer-navigation-target="reasoning"]';
function changed(records){
  if(navigate())schedule(200);
  captureBriefMounts(records);
  let relevant=false,urgent=false,noticeChanged=false;
  for(const r of records){
    const target=r.target.nodeType===1?r.target:r.target.parentElement;
    if(!target||target===ui?.host||target.closest('[data-chm-host]'))continue;
    if(r.type==='attributes'&&PICKER_LAYOUT_ATTRIBUTES.includes(r.attributeName)){
      if(target.closest(PROFILE_CONTROLS))relevant=true;
      continue;
    }
    if(researchEnabled&&!noticeSaved&&(target.closest(NOTICE_SELECTOR)||
      r.type==='childList'&&[...(r.addedNodes||[])].some(n=>n.nodeType===1&&(n.matches(NOTICE_SELECTOR)||n.querySelector(NOTICE_SELECTOR)))||
      r.type==='attributes'&&['hidden','aria-hidden','class','style'].includes(r.attributeName)&&target.querySelector(NOTICE_SELECTOR)))
      noticeChanged=true;
    if(target.closest(PROFILE_CONTROLS)||
      r.type==='attributes'&&['hidden','aria-hidden','inert'].includes(r.attributeName)&&target.querySelector(PROFILE_CONTROLS))relevant=true;
    else if(!target.closest(D.MARKER_SELECTOR+',nav,aside,[contenteditable="true"]')&&
      (target.closest(composerButtons)||r.type==='childList'&&[...(r.addedNodes||[]),...(r.removedNodes||[])]
        .some(n=>n.nodeType===1&&(n.matches(composerButtons)||n.querySelector(composerButtons))))&&
      pickerScope()?.contains(target))relevant=true;
    else if(r.type==='childList'&&!target.closest(D.MARKER_SELECTOR)&&
      [...(r.addedNodes||[]),...(r.removedNodes||[])].some(n=>n.nodeType===1&&(n.matches(PROFILE_CONTROLS)||n.querySelector(PROFILE_CONTROLS))))relevant=true;
    // Sidebar, menus, and the composer are not messages and can mutate frequently.
    if(target.closest('nav,aside,form,[contenteditable="true"]'))continue;
    const marker=D.MARKER_SELECTOR;
    let owner=target.closest(marker),hadOwner=!!owner;
    while(owner){cache.delete(owner);owner=owner.parentElement?.closest(marker);}
    if(hadOwner){
      relevant=true;
      // A marker's own content edits may be streaming text (not a new turn).
      // But when a message-bearing child is mounted, capture it before the
      // virtualizer may discard that viewport.
      if(r.type==='childList'&&[...(r.addedNodes||[])].some(n=>n.nodeType===1&&(n.matches(marker)||n.querySelector(marker))))urgent=true;
      continue;
    }
    // Visibility can change on an unmarked transcript wrapper. Its message
    // descendants then become readable without any child/text mutation.
    if(r.type==='attributes'&&['hidden','aria-hidden','class','style'].includes(r.attributeName)&&target.querySelector(marker)){
      relevant=true;urgent=true;continue;
    }
    // New messages may arrive as newly constructed subtrees whose parent is unmarked.
    if(r.type==='childList'){
      const children=[...(r.addedNodes||[]),...(r.removedNodes||[])];
      if(children.some(n=>n.nodeType===1&&(n.matches(marker)||n.querySelector(marker)))){
        relevant=true;urgent=true;continue;
      }
    }
    // A direct replacement of the main/timeline children can replace the whole
    // transcript before individual markers exist. Do not treat arbitrary nested
    // UI mutations inside main as full-conversation changes.
    if(r.type==='childList'&&target.matches('main,[data-app-action-timeline-scroll]')){relevant=true;urgent=true;}
  }
  if(relevant)schedule(urgent?35:220);
  else if(noticeChanged)render();
  else if(!summary?.loaded&&active&&records.some(r=>r.type==='childList'&&
    [...(r.addedNodes||[]),...(r.removedNodes||[])].some(errorWithin)))render();
}
function routeRefresh(event){
  if(timedSend?.initial&&!timedSend.user&&(event?.navigationType==='traverse'||event?.type==='popstate'))timedSend=null;
  // Same-tab link clicks use history.pushState and do not necessarily fire popstate.
  // The Navigation API event is supported in modern Chromium; a cheap URL check is fallback.
  if(navigate()){clearTimeout(timer);timer=0;schedule(90);
    // ChatGPT may change its URL before mounting the next transcript. Recheck twice.
    setTimeout(()=>{if(!document.hidden)scan();},480);
    setTimeout(()=>{if(!document.hidden)scan();},1300);
  }
}
function observe(){observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:[...PICKER_LAYOUT_ATTRIBUTES,'role','title','inert','data-model-selection-label','data-sonner-toast','data-composer-navigation-target','data-selected-reasoning-effort','data-message-model-slug','data-message-reasoning-effort','data-reasoning-effort','data-message-id','data-turn-id','data-message-author-role','data-author','data-role','data-turn','data-testid','data-turn-key','data-content-search-turn-key','data-content-search-unit-key','data-chatgpt-search-unit-key','data-chatgpt-search-message-ids','data-user-message-bubble','data-message-role','hidden','aria-hidden','aria-label','class','style']});}
function resume(){
  closeShortcutHint();observer.disconnect();clearTimeout(timer);timer=0;
  if(document.hidden){if(timedSend)timedSend.away=true;render();return;}
  cache=new WeakMap();navigate();observe();void load();schedule(50);
}
function boot(){
  observer=new MutationObserver(changed);
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area!=='local')return;
    navigate();
    if(changes[SETTINGS]?.newValue){applySettings(changes[SETTINGS].newValue,++observationSequence);render();schedule(0);}
    if(changes.clw_research_config_v1){
      pairSelection=null;
      for(const item of interruptedByChat.values())item.selection=null;
      if(timedSend)timedSend.selection=null;
      researchEnabled=changes.clw_research_config_v1.newValue?.enabled===true;resetStudy();render();
    }
    if(changes[META])interruptedByChat.clear();
    if(changes[META]||changes[PREFIX+active])void load(true);
  });
  if(!C.chatIdFromPath(location.pathname)){
    const settingsSequenceAtRead=++observationSequence;
    chrome.storage.local.get(SETTINGS).then(value=>{
      if(!active)applySettings(value[SETTINGS],settingsSequenceAtRead);
    }).catch(()=>{}); // Built-in defaults cover unavailable local settings.
  }
  window.addEventListener('pagehide',()=>{if(timedSend)timedSend.away=true;});
  document.addEventListener('visibilitychange',resume);window.addEventListener('pageshow',resume);
  window.addEventListener('popstate',routeRefresh);window.addEventListener('hashchange',routeRefresh);
  if(window.navigation&&typeof window.navigation.addEventListener==='function')window.navigation.addEventListener('currententrychange',routeRefresh);
  // URL check and bounded retry only; no DOM scanning in inactive tabs, no periodic full-text reads.
  // Cheap route/connection heartbeat. The previous unconditional render every
  // 750 ms forced layout reads and rebuilt diagnostics even on idle pages.
  setInterval(()=>{
    if(document.hidden)return;
    routeRefresh();
    if(!ui?.host.isConnected)schedule(50);
    if(saveFailure)void persist();
    if(active&&(!epoch||Date.now()-lastContact>30000)&&!busy&&!retry)void load();
    const stale=!!lastContact&&Date.now()-lastContact>45000;
    if(stale!==lastHeartbeatStale){lastHeartbeatStale=stale;render();}
  },1200);
  resume();
}
if(document.body)boot();else document.addEventListener('DOMContentLoaded',boot,{once:true});
})();
