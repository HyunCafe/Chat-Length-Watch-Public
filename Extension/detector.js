/* DOM-only adapters. No page globals, network, transcript storage, or role guessing by order.
   Modern ChatGPT search-unit keys may be window-relative; never persist fallback-turn-N as an ID. */
(function(root){
  'use strict';
  const ROLE_SELECTOR='[data-message-author-role],[data-author],[data-role],[data-turn],[data-message-role]';
  const UNIT_SELECTOR='[data-content-search-unit-key],[data-chatgpt-search-unit-key]';
  const BUBBLE_SELECTOR='[data-user-message-bubble="true"]';
  const TURN_SELECTOR='[data-testid^="conversation-turn"],article[data-turn-id],[aria-label="Conversation"] li,[aria-label="Chat history"] li';
  const MARKER_SELECTOR=[ROLE_SELECTOR,UNIT_SELECTOR,BUBBLE_SELECTOR,TURN_SELECTOR,'[data-turn-key]','[data-chatgpt-search-message-ids]'].join(',');
  const CONVERSATION='[aria-label="Conversation"],[aria-label="Chat history"],[data-testid^="conversation-turn"],article[data-turn-id],[data-turn-key],[data-app-action-timeline-scroll]';
  const EXCLUDE='nav,aside,form,[contenteditable="true"],textarea,pre,code,[data-chm-host]';
  function roleOf(n){
    for(const a of ['data-message-author-role','data-author','data-role','data-turn','data-message-role']){
      const v=n.getAttribute(a);
      if(['user','assistant','tool'].includes(v)) return v;
    }
    for(const a of ['data-chatgpt-search-unit-key','data-content-search-unit-key']){
      const v=n.getAttribute(a);
      const role=typeof v==='string'&&v.match(/:(user|assistant|tool)$/i);
      if(role)return role[1].toLowerCase();
    }
    if(n.getAttribute('data-user-message-bubble')==='true')return 'user';
    return null;
  }
  function singleMessageId(value){
    if(typeof value!=='string'||value.length>1200)return null;
    // The current ChatGPT markup sometimes repeats the same message ID twice.
    const ids=value.trim().split(/[\s,]+/).filter(Boolean);
    if(!ids.length||ids.length>20||new Set(ids).size!==1)return null;
    const id=ids[0];
    return id.length<=200&&!/^fallback-turn-/i.test(id)?id:null;
  }
  function durableTurn(value){
    if(typeof value!=='string'||value.length>200||/^fallback-turn-/i.test(value))return null;
    // Turn keys are stable when opaque message IDs, but not window-relative positions.
    return /^[a-z0-9-]{8,128}$/i.test(value)?value:null;
  }
  function stableId(n){
    // Prefer message IDs over shared turn IDs. A turn may contain user + assistant units.
    const carrier=n.closest('[data-message-id]');
    const descendants=new Set([...n.querySelectorAll('[data-message-id]')].map(e=>e.getAttribute('data-message-id')).filter(Boolean));
    // A grouped unit is not its first descendant message. Never assign all
    // grouped text to one ID: revisiting another grouping would inflate it.
    const own=carrier?.getAttribute('data-message-id');
    if(descendants.size>1||(own&&[...descendants].some(id=>id!==own)))return null;
    const msg=own||[...descendants][0];
    if(msg&&msg.length<=200&&!/^fallback-turn-/i.test(msg))return 'm:'+msg;
    const searchMarker='[data-chatgpt-search-message-ids]';
    let searchId=null;
    for(const e of [n.closest(searchMarker),...n.querySelectorAll(searchMarker)]){
      const raw=e?.getAttribute('data-chatgpt-search-message-ids');
      if(!raw?.trim())continue;
      const id=singleMessageId(raw);
      if(!id||(searchId&&id!==searchId))return null;
      searchId=id;
    }
    if(searchId)return 'm:'+searchId;
    const turn=n.closest('[data-turn-id]')?.getAttribute('data-turn-id');
    if(turn&&turn.length<=200&&!/^fallback-turn-/i.test(turn))return 't:'+turn;
    const modern=durableTurn(n.closest('[data-turn-key]')?.getAttribute('data-turn-key'));
    if(modern)return 't:'+modern;
    const id=n.id;
    return /^[a-f0-9]{8}-[a-f0-9-]{27,}$/i.test(id||'')?'m:'+id:null;
  }
  // Per-scan visibility memoization avoids recomputing the same ancestor styles
  // for every message in a long, shared transcript. The cache is deliberately
  // scoped to one collect(): class, hidden, and display changes must be seen
  // on the next observation, not retained across scans.
  function hidden(n,visibility,allowPresentation=false){
    const path=[];
    let current=n;
    while(current&&!visibility.has(current)){
      path.push(current);
      if(current===document.documentElement)break;
      current=current.parentElement;
    }
    let invisible=current&&visibility.has(current)?visibility.get(current):false;
    while(path.length){
      const e=path.pop();
      if(!invisible){
        if(e.matches('[hidden],[aria-hidden="true"],dialog:not([open])')||(!allowPresentation&&e.matches('[role="presentation"]'))){
          invisible=true;
        }else if(e!==document.documentElement){
          const s=getComputedStyle(e);
          invisible=s.display==='none'||s.visibility==='hidden'||s.visibility==='collapse'||s.contentVisibility==='hidden';
        }
      }
      visibility.set(e,invisible);
    }
    return invisible;
  }
  function collect(){
    const stats={alternativeGroups:0,roleCandidates:0,turnCandidates:0,modernUnits:0,userBubbles:0,hidden:0,semantic:0,
      mainRegions:document.querySelectorAll('main').length,
      conversationRegions:document.querySelectorAll('[aria-label="Conversation"],[aria-label="Chat history"]').length,
      articles:document.querySelectorAll('article').length,
      turnMarkers:document.querySelectorAll('[data-turn-id]').length,
      messageMarkers:document.querySelectorAll('[data-message-id]').length,
      modernTurnMarkers:document.querySelectorAll('[data-turn-key]').length,
      contentUnitMarkers:document.querySelectorAll('[data-content-search-unit-key]').length,
      searchUnitMarkers:document.querySelectorAll('[data-chatgpt-search-unit-key]').length,
      searchMessageIdMarkers:document.querySelectorAll('[data-chatgpt-search-message-ids]').length,
      userBubbleMarkers:document.querySelectorAll(BUBBLE_SELECTOR).length};
    const candidates=[],seen=new Set();
    function propose(node,role,source,priority){
      if(!role||seen.has(node)||node.closest(EXCLUDE))return;
      seen.add(node);
      candidates.push({node,role,source,priority});
    }
    for(const node of document.querySelectorAll(ROLE_SELECTOR)){
      const role=roleOf(node);
      if(!role||(!node.hasAttribute('data-message-author-role')&&!node.hasAttribute('data-message-role')&&!node.closest(CONVERSATION)))continue;
      stats.roleCandidates++;propose(node,role,'role',80);
    }
    for(const node of document.querySelectorAll(UNIT_SELECTOR)){
      const role=roleOf(node);if(!role)continue;
      if(!node.closest('main,[data-turn-key],[data-app-action-timeline-scroll]'))continue;
      stats.modernUnits++;
      const prioritized=node.hasAttribute('data-chatgpt-search-message-ids')?95:node.hasAttribute('data-chatgpt-search-unit-key')?90:75;
      propose(node,role,'unit',prioritized);
    }
    for(const node of document.querySelectorAll(BUBBLE_SELECTOR)){
      // A bare bubble needs an actual conversation/turn ancestor to exclude UI previews.
      if(!node.closest('[data-turn-key],[data-content-search-unit-key],[data-chatgpt-search-unit-key],main'))continue;
      stats.userBubbles++;propose(node,'user','bubble',100);
    }
    for(const node of document.querySelectorAll(TURN_SELECTOR)){
      if(node.closest(EXCLUDE))continue;
      stats.turnCandidates++;
      const h=node.querySelector('h5,h6,[data-testid="speaker-label"],.sr-only');
      const label=(node.getAttribute('aria-label')||h?.textContent||'').trim();
      const role=/^(you said|you|user|나의 말)\s*:?$/i.test(label)?'user':/^(chatgpt said|chatgpt|assistant|chatgpt의 말)\s*:?$/i.test(label)?'assistant':null;
      if(role){propose(node,role,'speaker',10);stats.semantic++;}
    }
    candidates.sort((a,b)=>b.priority-a.priority);
    const rows=[],accepted=new Set(),covered=new Set(),visibility=new WeakMap();
    for(const item of candidates){
      const {node}=item;
      if(hidden(node,visibility)){stats.hidden++;continue;}
      if(covered.has(node))continue; // A more specific descendant was already accepted.
      let overlaps=false;
      for(let p=node.parentElement;p;p=p.parentElement){if(accepted.has(p)){overlaps=true;break;}}
      if(overlaps)continue;
      const id=stableId(node);
      // A role wrapper can include both a visible reply and a hidden sibling.
      // Its textContent includes both. Prefer the separately marked children
      // when they have distinct IDs. Never discard a prior ledger entry.
      if(!id){
        const children=[...node.querySelectorAll('[data-message-id]')].filter(child=>
          seen.has(child)&&roleOf(child)===item.role);
        if(children.length>1&&new Set(children.map(child=>child.getAttribute('data-message-id'))).size>1&&
           children.some(child=>hidden(child,visibility))){
          stats.alternativeGroups++;
          continue;
        }
      }
      rows.push({node,role:item.role,id,source:item.source});
      accepted.add(node);
      for(let p=node;p;p=p.parentElement)covered.add(p);
    }
    // A single turn key can wrap several content units of the same role.
    // Treating each as the same durable message would silently keep only the
    // largest unit and produce a misleading healthy-looking reading.
    const sharedTurns=new Map();
    for(const row of rows){
      if(!row.id?.startsWith('t:'))continue;
      const key=row.role+':'+row.id;
      sharedTurns.set(key,(sharedTurns.get(key)||0)+1);
    }
    let ambiguousTurnUnits=0;
    for(const row of rows){
      if(row.id?.startsWith('t:')&&sharedTurns.get(row.role+':'+row.id)>1){
        row.id=null;
        ambiguousTurnUnits++;
      }
    }
    stats.ambiguousTurnUnits=ambiguousTurnUnits;
    return {rows,stats};
  }
  const api=Object.freeze({collect,stableId,roleOf,hidden,EXCLUDE,CONVERSATION,ROLE_SELECTOR,UNIT_SELECTOR,BUBBLE_SELECTOR,TURN_SELECTOR,MARKER_SELECTOR});
  root.ChatHandoffMeterDetector=api;
})(globalThis);
