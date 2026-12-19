'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const {worker}=require('./worker-entry.cjs'),{Node}=require('./dom.cjs');
const C=require('../core.js'),O=require('../organizer.js');
const commands=[{command:'/quiz',prompt:'Choose what to retain.\nExplain why.'},{command:'/studyplan',prompt:'Make a study plan.'},{command:'/audit',prompt:'Review the result.'}];
const options={id:'test-extension',url:'chrome-extension://test-extension/options.html'};
const gemini={id:'test-extension',url:'https://gemini.google.com/app/test',tab:{id:2},frameId:0};
const used={type:'shortcut-used',command:'/quiz'};
test('starter groups, favorites and multi-word search preserve custom labels through reconciliation',()=>{
 const board=O.layout(commands);
 const a=board.items.find(r=>r.command==='/quiz');
 assert.equal(board.groups[a.group],'Studying & Learning');
 assert.equal(board.items.find(r=>r.command==='/studyplan').group,a.group);
 a.tags='recall';a.star=true;board.groups[a.group]='Custom deck';
 const rows=board.items.map(r=>({...r,prompt:commands.find(c=>c.command===r.command).prompt}));
 assert.equal(O.find(rows,board.groups,'custom RECALL why','stars')[0].command,'/quiz');
 assert.equal(O.find(rows,board.groups,'audit','stars').length,0);
 assert.deepEqual(O.layout(commands,board),board);
 assert.throws(()=>O.validate({...board,groups:['a','A']},commands));
 assert.throws(()=>O.validate({...board,items:[a,a,a]},commands));
});
test('local calendar boundaries preserve lifetime usage and expire only daily buckets',()=>{
 const date=n=>new Date(2026,10,n,12).getTime();
 let s;
 for(let i=1;i<=45;i++)s=O.record(s,i%2?'gemini':'chatgpt',10,date(i));
 assert.equal(s.total,45);assert.equal(s.gemini,23);assert.equal(s.chatgpt,22);
 assert.equal(s.first,date(1));assert.equal(s.last,date(45));assert.equal(s.chars,450);
 assert.equal(Object.keys(s.days).length,30);assert.equal(O.recent(s,7,date(45)),7);
 assert.equal(O.recent(s,30,date(46)),29);assert.equal(O.recent(s,30,date(76)),0);
 assert.throws(()=>O.validateUsage({'/quiz':{...s,total:2}},commands));
});
test('worker serializes expansions across both sites and preserves history during renames and stale saves',async()=>{
 const w=worker({chm4_meta:{epoch:'e'},[C.SHORTCUTS_KEY]:commands});
 const old=await w.send({type:'shortcuts-get'},options);
 await Promise.all([w.send(used),w.send(used,gemini),w.send(used)]);
 const next=structuredClone(commands);next[0].command='/retain';
 const board=structuredClone(old.board);board.groups[0]='Recall';board.items.find(r=>r.command==='/quiz').command='/retain';
 const request={type:'shortcuts-save',commands:next,expected:commands,expectedBoard:old.board,board,previous:{'/retain':'/quiz','/studyplan':'/studyplan','/audit':'/audit'}};
 const result=await w.send(request,options);
 assert.equal(result.ok,true);assert.equal(result.usage['/retain'].total,3);
 assert.equal(result.usage['/retain'].gemini,1);assert.equal(result.usage['/retain'].chatgpt,2);
 assert.equal(result.usage['/retain'].chars,3*(commands[0].prompt.length-5));
 assert.equal(result.usage['/quiz'],undefined);
 assert.equal((await w.send(request,options)).error,'shortcuts_changed');
 const fresh=worker(w.db());assert.deepEqual((await fresh.send({type:'shortcuts-get'},options)).board,board);
 assert.equal((await fresh.send({...request,expected:next},options)).error,'shortcuts_changed');
 const tracking=(await fresh.send({type:'backup-export'},options)).backup;
 assert.deepEqual(tracking.payload.commands,next);assert.ok(!JSON.stringify(tracking).includes('Recall'));
});
test('reject different origins, frames, unknown commands and Gemini meter requests without writes',async()=>{
 const w=worker({[C.SHORTCUTS_KEY]:commands},{forbidFullRead:true});
 for(const change of [{url:'https://gemini.google.com.example.com/'},{tab:{url:'https://example.com/'}},{id:'other'},{frameId:1},{origin:'https://example.com'}])
  assert.equal((await w.send(used,{...gemini,...change})).ok,false);
 for(const m of [{...used,command:'/missing'},{type:'shortcuts-get'},{type:'get',id:'aaaaaaaa'},{type:'backup-export'}])
  assert.equal((await w.send(m,gemini)).ok,false);
 assert.equal(w.writes(),0);assert.equal((await w.send(used,gemini)).ok,true);
 assert.deepEqual(Object.keys(w.db()).sort(),[C.SHORTCUTS_KEY,O.USAGE].sort());
});
async function chat(hostname='gemini.google.com'){
 const body=new Node('body'),html=new Node('html');html.append(body);
 const editor=new Node('div');body.append(editor);editor.tagName='DIV';editor.isContentEditable=true;editor.innerText='//';
 editor.matches=s=>hostname==='gemini.google.com'?s==='rich-textarea .ql-editor[contenteditable="true"]':s.includes('ProseMirror');
 let alternatives=[],frame,storage;
 const doc=new Node('document'),messages=[],writes=[];
 const selection={rangeCount:1,anchorNode:editor,focusNode:editor,getRangeAt:()=>({cloneRange:()=>({})}),removeAllRanges(){},addRange(){}};
 Object.assign(doc,{body,activeElement:editor,getSelection:()=>selection,querySelectorAll:()=>[editor,...alternatives],
   createElement(tag){const e=new Node(tag);e.value='';e.focus=()=>doc.activeElement=e;e.replaceChildren=()=>e.textContent='';e.showModal=()=>{};e.close=()=>{};e.scrollIntoView=()=>{};return e;},
   createRange:()=>({selectNodeContents(){}}),execCommand(name,ui,text){assert.equal(name,'insertText');editor.innerText=text;writes.push(text);}});
 editor.focus=()=>doc.activeElement=editor;
 const window={requestAnimationFrame:fn=>frame=fn,addEventListener(){}};window.top=window;
 const context={document:doc,window,location:{hostname,href:'https://'+hostname+'/app/example'},ChatHandoffMeterCore:C,CLWOrganizer:O,
  console,getComputedStyle:()=>({visibility:'visible'}),innerWidth:1000,innerHeight:700,
  chrome:{storage:{local:{get:async keys=>{assert.deepEqual([...keys],[C.SHORTCUTS_KEY,O.LAYOUT,O.USAGE]);return {[C.SHORTCUTS_KEY]:commands};}},onChanged:{addListener:fn=>storage=fn}},
    runtime:{sendMessage:async m=>{messages.push(structuredClone(m));return {ok:true};}}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../shortcuts.js'),'utf8'),context);
 await new Promise(r=>setImmediate(r));
 const press=(overrides={})=>doc.fire('keydown',{target:editor,isTrusted:true,key:'Tab',stopImmediatePropagation(){},preventDefault(){},...overrides});
 return {press,editor,writes,messages,doc,storage,context,finish:()=>frame?.(),picker:()=>body.querySelector('[data-chm-host="picker"]')?.shadow,
   ambiguous(){alternatives=[editor];}};
}
for(const hostname of ['chatgpt.com','gemini.google.com']){
 test(hostname+' picker searches and inserts only on request, counts once after retained multiline insertion',async()=>{
  const h=await chat(hostname);await h.press();
  const root=h.picker(),input=root.querySelector('input'),dialog=root.querySelector('dialog');
  input.value='retain';await input.fire('input');
  assert.equal(root.querySelector('main').children.length,1);
  await dialog.fire('keydown',{isTrusted:true,key:'Enter',target:input,preventDefault(){}});
  assert.equal(h.picker(),undefined);assert.deepEqual(h.writes,[commands[0].prompt]);assert.equal(h.messages.length,0);
  h.finish();assert.deepEqual(h.messages,[used]);
 });
 test(hostname+' picker refuses stale drafts, changed commands and simulated clicks',async()=>{
  const h=await chat(hostname);await h.press();
  const button=h.picker().querySelector('main').children[0];
  await button.fire('click',{isTrusted:false});assert.equal(h.writes.length,0);assert.ok(h.picker());
  h.editor.innerText='Draft changed';await button.fire('click',{isTrusted:true});assert.equal(h.writes.length,0);
  h.editor.innerText='//';await h.press();h.storage({[C.SHORTCUTS_KEY]:{newValue:[]}},'local');
  assert.equal(h.picker(),undefined);assert.equal(h.writes.length,0);assert.equal(h.messages.length,0);
 });
}
test('Gemini rejects ambiguous composers, protects existing text, and rolls back truncation without a count',async()=>{
 const h=await chat();h.editor.innerText='Important draft';await h.press({code:'KeyP',altKey:true,shiftKey:true});assert.equal(h.picker(),undefined);
 h.editor.innerText='/quiz';await h.press();h.editor.innerText='Choose';h.finish();
 assert.equal(h.editor.innerText,'/quiz');assert.equal(h.messages.length,0);
 h.ambiguous();await h.press();assert.equal(h.editor.innerText,'/quiz');
});

test('ordinary restores retain only matching shortcut data and preserve custom group names',async()=>{
 const board=O.layout(commands);board.groups[0]='School';
 const w=worker({chm4_meta:{epoch:'e'},[C.SHORTCUTS_KEY]:commands,[O.LAYOUT]:board});
 await w.send(used);await w.send({...used,command:'/audit'});
 const source=worker({chm4_meta:{epoch:'x'},[C.SHORTCUTS_KEY]:commands.slice(0,1)});
 const {backup}=await source.send({type:'backup-export'},options);
 assert.equal((await w.send({type:'backup-import',backup,confirm:'REPLACE'},options)).ok,true);
 const restored=await w.send({type:'shortcuts-get'},options);
 assert.equal(restored.board.groups[0],'School');assert.equal(restored.board.items.length,1);
 assert.deepEqual(Object.keys(restored.usage),['/quiz']);assert.equal(restored.usage['/quiz'].total,1);
});
test('Gemini empty draft hotkey and direct Tab expansion use the same protected workflow',async()=>{
 const h=await chat();h.editor.innerText='';
 await h.press({code:'KeyP',altKey:true,shiftKey:true});assert.ok(h.picker());
 await h.picker().querySelector('dialog').fire('cancel',{preventDefault(){}});
 assert.equal(h.editor.innerText,'');assert.equal(h.picker(),undefined);
 h.editor.innerText='/qui';await h.press();h.finish();
 assert.deepEqual(h.messages,[used]);assert.equal(h.editor.innerText,commands[0].prompt);
});
test('unchanged expansions survive caret movement and focus changes before the next frame',async()=>{
 for(const action of ['arrow','blur','submit','type']){
  const h=await chat();h.editor.innerText='/quiz';await h.press();
  if(action==='arrow')await h.press({key:'ArrowLeft'});
  if(action==='blur'){
   h.doc.activeElement=null;
   await h.doc.fire('focusout',{target:h.editor});
  }
  if(action==='submit'){
   await h.press({key:'Enter'});h.editor.innerText='';
  }
  if(action==='type'){
   await h.doc.fire('beforeinput',{target:h.editor,isTrusted:true,inputType:'insertText'});
   h.editor.innerText+='!';await h.doc.fire('input',{target:h.editor});
  }
  const draft=h.editor.innerText;h.finish();
  assert.deepEqual(h.messages,[used],action);
  assert.equal(h.editor.innerText,draft,action);
 }
});
test('Escape closes a nonempty picker in one keypress and leaves the trigger',async()=>{
 const h=await chat();await h.press();
 const root=h.picker(),input=root.querySelector('input');
 input.value='quiz';await input.fire('input');
 let consumed=false;
 await root.querySelector('dialog').fire('keydown',{isTrusted:true,key:'Escape',target:input,preventDefault(){consumed=true;}});
 assert.ok(consumed);assert.equal(h.picker(),undefined);
 assert.equal(h.editor.innerText,'//');assert.equal(h.messages.length,0);
});
test('failed usage write is visible without retrying or removing the draft',async()=>{
 const h=await chat();
 h.context.chrome.runtime.sendMessage=async()=>({ok:false});
 h.editor.innerText='/quiz';await h.press();h.finish();
 await new Promise(r=>setImmediate(r));
 assert.equal(h.editor.innerText,commands[0].prompt);
 assert.match(h.doc.body.querySelector('[role="alert"]').textContent,/Could not save the usage count/);
 assert.equal(h.writes.length,1);
});
