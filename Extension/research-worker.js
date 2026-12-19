/* Research persistence and options operations. Called only by the authorized, serialized background writer. */
(function(root){
'use strict';
const EVENT_PREFIX='clw_research_events_v1_';
const EVENT_CAPS={reading:512,policy:64,warning:64,usable:32,C:8,M:8,D:1};
const OPTION_TYPES=Object.freeze(['research-config','research-enable','research-list','research-export','research-mark','research-correct-closure','research-clear']);
function create({core:C,research:R,storage,metaKey:META,chatPrefix:PREFIX,buildVersion,isStorageQuotaError}){
  let researchIssue=null,titleScan=null;
  // Failed capped writes may retry within this worker lifetime. Scope pending
  // retries to the current epoch; reset/clear must not carry them to new cases.
  let retryEpoch=null;
  const pendingRetries=new Set();
  function isOptionsType(type){return OPTION_TYPES.includes(type);}
  const sampleAt=(log,u)=>log.tail?.find(s=>s.u===u)||log.samples.find(s=>s.u===u);
  async function recordPrimaryChange({type,researchKey,researchEnabled,research,record,previous,epoch,sendSelection}){
    // Optional research must never block or roll back the primary ledger.
    if(retryEpoch!==epoch){pendingRetries.clear();retryEpoch=epoch;}
    if(type==='reset') {pendingRetries.delete(researchKey);try{await storage.remove([researchKey,...(R.validCaseId(research?.caseId)?[EVENT_PREFIX+research.caseId]:[])]);}catch{}}
    else if(type==='merge'&&researchEnabled){
      const current={...C.readCounts(record),sessionMode:'unknown'},past=C.readCounts(previous);
      const lastTurn=research?.tail?.at(-1)?.u??research?.samples?.at(-1)?.u;
      const latest=record.replyWaits?.at(-1);
      const freshWait=latest&&latest[2]!==previous.replyWaits?.at(-1)?.[2];
      const pair=record.replyPairs?.at(-1);
      const priorPair=previous.replyPairs?.at(-1);
      const newReply=pair?.[2]&&(pair[2]!==priorPair?.[2]||pair[3]!==priorPair?.[3]);
      const newSend=pair&&pair[1]!==priorPair?.[1];
      if(newSend||newReply||freshWait||!research||research.epoch!==epoch||!Number.isSafeInteger(lastTurn)||
          (current.userTurns>lastTurn&&(!research.truncated||current.userTurns>past.userTurns||pendingRetries.has(researchKey)))){
        try{
          const result=R.advance(research,past,current,epoch,Date.now(),crypto.randomUUID());
          const sample=freshWait&&sampleAt(result.log,latest[0]);
          if(sample)sample.wait=latest[1];
          const answered=newReply&&sampleAt(result.log,pair[0]);
          if(answered)answered.reply=pair[3];
          const sent=newSend&&sendSelection&&sampleAt(result.log,pair[0]);
          if(sent&&!sent.policyAtSend){
            Object.assign(sent,R.selectionEvidence(sendSelection));
            if(R.validPolicy(sendSelection.policyAtSend)){
              sent.policyAtSend=sendSelection.policyAtSend.slice();
              if(sendSelection.sessionMode==='unknown')sent.pickerGeneration='unified';
            }
            if(C.SESSION_MODES.includes(sendSelection.sessionMode))sent.sessionMode=sendSelection.sessionMode;
            else if(sendSelection.sessionMode==='unknown')delete sent.sessionMode;
            if(C.SPEEDS.includes(sendSelection.selectedSpeed))sent.speed=sendSelection.selectedSpeed;
            if(C.STUDY_EFFORTS.includes(sendSelection.chatEffort))sent.chatEffort=sendSelection.chatEffort;
            if(C.validChatModel(sendSelection.chatModel))sent.chatModel=sendSelection.chatModel;
            if(C.validStudyModel(sendSelection.selectedModel))sent.model=sendSelection.selectedModel;
            else if(sendSelection.selectedModel===null&&sendSelection.inferredModel==='latest'&&
              C.STUDY_EFFORTS.includes(sendSelection.selectedEffort))sent.inferredModel='latest';
            if(C.STUDY_EFFORTS.includes(sendSelection.selectedEffort))sent.effort=sendSelection.selectedEffort;
          }
          if(result.changed||sample||answered||sent){
            refreshReplyLinks(result.log,record);
            await storage.set({[researchKey]:result.log});
          }
          pendingRetries.delete(researchKey);
        }catch(error){if(research?.truncated)pendingRetries.add(researchKey);researchIssue=isStorageQuotaError(error)?'storage_quota':'sample_write_failed';} // Normal tracking remains independent.
      }
    }
  }

  // Refresh only opted-in reply evidence. Streaming adds no study writes.
  function refreshReplyLinks(log,record){
    for(const pair of record?.replyPairs||[]){
      if(!C.validPair(pair)||!pair[2])continue;
      const sample=sampleAt(log,pair[0]);
      if(!sample?.reply)continue;
      const user=record.ledger.find(row=>row[0]===pair[1]),assistant=record.ledger.find(row=>row[0]===pair[2]);
      if(user&&assistant){
        sample.pairTokens=user[1]+assistant[1];
        sample.replyFingerprint=assistant[0];
      }
    }
  }

  // Observations describe the foreground overlay, not completed model turns.
  // The current route, opt-in, epoch and revision were checked by the single writer.
  async function recordEvent(m,{research,epoch,record,settings,researchKey}){
    const allowed=['type','id','epoch','revision','pagePath','kind','u','t','coverage','policy','sessionMode','workload','earlyCue','adaptiveCue','notice','onOpen','possibleAlternatives'];
    const integer=(n,max)=>Number.isSafeInteger(n)&&n>=0&&n<=max;
    const automatic=m.notice===true;
    if((Object.hasOwn(m,'possibleAlternatives')&&m.possibleAlternatives!==true)||
       (Object.hasOwn(m,'onOpen')&&(!automatic||m.onOpen!==true))||
       (Object.hasOwn(m,'notice')&&(!automatic||m.kind!=='C'))||
       (Object.hasOwn(m,'adaptiveCue')&&(m.adaptiveCue!==true||m.kind!=='observe'||m.coverage!=='partial'))||
       (Object.hasOwn(m,'earlyCue')&&(m.earlyCue!==true||m.coverage!=='partial'))||Object.keys(m).some(k=>!allowed.includes(k))||!['observe','usable','C','M','D'].includes(m.kind)||
       !integer(m.u,1e6)||!integer(m.t,1e9)||!['partial','saved-only','unavailable'].includes(m.coverage)||
       !R.validPolicy(m.policy))return {ok:false,error:'invalid_event'};
    const [tokenBudget,turnBudget,warnPercent,criticalPercent]=m.policy;
    const policy={tokenBudget,turnBudget,warnPercent,criticalPercent};
    const keys=['tokenBudget','turnBudget','warnPercent','criticalPercent'];
    const sessionMode=m.sessionMode==='unknown'?'unknown':C.sessionFor(record);
    if(Object.hasOwn(m,'sessionMode')||C.threadLabel(record)!=='unknown'){
      const activePolicy=C.planningSettings(settings,C.budgetFor(record));
      if(m.sessionMode!==sessionMode||keys.some((key,i)=>activePolicy[key]!==m.policy[i]))return {ok:false,error:'stale_policy'};
    }
    // Only accepted high-water readings can be attributed to this case.
    const counts=C.readCounts(record);
    if(m.u>counts.userTurns||m.t>counts.tokens||m.kind==='observe'&&(m.coverage==='unavailable'||m.u===0))return {ok:false,error:'invalid_event'};
    if(m.kind==='D'&&(m.coverage!=='partial'||!m.u||m.u!==counts.userTurns||m.t!==counts.tokens))return {ok:false,error:'stale_reading'};
    let workload;
    if(Object.hasOwn(m,'workload')){
      const w=m.workload,roles=['user','assistant','tool'];
      const exact=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
      const fields=['mounted','selectedModel','selectedEffort'];
      if(w?.inferredModel==='latest'&&w.selectedModel===null&&C.STUDY_EFFORTS.includes(w.selectedEffort))fields.push('inferredModel');
      if(C.SPEEDS.includes(w?.selectedSpeed))fields.push('selectedSpeed');
      if(m.kind!=='observe'||m.coverage!=='partial'||!exact(w,fields)||
        !exact(w.mounted,roles)||!roles.every(role=>Array.isArray(w.mounted[role])&&w.mounted[role].length===2&&integer(w.mounted[role][0],1e9)&&integer(w.mounted[role][1],5000))||
        !(w.selectedModel===null||C.validStudyModel(w.selectedModel))||!(w.selectedEffort===null||C.STUDY_EFFORTS.includes(w.selectedEffort))||
        roles.reduce((n,role)=>n+w.mounted[role][0],0)>m.t||roles.reduce((n,role)=>n+w.mounted[role][1],0)>Math.min(5000,counts.messages)||w.mounted.user[1]>m.u||
        roles.some(role=>w.mounted[role][1]===0&&w.mounted[role][0]!==0))return {ok:false,error:'invalid_event'};
      workload={mounted:Object.fromEntries(roles.map(role=>[role,[...w.mounted[role]]])),selectedModel:w.selectedModel,selectedEffort:w.selectedEffort,...(w.selectedSpeed?{selectedSpeed:w.selectedSpeed}:{})};
      if(w.inferredModel==='latest')workload.inferredModel='latest';
    }
    const now=Date.now();
    const needsCase=!research||research.epoch!==epoch||!R.validCaseId(research.caseId);
    if(needsCase){
      const seed=R.advance(null,counts,{...counts,sessionMode},epoch,now,crypto.randomUUID());
      if(!seed.changed&&!automatic)return {ok:false,error:'case_not_ready'};
      research=seed.changed?seed.log:{...R.clean(null),epoch,caseId:crypto.randomUUID(),lastSeenHour:Math.floor(now/3600000)};
    }
    const key=EVENT_PREFIX+research.caseId,old=(await storage.get(key))[key];
    const log=old||{schema:1,caseId:research.caseId,startedAt:now,events:[],truncated:[]};
    const events=log.events, last=events.at(-1);
    const reading={u:m.u,t:m.t,coverage:m.coverage,policy:m.policy,planningBasis:'visible',...(m.sessionMode?{sessionMode}:{})};
    if(m.possibleAlternatives)reading.possibleAlternatives=true;
    const sample=sampleAt(research,m.u),atSend=R.sendSnapshot(sample);
    if(atSend)reading.atSend=atSend;
    const matchesPolicy=e=>R.samePolicy(e,reading);
    if(m.earlyCue)reading.earlyCue=true;
    if(m.adaptiveCue)reading.adaptiveCue=true;
    if(record.handoffCheckpoint?.turn<=m.u)reading.verifiedCheckpointTurn=record.handoffCheckpoint.turn;
    const timing=C.timingEstimate(record.ledger),hidden=timing.point;
    if(hidden){reading.estimatedTimingTokens=hidden;reading.estimatedTotalTokens=m.t+hidden;}
    const progress=C.computeProgress(m.t,m.u,policy);
    let changed=false,recheckAt=null;
    function append(kind,group){
      const count=events.filter(e=>e.kind===group||group==='C'&&e.kind==='excluded-C').length;
      if(count>=EVENT_CAPS[group]){
        if(!log.truncated.includes(group)){log.truncated.push(group);changed=true;}
        if(group!=='reading'||!reading.forecast)return false;
        // Keep the entire original history. After the cap, pin the exact
        // predecessor of each outcome so rolling eviction cannot change scores.
        const overflow=[],pinned=new Set();
        for(const e of events){
          if(e.kind==='reading')overflow.push(e);
          else if(['usable','D','M','C'].includes(e.kind)){
            const prior=overflow.findLast(r=>r.u<e.u);
            if(prior)pinned.add(prior);
          }
        }
        const rolling=overflow.slice(EVENT_CAPS.reading).filter(r=>!pinned.has(r));
        // After rollover, allow nine observations of each of four alternating
        // efforts, but only while the linked Worked series remains continuous.
        let continuous=0;
        for(let i=rolling.length-1;i>=0&&rolling[i].forecast?.elapsed&&continuous<35;i--)continuous++;
        const keep=Math.max(R.RECENT_TURNS,continuous+1);
        while(rolling.length>=keep)events.splice(events.indexOf(rolling.shift()),1);
      }
      events.push({seq:(events.at(-1)?.seq??events.length)+1,minute:Math.max(last?.minute||0,Math.floor(Math.max(0,now-log.startedAt)/60000)),kind,...reading,...(workload?{workload}:{}),captureVersion:buildVersion,source:m.kind==='observe'?'foreground-render':automatic?'chatgpt-notice':'user-report',
        level:m.coverage==='unavailable'?null:progress.status,driver:m.coverage==='unavailable'?null:progress.driver});
      changed=true;return true;
    }
    if(m.kind==='observe'){
      // Settings changes can produce genuine live warning transitions, but
      // they do not create new turns or authorize revising old forecasts.
      const prior=events.findLast(e=>e.kind==='reading');
      const previousWarning=events.findLast(e=>e.kind==='warning');
      const aligned=m.coverage==='partial'&&m.u===counts.userTurns&&m.t===counts.tokens&&!record.ledgerCapped;
      // Reloading an old thread can remove a session label without changing
      // the policy. Do not count the same turn or warning twice on upgrade.
      const legacy=C.threadLabel(record);
      const legacyMatch=e=>sessionMode==='unknown'&&legacy!=='unknown'&&
        e.sessionMode===legacy&&matchesPolicy({...e,sessionMode});
      const first=!prior||m.u>prior.u;
      const refresh=!first&&prior?.u===m.u&&prior.captureVersion===buildVersion&&matchesPolicy(prior)&&
        !events.some(e=>['C','M','D','usable'].includes(e.kind)&&e.u>=m.u);
      if(refresh&&reading.possibleAlternatives&&!prior.possibleAlternatives){
        prior.possibleAlternatives=true;changed=true;
      }
      if(aligned&&(first||refresh)){
        const earlier=events.findLast(e=>e.kind==='reading'&&e.u<m.u&&e.forecast&&matchesPolicy(e));
        const forecast=R.forecastReading(reading,record,timing,earlier);
        R.attachElapsed(forecast,reading,events,sample,record.replyPairs?.at(-1));
        // Wake the observer only when more text could flip a timing vote.
        // Clock, policy and primary warning changes already trigger observations.
        const boundary=Math.ceil(tokenBudget*warnPercent/100);
        for(const [index,extra] of [[1,forecast.lifetime],[2,forecast.recentTokens],[3,forecast.discounted]]){
          if(forecast.warnings[index]===false&&boundary-extra>m.t)
            recheckAt=Math.min(recheckAt??Infinity,boundary-extra);
        }
        if(first)reading.forecast=forecast;
        else{
          const previous=prior.forecast;
          if(!previous||previous.lifetime!==forecast.lifetime||
             JSON.stringify(previous.replyClock)!==JSON.stringify(forecast.replyClock)||
             JSON.stringify(previous.elapsed)!==JSON.stringify(forecast.elapsed)||
             JSON.stringify(previous.warnings)!==JSON.stringify(forecast.warnings)){
            // Preserve the original observation separately from the revised vote.
            prior.forecast={...forecast,updatedMinute:Math.max(last.minute,Math.floor((now-log.startedAt)/60000))};
            changed=true;
          }
        }
      }
      if(first){append('reading','reading');delete reading.forecast;}
      // Record transitions, including clearing a warning; never manufacture a
      // new exposure from repeated renders, tabs, reloads or worker restarts.
      const lastPolicy=events.findLast(e=>['policy','warning','reading'].includes(e.kind));
      if((!previousWarning&&(progress.status!=='monitoring'||m.earlyCue))||(previousWarning&&
         (previousWarning.level!==progress.status||!!previousWarning.earlyCue!==!!m.earlyCue||(!matchesPolicy(previousWarning)&&!legacyMatch(previousWarning)))))append('warning','warning');
      else if(!first&&prior.u===m.u&&lastPolicy&&!matchesPolicy(lastPolicy)&&!legacyMatch(lastPolicy))append('policy','policy');
    }else{
      if(m.kind==='C'&&events.some(e=>e.kind==='C'))return {ok:true,duplicate:true};
      if(automatic){
        if(research.manualOverride||research.outcome?.source==='manual')return {ok:true,protected:true};
        if(m.onOpen){
          // Preserve retrospective evidence separately. A page open is not
          // evidence that the block occurred at the current turn or time.
          if(!research.outcome&&research.samples.length){
            research=R.mark(research,'C',{userTurns:m.u,tokens:m.t},now,sessionMode,'chatgpt-notice');
            research.outcome.endpointTiming='already-visible';
            await storage.set({[researchKey]:research});
          }
          return {ok:true,onOpen:true};
        }
      }
      if(m.kind==='D'){
        if(events.some(e=>e.kind==='D'))return {ok:true,duplicate:true};
        if(events.some(e=>e.kind==='C'||e.kind==='M'))return {ok:false,error:'outcome_already_recorded'};
      }
      const prior=events.findLast(e=>['usable','C','M'].includes(e.kind));
      if(prior?.kind===m.kind&&prior.u===m.u&&prior.t===m.t&&matchesPolicy(prior))return {ok:true,duplicate:true};
      if(!append(m.kind,m.kind)){
        if(changed)await saveEvents();
        return {ok:false,error:'event_cap'};
      }
      if(automatic&&research.samples.length){
        research=R.mark(research,'C',{userTurns:m.u,tokens:m.t},now,sessionMode,'chatgpt-notice');
      }
    }
    if(changed)await saveEvents();
    return recheckAt===null?{ok:true}:{ok:true,recheckAt};
    async function saveEvents(){
      try{await storage.set({[key]:log,...(needsCase||automatic?{[researchKey]:research}:{})});}
      catch(error){researchIssue=isStorageQuotaError(error)?'storage_quota':'event_write_failed';throw error;}
    }
  }

  // Sidebar recovery may target other conversations, but ONLY their existing
  // opt-in research cases. It cannot create a case or mutate the primary ledger.
  async function syncTitleLabels(m){
    if(!Array.isArray(m.labels)||m.labels.length>128||!Number.isSafeInteger(m.inspected)||m.inspected<0||m.inspected>2048||typeof m.limited!=='boolean')return {ok:false,error:'invalid_title_batch'};
    const labels=new Map();
    for(const item of m.labels){
      if(!item||typeof item.id!=='string'||C.chatIdFromPath('/c/'+item.id)!==item.id||!['C','M'].includes(item.code)||Object.keys(item).some(k=>k!=='id'&&k!=='code'))return {ok:false,error:'invalid_title_batch'};
      if(labels.has(item.id)&&labels.get(item.id)!==item.code)return {ok:false,error:'conflicting_titles'};
      labels.set(item.id,item.code);
    }
    const keys=[META,R.CONFIG,...[...labels.keys()].flatMap(id=>[R.PREFIX+id,PREFIX+id])];
    const values=await storage.get(keys);
    if(!R.config(values[R.CONFIG]).enabled)return {ok:false,error:'research_disabled'};
    const epoch=values[META]?.epoch,changes={};let matched=0;
    for(const [id,code] of labels){
      const raw=values[R.PREFIX+id],record=values[PREFIX+id];
      if(!record||!raw||raw.epoch!==epoch||!R.validCaseId(raw.caseId))continue;
      matched++;
      const next=R.observeTitle(raw,code,C.readCounts(record),Date.now(),'unknown');
      if(next)changes[R.PREFIX+id]=next;
    }
    try{
      if(Object.keys(changes).length)await storage.set(changes);
    }catch(error){researchIssue=isStorageQuotaError(error)?'storage_quota':'title_sync_failed';return {ok:false,error:researchIssue};}
    const updated=Object.keys(changes).length;
    titleScan={inspected:m.inspected,limited:m.limited,matched,updated,hour:Math.floor(Date.now()/3600000)};
    return {ok:true,matched,updated};
  }

  async function handleOptions(m){
    if(m.type==='research-config'){const x=await storage.get(R.CONFIG);return {ok:true,config:R.config(x[R.CONFIG])};}
    if(m.type==='research-enable'){
      if(typeof m.enabled!=='boolean')return {ok:false,error:'invalid_flag'};
      const config={enabled:m.enabled};await storage.set({[R.CONFIG]:config});
      return {ok:true,config};
    }
    if(['research-list','research-export','research-mark','research-correct-closure','research-clear'].includes(m.type)){
      const all=await storage.get(null);
      const epoch=all[META]?.epoch;
      const entries=Object.entries(all).filter(([key,log])=>key.startsWith(R.PREFIX)&&log?.epoch===epoch&&R.validCaseId(log.caseId));
      // Local case mapping is kept exclusively inside the options worker; never export chat IDs.
      const recent=entries.map(([key,raw])=>{
        const chatId=key.slice(R.PREFIX.length);
        const record=all[PREFIX+chatId];
        const log=R.finishLast(raw,C.readCounts(record));
        refreshReplyLinks(log,record);
        return {key,log,record,counts:C.readCounts(record)};
      }).filter(e=>e.log.samples.length).sort((a,b)=>b.log.lastSeenHour-a.log.lastSeenHour);
      const eventLogs=Object.entries(all).filter(([key,log])=>key.startsWith(EVENT_PREFIX)&&R.validCaseId(log?.caseId)&&Array.isArray(log.events));
      const activeClosure=log=>all[EVENT_PREFIX+log.caseId]?.events?.find(e=>e.kind==='C');
      if(m.type==='research-correct-closure'){
        if(!R.config(all[R.CONFIG]).enabled)return {ok:false,error:'research_disabled'};
        const selected=recent.find(x=>x.log.caseId===m.caseId);
        const closure=selected&&activeClosure(selected.log);
        if(!closure||!Number.isSafeInteger(m.seq)||m.seq!==closure.seq)return {ok:false,error:'stale_closure'};
        // Retain the evidence and any superseded C label. Never erase a separate M label.
        const changes={},key=EVENT_PREFIX+m.caseId;
        // A distinct kind keeps older readers from scoring this event after rollback.
        closure.kind='excluded-C';
        changes[key]=all[key];
        if(selected.log.outcome?.code==='C'){
          closure.previousLabel=selected.log.outcome;
          changes[selected.key]=R.mark(selected.log,'ongoing',selected.counts,Date.now(),'unknown');
        }
        await storage.set(changes);
        return {ok:true};
      }
      if(m.type==='research-list')return {ok:true,issue:researchIssue,titleScan,eventCount:eventLogs.reduce((n,[,log])=>n+log.events.length,0),eventTruncated:eventLogs.filter(([,log])=>log.truncated.length).length,cases:recent.map(({log,counts})=>({caseId:log.caseId,
        closureSeq:activeClosure(log)?.seq,closureTurn:activeClosure(log)?.u,truncated:log.truncated,
        observedHour:log.lastSeenHour,estimatedTokens:counts.tokens,userTurns:counts.userTurns,outcome:log.outcome?.code||null,
        outcomeSource:log.outcome?.source||null,manualOverride:log.manualOverride}))};
      if(m.type==='research-export'){
        // All consumers, including per-mode and D-to-C comparisons, use the same corrected view.
        const logs=eventLogs.map(([,log])=>{
          const excludedClosures=log.events.filter(e=>e.kind==='excluded-C').map(e=>({...e,kind:'C',excluded:true}));
          return excludedClosures.length?{...log,events:log.events.filter(e=>e.kind!=='excluded-C'),excludedClosures}:log;
        });
        const linked=new Set(recent.map(({log})=>log.caseId));
        return {ok:true,report:{
          schema:'clw-opt-in-research-v1',source:'local-high-water-ledger',sourceVersion:buildVersion,
          limitations:'Samples are approximate at turn boundaries. The final turn is refreshed at export. Outcome counts describe when the source was observed. Reply timing describes the linked assistant reading. The unified picker has no session type. New observations leave it unknown. savedSessionMode preserves a historical label separately. inferredModelAtSend is historical. Latest never identifies a backend version. Manual overrides have priority.',
          cases:recent.map(({log,counts,record})=>({
            ...R.exportCase(log,counts,record?.ledger),currentSessionMode:'unknown',
            ...(C.threadLabel(record)!=='unknown'?{savedSessionMode:C.threadLabel(record)}:{})
          })),
          eventStudy:{
            schema:'clw-event-study-v1',estimator:'structured-text-v2',
            limitations:'Readings and outcomes carry session mode and planning policy at capture. Missing planningBasis means the legacy combined meter. D marks the first user-reported degradation while continuing. C/M/D/usable are user reports except C with source chatgpt-notice, which records when the UI notice was observed. A verified checkpoint records a user confirmation, not successful transfer. Relative minutes start at the case’s first event and include time away. Beyond 512 readings, recent eligible forecasts and outcome predecessors are retained. Gaps are unknown. Mounted workload pairs are partial [estimated text tokens, row count]. Model and effort labels describe visible controls. Missing fields and gaps are unknown. Each comparison uses the first checkpoint of each kind per case in its scope. A later usable report never replaces an earlier one. Policy events are changes within a turn. atSend preserves linked selections and policy. Visible names supplement structured IDs. Excluded closures are retained separately and omitted from comparisons.',
            sendComparisons:R.compareSends(logs),
            comparison:R.compareForecasts(logs),
            comparisonBySessionMode:Object.fromEntries([...C.SESSION_MODES,'unknown'].map(mode=>[mode,R.compareForecasts(logs,mode)])),
            degradationToClosure:R.compareDegradationToClosure(logs),
            cases:logs.map(log=>({
              caseId:log.caseId,linked:linked.has(log.caseId),startedHour:Math.floor(log.startedAt/3600000),
              truncated:log.truncated,events:log.events,...(log.excludedClosures?{excludedClosures:log.excludedClosures}:{})
            }))
          }
        }};
      }
      if(m.type==='research-mark'){
        if(!R.config(all[R.CONFIG]).enabled)return {ok:false,error:'research_disabled'};
        if(!R.validCaseId(m.caseId)||!['C','M','ongoing'].includes(m.code))return {ok:false,error:'invalid_request'};
        const selected=recent.find(x=>x.log.caseId===m.caseId);
        if(!selected)return {ok:false,error:'case_not_found'};
        const log=R.mark(selected.log,m.code,selected.counts,Date.now(),'unknown');
        await storage.set({[selected.key]:log});
        return {ok:true,outcome:log.outcome?.code||null};
      }
      if(m.confirm!=='DELETE RESEARCH')return {ok:false,error:'confirmation_required'};
      const keys=Object.keys(all).filter(k=>k.startsWith(R.PREFIX)||k.startsWith(EVENT_PREFIX));
      if(keys.length)await storage.remove(keys);
      pendingRetries.clear();
      return {ok:true,count:keys.length};
    }
    return {ok:false,error:'unsupported'};
  }
  return Object.freeze({isOptionsType,recordPrimaryChange,recordEvent,syncTitleLabels,handleOptions});
}
root.ChatLengthWatchResearchWorker=Object.freeze({create,EVENT_PREFIX});
})(globalThis);
