/* Private, user-selected Markdown mirror of saved prompt shortcuts. */
(function(root){
  'use strict';
  const C=typeof module==='object'&&module.exports?require('./core.js'):root.ChatHandoffMeterCore;
  const MARKER='<!-- Chat Length Watch prompt library v1: generated from saved shortcuts. -->';
  const cleanName=name=>{
    if(typeof name!=='string'||!/\.md$/i.test(name))throw Error('Choose a Markdown (.md) file.');
    return name.replace(/\.md$/i,'').replace(/[\r\n\u0000-\u001f]/g,' ').trim()
      .replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]))
      .replace(/[\\`*_\[\]#!|~]/g,'\\$&')||'Prompt Library';
  };
  function render(commands,name='Prompt Library.md'){
    commands=C.validateShortcuts(commands).sort((a,b)=>C.compareCommands(a.command,b.command));
    const anchor=command=>'prompt-'+command.slice(1);
    const lines=[MARKER,'','# '+cleanName(name),'','> '+commands.length+' saved prompt shortcut(s). Edit shortcuts in Chat Length Watch, then export a tracking backup to refresh this file.','','## Index',''];
    if(!commands.length)lines.push('*No saved shortcuts.*','');
    for(const {command} of commands)lines.push('- [`'+command+'`](#'+anchor(command)+')');
    for(const {command,prompt} of commands){
      // A longer fence keeps all user-authored Markdown, including its own
      // fenced examples, literal and copyable; never interpolate it as HTML.
      let longest=2;
      for(const match of prompt.matchAll(/`+/g))longest=Math.max(longest,match[0].length);
      const fence='`'.repeat(longest+1);
      lines.push('','---','','## Prompt: '+command,'',fence+'text',prompt,fence,'','[↑ Back to index](#index)');
    }
    return lines.join('\n')+'\n';
  }
  async function digest(bytes){
    const hash=await root.crypto.subtle.digest('SHA-256',bytes);
    return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
  }
  async function read(handle){
    const file=await handle.getFile();
    // Only read an entire file if it has the generated library header. An
    // updater snapshot belongs to PowerShell, even on an explicit relink.
    if(file.size){
      const header=await file.slice(0,MARKER.length+64).text();
      if(!header.startsWith(MARKER+'\n'))return {foreign:true,hash:null};
      if(header.startsWith(MARKER+'\n<!-- CLW backup snapshot:'))
        throw Error('This file belongs to the PowerShell updater. Link a different file.');
    }
    const bytes=await file.arrayBuffer();
    return {text:new TextDecoder('utf-8',{fatal:true}).decode(bytes),hash:await digest(bytes)};
  }
  async function write(handle,text,before){
    const hash=await digest(new TextEncoder().encode(text));
    if(before.hash===hash)return {hash,changed:false};
    if((await read(handle)).hash!==before.hash)throw Error('Markdown changed during export; no replacement made.');
    const stream=await handle.createWritable();
    try{
      await stream.write(text);
      // An externally edited file must not be silently replaced. Chromium
      // stages writes until close; recheck before committing the staged data.
      if((await read(handle)).hash!==before.hash)throw Error('Markdown changed during export; no replacement made.');
      await stream.close();
    }catch(error){
      try{await stream.abort();}catch{/* The original error is authoritative. */}
      throw error;
    }
    if((await read(handle)).hash!==hash)throw Error('Markdown write could not be verified.');
    return {hash,changed:true};
  }
  // File handles are local structured-clone records, not portable backup data.
  function indexedStore(indexedDB){
    let connection=null;
    function open(){
      if(!connection)connection=new Promise((resolve,reject)=>{
        const req=indexedDB.open('clw-prompt-library-v1',1);
        req.onupgradeneeded=()=>req.result.createObjectStore('links');
        req.onerror=()=>reject(req.error||Error('Cannot open local link storage.'));
        req.onsuccess=()=>resolve(req.result);
      }).catch(error=>{connection=null;throw error;});
      return connection;
    }
    async function op(mode,action){
      const db=await open();
      return new Promise((resolve,reject)=>{
        const tx=db.transaction('links',mode);let value;
        const req=action(tx.objectStore('links'));
        req.onsuccess=()=>{value=req.result;};
        tx.oncomplete=()=>resolve(value);
        tx.onerror=tx.onabort=()=>reject(tx.error||Error('Cannot save local link.'));
      });
    }
    return {get:()=>op('readonly',s=>s.get('selected')),put:record=>op('readwrite',s=>s.put(record,'selected')),clear:()=>op('readwrite',s=>s.delete('selected'))};
  }
  function controller(store,lock,confirmReplace=()=>false){
    async function access(){
      const record=await store.get();
      if(!record)return null;
      const h=record.handle;
      const options={mode:'readwrite'};
      // Called from the export button gesture; a browser may re-prompt when
      // permission was revoked. Denial affects only the Markdown companion.
      let permission=await h.queryPermission(options);
      if(permission!=='granted')permission=await h.requestPermission(options);
      if(permission!=='granted')throw Error('Markdown file access not granted. Link it again or download a copy.');
      return record;
    }
    async function link(handle,commands){
      if(handle.kind!=='file')throw Error('Choose a single Markdown file.');
      const text=render(commands,handle.name);
      return lock(async()=>{
        const before=await read(handle);
        if(before.foreign)throw Error('This is not a generated prompt library. Choose a new empty Markdown file.');
        if(before.text&&before.text!==text){
          if(!confirmReplace())throw Error('Existing prompt library preserved.');
        }
        const result=await write(handle,text,before);
        await store.put({id:root.crypto.randomUUID(),handle,hash:result.hash,snapshotAt:0});
        return {name:handle.name,changed:result.changed};
      });
    }
    async function sync(lease,commands,createdAt){
      if(!lease)return null;
      const at=Date.parse(createdAt);
      if(!Number.isFinite(at))throw Error('Backup snapshot time is missing.');
      return lock(async()=>{
        const record=await store.get();
        if(!record||record.id!==lease.id)throw Error('Markdown link changed; export again.');
        if(at<record.snapshotAt)throw Error('A newer prompt snapshot was already saved; older export not mirrored.');
        const handle=record.handle,text=render(commands,handle.name);
        const before=await read(handle);
        if(before.hash!==record.hash&&before.text!==text)throw Error('Linked Markdown was edited outside Chat Length Watch. Review it and link again before replacing.');
        if(at===record.snapshotAt&&before.text!==text)throw Error('Conflicting export snapshots; export again.');
        const result=await write(handle,text,before);
        await store.put({...record,hash:result.hash,snapshotAt:at});
        return {name:handle.name,changed:result.changed};
      });
    }
    return {get:()=>store.get(),access,link,sync,unlink:()=>lock(()=>store.clear())};
  }
  function browserController(){
    if(!root.indexedDB||!root.navigator?.locks||typeof root.showSaveFilePicker!=='function')return null;
    return controller(indexedStore(root.indexedDB),fn=>root.navigator.locks.request('clw-prompt-library',fn),
      ()=>root.confirm('Replace this previously generated prompt library with the currently saved shortcuts?'));
  }
  const api=Object.freeze({MARKER,render,controller,browserController});
  root.ChatLengthWatchPromptLibrary=api;
  if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
