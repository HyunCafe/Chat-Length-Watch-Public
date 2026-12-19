/* Optional local-only numeric calibration. No content, platform IDs, model claims or network calls. */
(function(root){
'use strict';
const CONFIG='clw_research_config_v1', PREFIX='clw_research_case_v1_', MAX_TURNS=512, RECENT_TURNS=8;
function bounded(n,max=1e9){return Number.isSafeInteger(n)&&n>=0?Math.min(n,max):0;}
function config(v){return {enabled:v?.enabled===true};}
function validCaseId(id){return typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f-]{20,55}$/i.test(id);}
const C=root.ChatHandoffMeterCore||(typeof module==='object'&&typeof require==='function'?require('./core.js'):null);
function sessionFields(mode){return C.SESSION_MODES.includes(mode)?{sessionMode:mode}:{};}
function validPolicy(values){
  if(!Array.isArray(values)||values.length!==4||!values.every(Number.isSafeInteger))return false;
  const [tokenBudget,turnBudget,warnPercent,criticalPercent]=values;
  const policy=C.sanitizeSettings({tokenBudget,turnBudget,warnPercent,criticalPercent});
  return ['tokenBudget','turnBudget','warnPercent','criticalPercent'].every((k,i)=>values[i]===policy[k]);
}
// Preserve only validated categorical observations, never arbitrary picker text.
function selectionEvidence(x){
  const fields={};
  const model=C.modelIdentity(x.selectedModel??x.model),shown=C.modelIdentity(x.displayModel);
  if(model&&shown&&model.version===shown.version&&['instant','thinking'].includes(model.family)&&
      C.MODEL_FAMILIES.includes(shown.family))fields.displayModel=shown.model;
  if(x.displayEffort==='pro'&&(x.selectedEffort??x.effort)==='ultra')fields.displayEffort='pro';
  return fields;
}
function sampleExtras(x){
  const fields={...sessionFields(x.sessionMode),...selectionEvidence(x)};
  if(validPolicy(x.policyAtSend)){
    fields.policyAtSend=x.policyAtSend.slice();
    if(x.pickerGeneration==='unified')fields.pickerGeneration='unified';
  }
  if(C?.STUDY_EFFORTS.includes(x.chatEffort))fields.chatEffort=x.chatEffort;
  if(C?.SPEEDS.includes(x.speed))fields.speed=x.speed;
  if(C?.validChatModel(x.chatModel))fields.chatModel=x.chatModel;
  if(C?.validStudyModel(x.model))fields.model=x.model;
  else if(x.inferredModel==='latest'&&C?.STUDY_EFFORTS.includes(x.effort))fields.inferredModel='latest';
  if(C?.STUDY_EFFORTS.includes(x.effort))fields.effort=x.effort;
  if(replySource(x.reply)){
    fields.reply=x.reply;
    if(typeof x.replyFingerprint==='string'&&/^[a-f0-9]{16}$/.test(x.replyFingerprint))fields.replyFingerprint=x.replyFingerprint;
    if(Number.isSafeInteger(x.pairTokens)&&x.pairTokens>0&&x.pairTokens<=2e7)fields.pairTokens=x.pairTokens;
  }
  return fields;
}
function replySource(value){return ['foreground','revisited','tool'].includes(value);}
function clean(input){
  const o=input&&typeof input==='object'?input:{};
  const sanitize=(rows,max)=>Array.isArray(rows)?rows.slice(0,max).filter(x=>
    x&&Number.isSafeInteger(x.u)&&x.u>0&&Number.isSafeInteger(x.t)&&x.t>=0&&
    Number.isSafeInteger(x.hour)&&x.hour>=0).map(x=>({u:x.u,t:x.t,hour:x.hour,jump:x.jump===true,...sampleExtras(x),...(Number.isInteger(x.wait)&&x.wait>=0&&x.wait<=1800?{wait:x.wait}:{})})):[];
  const samples=sanitize(o.samples,MAX_TURNS);
  const tail=samples.length===MAX_TURNS?sanitize(o.tail,RECENT_TURNS).filter(x=>x.u>samples.at(-1).u):[];
  const code=['C','M'].includes(o.outcome?.code)?o.outcome.code:null;
  const source=['title','chatgpt-notice'].includes(o.outcome?.source)?o.outcome.source:'manual';
  return {schema:1,caseId:validCaseId(o.caseId)?o.caseId:null,
    epoch:typeof o.epoch==='string'?o.epoch:'',samples,...(tail.length?{tail}:{}),
    truncated:!!o.truncated,startedFromExistingHistory:!!o.startedFromExistingHistory,
    lastSeenHour:bounded(o.lastSeenHour),
    outcome:code?{code,u:bounded(o.outcome.u),t:bounded(o.outcome.t),
      hour:bounded(o.outcome.hour),attestedByUser:source==='manual',source,
      endpointTiming:source==='chatgpt-notice'?(o.outcome.endpointTiming==='already-visible'?'already-visible':'notice-observation'):'label-observation',...sessionFields(o.outcome.sessionMode)}:null,
    manualOverride:o.manualOverride===true||!!(code&&source==='manual'),
    lastStoredAt:bounded(o.lastStoredAt,1e15),
    lastTokens:bounded(o.lastTokens)};
}
// Only one durable write per NEW user turn, not every streaming reply.
// At the next turn, the previous high-water observation has the completed assistant text.
// The latest turn is filled from the authoritative main ledger at export/mark time.
function advance(input,previous,current,epoch,now,newId){
  let o=clean(input);let changed=false;
  const p={u:bounded(previous?.userTurns),t:bounded(previous?.tokens)};
  const c={u:bounded(current?.userTurns),t:bounded(current?.tokens)};
  if(o.epoch!==epoch){o={...clean(null),epoch};changed=true;}
  if(!c.u||!c.t)return {log:o,changed:false};
  if(!o.caseId){o.caseId=newId;changed=true;}
  const last=o.tail?.at(-1)||o.samples.at(-1);
  const hour=Math.floor(now/3600000);
  if(!last){o.startedFromExistingHistory=c.u>1;o.samples.push({u:c.u,t:c.t,hour,jump:false,...sessionFields(current.sessionMode)});changed=true;}
  else if(c.u>last.u){
    if(p.u===last.u)last.t=Math.max(last.t,p.t);
    if(o.samples.length<MAX_TURNS)o.samples.push({u:c.u,t:c.t,hour,jump:c.u-last.u>1,...sessionFields(current.sessionMode)});
    else{
      o.truncated=true;
      o.tail=(o.tail||[]).concat({u:c.u,t:c.t,hour,jump:c.u-last.u>1,...sessionFields(current.sessionMode)}).slice(-RECENT_TURNS);
      if(o.tail[0].u>o.samples.at(-1).u+1)o.tail[0].jump=true;
    }
    changed=true;
  }
  // Same-turn samples are intentionally not rewritten on each streamed reply.
  if(changed){o.lastSeenHour=hour;o.lastStoredAt=now;o.lastTokens=c.t;}
  return {log:o,changed};
}
function finishLast(log,counts){
  const o=clean(log),last=o.tail?.at(-1)||o.samples.at(-1);
  if(last&&last.u===bounded(counts?.userTurns))last.t=Math.max(last.t,bounded(counts?.tokens));
  return o;
}
function mark(input,code,counts,now,mode,source='manual'){
  if(!['C','M','ongoing'].includes(code))throw Error('invalid_outcome');
  const o=finishLast(input,counts);
  if(!o.caseId||!o.samples.length)throw Error('missing_case');
  const automatic=source==='chatgpt-notice';
  if(automatic&&(o.outcome||o.manualOverride))return o;
  o.outcome=code==='ongoing'?null:{code,u:bounded(counts?.userTurns),t:bounded(counts?.tokens),hour:Math.floor(now/3600000),attestedByUser:!automatic,source,
    endpointTiming:automatic?'notice-observation':'label-observation',...sessionFields(mode)};
  // A manual correction or clear wins over future automatic detection.
  o.manualOverride=!automatic;
  o.lastSeenHour=Math.max(o.lastSeenHour,Math.floor(now/3600000));
  return o;
}
// Only fill previously unclassified cases. Never overwrite a manual decision
// or move an existing endpoint because a sidebar is revisited.
function observeTitle(input,code,counts,now,mode){
  const o=clean(input);
  if(!['C','M'].includes(code)||!o.caseId||!o.samples.length||o.outcome||o.manualOverride||
      !bounded(counts?.userTurns)||!bounded(counts?.tokens))return null;
  const next=finishLast(o,counts);
  next.outcome={code,u:bounded(counts.userTurns),t:bounded(counts.tokens),
    hour:Math.floor(now/3600000),attestedByUser:false,source:'title',endpointTiming:'label-observation',...sessionFields(mode)};
  return next;
}
function exportCase(log,counts,ledger=[]){
  const o=finishLast(log,counts);
  const byId=new Map(ledger.filter(row=>Array.isArray(row)&&C.validTimedRow(row)).map(row=>[row[0],row]));
  const samples=o.samples.concat(o.tail||[]).map(x=>{
    const row=byId.get(x.replyFingerprint);
    const estimate=row&&C.timingContribution(row);
    const replyTiming=estimate&&{
      clock:estimate.clock,seconds:estimate.seconds,model:estimate.model,effort:estimate.effort,
      modelSource:estimate.modelSource,effortSource:estimate.effortSource,rule:estimate.rule,
      rate:estimate.rate,estimatedTokens:estimate.rule==='unprofiled-model'?null:estimate.point
    };
    return {userTurns:x.u,estimatedVisibleTokens:x.t,observedHour:x.hour,historyJump:x.jump,...sessionFields(x.sessionMode),
      ...(x.pickerGeneration?{pickerGeneration:x.pickerGeneration}:{}),
      ...(x.policyAtSend?{policyAtSend:x.policyAtSend}:{}),
      ...(x.displayModel?{visibleModelAtSend:x.displayModel}:{}),
      ...(x.displayEffort?{visibleEffortAtSend:x.displayEffort}:{}),
      ...(x.reply?{observedAssistantReply:x.reply}:{}),
      ...(x.pairTokens?{observedPairTextTokens:x.pairTokens}:{}),
      ...(x.chatEffort?{manualEffortAtSend:x.chatEffort}:{}),
      ...(x.chatModel?{manualModelAtSend:x.chatModel}:{}),
      ...(x.model?{selectedModelAtSend:x.model}:{}),
      ...(x.inferredModel?{inferredModelAtSend:x.inferredModel}:{}),
      ...(x.speed?{selectedSpeedAtSend:x.speed}:{}),
      ...(x.effort?{selectedEffortAtSend:x.effort}:{}),
      ...(x.wait!==undefined?{observedReplyWaitSeconds:x.wait}:{}),
      ...(replyTiming?{replyTiming}:{})};
  });
  return {schema:1,caseId:o.caseId,startedFromExistingHistory:o.startedFromExistingHistory,
    truncated:o.truncated,samples,
    outcome:o.outcome?{...o.outcome,observedGrowthAfterLabel:bounded(counts?.userTurns)>o.outcome.u||bounded(counts?.tokens)>o.outcome.t}:null};
}
const METHODS=['visible','lifetime','recent','discounted','adaptive'];
// Freeze one prospective reading per observed turn. Ledger insertion order can
// change after backfill. Only matched turn numbers establish recent history.
function forecastReading(reading,record,timing,prior){
  const {u,t,policy:[tokenBudget,turnBudget,warnPercent]}=reading;
  // Compare integers to avoid rounding an exact 58% down to 57.999...%.
  const warns=extra=>(t+extra)*100>=tokenBudget*warnPercent||u*100>=turnBudget*warnPercent;
  const lifetime=timing.point;
  let discounted=lifetime;
  if(prior&&prior.u<u){
    const previous=prior.forecast.lifetime;
    discounted=Math.min(lifetime,Math.max(0,Math.round(prior.forecast.discounted*2**(-(u-prior.u)/8)+lifetime-previous)));
  }
  const pairs=(record.replyPairs||[]).filter(pair=>C.validPair(pair)&&pair[0]>u-3&&pair[0]<=u);
  const ledger=record.ledger||[];
  const recent=pairs.map(pair=>ledger.find(row=>row[0]===pair[2]));
  const end=pairs.at(-1)?.[0];
  const complete=end===u&&pairs[0][0]===Math.max(1,u-2)&&
    pairs.every((pair,i)=>pair[0]===pairs[0][0]+i)&&recent.every(row=>row&&C.validTimedRow(row));
  const current=end===u?recent.at(-1):null;
  const replyTimed=!!current&&C.validTimedRow(current);
  const replyClock=replyTimed?C.timingContribution(current):null;
  const usableTotal=!timing.unprofiled&&ledger.some(C.validTimedRow);
  const usableRecent=complete&&recent.every(row=>C.timingContribution(row).rate!==null);
  const adaptive=warns(lifetime)||!!(reading.planningBasis==='visible'?reading.adaptiveCue:reading.earlyCue);
  const recentTokens=usableRecent?C.timingTokens(recent):null;
  return {revision:2,visible:t,lifetime,discounted,recentTokens,replyTimed,low:timing.low,high:timing.high,
    ...(replyClock?{replyClock:{clock:replyClock.clock,seconds:replyClock.seconds,model:replyClock.model,effort:replyClock.effort}}:{}),
    warnings:[warns(0),usableTotal?warns(lifetime):null,usableRecent?warns(recentTokens):null,
      usableTotal?warns(discounted):null,usableTotal?adaptive:null]};
}
// Opt-in only. Never pool wait estimates, direct Thought clocks or inferred profiles.
// Read the frozen predecessors rather than rebuilding history from today's ledger.
function attachElapsed(forecast,reading,events,sample,pair){
  const clock=forecast.replyClock;
  // Auto can compare observed selections without assigning a session.
  // samePolicy keeps this series separate from older Chat / Work readings.
  const matchedSession=reading.sessionMode==='unknown'
    ? !sample?.sessionMode&&sample?.model&&sample.effort
    : C.SESSION_MODES.includes(reading.sessionMode)&&reading.sessionMode===sample?.sessionMode;
  if(!clock||!clock.clock.startsWith('work-clock')||!sample?.replyFingerprint||
     pair?.[0]!==reading.u||pair[2]!==sample.replyFingerprint||!matchedSession||
     !C.validVersionedModel(clock.model)||!C.STUDY_EFFORTS.includes(clock.effort)||
     clock.model!==(sample.chatModel||sample.model)||clock.effort!==(sample.chatEffort||sample.effort))return;
  const send=reading.atSend;
  if(send&&!samePolicy(send,reading))return;
  const speed=sample.speed||null;
  forecast.elapsed={speed,flag:null};
  const seconds=[clock.seconds];
  let next=reading.u;
  for(let i=events.length-1;i>=0&&seconds.length<9;i--){
    const event=events[i];
    if(event.kind!=='reading'||event.u===reading.u)continue;
    const previous=event.forecast,old=previous?.replyClock;
    if(event.u!==--next||!samePolicy(event,reading)||!previous?.elapsed||!old)return;
    // A separate comparison can skip other known profiles. Never cross a data gap.
    const aligned=!!event.atSend===!!send&&['visibleModel','visibleEffort','manualModel','manualEffort','pickerModel','pickerEffort','pickerGeneration']
      .every(key=>event.atSend?.[key]===send?.[key]);
    if(aligned&&previous.elapsed.speed===speed&&old.model===clock.model&&old.effort===clock.effort)seconds.push(old.seconds);
  }
  if(seconds.length!==9)return;
  const sorted=values=>values.sort((a,b)=>a-b);
  const six=sorted(seconds.slice(3)),baselineSeconds=(six[2]+six[3])/2;
  if(!baselineSeconds)return;
  const recentSeconds=sorted(seconds.slice(0,3))[1];
  const stats={baselineSeconds,recentSeconds,ratio:recentSeconds/baselineSeconds,flag:recentSeconds>=2*baselineSeconds};
  if(reading.u-next===8)Object.assign(forecast.elapsed,stats);
  else forecast.elapsed.interleaved={...stats,spanTurns:reading.u-next+1};
}

function samePolicy(a,b){
  return (a.sessionMode??'unknown')===(b.sessionMode??'unknown')&&
    (a.planningBasis??'combined')===(b.planningBasis??'combined')&&
    Array.isArray(a.policy)&&Array.isArray(b.policy)&&a.policy.length===b.policy.length&&a.policy.every((value,i)=>value===b.policy[i]);
}
// Only sends actually linked to a turn qualify. Do not substitute the current
// composer, a saved default, or an old sample whose send policy is missing.
function sendSnapshot(sample){
  if(!validPolicy(sample?.policyAtSend))return null;
  const {sessionMode,chatModel,model,chatEffort,effort,speed,displayModel,displayEffort}=sampleExtras(sample);
  return {planningBasis:'visible',sessionMode:sessionMode||'unknown',policy:sample.policyAtSend.slice(),
    model:chatModel||model||null,effort:chatEffort||effort||null,speed:speed||null,
    ...(sample.pickerGeneration==='unified'?{pickerGeneration:'unified'}:{}),
    ...(displayModel?{visibleModel:displayModel}:{}),...(displayEffort?{visibleEffort:displayEffort}:{}),
    ...(chatModel?{manualModel:true,pickerModel:model||null}:{}),...(chatEffort?{manualEffort:true,pickerEffort:effort||null}:{})};
}
// Separate, descriptive evidence. Never rescore an earlier vote under the
// checkpoint's budget or search farther back for a more favorable match.
function compareSends(logs){
  const rows=[];
  for(const {caseId,events} of logs){
    const readings=[];
    for(const event of events){
      if(event.kind==='reading'){readings.push(event);continue;}
      if(!['D','C','M','usable'].includes(event.kind))continue;
      const prior=readings.findLast(r=>r.u<event.u);
      const from=prior?.atSend,to=event.atSend;
      const row={caseId,seq:event.seq,kind:event.kind,turn:event.u,priorSeq:prior?.seq??null,
        priorTurn:prior?.u??null,policyChangedByReport:to?!samePolicy(to,event):null,
        status:'unknown',differences:[],visibleWarning:null};
      rows.push(row);
      if(!prior?.forecast||event.u-prior.u>2||!validPolicy(from?.policy)||!validPolicy(to?.policy)||
         from.planningBasis!=='visible'||to.planningBasis!=='visible')continue;
      // A vote captured after a mid-reply budget switch cannot establish
      // the warning under the original send settings.
      if(!samePolicy(from,prior))row.differences.push('capture-policy');
      if(from.sessionMode!==to.sessionMode)row.differences.push('session');
      if(from.policy.some((v,i)=>v!==to.policy[i]))row.differences.push('policy');
      for(const field of ['model','effort','speed','visibleModel','visibleEffort'])if(from[field]!==to[field])row.differences.push(field);
      if(from.manualModel&&to.manualModel&&from.pickerModel!==to.pickerModel)row.differences.push('pickerModel');
      if(from.manualEffort&&to.manualEffort&&from.pickerEffort!==to.pickerEffort)row.differences.push('pickerEffort');
      if(!!from.manualModel!==!!to.manualModel||!!from.manualEffort!==!!to.manualEffort)row.differences.push('source');
      if(![from,to].every(s=>(s.sessionMode==='unknown'&&s.pickerGeneration==='unified'||C.SESSION_MODES.includes(s.sessionMode))&&C.validVersionedModel(s.model)&&
         C.STUDY_EFFORTS.includes(s.effort))||typeof prior.forecast.warnings?.[0]!=='boolean')continue;
      row.status=row.differences.length?'different':'matched';
      if(row.status==='matched'){
        row.visibleWarning=prior.forecast.warnings[0];
        row.elapsedWarning=prior.forecast.elapsed?.flag??null;
      }
    }
  }
  return rows;
}
function priorForecast(readings,event){
  const prior=readings.findLast(r=>r.u<event.u);
  return prior?.forecast&&event.u-prior.u<=2&&samePolicy(prior,event)?prior:null;
}
function compareDegradationToClosure(logs){
  return logs.flatMap(({caseId,events})=>{
    const onsetIndex=events.findIndex(e=>e.kind==='D');
    if(onsetIndex<0)return [];
    const closureIndex=events.findIndex((e,i)=>i>onsetIndex&&e.kind==='C');
    const onset=events[onsetIndex],closure=events[closureIndex];
    function endpoint(event,index){
      const prior=priorForecast(events.slice(0,index).filter(e=>e.kind==='reading'),event);
      return {turn:event.u,minute:event.minute,source:event.source,sessionMode:event.sessionMode??'unknown',policy:event.policy,
        priorForecast:prior?{turn:prior.u,turnsBefore:event.u-prior.u,visibleEarlyCue:!!prior.earlyCue,
          ...(prior.forecast.elapsed?{elapsed:prior.forecast.elapsed}:{}),
          ...(prior.forecast.replyClock?{replyClock:prior.forecast.replyClock}:{}),
          warnings:Object.fromEntries(METHODS.map((method,i)=>[method,prior.forecast.warnings[i]]))}:null};
    }
    return [{caseId,onset:endpoint(onset,onsetIndex),closure:closure?endpoint(closure,closureIndex):null,
      turnsBetween:closure&&closure.u>=onset.u?closure.u-onset.u:null,
      approxMinutesBetween:closure?closure.minute-onset.minute:null}];
  });
}
function compareForecasts(logs,mode){
  // Each case contributes at most one label of each kind. Ignore follow-up
  // reports after a terminal event. Cases without labels remain unscored.
  // Each timing method has its own matched denominator. The adaptive
  // method mixes several signals and cannot isolate timing.
  const newCounts=()=>Object.fromEntries(['D','C','M','usable'].map(kind=>[kind,
    {outcomes:0,paired:0,visibleWarnings:0,extraWarnings:0,missed:0}]));
  const elapsed=newCounts(),elapsedInterleaved=newCounts();
  const timingMethods=['lifetime','recent','discounted'];
  const timingAdded=Object.fromEntries(timingMethods.map(method=>[method,
    Object.fromEntries(['D','C','M','usable'].map(kind=>[kind,{paired:0,extraWarnings:0}]))]));
  const cases=[];
  for(const log of logs){
    const labels={},matched={},readings=[],seen=new Set();
    for(const e of log.events){
      if(e.kind==='reading')readings.push(e);
      if(!['C','M','D','usable'].includes(e.kind))continue;
      const prior=priorForecast(readings,e);
      // Use the same first checkpoint for all methods. A later usable
      // report cannot replace missing evidence for the first one.
      const eligible=(!mode||(e.sessionMode??'unknown')===mode)&&!seen.has(e.kind);
      if(eligible){
        seen.add(e.kind);
        const f=prior?.forecast;
        for(const [counts,signal] of [[elapsed[e.kind],f?.elapsed],[elapsedInterleaved[e.kind],f?.elapsed?.interleaved]]){
          counts.outcomes++;
          if(typeof signal?.flag!=='boolean'||typeof f.warnings[0]!=='boolean')continue;
          counts.paired++;
          if(f.warnings[0])counts.visibleWarnings++;
          else if(signal.flag)counts.extraWarnings++;
          else if(e.kind!=='usable')counts.missed++;
        }
      }
      if(prior&&eligible){
        if(e.kind!=='D')labels[e.kind]=prior.forecast.warnings;
        if(prior.forecast.revision===2)matched[e.kind]=prior.forecast.warnings;
      }
      if(e.kind==='C'||e.kind==='M')break;
    }
    for(const [kind,votes] of Object.entries(matched)){
      for(const method of timingMethods){
        const vote=votes[METHODS.indexOf(method)];
        if(typeof vote!=='boolean'||typeof votes[0]!=='boolean')continue;
        const count=timingAdded[method][kind];
        count.paired++;
        if(vote&&!votes[0])count.extraWarnings++;
      }
    }
    if(Object.keys(labels).length)cases.push({id:log.caseId,start:log.startedAt,labels});
  }
  cases.sort((a,b)=>a.start-b.start||a.id.localeCompare(b.id));
  function tally(group,paired){
    return Object.fromEntries(METHODS.map((method,i)=>{
      const result={};
      for(const kind of ['C','M','usable']){
        const decisions=group.map(c=>c.labels[kind]).filter(v=>v&&(!paired||v.every(x=>typeof x==='boolean'))&&typeof v[i]==='boolean');
        result[kind]={cases:decisions.length,warned:decisions.filter(v=>v[i]).length};
      }
      return [method,result];
    }));
  }
  const split=Math.floor(cases.length/2);
  const earlier=tally(cases.slice(0,split),true),later=tally(cases.slice(split),true);
  function leader(scores){
    const a=scores.visible;
    if([a.C,a.M,a.usable].some(g=>g.cases<5))return null;
    const ranked=METHODS.map(method=>{
      const {C,M,usable}=scores[method];
      return {method,score:(C.warned/C.cases+M.warned/M.cases+1-usable.warned/usable.cases)/3};
    }).sort((a,b)=>b.score-a.score);
    return ranked[0].score-ranked[1].score>=0.05?ranked[0].method:null;
  }
  const candidate=leader(earlier);
  return {methods:METHODS,timingAdded,elapsed,elapsedInterleaved,
    elapsedProtocol:'First D, C, M or usable per case and kind. A matched prior reading 1–2 turns earlier needs nine consecutive linked Worked clocks at one session, model, effort, speed (missing separate) and policy. Compare last three median seconds to previous six. A ratio >= 2 flags research only. elapsedInterleaved scores only nonconsecutive sets of nine matching clocks separated by other identified profiles without data gaps. Extra warnings are new flags below the visible/turn warning. Usable flags are potential false alarms. Missed counts paired adverse events with neither warning. Unpaired outcomes are unknown. Title labels excluded.',
    timingProtocol:'Revision 2 forecasts only. Compare each timing method with the visible text and turn threshold on the same eligible prior readings. Excludes separate early cues. D is first degradation, C length block, M degraded handoff. Extra warnings are timing-only threshold crossings. A usable checkpoint is evidence of usability at that moment only. Zero paired means no comparison.',
    scoredChats:cases.length,allAvailable:tally(cases,false),pairedEarlier:earlier,pairedLater:later,
    supportedCandidate:candidate&&leader(later)===candidate?candidate:null,
    protocol:'Warnings in method order. Most recent prior-turn reading 1–2 turns before a user-reported C, M or usable outcome, or a recognized length-block notice. Retrospective title labels are separate. Policy and meter basis must match. One label per kind per chat, before or at first adverse event. Usable means usable at that checkpoint. Null means insufficient evidence. From v0.5.66, cumulative timing votes require at least one timer and no unprofiled model clocks. Recent votes require rates for every included clock. Earlier votes retain their original rules. Paired scores use common eligible labels in separate earlier/later chats. Candidate requires 5 cases per label per half and the same leader by 5 percentage points on mean class-wise accuracy in both halves. Exploratory selection. Discount half-life 8 turns, starting at enrollment; recent requires timers on up to 3 successive turns. Adaptive is the legacy timing-based comparison. No automatic change to live warnings.'};
}
const api={selectionEvidence,validPolicy,sendSnapshot,compareSends,CONFIG,PREFIX,MAX_TURNS,RECENT_TURNS,config,validCaseId,clean,advance,finishLast,mark,observeTitle,exportCase,forecastReading,attachElapsed,samePolicy,compareForecasts,compareDegradationToClosure};
if(typeof module==='object'&&module.exports)module.exports=api;
else root.ChatLengthWatchResearch=api;
})(typeof globalThis!=='undefined'?globalThis:this);
