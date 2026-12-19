// Isolated, top-frame shortcut UI. Gemini loads only this feature and its helpers.
(function(){
'use strict';
if(window!==window.top||globalThis.CLWShortcuts)return;
const C=globalThis.ChatHandoffMeterCore,O=globalThis.CLWOrganizer;
let preferences,usage={},hintText;
let shortcuts=[],shortcutGeneration=0;
function applyShortcuts(value){
  closeShortcutHint();dismissPicker?.();
  try{shortcuts=C.readShortcuts(value).sort((a,b)=>C.compareCommands(a.command,b.command));}
  catch{shortcuts=[];console.warn('Chat Length Watch: prompt shortcuts invalid; expansion disabled.');}
}
async function loadShortcuts(){
  const generation=shortcutGeneration;
  try{
    const result=await chrome.storage.local.get([C.SHORTCUTS_KEY,O.LAYOUT,O.USAGE]);
    if(generation===shortcutGeneration){
      preferences=result[O.LAYOUT];usage=result[O.USAGE]||{};
      applyShortcuts(result[C.SHORTCUTS_KEY]);
    }
  }catch{if(generation===shortcutGeneration)shortcuts=[];}
}
const SHORTCUT_EDITOR='div.ProseMirror[role="textbox"][contenteditable="true"]';
const SHORTCUT_COMBOBOX='div.ProseMirror[role="combobox"][contenteditable="true"]';
const SHORTCUT_CANDIDATES=SHORTCUT_EDITOR+','+SHORTCUT_COMBOBOX;
const SHORTCUT_EXCLUDED='nav,aside,[role="dialog"],[data-message-author-role],[data-turn-key],[data-testid^="conversation-turn"],[hidden],[inert],[aria-hidden="true"]';
const gemini=globalThis.location?.hostname==='gemini.google.com';
const geminiEditor='rich-textarea .ql-editor[contenteditable="true"]';
let shortcutHint=null,dismissedShortcutEditor=null,shortcutEdit=0;
function shortcutEditor(editor){
  if(!editor)return null;
  if(gemini){
    const selector=geminiEditor;
    const visible=el=>!el.closest(SHORTCUT_EXCLUDED+',message-content,model-response,user-query')&&
      el.getClientRects().length>0&&getComputedStyle(el).visibility==='visible';
    if(!editor.isContentEditable||!editor.matches(selector)||!visible(editor))return null;
    return [...document.querySelectorAll(selector)].filter(visible).length===1?editor:null;
  }
  if(editor.id!=='prompt-textarea'){
    // Some ChatGPT composers expose an accessible command list as a combobox.
    // Require its form and keep the same exclusion and ambiguity checks.
    const eligible=el=>!el.id&&!el.closest(SHORTCUT_EXCLUDED)&&el.getClientRects().length>0&&getComputedStyle(el).visibility==='visible'&&
      (el.matches(SHORTCUT_EDITOR)||(el.matches(SHORTCUT_COMBOBOX)&&!!el.closest('form')));
    if(editor.tagName!=='DIV'||!eligible(editor))return null;
    const candidates=[...document.querySelectorAll(SHORTCUT_CANDIDATES)].filter(eligible);
    if(candidates.length!==1||candidates[0]!==editor)return null;
  }
  const textarea=editor.tagName==='TEXTAREA';
  if(textarea?editor.disabled||editor.readOnly:!editor.isContentEditable)return null;
  return editor;
}
function shortcutDraft(editor){return editor.tagName==='TEXTAREA'?editor.value:editor.innerText;}
function matchingShortcuts(draft){
  if(!C.validShortcutCommand(draft))return [];
  const exact=shortcuts.find(row=>row.command===draft);
  return exact?[exact]:shortcuts.filter(row=>row.command.startsWith(draft));
}
function closeShortcutHint(){
  shortcutHint?.remove();
  shortcutHint=null;hintText=null;
}
function updateShortcutHint(event){
  shortcutEdit++;
  dismissedShortcutEditor=null;
  if(event?.isComposing){closeShortcutHint();return;}
  const activeEditor=document.activeElement;
  if(event&&event.target!==activeEditor)return;
  if(!activeEditor||!(activeEditor.tagName==='TEXTAREA'||activeEditor.isContentEditable)){closeShortcutHint();return;}
  if(gemini&&!activeEditor.matches(geminiEditor)){closeShortcutHint();return;}
  const draft=shortcutDraft(activeEditor);
  if(draft==='//'&&shortcutEditor(activeEditor)){
    showShortcutHint(activeEditor,'Tab to browse prompt shortcuts');return;
  }
  const matches=matchingShortcuts(draft);
  if(!matches.length||!shortcutEditor(activeEditor)){closeShortcutHint();return;}
  const names=matches.slice(0,5).map(row=>row.command).join('   ');
  const note=matches.length===1?'Tab to expand':'Keep typing to narrow';
  const more=matches.length>5?'   +'+(matches.length-5)+' more':'';
  showShortcutHint(activeEditor,names+more+'\n'+note);
}
function showShortcutHint(activeEditor,message,warning=false){
  if(warning||shortcutHint?.getAttribute?.('role')==='alert')closeShortcutHint();
  if(!shortcutHint){
    shortcutHint=document.createElement('div');
    shortcutHint.setAttribute('data-chm-host','shortcuts');
    shortcutHint.setAttribute('role',warning?'alert':'status');
    Object.assign(shortcutHint.style,{
      position:'fixed',zIndex:'2147483646',pointerEvents:'none',boxSizing:'border-box',maxWidth:'calc(100vw - 16px)',maxHeight:'calc(100vh - 16px)',overflow:'hidden',
      padding:'8px 12px',borderRadius:'10px',background:'#151e2a',color:'#edf2fa',border:'1px solid #46556c',
      boxShadow:'0 6px 22px #0007',font:'13px/1.45 system-ui,sans-serif',whiteSpace:'pre-wrap',overflowWrap:'anywhere'
    });
    hintText=warning?shortcutHint:shortcutHint.attachShadow?.({mode:'closed'})||shortcutHint;
    document.body.append(shortcutHint);
  }
  hintText.textContent=message;
  if(warning){
    const hint=shortcutHint;
    hint.style.borderColor='#e6ac53';
    window.setTimeout?.(()=>{if(shortcutHint===hint)closeShortcutHint();},7000);
  }
  const rect=activeEditor.getBoundingClientRect?.()||{left:8,top:8,bottom:8};
  const width=shortcutHint.offsetWidth;
  const left=Math.max(8,Math.min(rect.left,innerWidth-width-8));
  const above=rect.top>=shortcutHint.offsetHeight+12;
  shortcutHint.style.left=left+'px';
  shortcutHint.style.top=Math.max(8,Math.min(innerHeight-shortcutHint.offsetHeight-8,above?rect.top-shortcutHint.offsetHeight-8:rect.bottom+8))+'px';
}
// innerText can double the breaks between paragraphs. Read logical lines
// when the editor supplies block nodes, preserving indentation and blank lines.
function insertedShortcutText(editor){
  if(editor.tagName==='TEXTAREA'||!editor.childNodes?.length)return shortcutDraft(editor);
  const pieces=[];
  function visit(parent){
    let afterBlock=false;
    for(const child of parent.childNodes){
      const block=child.tagName==='P'||child.tagName==='DIV';
      if(child.nodeType===8)continue;
      // Chromium inserts a placeholder BR for a blank first line before
      // the next block. Its separator below already accounts for this break.
      if(child.tagName==='BR'&&(child.classList?.contains('ProseMirror-trailingBreak')||
        parent.childNodes.length===1||(child===parent.childNodes[0]&&
        ['DIV','P'].includes(parent.childNodes[1]?.tagName))))continue;
      if(afterBlock||(block&&child!==parent.childNodes[0]))pieces.push('\n');
      if(child.nodeType===3)pieces.push(child.nodeValue);
      else if(child.tagName==='BR')pieces.push('\n');
      else if(child.childNodes)visit(child);
      afterBlock=block;
    }
  }
  visit(editor);
  return pieces.join('');
}
function selectShortcutText(editor){
  if(editor.tagName==='TEXTAREA')editor.setSelectionRange(0,editor.value.length);
  else{
    const selection=document.getSelection(),range=document.createRange();
    range.selectNodeContents(editor);
    selection.removeAllRanges();selection.addRange(range);
  }
}
function recoverShortcut(editor,trigger){
  // Replace only our own failed expansion. A global Undo could remove other work.
  if(document.activeElement===editor){
    try{
      selectShortcutText(editor);
      document.execCommand('insertText',false,trigger);
    }catch{/* Fall back to restoring the original plain command below. */}
  }
  if(insertedShortcutText(editor)!==trigger){
    if(editor.tagName==='TEXTAREA')editor.value=trigger;
    else editor.textContent=trigger;
    editor.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertReplacementText',data:trigger}));
  }
  const restored=insertedShortcutText(editor)===trigger;
  showShortcutHint(editor,restored?'Incomplete expansion. Original command restored. Your saved prompt is unchanged.':
    'Could not restore the draft. Check it before sending. Your saved prompt is unchanged.',true);
}
let dismissPicker=null;
function openPicker(editor,trigger){
  if(dismissPicker)return;
  closeShortcutHint();
  const host=document.createElement('div');
  host.setAttribute('data-chm-host','picker');
  const root=host.attachShadow({mode:'closed'});
  function element(parent,tag,text=''){
    const node=document.createElement(tag);
    node.textContent=text;parent.append(node);return node;
  }
  element(root,'style',`
    :host{all:initial}
    dialog{color-scheme:light dark;width:min(560px,90vw);box-sizing:border-box;padding:18px;border:1px solid #838da366;
      border-radius:16px;background:Canvas;color:CanvasText;font:15px/1.45 system-ui;box-shadow:0 22px 70px #0004}
    dialog::backdrop{background:#080f1c66}
    header,section{display:flex;align-items:center;gap:8px;margin-bottom:10px}strong{font-size:18px;flex:1}
    input,select,button{font:inherit;color:inherit;background:transparent;border:1px solid #8491a388;padding:8px;border-radius:8px;min-width:0}
    button{cursor:pointer}select{flex:1}option{background:Canvas}input{width:100%;box-sizing:border-box;margin-bottom:10px}
    main{overflow:auto;max-height:36vh}main button{width:100%;text-align:left;border-color:transparent;display:grid;gap:2px;overflow-wrap:anywhere}
    main button[aria-current=true],main button:hover{background:#508bdd33}small{opacity:.8}footer{font-size:12px;opacity:.8;margin-top:12px}
    :focus-visible{outline:2px solid #5499ee;outline-offset:-2px}
  `);
  const dialog=element(root,'dialog'),header=element(dialog,'header');
  dialog.setAttribute('aria-label','Prompt shortcuts');
  element(header,'strong','Prompt shortcuts');
  const cancel=element(header,'button','Close');
  const input=element(dialog,'input');input.type='search';input.placeholder='Find a prompt, command or tag';
  input.setAttribute('aria-label',input.placeholder);input.autocomplete='off';input.spellcheck=false;
  const filters=element(dialog,'section'),group=element(filters,'select'),mode=element(filters,'select');
  group.setAttribute('aria-label','Group');mode.setAttribute('aria-label','Show');
  const board=O.layout(shortcuts,preferences);
  element(group,'option','All groups').value='';
  board.groups.forEach((g,i)=>element(group,'option',g).value=String(i));
  for(const [key,label] of [['all','All shortcuts'],['stars','★ Favorites'],['recent','Last used'],['frequent','Most used'],['unused','Never used']])
    element(mode,'option',label).value=key;
  const body=element(dialog,'main');
  element(dialog,'footer','Arrow keys  Navigate   ·   Enter  Insert draft   ·   Esc  Close');
  const commands=new Map(shortcuts.map(r=>[r.command,r.prompt]));
  const rows=board.items.map(item=>({...item,prompt:commands.get(item.command),stats:usage[item.command]}));
  let hits=[],index=0;
  const page=location.href;
  function close(){
    if(!dismissPicker)return;
    dismissPicker=null;dialog.close();host.remove();
    if(editor.isConnected&&location.href===page)editor.focus();
  }
  function choose(row,event){
    if(!row||!event.isTrusted||dismissPicker!==close)return;
    close();
    if(location.href!==page||document.activeElement!==editor||shortcutEditor(editor)!==editor||
       insertedShortcutText(editor)!==trigger||!shortcuts.some(r=>r.command===row.command&&r.prompt===row.prompt))return;
    // Closing a modal can return focus without restoring a rich-text caret.
    if(editor.tagName!=='TEXTAREA')selectShortcutText(editor);
    insertShortcut(editor,trigger,row,()=>{});
  }
  function render(){
    index=0;body.replaceChildren();
    hits=O.find(rows,board.groups,input.value,mode.value,group.value);
    if(!hits.length)element(body,'small','No shortcuts match. Try another word or group.');
    for(const [i,row] of hits.entries()){
      const button=element(body,'button');
      button.setAttribute('aria-current',String(i===index));
      element(button,'b',(row.star?'★ ':'')+row.command+'  ·  '+board.groups[row.group]);
      element(button,'small',row.description||row.prompt.slice(0,110)+(row.prompt.length>110?'…':''));
      button.addEventListener('click',event=>choose(row,event));
    }
  }
  input.addEventListener('input',render);group.addEventListener('change',render);mode.addEventListener('change',render);
  dialog.addEventListener('keydown',event=>{
    event.stopPropagation();
    if(event.isComposing)return;
    // A native search input otherwise consumes Escape to clear its value.
    if(event.key==='Escape'&&event.target===input){event.preventDefault();close();return;}
    if(event.target!==input||!hits.length)return;
    if(event.key==='Enter'){event.preventDefault();choose(hits[index],event);}
    if(['ArrowUp','ArrowDown'].includes(event.key)){
      event.preventDefault();body.children[index].setAttribute('aria-current','false');
      index=(index+(event.key==='ArrowDown'?1:-1)+hits.length)%hits.length;
      body.children[index].setAttribute('aria-current','true');
      body.children[index].scrollIntoView({block:'nearest'});
    }
  });
  dismissPicker=close;
  dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
  cancel.addEventListener('click',close);
  document.body.append(host);render();dialog.showModal();input.focus();
}
// Explicit draft expansion only: never submit, store or transmit composer text.
let pendingUse=null;
function beforeDraftChange(event){
  if(event.isTrusted&&pendingUse?.editor===event.target)pendingUse.credit();
}
function expandShortcut(event){
  if(event.key==='Enter')beforeDraftChange(event);
  shortcutEdit++;
  const hotkey=event.altKey&&event.shiftKey&&event.code==='KeyP';
  if(event.isTrusted!==true||(!hotkey&&(event.key!=='Tab'||event.shiftKey||event.altKey))||event.ctrlKey||event.metaKey||event.isComposing||event.repeat||event.defaultPrevented)return;
  const focused=document.activeElement;
  if(!focused||focused===dismissedShortcutEditor||event.target!==focused||!(focused.tagName==='TEXTAREA'||focused.isContentEditable))return;
  const consume=()=>{event.preventDefault();event.stopImmediatePropagation();};
  if(gemini&&!focused.matches(geminiEditor))return;
  const draft=shortcutDraft(focused);
  if(hotkey||draft==='//'){
    if(!shortcutEditor(focused))return;
    const trigger=insertedShortcutText(focused);
    if((trigger==='//'||(hotkey&&trigger===''))&&!focused.querySelector?.('[contenteditable="false"],img,video,audio')){
      consume();openPicker(focused,trigger);
    }
    return;
  }
  const matches=matchingShortcuts(draft);
  if(matches.length!==1)return;
  const editor=shortcutEditor(focused);
  if(!editor)return;
  insertShortcut(editor,shortcutDraft(editor),matches[0],consume);
}
function insertShortcut(editor,trigger,row,consume){
  const textarea=editor.tagName==='TEXTAREA',prompt=row.prompt;
  if(textarea&&editor.maxLength>=0&&prompt.length>editor.maxLength){
    consume();
    showShortcutHint(editor,'This prompt won’t fit the composer. Your command and saved prompt are unchanged.',true);
    return;
  }
  if(!textarea&&(editor.querySelector?.('[contenteditable="false"],img,video,audio')||
    insertedShortcutText(editor)!==trigger))return;
  let restore;
  if(textarea){
    const start=editor.selectionStart,end=editor.selectionEnd,direction=editor.selectionDirection;
    restore=()=>editor.setSelectionRange(start,end,direction);
  }else{
    const selection=document.getSelection();
    if(!selection||selection.rangeCount!==1||!editor.contains(selection.anchorNode)||!editor.contains(selection.focusNode))return;
    const original=selection.getRangeAt(0).cloneRange();
    restore=()=>{selection.removeAllRanges();selection.addRange(original);};
  }
  selectShortcutText(editor);
  // Chromium insertText preserves the editor input event and native undo path.
  try{document.execCommand('insertText',false,prompt);}
  catch(error){console.warn('Chat Length Watch: prompt shortcut expansion unavailable',error.name);}
  const inserted=insertedShortcutText(editor);
  if(inserted===trigger){
    restore();
    showShortcutHint(editor,'The composer did not accept the prompt. Your saved prompt is unchanged.',true);
    return;
  }
  consume();closeShortcutHint();
  if(inserted!==prompt){recoverShortcut(editor,trigger);return;}
  // Count only a retained, exact insertion. Verify before the next trusted
  // edit or send if that happens sooner than the next animation frame.
  const revision=shortcutEdit;
  const pending={editor,credit};
  pendingUse=pending;
  function credit(){
    if(pendingUse!==pending||!editor.isConnected||insertedShortcutText(editor)!==prompt)return;
    pendingUse=null;
    void recordUse(editor,row.command);
  }
  window.requestAnimationFrame?.(()=>{
    if(pendingUse!==pending)return;
    credit();
    if(pendingUse!==pending)return;
    pendingUse=null;
    // Recovery may modify the draft. Never do that after a subsequent action.
    if(revision!==shortcutEdit||document.activeElement!==editor||!editor.isConnected)return;
    const current=insertedShortcutText(editor);
    if(current===trigger)showShortcutHint(editor,'The composer did not keep the expanded prompt. Your saved prompt is unchanged.',true);
    else if(current!==prompt&&prompt.startsWith(current))recoverShortcut(editor,trigger);
  });
}
async function recordUse(editor,command){
  try{
    const result=await chrome.runtime.sendMessage({type:'shortcut-used',command});
    if(result?.ok)return;
  }catch{/* The extension may have reloaded. */}
  if(editor.isConnected&&document.activeElement===editor&&!shortcutHint){
    showShortcutHint(editor,'Draft inserted. Could not save the usage count.',true);
  }else console.warn('Chat Length Watch could not record shortcut use.');
}
document.addEventListener('beforeinput',beforeDraftChange,true);
document.addEventListener('keydown',expandShortcut,true);
document.addEventListener('input',updateShortcutHint,true);
document.addEventListener('compositionend',updateShortcutHint,true);
document.addEventListener('focusout',()=>{
  shortcutEdit++;dismissedShortcutEditor=null;
  if(shortcutHint?.getAttribute?.('role')!=='alert')closeShortcutHint();
},true);
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&shortcutHint){dismissedShortcutEditor=document.activeElement;closeShortcutHint();}
},true);
window.addEventListener('resize',closeShortcutHint);

globalThis.CLWShortcuts={shortcutEditor,shortcutDraft,closeShortcutHint,SHORTCUT_CANDIDATES,SHORTCUT_EXCLUDED};
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area!=='local')return;
  if(changes[O.USAGE])usage=changes[O.USAGE].newValue||{};
  if(changes[O.LAYOUT]){preferences=changes[O.LAYOUT].newValue;dismissPicker?.();}
  if(changes[C.SHORTCUTS_KEY]){shortcutGeneration++;applyShortcuts(changes[C.SHORTCUTS_KEY].newValue);}
});
void loadShortcuts();
})();
