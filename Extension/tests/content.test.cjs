'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const C=require('../core.js'),{Node,message}=require('./dom.cjs');
function harness(initial=[message('first')],initialPath='/c/aaaaaaaa',bootFailure=false,studyEnabled=false,serviceWorker=null){
 const body=new Node('body'),html=new Node('html'),main=new Node('main');html.append(body);body.append(main);main.append(...initial);
 const timers=new Map(),events={},requests=[],deferred=[];let serial=0,now=100000,observer,changed,fail=bootFailure,delayGet=false,failMerge=false;
 const data={epoch:'one',settings:C.sanitizeSettings(),chats:{},storageInfo:null};
 const document={body,documentElement:html,hidden:false,activeElement:null,createElement:t=>new Node(t),querySelector:s=>body.querySelector(s),querySelectorAll:s=>body.querySelectorAll(s),addEventListener:(k,f)=>{const earlier=events[k];events[k]=earlier?event=>{earlier(event);f(event);}:f;}};
 const location={pathname:initialPath},window={addEventListener:(k,f)=>events[k]=f,removeEventListener:(k,f)=>{if(events[k]===f)delete events[k];},navigation:{addEventListener:(k,f)=>events['navigation:'+k]=f}};window.top=window;
 const send=async m=>{
  requests.push(structuredClone(m));if(fail||(failMerge&&m.type==='merge'))throw Error('unavailable');
  if(serviceWorker)return serviceWorker.send(m);
  if(m.type==='merge'){
   const previous=data.chats[m.id]||{};
   if(m.epoch===data.epoch&&(m.revision||'')===(previous.revision||''))data.chats[m.id]={...previous,...C.mergeObservations(previous,m.observations,m.snapshot,m.replyTiming,m.replyPair),updatedAt:now};
   else return {ok:true,stale:true,epoch:data.epoch,settings:data.settings,record:structuredClone(data.chats[m.id]||{}),storageInfo:structuredClone(data.storageInfo)};
  }
  if(m.type==='chat-manual'||m.type==='chat-auto'){
   const record=data.chats[m.id]??={};
   if(m.type==='chat-manual')Object.assign(record,{chatModel:m.model,chatEffort:m.effort,...(!m.labelsOnly?{sessionMode:m.session}:{})});
   else {delete record.chatModel;delete record.chatEffort;if(!m.labelsOnly)delete record.sessionMode;}
  }
  if(m.type==='settings')data.settings=C.sanitizeSettings({...data.settings,...m.patch});
  if(m.type==='reset')data.chats[m.id]={revision:'reset'+serial++,updatedAt:now};
  if(m.type==='clear'){data.epoch+='x';data.chats={};}
  const r={ok:true,research:{enabled:studyEnabled},epoch:data.epoch,settings:structuredClone(data.settings),record:structuredClone(data.chats[m.id]||{}),storageInfo:structuredClone(data.storageInfo)};
  if(m.type==='get'&&delayGet)return new Promise(resolve=>deferred.push(()=>resolve(r)));
  return r;
 };
 let ledgerReads=0;
 const instrumentedCore={...C,validLedger(input){ledgerReads++;return C.validLedger(input);}};
 const context=vm.createContext({window,document,location,innerWidth:1280,innerHeight:900,ChatHandoffMeterCore:instrumentedCore,confirm:()=>true,
 navigator:{clipboard:{writeText:async()=>{throw Error('clipboard denied');}}},performance:{now:()=>now},Date:class extends Date{constructor(v){super(v??now);}static now(){return now;}},
 getComputedStyle:n=>({opacity:n.style.opacity||'1',display:n.style.display||'block',visibility:n.style.visibility||'visible',contentVisibility:n.style.contentVisibility||'visible'}),
 chrome:{runtime:{getManifest:()=>({version:'9.8.7'}),sendMessage:send},storage:{local:{get:async()=>({})},onChanged:{addListener:f=>{const prior=changed;changed=(...args)=>{prior?.(...args);f(...args);};}}}},
 MutationObserver:class{constructor(f){observer=this;this.fn=f;}observe(node,options){this.connected=true;this.options=options;}disconnect(){this.connected=false;}},
 setTimeout:(fn,ms)=>{timers.set(++serial,{fn,at:now+ms});return serial;},clearTimeout:id=>timers.delete(id),setInterval:(fn,ms)=>{events.interval=fn;return 0;}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../detector.js'),'utf8'),context);vm.runInContext(fs.readFileSync(path.join(__dirname,'../backfill.js'),'utf8'),context);for(const file of ['organizer.js','shortcuts.js','content.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),context);
 async function flush(){for(let i=0;i<(serviceWorker?150:30);i++)await Promise.resolve();}
 async function tick(ms=2000){const end=now+ms;await flush();let guard=0;for(;;){const p=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];if(!p||p[1].at>end)break;if(++guard>500)throw Error('timer loop');const[id,t]=p;now=t.at;timers.delete(id);t.fn();await flush();}now=end;await flush();}
 const mutate=(target=main)=>observer.connected&&observer.fn([{target,type:'childList',addedNodes:[],removedNodes:[]}]);
 const ui=()=>body.querySelector('.chm-overlay')?.shadow;
 return {body,main,document,location,requests,send,events,tick,mutate,data,deferred,context,ui,
 button:label=>ui()?.querySelectorAll('button').find(n=>n.textContent===label),
 get ledgerReads(){return ledgerReads;},get observer(){return observer;},set fail(v){fail=v;},set failMerge(v){failMerge=v;},set delayGet(v){delayGet=v;},
 change(key,value){changed({[key]:{newValue:structuredClone(value)}},'local');}};
}
test('resume shortcut expands only the exact focused ChatGPT draft and never submits',async()=>{
 const h=harness(),editor={id:'prompt-textarea',tagName:'TEXTAREA',value:'/resume',selectionStart:7,selectionEnd:7,selectionDirection:'none',setSelectionRange(start,end,direction){this.selectionStart=start;this.selectionEnd=end;this.selectionDirection=direction;}};
 let writes=0,prevented=0,stopped=0;
 await h.tick();h.document.activeElement=editor;
 h.document.execCommand=(name,ui,text)=>{assert.equal(name,'insertText');assert.equal(ui,false);assert.equal(editor.selectionStart,0);assert.equal(editor.selectionEnd,7);writes++;editor.value=text;return true;};
 const event=(extra={})=>({isTrusted:true,key:'Tab',target:editor,preventDefault(){prevented++;},stopImmediatePropagation(){stopped++;},...extra});
 for(const extra of [{isTrusted:false},{key:'Enter'},{shiftKey:true},{ctrlKey:true},{altKey:true},{metaKey:true},{isComposing:true},{repeat:true},{defaultPrevented:true},{target:{}}])h.events.keydown(event(extra));
 editor.value='Explain /resume';h.events.keydown(event());
 editor.value='/resume';editor.id='other-input';h.events.keydown(event());
 editor.id='prompt-textarea';editor.readOnly=true;h.events.keydown(event());editor.readOnly=false;
 assert.equal(writes,0);assert.equal(prevented,0);assert.equal(stopped,0);
 h.events.keydown(event());
 assert.match(editor.value,/^Resume from the last verified execution state\./);
 assert.match(editor.value,/Respect existing authorization and safety boundaries/);
 assert.equal(writes,1);assert.equal(prevented,1);assert.equal(stopped,1);
});
test('failed resume insertion preserves the draft and normal Tab behavior',async()=>{
 const h=harness(),editor={id:'prompt-textarea',tagName:'TEXTAREA',value:'/resume',selectionStart:2,selectionEnd:4,selectionDirection:'forward',setSelectionRange(start,end,direction){this.selectionStart=start;this.selectionEnd=end;this.selectionDirection=direction;}};
 await h.tick();h.document.activeElement=editor;h.document.execCommand=()=>false;
 h.events.keydown({isTrusted:true,key:'Tab',target:editor,preventDefault(){assert.fail('Tab blocked on failure');},stopImmediatePropagation(){assert.fail('Tab swallowed on failure');}});
 assert.equal(editor.value,'/resume');assert.equal(editor.selectionStart,2);assert.equal(editor.selectionEnd,4);assert.equal(editor.selectionDirection,'forward');
});
test('ID-less ProseMirror composer expands; ambiguous and transcript editors do not',async()=>{
 const h=harness(),selector='div.ProseMirror[role="textbox"][contenteditable="true"]';
 const node={},range={cloneRange(){return this;},selectNodeContents(){}};
 const selection={rangeCount:1,anchorNode:node,focusNode:node,getRangeAt:()=>range,removeAllRanges(){},addRange(){}};
 let ambiguous=false,excluded=false,writes=0,prevented=0,extraEditors=[];
 const editor={id:'',tagName:'DIV',isContentEditable:true,innerText:'/resume',matches:s=>s===selector,style:{},getClientRects:()=>[{}],closest:()=>excluded?{}:null,contains:n=>n===node};
 await h.tick();h.document.activeElement=editor;h.document.querySelectorAll=s=>s.split(',').includes(selector)?(ambiguous?[editor,{...editor}]:[editor,...extraEditors]):[];
 h.document.getSelection=()=>selection;h.document.createRange=()=>range;
 h.document.execCommand=(cmd,ui,text)=>{assert.equal(cmd,'insertText');writes++;editor.innerText=text;return true;};
 const event=()=>({isTrusted:true,key:'Tab',target:editor,preventDefault(){prevented++;},stopImmediatePropagation(){}});
 ambiguous=true;h.events.keydown(event());ambiguous=false;excluded=true;h.events.keydown(event());excluded=false;
 assert.equal(writes,0);assert.equal(prevented,0);assert.equal(editor.innerText,'/resume');
 extraEditors=[{...editor,getClientRects:()=>[]},{...editor,closest:()=>({})}];
 h.events.keydown(event());assert.equal(writes,1);assert.equal(prevented,1);assert.match(editor.innerText,/^Resume from the last verified execution state/);
});
test('shortcuts recognize an ID-less ProseMirror combobox only in a form, with ambiguity still fail-closed',async()=>{
 const h=harness(), textbox='div.ProseMirror[role="textbox"][contenteditable="true"]', combo='div.ProseMirror[role="combobox"][contenteditable="true"]';
 const node={}, form={}, range={cloneRange(){return this;},selectNodeContents(target){assert.equal(target,editor);}};
 const selection={rangeCount:1,anchorNode:node,focusNode:node,getRangeAt:()=>range,removeAllRanges(){},addRange(){}};
 let inForm=false, excluded=false, secondEditor=false, writes=0, prevented=0;
 const editor={id:'',tagName:'DIV',isContentEditable:true,innerText:'/clarify',style:{},matches:s=>s.split(',').includes(combo),closest:s=>s==='form'?(inForm?form:null):(excluded?{}:null),getClientRects:()=>[{}],getBoundingClientRect:()=>({left:10,top:140,bottom:180}),contains:n=>n===node};
 const other={...editor,matches:s=>s.split(',').includes(textbox),closest:()=>null};
 const query=h.document.querySelectorAll;
 h.document.querySelectorAll=s=>s.split(',').includes(combo)?(secondEditor?[editor,other]:[editor]):query(s);
 h.document.getSelection=()=>selection;h.document.createRange=()=>range;
 h.document.execCommand=(cmd,ui,text)=>{assert.equal(cmd,'insertText');assert.equal(ui,false);writes++;editor.innerText=text;return true;};
 await h.tick();h.change(C.SHORTCUTS_KEY,[{command:'/clarify',prompt:'Reviewed chat prompt'}]);h.document.activeElement=editor;
 const event=()=>({isTrusted:true,key:'Tab',target:editor,preventDefault(){prevented++;},stopImmediatePropagation(){}});
 const hint=()=>h.body.querySelector('[data-chm-host="shortcuts"]');
 h.events.input({target:editor});h.events.keydown(event());assert.equal(hint(),null);
 inForm=true;excluded=true;h.events.input({target:editor});h.events.keydown(event());assert.equal(hint(),null);
 excluded=false;secondEditor=true;h.events.input({target:editor});h.events.keydown(event());assert.equal(hint(),null);
 assert.equal(writes,0);assert.equal(prevented,0);
 secondEditor=false;
 editor.innerText='/clarif';h.events.input({target:editor});assert.match(hint()?.shadow?.textContent??'',/Tab to expand/);
 editor.innerText='/clarify';h.events.keydown(event());assert.equal(editor.innerText,'Reviewed chat prompt');
 assert.equal(writes,1);assert.equal(prevented,1);assert.equal(hint(),null);
});
test('shortcut edits and removals apply to open tabs without reloading',async()=>{
 const h=harness();await h.tick();
 const editor={id:'prompt-textarea',tagName:'TEXTAREA',value:'/review',selectionStart:7,selectionEnd:7,selectionDirection:'none',setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end;}};
 h.document.activeElement=editor;let writes=0;
 h.document.execCommand=(name,ui,text)=>{writes++;editor.value=text;return true;};
 const event=()=>({isTrusted:true,key:'Tab',target:editor,preventDefault(){},stopImmediatePropagation(){}});
 const key=C.SHORTCUTS_KEY;
 h.events.keydown(event());assert.equal(writes,0);
 h.change(key,[{command:'/review',prompt:'Inspect the actual evidence.\nReport gaps.'}]);
 h.events.keydown(event());assert.equal(editor.value,'Inspect the actual evidence.\nReport gaps.');
 h.change(key,[{command:'/review',prompt:'Revised prompt.'}]);editor.value='/review';h.events.keydown(event());assert.equal(editor.value,'Revised prompt.');
 h.change(key,[]);editor.value='/review';h.events.keydown(event());assert.equal(editor.value,'/review');
 editor.value='/resume';h.events.keydown(event());assert.equal(editor.value,'/resume');assert.equal(writes,2);
});
test('unmodified content script reads and caches numeric estimates; streaming invalidates cache',async()=>{
 const n=message('one'),h=harness([n]);await h.tick();assert.equal(h.data.chats.aaaaaaaa.tokens,100);const reads=n.reads;
 h.mutate(new Node('nav'));await h.tick();assert.equal(n.reads,reads);
 n.textContent='x'.repeat(800);h.mutate(n);await h.tick();assert.equal(h.data.chats.aaaaaaaa.tokens,200);
});
test('display:contents, outside-main and tool roles are accepted; sidebar/hidden/composer excluded',async()=>{
 const n=message('contents');n.style.display='contents';assert.equal(n.getClientRects().length,0);
 const h=harness([n]);const tool=message('tool','t'.repeat(800),'tool');h.body.append(tool);
 const aside=new Node('aside');aside.append(message('sidebar'));h.body.append(aside);
 const hidden=message('hidden');hidden.style.visibility='hidden';h.main.append(hidden);
 const form=new Node('form');form.append(message('composer'));h.body.append(form);
 await h.tick();assert.equal(h.data.chats.aaaaaaaa.tokens,300);assert.equal(h.data.chats.aaaaaaaa.messages,2);
});
test('semantic turn fallback uses speaker labels and durable turn IDs; no alternating-role guesses',async()=>{
 const h=harness([]),ol=new Node('ol');ol.setAttribute('aria-label','Conversation');h.main.append(ol);
 for(const [label,id]of [['You said:','u'],['ChatGPT said:','a'],['unlabeled','none']]){const li=new Node('li'),head=new Node('h5');head.textContent=label;li.setAttribute('data-turn-id',id);li.append(head);ol.append(li);}
 await h.tick();assert.equal(h.data.chats.aaaaaaaa.messages,2);assert.equal(h.data.chats.aaaaaaaa.userTurns,1);
});
test('missing selectors shows unknown coverage and no zero-valued healthy bar',async()=>{
 const h=harness([]);h.main.textContent='Populated but unsupported transcript';await h.tick();assert.match(h.ui().textContent,/No readable messages detected/);assert.match(h.ui().textContent,/Text —/);assert.match(h.ui().querySelector('.bar').className,/unknown/);assert.equal(h.ui().querySelector('.bar').hasAttribute('aria-valuenow'),false);
});
test('ChatGPT failed-load page is identified without treating it as a tracking failure',async()=>{
 const h=harness([]);h.main.textContent='Could not load this ChatGPT conversation Try again';await h.tick();
 assert.match(h.ui().textContent,/ChatGPT could not load this conversation/);
 assert.match(h.ui().textContent,/no reading yet/);
 assert.equal(h.button('Scan older history').disabled,true);
 assert.match(h.ui().querySelector('pre').textContent,/"chatPageLoadFailed": true/);
 assert.equal(h.data.chats.aaaaaaaa?.tokens||0,0);
});
test('failed-load page retains saved observations and resumes when a chat mounts',async()=>{
 const h=harness([message('durable')]);await h.tick();
 const old=h.data.chats.aaaaaaaa.tokens;assert.equal(old,100);
 h.main.textContent='Could not load this ChatGPT conversation Try again';h.mutate();await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.tokens,old);
 assert.match(h.ui().textContent,/saved reading retained/);
 assert.match(h.ui().textContent,/Saved 1%/);
 assert.equal(h.button('Scan older history').disabled,true);
 h.main.textContent='';h.main.append(message('durable'));h.mutate();await h.tick();
 assert.doesNotMatch(h.ui().textContent,/ChatGPT could not load this conversation/);
 assert.equal(h.button('Scan older history').disabled,false);
 assert.equal(h.data.chats.aaaaaaaa.tokens,old);
});
test('asynchronously inserted and removed ChatGPT load-error notices update the panel',async()=>{
 const h=harness([]);await h.tick();
 const wrapper=new Node('div');h.main.append(wrapper);const error=new Node('div');error.textContent='Could not load this ChatGPT conversation';wrapper.append(error);
 h.observer.fn([{type:'childList',target:wrapper,addedNodes:[error],removedNodes:[]}]);
 assert.match(h.ui().textContent,/ChatGPT could not load this conversation/);
 error.remove();h.observer.fn([{type:'childList',target:wrapper,addedNodes:[],removedNodes:[error]}]);
 assert.doesNotMatch(h.ui().textContent,/ChatGPT could not load this conversation/);
});
test('failed navigation after A does not attribute A readings to unavailable B',async()=>{
 const h=harness([message('first')]);await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.tokens,100);
 h.location.pathname='/c/bbbbbbbb';h.main.textContent='Could not load this ChatGPT conversation Try again';h.mutate();await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.tokens,100);
 assert.equal(h.data.chats.bbbbbbbb?.tokens||0,0);
 assert.match(h.ui().textContent,/ChatGPT could not load this conversation/);
 h.location.pathname='/c/aaaaaaaa';h.main.textContent='';h.main.append(message('first'));h.mutate();await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.tokens,100);
 assert.doesNotMatch(h.ui().textContent,/ChatGPT could not load this conversation/);
});
test('load error detection is bounded even for a large unsupported transcript',async()=>{
 const h=harness([]);for(let i=0;i<900;i++){
  const node=new Node('span');node.textContent='non-chat content '+i;h.main.append(node);
 }
 await h.tick();const reads=h.main.reads;
 await h.button('Details').fire('click');
 assert.equal(h.main.reads,reads,'do not copy the entire main text on panel updates');
 assert.doesNotMatch(h.ui().querySelector('.compactNote').textContent,/ChatGPT could not load/);
});
test('ordinary missing transcript is not misidentified as a ChatGPT loading failure',async()=>{
 const h=harness([]);h.main.textContent='Populated but unsupported transcript';await h.tick();
 assert.doesNotMatch(h.ui().textContent,/ChatGPT could not load/);
 assert.match(h.ui().textContent,/No readable messages detected/);
 assert.equal(h.button('Scan older history').disabled,false);
});
test('URL-before-DOM A → B → C quarantines stable and ID-less messages',async()=>{
 const h=harness([message(null),message('stable')]);await h.tick();
 h.location.pathname='/c/bbbbbbbb';h.mutate();await h.tick();assert.equal(h.data.chats.bbbbbbbb?.messages||0,0);
 h.location.pathname='/c/cccccccc';h.mutate();await h.tick();assert.equal(h.data.chats.cccccccc?.messages||0,0);
 h.main.textContent='';h.main.append(message('new','y'.repeat(80)));h.mutate();await h.tick();assert.equal(h.data.chats.cccccccc.tokens,20);
});
test('A → B → A retains node provenance; out-of-order loads cannot assign B to A',async()=>{
 const h=harness();await h.tick();h.delayGet=true;
 h.location.pathname='/c/bbbbbbbb';h.mutate();await h.tick(20);h.location.pathname='/c/aaaaaaaa';h.mutate();await h.tick(20);
 assert.equal(h.deferred.length,2);h.deferred[0]();await h.tick(100);h.deferred[1]();await h.tick();assert.equal(h.data.chats.bbbbbbbb?.tokens||0,0);assert.equal(h.data.chats.aaaaaaaa.tokens,100);
});
test('unmount/remount deduplication survives reload-like ledger reconstruction',async()=>{
 const h=harness();await h.tick();h.main.textContent='';h.main.append(message('second'));h.mutate();await h.tick();assert.equal(h.data.chats.aaaaaaaa.tokens,200);
 h.main.textContent='';h.main.append(message('first'));h.mutate();await h.tick();assert.equal(h.data.chats.aaaaaaaa.tokens,200);
});
test('ID-less windows only update a peak, never accumulate overlapping snapshots',async()=>{
 const h=harness([message(null)]);await h.tick();h.main.textContent='';h.main.append(message(null,'y'.repeat(800)));h.mutate();await h.tick();assert.equal(h.data.chats.aaaaaaaa.tokens,200);assert.equal(h.data.chats.aaaaaaaa.messages,1);
});
test('initial worker failure retries; save failure remains visible until actual successful save',async()=>{
 const h=harness(undefined,undefined,true);await h.tick();assert.match(h.ui().textContent,/Connection failed/);h.fail=false;await h.tick(6000);assert.equal(h.data.chats.aaaaaaaa.tokens,100);
 h.failMerge=true;h.main.children[0].textContent='x'.repeat(800);h.mutate(h.main.children[0]);await h.tick();assert.match(h.ui().textContent,/Reading not saved/);
 h.failMerge=false;h.events.interval();await h.tick();assert.equal(h.data.chats.aaaaaaaa.tokens,200);assert.doesNotMatch(h.ui().textContent,/Reading not saved/);
});
test('hidden tabs pause observation and resume reconciles a global reset',async()=>{
 const h=harness();await h.tick();h.document.hidden=true;h.events.visibilitychange();assert.equal(h.observer.connected,false);
 const before=h.requests.length;h.events.interval();await h.tick(3000);assert.equal(h.requests.length,before);
 h.data.epoch='reset';h.data.chats={};h.main.children[0].textContent='xxxx';h.document.hidden=false;h.events.visibilitychange();await h.tick();assert.equal(h.data.chats.aaaaaaaa.tokens,1);
});
test('storage-event resets discard old pending state; rebuild only current loaded branch',async()=>{
 const h=harness();await h.tick();h.main.children[0].textContent='xxxx';h.data.chats.aaaaaaaa={revision:'external',tokens:0};h.change('chm4_chat_aaaaaaaa',h.data.chats.aaaaaaaa);await h.tick();assert.equal(h.data.chats.aaaaaaaa.tokens,1);
 await h.button('Rebuild this reading').fire('click');await h.tick();assert.equal(h.data.chats.aaaaaaaa.tokens,1);
});
test('collapse keeps warnings visible; clipboard denial exposes selectable prompt; overlay recovers',async()=>{
 const h=harness([message('big','x'.repeat(400000))]);await h.tick();assert.match(h.ui().textContent,/Prepare handoff/);
 assert.match(h.ui().querySelector('.wrap').className,/collapsed/);assert.match(h.ui().querySelector('strong').textContent,/Prepare handoff/);
 await h.button('Details').fire('click');assert.match(h.ui().querySelector('.wrap').className,/expanded/);await h.button('Copy handoff prompt').fire('click');assert.equal(h.ui().querySelector('textarea').className.includes('hidden'),false);
 const host=h.ui().host;host.remove();h.events.interval();await h.tick();assert.equal(host.isConnected,true);
});
test('text read cap is explicit and does not look healthy',async()=>{
 const h=harness([message('large','x'.repeat(1000001),'assistant')]);await h.tick();assert.match(h.ui().textContent,/Tracking cap reached/);assert.match(h.ui().querySelector('.bar').className,/unknown/);
});
test('extension connection heartbeat detects a disconnected worker without a new message',async()=>{
 const h=harness();await h.tick();h.fail=true;await h.tick(31000);h.events.interval();await h.tick();assert.match(h.ui().textContent,/Connection failed/);
});

function modernTurn({id='11111111-1111-4111-8111-111111111111',userId='user-message-1',assistantId='answer-message-1',text='x'.repeat(400)}={}){
 const turn=new Node('section');turn.setAttribute('data-turn-key',id);
 const userSearch=new Node('div');userSearch.setAttribute('data-chatgpt-search-unit-key','fallback-turn-0:0:user');userSearch.setAttribute('data-chatgpt-search-message-ids',userId);
 const userContent=new Node('div');userContent.setAttribute('data-content-search-unit-key','fallback-turn-0:0:user');
 const bubble=new Node('div');bubble.setAttribute('data-user-message-bubble','true');bubble.textContent=text;
 userContent.append(bubble);userSearch.append(userContent);turn.append(userSearch);
 const answerSearch=new Node('div');answerSearch.setAttribute('data-chatgpt-search-unit-key','fallback-turn-0:0:assistant');answerSearch.setAttribute('data-chatgpt-search-message-ids',assistantId+' '+assistantId);
 const answerContent=new Node('div');answerContent.setAttribute('data-content-search-unit-key','fallback-turn-0:0:assistant');answerContent.textContent='y'.repeat(800);
 answerSearch.append(answerContent);turn.append(answerSearch);
 return {turn,bubble,answerContent,userSearch,answerSearch};
}

test('new Chat / Work layout counts user bubble and assistant once, including a repeated answer ID',async()=>{
 const modern=modernTurn(),h=harness([]);const scroller=new Node('div');scroller.setAttribute('data-app-action-timeline-scroll','');scroller.setAttribute('role','region');scroller.append(modern.turn);h.main.append(scroller);
 await h.tick();const r=h.data.chats.aaaaaaaa;
 assert.equal(r.messages,2);assert.equal(r.userTurns,1);assert.equal(r.tokens,300);
 assert.equal(h.ui().textContent.includes('No readable messages detected'),false);
 assert.equal(h.ui().textContent.includes('Snapshot-only'),false);
 assert.match(h.ui().querySelector('pre').textContent,/"contentUnitMarkers": 2/);
});

test('new Chat / Work layout ignores the hidden presentation timeline and composer',async()=>{
 const h=harness([]),visible=modernTurn(),ghost=modernTurn({id:'22222222-2222-4222-8222-222222222222',userId:'ghost-user',assistantId:'ghost-answer'});
 const scroller=new Node('div');scroller.setAttribute('data-app-action-timeline-scroll','');scroller.setAttribute('role','region');scroller.append(visible.turn);h.main.append(scroller);
 const hidden=new Node('div');hidden.setAttribute('data-app-action-timeline-scroll','');hidden.setAttribute('role','presentation');hidden.append(ghost.turn);h.main.append(hidden);
 const form=new Node('form'),inComposer=modernTurn({userId:'composer-user'});form.append(inComposer.turn);h.body.append(form);
 await h.tick();assert.equal(h.data.chats.aaaaaaaa.messages,2);assert.equal(h.data.chats.aaaaaaaa.tokens,300);
});

test('window-relative fallback-turn IDs are not treated as durable identities',async()=>{
 const h=harness([]),turn=modernTurn({id:'fallback-turn-0',userId:'',assistantId:''});
 turn.userSearch.removeAttribute('data-chatgpt-search-message-ids');turn.answerSearch.removeAttribute('data-chatgpt-search-message-ids');
 h.main.append(turn.turn);await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.messages,2);
 assert.match(h.ui().textContent,/Snapshot-only reading/);
 assert.match(h.ui().querySelector('.bar').className,/unknown/);
 assert.match(h.ui().querySelector('pre').textContent,/"withoutDurableIds": 2/);
});

test('new layout message content edits invalidate caches, but sidebar edits do not schedule scans',async()=>{
 const modern=modernTurn(),h=harness([]);h.main.append(modern.turn);await h.tick();
 const before=h.requests.length,reads=modern.bubble.reads;
 const nav=new Node('nav');h.body.append(nav);h.mutate(nav);await h.tick();
 assert.equal(h.requests.length,before);assert.equal(modern.bubble.reads,reads);
 modern.bubble.textContent='z'.repeat(800);h.mutate(modern.bubble);await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.tokens,400);
});

test('modern content-search-only units remain measurable but clearly identity-limited',async()=>{
 const h=harness([]),unit=new Node('div');unit.setAttribute('data-content-search-unit-key','fallback-turn-8:1:assistant');unit.textContent='x'.repeat(800);h.main.append(unit);
 await h.tick();assert.equal(h.data.chats.aaaaaaaa.tokens,200);assert.equal(h.data.chats.aaaaaaaa.messages,1);
 assert.match(h.ui().textContent,/Snapshot-only/);
});

test('mixed legacy and new nested markers do not double-count message wrappers',async()=>{
 const h=harness([]),wrapper=new Node('div'),modern=modernTurn();
 wrapper.setAttribute('data-message-author-role','user'); // Duplicated semantic wrapper around the new unit.
 wrapper.append(modern.turn);h.main.append(wrapper);
 await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.messages,2);
 assert.equal(h.data.chats.aaaaaaaa.userTurns,1);
 assert.equal(h.data.chats.aaaaaaaa.tokens,300);
});

test('a search unit with several distinct message IDs is treated as identity-limited',async()=>{
 const h=harness([]),unit=new Node('div'),turn=new Node('section');
 turn.setAttribute('data-turn-key','11111111-1111-4111-8111-111111111111');
 unit.setAttribute('data-chatgpt-search-unit-key','fallback-turn-0:0:assistant');
 unit.setAttribute('data-chatgpt-search-message-ids','first-id second-id');
 unit.textContent='x'.repeat(400);turn.append(unit);h.main.append(turn);
 await h.tick();assert.equal(h.data.chats.aaaaaaaa.tokens,100);
 assert.match(h.ui().textContent,/Snapshot-only/);
});


test('compact view presents two independent consumption bars and an explicit partial-history label',async()=>{
 const h=harness([message('one','x'.repeat(400))]);await h.tick();
 assert.match(h.ui().querySelector('.wrap').className,/collapsed/);
 const metrics=h.ui().querySelectorAll('.metric');assert.equal(metrics.length,2);
 assert.equal(metrics[0].querySelector('.metricValue').textContent,'0%'); // 100 / 100k rounded
 assert.equal(metrics[1].querySelector('.metricValue').textContent,'1%'); // 1 / 180 rounded
 assert.match(h.ui().querySelector('.compactNote').textContent,/Partial history/);
 const disclosure=h.ui().querySelector('.historyDisclosure');
 assert.ok(disclosure,'history warning should be an interactive disclosure');
 assert.equal(disclosure.tagName,'details');
 assert.equal(disclosure.querySelector('summary'),h.ui().querySelector('.compactNote'));
 assert.ok(disclosure.querySelector('.historyLoaded'));
 assert.equal(disclosure.querySelector('button').textContent,'Scan older history');
 assert.match(h.ui().querySelector('.headerStatus').textContent,/Plan 1%/);
 await h.button('Details').fire('click');
 assert.match(h.ui().querySelector('.wrap').className,/expanded/);
 const footer=h.ui().querySelector('.footer');
 assert.ok(footer,'diagnostics and saved status should move to the small footer');
 assert.equal(footer.querySelector('.footerDiagnostics').querySelector('summary').textContent,'Tracking diagnostics');
 assert.ok(footer.querySelector('.footerSaved'));
 await h.button('Less').fire('click');
 assert.match(h.ui().querySelector('.wrap').className,/collapsed/);
});
test('compact bars show unknown values when identity coverage is insufficient',async()=>{
 const h=harness([message(null)]);await h.tick();
 assert.equal(h.ui().querySelector('.headerStatus').textContent,'Plan —');
 for(const metric of h.ui().querySelectorAll('.metric')){
   assert.equal(metric.querySelector('.metricValue').textContent,'—');
   assert.match(metric.querySelector('.metricBar').className,/unknown/);
 }
 assert.match(h.ui().querySelector('.compactNote').textContent,/Snapshot-only/);
});

// Same-tab SPA behavior: URL transition, transcript update, and no page reload.
test('Navigation API switches A → B → C → D → A without reload, preserving four isolated chat records',async()=>{
 const h=harness([message('a','a'.repeat(400))]);await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.tokens,100);
 const samples=[['bbbbbbbb','b',800],['cccccccc','c',1200],['dddddddd','d',1600],['aaaaaaaa','a',400]];
 const tags={};
 tags.aaaaaaaa=JSON.parse(h.ui().querySelector('pre').textContent).chatTag;
 for(const [chat,letter,size]of samples){
   h.location.pathname='/c/'+chat;
   h.events['navigation:currententrychange'](); // URL changes before the transcript mounts
   h.main.textContent='';h.main.append(message(letter,letter.repeat(size)));
   await h.tick(2500);
   assert.equal(h.data.chats[chat].tokens,size/4,'chat '+chat+' did not refresh');
   assert.equal(h.data.chats[chat].messages,1);
   const diagnostic=JSON.parse(h.ui().querySelector('pre').textContent);
   if(tags[chat])assert.equal(diagnostic.chatTag,tags[chat],'return tag mismatch');
   else tags[chat]=diagnostic.chatTag;
   assert.equal(h.ui().querySelector('.headerStatus').textContent,'Plan '+Math.max(1,Math.round(size/4/100000*100))+'%');
 }
 assert.equal(Object.keys(h.data.chats).length,4);
 assert.equal(new Set(Object.values(tags)).size,4);
});

test('fast route changes quarantine old DOM until the new conversation mounts',async()=>{
 const h=harness([message('a','a'.repeat(400))]);await h.tick();
 h.location.pathname='/c/bbbbbbbb';h.events['navigation:currententrychange']();
 await h.tick(250);
 assert.equal(h.data.chats.bbbbbbbb?.tokens||0,0,'old A content attributed to B');
 h.main.textContent='';h.main.append(message('b','b'.repeat(1200)));
 await h.tick(2200);assert.equal(h.data.chats.bbbbbbbb.tokens,300);
});

test('observations unsaved at navigation are replayed when returning to their own chat',async()=>{
 const h=harness([message('a','a'.repeat(400))]);h.failMerge=true;await h.tick();
 assert.equal(h.data.chats.aaaaaaaa?.tokens||0,0);
 h.location.pathname='/c/bbbbbbbb';h.events['navigation:currententrychange']();
 h.main.textContent='';h.main.append(message('b','b'.repeat(800)));
 h.failMerge=false;await h.tick(2100);
 h.location.pathname='/c/aaaaaaaa';h.events['navigation:currententrychange']();
 h.main.textContent='';h.main.append(message('a','a'.repeat(400)));
 await h.tick(2500);assert.equal(h.data.chats.aaaaaaaa.tokens,100);
 assert.equal(h.data.chats.bbbbbbbb.tokens,200);
});

test('revisiting already observed stable IDs does not increase totals after remounts or repeated scroll passes',async()=>{
 const h=harness([message('a','a'.repeat(400))]);await h.tick();
 for(let k=0;k<3;k++)for(const id of ['b','a','c','b','a']){
   h.main.textContent='';h.main.append(message(id,id.repeat(400)));
   h.mutate();await h.tick(850);
 }
 assert.equal(h.data.chats.aaaaaaaa.messages,3);
 assert.equal(h.data.chats.aaaaaaaa.tokens,300);
 assert.equal(h.data.chats.aaaaaaaa.userTurns,3);
});

test('URL polling detects a SPA switch even if no history events or relevant DOM mutations arrive',async()=>{
 const h=harness([message('a','a'.repeat(400))]);await h.tick();
 h.location.pathname='/c/bbbbbbbb';h.main.textContent='';h.main.append(message('b','b'.repeat(800)));
 h.events.interval();await h.tick(1200);
 assert.equal(h.data.chats.bbbbbbbb.tokens,200);
});

test('multiple same-role units under one turn key do not silently collapse into one durable ID',async()=>{
 const h=harness([]),turn=new Node('section');
 turn.setAttribute('data-turn-key','11111111-1111-4111-8111-111111111111');
 for(const [index,size] of [[0,200],[1,400]]){
   const unit=new Node('div');
   unit.setAttribute('data-content-search-unit-key',`fallback-turn-8:${index}:assistant`);
   unit.textContent='x'.repeat(size);
   turn.append(unit);
 }
 h.main.append(turn);
 await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.tokens,150,'both observed units must contribute to the current snapshot');
 assert.equal(h.data.chats.aaaaaaaa.messages,2);
 assert.match(h.ui().textContent,/Snapshot-only/,'turn-level identity ambiguity must be visible');
 const diag=JSON.parse(h.ui().querySelector('pre').textContent);
 assert.equal(diag.candidates.ambiguousTurnUnits,2);
 assert.equal(diag.withoutDurableIds,2);
});

test('unrelated nested main mutations do not repeatedly trigger a transcript scan',async()=>{
 const first=message('original'),h=harness([first]);
 await h.tick();const reads=first.reads;
 const unrelated=new Node('span');h.main.append(unrelated);
 h.mutate(unrelated);await h.tick(1000);
 assert.equal(first.reads,reads);
 h.main.append(message('fresh'));h.mutate(h.main);await h.tick(1000);
 assert.equal(h.data.chats.aaaaaaaa.messages,2,'a direct main transcript replacement must still be noticed');
});

test('idle heartbeat does not rewrite diagnostics or force a layout refresh',async()=>{
 const h=harness();await h.tick();
 const diagnostics=h.ui().querySelector('pre');let writes=0;
 Object.defineProperty(diagnostics,'textContent',{
   configurable:true,
   get(){return this._text;},
   set(value){writes++;this._text=String(value);}
 });
 h.events.interval();await h.tick(300);
 assert.equal(writes,0);
});

test('saved reading remains visible without any currently mounted chat messages',async()=>{
 const h=harness([message('observed','x'.repeat(400))]);
 await h.tick();assert.equal(h.data.chats.aaaaaaaa.tokens,100);
 h.main.textContent='';h.mutate();await h.tick();
 assert.match(h.ui().textContent,/Saved 1%/);
 assert.match(h.ui().textContent,/Saved reading .* partial history/);
 assert.match(h.ui().textContent,/Saved observations restored/);
 assert.equal(h.data.chats.aaaaaaaa.tokens,100);
});

test('restoring a previously saved chat after reopening does not require scrolling or mounted messages',async()=>{
 const h=harness([]);await h.tick();
 h.data.chats.aaaaaaaa={revision:'',tokens:65000,userTurns:101,messages:210,updatedAt:100000};
 h.change('chm4_chat_aaaaaaaa',h.data.chats.aaaaaaaa);await h.tick();
 assert.match(h.ui().textContent,/Saved 65%/);
 assert.match(h.ui().textContent,/Saved reading · partial history/);
 assert.match(h.ui().textContent,/~65K text tokens/);
 assert.equal(h.data.chats.aaaaaaaa.tokens,65000);
});

test('rapid virtualized message windows are observed before the next viewport replaces them',async()=>{
  const h=harness([message('start','a'.repeat(400))]);
  await h.tick();
  const rows=[['next1','b'],['next2','c'],['next3','d'],['next4','e']];
  for(const [id,letter] of rows){
    h.main.textContent='';
    h.main.append(message(id,letter.repeat(400)));
    h.mutate(h.main);
    // A rapid scroll changes the mounted history again after only 140ms.
    await h.tick(140);
  }
  await h.tick(800);
  assert.equal(h.data.chats.aaaaaaaa.messages,5);
  assert.equal(h.data.chats.aaaaaaaa.tokens,500);
});

test('reused message DOM node with unchanged turn key becomes trackable after the content changes',async()=>{
 const reusable=message('same-key','a'.repeat(400));
 const h=harness([reusable]);await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.tokens,100);
 h.location.pathname='/c/bbbbbbbb';
 h.events['navigation:currententrychange']();
 await h.tick(350);
 assert.equal(h.data.chats.bbbbbbbb?.tokens||0,0,'stale A DOM must not be counted for B');
 // ChatGPT can reuse one node and the same turn key when it replaces the body.
 reusable.textContent='b'.repeat(800);
 h.mutate(reusable);await h.tick(1000);
 assert.equal(h.data.chats.bbbbbbbb?.tokens,200,'new text on recycled DOM should not require F5');
 assert.equal(h.data.chats.aaaaaaaa.tokens,100);
 assert.ok(h.requests.some(r=>r.type==='get'&&r.id==='bbbbbbbb'&&r.pagePath==='/c/bbbbbbbb'));
 h.location.pathname='/c/aaaaaaaa';
 h.events['navigation:currententrychange']();
 reusable.textContent='a'.repeat(400);
 h.mutate(reusable);await h.tick(1000);
 assert.equal(h.data.chats.aaaaaaaa.tokens,100);
 assert.equal(h.data.chats.bbbbbbbb.tokens,200);
});

// User-focused handoff: capture a metric snapshot without exporting chat content.
test('handoff prompt includes observed reading and uncertainty without copying messages or IDs',async()=>{
 const secret='SUPER_PRIVATE_CHAT_TEXT_';
 const h=harness([message('private-id',secret.repeat(25))]);await h.tick();
 await h.button('Details').fire('click');await h.button('Copy handoff prompt').fire('click');
 const copied=h.ui().querySelector('textarea').value;
 assert.match(copied,/Chat Length Watch observation/);
 assert.match(copied,/Observed text: approximately/);
 assert.match(copied,/Personal planning budget:/);
 assert.match(copied,/Coverage is never guaranteed complete/);
 assert.doesNotMatch(copied,/SUPER_PRIVATE_CHAT_TEXT_|private-id/);
});
test('handoff prompt explicitly identifies saved-only reading and unavailable pages',async()=>{
 const h=harness([message('saved')]);await h.tick();
 h.main.textContent='Could not load this ChatGPT conversation';h.mutate();await h.tick();
 await h.button('Details').fire('click');await h.button('Copy handoff prompt').fire('click');
 const copied=h.ui().querySelector('textarea').value;
 assert.match(copied,/previously saved observations/);
 assert.match(copied,/ChatGPT could not load this conversation/);
 assert.match(copied,/estimated tokens/);
});
test('handoff prompt does not invent a reading on a failed-to-load empty chat',async()=>{
 const h=harness([]);h.main.textContent='Could not load this ChatGPT conversation';await h.tick();
 await h.button('Details').fire('click');await h.button('Copy handoff prompt').fire('click');
 assert.match(h.ui().querySelector('textarea').value,/No reliable current reading is available/);
});
test('manual history pass stops promptly when ChatGPT load error appears',async()=>{
 const scroller=new Node('div');scroller.setAttribute('data-app-action-timeline-scroll','');scroller.scrollHeight=18000;scroller.clientHeight=450;scroller.scrollTop=12000;
 scroller.append(message('observed'));
 const h=harness([]);h.main.append(scroller);await h.tick();
 await h.button('Details').fire('click');
 await h.button('Scan older history').fire('click');await h.tick(120);
 assert.match(h.ui().querySelector('.historyStatus').textContent,/Scanning older/);
 h.main.textContent='Could not load this ChatGPT conversation';h.mutate();await h.tick(1300);
 assert.match(h.ui().querySelector('.historyStatus').textContent,/ChatGPT loading failed; stopped/);
 assert.equal(h.data.chats.aaaaaaaa.tokens,100);
 assert.equal(h.button('Scan older history').disabled,true);
});

// The user needs an actual, changing length reading rather than just a
// synthetic planning percent; the compact meter must show counts at all times.
test('compact view presents changing observed length and labels restored saved counts',async()=>{
 const h=harness([message('first','x'.repeat(400))]);await h.tick();
 assert.match(h.ui().querySelector('.compactCounts').textContent,/Observed · ~100 visible tokens · 1 turn\b/);
 h.main.textContent='';h.main.append(message('second','y'.repeat(800)));h.mutate();
 await h.tick(1000);
 assert.match(h.ui().querySelector('.compactCounts').textContent,/Observed · ~300 visible tokens · 2 turns/);
 h.main.textContent='';h.mutate();await h.tick(1000);
 assert.match(h.ui().querySelector('.compactCounts').textContent,/Saved · ~300 visible tokens · 2 turns/);
});
test('storage shows sampled usage above the old ceiling without a percentage or extra requests',async()=>{
 const h=harness([message('one')]);
 h.data.storageInfo={usedBytes:12582912,quotaBytes:10485760,checkedAt:100000};
 await h.tick();
 const root=h.ui();
 assert.match(root.querySelector('.compactCounts').textContent,/Observed/);
 assert.match(root.textContent,/Storage 12\.0 MiB used/);
 assert.doesNotMatch(root.textContent,/future saves may fail|% used|\/10\.0 MiB/);
 const before=h.requests.length;
 h.data.storageInfo={usedBytes:2048,checkedAt:101000};
 await h.button('Check now').fire('click');await h.tick(700);
 assert.match(root.textContent,/Storage 2\.0 KiB used/);
 assert.ok(h.requests.slice(before).every(r=>!['fetch','history','usage'].includes(r.type)));
});

test('an established reading holds steady across incomplete IDs, then updates once the reply is identifiable',async()=>{
 const h=harness([message('saved','a'.repeat(40000))]);await h.tick();
 const meter=()=>h.ui().querySelector('.compactCounts').textContent;
 const plan=()=>h.ui().querySelector('.bar').getAttribute('aria-valuenow');
 assert.match(meter(),/^Observed · ~10K/);assert.equal(plan(),'10');
 const pending=message(null,'b'.repeat(40000),'assistant');h.main.append(pending);h.mutate();await h.tick();
 assert.match(meter(),/^Saved · ~10K/);assert.equal(plan(),'10');
 assert.doesNotMatch(h.ui().textContent,/Snapshot-only/);
 assert.match(h.ui().querySelector('pre').textContent,/"withoutDurableIds": 1/);
 pending.setAttribute('data-message-id','completed');h.mutate();await h.tick();
 assert.match(meter(),/^Observed · ~20K/);assert.equal(plan(),'20');
 h.location.pathname='/c/bbbbbbbb';h.main.textContent='';h.main.append(message(null,'c'.repeat(800),'assistant'));
 h.events['navigation:currententrychange']();await h.tick();
 assert.match(h.ui().textContent,/Snapshot-only/);assert.equal(plan(),null);
});
test('a refreshed chat falls back to saved durable counts, not an incomplete high-water snapshot',async()=>{
 const h=harness([message(null,'x'.repeat(8000),'assistant')]);
 h.data.chats.aaaaaaaa={tokens:86000,messages:39,userTurns:30,ledger:[[C.fingerprint('user','prior'),12000,1]]};
 await h.tick();
 assert.match(h.ui().querySelector('.compactCounts').textContent,/^Saved · ~12K visible tokens · 1 turn\b/);
 assert.equal(h.ui().querySelector('.bar').getAttribute('aria-valuenow'),'12');
 h.data.epoch='reset';h.data.chats={};h.change('chm4_meta',{epoch:'reset'});await h.tick();
 assert.match(h.ui().textContent,/Snapshot-only/);assert.equal(h.ui().querySelector('.bar').getAttribute('aria-valuenow'),null);
});
test('grouped content with distinct descendant message IDs remains snapshot-only',async()=>{
 const group=new Node('div');group.setAttribute('data-chatgpt-search-unit-key','group:assistant');
 group.append(message('part-one','a'.repeat(400),'assistant'),message('part-two','b'.repeat(400),'assistant'));
 const h=harness([group]);await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.tokens,200);assert.equal(h.data.chats.aaaaaaaa.ledger.length,0);
 assert.match(h.ui().querySelector('pre').textContent,/"withoutDurableIds": 1/);
});
test('repeated descendant copies of one message ID retain durable identity',async()=>{
 const group=new Node('div');group.setAttribute('data-chatgpt-search-unit-key','group:assistant');
 group.append(message('same-part','a','assistant'),message('same-part','b','assistant'));
 const h=harness([group]);await h.tick();assert.equal(h.data.chats.aaaaaaaa.ledger.length,1);
});
test('revealing an unmarked ancestor triggers prompt observation',async()=>{
 const wrapper=new Node('div');wrapper.style.display='none';wrapper.append(message('revealed'));
 const h=harness([wrapper]);await h.tick();assert.equal(h.data.chats.aaaaaaaa?.tokens||0,0);
 wrapper.style.display='block';h.observer.fn([{type:'attributes',attributeName:'style',target:wrapper}]);
 await h.tick(300);assert.equal(h.data.chats.aaaaaaaa.tokens,100);
});

// A 2 MiB observation ceiling must include cached rows. Previously only fresh
// cache misses consumed that ceiling, so a repeated scan quietly expanded it
// and cleared the incomplete-coverage indicator despite unchanged visible DOM.
test('repeated scans keep the 2 MiB text-sampling ceiling when rows are cached',async()=>{
 const h=harness([
   message('large-a','a'.repeat(1000000),'assistant'),
   message('large-b','b'.repeat(1000000),'assistant'),
   message('large-c','c'.repeat(1000000),'assistant')
 ]);
 await h.tick(2000);
 h.mutate(h.main);await h.tick(800);
 const record=h.data.chats.aaaaaaaa;
 assert.ok(record.tokens<=500000,'2 MiB ASCII sampling ceiling must not be exceeded across scans');
 assert.match(h.ui().querySelector('pre').textContent,/"scanCapped": true/);
});

test('a row truncated by total scan budget is remeasured when other rows disappear',async()=>{
 const a=message('large-a','a'.repeat(1000000),'assistant');
 const b=message('large-b','b'.repeat(500000),'assistant');
 const c=message('large-c','c'.repeat(1000000),'assistant');
 const h=harness([a,b,c]);await h.tick(1000);
 const hash=C.fingerprint('assistant','m:large-c');
 const initial=h.data.chats.aaaaaaaa.ledger.find(r=>r[0]===hash);
 assert.ok(initial,'partial row should be observed');
 assert.equal(initial[1],125000,'only the first 500k characters should fit');
 a.remove();b.remove();h.mutate(h.main);await h.tick(1000);
 const later=h.data.chats.aaaaaaaa.ledger.find(r=>r[0]===hash);
 assert.equal(later[1],250000,'the row should be fully remeasured when budget is available');
});

test('virtualized smaller viewport does not repeatedly send unchanged high-water snapshots',async()=>{
 const a=message('a'),b=message('b'),h=harness([a,b]);
 await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.tokens,200);
 h.main.textContent='';h.main.append(a);h.mutate();await h.tick();
 const initialMerges=h.requests.filter(r=>r.type==='merge').length;
 assert.equal(initialMerges,1,'removing already-recorded virtualized history should not trigger a save');
 h.mutate(a);await h.tick();
 h.mutate(a);await h.tick();
 assert.equal(h.requests.filter(r=>r.type==='merge').length,initialMerges,
   'recycled/partly mounted history must not cause unchanged background merge traffic');
 assert.equal(h.data.chats.aaaaaaaa.tokens,200,'high-water reading must not decrease');
});

test('new stable ID is persisted even if virtualized snapshot stays below saved high-water',async()=>{
 const a=message('a'),b=message('b'),h=harness([a,b]);await h.tick();
 h.main.textContent='';h.main.append(message('c','z'.repeat(400)));h.mutate();await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.tokens,300,'new ID must increase durable high-water count');
 assert.equal(h.data.chats.aaaaaaaa.messages,3);
});

// The polished panel must not hide operational warnings while removing routine duplication.
test('UI cleanup keeps active warnings prominent and routine measurements behind details',async()=>{
 const h=harness([message('normal','x'.repeat(400))]);await h.tick();
 await h.button('Details').fire('click');await h.tick(50);
 assert.match(h.ui().querySelector('.status').className,/hidden/);
 assert.ok(h.ui().querySelector('.detailsGroup'),'measurement details remain available');
 assert.match(h.ui().querySelector('.historyStatus').className,/hidden/);
 const long=message('huge','x'.repeat(400000));h.main.textContent='';h.main.append(long);h.mutate();await h.tick();
 assert.doesNotMatch(h.ui().querySelector('.status').className,/hidden/);
 assert.match(h.ui().querySelector('.status').className,/warning/);
 assert.match(h.ui().querySelector('strong').textContent,/Prepare handoff/);
});

// Settings are shared across ChatGPT tabs. A focused/stale control in this tab
// must not overwrite another tab's independently updated global setting.
test('editing one shared setting preserves newer settings saved from another tab',async()=>{
 const h=harness([message('settings-observation')]);await h.tick();
 const controls=h.ui().querySelectorAll('input');
 assert.deepEqual(controls.filter(n=>n.type!=='number').map(n=>n.id),['all-tracking-choices']);
 const inputs=controls.filter(n=>n.type==='number');
 assert.equal(inputs.length,4);
 assert.deepEqual(inputs.map(n=>n.id),['tokenBudget','turnBudget','warnPercent','criticalPercent']);
 const [tokenBudget,turnBudget,warnPercent]=inputs;
 assert.equal(tokenBudget.value,'100000');
 // While a budget field is focused, remote storage changes correctly avoid
 // overwriting the user's in-progress local edit. That local value is now stale.
 h.ui().activeElement=tokenBudget;
 h.data.settings=C.sanitizeSettings({...h.data.settings,tokenBudget:220000,warnPercent:65});
 h.change('chm4_settings',h.data.settings);
 assert.equal(tokenBudget.value,'100000','focused field remains untouched');
 assert.equal(warnPercent.value,'65','unfocused controls reflect other tabs');
 // Editing a different field must transmit only that change.
 turnBudget.value='260';await turnBudget.fire('change');await h.tick(20);
 const requests=h.requests.filter(r=>r.type==='settings');
 assert.deepEqual(requests.at(-1).patch,{turnBudget:'260'});
 assert.equal(h.data.settings.tokenBudget,220000,'remote budget cannot be clobbered');
 assert.equal(h.data.settings.turnBudget,260);
 assert.equal(h.data.settings.warnPercent,65);
 assert.equal(h.ui().querySelectorAll('legend').filter(n=>n.textContent==='Planning budget').length,1);
});

test('brief mounts exclude code examples and weak role markers outside conversation containers',async()=>{
 const h=harness();await h.tick();
 const code=new Node('pre');code.append(message('fake-code'));
 const weak=new Node('div');weak.setAttribute('data-role','user');weak.setAttribute('data-message-id','fake-role');weak.textContent='x'.repeat(400);
 h.main.append(code,weak);
 h.observer.fn([{type:'childList',target:h.main,addedNodes:[code,weak],removedNodes:[]}]);
 code.remove();weak.remove();await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.messages,1);
});
test('brief modern mounts count the user bubble without surrounding interface text',async()=>{
 const h=harness();await h.tick();const modern=modernTurn();
 const controls=new Node('span');controls.textContent='control label '.repeat(100);modern.userSearch.append(controls);
 h.main.append(modern.turn);
 h.observer.fn([{type:'childList',target:h.main,addedNodes:[modern.turn],removedNodes:[]}]);
 modern.turn.remove();await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.tokens,400);
});
test('brief remount after navigation cannot reassign a long unchanged message to the new chat',async()=>{
 const old=message('long-old','x'.repeat(100000)),h=harness([old]);await h.tick();
 h.location.pathname='/c/bbbbbbbb';h.mutate();await h.tick();
 old.remove();h.main.append(old);
 h.observer.fn([{type:'childList',target:h.main,addedNodes:[old],removedNodes:[]}]);
 await h.tick();assert.equal(h.data.chats.bbbbbbbb?.tokens||0,0);
});
test('brief capture retains rapidly unmounted individually identified messages exactly once',async()=>{
 const h=harness();await h.tick();
 for(let i=0;i<20;i++){
  const n=message('brief-'+i);h.main.append(n);
  h.observer.fn([{type:'childList',target:h.main,addedNodes:[n],removedNodes:[]}]);n.remove();
 }
 await h.tick();assert.equal(h.data.chats.aaaaaaaa.messages,21);
 assert.equal(h.data.chats.aaaaaaaa.tokens,2100);
});

test('rebuild discards a recovered interrupted snapshot instead of resurrecting its old floor',async()=>{
 const h=harness();await h.tick();h.failMerge=true;
 h.main.children[0].textContent='x'.repeat(800);h.mutate(h.main.children[0]);await h.tick();
 h.location.pathname='/c/bbbbbbbb';h.main.textContent='';h.mutate();await h.tick();
 h.failMerge=false;h.location.pathname='/c/aaaaaaaa';h.main.append(message('first','x'.repeat(40)));h.mutate();await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.tokens,200);
 await h.button('Rebuild this reading').fire('click');await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.tokens,10);
});

test('brief mounts use full ancestor visibility checks, including closed dialogs',async()=>{
 const h=harness();await h.tick();const dialog=new Node('dialog');dialog.append(message('closed-dialog'));h.main.append(dialog);
 const hidden=new Node('div');hidden.style.display='none';let parent=hidden;
 for(let i=0;i<40;i++){const child=new Node('div');parent.append(child);parent=child;}
 parent.append(message('deep-hidden'));h.main.append(hidden);
 h.observer.fn([{type:'childList',target:h.main,addedNodes:[dialog,hidden],removedNodes:[]}]);
 dialog.remove();hidden.remove();await h.tick();assert.equal(h.data.chats.aaaaaaaa.messages,1);
});
test('full scan still accepts a recycled old-route node after its content changes',async()=>{
 const n=message('recycled','x'.repeat(100000)),h=harness([n]);await h.tick();
 h.location.pathname='/c/bbbbbbbb';h.mutate();await h.tick();
 n.textContent='new content';n.remove();h.main.append(n);
 h.observer.fn([{type:'childList',target:h.main,addedNodes:[n],removedNodes:[]}]);
 await h.tick();assert.equal(h.data.chats.bbbbbbbb.tokens,3);
});


test('live meter uses structured visible-text estimate for code without altering handoff thresholds',async()=>{
 const sample='{\n  "a": 123,\n  "b": []\n}';
 const h=harness([message('code',sample,'assistant')]);await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.tokens,C.approximateTokens(sample));
 const details=JSON.parse(h.ui().querySelector('pre').textContent);
 assert.equal(details.estimator,'structured-text-v2');
 assert.equal(details.previouslySavedValuesMayBeLegacy,true);
 assert.match(h.ui().textContent,/older saved high-water values may still use v1/);
});

test('returning to an externally rebuilt chat discards interrupted observations from its old revision',async()=>{
 const h=harness([message('old','x'.repeat(800))]);h.failMerge=true;await h.tick(150);
 assert.ok(h.requests.some(m=>m.type==='merge'&&m.id==='aaaaaaaa'));
 assert.equal(h.data.chats.aaaaaaaa?.tokens||0,0);
 h.location.pathname='/c/bbbbbbbb';h.main.textContent='';h.main.append(message('other','y'.repeat(400)));
 h.failMerge=false;h.mutate();await h.tick(1500);
 assert.equal(h.data.chats.bbbbbbbb.tokens,100);
 h.data.chats.aaaaaaaa={revision:'rebuilt'};
 h.location.pathname='/c/aaaaaaaa';h.main.textContent='';h.main.append(message('old','x'.repeat(40)));
 h.mutate();await h.tick(1500);
 assert.equal(h.data.chats.aaaaaaaa.revision,'rebuilt');
 assert.equal(h.data.chats.aaaaaaaa.tokens,10);
 assert.equal(h.data.chats.aaaaaaaa.messages,1);
 assert.equal(JSON.parse(h.ui().querySelector('pre').textContent).bufferedInterruptedChats,0);
});

test('route switch clears failed-save backoff and preserves independent pending readings',async()=>{
 const h=harness([message('a','x'.repeat(800))]);h.failMerge=true;await h.tick(150);
 assert.ok(h.requests.some(m=>m.type==='merge'&&m.id==='aaaaaaaa'));
 assert.equal(h.data.chats.aaaaaaaa?.tokens||0,0);
 h.failMerge=false;h.location.pathname='/c/bbbbbbbb';h.main.textContent='';h.main.append(message('b','y'.repeat(400)));
 h.mutate();await h.tick(200);
 // B saves before A's two-second retry window expires.
 assert.equal(h.data.chats.bbbbbbbb?.tokens||0,100);
 assert.equal(h.data.chats.aaaaaaaa?.tokens||0,0);
 assert.equal(JSON.parse(h.ui().querySelector('pre').textContent).saveFailed,false);
 h.location.pathname='/c/aaaaaaaa';h.main.textContent='';h.mutate();await h.tick(1500);
 // A's originally observed message is recovered even though it is no longer mounted.
 assert.equal(h.data.chats.aaaaaaaa.tokens,200);
 assert.equal(h.data.chats.aaaaaaaa.messages,1);
 assert.equal(h.data.chats.bbbbbbbb.tokens,100);
});


test('irrelevant DOM mounts do not normalize the saved ledger; a batch of eligible brief mounts does so once',async()=>{
 const h=harness();await h.tick();
 // Use the same ledger as the live content script, with no text scanning in this callback.
 const aside=new Node('aside'),nav=new Node('nav'),unrelated=new Node('div');
 h.body.append(aside,nav);aside.append(unrelated);
 const initial=h.ledgerReads;
 h.observer.fn([{type:'childList',target:aside,addedNodes:[unrelated],removedNodes:[]}]);
 assert.equal(h.ledgerReads,initial,'sidebar-only mutation must not rebuild a ledger index');
 const decoration=new Node('span');h.main.append(decoration);
 h.observer.fn([{type:'childList',target:h.main,addedNodes:[decoration],removedNodes:[]}]);
 assert.equal(h.ledgerReads,initial,'non-message mount must not rebuild a ledger index');
 const a=message('brief-one'),b=message('brief-two');h.main.append(a,b);
 h.observer.fn([{type:'childList',target:h.main,addedNodes:[a,b],removedNodes:[]}]);
 assert.equal(h.ledgerReads,initial+1,'one shared index per eligible mutation batch');
 a.remove();b.remove();await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.messages,3);assert.equal(h.data.chats.aaaaaaaa.tokens,300);
});


test('study records foreground saved observations and warning transitions without streaming writes',async()=>{
 const n=message('study','x'.repeat(400),'user'),h=harness([n],'/c/aaaaaaaa',false,true);
 h.data.settings=C.sanitizeSettings({tokenBudget:10000,turnBudget:20,warnPercent:20,criticalPercent:25});
 await h.tick();const study=()=>h.requests.filter(m=>m.type==='research-event');
 assert.equal(study().length,1);assert.equal(study()[0].kind,'observe');assert.equal(study()[0].t,100);
 n.textContent='x'.repeat(800);h.mutate(n);await h.tick();assert.equal(study().length,1);
 n.textContent='x'.repeat(8400);h.mutate(n);await h.tick();assert.equal(study().length,2);assert.equal(study()[1].t,2100);
 h.document.hidden=true;h.events.visibilitychange();n.textContent='x'.repeat(11000);h.mutate(n);await h.tick();assert.equal(study().length,2);
 h.document.hidden=false;h.events.visibilitychange();await h.tick();assert.equal(study().length,3);assert.equal(study()[2].t,2750);
});
test('study manual checkpoints require trusted interaction and stay attached to current route',async()=>{
 const h=harness([message('study','x'.repeat(400),'user')],'/c/aaaaaaaa',false,true);await h.tick();
 h.button('Length blocked').onclick({isTrusted:false});await h.tick();assert.equal(h.requests.some(m=>m.kind==='C'),false);
 h.button('Length blocked').onclick({isTrusted:true});await h.tick();assert.equal(h.requests.filter(m=>m.kind==='C').length,1);
 h.location.pathname='/c/bbbbbbbb';h.button('Handoff: degraded').onclick({isTrusted:true});await h.tick();assert.equal(h.requests.some(m=>m.kind==='M'),false);
});
test('research disabled produces no study requests or visible checkpoint controls',async()=>{
 const h=harness();await h.tick();assert.equal(h.requests.some(m=>m.type==='research-event'),false);
 assert.match(h.button('Still usable').parentElement.parentElement.className,/hidden/);
});

test('workload snapshot partitions deduplicated mounted rows and recognizes only dedicated visible selection controls',async()=>{
 const h=harness([message('u','x'.repeat(400)),message('a','x'.repeat(800),'assistant'),message('a','x'.repeat(400),'assistant'),message('t','x'.repeat(200),'tool')],'/c/aaaaaaaa',false,true);
 const control=(id,text)=>{const b=new Node('button');b.setAttribute('data-testid',id);b.textContent=text;return b;};
 const header=new Node('header');header.append(control('model-switcher','GPT-6.2 Astra'),control('thinking-effort-selector','Medium'),control('speed-selector','Fast'));h.body.append(header);
 const hidden=control('model-selector','GPT-6.2 Sol');hidden.style.display='none';header.append(hidden);
 const quoted=message('quoted','x'.repeat(400),'assistant');quoted.append(control('model-selector','GPT-6.2 Sol'));h.main.append(quoted);
 await h.tick();const first=h.requests.find(m=>m.type==='research-event');assert.ok(first?.workload);
 assert.equal(first.workload.selectedSpeed,'fast');assert.equal(first.workload.selectedModel,'gpt-6.2-astra');assert.equal(first.workload.selectedEffort,'medium');
 assert.deepEqual(first.workload.mounted,{user:[100,1],assistant:[200+C.approximateTokens('x'.repeat(400)+'GPT-6.2 Sol'),2],tool:[50,1]});
 assert.equal(Object.values(first.workload.mounted).reduce((n,x)=>n+x[0],0),first.t);
 // Stream growth with the same warning level and turn still causes no extra research request.
 h.main.children[1].textContent='x'.repeat(1200);h.mutate(h.main.children[1]);await h.tick();assert.equal(h.requests.filter(m=>m.type==='research-event').length,1);
 // Unsupported selection is unknown, not copied as arbitrary text.
 header.children[0].textContent='private arbitrary label';header.children[1].textContent='unrecognized';
 h.main.append(message('u2'));h.mutate();await h.tick();const last=h.requests.filter(m=>m.type==='research-event').at(-1);
 assert.equal(last.u,2);assert.equal(last.workload.selectedModel,null);assert.equal(last.workload.selectedEffort,null);
 assert.equal(JSON.stringify(last).includes('private arbitrary label'),false);
});
test('conflicting model selections stay unknown on the compact card and disabled research skips speed collection',async()=>{
 for(const enabled of [true,false]){
  const h=harness([message('u')],'/c/aaaaaaaa',false,enabled);
  const header=new Node('header');for(const label of ['GPT-6.2 Astra Medium','GPT-6.2 Sol High']){const b=new Node('button');b.setAttribute('data-testid','model-switcher');b.textContent=label;header.append(b);}h.body.append(header);
  const speed=new Node('button');speed.setAttribute('data-testid','speed-selector');speed.textContent='Fast';header.append(speed);
  const query=h.document.querySelectorAll;let speedLookups=0;
  h.document.querySelectorAll=selector=>{if(selector.includes('speed-selector'))speedLookups++;return query(selector);};
  await h.tick();const req=h.requests.find(m=>m.type==='research-event');
  assert.equal(h.ui().querySelector('.detectedModel').textContent,'Generic (unclear)');
  if(enabled){assert.equal(req.workload.selectedSpeed,'fast');assert.equal(req.workload.selectedModel,null);assert.equal(req.workload.selectedEffort,null);}
  else {assert.equal(req,undefined);assert.equal(speedLookups,0);}
 }
});

// Live DOM evidence: the composer exposes effort without a model version.
test('live composer reasoning attribute is read inside form without guessing model',async()=>{
 const h=harness([message('u')],'/c/aaaaaaaa',false,true);
 const form=new Node('form'),b=new Node('button');
 b.setAttribute('aria-label','Select ChatGPT model');b.setAttribute('data-composer-navigation-target','reasoning');b.setAttribute('data-selected-reasoning-effort','high');b.textContent='High';form.append(b);h.body.append(form);
 await h.tick();let req=h.requests.find(m=>m.type==='research-event');assert.equal(req.workload.selectedEffort,'high');assert.equal(req.workload.selectedModel,null);
 b.setAttribute('data-selected-reasoning-effort','low');b.textContent='Low';h.main.append(message('u2'));h.mutate();await h.tick();req=h.requests.filter(m=>m.type==='research-event').at(-1);assert.equal(req.workload.selectedEffort,'low');
});
test('composer reasoning evidence rejects hidden, transcript, unrelated and unsupported attributes',async()=>{
 const h=harness([message('u')],'/c/aaaaaaaa',false,true);
 const button=(value,target='reasoning')=>{const b=new Node('button');b.setAttribute('data-composer-navigation-target',target);b.setAttribute('data-selected-reasoning-effort',value);return b;};
 const form=new Node('form'),hidden=button('high');hidden.style.display='none';form.append(hidden,button('medium','permissions'),button('private value'));h.body.append(form);
 h.main.children[0].append(button('high'));
 await h.tick();const req=h.requests.find(m=>m.type==='research-event');assert.equal(req.workload.selectedEffort,null);assert.equal(req.workload.selectedModel,null);assert.equal(JSON.stringify(req).includes('private value'),false);
});
test('conflicting dedicated composer effort attributes remain unknown',async()=>{
 const h=harness([message('u')],'/c/aaaaaaaa',false,true);const form=new Node('form');
 for(const value of ['medium','high']){const b=new Node('button');b.setAttribute('data-composer-navigation-target','reasoning');b.setAttribute('data-selected-reasoning-effort',value);form.append(b);}h.body.append(form);
 await h.tick();assert.equal(h.requests.find(m=>m.type==='research-event').workload.selectedEffort,null);
});

test('diagnostics identify the running content build',async()=>{
 const h=harness();await h.tick();
 const value=JSON.parse(h.ui().querySelector('.footerDiagnostics').querySelector('pre').textContent);
 assert.equal(value.version,'9.8.7');
});

test('handoff uses the saved reading shown while a streaming message lacks a stable ID',async()=>{
  const h=harness([message('saved','a'.repeat(40000))]);await h.tick();
  h.main.append(message(null,'b'.repeat(40000),'assistant'));h.mutate();await h.tick();
  assert.equal(h.ui().querySelector('.headerStatus').textContent,'Saved 10%');
  await h.button('Copy handoff prompt').fire('click');
  const text=h.ui().querySelector('textarea').value;
  assert.match(text,/approximately 10,000 estimated tokens/);
  assert.match(text,/Personal planning budget: 10%/);
  assert.match(text,/saved/i);
  await h.button('Copy usable example').fire('click');
  const example=JSON.parse(h.ui().querySelector('textarea').value);
  assert.equal(example.planning.percent,10);
  assert.equal(example.planning.source,'saved-only');
});
test('handoff omits a planning claim when the meter has only unidentified rows',async()=>{
  const h=harness([message(null,'x'.repeat(8000),'assistant')]);await h.tick();
  assert.equal(h.ui().querySelector('.bar').getAttribute('aria-valuenow'),null);
  await h.button('Copy handoff prompt').fire('click');
  assert.match(h.ui().querySelector('textarea').value,/No reliable current reading/);
  await h.button('Copy degraded example').fire('click');
  assert.equal(JSON.parse(h.ui().querySelector('textarea').value).planning.percent,null);
});
test('an aggregate with conflicting nested search IDs cannot inflate a durable message',async()=>{
  const group=message(null,'','assistant');
  for(const id of ['alpha','bravo']){
    const part=new Node('span');part.setAttribute('data-chatgpt-search-message-ids',id);
    part.textContent='x'.repeat(400);group.append(part);
  }
  const h=harness([group]);await h.tick();
  assert.equal(h.data.chats.aaaaaaaa.tokens,200);
  assert.equal(h.data.chats.aaaaaaaa.ledger.length,0);
  h.main.textContent='';h.main.append(message('alpha','x'.repeat(400),'assistant'),message('bravo','x'.repeat(400),'assistant'));
  h.mutate();await h.tick();
  assert.equal(h.data.chats.aaaaaaaa.tokens,200);
  assert.equal(h.data.chats.aaaaaaaa.ledger.length,2);
});

test('foreground send to first visible assistant content records one duration; pauses and old history are skipped',async()=>{
  const h=harness();await h.tick();
  const send=new Node('button');send.setAttribute('data-testid','send-button');
  const editor={id:'prompt-textarea',tagName:'TEXTAREA'};
  async function exchange(n,mode){
    h.document.activeElement=editor;
    if(n===1)h.events.keydown({key:'Enter',isTrusted:true,target:editor});
    else h.events.click({isTrusted:true,target:send});
    const u=message('u'+n),a=message('a'+n,'','assistant');
    u.compareDocumentPosition=node=>h.main.children.indexOf(node)>h.main.children.indexOf(u)?4:2;
    if(mode==='history'){h.main.children.unshift(u,a);u.parentElement=h.main;a.parentElement=h.main;}
    else h.main.append(u,a);
    h.mutate();await h.tick(500);
    if(mode==='tool'){h.main.append(message('search','Work in progress','tool'));h.mutate();await h.tick(400);}
    if(mode==='hide'){h.document.hidden=true;h.events.visibilitychange();h.document.hidden=false;h.events.visibilitychange();}
    if(mode==='stop'){const stop=new Node('button');stop.setAttribute('data-testid','stop-button');h.events.click({target:stop,isTrusted:true});}
    await h.tick(60000);a.textContent='First text';h.mutate(a);await h.tick(500);
    a.textContent='More streamed text';h.mutate(a);await h.tick(500);
  }
  await exchange(1,'normal');await exchange(2,'hide');await exchange(3,'history');await exchange(4,'stop');await exchange(5,'tool');
  const timings=h.requests.filter(m=>m.replyTiming).map(m=>m.replyTiming);
  assert.equal(timings.length,1);assert.equal(timings[0][0],2);assert.equal(timings[0][1],60);
  assert.deepEqual(structuredClone(h.data.chats.aaaaaaaa.replyWaits),timings);
  h.data.settings=C.sanitizeSettings({turnBudget:20});
  h.change('chm4_settings',h.data.settings);
  await exchange(6,'normal');await exchange(7,'normal');await exchange(8,'normal');
  assert.doesNotMatch(h.ui().querySelector('.compactNote').textContent,/Early handoff check|3 of the last 3 replies/);
});

test('switching tabs immediately after send recovers the reply and its growth without counting time away',async()=>{
  const h=harness();await h.tick();
  const u=message('new-user','u'.repeat(400)),a=message('new-reply','a'.repeat(800),'assistant');
  const send=new Node('button');send.setAttribute('data-testid','send-button');
  h.events.click({target:send,isTrusted:true});h.document.hidden=true;h.events.visibilitychange();
  h.main.append(u,a);u.compareDocumentPosition=node=>h.main.children.indexOf(node)>h.main.children.indexOf(u)?4:2;
  h.mutate();await h.tick(120000);assert.equal(h.data.chats.aaaaaaaa.userTurns,1);
  h.document.hidden=false;h.events.visibilitychange();await h.tick();
  const r=h.data.chats.aaaaaaaa;
  assert.equal(r.userTurns,2);assert.equal(r.tokens,400);assert.equal(r.replyPairs.at(-1)[3],'revisited');
  assert.equal(r.replyWaits,undefined);
});

test('a fresh tab can match the saved pending user after a restart without inventing a send time',async()=>{
  const original=harness();await original.tick();const submit=new Node('button');submit.setAttribute('data-testid','send-button');
  original.events.click({target:submit,isTrusted:true});const u=message('restart-user');
  original.main.append(u);u.compareDocumentPosition=node=>node===u?0:2;original.mutate();await original.tick();
  const saved=structuredClone(original.data.chats.aaaaaaaa);
  assert.equal(saved.replyPairs.at(-1)[3],'open');
  // New content-script instance, new DOM objects and no original clock.
  for(const mode of ['matched','ambiguous','wrong-chat']){
    const user=message('restart-user'),answer=message('restart-answer','answer','assistant');
    const rows=[message('first'),user,...(mode==='ambiguous'?[message('other-user')]:[]),answer];
    user.compareDocumentPosition=node=>rows.indexOf(node)>1?4:2;
    const h=harness(rows,mode==='wrong-chat'?'/c/bbbbbbbb':'/c/aaaaaaaa');
    h.data.chats.aaaaaaaa=structuredClone(saved);await h.tick();h.mutate();await h.tick();
    const pairs=h.data.chats.aaaaaaaa.replyPairs;
    assert.equal(pairs.at(-1)[3],mode==='matched'?'revisited':'open');assert.equal(h.data.chats.aaaaaaaa.replyWaits,undefined);
    if(mode==='wrong-chat')assert.equal(h.data.chats.bbbbbbbb.replyPairs,undefined);
    if(mode==='matched'){assert.equal(h.data.chats.aaaaaaaa.userTurns,2);assert.equal(h.data.chats.aaaaaaaa.messages,3);}
  }
});

test('reported thinking on a ChatGPT control changes the research estimate without moving the warning',async()=>{
  const user=message('time-u','x'.repeat(16000)),answer=message('time-a','a'.repeat(11200),'assistant');
  const turn=new Node('article');turn.setAttribute('data-testid','conversation-turn-2');
  const button=new Node('button');button.setAttribute('aria-expanded','false');button.setAttribute('aria-label','Thought for 30s');
  turn.append(button,answer);const h=harness([user,turn]);h.data.settings=C.sanitizeSettings({tokenBudget:10000});await h.tick();
  assert.equal(h.data.chats.aaaaaaaa.tokens,6800);
  assert.match(h.ui().querySelector('.compactCounts').textContent,/~6\.8K visible tokens/);
  assert.equal(h.ui().querySelector('.headerStatus').textContent,'Plan 68%');
  verifyTimingPanel(h,6800,300);
  const copy=h.button('Copy handoff prompt');await copy.onclick();
  assert.match(h.ui().querySelector('textarea').value,/Observed text: approximately 6,800 estimated tokens/);
  h.document.hidden=true;h.events.visibilitychange();await h.tick();
  h.document.hidden=false;h.events.visibilitychange();await h.tick();
  assert.equal(C.timingTokens(h.data.chats.aaaaaaaa.ledger),300);
  button.setAttribute('aria-label','Thought for 35s');h.mutate();await h.tick();
  assert.equal(C.timingTokens(h.data.chats.aaaaaaaa.ledger),350);
  verifyTimingPanel(h,6800,350);
  assert.equal(h.ui().querySelector('.headerStatus').textContent,'Plan 68%');
});

test('assistant prose, a user control and ambiguous sibling replies do not establish thinking time',async()=>{
  const u=message('u'),a=message('a','Thought for 40s','assistant'),b=message('b','another reply','assistant');
  const wrap=new Node('article');wrap.setAttribute('data-testid','conversation-turn-2');
  const duration=()=>{const n=new Node('button');n.setAttribute('aria-expanded','false');n.textContent='Thought for 40s';return n;};
  u.append(duration());wrap.append(duration(),a,b);
  const md=new Node('div');md.className='markdown';md.append(duration());a.append(md);
  const h=harness([u,wrap]);await h.tick();assert.equal(C.timingTokens(h.data.chats.aaaaaaaa.ledger),0);
});

test('only a model identifier on the timed assistant reply selects the Sol estimate',async()=>{
  const first=message('sol-a','answer','assistant'),other=message('other-a','answer','assistant');
  const typedLabel=new Node('span');typedLabel.setAttribute('data-message-model-slug','gpt-6.2-sol');
  other.append(typedLabel);
  for(const node of [first,other]){
    const timer=new Node('button');timer.setAttribute('aria-expanded','false');timer.setAttribute('aria-label','Thought for 30s');node.append(timer);
  }
  const h=harness([first,other]);await h.tick();
  assert.equal(C.timingTokens(h.data.chats.aaaaaaaa.ledger),600);
  first.setAttribute('data-message-model-slug','gpt-6.2-sol');h.mutate();await h.tick();
  assert.equal(C.timingTokens(h.data.chats.aaaaaaaa.ledger),3000);
  h.mutate();await h.tick();
  assert.equal(C.timingTokens(h.data.chats.aaaaaaaa.ledger),3000);
  verifyTimingPanel(h,4,3000);
});

test('a timer in an observed tool turn keeps the generic rate',async()=>{
  const a=message('mixed-a','answer','assistant'),t=message('mixed-tool','result','tool');
  a.setAttribute('data-message-model-slug','gpt-6.2-sol');
  const timer=new Node('button');timer.setAttribute('aria-label','Thought for 30s');a.append(timer);
  const turn=new Node('article');turn.setAttribute('data-testid','conversation-turn-1');turn.append(t,a);
  const h=harness([turn]);await h.tick();
  assert.equal(C.timingTokens(h.data.chats.aaaaaaaa.ledger),300);
});

test('matched send binds its model even when the picker changes; a later reply tag corrects an assumption',async()=>{
 for(const mode of ['assumed','selected','astra']){
  const h=harness(),send=new Node('button'),picker=new Node('button');
  send.setAttribute('data-testid','send-button');picker.setAttribute('data-testid','model-switcher');
  if(mode!=='assumed'){picker.textContent=mode==='astra'?'GPT-6.2 Astra Medium':'GPT-6.2 Sol XHigh';h.body.append(picker);}
  await h.tick();h.events.click({isTrusted:true,target:send});
  picker.textContent='GPT-6.2 Astra High';
  const u=message('sent-u'),a=message('sent-a','answer','assistant');
  u.compareDocumentPosition=node=>node===a?4:2;
  const timer=new Node('button');timer.setAttribute('aria-label','Thought for 30s');a.append(timer);
  h.main.append(u,a);h.mutate();await h.tick();
  const reading=()=>h.data.chats.aaaaaaaa.ledger.find(row=>row[0]===C.fingerprint('assistant','m:sent-a'));
  assert.equal(reading()[4],{assumed:'assumed-sol62',selected:'selected-sol62',astra:'selected-astra62'}[mode]);
  assert.equal(C.timingTokens([reading()]),mode==='astra'?1500:2700);
  a.setAttribute('data-message-model-slug','gpt-6.2-astra');h.mutate(a);await h.tick();
  assert.equal(C.timingTokens([reading()]),1500);
  assert.equal(reading()[4],'reported-astra62');
 }
});

test('coding workload and picker changes stay out of the visible warning',async()=>{
 const mounted=[],ledger=[],pairs=[];
 for(let i=1;i<=3;i++){
  const u=message('u'+i,'test'),a=message('a'+i,'','assistant'),pre=new Node('pre');
  pre.textContent='compile_example();\n'.repeat(42);a.append(pre);mounted.push(u,a);
  const uid=C.fingerprint('user','m:u'+i),aid=C.fingerprint('assistant','m:a'+i);
  ledger.push([uid,1,1],[aid,C.approximateTokens(pre.textContent),0]);pairs.push([i,uid,aid,'foreground']);
 }
 const h=harness(mounted);
 h.data.chats.aaaaaaaa={tokens:55000,userTurns:3,messages:6,ledger,replyPairs:pairs};
 const picker=new Node('button');picker.setAttribute('data-testid','model-switcher');picker.textContent='GPT-6.2 Sol High';h.body.append(picker);
 await h.tick();h.mutate();await h.tick();assert.doesNotMatch(h.ui().querySelector('.compactNote').textContent,/Next coding reply/);
 assert.doesNotMatch(h.ui().querySelector('.compactNote').textContent,/Two more coding/);
 const effort=h.ui().querySelector('.compact').querySelector('select[aria-label="Thinking effort for this chat"]');
 assert.deepEqual(effort.children.map(o=>o.value),['','none','minimal','low','medium','high','extra-high','max','ultra','persistent','instant','standard','extended','light','heavy']);
 assert.equal(h.ui().querySelector('.detectedEffort').textContent,'High');
 await chooseTimingProfile(h,'gpt-6.2-sol','extra-high');await h.tick();
 assert.doesNotMatch(h.ui().querySelector('.compactNote').textContent,/Sol extra-high/);
 assert.equal(h.data.settings.solEffort,undefined);
 await returnToAuto(h);
 assert.doesNotMatch(h.ui().querySelector('.compactNote').textContent,/Two more coding/);
 picker.textContent='GPT-6.2 Sol XHigh';h.mutate(picker);await h.tick();
 assert.doesNotMatch(h.ui().querySelector('.compactNote').textContent,/Sol extra-high/);
 assert.match(h.ui().querySelector('.compactCounts').textContent,/55K visible tokens/);
 picker.textContent='GPT-6.2 Astra Medium';h.mutate(picker);await h.tick();
 assert.doesNotMatch(h.ui().querySelector('.compactNote').textContent,/Next coding reply/);
 assert.doesNotMatch(h.ui().querySelector('.compactNote').textContent,/Two more coding/);
});

test('per-chat choice binds at send, survives a mid-reply change and yields to the reply label',async()=>{
 const h=harness(),send=new Node('button'),picker=new Node('button');
 send.setAttribute('data-testid','send-button');picker.setAttribute('data-testid','model-switcher');
 picker.textContent='GPT-6.2 Sol High';h.body.append(picker);
 await h.tick();
 await chooseTimingProfile(h,'gpt-6.2-astra','high');await h.tick();
 h.events.click({isTrusted:true,target:send});
 await returnToAuto(h);
 const u=message('manual-u'),a=message('manual-a','answer','assistant');
 u.compareDocumentPosition=node=>node===a?4:2;
 const timer=new Node('button');timer.setAttribute('aria-label','Thought for 60s');a.append(timer);
 h.main.append(u,a);h.mutate();await h.tick();
 const reading=()=>h.data.chats.aaaaaaaa.ledger.find(row=>row[0]===C.fingerprint('assistant','m:manual-a'));
 assert.equal(reading()[4],'manual-astra62');assert.equal(C.timingTokens([reading()]),3000);
 a.setAttribute('data-message-model-slug','gpt-6.2-sol');h.mutate(a);await h.tick();
 assert.equal(reading()[4],'reported-sol62');assert.equal(C.timingTokens([reading()]),5400);
});
test('a returning tab uses the model saved on the matched send, even if this chat now uses another',async()=>{
 const u=message('return-u'),a=message('return-a','answer','assistant'),h=harness([u,a]);
 u.compareDocumentPosition=node=>node===a?4:2;
 const uid=C.fingerprint('user','m:return-u'),aid=C.fingerprint('assistant','m:return-a');
 const timer=new Node('button');timer.setAttribute('aria-label','Thought for 30s');a.append(timer);
 h.data.chats.aaaaaaaa={chatModel:'gpt-6.2-astra',ledger:[[uid,100,1]],tokens:100,messages:1,userTurns:1,replyPairs:[[1,uid,null,'open','gpt-6.2-sol']]};
 await h.tick();h.events.pageshow();await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.ledger.find(row=>row[0]===aid)[4],'manual-sol62');
});

test('collapsed card shows the fallback, reads a named composer model and opens settings directly',async()=>{
 const h=harness(),form=new Node('form'),control=new Node('button');
 control.setAttribute('data-composer-navigation-target','reasoning');control.textContent='High';
 form.append(control);h.body.append(form);await h.tick();
 const card=h.ui().querySelector('.compact');
 assert.equal(card.querySelector('.detectedModel').textContent,'6.2 Sol (default)');
 control.textContent='GPT-6.2 Astra High';h.mutate(control);await h.tick();
 assert.equal(card.querySelector('.detectedModel').textContent,'6.2 Astra (picker)');
 await chooseTimingProfile(h,'gpt-6.2-sol','high');await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.chatModel,'gpt-6.2-sol');
 assert.equal(h.data.settings.collapsed,true);
 await h.button('Settings').onclick();await h.tick();
 assert.equal(h.data.settings.collapsed,false);
 assert.equal(h.ui().querySelectorAll('summary').find(n=>n.textContent==='Settings').parentElement.open,true);
 assert.equal(h.ui().querySelectorAll('select[aria-label="Model for this chat"]').length,1);
});

test('detail sections share space, retain access to an active history scan and collapse to the summary',async()=>{
 const h=harness();await h.tick();await h.button('Details').fire('click');
 const panel=h.ui().querySelector('.panelScroll'),header=h.ui().querySelector('header');
 assert.ok(!panel.contains(header));assert.ok(header.contains(h.button('Less')));
 const main=h.ui().querySelectorAll('details[name="handoff-section"]');assert.equal(main.length,6);
 const history=h.ui().querySelector('.historyDisclosure');history.open=true;
 main[0].open=true;main[0].ontoggle();
 main[1].open=true;main[1].ontoggle();assert.equal(main[0].open,false);assert.equal(history.open,true);
 panel.scrollTop=240;await h.button('Less').fire('click');assert.equal(panel.scrollTop,0);
});

test('late Worked for 3m 36s updates the meter once and yields to a separate thinking timer',async()=>{
 const turn=new Node('article');turn.setAttribute('data-turn-key','work-turn-001');
 const answer=message('work-a','answer','assistant');answer.setAttribute('data-message-model-slug','gpt-6.2-astra');
 const work=new Node('button');work.textContent='Working';turn.append(work,answer);
 const h=harness([turn]);await h.tick();
 work.textContent='Worked for 3m 36s';h.mutate(work);await h.tick();
 const total=()=>C.timingTokens(h.data.chats.aaaaaaaa.ledger);
 assert.equal(total(),2376);
 verifyTimingPanel(h,2,2376);
 h.mutate(work);await h.tick();assert.equal(total(),2376);
 const thought=new Node('button');thought.setAttribute('aria-label','Thought for 12s');answer.append(thought);
 h.mutate(answer);await h.tick();assert.equal(total(),600);
 thought.remove();h.mutate(answer);await h.tick();assert.equal(total(),600);
});

const {worker:timingWorker}=require('./worker-entry.cjs');
test('degradation checkpoint lets the user keep tracking until a later length block',async()=>{
 const options={id:'test-extension',url:'chrome-extension://test-extension/options.html'};
 const w=timingWorker();await w.send({type:'research-enable',enabled:true},options);
 const h=harness([message('degradation-1')],'/c/aaaaaaaa',false,false,w);await h.tick();
 h.main.append(message('degradation-2'));h.mutate();await h.tick();
 const marker=h.button('Degradation noticed');assert.ok(marker);assert.equal(marker.disabled,false);
 marker.onclick({isTrusted:false});await h.tick();assert.equal(h.requests.some(m=>m.kind==='D'),false);
 marker.onclick({isTrusted:true});await h.tick();
 assert.match(h.ui().textContent,/First degradation checkpoint saved/);
 const report=async()=> (await w.send({type:'research-export'},options)).report;
 assert.equal((await report()).eventStudy.degradationToClosure[0].closure,null);
 for(let i=3;i<=5;i++){h.main.append(message('degradation-'+i));h.mutate();await h.tick();}
 marker.onclick({isTrusted:true});await h.tick();
 h.button('Length blocked').onclick({isTrusted:true});await h.tick();
 const {eventStudy,cases}=await report(),episode=eventStudy.degradationToClosure[0];
 assert.deepEqual(eventStudy.cases[0].events.filter(e=>['D','C','M'].includes(e.kind)).map(e=>[e.kind,e.u]),[['D',2],['C',5]]);
 assert.deepEqual([episode.onset.turn,episode.closure.turn,episode.turnsBetween],[2,5,3]);
 assert.deepEqual([episode.onset.priorForecast.turn,episode.closure.priorForecast.turn],[1,4]);
 assert.equal(cases[0].outcome,null);
});

test('an explicit length notice records one prospective C for the right chat and exports the evidence',async()=>{
 const options={id:'test-extension',url:'chrome-extension://test-extension/options.html'};
 const w=timingWorker({chm4_meta:{epoch:'current'}});
 await w.send({type:'research-enable',enabled:true},options);
 const a=message('user-a','x'.repeat(400));
 const h=harness([a],'/c/aaaaaaaa',false,false,{
  send:m=>w.send(m,{id:'test-extension',frameId:0,tab:{id:1},url:'https://chatgpt.com'+h.location.pathname})
 });await h.tick();
 const alert=()=>{const n=new Node('div');n.setAttribute('role','alert');
  n.textContent="You’ve reached the maximum length for this conversation, but you can keep talking by starting a new chat.";return n;};
 const outcomes=async()=>((await w.send({type:'research-export'},options)).report.eventStudy.cases.flatMap(c=>c.events)).filter(e=>e.kind==='C');
 const quote=alert();a.append(quote);h.mutate(quote);await h.tick();
 const notice=alert();notice.style.visibility='hidden';h.body.append(notice);h.mutate(notice);await h.tick();
 assert.deepEqual(await outcomes(),[]);
 notice.style.visibility='visible';h.mutate(notice);await h.tick();
 let events=await outcomes();assert.equal(events.length,1);
 assert.deepEqual([events[0].source,events[0].t,events[0].u,events[0].planningBasis],['chatgpt-notice',127,1,'visible']);
 h.mutate(notice);await h.tick();
 h.location.pathname='/c/bbbbbbbb';h.main.textContent='';h.main.append(message('user-b','x'.repeat(800)));
 h.events['navigation:currententrychange']();await h.tick();
 events=await outcomes();assert.equal(events.length,1);
 const report=(await w.send({type:'research-export'},options)).report;
 assert.ok(report.cases.some(c=>c.outcome?.source==='chatgpt-notice'&&c.outcome.code==='C'));
});

test('handoff readiness copies a continuity check and persists only the checkpoint for that chat',async()=>{
 const options={id:'test-extension',url:'chrome-extension://test-extension/options.html'};
 const w=timingWorker({chm4_meta:{epoch:'current'}});
 const h=harness([message('aa')],'/c/aaaaaaaa',false,false,w);await h.tick();
 await h.button('Copy continuity check').onclick({isTrusted:true});
 await h.tick(10);
 assert.match(h.ui().querySelector('textarea').value,/objective[\s\S]*requirements[\s\S]*verified[\s\S]*next/i);
 const click=()=>h.button('Checkpoint verified').onclick({isTrusted:true});
 h.button('Checkpoint verified').onclick({isTrusted:false});await h.tick();
 assert.equal(w.db().chm4_chat_aaaaaaaa.handoffCheckpoint,undefined);
 click();await h.tick();
 assert.deepEqual(Object.keys(w.db().chm4_chat_aaaaaaaa.handoffCheckpoint).sort(),['at','turn']);
 assert.equal(w.db().chm4_chat_aaaaaaaa.handoffCheckpoint.turn,1);
 const restarted=timingWorker(w.db());
 const next=harness([message('aa'),message('bb')],'/c/aaaaaaaa',false,false,restarted);await next.tick();
 assert.match(next.ui().textContent,/Verified at turn 1 · 1 observed turn since/);
 // Scope this test worker's sender to the second route.
 const scoped=harness([message('cc')],'/c/bbbbbbbb',false,false,{
  send:m=>restarted.send(m,{id:'test-extension',frameId:0,tab:{id:2},url:'https://chatgpt.com/c/bbbbbbbb'})
 });await scoped.tick();
 assert.match(scoped.ui().textContent,/No verified checkpoint for this chat/);
 const backup=(await restarted.send({type:'backup-export'},options)).backup;
 assert.equal(backup.payload.chats.aaaaaaaa.handoffCheckpoint,undefined);
 assert.equal(backup.payload.chats.aaaaaaaa.userTurns,2);
});

function autoSwitch(h){return h.ui().querySelector('.autoSwitch');}
async function beginManual(h){
 const toggle=h.ui().querySelector('.trackingToggle');
 if(autoSwitch(h).getAttribute('aria-checked')==='true')await autoSwitch(h).fire('click');
 else if(toggle.getAttribute('aria-expanded')!=='true')await toggle.fire('click');
 assert.doesNotMatch(h.ui().querySelector('.manualFields').className,/hidden/);
}
async function chooseTimingProfile(h,model,effort){
 await beginManual(h);
 const all=h.ui().querySelector('input[id="all-tracking-choices"]');
 all.checked=true;await all.fire('change');
 for(const [key,value] of [['model',model],['effort',effort]]){
  const field=h.ui().querySelector('select[id="chat-'+key+'"]');
  field.value=value;
  assert.ok(!field.disabled&&field.children.some(o=>o.value===field.value&&!o.disabled));
  await field.fire('change');
 }
 assert.equal(h.ui().querySelector('.saveManual').disabled,false);
 await h.ui().querySelector('.saveManual').fire('click');await h.tick(100);
 assert.equal(autoSwitch(h).getAttribute('aria-checked'),'false');
}
// Replay the old per-session message for cross-version and stale-tab tests.
async function legacySession(h,mode){
 const id='aaaaaaaa', {epoch,record}=await h.send({type:'get',id});
 const response=await h.send({type:'chat-session',id,epoch,revision:record.revision,expected:record.sessionMode||'unknown',session:mode});
 assert.ok(response.ok&&!response.stale);
 h.change('chm4_chat_'+id,response.record);
 await h.tick(200);
}
async function returnToAuto(h){
 assert.equal(autoSwitch(h).getAttribute('aria-checked'),'false');
 await autoSwitch(h).fire('click');await h.tick();
 assert.equal(autoSwitch(h).getAttribute('aria-checked'),'true');
}
function beginTimingTurn(h,id){
 const send=new Node('button');send.setAttribute('data-testid','send-button');
 h.events.click({isTrusted:true,target:send});
 const u=message('u'+id,'aaaa'),a=message('a'+id,'bbbb','assistant');
 u.compareDocumentPosition=n=>h.main.children.indexOf(n)>h.main.children.indexOf(u)?4:2;
 h.main.append(u);h.mutate();
 return a;
}
function attachClock(h,a,label){
 const clock=new Node('button');clock.setAttribute('aria-label',label);a.append(clock);
 if(!a.parentElement)h.main.append(a);
 h.mutate(a);return clock;
}
function verifyTimingPanel(h,visible,expected){
 const text=h.ui().querySelector('.stats').textContent;
 assert.ok(text.includes('Timing estimate ~'+expected.toLocaleString()+' · Combined research estimate ~'+(visible+expected).toLocaleString()),text);
 assert.doesNotMatch(h.ui().querySelector('.compactCounts').textContent,/timing|combined/i);
}
// Independent rounded coding-run reasoning/wall-time rates. Astra's transferred
// rows scale the Sol rates by 50/90. Expected numbers never call the estimator.
const profiles=[
 ['gpt-6.2-sol',[432,3888,9936,12312,15768]],
 ['gpt-6.2-astra',[216,2376,5616,6912,8856]]
];
for(const [model,expected] of profiles)for(const [i,effort] of ['low','medium','high','extra-high','max'].entries()){
 test('worker, storage and panel replay 216s for '+model+' '+effort,async()=>{
  const w=timingWorker(),h=harness(undefined,undefined,false,false,w);await h.tick();
  await chooseTimingProfile(h,model,effort);
  const a=beginTimingTurn(h,'1');await h.tick();attachClock(h,a,'Worked for 3m 36s');await h.tick();
  const saved=w.db().chm4_chat_aaaaaaaa;
  assert.equal(saved.tokens,102);assert.deepEqual(saved.ledger.at(-1).slice(3,5),[216,'work-clock']);
  verifyTimingPanel(h,102,expected[i]);
  const again=harness([message('first'),message('u1','aaaa'),a],undefined,false,false,timingWorker(w.db()));
  await again.tick();verifyTimingPanel(again,102,expected[i]);
  attachClock(again,a,'Thought for 3m 36s');await again.tick();
  verifyTimingPanel(again,102,model==='gpt-6.2-sol'?19440:10800);
 });
}

for(const [label,rate,origin,header] of [
 ['GPT-6.2 Sol High',46,'picker'],['GPT-6.2 Astra High',26,'picker'],
 ['Current model hidden',46,'default'],['Sol High',46,'picker','GPT-6.2'],
 ['Astra High',26,'picker','GPT-6.2'],['High',46,'default','GPT-6.2']
]){
 test('first Work reply keeps the fresh composer selection for '+label,async()=>{
  const sender={id:'test-extension',url:'chrome-extension://test-extension/options.html'};
  const w=timingWorker();
  await w.send({type:'research-enable',enabled:true},sender);
  const h=harness([],'/',false,false,w);
  const form=new Node('form'),picker=new Node('button'),composer=new Node('textarea');
  picker.setAttribute('data-composer-navigation-target','reasoning');picker.textContent=label;
  if(header){
    const chooser=new Node('button');chooser.setAttribute('data-testid','model-switcher');chooser.textContent=header;h.body.append(chooser);
  }
  if(label==='High')picker.setAttribute('data-selected-reasoning-effort','high');
  composer.tagName='TEXTAREA';composer.setAttribute('id','prompt-textarea');composer.value='zeph';
  form.append(picker,composer);h.body.append(form);
  await h.tick();h.document.activeElement=composer;
  if(rate===46)h.events.keydown({isTrusted:true,key:'Enter',target:composer});
  else{
    const send=new Node('button');send.setAttribute('data-testid','send-button');form.append(send);
    h.events.click({isTrusted:true,target:send});
  }
  h.location.pathname='/c/aaaaaaaa';h.events['navigation:currententrychange']();
  picker.textContent='GPT-6.2 Sol Low';
  const user=message('first-user',origin==='default'?'Attached file':'zeph'),a=message('first-reply','bbbb','assistant');
  let u=user;
  if(origin==='default'){
    u=new Node('div');u.setAttribute('data-user-message-bubble','true');u.textContent='zeph';user.append(u);
  }
  u.compareDocumentPosition=node=>node===a?4:2;
  h.main.append(user);h.mutate();await h.tick();
  await h.tick(355000);
  attachClock(h,a,'Worked for 5m 55s');await h.tick();
  const d=JSON.parse(h.ui().querySelector('pre').textContent);
  assert.deepEqual(d.timingTotals,{visible:2,timing:355*rate,total:2+355*rate});
  const r=d.recentTiming.at(-1);
  assert.deepEqual([r.seconds,r.rate,r.effort,r.effortSource,r.rule],[355,rate,'high',label==='High'?'picker':origin,'work-profile']);
  const summary=(await w.send({type:'usage-summary'},sender)).summary;
  assert.deepEqual([summary.estimatedTimingTokens,summary.estimatedTotalTokens],[355*rate,2+355*rate]);
  const research=(await w.send({type:'research-export'},sender)).report.cases[0].samples[0];
  assert.deepEqual([research.replyTiming.seconds,research.replyTiming.rate,research.replyTiming.estimatedTokens],[355,rate,355*rate]);
  const backup=(await w.send({type:'backup-export'},sender)).backup;
  const ledger=backup.payload.chats.aaaaaaaa.ledger;
  assert.deepEqual(ledger.at(-1).slice(3,5),[355,'work-clock']);
  assert.equal(JSON.stringify(backup).includes('zeph'),false);
 });
}

test('fresh send selection cannot attach to another conversation with a different prompt',async()=>{
 const h=harness([],'/'),form=new Node('form'),picker=new Node('button'),composer=new Node('textarea');
 picker.setAttribute('data-composer-navigation-target','reasoning');picker.textContent='GPT-6.2 Astra Max';
 composer.tagName='TEXTAREA';composer.setAttribute('id','prompt-textarea');composer.value='expected prompt';
 form.append(picker,composer);h.body.append(form);await h.tick();
 h.document.activeElement=composer;h.events.keydown({isTrusted:true,key:'Enter',target:composer});
 h.location.pathname='/c/aaaaaaaa';h.events['navigation:currententrychange']();
 const u=message('other-user','different prompt'),a=message('other-reply','answer','assistant');
 u.compareDocumentPosition=node=>node===a?4:2;
 h.main.append(u);attachClock(h,a,'Worked for 5m 55s');await h.tick();
 const r=JSON.parse(h.ui().querySelector('pre').textContent).recentTiming.at(-1);
 assert.deepEqual([r.seconds,r.rate,r.point,r.model],[355,10,3550,null]);
});

test('send-time attribution survives a pending model switch, worker restart, late clock and backup restore',async()=>{
 const options={id:'test-extension',url:'chrome-extension://test-extension/options.html'};
 let w=timingWorker(),h=harness(undefined,undefined,false,false,w);await h.tick();
 await chooseTimingProfile(h,'gpt-6.2-astra','high');
 const first=beginTimingTurn(h,'first');await h.tick();
 await chooseTimingProfile(h,'gpt-6.2-sol','max');
 const oldUser=h.main.children.at(-1);
 // A different content instance and a fresh worker see the first answer.
 w=timingWorker(w.db());h=harness([...h.main.children],undefined,false,false,w);
 oldUser.compareDocumentPosition=node=>h.main.children.indexOf(node)>h.main.children.indexOf(oldUser)?4:2;
 await h.tick();h.main.append(first);h.mutate();await h.tick();
 verifyTimingPanel(h,102,0);
 for(let n=2;n<=5;n++){
  const a=beginTimingTurn(h,n);await h.tick();attachClock(h,a,'Worked for 3m 36s');await h.tick();
  verifyTimingPanel(h,100+2*n,15768*(n-1));
 }
 // The first pair has left the three-reply cache. Its late timer must still use Astra High.
 attachClock(h,first,'Worked for 3m 36s');await h.tick();
 verifyTimingPanel(h,110,68688);
 h.mutate();await h.tick();verifyTimingPanel(h,110,68688);
 // New pins need no session. Replay a schema 11 historical profile too.
 const legacy=structuredClone(w.db());legacy.chm4_chat_aaaaaaaa.sessionMode='chat';
 for(const [source,schema] of [[w,10],[timingWorker(legacy),11]]){
  const backup=(await source.send({type:'backup-export'},options)).backup;
  assert.equal(backup.schemaVersion,schema);
  const restored=timingWorker();
  const preview=await restored.send({type:'backup-check',backup},options);
  assert.ok(preview.ok);
  const imported=await restored.send({type:'backup-import',backup,confirm:'REPLACE'},options);
  assert.ok(imported.ok,JSON.stringify(imported));
  const mounted=[...h.main.children];h=harness(mounted,undefined,false,false,restored);await h.tick();
  verifyTimingPanel(h,110,68688);
 }
 attachClock(h,first,'Thought for 12s');await h.tick();verifyTimingPanel(h,110,63672);
});

test('research export uses the saved reply clock after it leaves the recent pair window',async()=>{
 const options={id:'test-extension',url:'chrome-extension://test-extension/options.html'};
 const w=timingWorker();
 await w.send({type:'research-enable',enabled:true},options);
 const h=harness(undefined,undefined,false,false,w);await h.tick();
 await chooseTimingProfile(h,'gpt-6.2-astra','high');
 const first=beginTimingTurn(h,'research');await h.tick();
 attachClock(h,first,'Worked for 3m 36s');await h.tick();
 const exportSample=async()=>{
   const response=await w.send({type:'research-export'},options);
   return response.report.cases[0].samples.find(s=>s.userTurns===2);
 };
 const work=(await exportSample()).replyTiming;
 assert.deepEqual([work?.clock,work?.seconds,work?.model,work?.effort,work?.rate,work?.estimatedTokens],
   ['work-clock',216,'gpt-6.2-astra','high',26,5616]);
 await chooseTimingProfile(h,'gpt-6.2-sol','max');
 for(let i=0;i<3;i++){
   const a=beginTimingTurn(h,'research-'+i);await h.tick();
   attachClock(h,a,'Worked for 1s');await h.tick();
 }
 assert.equal(w.db().chm4_chat_aaaaaaaa.replyPairs[0][0],3);
 attachClock(h,first,'Thought for 12s');await h.tick();
 verifyTimingPanel(h,108,819);
 const corrected=await exportSample();
 assert.deepEqual([corrected.replyTiming.clock,corrected.replyTiming.seconds,corrected.replyTiming.rate,corrected.replyTiming.estimatedTokens],
   ['reported',12,50,600]);
 assert.equal(JSON.stringify(corrected).includes(C.fingerprint('assistant','m:aresearch')),false);
});

test('historical Work uses only reply evidence and updates the exact displayed sum after a late label',async()=>{
 const a=message('past','bbbb','assistant'),w=timingWorker(),h=harness([a],undefined,false,false,w);
 await h.tick();await chooseTimingProfile(h,'gpt-6.2-astra','max');
 attachClock(h,a,'Worked for 3m 36s');await h.tick();verifyTimingPanel(h,1,2160);
 a.setAttribute('data-message-model-slug','gpt-6.2-sol');a.setAttribute('data-message-reasoning-effort','xhigh');h.mutate(a);await h.tick();
 verifyTimingPanel(h,1,12312);
 const d=JSON.parse(h.ui().querySelector('pre').textContent);
 assert.deepEqual(d.mountedClocks,{recognized:1,associatedReplies:1});
 assert.deepEqual(d.timingTotals,{visible:1,timing:12312,total:12313});
 const r=d.recentTiming.at(-1);
 assert.deepEqual([r.model,r.effort,r.modelSource,r.effortSource,r.seconds,r.rate,r.point],
   ['gpt-6.2-sol','extra-high','reply','reply',216,57,12312]);
 await chooseTimingProfile(h,'gpt-6.2-astra','low');verifyTimingPanel(h,1,12312);
});

test('legacy tabs preserve the active planning controls and export the policy observed at closure',async()=>{
 const options={id:'test-extension',url:'chrome-extension://test-extension/options.html'};
 const u=message('session-user','aaaa'),a=message('session-assistant','bbbb','assistant');
 const uid=C.fingerprint('user','m:session-user'),aid=C.fingerprint('assistant','m:session-assistant');
 const ledger=[[uid,100399,1],[aid,1,0,100,'work-clock','gpt-6.2-sol/high/picker/picker']];
 const saved={tokens:100400,userTurns:1,messages:2,ledger,replyPairs:[[1,uid,aid,'foreground']]};
 const w=timingWorker({chm4_meta:{epoch:'current'},chm4_chat_aaaaaaaa:saved});
 await w.send({type:'research-enable',enabled:true},options);
 const h=harness([u,a],'/c/aaaaaaaa',false,false,w);await h.tick();
 const choose=async value=>{await legacySession(h,value);await h.tick();};
 const read=()=>JSON.parse(h.ui().querySelector('pre').textContent);
 assert.equal(read().budgetSource,'default');assert.equal(read().planningPolicy.tokenBudget,100000);
 assert.equal(h.ui().querySelector('.headerStatus').textContent,'Plan 100%');
 await choose('work');
 assert.deepEqual(read().planningPolicy,{basis:'visible',tokenBudget:150000,turnBudget:180,warnPercent:70,criticalPercent:90});
 assert.equal(h.ui().querySelector('.headerStatus').textContent,'Plan 67%');
 assert.deepEqual(read().timingTotals,{visible:100400,timing:4600,total:105000});
 await h.button('Length blocked').onclick({isTrusted:true});await h.tick();
 const edit=async(key,value)=>{
  const field=h.ui().querySelector('input[id="'+key+'"]');field.value=value;
  await field.fire('change');await h.tick();
 };
 for(const [key,value] of [['workTokenBudget','200000'],['workTurnBudget','240'],['workWarnPercent','60'],['workCriticalPercent','85']])await edit(key,value);
 assert.deepEqual(read().planningPolicy,{basis:'visible',tokenBudget:200000,turnBudget:240,warnPercent:60,criticalPercent:85});
 assert.equal(h.ui().querySelector('.headerStatus').textContent,'Plan 50%');
 await choose('chat');
 assert.deepEqual(read().planningPolicy,{basis:'visible',tokenBudget:100000,turnBudget:180,warnPercent:70,criticalPercent:90});
 await edit('tokenBudget','120000');
 assert.equal(h.ui().querySelector('.headerStatus').textContent,'Plan 84%');
 await choose('work');
 assert.equal(h.ui().querySelector('.headerStatus').textContent,'Plan 50%');
 const study=(await w.send({type:'research-export'},options)).report;
 const blocked=study.eventStudy.cases[0].events.find(e=>e.kind==='C');
 assert.deepEqual([blocked.sessionMode,blocked.policy,blocked.t,blocked.estimatedTimingTokens,blocked.estimatedTotalTokens],
  ['unknown',[150000,180,70,90],100400,4600,105000]);
 assert.equal(study.cases[0].currentSessionMode,'unknown');assert.equal(study.cases[0].savedSessionMode,'work');
 assert.ok(study.eventStudy.comparisonBySessionMode.work);
 const summary=(await w.send({type:'usage-summary'},options)).summary;
 assert.equal(summary.bySessionMode.work.estimatedTotalTokens,105000);
 assert.equal(summary.bySessionMode.chat.conversations,0);
 const backup=(await w.send({type:'backup-export'},options)).backup;
 assert.equal(backup.schemaVersion,11);assert.equal(backup.payload.chats.aaaaaaaa.sessionMode,'work');
 assert.deepEqual(backup.payload.chats.aaaaaaaa.ledger,ledger);
 const restored=timingWorker();
 assert.equal((await restored.send({type:'backup-import',backup,confirm:'REPLACE'},options)).ok,true);
 const again=harness([u,a],'/c/aaaaaaaa',false,false,restored);await again.tick();
 const restoredReading=JSON.parse(again.ui().querySelector('pre').textContent);
 assert.deepEqual(restoredReading.planningPolicy,read().planningPolicy);
 assert.deepEqual(restoredReading.timingTotals,read().timingTotals);
});

test('last visible Work picker survives reload and backup and drives new timing only when needed',async()=>{
 const options={id:'test-extension',url:'chrome-extension://test-extension/options.html'};
 const w=timingWorker(),h=harness(undefined,undefined,false,false,w);
 const picker=new Node('button');picker.setAttribute('data-composer-navigation-target','reasoning');
 picker.textContent='GPT-6.2 Astra Max';h.body.append(picker);
 await h.tick();
 assert.deepEqual(w.db().chm4_chat_aaaaaaaa.lastPicker,{model:'gpt-6.2-astra',effort:'max'});
 const savedCounts=C.readCounts(w.db().chm4_chat_aaaaaaaa);
 const restarted=timingWorker(w.db());
 assert.equal((await restarted.send({type:'research-enable',enabled:true},options)).ok,true);
 const reopened=harness(undefined,undefined,false,false,restarted);
 await reopened.tick();
 const label=id=>reopened.ui().querySelector(id==='model'?'.detectedModel':'.detectedEffort').textContent;
 assert.match(label('model'),/Astra \(last seen\)/);
 assert.match(label('effort'),/Max.*last seen/);
 const a=beginTimingTurn(reopened,'savedPicker');await reopened.tick();
 attachClock(reopened,a,'Worked for 1m 40s');await reopened.tick();
 const d=JSON.parse(reopened.ui().querySelector('pre').textContent);
 const recent=d.recentTiming.at(-1);
 assert.deepEqual([recent.seconds,recent.model,recent.effort,recent.modelSource,recent.effortSource,recent.point],
   [100,'gpt-6.2-astra','max','saved','saved',4100]);
 assert.equal(d.timingTotals.visible,savedCounts.tokens+2);
 const report=(await restarted.send({type:'research-export'},options)).report;
 const exported=report.cases[0].samples.at(-1).replyTiming;
 assert.deepEqual([exported.seconds,exported.estimatedTokens,exported.modelSource,exported.effortSource],
   [100,4100,'saved','saved']);

 const backup=(await restarted.send({type:'backup-export'},options)).backup;
 assert.equal(backup.schemaVersion,12);
 assert.equal(backup.payload.chats.aaaaaaaa.ledger.at(-1)[5],'gpt-6.2-astra/max/saved/saved');
 assert.equal((await restarted.send({type:'backup-check',backup:{...backup,schemaVersion:11}},options)).ok,false);
 const imported=timingWorker();
 assert.equal((await imported.send({type:'backup-import',backup,confirm:'REPLACE'},options)).ok,true);
 const restored=harness(undefined,undefined,false,false,imported);
 await restored.tick();
 assert.match(restored.ui().querySelector('.detectedModel').textContent,/Astra \(last seen\)/);
 assert.match(restored.ui().querySelector('.detectedEffort').textContent,/Max.*last seen/);
 assert.deepEqual(C.readCounts(imported.db().chm4_chat_aaaaaaaa),{tokens:savedCounts.tokens+2,userTurns:2,messages:3});
 verifyTimingPanel(restored,savedCounts.tokens+2,4100);
 await chooseTimingProfile(restored,'gpt-6.2-sol','high');
 const b=beginTimingTurn(restored,'overridePicker');await restored.tick();
 attachClock(restored,b,'Worked for 1m 40s');await restored.tick();
 const latest=JSON.parse(restored.ui().querySelector('pre').textContent).recentTiming.at(-1);
 assert.deepEqual([latest.model,latest.effort,latest.point],['gpt-6.2-sol','high',4600]);
 assert.deepEqual(imported.db().chm4_chat_aaaaaaaa.lastPicker,{model:'gpt-6.2-astra',effort:'max'});
});

const modelTestOptions={id:'test-extension',url:'chrome-extension://test-extension/options.html'};
const modelSelect=h=>h.ui().querySelector('select[id="chat-model"]');
const timingRow=h=>JSON.parse(h.ui().querySelector('pre').textContent).recentTiming.at(-1);

test('GPT-6.3 Astra manual tracking preserves raw clocks across exports and backup',async()=>{
 const w=timingWorker(),h=harness(undefined,undefined,false,false,w);
 await w.send({type:'research-enable',enabled:true},modelTestOptions);
 await h.tick();
 assert.ok(Array.from(modelSelect(h).children).some(option=>option.value==='gpt-6.3-astra'&&option.textContent==='GPT-6.3 Astra'));
 await chooseTimingProfile(h,'gpt-6.3-astra','medium');
 const a=beginTimingTurn(h,'new-astra');await h.tick();
 const clock=attachClock(h,a,'Worked for 2m 37s');await h.tick();
 assert.deepEqual([timingRow(h).model,timingRow(h).effort,timingRow(h).seconds,timingRow(h).rate,timingRow(h).point],
   ['gpt-6.3-astra','medium',157,null,0]);
 const before=h.ui().querySelectorAll('.metricValue').map(node=>node.textContent);
 clock.setAttribute('aria-label','Worked for 3m 11s');h.mutate(a);await h.tick();
 assert.deepEqual(h.ui().querySelectorAll('.metricValue').map(node=>node.textContent),before);
 assert.match(h.ui().textContent,/recorded in seconds only/);
 const {summary}=await w.send({type:'usage-summary'},modelTestOptions);
 assert.equal(summary.estimatedTimingTokens,0);
 assert.equal(summary.estimatedTotalTokens,summary.estimatedVisibleTextTokens);
 assert.equal(summary.unprofiledTimers,1);
 const {report}=await w.send({type:'research-export'},modelTestOptions);
 const sample=report.cases[0].samples.at(-1);
 assert.equal(sample.manualModelAtSend,'gpt-6.3-astra');
 assert.deepEqual(sample.replyTiming,{clock:'work-clock',seconds:191,model:'gpt-6.3-astra',effort:'medium',
   modelSource:'manual',effortSource:'manual',rule:'unprofiled-model',rate:null,estimatedTokens:null});
 const {backup}=await w.send({type:'backup-export'},modelTestOptions);
 assert.equal(backup.schemaVersion,13);
 assert.equal((await w.send({type:'backup-check',backup:{...backup,schemaVersion:12}},modelTestOptions)).ok,false);
 const restored=timingWorker();
 assert.equal((await restored.send({type:'backup-import',backup,confirm:'REPLACE'},modelTestOptions)).ok,true);
 const reopened=harness(undefined,undefined,false,false,restored);await reopened.tick();
 assert.equal(modelSelect(reopened).value,'gpt-6.3-astra');
 assert.equal(timingRow(reopened).seconds,191);
});

test('Auto tracks versioned labels and leaves bare Astra unresolved when no generation is visible',async()=>{
 const w=timingWorker(),h=harness(undefined,undefined,false,false,w);
 await w.send({type:'research-enable',enabled:true},modelTestOptions);
 const header=new Node('button'),composer=new Node('button');
 header.setAttribute('data-testid','model-switcher');header.textContent='GPT‑6.3 Astra';
 composer.setAttribute('data-composer-navigation-target','reasoning');composer.textContent='Astra · Light';
 h.body.append(header,composer);await h.tick();
 assert.equal(h.ui().querySelector('.detectedModel').textContent,'6.3 Astra (picker)');
 const a=beginTimingTurn(h,'astra-auto');await h.tick();
 attachClock(h,a,'Worked for 100s');await h.tick();
 assert.deepEqual(w.db().chm4_chat_aaaaaaaa.lastPicker,{model:'gpt-6.3-astra',effort:'light'});
 const {report}=await w.send({type:'research-export'},modelTestOptions);
 assert.equal(report.cases[0].samples.at(-1).selectedModelAtSend,'gpt-6.3-astra');
 assert.equal(report.cases[0].samples.at(-1).replyTiming.effort,'light');
 header.remove();
 h.observer.fn([{type:'childList',target:h.body,addedNodes:[],removedNodes:[header]}]);
 await h.tick();
 assert.match(h.ui().querySelector('.detectedModel').textContent,/Astra · version unknown/);
 assert.equal(w.db().chm4_chat_aaaaaaaa.lastPicker.model,'gpt-6.3-astra');
 composer.textContent='GPT-7.4 Terra High';h.mutate(composer);await h.tick();
 assert.match(h.ui().querySelector('.detectedModel').textContent,/7\.4 Terra \(picker\)/);
 assert.ok(Array.from(modelSelect(h).children).some(option=>option.value==='gpt-7.4-terra'));
 await chooseTimingProfile(h,'gpt-7.4-terra','high');
 assert.deepEqual(w.db().chm4_chat_aaaaaaaa.lastPicker,{model:'gpt-7.4-terra',effort:'high'});
 const restarted=timingWorker(w.db()),reopened=harness(undefined,undefined,false,false,restarted);await reopened.tick();
 assert.equal(modelSelect(reopened).value,'gpt-7.4-terra');
 assert.match(reopened.ui().querySelector('.detectedModel').textContent,/7\.4 Terra \(last seen\)/);
});

test('a later reply label prevents a new model from using the calibrated send-time rate',async()=>{
 const h=harness(undefined,undefined,false,false,timingWorker());await h.tick();
 await chooseTimingProfile(h,'gpt-6.2-astra','high');
 const a=beginTimingTurn(h,'retag');await h.tick();
 attachClock(h,a,'Worked for 100s');await h.tick();
 assert.deepEqual([timingRow(h).model,timingRow(h).rate,timingRow(h).point],['gpt-6.2-astra',26,2600]);
 a.setAttribute('data-message-model-slug','gpt-6.3-astra');h.mutate(a);await h.tick();
 const newer=timingRow(h);
 assert.deepEqual([newer.model,newer.modelSource,newer.effort,newer.seconds,newer.rate,newer.point],
   ['gpt-6.3-astra','reply',null,100,null,0]);
});

test('picker changes preserve same-model effort and stay attached to their own conversation',async()=>{
 const w=timingWorker(),h=harness(undefined,undefined,false,false,w);
 const picker=new Node('button');picker.setAttribute('data-testid','model-switcher');
 const change=async label=>{picker.textContent=label;h.mutate(picker);await h.tick();};
 picker.textContent='GPT-6.2 Sol High';h.body.append(picker);
 await h.tick();
 await change('GPT-6.2 Sol');
 assert.deepEqual(w.db().chm4_chat_aaaaaaaa.lastPicker,{model:'gpt-6.2-sol',effort:'high'});
 await change('GPT-6.2 Astra');
 assert.deepEqual(w.db().chm4_chat_aaaaaaaa.lastPicker,{model:'gpt-6.2-astra'});
 await change('GPT-6.2 Astra Low');
 const other=new Node('button');other.setAttribute('data-testid','model-selector');other.textContent='GPT-6.2 Sol Max';h.body.append(other);
 await change('GPT-6.2 Astra High');
 assert.deepEqual(w.db().chm4_chat_aaaaaaaa.lastPicker,{model:'gpt-6.2-astra',effort:'low'});
 other.remove();
 // The route changes before the old transcript and composer disappear.
 h.location.pathname='/c/bbbbbbbb';h.events['navigation:currententrychange']();await h.tick();
 assert.equal(w.db().chm4_chat_bbbbbbbb?.lastPicker,undefined);
 h.main.children[0].remove();h.main.append(message('second-chat'));await change('GPT-6.2 Sol Medium');
 assert.deepEqual(w.db().chm4_chat_bbbbbbbb.lastPicker,{model:'gpt-6.2-sol',effort:'medium'});
 assert.deepEqual(w.db().chm4_chat_aaaaaaaa.lastPicker,{model:'gpt-6.2-astra',effort:'low'});
});

test('a retained old composer must not replace the new chat saved picker while the transcript remounts',async()=>{
 const w=timingWorker({chm4_meta:{epoch:'current'},
   chm4_chat_bbbbbbbb:{lastPicker:{model:'gpt-6.2-astra',effort:'max'}}});
 const h=harness(undefined,undefined,false,false,w);
 const picker=new Node('button');picker.setAttribute('data-composer-navigation-target','reasoning');
 picker.textContent='GPT-6.2 Sol';h.body.append(picker);
 const effort=new Node('button');effort.setAttribute('data-testid','thinking-effort-selector');
 effort.setAttribute('data-composer-navigation-target','reasoning');
 effort.setAttribute('data-selected-reasoning-effort','high');
 effort.textContent='High';h.body.append(effort);await h.tick();
 assert.deepEqual(w.db().chm4_chat_aaaaaaaa.lastPicker,{model:'gpt-6.2-sol',effort:'high'});
 h.location.pathname='/c/bbbbbbbb';h.events['navigation:currententrychange']();
 h.main.children[0].remove();h.main.append(message('second-chat'));h.mutate();
 await h.tick();
 assert.deepEqual(w.db().chm4_chat_bbbbbbbb.lastPicker,{model:'gpt-6.2-astra',effort:'max'});
 const model=h.ui().querySelector('.detectedModel');
 assert.match(model.textContent,/Astra \(last seen\)/);
 const a=beginTimingTurn(h,'routePicker');await h.tick();
 attachClock(h,a,'Worked for 1m 40s');await h.tick();
 const reading=JSON.parse(h.ui().querySelector('pre').textContent).recentTiming.at(-1);
 assert.deepEqual([reading.modelSource,reading.effortSource,reading.point],['saved','saved',4100]);
 picker.textContent='GPT-6.2 Astra';h.mutate(picker);await h.tick();
 assert.deepEqual(w.db().chm4_chat_bbbbbbbb.lastPicker,{model:'gpt-6.2-astra',effort:'max'});
 effort.textContent='Low';effort.setAttribute('data-selected-reasoning-effort','low');h.mutate(effort);await h.tick();
 assert.deepEqual(w.db().chm4_chat_bbbbbbbb.lastPicker,{model:'gpt-6.2-astra',effort:'low'});
 assert.match(model.textContent,/Astra \(picker\)/);
 assert.deepEqual(w.db().chm4_chat_aaaaaaaa.lastPicker,{model:'gpt-6.2-sol',effort:'high'});
});

test('budget edits keep the active mode percentages current across a delayed reading',async()=>{
 const w=timingWorker({chm4_meta:{epoch:'current'},chm4_settings:{tokenBudget:200000,turnBudget:180},
   chm4_chat_aaaaaaaa:{tokens:396000,userTurns:244,messages:488,sessionMode:'chat'}});
 let holdRead=false,releaseRead;
 const bridge={async send(message){
  const reply=await w.send(message);
  if(holdRead&&message.type==='get'){
   holdRead=false;
   return new Promise(resolve=>{releaseRead=()=>resolve(reply);});
  }
  return reply;
 }};
 const h=harness(undefined,undefined,false,false,bridge);await h.tick();
 const meters=()=>h.ui().querySelectorAll('.metricValue').map(node=>node.textContent);
 assert.deepEqual(meters(),['198%','136%']);
 assert.match(h.ui().textContent,/default budget/);
 await legacySession(h,'work');await h.tick();
 assert.deepEqual(meters(),['264%','136%']);
 assert.match(h.ui().textContent,/sharing this saved budget/);
 holdRead=true;h.button('Check now').onclick();await h.tick(100);
 assert.equal(typeof releaseRead,'function');
 for(const [id,value] of [['workTokenBudget','450000'],['workTurnBudget','300']]){
  const field=h.ui().querySelector('input[id="'+id+'"]');field.value=value;
  await field.fire('change');await h.tick(100);
 }
 assert.deepEqual(meters(),['88%','81%']);
 // The storage event can be rendered before an already-computed worker reply.
 h.change('chm4_settings',w.db().chm4_settings);
 assert.deepEqual(meters(),['88%','81%']);
 releaseRead();await h.tick(200);
 assert.deepEqual(meters(),['88%','81%']);
 assert.deepEqual(JSON.parse(h.ui().querySelector('pre').textContent).planningPolicy,
  {basis:'visible',tokenBudget:450000,turnBudget:300,warnPercent:70,criticalPercent:90});
 assert.equal(JSON.parse(h.ui().querySelector('pre').textContent).timingTotals.total,396000);
 await legacySession(h,'chat');await h.tick();
 assert.deepEqual(meters(),['198%','136%']);
});

test('a delayed Chat snapshot cannot roll back an acknowledged Work choice before reload',async()=>{
 const w=timingWorker({chm4_meta:{epoch:'current'},
   chm4_settings:{tokenBudget:200000,turnBudget:180,workTokenBudget:450000,workTurnBudget:300},
   chm4_chat_aaaaaaaa:{tokens:409200,userTurns:248,messages:496,sessionMode:'chat'}});
 const delayed=[];let holdReads=false;
 const h=harness([],undefined,false,false,{async send(message){
  const reply=await w.send(message);
  if(holdReads&&message.type==='get')return new Promise(resolve=>{delayed.push(()=>resolve(reply));});
  return reply;
 }});
 const read=h=>[JSON.parse(h.ui().querySelector('pre').textContent).budgetSource,
   ...h.ui().querySelectorAll('.metricValue').map(node=>node.textContent)];
 const expectedWork=['saved','91%','83%'];
 await h.tick();
 assert.deepEqual(read(h),['default','205%','138%']);

 holdReads=true;h.button('Check now').onclick();await h.tick(100);
 assert.equal(delayed.length,1);
 // An older tab has just written its budget. Our own labels-only save
 // must acknowledge it without clearing it or allowing the stale read back.
 const update=await w.send({type:'chat-session',id:'aaaaaaaa',epoch:'current',revision:'',expected:'chat',session:'work'});
 assert.ok(update.ok&&!update.stale);
 await chooseTimingProfile(h,'gpt-6.2-sol','high');
 assert.equal(w.db().chm4_chat_aaaaaaaa.sessionMode,'work');
 assert.deepEqual(read(h),expectedWork);
 h.change('chm4_chat_aaaaaaaa',w.db().chm4_chat_aaaaaaaa);
 delayed.shift()();await h.tick(100);
 assert.deepEqual(read(h),expectedWork);
 assert.equal(delayed.length,1,'a fresh read should reconcile the discarded response');
 holdReads=false;delayed.shift()();await h.tick(100);
 assert.deepEqual(read(h),expectedWork);

 const reopened=harness([],undefined,false,false,timingWorker(w.db()));
 await reopened.tick();
 assert.deepEqual(read(reopened),expectedWork);
});

test('an in-flight read reconciles a session change saved by another tab',async()=>{
 const w=timingWorker({chm4_meta:{epoch:'current'},
   chm4_settings:{tokenBudget:200000,turnBudget:180,workTokenBudget:450000,workTurnBudget:300},
   chm4_chat_aaaaaaaa:{tokens:409200,userTurns:248,messages:496,sessionMode:'chat'}});
 let holdRead=false,releaseRead;
 const first=harness([],undefined,false,false,{async send(message){
  const reply=await w.send(message);
  if(holdRead&&message.type==='get'){
   holdRead=false;return new Promise(resolve=>{releaseRead=()=>resolve(reply);});
  }
  return reply;
 }});
 const second=harness([],undefined,false,false,w);
 const mode=h=>JSON.parse(h.ui().querySelector('pre').textContent).budgetSource;
 await first.tick();await second.tick();
 assert.equal(mode(first),'default');
 holdRead=true;first.button('Check now').onclick();await first.tick(100);
 assert.equal(typeof releaseRead,'function');
 await legacySession(second,'work');await second.tick();
 assert.equal(w.db().chm4_chat_aaaaaaaa.sessionMode,'work');
 const readsBefore=first.requests.filter(m=>m.type==='get').length;
 first.change('chm4_chat_aaaaaaaa',w.db().chm4_chat_aaaaaaaa);
 first.change('chm4_chat_aaaaaaaa',w.db().chm4_chat_aaaaaaaa);
 releaseRead();await first.tick(100);
 assert.equal(mode(first),'saved');
 assert.deepEqual(first.ui().querySelectorAll('.metricValue').map(node=>node.textContent),['91%','83%']);
 assert.equal(first.requests.filter(m=>m.type==='get').length,readsBefore+1);
});

for(const tagged of [false,true]){
 test('Sol High to Astra Medium switch preserves both research clocks, tagged='+tagged,async()=>{
  const w=timingWorker();
  await w.send({type:'research-enable',enabled:true},modelTestOptions);
  const h=harness(undefined,undefined,false,false,w);
  const picker=new Node('button');
  picker.setAttribute('data-testid','model-switcher');
  picker.textContent='GPT-6.2 Sol High';h.body.append(picker);await h.tick();
  const first=beginTimingTurn(h,'sol');await h.tick();
  attachClock(h,first,'Worked for 100s');await h.tick();
  picker.textContent='GPT-6.3 Astra Medium';h.mutate(picker);await h.tick();
  const second=beginTimingTurn(h,'astra');await h.tick();
  if(tagged)second.setAttribute('data-message-model-slug','gpt-6.3-astra');
  attachClock(h,second,'Worked for 80s');await h.tick();
  attachClock(h,second,'Thought for 12s');await h.tick();
  const restarted=timingWorker(w.db());
  const {report}=await restarted.send({type:'research-export'},modelTestOptions);
  const latest=report.cases[0].samples.at(-1).replyTiming;
  assert.equal(latest.modelSource,tagged?'reply':'picker');
  assert.equal(latest.effortSource,'picker');
  const readings=report.cases[0].samples.slice(-2).map(({replyTiming:t})=>[t.model,t.effort,t.seconds,t.rate,t.estimatedTokens]);
  assert.deepEqual(readings,[['gpt-6.2-sol','high',100,46,4600],['gpt-6.3-astra','medium',12,null,null]]);
  const {summary}=await restarted.send({type:'usage-summary'},modelTestOptions);
  assert.equal(summary.estimatedTimingTokens,4600);
 });
}

test('Astra 6.3 settings fallback survives backup without assuming a 6.2 effort',async()=>{
 const w=timingWorker(),h=harness(undefined,undefined,false,false,w);await h.tick();
 const setting=h.ui().querySelector('select[id="fallbackModel"]');
 assert.ok(Array.from(setting.children).some(option=>option.value==='gpt-6.3-astra'));
 setting.value='gpt-6.3-astra';await setting.fire('change');await h.tick();
 const {backup}=await w.send({type:'backup-export'},modelTestOptions);
 assert.equal(backup.schemaVersion,13);
 const restored=timingWorker();
 assert.equal((await restored.send({type:'backup-import',backup,confirm:'REPLACE'},modelTestOptions)).ok,true);
 const next=harness(undefined,undefined,false,false,restored);await next.tick();
 const a=beginTimingTurn(next,'fallback63');await next.tick();
 attachClock(next,a,'Thought for 10s');await next.tick();
 const t=timingRow(next);
 assert.deepEqual([t.model,t.effort,t.seconds,t.rate],['gpt-6.3-astra',null,10,null]);
});

test('a replacement clock updates the current research forecast only before a checkpoint',async()=>{
 const w=timingWorker();
 await w.send({type:'research-enable',enabled:true},modelTestOptions);
 const h=harness(undefined,undefined,false,false,w);await h.tick();
 await chooseTimingProfile(h,'gpt-6.2-sol','high');
 const a=beginTimingTurn(h,'late');await h.tick();
 h.main.append(a);h.mutate(a);await h.tick();
 const latest=async()=> (await w.send({type:'research-export'},modelTestOptions)).report.eventStudy.cases[0].events.filter(x=>x.kind==='reading').at(-1).forecast;
 attachClock(h,a,'Worked for 100s');await h.tick();
 assert.equal((await latest()).lifetime,4600);
 const direct=attachClock(h,a,'Thought for 12s');await h.tick();
 assert.equal((await latest()).lifetime,1080);
 h.button('Degradation noticed').onclick({isTrusted:true});await h.tick();
 direct.setAttribute('aria-label','Thought for 20s');h.mutate(a);await h.tick();
 assert.equal((await latest()).lifetime,1080);
});

test('seconds-only Astra exposes a raw clock but no timing vote before a length block',async()=>{
 const w=timingWorker();
 await w.send({type:'research-enable',enabled:true},modelTestOptions);
 const h=harness([],'/c/aaaaaaaa',false,false,w);
 h.main.append(message('first'));await h.tick();
 await chooseTimingProfile(h,'gpt-6.3-astra','medium');
 for(let i=1;i<=3;i++){
  const a=beginTimingTurn(h,'raw'+i);await h.tick();
  attachClock(h,a,'Worked for '+i+'m');await h.tick();
 }
 h.button('Degradation noticed').onclick({isTrusted:true});await h.tick();
 h.main.append(message('blocked'));h.mutate();await h.tick();
 h.button('Length blocked').onclick({isTrusted:true});await h.tick();
 const study=(await w.send({type:'research-export'},modelTestOptions)).report.eventStudy;
 const episode=study.degradationToClosure[0];
 assert.deepEqual(episode.closure.priorForecast.warnings,{visible:false,lifetime:null,recent:null,discounted:null,adaptive:null});
 assert.equal(episode.closure.priorForecast.replyClock.seconds,180);
 assert.equal(episode.onset.priorForecast.replyClock.seconds,120);
 assert.equal(study.comparison.allAvailable.lifetime.C.cases,0);
 assert.equal(study.comparison.timingAdded.lifetime.C.paired,0);
});

test('same-profile restore after verifying a checkpoint keeps research linked',async()=>{
 const w=timingWorker();
 await w.send({type:'research-enable',enabled:true},modelTestOptions);
 const h=harness(undefined,undefined,false,false,w);await h.tick();
 h.button('Checkpoint verified').onclick({isTrusted:true});await h.tick();
 const report=async()=> (await w.send({type:'research-export'},modelTestOptions)).report;
 const before=await report();
 assert.equal(before.cases.length,1);
 const {backup}=await w.send({type:'backup-export'},modelTestOptions);
 assert.ok((await w.send({type:'backup-import',backup,confirm:'REPLACE'},modelTestOptions)).ok);
 assert.equal(w.db().chm4_chat_aaaaaaaa.handoffCheckpoint.turn,1);
 assert.deepEqual((await report()).cases,before.cases);
 assert.equal((await report()).eventStudy.cases[0].linked,true);
});

test('completed untimed reply crossing the visible threshold agrees with the warning before D',async()=>{
 const w=timingWorker({chm4_meta:{epoch:"test"},chm4_settings:{tokenBudget:10000,turnBudget:100}});
 await w.send({type:'research-enable',enabled:true},modelTestOptions);
 const h=harness([message('initial','a'.repeat(26000))],'/c/aaaaaaaa',false,false,w);await h.tick();
 const a=message('long','b'.repeat(4000),'assistant');h.main.append(a);h.mutate(a);await h.tick();
 h.main.append(message('next'));h.mutate();await h.tick();
 h.button('Degradation noticed').onclick({isTrusted:true});await h.tick();
 const study=(await w.send({type:'research-export'},modelTestOptions)).report.eventStudy;
 const events=study.cases[0].events;
 assert.ok(events.some(e=>e.kind==='warning'&&e.u===1&&e.t===7500));
 assert.equal(study.degradationToClosure[0].onset.priorForecast.warnings.visible,true);
 assert.equal(events.find(e=>e.kind==='reading').forecast.visible,7500);
});

test('the prior forecast can cross a timing threshold without a new clock or visible warning',async()=>{
 const w=timingWorker({chm4_meta:{epoch:'test'},chm4_settings:{tokenBudget:10000,turnBudget:100}});
 await w.send({type:'research-enable',enabled:true},modelTestOptions);
 const h=harness([message('initial','a'.repeat(20000))],'/c/aaaaaaaa',false,false,w);await h.tick();
 await chooseTimingProfile(h,'gpt-6.2-sol','high');
 const a=beginTimingTurn(h,'grow');await h.tick();attachClock(h,a,'Worked for 40s');await h.tick();
 const reading=async()=> (await w.send({type:'research-export'},modelTestOptions)).report.eventStudy.cases[0].events.filter(e=>e.kind==='reading').at(-1);
 assert.equal((await reading()).forecast.warnings[1],false);
 const observations=()=>h.requests.filter(m=>m.kind==='observe').length;
 const before=observations();
 const extra=new Node('span');extra.textContent='c'.repeat(400);a.append(extra);h.mutate(a);await h.tick();
 assert.equal(observations(),before);
 extra.textContent='c'.repeat(1200);h.mutate(a);await h.tick();
 assert.equal(observations(),before+1);
 assert.equal(w.db().chm4_chat_aaaaaaaa.tokens,5302);
 assert.deepEqual((await reading()).forecast.warnings.slice(0,2),[false,true]);
});

for(const shape of ['plain','joined','separate','role']){
 test('Existing partial pins still follow each Astra effort through restart and export: '+shape,async()=>{
  const w=timingWorker({chm4_meta:{epoch:'old'},chm4_chat_aaaaaaaa:{sessionMode:'work',chatModel:'gpt-6.3-astra'}});await w.send({type:'research-enable',enabled:true},modelTestOptions);
  const h=harness(undefined,undefined,false,false,w);
  const form=new Node(shape==='role'?'div':'form'),editor=new Node('div'),button=new Node(shape==='role'?'div':'button');
  editor.setAttribute('id','prompt-textarea');editor.setAttribute('contenteditable','true');
  if(shape==='role')button.setAttribute('role','button');
  if(shape==='joined')button.setAttribute('data-composer-navigation-target','reasoning');
  form.append(editor,button);h.body.append(form);await h.tick();
  assert.match(h.ui().querySelector('.trackingSummary').textContent,/Partial/);
  const levels=['Medium','High','Extra high','Max','Medium'];
  const auto=()=>h.ui().querySelector('.detectedEffort').textContent;
  for(const [i,level] of levels.entries()){
   button.textContent=shape==='separate'?level:'GPT-6.3 Astra'+(shape==='joined'?'':' ')+level;
   h.mutate(button);await h.tick();
   assert.equal(auto(),level);
   const a=beginTimingTurn(h,'switch'+i);await h.tick();
   attachClock(h,a,'Worked for '+(20+i)+'s');await h.tick();
  }
  const {report}=await timingWorker(w.db()).send({type:'research-export'},modelTestOptions);
  assert.deepEqual(report.cases[0].samples.slice(-5).map(s=>[s.selectedEffortAtSend,s.replyTiming.effort,s.replyTiming.seconds,s.replyTiming.rate]),
   ['medium','high','extra-high','max','medium'].map((v,i)=>[v,v,20+i,null]));
 });
}

test('visible counter follows a growing answer, never effort alone',async()=>{
 const h=harness([message('start','a'.repeat(400))]);
 const editor=new Node('div'),form=new Node('form'),b=new Node('button');
 editor.setAttribute('id','prompt-textarea');editor.setAttribute('contenteditable','true');
 form.append(editor,b);h.body.append(form);b.textContent='GPT-6.3 Astra Medium';await h.tick();
 h.data.chats.aaaaaaaa.chatModel='gpt-6.3-astra';h.change('chm4_chat_aaaaaaaa',h.data.chats.aaaaaaaa);await h.tick();
 const reading=()=>h.ui().querySelector('.compactCounts').textContent;
 assert.match(reading(),/~100 visible tokens · 1 turn\b/);
 b.textContent='GPT-6.3 Astra Max';h.mutate(b);await h.tick();
 assert.match(reading(),/~100 visible tokens · 1 turn\b/);
 const a=beginTimingTurn(h,'grow');await h.tick();
 assert.match(reading(),/~101 visible tokens · 2 turns/);
 a.textContent='b'.repeat(80);h.main.append(a);h.mutate(a);await h.tick();
 assert.match(reading(),/~121 visible tokens · 2 turns/);
 a.textContent='b'.repeat(400);h.mutate(a);await h.tick();
 assert.match(reading(),/~201 visible tokens · 2 turns/);
});

test('composer fallback ignores drafts, messages, menus and hidden controls and respects a manual override',async()=>{
 const h=harness(),f=new Node('form'),ed=new Node('div'),menu=new Node('div'),hidden=new Node('button');
 ed.setAttribute('id','prompt-textarea');ed.setAttribute('contenteditable','true');menu.setAttribute('role','menu');
 hidden.setAttribute('hidden','');hidden.textContent='GPT-6.3 Astra Max';
 for(const parent of [ed,menu,h.main.children[0],h.body]){
  const b=new Node('button');b.textContent='GPT-6.3 Astra Max';parent.append(b);
 }
 f.append(ed,menu,hidden);h.body.append(f);await h.tick();
 h.data.chats.aaaaaaaa.chatModel='gpt-6.3-astra';h.change('chm4_chat_aaaaaaaa',h.data.chats.aaaaaaaa);await h.tick();
 const field=h.ui().querySelector('select[id="chat-effort"]');
 assert.equal(h.ui().querySelector('.detectedEffort').textContent,'unknown');
 await chooseTimingProfile(h,'gpt-6.3-astra','medium');
 const picker=new Node('button');picker.textContent='GPT-6.3 Astra High';f.append(picker);h.mutate(picker);await h.tick();
 assert.equal(field.value,'medium');assert.equal(h.ui().querySelector('.detectedEffort').textContent,'High');
});

// Reconstructed from Work's button. Hidden animation labels all remain in textContent.
function workPickerFixture(h,wrapper){
 const region=new Node('div'),form=new Node('form'),editor=new Node('div'),button=new Node('button');
 editor.setAttribute('id','prompt-textarea');editor.setAttribute('contenteditable','true');
 if(wrapper==='conversation')region.setAttribute('aria-label','Conversation');
 if(wrapper==='presentation')region.setAttribute('role','presentation');
 if(wrapper==='unreadable-header'){
  const header=new Node('button');header.setAttribute('data-testid','model-switcher');header.textContent='ChatGPT';h.body.append(header);
 }
 for(const [name,value] of Object.entries({'aria-label':'Select ChatGPT model','aria-expanded':'false',
   'aria-haspopup':'menu','data-composer-navigation-target':'reasoning','data-selected-reasoning-effort':'high'}))button.setAttribute(name,value);
 const outer=new Node('span'),model=new Node('span'),effort=new Node('span'),sr=new Node('span');
 model.setAttribute('data-model-selection-label','gpt-6.3-astra-wm');model.textContent='GPT-6.3 Astra';
 sr.textContent='High';effort.textContent='\u00a0';effort.append(sr);
 for(const [key,label] of Object.entries({none:'None',minimal:'Minimal',low:'Light',medium:'Medium',high:'High',xhigh:'Extra High',max:'Max',ultra:'Ultra',persistent:'Persistent'})){
  const item=new Node('span');item.setAttribute('aria-hidden','true');item.setAttribute('data-reasoning-effort',key);
  item.style.opacity=key==='high'?'1':'0';item.textContent=label;effort.append(item);
 }
 outer.append(model,effort);button.append(outer);form.append(editor,button);region.append(form);h.body.append(region);
 const select=value=>{
  button.setAttribute('data-selected-reasoning-effort',value);
  h.observer.fn([{type:'attributes',attributeName:'data-selected-reasoning-effort',target:button}]);
 };
 return {button,model,region,select};
}
for(const wrapper of ['plain','conversation','presentation','unreadable-header']){
 test('Work structured picker with animated alternatives: '+wrapper,async()=>{
  const w=timingWorker();await w.send({type:'research-enable',enabled:true},modelTestOptions);
  const h=harness(undefined,undefined,false,false,w);
  const {select}=workPickerFixture(h,wrapper);await h.tick();
  assert.equal(autoSwitch(h).getAttribute('aria-checked'),'true');
  const auto=()=>h.ui().querySelector('.detectedEffort').textContent;
  assert.equal(auto(),'High');
  const levels=['high','medium','xhigh','max','high'];
  for(const [i,level] of levels.entries()){
   select(level);await h.tick(500);
   assert.equal(auto(),['High','Medium','Extra high','Max','High'][i]);
   const a=beginTimingTurn(h,'wm'+i);await h.tick();
   select(level==='high'?'medium':'high');await h.tick();
   attachClock(h,a,'Worked for '+(30+i)+'s');await h.tick();
  }
  const {report}=await timingWorker(w.db()).send({type:'research-export'},modelTestOptions);
  const samples=report.cases[0].samples.slice(-5);
  assert.deepEqual(samples.map(s=>[s.selectedModelAtSend,s.selectedEffortAtSend,s.replyTiming.effort,s.replyTiming.effortSource,s.replyTiming.seconds,s.replyTiming.rate]),
   ['high','medium','extra-high','max','high'].map((v,i)=>['gpt-6.3-astra',v,v,'picker',30+i,null]));
  assert.deepEqual(w.db().chm4_chat_aaaaaaaa.lastPicker,{model:'gpt-6.3-astra',effort:'medium'});
 });
}
test('Work model suffix on the reply keeps the selected effort and seconds-only timing',async()=>{
 const w=timingWorker();await w.send({type:'research-enable',enabled:true},modelTestOptions);
 const h=harness(undefined,undefined,false,false,w);await h.tick();
 await chooseTimingProfile(h,'gpt-6.3-astra','high');
 const a=beginTimingTurn(h,'taggedWork');await h.tick();
 a.setAttribute('data-message-model-slug','gpt-6.3-astra-wm');attachClock(h,a,'Worked for 35s');await h.tick();
 const {report}=await w.send({type:'research-export'},modelTestOptions);
 const t=report.cases[0].samples.at(-1).replyTiming;
 assert.deepEqual([t.model,t.effort,t.seconds,t.rate,t.estimatedTokens],['gpt-6.3-astra','high',35,null,null]);
});

test('structured picker Auto model, manual effort and Saved display remain independent',async()=>{
 const h=harness();const {select}=workPickerFixture(h,'conversation');await h.tick();
 const field=h.ui().querySelector('select[id="chat-effort"]');
 assert.equal(h.ui().querySelector('.detectedModel').textContent,'6.3 Astra (picker)');
 const draft=message(null,'temporary','assistant');h.main.append(draft);h.mutate(draft);await h.tick();
 select('xhigh');await h.tick(500);
 assert.match(h.ui().querySelector('.compactCounts').textContent,/^Saved/);
 assert.equal(h.ui().querySelector('.detectedEffort').textContent,'Extra high');
 const diag=JSON.parse(h.ui().querySelector('pre').textContent);
 assert.deepEqual(diag.livePicker,{selectedModel:'gpt-6.3-astra',selectedEffort:'extra-high',ambiguous:false,pickerSource:'composer-attributes'});
 await chooseTimingProfile(h,'gpt-6.3-astra','medium');
 select('max');await h.tick(500);
 assert.equal(field.value,'medium');assert.equal(h.ui().querySelector('.detectedEffort').textContent,'Max');
 draft.setAttribute('data-message-id','finalized');h.mutate(draft);await h.tick();
 assert.match(h.ui().querySelector('.compactCounts').textContent,/^Observed/);
});
test('structured picker ignores hidden or quoted evidence, rejects conflicts and stale SPA controls',async()=>{
 const h=harness();const first=workPickerFixture(h,'plain');
 const second=workPickerFixture(h,'plain');second.select('max');second.region.setAttribute('aria-hidden','true');
 const transcript=workPickerFixture(h,'plain');h.main.children[0].append(transcript.region);transcript.select('xhigh');
 await h.tick();
 const current=()=>JSON.parse(h.ui().querySelector('pre').textContent).livePicker;
 assert.equal(current().selectedEffort,'high');
 second.region.removeAttribute('aria-hidden');h.mutate(second.button);await h.tick();
 assert.equal(current().pickerSource,'picker-conflict');assert.equal(current().selectedEffort,null);
 second.region.remove();h.mutate(first.button);await h.tick();
 h.location.pathname='/c/bbbbbbbb';h.events['navigation:currententrychange']();
 h.main.textContent='';h.main.append(message('next'));h.mutate();await h.tick();
 assert.equal(current().pickerSource,'previous-route');
 first.select('medium');await h.tick();assert.equal(current().selectedEffort,'medium');
 first.select('private-text');await h.tick();
 assert.equal(current().pickerSource,'unsupported-effort');assert.equal(current().selectedEffort,null);
 assert.ok(!h.ui().querySelector('pre').textContent.includes('private-text'));
});

for(const [raw,effort,model,label] of [
 ['gpt-6.3-astra-wm','ultra','gpt-6.3-astra','6.3 Astra'],
 ['gpt-6-2-thinking','high','gpt-6-2-thinking','6.2 High'],
 ['gpt-6-pro','medium','gpt-6-pro','6 Pro']
]){
 test('captured composer through restart and research: '+raw,async()=>{
  const w=timingWorker();await w.send({type:'research-enable',enabled:true},modelTestOptions);
  const h=harness(undefined,undefined,false,false,w);
  const f=workPickerFixture(h,'conversation');
  f.model.setAttribute('data-model-selection-label',raw);
  f.model.textContent=label;
  f.select(effort);await h.tick();
  const diag=()=>JSON.parse(h.ui().querySelector('pre').textContent);
  assert.deepEqual([diag().livePicker.selectedModel,diag().livePicker.selectedEffort],[model,effort]);
  assert.equal(h.ui().querySelector('.detectedSession'),null);
  assert.equal(diag().planningPolicy.tokenBudget,100000);
  const a=beginTimingTurn(h,'captured');await h.tick();
  f.select('low');await h.tick();
  attachClock(h,a,'Worked for 42s');await h.tick();
  const {report}=await timingWorker(w.db()).send({type:'research-export'},modelTestOptions);
  const s=report.cases[0].samples.at(-1);
  assert.deepEqual([s.sessionMode,s.selectedModelAtSend,s.selectedEffortAtSend,s.replyTiming.effort,s.replyTiming.seconds,s.replyTiming.rate,s.replyTiming.estimatedTokens],[undefined,model,effort,effort,42,null,null]);
  assert.equal(report.cases[0].currentSessionMode,'unknown');
  assert.equal((await w.send({type:'usage-summary'},modelTestOptions)).summary.bySessionMode.unknown.conversations,1);
  const {backup}=await w.send({type:'backup-export'},modelTestOptions);
  const restored=timingWorker();
  assert.equal((await restored.send({type:'backup-import',backup,confirm:'REPLACE'},modelTestOptions)).ok,true);
  const again=harness(undefined,undefined,false,false,restored);await again.tick();
  assert.equal(JSON.parse(again.ui().querySelector('pre').textContent).budgetSource,'default');
  await legacySession(h,'work');await h.tick();
  assert.equal(diag().planningPolicy.tokenBudget,150000);
  await legacySession(h,'unknown');
  assert.equal(diag().budgetSource,'default');
 });
}

test('closed High after 6 Pro does not assign Pro or a Sol default to the next research send',async()=>{
 const w=timingWorker();await w.send({type:'research-enable',enabled:true},modelTestOptions);
 const h=harness(undefined,undefined,false,false,w);
 const f=workPickerFixture(h,'conversation');
 f.model.setAttribute('data-model-selection-label','gpt-6-pro');f.select('medium');await h.tick();
 assert.match(h.ui().querySelector('.detectedModel').textContent,/6 Pro/);
 f.button.textContent='High';f.select('high');await h.tick();
 const diag=()=>JSON.parse(h.ui().querySelector('pre').textContent);
 assert.deepEqual([diag().livePicker.selectedModel,diag().livePicker.selectedEffort],[null,'high']);
 assert.equal(h.ui().querySelector('.detectedEffort').textContent,'High');
 assert.match(h.ui().querySelector('.detectedModel').textContent,/unknown/);
 const a=beginTimingTurn(h,'latest');await h.tick();attachClock(h,a,'Worked for 24s');await h.tick();
 const {report}=await w.send({type:'research-export'},modelTestOptions);
 const s=report.cases[0].samples.at(-1);
 assert.deepEqual([s.selectedModelAtSend,s.selectedEffortAtSend,s.replyTiming.model],[undefined,'high',null]);
});


test('cross product of model/effort with live sends and independent expectations',async()=>{
 for(const [slug,model,title] of [
  ['gpt-6.2-sol-wm','gpt-6.2-sol','6.2 Sol'],
  ['gpt-6.2-astra-wm','gpt-6.2-astra','6.2 Astra'],
  ['gpt-6.3-astra-wm','gpt-6.3-astra','6.3 Astra'],
  ['gpt-6.1-terra-wm','gpt-6.1-terra','6.1 Terra'],
  ['gpt-6.1-sol-wm','gpt-6.1-sol','6.1 Sol'],
  ['gpt-6-luna-wm','gpt-6-luna','6 Luna'],
  ['gpt-6-astra-wm','gpt-6-astra','6 Astra'],
  ['gpt-6-sol-wm','gpt-6-sol','6 Sol'],
  ['gpt-6-thinking','gpt-6-thinking','6 Thinking'],
  ['gpt-5-5-thinking','gpt-5-5-thinking','5.5 Thinking'],
  ['gpt-5-6-thinking','gpt-5-6-thinking','5.6 Thinking'],
  ['gpt-6-instant','gpt-6-instant','6 Instant'],
  ['gpt-7.4-terra-wm','gpt-7.4-terra','7.4 Terra'],
  ['gpt-8-luna-wm','gpt-8-luna','8 Luna'],
  ['gpt-7.4-nova-wm','gpt-7.4-nova','7.4 Nova'],
  ['gpt-6-2-thinking','gpt-6-2-thinking','6.2 Thinking'],
  ['gpt-6-pro','gpt-6-pro','6 Pro'],
  ['gpt-7-1-thinking','gpt-7-1-thinking','7.1 Thinking'],
  ['gpt-7-pro','gpt-7-pro','7 Pro'],
  ['gpt-7.4-terra','gpt-7.4-terra','7.4 Terra']
 ]){
 for(const [effort,observed] of [
   ['none','none'],['minimal','minimal'],['low','low'],['medium','medium'],['high','high'],['xhigh','extra-high'],
   ['max','max'],['ultra','ultra'],['persistent','persistent'],['standard','standard'],['extended','extended'],
   ['light','light'],['heavy','heavy'],['instant','instant'],['unseen',null],[null,null]]){
 const w=timingWorker(); await w.send({type:'research-enable',enabled:true},modelTestOptions);
 const h=harness(undefined,undefined,false,false,w);
 const f=workPickerFixture(h,'conversation');
 f.model.setAttribute('data-model-selection-label',slug); f.model.textContent=title;
 if(effort)f.select(effort);else f.button.removeAttribute('data-selected-reasoning-effort');
 await h.tick();
 const diag=JSON.parse(h.ui().querySelector('pre').textContent);
 assert.equal(h.ui().querySelector('.detectedModel').textContent,title+' (picker)');
 assert.deepEqual([diag.budgetSource,diag.livePicker?.selectedEffort],['default',observed]);
 const a=beginTimingTurn(h,'example');await h.tick();f.select('low');await h.tick();
 attachClock(h,a,'Worked for 42s');await h.tick();
 const restarted=timingWorker(w.db());
 const {report}=await restarted.send({type:'research-export'},modelTestOptions);
 const s=report.cases[0].samples.at(-1);
 const rates={'gpt-6.2-sol':{low:2,medium:18,high:46,xhigh:57,max:73},'gpt-6.2-astra':{low:1,medium:11,high:26,xhigh:32,max:41}};
 const rate=rates[model]?.[effort]??null;
 assert.deepEqual([s.sessionMode??'unknown',s.selectedModelAtSend,s.selectedEffortAtSend??null,s.replyTiming.model,s.replyTiming.effort,s.replyTiming.rate,s.replyTiming.estimatedTokens],['unknown',model,observed,model,observed,rate,rate===null?null:42*rate],slug+' '+effort);
 const {backup}=await restarted.send({type:'backup-export'},modelTestOptions);
 const restored=timingWorker();
 assert.equal((await restored.send({type:'backup-import',backup,confirm:'REPLACE'},modelTestOptions)).ok,true,slug+' '+effort);
 assert.deepEqual(restored.db().chm4_chat_aaaaaaaa.ledger,w.db().chm4_chat_aaaaaaaa.ledger);
 }
 }
});

test('raw seconds predict separately before D and C with an unprofiled Work model, speed locked at send',async()=>{
 const w=timingWorker();await w.send({type:'research-enable',enabled:true},modelTestOptions);
 const h=harness(undefined,undefined,false,false,w),f=workPickerFixture(h,'conversation');
 const speed=new Node('button');speed.setAttribute('data-testid','speed-selector');speed.textContent='Fast';h.body.append(speed);
 f.select('persistent');await h.tick();
 for(const [i,seconds] of [9,10,11,10,8,12,21,19,20,40,1].entries()){
  speed.textContent='Fast';f.select('persistent');await h.tick();
  const a=beginTimingTurn(h,'elapsed'+i);await h.tick();
  speed.textContent='Standard';f.select('high');await h.tick();
  attachClock(h,a,'Worked for '+seconds+'s');await h.tick();
  if(i===9){h.button('Degradation noticed').onclick({isTrusted:true});await h.tick();}
 }
 h.button('Length blocked').onclick({isTrusted:true});await h.tick();
 const {report}=await timingWorker(w.db()).send({type:'research-export'},modelTestOptions);
 const {eventStudy:study}=report,episode=study.degradationToClosure[0];
 const last=report.cases[0].samples.at(-1);
 assert.deepEqual([last.selectedSpeedAtSend,last.replyTiming.effort,last.replyTiming.rate],['fast','persistent',null]);
 const d=episode.onset.priorForecast,c=episode.closure.priorForecast;
 assert.deepEqual([d.elapsed.baselineSeconds,d.elapsed.recentSeconds,d.elapsed.ratio,d.elapsed.flag],[10,20,2,true]);
 assert.equal(c.elapsed.flag,false); // [10,11,10,8,12,21] median 10.5 vs [19,20,40] median 20
 assert.equal(d.warnings.visible,false);assert.equal(d.warnings.lifetime,null);
 const added=study.comparisonBySessionMode.unknown.elapsed;
 assert.equal(study.comparisonBySessionMode.work.elapsed.D.paired,0);
 assert.equal(added.D.extraWarnings,1);assert.equal(added.C.paired,1);assert.equal(added.C.missed,1);
 assert.equal(study.comparisonBySessionMode.chat.elapsed.C.paired,0);
 assert.ok(!study.cases[0].events.some(e=>e.kind==='warning'));
});

test('frequent switches compare only matching exchanges and stay separate from consecutive clocks',async()=>{
 const w=timingWorker();await w.send({type:'research-enable',enabled:true},modelTestOptions);
 const h=harness(undefined,undefined,false,false,w),f=workPickerFixture(h,'conversation');
 await h.tick();
 for(let i=0;i<18;i++){
  f.select(i%2?'ultra':'medium');await h.tick();
  const a=beginTimingTurn(h,'switch'+i);await h.tick();
  attachClock(h,a,'Worked for '+(i%2?500:i<12?10:24)+'s');await h.tick();
 }
 h.button('Degradation noticed').onclick({isTrusted:true});await h.tick();
 const {report}=await timingWorker(w.db()).send({type:'research-export'},modelTestOptions);
 const study=report.eventStudy,prior=study.degradationToClosure[0].onset.priorForecast;
 assert.equal(prior.replyClock.effort,'medium');
 assert.equal(prior.elapsed.flag,null);
 assert.deepEqual(prior.elapsed.interleaved,{baselineSeconds:10,recentSeconds:24,ratio:2.4,flag:true,spanTurns:17});
 assert.equal(study.comparison.elapsed.D.paired,0);
 assert.equal(study.comparison.elapsedInterleaved.D.extraWarnings,1);
});

test('switching model before the user bubble mounts does not rewrite the send',async()=>{
 const w=timingWorker();await w.send({type:'research-enable',enabled:true},modelTestOptions);
 const h=harness(undefined,undefined,false,false,w),f=workPickerFixture(h,'conversation');
 f.select('ultra');await h.tick();
 const a=beginTimingTurn(h,'mode-switch');
 f.model.setAttribute('data-model-selection-label','gpt-6-pro');f.select('medium');await h.tick();
 attachClock(h,a,'Worked for 15s');await h.tick();
 const {report}=await w.send({type:'research-export'},modelTestOptions);
 const s=report.cases[0].samples.at(-1);
 assert.deepEqual([s.sessionMode,s.selectedModelAtSend,s.selectedEffortAtSend,s.replyTiming.seconds],[undefined,'gpt-6.3-astra','ultra',15]);
 assert.equal(report.cases[0].currentSessionMode,'unknown');
});

test('same-button ID, dashed version, unknown effort and Light-only fallback remain distinct',async()=>{
 const w=timingWorker();await w.send({type:'research-enable',enabled:true},modelTestOptions);
 const h=harness(undefined,undefined,false,false,w),f=workPickerFixture(h,'conversation');
 f.button.textContent='Light';f.button.setAttribute('data-model-selection-label','gpt-6-2-sol-wm');f.select('low');await h.tick();
 assert.match(h.ui().querySelector('.detectedModel').textContent,/6.2 Sol/);
 const a=beginTimingTurn(h,'low');await h.tick();attachClock(h,a,'Worked for 12s');await h.tick();
 f.select('unexpected');await h.tick();
 assert.equal(h.ui().querySelector('.detectedEffort').textContent,'unknown');
 const b=beginTimingTurn(h,'unrated');await h.tick();attachClock(h,b,'Worked for 14s');await h.tick();
 f.button.removeAttribute('data-model-selection-label');f.select('low');await h.tick();
 assert.match(h.ui().querySelector('.detectedModel').textContent,/unknown/);
 const {report}=await w.send({type:'research-export'},modelTestOptions);
 assert.deepEqual(report.cases[0].samples.slice(-2).map(s=>[s.replyTiming.effort,s.replyTiming.estimatedTokens]),[['low',24],[null,null]]);
 assert.ok(!JSON.stringify(report).includes('unexpected'));
});

test('manual Persistent and a detected future model survive tracking restore without a fabricated rate',async()=>{
 const w=timingWorker();await w.send({type:'research-enable',enabled:true},modelTestOptions);
 const h=harness(undefined,undefined,false,false,w),f=workPickerFixture(h,'conversation');
 f.model.setAttribute('data-model-selection-label','gpt-7.4-nova-wm');await h.tick();
 await chooseTimingProfile(h,'gpt-7.4-nova','persistent');
 f.select('ultra');await h.tick();
 const a=beginTimingTurn(h,'override');await h.tick();attachClock(h,a,'Worked for 90s');await h.tick();
 const {report}=await w.send({type:'research-export'},modelTestOptions),s=report.cases[0].samples.at(-1);
 assert.deepEqual([s.selectedEffortAtSend,s.manualEffortAtSend,s.replyTiming.effort,s.replyTiming.rate],['ultra','persistent','persistent',null]);
 const {backup}=await w.send({type:'backup-export'},modelTestOptions),restored=timingWorker();
 assert.equal(backup.schemaVersion,13);
 assert.ok((await restored.send({type:'backup-import',backup,confirm:'REPLACE'},modelTestOptions)).ok);
 const r=restored.db().chm4_chat_aaaaaaaa;
 assert.deepEqual([r.chatModel,r.chatEffort,r.lastPicker.effort],['gpt-7.4-nova','persistent','ultra']);
});

function splitPicker(h,label){
 const f=workPickerFixture(h,'conversation');
 f.button.textContent='High';
 const header=new Node('button');
 header.setAttribute('data-testid','model-switcher');
 header.textContent=label;
 h.body.append(header);
 return {...f,header};
}
test('split model and effort controls survive a switch before the reply and export the original selection',async()=>{
 const w=timingWorker();await w.send({type:'research-enable',enabled:true},modelTestOptions);
 const h=harness(undefined,undefined,false,false,w),f=splitPicker(h,'GPT-6.2 Thinking');
 await h.tick();
 const a=beginTimingTurn(h,'split');await h.tick();
 f.header.textContent='GPT-6 Pro';f.button.textContent='Medium';f.select('medium');await h.tick();
 attachClock(h,a,'Worked for 20s');await h.tick();
 const sample=(await w.send({type:'research-export'},modelTestOptions)).report.cases[0].samples.at(-1);
 assert.deepEqual([sample.sessionMode,sample.selectedModelAtSend,sample.selectedEffortAtSend,
   sample.replyTiming.model,sample.replyTiming.effort,sample.replyTiming.rate],[undefined,'gpt-6-2-thinking','high','gpt-6-2-thinking','high',null]);
 assert.equal(h.ui().querySelector('.trackingSummary').textContent,'6 Pro · Medium');
});
test('Latest is an explicit selection only, never a version, session or rate profile',async()=>{
 for(const [header,model] of [['Latest','latest'],['ChatGPT',undefined]]){
  const w=timingWorker();await w.send({type:'research-enable',enabled:true},modelTestOptions);
  const h=harness(undefined,undefined,false,false,w),f=splitPicker(h,header);
  f.button.setAttribute('aria-expanded','true');await h.tick();
  const a=beginTimingTurn(h,'open');await h.tick();attachClock(h,a,'Worked for 20s');await h.tick();
  const s=(await w.send({type:'research-export'},modelTestOptions)).report.cases[0].samples.at(-1);
  assert.deepEqual([s.sessionMode,s.selectedModelAtSend,s.selectedEffortAtSend,s.replyTiming.model],[undefined,model,'high',null]);
  assert.equal(h.ui().querySelector('.trackingSummary').textContent,(model?'Latest':'Model hidden')+' · High');
 }
});
test('conflicts, stale or excluded secondary controls never supply the model to a High-only picker',async()=>{
 for(const scenario of ['conflict','effort mismatch','hidden','menu','message','old route','inert']){
  const h=harness(),f=splitPicker(h,'GPT-6.2 Thinking');
  if(scenario==='conflict'){
   const b=new Node('button');b.setAttribute('data-testid','model-selector');b.textContent='GPT-6 Pro';h.body.append(b);
  }else if(scenario==='effort mismatch')f.header.textContent='GPT-6.2 Thinking Medium';
  else if(scenario==='hidden')f.header.style.display='none';
  else if(scenario==='message')h.main.children[0].append(f.header);
  else if(scenario==='old route'){
   await h.tick();h.location.pathname='/c/bbbbbbbb';h.main.textContent='';h.main.append(message('new-page'));
   f.button.textContent='Medium';f.select('medium');h.mutate();
  }else{
   const wrapper=new Node('div');wrapper.setAttribute(scenario==='menu'?'role':'inert','menu');
   h.body.append(wrapper);wrapper.append(f.header);
  }
  await h.tick();
  const picker=JSON.parse(h.ui().querySelector('pre').textContent).livePicker;
  assert.equal(picker.selectedModel,null,scenario);
  assert.equal(picker.selectedEffort,scenario==='old route'?'medium':'high',scenario);
 }
});
test('compact summary, read-only detection, one manual save and one atomic return to Auto',async()=>{
 const w=timingWorker(),h=harness(undefined,undefined,false,false,w),f=workPickerFixture(h,'conversation');
 await h.tick();
 const compact=h.ui().querySelector('.compact'),summary=compact.querySelector('.trackingSummary');
 const toggle=compact.querySelector('.trackingToggle'),fields=compact.querySelector('.modelTools');
 assert.equal(summary.textContent,'6.3 Astra · High');
 assert.equal(toggle.getAttribute('aria-expanded'),'false');assert.match(fields.className,/hidden/);
 await toggle.fire('click');assert.equal(toggle.getAttribute('aria-expanded'),'true');assert.doesNotMatch(fields.className,/hidden/);
 assert.match(fields.querySelector('.manualFields').className,/hidden/);
 assert.doesNotMatch(fields.querySelector('.detectedValues').className,/hidden/);
 await chooseTimingProfile(h,'gpt-6.2-sol','medium');await h.tick();
 f.select('ultra');await h.tick();
 assert.equal(summary.textContent,'6.2 Sol · Medium');
 const before=w.db().chm4_chat_aaaaaaaa,writes=w.writes();
 await returnToAuto(h);
 assert.equal(w.writes(),writes+1);
 assert.equal(summary.textContent,'6.3 Astra · Ultra');
 const {chatModel,chatEffort,...kept}=before;assert.deepEqual(w.db().chm4_chat_aaaaaaaa,kept);
 assert.equal(JSON.parse(h.ui().querySelector('pre').textContent).planningPolicy.tokenBudget,100000);
 assert.equal(toggle.getAttribute('aria-expanded'),'false');
});

test('a pinned chat can return to Auto without opening the editor, leaving other chats and counts alone',async()=>{
 const seed={chm4_meta:{epoch:'prior'},chm4_settings:{tokenBudget:100000,turnBudget:180,workTokenBudget:200000,workTurnBudget:300},
   chm4_chat_aaaaaaaa:{tokens:52900,userTurns:132,messages:264,sessionMode:'chat',chatModel:'gpt-6.2-sol',chatEffort:'medium'},
   chm4_chat_bbbbbbbb:{tokens:76000,userTurns:97,messages:190,chatEffort:'max'}};
 const w=timingWorker(seed),h=harness(undefined,undefined,false,false,w),f=workPickerFixture(h,'conversation');
 f.select('ultra');await h.tick();
 const root=h.ui(),action=root.querySelector('.trackingBar').querySelector('.autoSwitch');
 const meters=()=>root.querySelectorAll('.metricValue').map(n=>n.textContent);
 assert.equal(root.querySelector('.trackingToggle').getAttribute('aria-expanded'),'false');
 assert.deepEqual(meters(),['53%','73%']);assert.doesNotMatch(action.className,/hidden/);
 const {chatModel,chatEffort,...expected}=w.db().chm4_chat_aaaaaaaa;
 const writes=w.writes();
 await action.fire('click');await h.tick();
 assert.equal(w.writes(),writes+1);assert.doesNotMatch(action.className,/hidden/);
 assert.equal(action.getAttribute('aria-checked'),'true');
 assert.equal(root.querySelector('.trackingSummary').textContent,'6.3 Astra · Ultra');
 assert.deepEqual(meters(),['53%','73%']);
 assert.deepEqual(w.db().chm4_chat_aaaaaaaa,expected);
 assert.deepEqual(w.db().chm4_chat_bbbbbbbb,seed.chm4_chat_bbbbbbbb);
});

test('background is solid by default, failure is visible and retry persists a display-only change',async()=>{
 const h=harness();await h.tick();
 const root=h.ui(),button=root.querySelector('.backgroundToggle'),host=root.host;
 assert.equal(button.getAttribute('aria-pressed'),'false');
 h.fail=true;await button.fire('click');
 assert.equal(button.getAttribute('aria-pressed'),'false');
 assert.match(root.textContent,/Background change failed/);
 h.fail=false;await button.fire('click');
 assert.equal(button.getAttribute('aria-pressed'),'true');
 assert.doesNotMatch(root.textContent,/Background change failed/);
 assert.equal(h.data.settings.transparentCompact,true);assert.equal(host.style.pointerEvents,'none');
 await h.button('Details').fire('click');assert.equal(host.style.pointerEvents,'auto');
 await h.button('Less').fire('click');assert.equal(host.style.pointerEvents,'none');
 h.change('chm4_settings',{collapsed:true});
 assert.equal(host.style.pointerEvents,'auto');assert.equal(button.getAttribute('aria-pressed'),'false');
});

test('short pick lists keep live, pinned and unfamiliar labels, with the full catalog on demand',async()=>{
 const w=timingWorker(),h=harness(undefined,undefined,false,false,w),f=workPickerFixture(h,'conversation');
 f.select('max');await h.tick();
 await beginManual(h);
 const shown=key=>h.ui().querySelector('select[id="chat-'+key+'"]').children.filter(o=>!o.hidden&&!o.disabled).map(o=>o.value);
 assert.deepEqual(shown('model'),['gpt-6.3-astra','other']);
 assert.deepEqual(shown('effort'),['medium','high','extra-high','max','ultra']);
 const all=h.ui().querySelector('input[id="all-tracking-choices"]');
 all.checked=true;await all.fire('change');assert.equal(shown('model').length,14);assert.equal(shown('effort').length,14);
 await chooseTimingProfile(h,'gpt-5-5-thinking','heavy');await h.tick();await beginManual(h);
 all.checked=false;await all.fire('change');
 assert.ok(shown('model').includes('gpt-5-5-thinking'));assert.ok(shown('effort').includes('heavy'));
 assert.equal(autoSwitch(h).getAttribute('aria-checked'),'false');
 f.model.setAttribute('data-model-selection-label','gpt-7.4-nova-wm');f.select('persistent');await h.tick();
 assert.ok(shown('model').includes('gpt-7.4-nova'));assert.ok(shown('effort').includes('persistent'));
 await returnToAuto(h);
 assert.equal(h.ui().querySelector('.trackingSummary').textContent,'7.4 Nova · Persistent');
 assert.equal(autoSwitch(h).getAttribute('aria-checked'),'true');
});
test('interrupted save across routes keeps the send profile only while the study stays enabled',async()=>{
 for(const disable of [false,true]){
  const w=timingWorker();await w.send({type:'research-enable',enabled:true},modelTestOptions);
  const h=harness(undefined,undefined,false,false,w),f=workPickerFixture(h,'conversation');
  f.select('ultra');await h.tick();h.failMerge=true;
  const a=beginTimingTurn(h,'interrupted');await h.tick();attachClock(h,a,'Worked for 13s');await h.tick();
  const orig=h.main.children.slice();
  h.location.pathname='/c/bbbbbbbb';h.main.textContent='';h.main.append(message('b'));h.mutate();h.failMerge=false;await h.tick();
  if(disable)for(const enabled of [false,true]){
   await w.send({type:'research-enable',enabled},modelTestOptions);h.change('clw_research_config_v1',{enabled});await h.tick();
  }
  h.location.pathname='/c/aaaaaaaa';h.main.textContent='';h.main.append(...orig);f.select('medium');h.mutate();await h.tick();
  const s=(await w.send({type:'research-export'},modelTestOptions)).report.cases.find(r=>r.samples.length===2).samples.at(-1);
  assert.equal(s.selectedEffortAtSend,disable?undefined:'ultra');
  assert.equal(s.selectedModelAtSend,disable?undefined:'gpt-6.3-astra');
  assert.deepEqual([s.replyTiming.seconds,s.replyTiming.effort],[13,'ultra']);
 }
});
test('attribute-only changes beat stale effort text and a model ID on the dedicated header supplies identity',async()=>{
 const w=timingWorker();await w.send({type:'research-enable',enabled:true},modelTestOptions);
 const h=harness(undefined,undefined,false,false,w),f=splitPicker(h,'');
 f.button.removeAttribute('aria-expanded');
 const span=new Node('span');span.setAttribute('data-model-selection-label','gpt-6-2-thinking');
 span.textContent='6.2 High';f.header.append(span);await h.tick();
 const summary=h.ui().querySelector('.trackingSummary');
 assert.equal(summary.textContent,'6.2 Thinking · High');
 f.header.remove();f.select('ultra');await h.tick();
 assert.match(summary.textContent,/Model hidden · Ultra$/);
 f.button.textContent='Latest High';f.select('high');await h.tick();
 assert.match(summary.textContent,/Latest · High$/);
 const a=beginTimingTurn(h,'recent');await h.tick();attachClock(h,a,'Worked for 20s');await h.tick();
 const sample=(await w.send({type:'research-export'},modelTestOptions)).report.cases[0].samples.at(-1);
 assert.equal(sample.selectedModelAtSend,'latest');assert.equal(sample.replyTiming.model,null);
});

// Closed Chat composer as captured with Latest checked. A bare High elsewhere
// is insufficient. No styling classes, account identifiers or chat text.
function latestChatButton(h){
 const f=workPickerFixture(h,'conversation');
 const inline=new Node('span'),value=new Node('span');
 f.button.textContent='';f.button.setAttribute('data-state','closed');
 inline.setAttribute('data-composer-dropdown-presentation','inline');
 inline.setAttribute('data-composer-dropdown-viewport','expanded');
 inline.append(value);f.button.append(inline);
 function level(attr,text){value.textContent=text;f.select(attr);}
 level('high','High');
 return {...f,inline,value,level};
}
test('effort-only selection stays unlabelled and historical Latest survives restore',async()=>{
 const w=timingWorker();await w.send({type:'research-enable',enabled:true},modelTestOptions);
 const h=harness(undefined,undefined,false,false,w),f=latestChatButton(h);
 await h.tick();
 const row=()=>h.ui().querySelector('.trackingSummary').textContent;
 const d=()=>JSON.parse(h.ui().querySelector('pre').textContent);
 assert.equal(row(),'Model hidden · High');
 assert.deepEqual([d().budgetSource,d().livePicker.selectedModel,d().livePicker.inferredModel],['default',null,undefined]);
 assert.equal(h.ui().querySelector('.detectedModel').textContent,'unknown (effort only)');
 assert.equal(h.ui().querySelector('.detectedSession'),null);
 const a=beginTimingTurn(h,'onLatest');await h.tick();
 f.level('xhigh','Extra High');await h.tick();
 assert.equal(row(),'Model hidden · Extra high');
 attachClock(h,a,'Worked for 37s');await h.tick();
 const restart=timingWorker(w.db());
 const {report}=await restart.send({type:'research-export'},modelTestOptions);
 const s=report.cases[0].samples.at(-1);
 assert.deepEqual([s.sessionMode,s.selectedModelAtSend,s.inferredModelAtSend,s.selectedEffortAtSend,s.replyTiming.model,s.replyTiming.seconds],
                 [undefined,undefined,undefined,'high',null,37]);
 assert.ok(report.eventStudy.cases[0].events.some(e=>e.kind==='reading'&&e.sessionMode==='unknown'&&!e.sessionModeSource&&!e.workload?.inferredModel&&e.workload?.selectedModel===null));
 const historical=timingWorker({chm4_chat_aaaaaaaa:{lastPicker:{model:'latest',mode:'chat',effort:'extra-high'},tokens:2,messages:1,userTurns:1}});
 const {backup}=await historical.send({type:'backup-export'},modelTestOptions);
 assert.equal(backup.schemaVersion,13);
 const restored=timingWorker();
 assert.ok((await restored.send({type:'backup-import',backup,confirm:'REPLACE'},modelTestOptions)).ok);
 const again=harness(undefined,undefined,false,false,restored);await again.tick();
 const saved=again.ui().querySelector('.trackingSummary').textContent;
 assert.match(saved,/Latest \(saved/);assert.match(saved,/Extra high \(saved\)/);
 assert.equal(JSON.parse(again.ui().querySelector('pre').textContent).budgetSource,'default');
});
test('Effort-only layout keeps the current budget, honors manual choices and yields to a versioned selector',async()=>{
 const w=timingWorker(),h=harness(undefined,undefined,false,false,w),f=latestChatButton(h);
 const d=()=>JSON.parse(h.ui().querySelector('pre').textContent);
 const row=()=>h.ui().querySelector('.trackingSummary').textContent;
 f.value.setAttribute('data-model-selection-label','gpt-6.3-astra-wm');f.level('max','GPT-6.3 Astra Max');await h.tick();
 assert.equal(d().planningPolicy.tokenBudget,100000);
 f.value.removeAttribute('data-model-selection-label');f.level('medium','Medium');await h.tick();
 assert.equal(d().planningPolicy.tokenBudget,100000);
 assert.equal(row(),'Model hidden · Medium');
 await chooseTimingProfile(h,'gpt-6.3-astra','ultra');await h.tick();
 assert.equal(row(),'6.3 Astra · Ultra');assert.equal(d().planningPolicy.tokenBudget,100000);
 await returnToAuto(h);
 assert.equal(row(),'Model hidden · Medium');
 const header=new Node('button');header.setAttribute('data-testid','model-switcher');header.textContent='GPT-6.2 Thinking';h.body.append(header);h.mutate(header);await h.tick();
 assert.equal(row(),'6.2 Thinking · Medium');assert.equal(d().livePicker.inferredModel,undefined);
 header.textContent='Latest';h.mutate(header);await h.tick();
 assert.equal(d().livePicker.selectedModel,'latest');assert.equal(d().livePicker.inferredModel,undefined);
});
test('open, stale, ambiguous, bare or hidden controls cannot masquerade as Chat Latest',async()=>{
 for(const kind of ['open','unmounted label','stale effort','plain','unknown','animated','hidden','conflict','duplicate','transcript','expired route']){
  const w=timingWorker(),h=harness(undefined,undefined,false,false,w),f=latestChatButton(h);
  if(kind==='open')f.button.setAttribute('aria-expanded','true');
  if(kind==='unmounted label')f.value.textContent='';
  if(kind==='stale effort')f.select('medium');
  if(kind==='plain')f.inline.removeAttribute('data-composer-dropdown-presentation');
  if(kind==='unknown')f.level('future-private','future-private');
  if(kind==='animated')f.value.setAttribute('data-reasoning-effort','high');
  if(kind==='hidden')f.inline.setAttribute('aria-hidden','true');
  if(kind==='transcript')h.main.children[0].append(f.region);
  if(kind==='duplicate')latestChatButton(h);
  if(kind==='conflict'){
   for(const m of ['GPT-6.2 Thinking','GPT-6 Pro']){const header=new Node('button');header.setAttribute('data-testid','model-selector');header.textContent=m;h.body.append(header);}
  }
  if(kind==='expired route'){
   await h.tick();h.location.pathname='/c/bbbbbbbb';h.main.textContent='';h.main.append(message('b'));h.mutate();
  }
  await h.tick();
  const d=JSON.parse(h.ui().querySelector('pre').textContent);
  assert.equal(d.livePicker?.inferredModel,undefined,kind);
  assert.equal(d.budgetSource,'default',kind);
  assert.ok(!JSON.stringify(d).includes('future-private'));
 }
});
test('effort-only label stays unclassified on a state-only close, ignores a neutral ChatGPT heading and defers to contradictory evidence',async()=>{
 const w=timingWorker(),h=harness(undefined,undefined,false,false,w),f=latestChatButton(h);
 const header=new Node('button');header.setAttribute('data-testid','model-switcher');header.textContent='ChatGPT';h.body.append(header);
 f.button.setAttribute('data-state','open');await h.tick();
 const row=()=>h.ui().querySelector('.trackingSummary').textContent;
 assert.equal(row(),'Model hidden · High');
 assert.ok(h.observer.options.attributeFilter.includes('data-state'));
 f.button.setAttribute('data-state','closed');
 h.observer.fn([{type:'attributes',attributeName:'data-state',target:f.button}]);await h.tick(500);
 assert.equal(row(),'Model hidden · High');
 header.textContent='Unrecognized variant';h.mutate(header);await h.tick();
 assert.match(row(),/Model hidden/);
});
test('hidden Work clone cannot obscure the single active effort control or inflate its rollup',async()=>{
 const w=timingWorker(),h=harness(undefined,undefined,false,false,w),f=latestChatButton(h);
 const inactive=workPickerFixture(h,'conversation');inactive.region.setAttribute('aria-hidden','true');
 await h.tick();
 const summary=async()=>(await w.send({type:'usage-summary'},modelTestOptions)).summary.bySessionMode;
 assert.equal((await summary()).chat.conversations,0);
 assert.equal((await summary()).work.conversations,0);
 assert.equal((await summary()).unknown.conversations,1);
 assert.equal(h.ui().querySelector('.trackingSummary').textContent,'Model hidden · High');
 f.value.setAttribute('data-model-selection-label','gpt-6.3-astra-wm');f.level('max','GPT-6.3 Astra Max');await h.tick();
 assert.equal((await summary()).work.conversations,0);
 assert.equal((await summary()).unknown.conversations,1);
 assert.equal((await summary()).chat.conversations,0);
});


test('one Auto switch, no per-field Auto, no writes on cancel, full profile on save',async()=>{
 const w=timingWorker(),h=harness(undefined,undefined,false,false,w),f=latestChatButton(h);
 f.level('high','High');await h.tick();
 const bar=h.ui().querySelector('.trackingBar'),fields=h.ui().querySelector('.manualFields');
 const save=fields.querySelector('.saveManual');
 const field=k=>fields.querySelector('select[id="chat-'+k+'"]');
 assert.equal(bar.querySelectorAll('[role="switch"]').length,1);
 assert.equal(autoSwitch(h).getAttribute('aria-checked'),'true');
 assert.equal(fields.querySelectorAll('select').length,2);
 for(const select of fields.querySelectorAll('select')){
  assert.ok(select.disabled);
  assert.ok(select.children.every(o=>!['auto','unknown'].includes(o.value)&&!/auto/i.test(o.textContent)));
 }
 await beginManual(h);
 assert.equal(save.disabled,true);assert.equal(field('model').value,'');
 assert.ok(field('model').children[0].disabled);
 assert.equal(field('effort').value,'high');
 await save.fire('click');await h.button('Cancel').fire('click');
 assert.equal(autoSwitch(h).getAttribute('aria-checked'),'true');
 assert.ok(!h.requests.some(m=>m.type.startsWith('chat-')));
 f.value.setAttribute('data-model-selection-label','gpt-6.3-astra-wm');
 f.level('max','GPT-6.3 Astra Max');await h.tick();
 await beginManual(h);
 const read=()=>['model','effort'].map(k=>field(k).value);
 assert.deepEqual(read(),['gpt-6.3-astra','max']);
 f.level('medium','GPT-6.3 Astra Medium');await h.tick();
 assert.deepEqual(read(),['gpt-6.3-astra','max']);
 assert.equal(w.db().chm4_chat_aaaaaaaa.lastPicker.effort,'medium');
 assert.equal(field('session'),null);
 const writes=w.writes();await save.fire('click');await h.tick();
 assert.equal(w.writes(),writes+1);
 assert.deepEqual(h.requests.filter(m=>m.type.startsWith('chat-')).map(m=>m.type),['chat-manual']);
 const r=w.db().chm4_chat_aaaaaaaa;
 assert.deepEqual([r.sessionMode,r.chatModel,r.chatEffort],[undefined,'gpt-6.3-astra','max']);
 await returnToAuto(h);
 assert.equal(h.ui().querySelector('.trackingSummary').textContent,'6.3 Astra · Medium');
});

test('a stale manual draft cannot overwrite newer choices in a second tab or follow navigation',async()=>{
 const w=timingWorker(),first=harness(undefined,undefined,false,false,w),second=harness(undefined,undefined,false,false,w);
 const reader=harness(undefined,undefined,false,false,w);
 workPickerFixture(first,'conversation');await first.tick();await second.tick();await reader.tick();
 await reader.ui().querySelector('.trackingToggle').fire('click');
 assert.equal(reader.ui().querySelector('.trackingToggle').getAttribute('aria-expanded'),'true');
 await beginManual(first);
 await chooseTimingProfile(second,'gpt-6.2-sol','max');
 const saved=structuredClone(w.db().chm4_chat_aaaaaaaa);
 reader.change('chm4_chat_aaaaaaaa',saved);await reader.tick();
 assert.equal(reader.ui().querySelector('.trackingToggle').getAttribute('aria-expanded'),'false');
 assert.equal(autoSwitch(reader).getAttribute('aria-checked'),'false');
 first.change('chm4_chat_aaaaaaaa',saved);await first.tick();
 await first.ui().querySelector('.saveManual').fire('click');await first.tick();
 assert.match(first.ui().textContent,/Tracking changed in another tab/);
 assert.deepEqual(w.db().chm4_chat_aaaaaaaa,saved);
 await beginManual(first);
 first.location.pathname='/c/bbbbbbbb';first.events['navigation:currententrychange']();await first.tick();
 assert.equal(autoSwitch(first).getAttribute('aria-checked'),'true');
 assert.match(first.ui().querySelector('.manualFields').className,/hidden/);
 assert.equal(w.db().chm4_chat_bbbbbbbb?.chatModel,undefined);
});
test('manual writes reject missing or invalid fields without changing saved data',async()=>{
 const w=timingWorker({chm4_meta:{epoch:'prior'},chm4_chat_aaaaaaaa:{tokens:7100,userTurns:63,messages:126,chatEffort:'ultra'}});
 const baseline=await w.send({type:'get',id:'aaaaaaaa'}),before=structuredClone(w.db()),writes=w.writes();
 const change={type:'chat-manual',id:'aaaaaaaa',epoch:baseline.epoch,revision:baseline.record.revision,
  expected:{session:'unknown',model:'auto',effort:'ultra'},session:'work',model:'gpt-6.3-astra',effort:'high'};
 for(const field of ['model','session','effort']){
  for(const invalid of [undefined,'','auto','unknown','latest']){
   const result=await w.send({...change,[field]:invalid});
   assert.equal(result.ok,false);assert.equal(result.error,'invalid_'+field);
  }
 }
 assert.equal(w.writes(),writes);assert.deepEqual(w.db(),before);
});

test('Tab inserts the exact long prompt and protects the trigger from explicit or silent truncation',async()=>{
 const h=harness();await h.tick();
 const prompt='  🔎 한글\n\n\x60\x60\x60js\n  let answer = 42;\n\x60\x60\x60\n'+'é'.repeat(70000)+'\nEND\n';
 const trigger='/audit-'+'long'.repeat(10);
 h.change(C.SHORTCUTS_KEY,[{command:trigger,prompt}]);
 const editor={id:'prompt-textarea',tagName:'TEXTAREA',value:trigger,selectionStart:0,selectionEnd:trigger.length,
  setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end;},
  getBoundingClientRect(){return {left:5,top:10,bottom:50};}};
 h.document.activeElement=editor;
 const hit=()=>h.events.keydown({isTrusted:true,key:'Tab',target:editor,preventDefault(){},stopImmediatePropagation(){}});
 let attempts=0,mode='normal';
 h.document.execCommand=(cmd,ui,value)=>{
  attempts++;assert.equal(cmd,'insertText');
  editor.value=mode==='clamp'?value.slice(0,12000):mode==='corrupt'&&value===prompt?value.replace('42','43'):value;return true;
 };
 const alert=()=>h.body.querySelector('[role="alert"]');
 hit();assert.equal(editor.value.length,prompt.length);assert.equal(editor.value,prompt);assert.equal(attempts,1);
 editor.value=trigger;editor.maxLength=1000;hit();assert.equal(attempts,1);assert.equal(editor.value,trigger);
 assert.match(alert().textContent,/fit|limit/i);
 editor.maxLength=-1;
 for(mode of ['clamp','corrupt']){
  h.events.input({target:editor});hit();
  assert.equal(editor.value,trigger);assert.match(alert().textContent,/restored/i);
  assert.ok(!alert().textContent.includes('한글'));
 }
 assert.ok(!JSON.stringify(h.requests).includes('한글'));
});
test('a rich composer with logical paragraphs keeps blank lines, and a partial write restores the typed prefix',async()=>{
 const h=harness();await h.tick();
 const prompt='첫째 🧪\n\n    indented line\n'+'e'.repeat(8500)+'\nlast line';
 h.change(C.SHORTCUTS_KEY,[{command:'/check',prompt}]);
 const node={},range={cloneRange(){return this;},selectNodeContents(){}};
 const selection={rangeCount:1,anchorNode:node,focusNode:node,getRangeAt:()=>range,removeAllRanges(){},addRange(){}};
 const editor={id:'prompt-textarea',isContentEditable:true,tagName:'DIV',contains:n=>n===node,
   getBoundingClientRect:()=>({left:60,top:300,bottom:350})};
 const show=lines=>{
   editor.innerText=lines.join('\n\n');
   editor.childNodes=lines.map(s=>({tagName:'P',nodeType:1,childNodes:s?[{nodeType:3,nodeValue:s}]:[{nodeType:1,tagName:'BR',classList:{contains:()=>true}}]}));
 };
 h.document.activeElement=editor;h.document.getSelection=()=>selection;h.document.createRange=()=>range;
 let truncate=false;
 h.document.execCommand=(cmd,ui,text)=>{show((truncate?text.slice(0,300):text).split('\n'));return true;};
 const hit=()=>h.events.keydown({isTrusted:true,key:'Tab',target:editor,preventDefault(){},stopImmediatePropagation(){}});
 show(['/ch']);hit();assert.equal(editor.innerText,prompt.split('\n').join('\n\n'));
 truncate=true;show(['/ch']);hit();assert.equal(editor.innerText,'/ch');assert.match(h.body.querySelector('[role="alert"]').textContent,/restored/i);
});

test('a late clamp is caught without replacing later user edits, submissions or another focused draft',async()=>{
 const h=harness();await h.tick();
 const prompt='Start\n'+'a'.repeat(9000)+'\nEND';
 h.change(C.SHORTCUTS_KEY,[{command:'/check',prompt}]);
 const editor={id:'prompt-textarea',tagName:'TEXTAREA',value:'/check',isConnected:true,setSelectionRange(){},
   getBoundingClientRect(){return {left:12,top:60,bottom:90};}};
 let frame;
 h.context.window.requestAnimationFrame=fn=>{frame=fn;};
 h.document.execCommand=(cmd,ui,text)=>{editor.value=text;return true;};
 for(const scenario of ['clamp','typed','submitted','blurred','remounted']){
  h.document.activeElement=editor;editor.isConnected=true;editor.value='/check';
  const event={isTrusted:true,key:'Tab',target:editor,preventDefault(){},stopImmediatePropagation(){}};
  frame=null;h.events.keydown(event);assert.equal(editor.value,prompt);assert.equal(typeof frame,'function');
  editor.value=prompt.slice(0,7000);
  if(scenario==='typed')h.events.input({target:editor});
  if(scenario==='submitted'){editor.value='';h.events.keydown({...event,key:'Enter',shiftKey:true});}
  if(scenario==='blurred'){h.events.focusout({target:editor});h.document.activeElement=null;}
  if(scenario==='remounted')editor.isConnected=false;
  const draft=editor.value;frame();
  assert.equal(editor.value,scenario==='clamp'?'/check':draft,scenario);
 }
});
test('a composer that refuses the recovery insert gets a replacement input event, never a send',async()=>{
 const h=harness();await h.tick();h.change(C.SHORTCUTS_KEY,[{command:'/check',prompt:'Testing a prompt longer than the hidden maximum.'}]);
 const fired=[],editor={id:'prompt-textarea',tagName:'TEXTAREA',value:'/ch',setSelectionRange(){},
   getBoundingClientRect(){return {left:12,top:60,bottom:90};},dispatchEvent(e){fired.push(e.type);}};
 h.document.activeElement=editor;
 h.context.InputEvent=class{constructor(type){this.type=type;}};
 h.document.execCommand=(cmd,ui,text)=>{if(text==='/ch')return false;editor.value=text.slice(0,15);return true;};
 h.events.keydown({isTrusted:true,key:'Tab',target:editor,preventDefault(){},stopImmediatePropagation(){}});
 assert.equal(editor.value,'/ch');assert.deepEqual(fired,['input']);
 assert.match(h.body.querySelector('[role="alert"]').textContent,/restored/i);
});

test('unified picker keeps the existing thread policy through effort, model, missing marker and restart',async()=>{
 for(const legacy of ['work','chat','unknown']){
  const lastPicker=legacy==='work'?{model:'gpt-6.3-astra',effort:'medium',mode:'work'}:
    legacy==='chat'?{model:'gpt-6-pro',effort:'medium',mode:'chat'}:undefined;
  const seed={chm4_meta:{epoch:'stable'},chm4_settings:{workTokenBudget:200000,workTurnBudget:300},
   chm4_chat_aaaaaaaa:{tokens:92000,userTurns:100,messages:200,...(lastPicker?{lastPicker}:{})}};
  const w=timingWorker(seed),h=harness(undefined,undefined,false,false,w);
  await h.tick();
  const read=h=>{const d=JSON.parse(h.ui().querySelector('pre').textContent);
   return [d.budgetSource,d.planningPolicy.tokenBudget,d.planningPolicy.turnBudget,d.planningPolicy.warnPercent,d.planningPolicy.criticalPercent,h.ui().querySelector('.headerStatus').textContent,h.ui().querySelector('.compactNote').textContent];};
  const trace=[read(h)],f=workPickerFixture(h,'conversation');
  for(const [slug,level] of [['gpt-6.3-astra-wm','medium'],['gpt-6.3-astra-wm','high'],['gpt-6.3-astra','high'],['gpt-6-pro','medium'],['gpt-6.2-sol-wm','high']]){
   f.model.setAttribute('data-model-selection-label',slug);f.select(level);await h.tick();trace.push(read(h));
  }
  const again=harness(undefined,undefined,false,false,timingWorker(w.db()));await again.tick();trace.push(read(again));
  assert.equal(trace[0][5],legacy==='work'?'Plan 46%':'Plan 92%');
  assert.equal(trace[0][6].includes('Prepare handoff'),legacy!=='work');
  assert.deepEqual(trace[0].slice(0,5),[legacy==='work'?'saved':'default',...(legacy==='work'?[200000,300]:[100000,180]),70,90]);
  assert.deepEqual(trace,trace.map(()=>trace[0]));
 }
});

test('unified picker preserves historical Work, snapshots later sends, restores backup and keeps unrelated settings',async()=>{
 const caseId='12341234-0000-0000-0000-000012341234',chat='chm4_chat_aaaaaaaa',oldPicker={model:'gpt-6.3-astra',effort:'medium',mode:'work'};
 const oldSample={u:1,t:92000,hour:100,jump:false,sessionMode:'work',model:'gpt-6.3-astra',effort:'medium'};
 const historic={kind:'reading',u:1,t:92000,sessionMode:'work',planningBasis:'visible',policy:[200000,300,70,90],captureVersion:'0.5.77',minute:0,seq:1};
 const seed={chm4_meta:{epoch:'stable'},chm4_settings:{workTokenBudget:200000,workTurnBudget:300},
  [C.SHORTCUTS_KEY]:[{command:'/test',prompt:'X'.repeat(9001)}],
  [chat]:{tokens:92000,userTurns:1,messages:1,lastPicker:oldPicker,ledger:[[C.fingerprint('user','m:first'),92000,1]]},
  clw_research_config_v1:{enabled:true},clw_research_case_v1_aaaaaaaa:{schema:1,caseId,epoch:'stable',samples:[oldSample],lastSeenHour:100},
  ['clw_research_events_v1_'+caseId]:{schema:1,caseId,events:[historic],startedAt:Date.now(),truncated:[]}};
 const w=timingWorker(seed),h=harness(undefined,undefined,false,false,w),f=workPickerFixture(h,'conversation');
 const out=async w=>(await w.send({type:'research-export'},modelTestOptions)).report;
 f.model.setAttribute('data-model-selection-label','gpt-6.3-astra');f.select('high');await h.tick();
 const initial=await out(w);
 assert.deepEqual(initial.eventStudy.cases[0].events,[historic]);
 const a=beginTimingTurn(h,'next');
 f.model.setAttribute('data-model-selection-label','gpt-6.2-sol');f.select('medium');await h.tick();
 attachClock(h,a,'Worked for 15s');await h.tick();
 const b=beginTimingTurn(h,'later');await h.tick();
 f.select('high');await h.tick();attachClock(h,b,'Worked for 12s');await h.tick();
 const restart=timingWorker(w.db());
 const report=await out(restart),samples=report.cases[0].samples;
 assert.equal(report.cases[0].savedSessionMode,'work');
 assert.equal(report.cases[0].currentSessionMode,'unknown');
 assert.deepEqual(samples.map(x=>[x.userTurns,x.sessionMode,x.selectedModelAtSend,x.selectedEffortAtSend]),
  [[1,'work','gpt-6.3-astra','medium'],[2,undefined,'gpt-6.3-astra','high'],[3,undefined,'gpt-6.2-sol','medium']]);
 const readings=report.eventStudy.cases[0].events.filter(e=>e.kind==='reading');
 assert.deepEqual(readings.map(e=>[e.u,e.sessionMode,e.policy]),[[1,'work',historic.policy],[2,'unknown',historic.policy],[3,'unknown',historic.policy]]);
 assert.equal(samples[2].replyTiming.estimatedTokens,216);
 assert.deepEqual(w.db()[chat].lastPicker,oldPicker);
 assert.deepEqual(w.db()[chat].autoPicker,{model:'gpt-6.2-sol',effort:'high'});
 assert.deepEqual(w.db().chm4_settings,seed.chm4_settings);
 assert.deepEqual(w.db()[C.SHORTCUTS_KEY],seed[C.SHORTCUTS_KEY]);
 const {backup}=await restart.send({type:'backup-export'},modelTestOptions);
 assert.equal(backup.schemaVersion,13);
 assert.deepEqual(backup.payload.chats.aaaaaaaa.lastPicker,oldPicker);
 assert.ok((await restart.send({type:'backup-import',backup,confirm:'REPLACE'},modelTestOptions)).ok);
 assert.deepEqual(restart.db()[chat].autoPicker,w.db()[chat].autoPicker);
 assert.deepEqual((await out(restart)).cases[0].samples,samples);
 const again=harness([...h.main.children],undefined,false,false,restart);await again.tick();
 assert.equal(JSON.parse(again.ui().querySelector('pre').textContent).planningPolicy.tokenBudget,200000);
 await legacySession(again,'chat');await again.tick();
 assert.equal(JSON.parse(again.ui().querySelector('pre').textContent).planningPolicy.tokenBudget,100000);
 await legacySession(again,'unknown');
 assert.equal(JSON.parse(again.ui().querySelector('pre').textContent).planningPolicy.tokenBudget,200000);
});

test('unified inline Sol, Astra, Pro level and old 6 Pro model are distinct at send',async()=>{
 const w=timingWorker();await w.send({type:'research-enable',enabled:true},modelTestOptions);
 const h=harness(undefined,undefined,false,false,w),f=latestChatButton(h);
 const examples=[['6.2 Sol Instant','gpt-6.2-sol','instant'],['6.3 Astra Medium','gpt-6.3-astra','medium'],
  ['6.3 Astra Pro','gpt-6.3-astra','ultra'],['6 Pro','gpt-6-pro',undefined],['High',undefined,'high']];
 f.button.removeAttribute('data-selected-reasoning-effort');
 for(const [i,[label]] of examples.entries()){
  f.value.textContent=label;h.mutate(f.value);await h.tick();
  const a=beginTimingTurn(h,'inline'+i);await h.tick();
  attachClock(h,a,'Worked for 10s');await h.tick();
 }
 const {report}=await w.send({type:'research-export'},modelTestOptions);
 assert.deepEqual(report.cases[0].samples.slice(1).map(s=>[s.selectedModelAtSend,s.selectedEffortAtSend,s.sessionMode]),examples.map(([,m,e])=>[m,e,undefined]));
});

test('unified controls keep existing numeric limits and old labels when saving or clearing pins',async()=>{
 for(const mode of ['work','chat',null]){
  const key='chm4_chat_aaaaaaaa',settings={tokenBudget:112000,turnBudget:199,workTokenBudget:300000,workTurnBudget:300};
  const seed={chm4_meta:{epoch:'original'},chm4_settings:settings,[key]:{tokens:223254,userTurns:105,messages:206,...(mode?{sessionMode:mode}:{})}};
  const w=timingWorker(seed),h=harness([],undefined,false,false,w),f=workPickerFixture(h,'conversation');
  await h.tick();
  const verify=()=>{
   const root=h.ui(),diag=JSON.parse(root.querySelector('pre').textContent);
   assert.equal(root.querySelector('select[id="chat-session"]'),null);
   assert.equal(root.querySelector('.detectedSession'),null);
   assert.doesNotMatch(root.querySelector('.trackingSummary').textContent,/Work|Chat|budget/);
   assert.equal(root.querySelectorAll('input').filter(i=>i.type==='number').length,4);
   assert.deepEqual([diag.planningPolicy.tokenBudget,diag.planningPolicy.turnBudget],mode==='work'?[300000,300]:[112000,199]);
   assert.equal(w.db()[key].sessionMode,mode??undefined);
   assert.deepEqual(w.db().chm4_settings,settings);
  };
  verify();assert.equal(autoSwitch(h).getAttribute('aria-checked'),'true');
  await chooseTimingProfile(h,'gpt-6.2-sol','medium');verify();
  f.select('high');await h.tick();await returnToAuto(h);verify();
  assert.equal(w.db()[key].chatModel,undefined);assert.equal(w.db()[key].chatEffort,undefined);
 }
});

test('unified editor preserves a manually assigned legacy budget and separates new research after upgrade',async()=>{
 const caseId='98761234-0000-0000-0000-000012341234',key='chm4_chat_aaaaaaaa';
 const old={kind:'reading',u:1,t:223254,sessionMode:'work',planningBasis:'visible',policy:[300000,300,70,90],captureVersion:'0.5.83',minute:0,seq:1};
 const warning={...old,seq:2,kind:'warning',level:'soon'};
 const seed={chm4_meta:{epoch:'old'},chm4_settings:{workTokenBudget:300000,workTurnBudget:300},[key]:{tokens:223254,userTurns:1,messages:1,
   sessionMode:'work',chatModel:'gpt-6.2-sol',chatEffort:'high',ledger:[[C.fingerprint('user','m:first'),223254,1]]},
   clw_research_config_v1:{enabled:true},clw_research_case_v1_aaaaaaaa:{schema:1,caseId,epoch:'old',samples:[{u:1,t:223254,hour:1,jump:false,sessionMode:'work'}],lastSeenHour:1},
   ['clw_research_events_v1_'+caseId]:{schema:1,caseId,events:[old,warning],startedAt:Date.now(),truncated:[]}};
 const w=timingWorker(seed),h=harness(undefined,undefined,false,false,w),f=workPickerFixture(h,'conversation');
 f.select('medium');await h.tick();await returnToAuto(h);
 const out=async()=>(await w.send({type:'research-export'},modelTestOptions)).report;
 const first=await out();
 assert.deepEqual(first.eventStudy.cases[0].events,[old,warning]);
 const reply=beginTimingTurn(h,'later');await h.tick();attachClock(h,reply,'Worked for 10s');await h.tick();
 const report=await out();
 const study=report.cases[0];
 assert.equal(study.savedSessionMode,'work');assert.equal(study.currentSessionMode,'unknown');
 assert.deepEqual(study.samples.map(x=>[x.userTurns,x.sessionMode,x.selectedEffortAtSend]),[[1,'work',undefined],[2,undefined,'medium']]);
 const events=report.eventStudy.cases[0].events;
 assert.deepEqual(events.slice(0,2),[old,warning]);
 assert.deepEqual(events.slice(2).map(e=>[e.kind,e.u,e.sessionMode,e.policy]),[['reading',2,'unknown',old.policy]]);
 assert.equal(w.db()[key].sessionMode,'work');
});

test('Auto shows the visible family for generic unified IDs without reclassifying timing or research',async()=>{
 const w=timingWorker();await w.send({type:'research-enable',enabled:true},modelTestOptions);
 const h=harness(undefined,undefined,false,false,w),f=workPickerFixture(h,'conversation');
 const row=()=>h.ui().querySelector('.trackingSummary').textContent;
 f.model.setAttribute('data-model-selection-label','gpt-6-2-thinking');
 f.model.textContent='6.2 Sol High';await h.tick();
 assert.equal(row(),'6.2 Sol · High');
 assert.equal(h.ui().querySelector('.detectedModel').textContent,'6.2 Sol (picker)');
 const a=beginTimingTurn(h,'shown');await h.tick();f.select('medium');await h.tick();
 assert.equal(row(),'6.2 Sol · Medium');
 attachClock(h,a,'Worked for 20s');await h.tick();
 for(const [slug,label,expected] of [
  ['gpt-6-2-thinking','6.2 Astra','6.2 Astra'],
  ['gpt-6-1-thinking','GPT-6.1 TerraMedium','6.1 Terra'],
  ['gpt-6-thinking','6 Luna','6 Luna'],
  ['gpt-6-2-thinking','6.2 High','6.2 Thinking'],
  ['gpt-6-2-thinking','6.1 Terra','6.2 Thinking'],
  ['gpt-6-2-thinking','6.2 Sol private text','6.2 Thinking'],
  ['gpt-6.3-astra-wm','6.2 Sol','6.3 Astra'],
  ['gpt-6-pro','6 Pro','6 Pro']
 ]){
  f.model.setAttribute('data-model-selection-label',slug);f.model.textContent=label;h.mutate(f.model);await h.tick();
  assert.equal(row(),expected+' · Medium');
 }
 const s=(await w.send({type:'research-export'},modelTestOptions)).report.cases[0].samples.at(-1);
 assert.deepEqual([s.selectedModelAtSend,s.selectedEffortAtSend,s.replyTiming.model,s.replyTiming.rate],
  ['gpt-6-2-thinking','high','gpt-6-2-thinking',null]);
 assert.ok(!h.ui().querySelector('pre').textContent.includes('private text'));
});

test('Auto follows same-version family changes on a button marker, respecting pins and conflicting controls',async()=>{
 const h=harness(),f=latestChatButton(h);
 f.button.setAttribute('data-model-selection-label','gpt-6-2-thinking');
 const row=()=>h.ui().querySelector('.trackingSummary').textContent;
 f.level('high','6.2 Sol High');await h.tick();
 assert.equal(row(),'6.2 Sol · High');
 await chooseTimingProfile(h,'gpt-6.3-astra','medium');
 assert.equal(row(),'6.3 Astra · Medium');
 await returnToAuto(h);assert.equal(row(),'6.2 Sol · High');
 f.value.textContent='6.2 Terra High';h.mutate(f.value);await h.tick();
 assert.equal(row(),'6.2 Terra · High');
 const b=latestChatButton(h);b.button.setAttribute('data-model-selection-label','gpt-6-2-thinking');
 b.level('high','6.2 Sol High');await h.tick();
 assert.equal(row(),'6.2 Thinking · High');
 b.region.setAttribute('aria-hidden','true');h.observer.fn([{target:b.region,type:'attributes',attributeName:'aria-hidden'}]);await h.tick();
 assert.equal(row(),'6.2 Terra · High');
});

test('generic header and compact model marker show only a corroborated family',async()=>{
 const h=harness(),f=splitPicker(h,'');
 const marker=new Node('span');marker.setAttribute('data-model-selection-label','gpt-6-2-thinking');
 marker.textContent='6.2 Sol';f.header.append(marker);await h.tick();
 assert.equal(h.ui().querySelector('.trackingSummary').textContent,'6.2 Sol · High');
 f.header.remove();f.button.append(marker);marker.textContent='Sol';f.select('xhigh');await h.tick();
 assert.equal(h.ui().querySelector('.trackingSummary').textContent,'6.2 Sol · Extra high');
});

const studyOptionsUnified={id:'test-extension',url:'chrome-extension://test-extension/options.html'};
const exportStudy=async w=>(await w.send({type:'research-export'},studyOptionsUnified)).report;
const eventsOf=async w=>(await exportStudy(w)).eventStudy.cases.flatMap(c=>c.events);
function restoredStudy(){
 return timingWorker({chm4_meta:{epoch:'stable'},chm4_chat_aaaaaaaa:{tokens:132722,userTurns:167,messages:334},
   chm4_settings:{tokenBudget:250000,turnBudget:300},clw_research_config_v1:{enabled:true}});
}
function nativeBlock(text="You've reached the maximum length for this conversation, but you can keep talking by starting a new chat."){
 const root=new Node('div'),description=new Node('span'),action=new Node('button');
 root.setAttribute('role','alert');description.textContent=text;action.textContent='Start new chat';
 root.append(description,action);return root;
}
test('a native block with an action confirms once in compact view and pairs with earlier degradation',async()=>{
 const w=timingWorker();await w.send({type:'research-enable',enabled:true},studyOptionsUnified);
 const h=harness([message('first')],undefined,false,false,w);await h.tick();
 h.button('Degradation noticed').onclick({isTrusted:true});await h.tick();
 h.main.append(message('second'));h.mutate();await h.tick();
 for(const text of ['Usage limit reached','Network error','This chat might be getting long',"User says: You’ve reached the maximum length for this conversation."]){
   const n=nativeBlock(text);h.body.append(n);h.mutate(n);await h.tick();n.remove();
 }
 const quote=new Node('pre');quote.append(nativeBlock());h.body.append(quote);
 const hidden=nativeBlock();hidden.children[0].setAttribute('hidden','');h.body.append(hidden);
 h.mutate(hidden);await h.tick();
 assert.equal((await eventsOf(w)).filter(e=>e.kind==='C').length,0);
 const n=nativeBlock();h.body.append(n);h.mutate(n);await h.tick();
 const episode=(await exportStudy(w)).eventStudy.degradationToClosure[0];
 assert.equal(episode.closure?.turn,2);assert.equal(episode.turnsBetween,1);
 assert.equal(episode.closure.source,'chatgpt-notice');
 assert.match(h.ui().querySelector('.noticeStatus').textContent,/Length block recorded/);
 h.mutate(n);await h.tick();
 const reopened=harness([message('second'),nativeBlock()],undefined,false,false,w);await reopened.tick();
 assert.equal((await eventsOf(w)).filter(e=>e.kind==='C').length,1);
});
test('an already-blocked page does not invent a prospective closure on reload, manual fallback works',async()=>{
 const w=restoredStudy(),notice=nativeBlock();notice.children[1].remove();
 const h=harness([message('opened'),notice],undefined,false,false,w);await h.tick();
 assert.equal((await eventsOf(w)).filter(e=>e.kind==='C').length,0);
 assert.match(h.ui().querySelector('.noticeStatus').textContent,/already visible/i);
 h.button('Length blocked').onclick({isTrusted:true});await h.tick();
 assert.deepEqual((await eventsOf(w)).filter(e=>e.kind==='C').map(e=>e.source),['user-report']);
 assert.match(h.ui().querySelector('.noticeStatus').textContent,/Length block recorded/);
});
test('a hidden sibling in a shared message wrapper cannot inflate a visible reply',async()=>{
 const group=new Node('section'),first=message('first','a'.repeat(400),'assistant'),second=message('second','b'.repeat(800),'assistant');
 group.setAttribute('data-message-author-role','assistant');second.setAttribute('hidden','');group.append(first,second);
 const h=harness([group]);await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.tokens,100);
 assert.equal(h.data.chats.aaaaaaaa.ledger.length,1);
 first.setAttribute('hidden','');second.removeAttribute('hidden');h.mutate(group);await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.ledger.length,2);
 assert.match(h.ui().textContent,/alternatives observed/i);
 first.removeAttribute('hidden');second.setAttribute('hidden','');h.mutate(group);await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.ledger.length,2);
 assert.equal(h.data.chats.aaaaaaaa.tokens,300);
});
test('window-relative fallback identifiers in legacy attributes never enter the ledger',async()=>{
 const a=message('fallback-turn-1'),b=message(null);b.setAttribute('data-turn-id','fallback-turn-22');
 const h=harness([a,b]);await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.ledger.length,0);
 assert.match(h.ui().textContent,/Snapshot-only/);
});

test('alerts with a separate title retain description support, refuse hidden text and report write failures',async()=>{
 const switches={failEventWrite:true},w=timingWorker({},switches);
 await w.send({type:'research-enable',enabled:true},studyOptionsUnified);
 const h=harness(undefined,undefined,false,false,w);await h.tick();
 const n=nativeBlock();n.setAttribute('data-sonner-toast','');n.removeAttribute('role');
 n.children[0].setAttribute('data-description','');n.children[0].setAttribute('aria-hidden','true');
 const title=new Node('strong');title.textContent='Conversation error';n.append(title);
 h.body.append(n);h.mutate(n);await h.tick();
 assert.ok(!h.requests.some(m=>m.notice));
 n.children[0].removeAttribute('aria-hidden');h.mutate(n);await h.tick();
 assert.match(h.ui().querySelector('.noticeStatus').textContent,/not saved/);
 assert.equal((await eventsOf(w)).filter(e=>e.kind==='C').length,0);
 switches.failEventWrite=false;await h.tick(16000);h.mutate(n);await h.tick();
 assert.match(h.ui().querySelector('.noticeStatus').textContent,/Length block recorded/);
 assert.equal((await eventsOf(w)).filter(e=>e.kind==='C').length,1);
});
test('a delayed remount of an already classified closure stays out of prospective comparisons',async()=>{
 const w=restoredStudy(),first=harness([message('existing'),nativeBlock()],undefined,false,false,w);await first.tick();
 assert.equal((await exportStudy(w)).cases[0].outcome?.code,'C');
 const reopened=harness([message('existing')],undefined,false,false,w);await reopened.tick();
 const banner=nativeBlock();reopened.body.append(banner);reopened.mutate(banner);await reopened.tick();
 assert.equal((await eventsOf(w)).filter(e=>e.kind==='C').length,0);
});
test('changing the only message ID inside a stable turn flags possible edits without discarding history',async()=>{
 for(const role of ['user','assistant']){
  const wrap=new Node('article'),item=message('initial','x'.repeat(400),role);
  wrap.setAttribute('data-turn-id','stable-turn');wrap.append(item);
  const h=harness([wrap]);await h.tick();
  const risk=()=>JSON.parse(h.ui().querySelector('pre').textContent).possibleAlternatives;
  item.textContent='a'.repeat(410);h.mutate(item);await h.tick();
  assert.ok(!risk());
  item.setAttribute('data-message-id','sibling');h.mutate(item);await h.tick();
  assert.equal(risk(),true);
  assert.equal(h.data.chats.aaaaaaaa.ledger.length,2);
  assert.match(h.ui().querySelector('.compactCounts').textContent,/may include alternatives/i);
  h.main.textContent='';h.mutate();await h.tick();assert.equal(risk(),true);
  h.location.pathname='/c/bbbbbbbb';h.events['navigation:currententrychange']();await h.tick();
  assert.equal(risk(),false);
 }
});

test('unmounting, remounting and adding multiple same-role units do not imply an edit',async()=>{
 const {turn,answerSearch}=modernTurn(),h=harness([turn]);
 await h.tick();
 const before=h.data.chats.aaaaaaaa.tokens;
 turn.remove();h.mutate();await h.tick();
 h.main.append(turn);h.mutate();await h.tick();
 assert.equal(h.data.chats.aaaaaaaa.tokens,before);
 const extra=message('extra','text','assistant');turn.append(extra);h.mutate();await h.tick();
 answerSearch.remove();h.mutate();await h.tick();
 assert.equal(JSON.parse(h.ui().querySelector('pre').textContent).possibleAlternatives,false);
});

async function changeBudget(h,key,value){
 const field=h.ui().querySelector('input[id="'+key+'"]');
 field.value=String(value);await field.fire('change');await h.tick();
}
const newUnifiedStudy=async()=>{
 const w=timingWorker({chm4_meta:{epoch:'stable'},chm4_settings:{tokenBudget:250000,turnBudget:300}});
 await w.send({type:'research-enable',enabled:true},studyOptionsUnified);
 const h=harness(undefined,undefined,false,false,w),f=workPickerFixture(h,'plain');
 await h.tick();return {w,h,f};
};
test('budget edits on a degradation turn preserve send evidence, first reading and observed warning changes',async()=>{
 const {h,w}=await newUnifiedStudy();
 for(const id of ['before','during']){
  const a=beginTimingTurn(h,id);await h.tick();attachClock(h,a,'Worked for 18s');await h.tick();
 }
 const before=(await eventsOf(w)).filter(e=>e.kind==='reading');
 for(const amount of [275000,300000,250000,300000])await changeBudget(h,'tokenBudget',amount);
 h.button('Degradation noticed').onclick({isTrusted:true});await h.tick();
 const report=await exportStudy(timingWorker(w.db())),study=report.eventStudy,events=study.cases[0].events;
 assert.deepEqual(events.filter(e=>e.kind==='reading').map(e=>e.seq),before.map(e=>e.seq));
 assert.deepEqual(events.filter(e=>e.kind==='reading'),before);
 assert.deepEqual(report.cases[0].samples.at(-1).policyAtSend,[250000,300,70,90]);
 const d=events.find(e=>e.kind==='D');
 assert.deepEqual(d.policy,[300000,300,70,90]);
 assert.deepEqual(d.atSend.policy,[250000,300,70,90]);
 assert.equal(study.degradationToClosure[0].onset.priorForecast,null);
 const pair=study.sendComparisons[0];
 assert.equal(pair.status,'matched');assert.equal(pair.policyChangedByReport,true);
 assert.deepEqual([pair.kind,pair.turn,pair.priorTurn,pair.priorSeq,pair.visibleWarning],['D',3,2,before.at(-2).seq,false]);
 assert.equal(study.comparison.elapsed.D.paired,0);
 assert.equal(h.ui().querySelector('pre').textContent.includes('"tokenBudget": 300000'),true);
});
test('send policy survives a settings change before the user bubble mounts and a different model during the reply',async()=>{
 const {h,w,f}=await newUnifiedStudy(),a=beginTimingTurn(h,'race');
 await changeBudget(h,'tokenBudget',310000);
 f.model.setAttribute('data-model-selection-label','gpt-6-pro');f.select('medium');await h.tick();
 attachClock(h,a,'Worked for 33s');await h.tick();
 h.button('Still usable').onclick({isTrusted:true});await h.tick();
 const report=await exportStudy(w),s=report.cases[0].samples.at(-1);
 assert.deepEqual(s.policyAtSend,[250000,300,70,90]);
 assert.deepEqual([s.sessionMode,s.selectedModelAtSend,s.selectedEffortAtSend],[undefined,'gpt-6.3-astra','high']);
 assert.deepEqual([s.replyTiming.seconds,s.replyTiming.rate],[33,null]);
 const event=report.eventStudy.cases[0].events.find(e=>e.kind==='usable');
 assert.deepEqual([event.sessionMode,event.atSend.sessionMode,event.atSend.model,event.atSend.effort],['unknown','unknown','gpt-6.3-astra','high']);
 assert.equal(report.eventStudy.sendComparisons[0].status,'unknown');
});
test('same settings keep different effort and model groups separate despite a later matching picker',async()=>{
 const {h,w,f}=await newUnifiedStudy();
 const submit=async id=>{const a=beginTimingTurn(h,id);await h.tick();attachClock(h,a,'Worked for 65s');await h.tick();};
 await submit('ref');const original=(await eventsOf(w)).filter(e=>e.kind==='reading');
 f.select('medium');await h.tick();await submit('changed');
 f.select('high');await h.tick();h.button('Still usable').onclick({isTrusted:true});await h.tick();
 f.model.setAttribute('data-model-selection-label','gpt-6.2-sol-wm');f.select('medium');await h.tick();await submit('other');
 h.button('Degradation noticed').onclick({isTrusted:true});await h.tick();
 const r=await exportStudy(timingWorker(w.db()));
 assert.deepEqual(r.eventStudy.sendComparisons.map(x=>[x.kind,x.status,x.differences]),[['usable','different',['effort']],['D','different',['model']]]);
 assert.deepEqual(r.eventStudy.cases[0].events.filter(e=>e.kind==='reading'&&e.u<=2),original);
 assert.deepEqual(r.cases[0].samples.slice(-3).map(s=>s.selectedEffortAtSend),['high','medium','medium']);
});
test('a budget change between sends cannot retroactively qualify a prior forecast',async()=>{
 const {h,w}=await newUnifiedStudy();
 const a=beginTimingTurn(h,'one');await h.tick();attachClock(h,a,'Worked for 21s');await h.tick();
 const first=(await eventsOf(w)).filter(e=>e.kind==='reading').at(-1);
 await changeBudget(h,'turnBudget',250);
 const b=beginTimingTurn(h,'two');await h.tick();attachClock(h,b,'Worked for 19s');await h.tick();
 h.button('Length blocked').onclick({isTrusted:true});await h.tick();
 const r=await exportStudy(w);
 assert.equal(r.eventStudy.comparison.allAvailable.visible.C.cases,0);
 assert.equal(r.eventStudy.sendComparisons[0].priorSeq,first.seq);
 assert.deepEqual(r.eventStudy.sendComparisons[0].differences,['policy']);
 assert.equal(r.eventStudy.sendComparisons[0].status,'different');
});

test('same generic picker ID preserves the family at send, blocks false pooling and survives worker reload',async()=>{
 const {h,w,f}=await newUnifiedStudy();
 f.model.setAttribute('data-model-selection-label','gpt-6-2-thinking');
 const families=['Sol','Terra','Astra','Sol','Terra','Astra','Sol','Terra','Astra'];
 for(const [i,name] of families.entries()){
  f.model.textContent='6.2 '+name;f.select('high');await h.tick();
  const a=beginTimingTurn(h,'rotate'+i);await h.tick();
  attachClock(h,a,'Worked for '+(i<6?'10':'30')+'s');await h.tick();
 }
 f.model.textContent='6.2 Sol';f.select('medium');await h.tick();
 h.button('Still usable').onclick({isTrusted:true});await h.tick();
 const r=await exportStudy(timingWorker(w.db())),samples=r.cases[0].samples.slice(1);
 const names=families.map(n=>'gpt-6.2-'+n.toLowerCase());
 assert.deepEqual(samples.map(s=>s.visibleModelAtSend),names);
 assert.ok(samples.every(s=>s.selectedModelAtSend==='gpt-6-2-thinking'&&s.selectedEffortAtSend==='high'&&s.replyTiming.rate===null));
 const reads=r.eventStudy.cases[0].events.filter(e=>e.kind==='reading'&&e.u>1);
 assert.deepEqual(reads.map(e=>e.atSend.visibleModel),names);
 assert.equal(reads.at(-1).forecast.elapsed.flag,null);
 assert.deepEqual(r.eventStudy.sendComparisons[0].differences,['visibleModel']);
 await beginManual(h);
 assert.equal(h.ui().querySelector('select[id="chat-model"]').value,'gpt-6.2-sol');
});
test('a literal Pro level stays distinguishable from an Ultra level and the versioned Pro model',async()=>{
 const {h,w,f}=await newUnifiedStudy();
 for(const level of ['pro','ultra']){
  f.select(level);await h.tick();
  assert.equal(h.ui().querySelector('.trackingSummary').textContent,'6.3 Astra · '+(level==='pro'?'Pro':'Ultra'));
  const a=beginTimingTurn(h,level);await h.tick();attachClock(h,a,'Worked for 20s');await h.tick();
 }
 const r=await exportStudy(w);
 assert.deepEqual(r.cases[0].samples.slice(-2).map(s=>[s.selectedEffortAtSend,s.visibleEffortAtSend]),[['ultra','pro'],['ultra',undefined]]);
});
test('explicitly excluding a false closure removes it from every comparison without erasing history',async()=>{
 const {h,w}=await newUnifiedStudy();
 h.button('Degradation noticed').onclick({isTrusted:true});await h.tick();
 h.main.append(message('two'));h.mutate();await h.tick();
 const n=nativeBlock();h.body.append(n);h.mutate(n);await h.tick();
 const r=await exportStudy(w),id=r.cases[0].caseId;
 assert.equal(r.eventStudy.comparison.elapsed.C.outcomes,1);
 const seq=r.eventStudy.cases[0].events.find(e=>e.kind==='C').seq;
 const cmd={type:'research-correct-closure',caseId:id,seq};
 assert.equal((await w.send({...cmd,seq:seq-1},studyOptionsUnified)).ok,false);
 assert.equal((await w.send(cmd,studyOptionsUnified)).ok,true);
 const after=await exportStudy(timingWorker(w.db()));
 assert.equal(after.eventStudy.comparison.elapsed.C.outcomes,0);
 assert.ok(!after.eventStudy.degradationToClosure[0].closure);
 assert.equal(after.cases[0].outcome,null);
 assert.equal(after.eventStudy.cases[0].excludedClosures[0].seq,seq);
 assert.ok(!after.eventStudy.sendComparisons.some(e=>e.kind==='C'));
 assert.equal((await w.send(cmd,studyOptionsUnified)).ok,false);
 h.button('Length blocked').onclick({isTrusted:true});await h.tick();
 const updated=await exportStudy(w);
 assert.equal(updated.eventStudy.comparison.elapsed.C.outcomes,1);
 assert.equal(updated.cases[0].outcome,null,'manual event and retrospective label remain separate');
 assert.equal(updated.eventStudy.degradationToClosure[0].closure.source,'user-report');
});

test('a reopened block is retrospective and opacity-hidden notice text is ignored',async()=>{
 const {w,h}=await newUnifiedStudy();
 const group=new Node('section'),n=nativeBlock();
 n.children[0].setAttribute('data-description','');group.append(n);group.style.opacity='0';
 h.body.append(group);h.mutate(n);await h.tick();
 assert.equal((await exportStudy(w)).cases[0].outcome,null);
 const reopened=timingWorker(w.db());
 group.style.opacity='1';h.mutate(n);await h.tick();
 assert.equal((await exportStudy(w)).eventStudy.comparison.elapsed.C.outcomes,1);
 const again=harness([message('existing'),nativeBlock()],undefined,false,false,reopened);await again.tick();
 const r=await exportStudy(timingWorker(reopened.db()));
 assert.equal(r.cases[0].outcome.endpointTiming,'already-visible');
 assert.equal(r.eventStudy.comparison.elapsed.C.outcomes,0);
});

test('budget round trip, effort change and reload leave a single reading with the original policy',async()=>{
 const {w,h,f}=await newUnifiedStudy();
 const a=beginTimingTurn(h,'first-observed');await h.tick();attachClock(h,a,'Worked for 10s');await h.tick();
 for(const n of [275000,300000,250000])await changeBudget(h,'tokenBudget',n);
 f.select('medium');await h.tick();
 const r=await exportStudy(timingWorker(w.db()));
 const events=r.eventStudy.cases[0].events.filter(e=>e.u===2);
 assert.deepEqual(events.map(e=>[e.kind,e.policy[0]]),[['reading',250000],['policy',275000],['policy',300000],['policy',250000]]);
 assert.ok(events.every(e=>e.atSend.policy[0]===250000&&e.atSend.effort==='high'));
});

test('nine equal selected families keep a genuine elapsed comparison through restart',async()=>{
 const {w,h,f}=await newUnifiedStudy();
 f.model.setAttribute('data-model-selection-label','gpt-6-2-thinking');f.model.textContent='6.2 Sol';f.select('high');await h.tick();
 for(let i=0;i<10;i++){
   const a=beginTimingTurn(h,'same-family'+i);await h.tick();attachClock(h,a,'Worked for '+(i<6?10:30)+'s');await h.tick();
 }
 h.button('Still usable').onclick({isTrusted:true});await h.tick();
 const report=await exportStudy(timingWorker(w.db())),row=report.eventStudy.sendComparisons[0];
 assert.equal(row.status,'matched');assert.equal(row.elapsedWarning,true);
 assert.equal(row.visibleWarning,false);
});

// This is the worked example in the README. Each turn has exactly one user
// message and one reply. Render old rows again before adding any new turns.
test('README walkthrough: remounting history preserves 132 turns, then 31 new turns trigger Prepare', async () => {
  const {worker} = require('./worker-entry.cjs');
  const rows = (start, end) => {
    const result = [];
    for (let i = start; i <= end; i++) {
      result.push(message('u-' + i, 'a'.repeat(400), 'user'));
      result.push(message('r-' + i, 'b'.repeat(1200), 'assistant'));
    }
    return result;
  };
  const service = worker({chm4_meta: {epoch: 'demo'}});
  const chat = harness(rows(1, 132), '/c/aaaaaaaa', false, false, service);
  async function reading(turns, text, percent, reminder) {
    await chat.tick(3200);
    const saved = service.db().chm4_chat_aaaaaaaa;
    assert.equal(saved.userTurns, turns);
    assert.equal(saved.messages, turns * 2);
    assert.equal(saved.tokens, text);
    const bars = chat.ui().querySelectorAll('.metricValue').map(n => n.textContent);
    assert.deepEqual(bars, [Math.round(text / 1000) + '%', percent + '%']);
    assert.equal(chat.ui().querySelector('strong').textContent, reminder);
  }
  await reading(132, 52800, 73, 'Consider handoff');
  chat.main.textContent = '';
  chat.main.append(...rows(125, 132));
  chat.mutate();
  await reading(132, 52800, 73, 'Consider handoff');
  chat.main.append(...rows(133, 163));
  chat.mutate();
  await reading(163, 65200, 91, 'Prepare handoff');
});
