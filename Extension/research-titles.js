/* Read mounted ChatGPT history links only, while local research is enabled.
   Send codes and route IDs to our worker; never store/transmit title text. */
(function(root){
'use strict';
const CONFIG='clw_research_config_v1', CASE_PREFIX='clw_research_case_v1_';
const SIDEBAR='#app-shell-sidebar, #stage-slideover-sidebar, #history, [data-testid="history-sidebar"], nav[aria-label="Chat history"], nav[aria-label="Chat history and navigation"]';
const EXCLUDE='main, article, [data-message-author-role], [data-message-id], [data-turn-id]';
const LIMIT=2048, BATCH=128, INTERVAL=10000;
function codeFromTitle(text){
  if(typeof text!=='string'||text.length>1024)return null;
  // Only the user's terminal, explicit convention. Bare "Degraded" is unknown.
  const m=text.trim().match(/(?:^|[\s:–—-])(?:\(Degraded-([CM])\)|\[Degraded-([CM])\]|Degraded-([CM]))$/i);
  if(!m)return null;
  const code=(m[1]||m[2]||m[3]).toUpperCase();
  if(/\bDegraded-[CM]\b/i.test(text.trim().slice(0,m.index)))return null;
  return code;
}
function collect(doc,C){
  const labels=new Map(), seen=new Set();let inspected=0, limited=false;
  for(const sidebar of doc.querySelectorAll(SIDEBAR)){
    if(sidebar.closest(EXCLUDE))continue;
    for(const a of sidebar.querySelectorAll('a[href]')){
      if(seen.has(a)||a.closest(EXCLUDE))continue;
      if(inspected>=LIMIT){limited=true;break;}
      seen.add(a);inspected++;
      let url;try{url=new URL(a.getAttribute('href'),'https://chatgpt.com');}catch{continue;}
      if(url.origin!=='https://chatgpt.com')continue;
      const id=C.chatIdFromPath(url.pathname);
      if(!id)continue;
      const code=codeFromTitle(a.textContent);
      // Conflicting mounted copies are not authoritative. No title strings leave this script.
      if(labels.has(id)&&labels.get(id)!==code)labels.set(id,null);
      else if(!labels.has(id))labels.set(id,code);
    }
    if(limited)break;
  }
  return {labels:[...labels].filter(([,code])=>code).map(([id,code])=>({id,code})).sort((a,b)=>a.id.localeCompare(b.id)),inspected,limited};
}
function start(doc,chrome,C,clock=root){
  let enabled=false, revision=0, signature=null, busy=false, timer=null, generation=0;
  function invalidate(){signature=null;generation++;}
  async function scan(){
    if(!enabled||busy||doc.hidden)return;
    busy=true;const before=generation;
    try{
      const found=collect(doc,C),next=JSON.stringify(found);
      if(next===signature)return;
      // The worker independently validates the sender and each code/ID. Only
      // existing research cases can be updated; no historic samples are invented.
      for(let offset=0;offset<Math.max(1,found.labels.length);offset+=BATCH){
        if(!enabled||before!==generation)return;
        const result=await chrome.runtime.sendMessage({type:'research-title-sync',labels:found.labels.slice(offset,offset+BATCH),
          inspected:found.inspected,limited:found.limited});
        if(!result?.ok)return;
      }
      if(before===generation)signature=next;
    }catch{/* Disconnected extension or storage failure: retry when visible; never affect the meter. */}
    finally{busy=false;}
  }
  function configure(value){
    enabled=value?.enabled===true;invalidate();
    if(timer!==null){clock.clearInterval(timer);timer=null;}
    if(enabled){timer=clock.setInterval(scan,INTERVAL);scan();}
  }
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area!=='local')return;
    if(Object.hasOwn(changes,CONFIG)){revision++;configure(changes[CONFIG].newValue);}
    // Retry an already-visible title when its research case is first created,
    // reset or replaced; ordinary streamed/turn samples don't invalidate the cache.
    if(Object.entries(changes).some(([key,v])=>key.startsWith(CASE_PREFIX)&&
      v.oldValue?.caseId!==v.newValue?.caseId))invalidate();
  });
  doc.addEventListener('visibilitychange',()=>{if(!doc.hidden)scan();});
  const initial=revision;
  chrome.storage.local.get(CONFIG).then(v=>{if(revision===initial)configure(v[CONFIG]);}).catch(()=>{});
  return {scan};
}
const api={codeFromTitle,collect,start,SIDEBAR,EXCLUDE,LIMIT,BATCH};
if(typeof module==='object'&&module.exports)module.exports=api;
else if(root.ChatHandoffMeterCore&&typeof chrome!=='undefined')start(document,chrome,root.ChatHandoffMeterCore);
})(typeof globalThis!=='undefined'?globalThis:this);
