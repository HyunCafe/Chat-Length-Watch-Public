'use strict';
// This page has no network permission or remote scripts. All state mutations
// go through the worker's serialized, extension-origin-only import handler.
const $=id=>document.getElementById(id);
let inspected=null, selectionVersion=0, importing=false;
function status(target,message,error=false){
  const output=$(target);
  output.textContent=message;
  output.classList.toggle('error',error);
}
function ready(){
  $('import').disabled=importing||shortcutBusy||!(inspected&&$('confirmation').value==='REPLACE');
  $('file').disabled=importing;
  $('confirmation').disabled=importing||!inspected;
  $('restore-actions').hidden=!inspected;
}
async function send(message){
  const response=await chrome.runtime.sendMessage(message);
  if(response?.error==='storage_quota'&&message.type==='shortcuts-save')
    throw new Error('Local storage is full. Saved shortcuts are unchanged. Keep this draft open while you free space, then retry.');
  if(response?.error==='storage_quota'&&message.type==='backup-import')
    throw new Error('There is not enough local storage to restore this backup safely.');
  if(!response?.ok)throw new Error(response?.detail||response?.error||'Browser storage operation failed.');
  return response;
}
// Keep the worker snapshot in its original order for stale-write detection.
// Draft IDs belong to this editor session and survive command renames.
const core=globalThis.ChatHandoffMeterCore;
let shortcutRows=[], shortcutSaved=null, shortcutBusy=false, selectedRow=null, nextRowId=0;
const index=$('shortcut-index');
const compactIndex=window.matchMedia('(max-width:40rem)');
const choices=$('shortcut-choices');
// Keep organization on draft rows. One Save commits the two views together.
const O=globalThis.CLWOrganizer;
let savedBoard,groups=[],stats={},boardEdited=false,drag=null;
function resetBoard(result){
  if(!O)return;
  savedBoard=result.board||O.layout(result.commands);
  groups=savedBoard.groups.slice();stats=result.usage||{};boardEdited=false;
  const byName=new Map(shortcutRows.map(r=>[r.command.value,r]));
  shortcutRows=savedBoard.items.map(item=>{
    const row=byName.get(item.command);
    row.meta={...item};return row;
  });
}
function boardPatch(){
  if(!O)return {};
  const items=shortcutRows.map(r=>({...r.meta,command:r.command.value}));
  const previous=Object.fromEntries(shortcutRows.map(r=>[r.command.value,r.original]));
  return {board:O.validate({groups,items},shortcutValues()),expectedBoard:savedBoard,previous};
}
function showDetails(){
  if(!O)return;
  const row=selectedRow;
  $('details').hidden=!row;
  if(!row)return;
  const select=$('pick-group');select.replaceChildren();
  groups.forEach((group,i)=>select.append(new Option(group,String(i))));
  select.value=String(row.meta.group);
  $('prompt-tags').value=row.meta.tags;
  $('prompt-description').value=row.meta.description;
  $('star-prompt').textContent=row.meta.star?'★ Favorite':'☆ Favorite';
  $('star-prompt').setAttribute('aria-pressed',String(row.meta.star));
  updateCounts();
}
function updateCounts(){
  if(!selectedRow)return;
  const s=stats[selectedRow.original],date=t=>new Date(t).toLocaleDateString();
  $('prompt-usage').textContent=s?
    `${s.total.toLocaleString()} lifetime · ${O.recent(s,7)} in 7 days · ${O.recent(s,30)} in 30 days · ChatGPT ${s.chatgpt} · Gemini ${s.gemini} · First ${date(s.first)} · Last ${date(s.last)} · ~${s.chars.toLocaleString()} characters saved`:
    'No recorded uses yet.';
}
function view(board){
  if(!O)return;
  $('organizer').hidden=!board;$('list-view').hidden=board;
  $('shortcut-remove').hidden=board;
  $('all-view').setAttribute('aria-pressed',String(!board));
  $('group-view').setAttribute('aria-pressed',String(board));
  if(board)renderBoard();else showDetails();
}
function changedBoard(){
  boardEdited=true;markEdited();renderBoard();
}
function editGroup(i){
  const name=window.prompt('Group name',groups[i]||'')?.trim();
  if(!name||name===groups[i])return;
  if(name.length>80||groups.some(g=>g.toLowerCase()===name.toLowerCase()&&g!==groups[i])){
    shortcutMessage('Choose a unique group name of up to 80 characters.',true);return;
  }
  groups[i]=name;changedBoard();
}
function removeGroup(i){
  const target=i===0?1:0;
  if(groups.length===1||!window.confirm('Remove “'+groups[i]+'” and move its shortcuts to “'+groups[target]+'”?'))return;
  groups.splice(i,1);
  for(const {meta} of shortcutRows){
    if(meta.group===i)meta.group=target;
    if(meta.group>i)meta.group--;
  }
  changedBoard();
}
function shiftGroup(i,j){
  [groups[i],groups[j]]=[groups[j],groups[i]];
  for(const {meta} of shortcutRows)meta.group=meta.group===i?j:meta.group===j?i:meta.group;
  changedBoard();
}
function moveRow(row,group,before){
  if(!row||row===before)return;
  shortcutRows.splice(shortcutRows.indexOf(row),1);
  row.meta.group=group;
  shortcutRows.splice(before?shortcutRows.indexOf(before):shortcutRows.length,0,row);
  changedBoard();
}
function renderBoard(){
  if(!O||$('organizer').hidden)return;
  const root=$('columns'),mode=$('show-prompts').value,query=$('find-prompt').value;
  const manual=mode==='manual'&&!query.trim();
  const rows=shortcutRows.map(row=>({...row.meta,row,command:row.command.value,prompt:row.prompt.value,stats:stats[row.original]}));
  const hits=O.find(rows,groups,query,mode);
  $('board-help').textContent=hits.length+' of '+rows.length+(manual?' · Select a heading to rename it. Drag cards between groups or before another card. Select a command to edit.':' · Clear search and choose Manual order to move cards.');
  root.replaceChildren();
  function add(parent,tag,text,cls){
    const el=document.createElement(tag);el.textContent=text;if(cls)el.className=cls;
    parent.append(el);return el;
  }
  function action(parent,text,label,fn){
    const el=add(parent,'button',text);el.type='button';el.title=label;el.setAttribute('aria-label',label);
    el.addEventListener('click',fn);return el;
  }
  groups.forEach((name,i)=>{
    const list=hits.filter(r=>r.group===i);
    const col=add(root,'div','','column'),head=add(col,'div','','col-head');
    const title=action(head,name,'Rename '+name,()=>editGroup(i));title.className='col-title';
    add(head,'small',String(list.length));
    action(head,'‹','Move '+name+' earlier',()=>shiftGroup(i,i-1)).disabled=i===0;
    action(head,'›','Move '+name+' later',()=>shiftGroup(i,i+1)).disabled=i===groups.length-1;
    action(head,'×','Remove '+name,()=>removeGroup(i)).disabled=groups.length===1;
    col.addEventListener('dragover',e=>{
      if(!drag||!manual)return;e.preventDefault();e.dataTransfer.dropEffect='move';col.classList.add('over');
    });
    col.addEventListener('dragleave',e=>{if(!col.contains(e.relatedTarget))col.classList.remove('over');});
    col.addEventListener('drop',e=>{
      if(!drag||!manual)return;e.preventDefault();col.classList.remove('over');
      const target=e.target.closest('.prompt-card');
      moveRow(drag,i,target?.row);drag=null;
    });
    if(!list.length)add(col,'small',manual?'Drop a shortcut here':'No matches','drop-note');
    list.forEach(({row,command,description,prompt,star,stats:s},n)=>{
      const card=add(col,'div','','prompt-card');card.row=row;card.draggable=manual;
      card.addEventListener('dragstart',e=>{drag=row;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain','Move shortcut');});
      card.addEventListener('dragend',()=>{drag=null;for(const c of root.children)c.classList.remove('over');});
      const top=add(card,'div','','card-top');
      action(top,command||'New shortcut','Edit '+command,()=>{selectRow(row);view(false);row.command.focus();}).className='card-name';
      action(top,star?'★':'☆','Toggle favorite for '+command,()=>{row.meta.star=!star;changedBoard();}).setAttribute('aria-pressed',String(star));
      add(card,'p',description||prompt.slice(0,150)||'Add a prompt');
      const foot=add(card,'div','','card-foot');
      add(foot,'small',s?s.total.toLocaleString()+' uses · '+new Date(s.last).toLocaleDateString():'Never used');
      if(manual&&list.length>1){
        action(foot,'Up','Move '+command+' up',()=>moveRow(row,i,list[n-1].row)).disabled=n===0;
        action(foot,'Down','Move '+command+' down',()=>moveRow(row,i,list[n+2]?.row)).disabled=n===list.length-1;
      }
    });
  });
}
if(O){
  $('all-view').addEventListener('click',()=>view(false));
  $('group-view').addEventListener('click',()=>view(true));
  $('new-group').addEventListener('click',()=>editGroup(groups.length));
  $('find-prompt').addEventListener('input',renderBoard);
  $('show-prompts').addEventListener('change',renderBoard);
  $('pick-group').addEventListener('change',()=>{selectedRow.meta.group=Number($('pick-group').value);changedBoard();});
  $('star-prompt').addEventListener('click',()=>{selectedRow.meta.star=!selectedRow.meta.star;changedBoard();showDetails();});
  for(const field of ['tags','description'])$('prompt-'+field).addEventListener('input',e=>{selectedRow.meta[field]=e.target.value;changedBoard();});
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==='local'&&changes[O.USAGE]){
      stats=changes[O.USAGE].newValue||{};updateCounts();if(!drag)renderBoard();
    }
  });
}
function shortcutMessage(message,error=false){
  const output=$('shortcut-status');
  if(output.textContent!==message)output.textContent=message;
  output.classList.toggle('error',error);
}
function orderedRows(){return [...shortcutRows].sort((a,b)=>core.compareCommands(a.command.value,b.command.value));}
function shortcutValues(){return orderedRows().map(row=>({command:row.command.value,prompt:row.prompt.value.replace(/\r\n?/g,'\n')}));}
function hasEdits(){
  // A prompt keystroke should not serialize every template in the library.
  return shortcutSaved!==null&&(boardEdited||shortcutRows.length!==shortcutSaved.length||shortcutRows.some(row=>row.changed));
}
function shortcutControls(){
  const disabled=importing||shortcutBusy||shortcutSaved===null;
  if(O){
    for(const id of ['organizer','details','all-view','group-view'])$(id).disabled=disabled;
    $('board-import').disabled=$('board-export').disabled=disabled||hasEdits();
    $('board-import').title=$('board-export').title=hasEdits()?'Save or reload your edits first.':'';
  }
  $('shortcut-add').disabled=disabled;
  $('shortcut-save').disabled=disabled||!hasEdits();
  $('shortcut-reload').disabled=importing||shortcutBusy;
  index.disabled=disabled||!shortcutRows.length;
  choices.disabled=disabled;
  $('shortcut-remove').disabled=disabled||!selectedRow;
  for(const row of shortcutRows)if(row.container.disabled!==disabled)row.container.disabled=disabled;
  ready();
}
function selectRow(row){
  selectedRow=row;showDetails();
  for(const item of shortcutRows){
    item.container.hidden=item!==row;
    item.radio.checked=item===row;
  }
  if(!row)return;
  index.value=row.id;
  if(choices.clientHeight && choices.scrollHeight>choices.clientHeight){
    const label=row.radio.parentElement;
    const top=label.offsetTop-3;
    const bottom=label.offsetTop+label.offsetHeight+3;
    if(top<choices.scrollTop)choices.scrollTop=top;
    else if(bottom>choices.scrollTop+choices.clientHeight)choices.scrollTop=bottom-choices.clientHeight;
  }
}
function refreshIndex(row){
  const ordered=orderedRows();
  index.replaceChildren();
  choices.replaceChildren();
  for(const item of ordered){
    const option=document.createElement('option');
    option.value=item.id;
    option.textContent=item.command.value||'New shortcut';
    index.appendChild(option);
    const label=document.createElement('label');
    const radio=document.createElement('input');
    radio.type='radio';
    radio.name='active-shortcut';
    radio.value=item.id;
    radio.addEventListener('change',()=>{if(radio.checked)selectRow(item);});
    const name=document.createElement('span');
    name.textContent=option.textContent;
    label.appendChild(radio);
    label.appendChild(name);
    choices.appendChild(label);
    item.radio=radio;
    item.legend.textContent=item.command.value||'New shortcut';
  }
  selectRow(row||ordered[0]||null);
  $('shortcut-count').textContent=ordered.length.toLocaleString();
  $('shortcut-empty').hidden=ordered.length!==0;
  shortcutControls();
}
index.addEventListener('change',()=>selectRow(shortcutRows.find(row=>row.id===index.value)));
let invalidShortcutField=null;
function clearShortcutError(){
  if(!invalidShortcutField)return;
  invalidShortcutField.removeAttribute('aria-invalid');invalidShortcutField.removeAttribute('aria-describedby');invalidShortcutField=null;
}
function markEdited(){
  clearShortcutError();
  shortcutControls();
  shortcutMessage(hasEdits()?'Unsaved changes':'All changes saved');
}
function addShortcutRow(saved){
  const value=saved||{command:'',prompt:''};
  const container=document.createElement('fieldset');container.className='shortcut-row';
  const legend=document.createElement('legend');container.appendChild(legend);
  const commandLabel=document.createElement('label');commandLabel.textContent='Command';
  const command=document.createElement('input');command.type='text';command.spellcheck=false;command.autocomplete='off';command.placeholder='/review';command.value=value.command;
  commandLabel.appendChild(command);container.appendChild(commandLabel);
  const promptLabel=document.createElement('label');promptLabel.textContent='Prompt';
  // Native maxlength can silently cut off the end of a paste. Validate
  // the complete draft at Save, before sending any change to the worker.
  const prompt=document.createElement('textarea');prompt.rows=8;prompt.value=value.prompt;promptLabel.appendChild(prompt);container.appendChild(promptLabel);
  const row={id:String(++nextRowId),container,legend,command,prompt,changed:!saved};
  row.original=saved?.command||null;
  if(O)row.meta={command:value.command,group:Math.max(0,groups.length-1),star:false,tags:'',description:''};
  function edited(){
    row.changed=!saved||command.value!==saved.command||prompt.value!==saved.prompt;
    markEdited();
  }
  command.addEventListener('input',()=>{refreshIndex(row);edited();});
  const count=document.createElement('small');
  count.className='prompt-length';promptLabel.appendChild(count);
  function showLength(){
    const text=prompt.value;
    let n=text.length;
    // Count Unicode code points without allocating an array of all characters.
    for(const _ of text.matchAll(/[\u{10000}-\u{10FFFF}]/gu))n--;
    count.textContent=n.toLocaleString()+(n===1?' character':' characters');
  }
  showLength();
  prompt.addEventListener('input',()=>{showLength();edited();});
  shortcutRows.push(row);$('shortcut-list').appendChild(container);
  return row;
}
$('shortcut-remove').addEventListener('click',()=>{
  if(!selectedRow||importing||shortcutBusy)return;
  if(O&&!window.confirm('Remove this shortcut and its usage when you save?'))return;
  const ordered=orderedRows();
  const position=ordered.indexOf(selectedRow);
  selectedRow.container.remove();
  shortcutRows=shortcutRows.filter(item=>item!==selectedRow);
  refreshIndex(ordered[position+1]||ordered[position-1]);
  markEdited();
  const target=selectedRow?(compactIndex.matches?index:selectedRow.radio):$('shortcut-add');
  target.focus();
});
function renderShortcuts(commands,preferred,result){
  clearShortcutError();
  shortcutSaved=commands;shortcutRows=[];$('shortcut-list').replaceChildren();
  for(const entry of commands)addShortcutRow(entry);
  resetBoard(result);renderBoard();
  refreshIndex(shortcutRows.find(row=>row.command.value===preferred));
}
async function loadShortcutEditor(){
  const preferred=selectedRow?.command.value;
  shortcutBusy=true;shortcutControls();
  try{
    const result=await send({type:'shortcuts-get'});
    renderShortcuts(result.commands,preferred,result);
    shortcutMessage(result.commands.length?'All changes saved':'');
  }catch(error){shortcutMessage('Unable to load shortcuts: '+error.message+' Select Reload to retry.',true);}
  finally{shortcutBusy=false;shortcutControls();}
}
$('shortcut-add').addEventListener('click',()=>{
  if(importing||shortcutBusy||shortcutSaved===null)return;
  const row=addShortcutRow();refreshIndex(row);view(false);markEdited();row.command.focus();
});
$('shortcut-save').addEventListener('click',async()=>{
  if(importing||shortcutBusy||shortcutSaved===null)return;
  clearShortcutError();
  const seen=new Set();
  for(const row of orderedRows()){
    try{
      core.validateShortcuts([{command:row.command.value,prompt:row.prompt.value}]);
      if(seen.has(row.command.value))throw Error('Duplicate command '+row.command.value+'. Choose a unique name.');
      seen.add(row.command.value);
    }catch(error){
      selectRow(row);view(false);
      const badName=!core.validShortcutCommand(row.command.value)||seen.has(row.command.value);
      invalidShortcutField=badName?row.command:row.prompt;
      invalidShortcutField.setAttribute('aria-invalid','true');
      invalidShortcutField.setAttribute('aria-describedby','shortcut-status');
      shortcutMessage('Not saved: '+error.message,true);invalidShortcutField.focus();return;
    }
  }
  const preferred=selectedRow?.command.value;
  shortcutBusy=true;shortcutControls();
  try{
    const result=await send({type:'shortcuts-save',expected:shortcutSaved,commands:shortcutValues(),...boardPatch()});
    renderShortcuts(result.commands,preferred,result);shortcutMessage('Saved '+result.commands.length+(result.commands.length===1?' shortcut.':' shortcuts.'));
  }catch(error){shortcutMessage('Not saved: '+error.message,true);}
  finally{shortcutBusy=false;shortcutControls();}
});
$('shortcut-reload').addEventListener('click',()=>{
  if(importing||shortcutBusy)return;
  if(hasEdits()&&!window.confirm('Discard unsaved shortcut edits and reload?'))return;
  return loadShortcutEditor();
});
window.addEventListener('beforeunload',event=>{
  if(hasEdits()){event.preventDefault();event.returnValue='';}
});
void loadShortcutEditor();

// Preserve each export's format; keep filename, Blob lifetime and cleanup in one place.
function downloadJson(value,kind,indent=0){
  const file=new Blob([JSON.stringify(value,null,indent)+'\n'],{type:'application/json'});
  const url=URL.createObjectURL(file),a=document.createElement('a');
  a.href=url;a.download='Chat-Length-Watch-'+kind+'-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json';
  document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),5000);
}
// Portable shortcut-only backup. Keep tracking schemas and Markdown unchanged.
async function shortcutDigest(payload){
  const bytes=new TextEncoder().encode(JSON.stringify(payload));
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}
if(O){
  $('board-export').addEventListener('click',async()=>{
    if(hasEdits()||shortcutBusy||importing)return;
    try{
      const {commands,board,usage}=await send({type:'shortcuts-get'});
      const payload={commands,board,usage:Object.fromEntries(commands.filter(r=>usage[r.command]).map(r=>[r.command,usage[r.command]]))};
      downloadJson({format:'clw-shortcuts-v1',payload,sha256:await shortcutDigest(payload)},'Shortcuts',2);
      shortcutMessage('Shortcut backup download requested.');
    }catch(error){shortcutMessage('Export failed. '+error.message,true);}
  });
  $('board-import').addEventListener('click',()=>$('board-file').click());
  $('board-file').addEventListener('change',async()=>{
    const file=$('board-file').files[0];$('board-file').value='';
    if(!file||hasEdits()||shortcutBusy||importing)return;
    shortcutBusy=true;shortcutControls();
    try{
      const {format,payload,sha256}=JSON.parse(await file.text());
      if(format!=='clw-shortcuts-v1'||sha256!==await shortcutDigest(payload))throw Error('Wrong file or damaged backup.');
      const commands=core.validateShortcuts(payload.commands);
      const board=O.validate(payload.board,commands),usage=O.validateUsage(payload.usage,commands);
      if(!window.confirm('Replace all '+shortcutSaved.length+' shortcuts, groups and usage with '+commands.length+' backed-up shortcuts and their data? Chat readings stay unchanged.'))return;
      const result=await send({type:'shortcuts-save',commands,board,usage,restore:'REPLACE',
        expected:shortcutSaved,expectedBoard:savedBoard,expectedUsage:stats});
      renderShortcuts(result.commands,null,result);shortcutMessage('Restored shortcuts and usage.');
    }catch(error){shortcutMessage('Restore failed. '+error.message,true);}
    finally{shortcutBusy=false;shortcutControls();}
  });
}
// Optional single-file prompt mirror. No network or new manifest permission.
const libraryApi=globalThis.ChatLengthWatchPromptLibrary;
const library=libraryApi?.browserController()||null;
let libraryBusy=true,libraryName=null;
function libraryMessage(message){$('library-status').textContent=message;}
function libraryControls(){
  $('library-link').disabled=libraryBusy||!library;
  $('library-unlink').disabled=libraryBusy||!libraryName;
  $('library-download').disabled=libraryBusy||!libraryApi;
}
async function refreshLibrary(){
  try{
    libraryName=(await library?.get())?.handle?.name||null;
    libraryMessage(libraryName?'Linked: '+libraryName+'. Updated when a tracking backup is exported.':
      library?'No file linked. Optionally choose a local Markdown file.':'Automatic file linking is unavailable in this browser. You can still download Markdown.');
  }catch(error){libraryMessage('Markdown link unavailable: '+error.message);}
  libraryControls();
}
$('library-link').addEventListener('click',async()=>{
  if(!library||libraryBusy)return;
  libraryBusy=true;libraryControls();
  try{
    const handle=await window.showSaveFilePicker({suggestedName:'Prompt Library.md',
      types:[{description:'Markdown file',accept:{'text/markdown':['.md']}}],excludeAcceptAllOption:true});
    const result=await send({type:'shortcuts-get'});
    libraryName=(await library.link(handle,result.commands)).name;
    libraryMessage('Linked and verified: '+libraryName+'. Future tracking exports update this file.');
  }catch(error){libraryMessage(error.name==='AbortError'?'File selection canceled. Existing link unchanged.':'Markdown not linked: '+error.message);}
  finally{libraryBusy=false;libraryControls();}
});
$('library-unlink').addEventListener('click',async()=>{
  if(!library||libraryBusy)return;
  libraryBusy=true;libraryControls();
  try{await library.unlink();libraryName=null;libraryMessage('Unlinked. The Markdown file on disk was not deleted.');}
  catch(error){libraryMessage('Unlink failed: '+error.message);}
  finally{libraryBusy=false;libraryControls();}
});
$('library-download').addEventListener('click',async()=>{
  if(!libraryApi||libraryBusy)return;
  libraryBusy=true;libraryControls();
  try{
    const result=await send({type:'shortcuts-get'});
    const name=libraryName||'Prompt Library.md';
    const text=libraryApi.render(result.commands,name);
    const url=URL.createObjectURL(new Blob([text],{type:'text/markdown;charset=utf-8'})),a=document.createElement('a');
    a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),5000);
    libraryMessage('Markdown download prepared. The linked file was not changed.');
  }catch(error){libraryMessage('Markdown download failed: '+error.message);}
  finally{libraryBusy=false;libraryControls();}
});
libraryControls();
void refreshLibrary().finally(()=>{libraryBusy=false;libraryControls();});
async function refresh(){
  const result=await send({type:'tracking-count'});
  $('current').textContent=`${result.count} saved conversations in this browser.`;
}
let usageGeneration=0;
async function readUsage(download=false){
  if($('usage-refresh').disabled)return;
  const generation=++usageGeneration;
  $('usage-refresh').disabled=true;
  $('usage-export').disabled=true;
  $('usage-current').textContent='Calculating saved numeric observations…';
  try{
    const {summary}=await send({type:'usage-summary'});
    if(generation!==usageGeneration)return;
    const tokens='~'+summary.estimatedVisibleTextTokens.toLocaleString()+' observed text tokens';
    const timing=summary.estimatedTimingTokens?` + ~${summary.estimatedTimingTokens.toLocaleString()} timing = ~${summary.estimatedTotalTokens.toLocaleString()} total`:'';
    const missing=summary.unprofiledTimers;
    const excluded=missing?` · ${missing} timer${missing===1?'':'s'} recorded in seconds only (excluded from estimate)`:'';
    $('usage-current').textContent=`${summary.conversations} saved conversation${summary.conversations===1?'':'s'} · ${tokens}${timing}${excluded} · ${summary.userTurns.toLocaleString()} saved user turns. Not daily usage.`;
    $('usage-export').disabled=false;
    if(download){
      downloadJson(summary,'Numeric-Summary',2);
      status('usage-status','Numeric-only summary downloaded. It contains no conversation identifiers.');
    }
  }catch(error){
    if(generation===usageGeneration){
      $('usage-current').textContent='Summary unavailable: '+error.message;
      if(download)status('usage-status','Export failed: '+error.message,true);
    }
  }finally{$('usage-refresh').disabled=false;}
}
$('usage-refresh').addEventListener('click',()=>readUsage());
$('usage-export').addEventListener('click',()=>readUsage(true));
$('export').addEventListener('click',async()=>{
  if($('export').disabled)return;
  $('export').disabled=true;
  status('status','Preparing local backup…');
  let access=null,mirrorError=null,ownsLibrary=false;
  // Obtain (or renew) file-specific permission during the user's click.
  // A missing/denied link must never prevent the tracking JSON download.
  if(library&&!libraryBusy){
    libraryBusy=true;ownsLibrary=true;libraryControls();
    access=library.access().catch(error=>{mirrorError=error;return null;});
  }else if(library&&libraryBusy)mirrorError=Error('Another prompt-library action is in progress. Export again to refresh Markdown.');
  try{
    const result=await send({type:'backup-export'});
    downloadJson(result.backup,'Tracking');
    status('status',`Backup prepared: ${result.count} conversations. Keep this file private.`);
    const lease=access?await access:null;
    if(lease){
      try{
        const saved=await library.sync(lease,result.backup.payload.commands,result.backup.createdAt);
        libraryMessage('Linked: '+saved.name+(saved.changed?' · Updated and verified.':' · Already current.'));
      }catch(error){mirrorError=error;}
    }
    if(mirrorError)libraryMessage('Tracking JSON prepared; Markdown not updated: '+mirrorError.message);
  }catch(error){status('status','Export failed: '+error.message,true);}
  finally{
    if(ownsLibrary){
      libraryBusy=false;libraryControls();
    }
    $('export').disabled=false;
  }
});
$('file').addEventListener('change',async()=>{
  // Reject responses from earlier file selections, even if their validation
  // finishes after a later selection. Import must use the visible file.
  const version=++selectionVersion;
  inspected=null;$('confirmation').value='';status('import-status','');ready();
  const file=$('file').files?.[0];
  if(!file){$('preview').textContent='';return;}
  $('preview').textContent='Validating selected backup…';
  try{
    // Reject obvious memory exhaustion before reading. JSON text, parsed data
    // and browser message serialization can coexist. Heap data is advisory.
    const heap=globalThis.performance?.memory;
    if(heap&&file.size*4>heap.jsHeapSizeLimit-heap.usedJSHeapSize)
      throw new Error('Not enough free browser memory to check this file. Close other tabs and retry.');
    const text=await file.text();
    if(version!==selectionVersion)return;
    const backup=JSON.parse(text);
    const result=await send({type:'backup-check',backup});
    if(version!==selectionVersion)return;
    inspected=backup;
    $('preview').textContent=`Validated: ${result.count} saved conversations · Created ${new Date(result.createdAt).toLocaleString()} · Source v${result.sourceVersion}. ${result.shortcutCount==null?'Older backup: current shortcuts retained.':result.shortcutCount+' shortcuts included.'}`;
    status('import-status','');
  }catch(error){
    if(version!==selectionVersion)return;
    $('preview').textContent='Could not validate this backup.';status('import-status',error.message,true);
  }
  ready();
});
$('confirmation').addEventListener('input',ready);
$('import').addEventListener('click',async()=>{
  if(importing||shortcutBusy||!inspected||$('confirmation').value!=='REPLACE')return;
  const selected=inspected;
  if(!window.confirm('Replace the saved Chat Length Watch history, settings and any included prompt shortcuts in THIS browser? Unsaved shortcut edits will be discarded. Export tracking and research first. Research cases with missing or different tracking records will disappear from the research list.'))return;
  importing=true;shortcutControls();status('import-status','Importing validated tracking data…');
  try{
    const result=await send({type:'backup-import',backup:selected,confirm:'REPLACE'});
    selectionVersion++;
    inspected=null;$('file').value='';$('confirmation').value='';
    $('preview').textContent='Import complete.';
    status('import-status',`Restored ${result.count} conversations. Refresh open ChatGPT tabs to display saved history.`);
    refresh().catch(()=>{ /* The import already succeeded; don't misreport it as failed. */ });
    usageGeneration++;
    $('usage-export').disabled=true;
    $('usage-current').textContent='Tracking history replaced. Refresh the numeric summary.';
    shortcutSaved=null;shortcutRows=[];selectedRow=null;$('shortcut-list').replaceChildren();refreshIndex(null);
    void loadShortcutEditor();
    void researchRefresh().catch(error=>{$('research-current').textContent='Research list unavailable: '+error.message;});
  }catch(error){status('import-status','Import failed: '+error.message+' Check your history before retrying.',true);}
  finally{importing=false;shortcutControls();}
});
refresh().catch(error=>status('status','Cannot read history: '+error.message,true));

// Optional numerical research: independent of normal backups and saved readings.
let researchEnabled=false,researchCases=[],researchEventCount=0;
const researchButtons=['research-mark-c','research-mark-m','research-mark-ongoing'];
function researchReady(){
  const selected=researchCases.find(c=>c.caseId===$('research-case').value);
  for(const id of researchButtons)$(id).disabled=!researchEnabled||!selected;
  const correct=$('research-correct-closure');
  correct.hidden=!selected?.closureSeq;
  correct.disabled=correct.hidden||!researchEnabled;
  $('research-clear').disabled=$('research-confirm').value!=='DELETE RESEARCH';
}
async function researchRefresh(){
  const result=await send({type:'research-list'});
  researchCases=result.cases;researchEventCount=result.eventCount||0;
  const list=$('research-case');const old=list.value;
  list.replaceChildren();
  const opt=document.createElement('option');opt.value='';opt.textContent=researchCases.length?'Select recorded conversation':'No recorded conversations';list.appendChild(opt);
  for(const entry of researchCases){
    const o=document.createElement('option');o.value=entry.caseId;
    const day=new Date(entry.observedHour*3600000).toLocaleString();
    o.textContent=`${day} · ${entry.userTurns} turns · ~${entry.estimatedTokens.toLocaleString()} tokens · ${entry.outcome?entry.outcome+' ('+entry.outcomeSource+')':entry.manualOverride?'unlabeled (manual)':'unlabeled'} · ${entry.caseId.slice(0,8)}`;
    if(entry.closureSeq)o.textContent+=' · block on turn '+entry.closureTurn;
    if(entry.truncated)o.textContent+=' · sample gap';
    list.appendChild(o);
  }
  list.value=researchCases.some(c=>c.caseId===old)?old:'';
  list.disabled=!researchCases.length;
  $('research-export').disabled=!researchCases.length&&!researchEventCount;
  const classified=researchCases.filter(c=>c.outcome).length,blocked=researchCases.filter(c=>c.closureSeq).length;
  const scan=result.titleScan;
  const sync=scan?`Last sidebar check: ${scan.inspected} links, ${scan.matched} matches, ${scan.updated} newly labeled${scan.limited?' (partial scan)':''}.`:'Refresh a ChatGPT tab to check visible titles.';
  $('research-scan').textContent=researchEnabled?sync:'';
  const issue=result.issue?' · Write issue: '+result.issue:'';
  $('research-current').textContent=`Recording ${researchEnabled?'on':'off'} · ${researchCases.length} chats · ${classified} labeled · ${blocked} timed blocks · ${result.eventCount||0} events${result.eventTruncated?' · '+result.eventTruncated+' capped streams':''}${issue}`;
  researchReady();
}
$('research-enabled').addEventListener('change',async()=>{
  const requested=$('research-enabled').checked;
  $('research-enabled').disabled=true;
  try{
    const result=await send({type:'research-enable',enabled:requested});
    researchEnabled=result.config.enabled;
    status('research-status','Optional numerical recording '+(researchEnabled?'enabled.':'disabled.'));
  }catch(error){status('research-status','Research setting failed: '+error.message,true);}
  finally{$('research-enabled').checked=researchEnabled;$('research-enabled').disabled=false;}
  try{await researchRefresh();}catch(error){status('research-status','Research list unavailable: '+error.message,true);}
});
$('research-refresh').addEventListener('click',async()=>{
  $('research-refresh').disabled=true;
  try{await researchRefresh();}catch(error){status('research-status','Research list unavailable: '+error.message,true);}
  finally{$('research-refresh').disabled=false;}
});
$('research-case').addEventListener('change',researchReady);
$('research-correct-closure').addEventListener('click',async()=>{
  const selected=researchCases.find(c=>c.caseId===$('research-case').value);
  if(!researchEnabled||!selected?.closureSeq||
     !window.confirm('Exclude the length block on turn '+selected.closureTurn+' from comparisons and clear its C label? Original evidence will be kept.'))return;
  $('research-correct-closure').disabled=true;
  try{
    await send({type:'research-correct-closure',caseId:selected.caseId,seq:selected.closureSeq});
    status('research-status','Incorrect block excluded from comparisons.');
    await researchRefresh();
  }catch(error){status('research-status','Check the case and refresh. '+error.message,true);researchReady();}
});
for(const [id,code]of [['research-mark-c','C'],['research-mark-m','M'],['research-mark-ongoing','ongoing']]){
  $(id).addEventListener('click',async()=>{
    const selected=researchCases.find(c=>c.caseId===$('research-case').value);
    if(!selected||!researchEnabled)return;
    if(code==='C'&&!window.confirm('Confirm ChatGPT explicitly forced this conversation closed due to length?'))return;
    for(const name of researchButtons)$(name).disabled=true;
    try{
      await send({type:'research-mark',caseId:selected.caseId,code});
      status('research-status',code==='ongoing'?'Label cleared. Timed events kept.':'Label set to '+code+'.');
      await researchRefresh();
    }catch(error){status('research-status','Outcome not saved: '+error.message,true);researchReady();}
  });
}
$('research-export').addEventListener('click',async()=>{
  $('research-export').disabled=true;
  try{
    const result=await send({type:'research-export'});
    downloadJson(result.report,'Prospective-Research',2);
    status('research-status','Local numerical research export prepared. Review it before sharing.');
  }catch(error){status('research-status','Research export failed: '+error.message,true);}
  finally{$('research-export').disabled=!researchCases.length&&!researchEventCount;}
});
$('research-confirm').addEventListener('input',researchReady);
$('research-clear').addEventListener('click',async()=>{
  if($('research-confirm').value!=='DELETE RESEARCH'||!window.confirm('Delete all local research samples and outcomes? Your normal saved history will NOT be cleared.'))return;
  try{
    const result=await send({type:'research-clear',confirm:'DELETE RESEARCH'});
    $('research-confirm').value='';await researchRefresh();status('research-status',`Deleted ${result.count} research record(s); tracking history was preserved.`);
  }catch(error){status('research-status','Research clear failed: '+error.message,true);}
  researchReady();
});
(async()=>{
  try{
    const result=await send({type:'research-config'});
    researchEnabled=result.config.enabled;$('research-enabled').checked=researchEnabled;
    await researchRefresh();
  }catch(error){$('research-current').textContent='Research unavailable: '+error.message;}
})();

// Keep the section strip in sync with scrolling, direct links and keyboard navigation.
const sectionNav=document.querySelector('.sections');
if(sectionNav){
  const links=Array.from(sectionNav.querySelectorAll('a'));
  const headings=links.map(link=>$(link.hash.slice(1)));
  let scheduled=false;
  function indicateSection(){
    scheduled=false;
    const sticky=getComputedStyle(sectionNav).position==='sticky';
    const threshold=(sticky?sectionNav.getBoundingClientRect().height:0)+24;
    let active=0;
    for(let i=1;i<headings.length;i++){
      if(headings[i].getBoundingClientRect().top>threshold)break;
      active=i;
    }
    if(window.scrollY>0 && window.innerHeight+window.scrollY>=document.documentElement.scrollHeight-2)active=links.length-1;
    links.forEach((link,i)=>{
      if(i===active)link.setAttribute('aria-current','location');
      else link.removeAttribute('aria-current');
    });
  }
  function queueSection(){
    if(!scheduled){scheduled=true;requestAnimationFrame(indicateSection);}
  }
  window.addEventListener('scroll',queueSection,{passive:true});
  window.addEventListener('resize',queueSection);
  new ResizeObserver(queueSection).observe(document.querySelector('main'));
  queueSection();
}
