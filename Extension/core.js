/* Chat Handoff Meter — standalone, dependency-free estimation helpers. */
(function (root) {
  'use strict';

  const DEFAULTS = Object.freeze({
    tokenBudget: 100000,
    turnBudget: 180,
    warnPercent: 70,
    criticalPercent: 90,
    collapsed: true,
    transparentCompact: false,
    x: null,
    y: null
  });

  const WORK_DEFAULTS=Object.freeze({
    workTokenBudget:150000,workTurnBudget:DEFAULTS.turnBudget,
    workWarnPercent:DEFAULTS.warnPercent,workCriticalPercent:DEFAULTS.criticalPercent
  });
  const SESSION_MODES=Object.freeze(['chat','work']);

  function clampInteger(value, minimum, maximum, fallback) {
    const number = value == null || value === '' ? NaN : Number(value);
    return Number.isFinite(number)
      ? Math.min(maximum, Math.max(minimum, Math.round(number)))
      : fallback;
  }

  const PROFILE_DEFAULTS=Object.freeze({fallbackModel:'gpt-6.2-sol',solEffort:'high',astraEffort:'high'});
  const CALIBRATED_MODELS=Object.freeze(['gpt-6.2-sol','gpt-6.2-astra']);
  // Only parse structured picker/reply identifiers here. Never scan message text.
  const MODEL_FAMILIES=Object.freeze(['astra','sol','terra','luna']);
  const CHAT_MODELS=Object.freeze([...CALIBRATED_MODELS,'gpt-6.3-astra','gpt-6-2-thinking','gpt-6-pro',
    'gpt-6.1-sol','gpt-6.1-terra','gpt-6-astra','gpt-6-sol','gpt-6-luna','gpt-6-thinking','gpt-5-6-thinking','gpt-5-5-thinking','other']);
  function modelIdentity(raw){
    if(typeof raw!=='string'||raw.length>32||raw!==raw.trim())return null;
    const parts=/^gpt-(\d{1,2})(?:[.-](\d{1,2}))?-([a-z]{2,14})(-wm)?$/.exec(raw);
    if(!parts)return null;
    const [,major,minor,family]=parts;
    if(['wm','unknown','other','auto','default','latest','model','test'].includes(family)||STUDY_EFFORTS.includes(family)&&family!=='instant')return null;
    const version=minor===undefined?major:major+'.'+minor;
    const chatFamily=['thinking','pro','instant'].includes(family);
    // Preserve historic Chat IDs while coalescing dotted and dashed versions.
    const model='gpt-'+(chatFamily?version.replace('.','-'):version)+'-'+family;
    return {model,version,family};
  }
  // Older tabs may still send an explicit session pin. The current
  // picker never sets one. Retain the stored keys for budgets and backups.
  function sessionFor(record){
    return SESSION_MODES.includes(record?.sessionMode)?record.sessionMode:'unknown';
  }
  function threadLabel(record){
    return SESSION_MODES.includes(record?.sessionMode)?record.sessionMode:
      validPicker(record?.lastPicker)?record.lastPicker.mode||'unknown':'unknown';
  }
  function budgetFor(record){return threadLabel(record)==='work'?'work':'chat';}
  function pickerFor(record){return record?.autoPicker??record?.lastPicker;}
  function validVersionedModel(model){
    const id=modelIdentity(model);
    return !!id&&id.model===model;
  }
  function validChatModel(model){return model==='other'||validVersionedModel(model);}
  function modelLabel(model){
    const id=modelIdentity(model);
    if(!id)return null;
    return 'GPT-'+id.version+' '+id.family[0].toUpperCase()+id.family.slice(1);
  }
  const EFFORTS=Object.freeze(['low','medium','high','extra-high','max']);
  const PROFILE_OPTIONS={fallbackModel:[...CALIBRATED_MODELS,'gpt-6.3-astra','unknown'],solEffort:EFFORTS,astraEffort:EFFORTS};
  function profileOverrides(item){
    return Object.fromEntries(Object.keys(PROFILE_DEFAULTS).filter(key=>
      PROFILE_OPTIONS[key].includes(item[key])&&item[key]!==PROFILE_DEFAULTS[key]).map(key=>[key,item[key]]));
  }

  function sanitizeSettings(input) {
    const item = input && typeof input === 'object' ? input : {};
    const warn = clampInteger(item.warnPercent, 20, 90, DEFAULTS.warnPercent);
    const critical = clampInteger(item.criticalPercent, warn + 5, 99, Math.max(DEFAULTS.criticalPercent, warn + 5));
    const workWarnPercent=clampInteger(item.workWarnPercent,20,90,WORK_DEFAULTS.workWarnPercent);
    const workBudgets={
      workTokenBudget:clampInteger(item.workTokenBudget,10000,1000000,WORK_DEFAULTS.workTokenBudget),
      workTurnBudget:clampInteger(item.workTurnBudget,20,2000,WORK_DEFAULTS.workTurnBudget),
      workWarnPercent,
      workCriticalPercent:clampInteger(item.workCriticalPercent,workWarnPercent+5,99,Math.max(WORK_DEFAULTS.workCriticalPercent,workWarnPercent+5))
    };
    return {
      ...profileOverrides(item),
      ...Object.fromEntries(Object.entries(workBudgets).filter(([key,value])=>value!==WORK_DEFAULTS[key])),
      tokenBudget: clampInteger(item.tokenBudget, 10000, 1000000, DEFAULTS.tokenBudget),
      turnBudget: clampInteger(item.turnBudget, 20, 2000, DEFAULTS.turnBudget),
      warnPercent: warn,
      criticalPercent: critical,
      collapsed: item.collapsed == null ? DEFAULTS.collapsed : Boolean(item.collapsed),
      ...(item.transparentCompact===true?{transparentCompact:true}:{}),
      x: item.x == null ? null : clampInteger(item.x, 0, 10000, 0),
      y: item.y == null ? null : clampInteger(item.y, 0, 10000, 0)
    };
  }

  function planningSettings(settings,sessionMode){
    if(sessionMode!=='work')return settings;
    return {...settings,
      tokenBudget:settings.workTokenBudget??WORK_DEFAULTS.workTokenBudget,
      turnBudget:settings.workTurnBudget??WORK_DEFAULTS.workTurnBudget,
      warnPercent:settings.workWarnPercent??WORK_DEFAULTS.workWarnPercent,
      criticalPercent:settings.workCriticalPercent??WORK_DEFAULTS.workCriticalPercent
    };
  }

  function chatIdFromPath(pathname) {
    if (typeof pathname !== 'string') return null;
    // Works for /c/<id> and /g/<project>/c/<id>, no access to internal APIs.
    const match = pathname.match(/^\/(?:g\/[^/]+\/)?c\/([a-z0-9-]{8,128})\/?$/i);
    return match ? match[1] : null;
  }

  // Lightweight, offline-only visible-text proxy, NOT the model tokenizer or
  // remaining context. More structure-aware than the earlier ASCII/4 +
  // non-ASCII/character estimate: numbers, symbols, whitespace, CJK and emoji
  // tokenize differently. Keep O(n), bounded, dependency-free and content-free.
  // Older saved high-water observations cannot be re-tokenized without text;
  // they remain untouched until the same message is observed again.
  const TOKEN_ESTIMATOR = 'structured-text-v2';
  function approximateTokens(value) {
    if (typeof value !== 'string' || !value.length) return 0;
    // All weights are exact multiples of 1/60. Sum integers so that rounding
    // an exact token boundary cannot invent an extra token for each message.
    let units = 0;
    for (let i=0; i<value.length;) {
      const cp=value.codePointAt(i);
      i+=cp>0xffff?2:1;
      if (cp<=0x7f) {
        // ASCII letters still average roughly four characters per token.
        if ((cp>=65&&cp<=90)||(cp>=97&&cp<=122)) units+=15;
        // Many BPE-family tokenizers group digits into chunks of up to three.
        else if (cp>=48&&cp<=57) units+=20;
        // Whitespace often merges into adjacent tokens; line breaks are less
        // compressible than ordinary spaces, particularly in source code.
        else if (cp===32) units+=12;
        else if (cp===10||cp===13) units+=33;
        else if (cp===9) units+=30;
        else if (cp<=32) units+=15;
        // JSON, code, Markdown and URLs contain many short symbol tokens.
        else units+=39;
        continue;
      }
      // Invisible Unicode joiners, variation selectors and combining marks
      // do not count as separate visible characters. Tokenization may still
      // differ substantially; this remains an intentionally rough proxy.
      if (cp===0x200d||(cp>=0xfe00&&cp<=0xfe0f)||
          (cp>=0x0300&&cp<=0x036f)) continue;
      // Emoji, pictographs and flags can encode into several model tokens.
      if ((cp>=0x1f000&&cp<=0x1faff)||(cp>=0x2600&&cp<=0x27bf)) {units+=120;continue;}
      // Han, Hangul, Hiragana and Katakana do not follow English ratios.
      if ((cp>=0x3400&&cp<=0x9fff)||(cp>=0xac00&&cp<=0xd7af)||
          (cp>=0x3040&&cp<=0x30ff)||(cp>=0x1100&&cp<=0x11ff)) {units+=60;continue;}
      // Accented Latin letters often share subword pieces with Latin words.
      if (cp>=0xc0&&cp<=0x024f) {units+=30;continue;}
      // All other scripts, punctuation and symbols remain uncertain.
      units+=60;
    }
    return Math.ceil(units / 60);
  }

  function readCounts(record) {
    const r = record && typeof record === 'object' ? record : {};
    return {
      tokens: Number.isFinite(r.tokens) ? Math.min(1e9, Math.max(0, Math.round(r.tokens))) : 0,
      userTurns: Number.isFinite(r.userTurns) ? Math.min(1e6, Math.max(0, Math.round(r.userTurns))) : 0,
      messages: Number.isFinite(r.messages) ? Math.min(1e6, Math.max(0, Math.round(r.messages))) : 0
    };
  }

  function mergeCounts(a, b) {
    const left = readCounts(a), right = readCounts(b);
    return {
      tokens: Math.max(left.tokens, right.tokens),
      userTurns: Math.max(left.userTurns, right.userTurns),
      messages: Math.max(left.messages, right.messages)
    };
  }

  function computeProgress(approxTokens, userTurns, settings) {
    const s = sanitizeSettings(settings);
    const tokens = Math.max(0, Number(approxTokens) || 0);
    const turns = Math.max(0, Number(userTurns) || 0);
    const textPercent = tokens * 100 / s.tokenBudget;
    const turnPercent = turns * 100 / s.turnBudget;
    const rawPercent = Math.max(textPercent, turnPercent);
    function displayPercent(value) {
      // Rounding near a threshold must not announce that it was reached early.
      const rounded = Math.round(value);
      if (rounded > value && (rounded === s.warnPercent || rounded === s.criticalPercent || rounded === 100)) {
        return rounded - 1;
      }
      return rounded;
    }
    const ratios = {tokens:displayPercent(textPercent), turns:displayPercent(turnPercent)};
    return {
      ratios,
      percent: Math.max(ratios.tokens, ratios.turns),
      rawPercent,textPercent,
      driver: textPercent >= turnPercent ? 'estimated text' : 'user turns',
      status: rawPercent >= s.criticalPercent ? 'prepare' : rawPercent >= s.warnPercent ? 'soon' : 'monitoring'
    };
  }

  // Hash opaque IDs only; never persist text or text hashes.
  function fingerprint(role, id) {
    if (!id || id.length > 240) return null;
    let a = 0x811c9dc5, b = 0x9e3779b9;
    const value = role + ':' + id;
    for (let i=0; i<value.length; i++) {
      a = Math.imul(a ^ value.charCodeAt(i), 0x01000193);
      b = Math.imul(b ^ value.charCodeAt(i), 0x85ebca6b);
    }
    return (a>>>0).toString(16).padStart(8,'0') + (b>>>0).toString(16).padStart(8,'0');
  }
  const LEDGER_LIMIT = 4096;
  // Planning assumptions. Keep duration and source so a later calibration can recompute totals.
  function validDuration(seconds){return Number.isInteger(seconds)&&seconds>=0&&seconds<=86400;}
  function parseTimer(label){
    if(typeof label!=='string'||label.length>64)return null;
    const m=/^(thought|worked) for\s+(?:(\d+)\s*(?:hours?|hrs?|h)\s*)?(?:(\d+)\s*(?:minutes?|mins?|m)\s*)?(?:and\s+)?(?:(\d+)\s*(?:seconds?|secs?|s))?$/i.exec(label.trim());
    if(!m||!m.slice(2).some(v=>v!==undefined))return null;
    const seconds=Number(m[2]||0)*3600+Number(m[3]||0)*60+Number(m[4]||0);
    return validDuration(seconds)?{seconds,work:m[1].toLowerCase()==='worked'}:null;
  }
  function parseThoughtTime(label){
    const timer=parseTimer(label);
    return timer&&!timer.work?timer.seconds:null;
  }
  const WORK_SOURCES=['work-clock','work-clock-sol62','work-clock-astra62','work-clock-other'];
  const REPORT_SOURCES=[...WORK_SOURCES,'reported','assumed-sol62','assumed-other','assumed-astra62','selected-sol62','selected-other','selected-astra62','manual-sol62','manual-astra62','manual-other','reported-sol62','reported-other','reported-astra62','mixed-tool'];
  function reportSource(existing,incoming){
    const rank=Math.max(REPORT_SOURCES.indexOf(existing),REPORT_SOURCES.indexOf(incoming));
    return REPORT_SOURCES[rank]||'reported';
  }
  // Work elapsed time includes tools and waiting. Keep a direct thinking clock's own seconds.
  function mergeTimer(oldSeconds,oldSource,seconds,source){
    source=REPORT_SOURCES.includes(source)?source:'reported';
    if(!validDuration(oldSeconds)||!REPORT_SOURCES.includes(oldSource))return [seconds,source];
    const oldWork=WORK_SOURCES.includes(oldSource),newWork=WORK_SOURCES.includes(source);
    if(oldWork!==newWork){
      let direct=oldWork?source:oldSource;
      const work=oldWork?oldSource:source;
      if(work!=='work-clock'&&direct!=='mixed-tool'&&!direct.startsWith('reported-')){
        direct='reported-'+work.slice('work-clock-'.length);
      }
      return [oldWork?seconds:oldSeconds,direct];
    }
    return [Math.max(oldSeconds,seconds),reportSource(oldSource,source)];
  }
  // Persist the send-time model, effort and each selection's provenance with the reply.
  function profileKey(profile,chatEffort){
    if(!validVersionedModel(profile?.model))return null;
    const origin=profile.manual?'manual':profile.modelFromSaved?'saved':profile.modelAssumed?'inferred':'picker';
    const effortOrigin=chatEffort?'manual':profile.effortFromSaved?'saved':profile.effortAssumed?'default':'picker';
    const key=[profile.model,profile.effort||'unknown',origin,effortOrigin].join('/');
    return validProfileKey(key)?key:null;
  }
  function validProfileKey(key){
    if(typeof key!=='string'||key.length>70||key!==key.trim())return false;
    const [model,effort,modelSource,effortSource]=key.split('/');
    if(modelSource==='reply'&&effortSource!=='reply'){
      return key.split('/').length===4&&validVersionedModel(model)&&!CALIBRATED_MODELS.includes(model)&&
        STUDY_EFFORTS.includes(effort)&&['manual','picker','saved','default'].includes(effortSource);
    }
    const match=key.match(/^([^/]+)\/([^/]+)\/(?:(?:manual|inferred|picker|saved)\/(?:manual|default|picker|saved)|reply\/reply)$/);
    return !!match&&validVersionedModel(match[1])&&(match[2]==='unknown'||STUDY_EFFORTS.includes(match[2]));
  }
  function validTimedRow(row){
    return (row.length===5||row.length===6&&validProfileKey(row[5]))&&row[2]===0&&validDuration(row[3])&&
      (REPORT_SOURCES.includes(row[4])||((row[4]==='wait'||row[4]==='adjusted-wait')&&row[3]<=1800));
  }
  // Reasoning tokens per elapsed second on a coding workload. These are experimental estimates, separate from the two main bars.
  const WORK_RATES={'gpt-6.2-sol':[2,18,46,57,73],'gpt-6.2-astra':[1,11,26,32,41]};
  function timingContribution(row){
    const source=row[4];
    const [sentModel,sentEffort,modelOrigin,effortOrigin]=validProfileKey(row[5])?row[5].split('/'):[];
    const explicit=source?.endsWith('-astra62')?'gpt-6.2-astra':source?.endsWith('-sol62')?'gpt-6.2-sol':source?.endsWith('-other')?'other':null;
    // Older builds encoded new families as 'other' on direct thinking clocks.
    const genericSend=explicit==='other'&&/^(assumed|selected|manual)-/.test(source);
    const useProfile=modelOrigin==='reply'||genericSend&&validVersionedModel(sentModel)&&!CALIBRATED_MODELS.includes(sentModel);
    const model=useProfile?sentModel:explicit||sentModel||null;
    const effort=model&&model===sentModel&&sentEffort!=='unknown'?sentEffort:null;
    const info={model,effort:effort||null,modelSource:source?.startsWith('reported-')||source?.startsWith('work-clock-')?'reply':modelOrigin||null,effortSource:effort?effortOrigin:null,clock:source||null,seconds:row[3]??null,rate:null,point:0,low:0,high:0};
    if(!validTimedRow(row))return info;
    if(validVersionedModel(model)&&(!CALIBRATED_MODELS.includes(model)||sentModel===model&&!EFFORTS.includes(sentEffort)))return {...info,rule:'unprofiled-model'};
    const seconds=row[3],work=WORK_SOURCES.includes(source);
    const native=source==='reported'||source.startsWith('reported-')||/^(assumed|selected|manual)-/.test(source);
    const sol=model==='gpt-6.2-sol';
    if(WORK_RATES[model]&&(native||work)){
      const rate=work?WORK_RATES[model][EFFORTS.indexOf(effort||'medium')]:(sol?90:50);
      return {...info,rule:work?(effort?'work-profile':'work-model-only-medium-scenario'):'thinking-model',rate,point:Math.min(128000,rate*seconds),low:work?0:Math.min(128000,(sol?45:10)*seconds),
        high:Math.min(128000,(sol?95:70)*seconds),profiled:true,work};
    }
    const rate=source==='wait'?5:10;
    const raw=rate*(source==='wait'?Math.max(0,seconds-5):seconds);
    return {...info,rule:'generic-'+source,rate,point:Math.min(4096,raw),high:Math.min(128000,2*raw),fallbackCapped:raw>4096};
  }
  function timingEstimate(ledger){
    const result={low:0,point:0,high:0,astra:0,fallbackCapped:0,longNative:0};
    for(const row of ledger||[]){
      if(!validTimedRow(row))continue;
      const estimate=timingContribution(row);
      result.low+=estimate.low;result.point+=estimate.point;result.high+=estimate.high;
      if(estimate.rule==='unprofiled-model')result.unprofiled=(result.unprofiled||0)+1;
      if(estimate.profiled&&estimate.model==='gpt-6.2-astra')result.astra++;
      if(estimate.profiled&&estimate.point>18878)result.longNative++;
      if(estimate.fallbackCapped)result.fallbackCapped++;
    }
    return result;
  }
  function timingTokens(ledger){return timingEstimate(ledger).point;}
  function validLedger(input,waits) {
    const rows = new Map();
    if (Array.isArray(input)) for (const e of input.slice(0,LEDGER_LIMIT)) {
      if (!Array.isArray(e) || !/^[a-f0-9]{16}$/.test(e[0]) || !Number.isFinite(e[1])) continue;
      const row = [e[0], Math.max(0,Math.min(1e7,Math.round(e[1]))), e[2]===1?1:0];
      if(validTimedRow(e))row.push(e[3],e[4]);
      if(row[2]===0&&validProfileKey(e[5])){
        if(row.length===3)row.push(null,null);
        row.push(e[5]);
      }
      const old = rows.get(row[0]);
      if (!old || old[1]<row[1]) rows.set(row[0], row);
    }
    // Reuse the three v0.5.42/43 waits that still have matching durable IDs.
    for(const wait of Array.isArray(waits)?waits.slice(-3):[]){
      if(!validWait(wait)||rows.get(wait[2])?.[2]!==1)continue;
      const assistant=rows.get(wait[3]);
      if(assistant?.[2]===0&&!validTimedRow(assistant)){assistant[3]=wait[1];assistant[4]='wait';}
    }
    return [...rows.values()];
  }
  // Each local sample is [user turn, whole seconds, user ID hash, first assistant ID hash].
  function validWait(s){
    return Array.isArray(s)&&s.length===4&&Number.isSafeInteger(s[0])&&s[0]>0&&s[0]<=1e6&&
      Number.isSafeInteger(s[1])&&s[1]>=0&&s[1]<=1800&&s.slice(2).every(id=>typeof id==='string'&&/^[a-f0-9]{16}$/.test(id));
  }
  // Three recognized sends per chat. Open entries survive tab changes and restarts.
  // [observed user turn, user ID hash, assistant ID hash or null, observation source]
  function validPair(row){
    const hash=id=>typeof id==='string'&&/^[a-f0-9]{16}$/.test(id);
    if(!Array.isArray(row)||!(row.length===4||row.length===5&&validChatModel(row[4])||row.length===6&&(row[4]===null||validChatModel(row[4]))&&validProfileKey(row[5]))||!Number.isSafeInteger(row[0])||row[0]<1||row[0]>1e6||!hash(row[1]))return false;
    if(row[2]===null)return row[3]==='open'||row[3]==='cancelled';
    return hash(row[2])&&['foreground','revisited','tool'].includes(row[3]);
  }
  function validPicker(picker){
    // Schema 13 reserves this alias for the inferred Chat picker layout.
    // It is never a versioned model, a manual profile or a timing rate.
    if(picker?.model==='latest')return !Array.isArray(picker)&&picker.mode==='chat'&&
      STUDY_EFFORTS.includes(picker.effort)&&Object.keys(picker).every(k=>['mode','effort','model'].includes(k));
    return !!picker&&!Array.isArray(picker)&&validVersionedModel(picker.model)&&
      Object.keys(picker).every(key=>key==='model'||key==='effort'||key==='mode'&&
        (picker.mode==='work'||picker.mode==='chat'&&['thinking','pro','instant'].includes(modelIdentity(picker.model).family)))&&
      (!Object.hasOwn(picker,'effort')||STUDY_EFFORTS.includes(picker.effort));
  }
  function samePicker(a,b){return a?.model===b?.model&&a?.effort===b?.effort&&a?.mode===b?.mode;}
  // Saved and default selections apply to new sends and projections only.
  function planningProfile(selection,settings,lastModel,chatModel,chatEffort,lastPicker){
    const manual=validChatModel(chatModel);
    if(!manual&&selection?.pickerSource==='effort-only')return null;
    if(selection?.ambiguous&&!manual)return null;
    const label=selection?.selectedModel;
    const model=manual?chatModel:(label??lastPicker?.model??lastModel??settings?.fallbackModel??PROFILE_DEFAULTS.fallbackModel);
    if(!validVersionedModel(model))return null;
    const key=CALIBRATED_MODELS.includes(model)?(model.endsWith('-astra')?'astraEffort':'solEffort'):null;
    const matchesLabel=label==='latest'||label===model||MODEL_FAMILIES.includes(label)&&model.endsWith('-'+label);
    const observedEffort=selection?.ambiguous||(manual&&label&&!matchesLabel)?null:selection?.selectedEffort;
    const chosenEffort=STUDY_EFFORTS.includes(chatEffort);
    if(selection?.selectedModel===model&&!chosenEffort&&selection.pickerSource==='unsupported-effort'){
      return {model,effort:null,modelAssumed:false,effortAssumed:false,...(manual?{manual:true}:{})};
    }
    const savedEffort=!selection?.ambiguous&&lastPicker?.model===model?lastPicker.effort:null;
    const effort=chosenEffort?chatEffort:(observedEffort??savedEffort??(key?(settings?.[key]??PROFILE_DEFAULTS[key]):null));
    return {model,effort,modelAssumed:!manual&&!label,effortAssumed:!chosenEffort&&!observedEffort,
      ...(!manual&&!label&&lastPicker?{modelFromSaved:true}:{}),
      ...(!chosenEffort&&!observedEffort&&savedEffort?{effortFromSaved:true}:{}),...(manual?{manual:true}:{})};
  }
  // Endpoints are published coding examples, not population quantiles.
  const CODING_EXAMPLES={
    'gpt-6.2-sol':{medium:[340,1180],high:[890,4971],'extra-high':[2783,7844],max:[8792,18878]},
    'gpt-6.2-astra':{medium:[150,150],high:[710,710]}
  };
  // Weighted output per benchmark task includes BOTH answer and reasoning.
  const OUTPUT_PRIORS={
    'gpt-6.2-sol':[5980,13651,20160,24323,40360],
    'gpt-6.2-astra':[5216,13165,17828,22238,41029]
  };
  function outputPrior(profile){return OUTPUT_PRIORS[profile?.model]?.[EFFORTS.indexOf(profile?.effort)];}
  function codingExamples(profile){
    return profile&&CODING_EXAMPLES[profile.model]?.[profile.effort];
  }
  function handoffCue(progress,settings,turns,samples,ledger,pairs,forecast,visibleOnly=false){
    if(progress.status!=='monitoring')return '';
    const consecutive=rows=>rows?.length===3&&rows.every((r,i)=>r[0]===turns-2+i);
    const timed=consecutive(samples)&&samples.every(validWait);
    const s=sanitizeSettings(settings);
    const waits=timed?samples.filter(row=>row[1]>=60).length:0;
    const matched=consecutive(pairs)&&pairs.every(row=>validPair(row)&&row[2]);
    if(matched||timed){
      const ids=matched?pairs.map(row=>row.slice(1,3)):samples.map(row=>row.slice(2));
      const rows=ids.map(pair=>pair.map(id=>ledger?.find(row=>row[0]===id)));
      if(rows.every(([user,answer])=>user&&answer)){
        const median=values=>values.sort((a,b)=>a-b)[1];
        const reaches=size=>progress.textPercent+200*size/s.tokenBudget>=s.warnPercent;
        const visible=rows.map(([user,answer])=>user[1]+answer[1]);
        if(reaches(median([...visible])))return 'Two more exchanges of recent typical size would reach your token warning.';
        if(visibleOnly)return '';
        const typical=median(rows.map(([,answer],i)=>visible[i]+timingTokens([answer])));
        if(reaches(typical))return 'Two more exchanges like the last three, including estimated reasoning, would reach your token warning.';
        const profile=forecast?.profile;
        const examples=codingExamples(profile);
        const coding=matched&&ids.filter((pair,i)=>pairs[i][3]!=='tool'&&pair.some(id=>forecast?.codeIds?.has(id))).length>=2;
        const nextPrior=outputPrior(profile);
        if(coding&&nextPrior&&forecast.sendProfiles){
          const projected=rows.map(([user,answer],i)=>{
            const priorProfile=forecast.sendProfiles.get(ids[i][1]);
            const prior=outputPrior(priorProfile);
            const modelSource=answer[4]||'';
            const timedModel=modelSource.endsWith('-astra62')?'gpt-6.2-astra':modelSource.endsWith('-sol62')?'gpt-6.2-sol':null;
            if(!prior||timedModel!==priorProfile.model||priorProfile.modelAssumed||priorProfile.effortAssumed||!validTimedRow(answer)||
               pairs[i][3]==='tool'||!ids[i].some(id=>forecast.codeIds.has(id)))return null;
            return user[1]+(answer[1]+timingTokens([answer]))*nextPrior/prior;
          });
          if(projected.every(Number.isFinite)&&reaches(median(projected))){
            return 'Two more coding exchanges at the upcoming model and effort could reach your warning, using benchmark output ratios.';
          }
        }
        if(coding&&examples&&reaches(median(visible)+examples[1])){
          const model=profile.model==='gpt-6.2-sol'?'Sol':'Astra';
          const source=profile.modelAssumed||profile.effortAssumed?' (inferred profile)':'';
          return 'Two more coding exchanges could reach your token warning at '+model+' '+profile.effort+source+'. Based on a published coding example.';
        }
      }
    }
    if(!visibleOnly&&waits>=2&&progress.rawPercent>=s.warnPercent*4/7){
      return waits+' of the last 3 replies took at least a minute to appear.';
    }
    return '';
  }
  // Predict timer seconds from first-reply latency only when the previous three
  // clean waits have matching timers and the offset predicts each omitted turn
  // more accurately than the v0.5.44 fallback. Stored history stays reproducible.
  function adjustedWaitSeconds(waits,entries,seconds){
    if(waits.length!==3)return null;
    const times=waits.map(wait=>wait[1]);
    if(seconds<Math.min(...times)||seconds>Math.max(...times))return null;
    const offsets=[];
    for(const wait of waits){
      const row=entries.get(wait[3]);
      if(!row||!REPORT_SOURCES.includes(row[4])||WORK_SOURCES.includes(row[4])||row[4]==='mixed-tool'||row[3]>wait[1])return null;
      offsets.push(wait[1]-row[3]);
    }
    for(let i=0;i<3;i++){
      const predictedOffset=(offsets[(i+1)%3]+offsets[(i+2)%3])/2;
      const predicted=Math.max(0,times[i]-predictedOffset);
      const fallback=Math.max(0,times[i]-5)/2;
      const observed=times[i]-offsets[i];
      if(Math.abs(predicted-observed)>=Math.abs(fallback-observed))return null;
    }
    const medianOffset=offsets.sort((a,b)=>a-b)[1];
    return Math.max(0,seconds-medianOffset);
  }
  function mergeObservations(record, input, snapshot, timing, pair) {
    const entries = new Map(validLedger(record?.ledger,record?.replyWaits).map(e=>[e[0],e]));
    let capped = !!record?.ledgerCapped;
    for (const row of (Array.isArray(input)?input:[]).slice(0,5000)) {
      if (!row || !/^[a-f0-9]{16}$/.test(row.id) || !Number.isFinite(row.tokens)) continue;
      const tokens = Math.max(0,Math.min(1e7,Math.round(row.tokens)));
      const old = entries.get(row.id);
      if (old) old[1] = Math.max(old[1],tokens);
      else if (entries.size<LEDGER_LIMIT) entries.set(row.id,[row.id,tokens,row.role==='user'?1:0]);
      else capped = true; // Never evict IDs and then re-add them as new messages.
      const entry=entries.get(row.id);
      if(row.role==='assistant'&&entry?.[2]===0&&validProfileKey(row.replyProfile)&&row.replyProfile.split('/')[2]==='reply'){
        if(entry.length===3)entry.push(null,null);
        entry[5]=row.replyProfile;
      }
      if(row.role==='assistant'&&entry?.[2]===0&&validDuration(row.thoughtSeconds)){
        [entry[3],entry[4]]=mergeTimer(entry[3],entry[4],row.thoughtSeconds,row.sol62===true?'reported-sol62':row.reportSource);
      }
    }
    const sum={tokens:0,userTurns:0,messages:entries.size};
    for (const e of entries.values()) { sum.tokens+=e[1]; sum.userTurns+=e[2]; }
    const result={...mergeCounts(mergeCounts(record,snapshot),sum),ledger:[...entries.values()],ledgerCapped:capped};
    const waits=Array.isArray(record?.replyWaits)?record.replyWaits.filter(validWait).slice(-3):[];
    if(!capped&&validWait(timing)&&timing[0]===result.userTurns&&entries.get(timing[2])?.[2]===1&&
       entries.get(timing[3])?.[2]===0&&!waits.some(s=>s[0]===timing[0]||s[2]===timing[2]||s[3]===timing[3])){
      const assistant=entries.get(timing[3]);
      if(!validTimedRow(assistant)){
        const net=adjustedWaitSeconds(waits,entries,timing[1]);
        assistant[3]=net??timing[1];assistant[4]=net===null?'wait':'adjusted-wait';
      }
      waits.push(timing);
    }
    if(waits.length)result.replyWaits=waits.slice(-3);
    const pairs=Array.isArray(record?.replyPairs)?record.replyPairs.slice(-3).filter(validPair):[];
    if(!capped&&validPair(pair)&&pair[0]===result.userTurns&&entries.get(pair[1])?.[2]===1&&
       (pair[2]===null||entries.get(pair[2])?.[2]===0)){
      const prior=pairs.at(-1);
      if(!prior||prior[0]<pair[0])pairs.push(pair);
      else if(prior[0]===pair[0]&&prior[1]===pair[1]){
        // A second tab can observe a reply before the sending tab commits its measured wait.
        const timedMatch=prior[3]==='revisited'&&prior[2]===pair[2]&&pair[3]==='foreground'&&
          validWait(timing)&&timing[0]===pair[0]&&timing[2]===pair[1]&&timing[3]===pair[2];
        if(prior[3]==='open'||timedMatch)pairs[pairs.length-1]=pair;
      }
    }
    const matched=pairs.at(-1);
    if(matched?.[2]&&validProfileKey(matched[5])){
      const answer=entries.get(matched[2]);
      if(answer&&answer[2]===0&&!answer[5]){
        if(answer.length===3)answer.push(null,null);
        answer[5]=matched[5];
      }
    }
    if(pairs.length)result.replyPairs=pairs.slice(-3);
    return result;
  }
  // Research labels describe observable UI selection, never the served model.
  const STUDY_MODELS=Object.freeze([...MODEL_FAMILIES,'auto','latest','instant','thinking','pro']);
  function isVersionLabel(model){return typeof model==='string'&&model===model.trim()&&/^gpt-\d{1,2}(?:\.\d{1,2})?$/.test(model);}
  function validStudyModel(model){return STUDY_MODELS.includes(model)||validVersionedModel(model)||isVersionLabel(model);}
  const STUDY_EFFORTS=Object.freeze(['none','minimal','low','medium','high','extra-high','max','ultra','persistent','instant','standard','extended','light','heavy']);
  const SPEEDS=Object.freeze(['standard','fast','ultrafast']);
  function studyEffortLabel(raw){
    if(typeof raw!=='string'||raw.length>80)return null;
    const label=raw.trim().toLowerCase().replace(/^(?:thinking effort|effort):\s*/, '').replace(/\s+/g,'-');
    return ['xhigh','x-high','extrahigh'].includes(label)?'extra-high':STUDY_EFFORTS.includes(label)?label:null;
  }
  function studyModelLabel(raw){
    if(typeof raw!=='string'||raw.length>80)return null;
    const text=raw.trim().toLowerCase().replace(/^model:\s*/, '').replace(/[‐‑–]/g,'-').replace(/\s+/g,' ');
    const match=text.match(/^(?:gpt[- ]?)?(\d{1,2}(?:\.\d{1,2})?(?:[- ](?:astra|sol|terra|luna|thinking|pro|instant))?|astra|sol|terra|luna|auto|latest|instant|thinking|pro)(?:(?:,? |\s*·\s*|-)(instant|low|medium|high|extra[ -]high|xhigh|max|ultra|persistent|minimal|none|standard|extended|light|heavy))?$/);
    if(!match)return null;
    let model=(/^\d/.test(match[1])?'gpt-':'')+match[1].replace(/ /g,'-');
    model=modelIdentity(model)?.model??model;
    return validStudyModel(model)?{model,effort:studyEffortLabel(match[2])}:null;
  }
  function resolveModelLabels(labels){
    const versions=new Set(labels.filter(isVersionLabel));
    const explicit=labels.filter(validVersionedModel);
    for(const model of explicit)versions.add('gpt-'+modelIdentity(model).version);
    if(versions.size!==1)return labels;
    const [version]=versions;
    const variants=labels.filter(label=>label!==version);
    return variants.length?variants.map(label=>MODEL_FAMILIES.includes(label)?version+'-'+label:label):labels;
  }
  // User-authored prompt templates only. Never populated from chat history.
  const SHORTCUTS_KEY='clw_prompt_shortcuts_v1';
  function validShortcutCommand(command){
    return typeof command==='string'&&/^\/[a-z][a-z0-9-]*$/.test(command);
  }
  const DEFAULT_RESUME_PROMPT="Resume from the last verified execution state. Check the goal, available files and the most recent test result. Identify the next unfinished task. Respect existing authorization and safety boundaries. Ask for any missing input before relying on it.";
  function defaultShortcuts(){return [{command:'/resume',prompt:DEFAULT_RESUME_PROMPT}];}
  function validateShortcuts(input){
    if(!Array.isArray(input))throw new Error('Expected a list of prompt shortcuts.');
    const names=new Set();
    return input.map(row=>{
      if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).sort().join(',')!=='command,prompt')throw new Error('Invalid shortcut entry.');
      const {command,prompt}=row;
      if(!validShortcutCommand(command)||names.has(command))throw new Error('Use a unique command like /resume. Start with a lowercase letter after the slash and use lowercase letters, numbers or hyphens.');
      if(typeof prompt!=='string'||!prompt.trim()||prompt===command||/\r/.test(prompt))throw new Error('Enter prompt text different from the command, using LF line endings.');
      names.add(command);return {command,prompt};
    });
  }
  function compareCommands(a,b){
    if(a===b)return 0;
    if(!a)return 1;
    if(!b)return -1;
    return a<b?-1:1;
  }
  function readShortcuts(value){return value===undefined?defaultShortcuts():validateShortcuts(value);}
  const api=Object.freeze({sessionFor,threadLabel,budgetFor,pickerFor,SPEEDS,modelIdentity,MODEL_FAMILIES,SHORTCUTS_KEY,validShortcutCommand,compareCommands,defaultShortcuts,validateShortcuts,readShortcuts,STUDY_EFFORTS,validStudyModel,studyModelLabel,studyEffortLabel,resolveModelLabels,DEFAULTS,PROFILE_DEFAULTS,PROFILE_OPTIONS,CHAT_MODELS,CALIBRATED_MODELS,validVersionedModel,validChatModel,modelLabel,EFFORTS,SESSION_MODES,WORK_DEFAULTS,planningSettings,TOKEN_ESTIMATOR,LEDGER_LIMIT,sanitizeSettings,chatIdFromPath,approximateTokens,readCounts,mergeCounts,computeProgress,profileKey,validProfileKey,timingContribution,validDuration,parseTimer,parseThoughtTime,mergeTimer,validTimedRow,reportSource,validPicker,samePicker,planningProfile,codingExamples,timingEstimate,timingTokens,validWait,validPair,handoffCue,fingerprint,validLedger,mergeObservations});
  root.ChatHandoffMeterCore=api;
  if (typeof module==='object' && module?.exports) module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
