/* Portable, transcript-free tracking backup format. Shared by the MV3 worker and Node tests. */
(function(root){
  'use strict';
  const C=root.ChatHandoffMeterCore;
  const FORMAT='chat-length-watch-tracking';
  const VERSION=13;
  const PREFIX='chm4_chat_';
  const MAX_CONVERSATIONS=5000;
  const ID=/^[a-z0-9-]{8,128}$/i;
  const HASH=/^[a-f0-9]{16}$/;
  const allowedRecord=new Set(['tokens','userTurns','messages','ledger','ledgerCapped','revision','updatedAt','legacy','importInfo']);
  const allowedImport=new Set(['source','importedAt','exportUpdatedAt','idCoverageComplete','liveLinked']);
  function object(v){return !!v&&typeof v==='object'&&!Array.isArray(v);}
  function assert(ok,message){if(!ok)throw new Error(message);}
  function number(v,max){return Number.isInteger(v)&&v>=0&&v<=max;}
  function usesSavedPicker(row){return row[5]?.split('/').includes('saved')===true;}
  function expandedEffort(value){return C.STUDY_EFFORTS.includes(value)&&!C.EFFORTS.includes(value);}
  function expandedModel(model){return C.validVersionedModel(model)&&!C.CALIBRATED_MODELS.includes(model);}
  function supportsTimingRow(row,version){
    if(!Array.isArray(row))return false;
    if(row.length===3)return true;
    const source=row[4];
    if(row.length===6){
      if(version<10||row[2]!==0||!C.validProfileKey(row[5])||version<12&&usesSavedPicker(row))return false;
      if(version<13&&(expandedModel(row[5].split('/')[0])||['none','minimal','persistent'].includes(row[5].split('/')[1])))return false;
      if(row[3]===null&&source===null)return true;
    }
    if(!C.validTimedRow(row)||version<3)return false;
    if(source.startsWith('work-clock-'))return version>=10;
    if(source==='work-clock')return version>=9;
    if(source.startsWith('manual-'))return version>=7;
    if(source.endsWith('-astra62')||source==='mixed-tool')return version>=6;
    if(source.startsWith('selected-')||source.startsWith('assumed-')||source==='reported-other')return version>=5;
    return version>=4||source==='wait'||source==='reported';
  }
  function record(r,version=VERSION){
    assert(object(r),'A saved conversation must be an object.');
    assert(Object.keys(r).every(k=>allowedRecord.has(k)||(version>=8&&k==='chatEffort'&&(version>=13?C.STUDY_EFFORTS:C.EFFORTS).includes(r[k]))||(version>=7&&k==='chatModel'&&C.validChatModel(r[k]))||(version>=11&&k==='sessionMode'&&C.SESSION_MODES.includes(r[k]))||(version>=12&&k==='lastPicker'&&C.validPicker(r[k]))),'Unrecognized conversation field.');
    assert(version>=13||!r.lastPicker?.mode&&!['none','minimal','persistent'].includes(r.lastPicker?.effort)&&!expandedModel(r.chatModel)&&!expandedModel(r.lastPicker?.model),'Model identity needs a newer backup schema.');
    assert(number(r.tokens,1e9)&&number(r.userTurns,1e6)&&number(r.messages,1e6),'Invalid saved counts.');
    assert(Array.isArray(r.ledger)&&r.ledger.length<=C.LEDGER_LIMIT,'Invalid message ledger length.');
    const identities=new Set();
    for(const row of r.ledger){
      assert(supportsTimingRow(row,version)&&HASH.test(row[0])&&number(row[1],1e7)&&(row[2]===0||row[2]===1), 'Invalid message ledger entry.');
      assert(!identities.has(row[0]),'Duplicate message identity.');
      identities.add(row[0]);
    }
    assert(typeof r.ledgerCapped==='boolean'&&typeof r.revision==='string'&&r.revision.length<=80, 'Invalid ledger metadata.');
    assert(number(r.updatedAt,8640000000000000)&&typeof r.legacy==='boolean','Invalid conversation metadata.');
    if(r.importInfo!=null){
      const i=r.importInfo;
      assert(object(i)&&Object.keys(i).every(k=>allowedImport.has(k))&&i.source==='chatgpt-export'&&
        number(i.importedAt,8640000000000000)&&number(i.exportUpdatedAt,8640000000000000)&&
        typeof i.idCoverageComplete==='boolean'&&typeof i.liveLinked==='boolean', 'Invalid previous-import metadata.');
    }
    return r;
  }
  // Contrast is a local display preference. Keep the portable settings
  // identical to older readers, including their strict key validation.
  function portableSettings(value){
    const settings=C.sanitizeSettings(value);
    delete settings.transparentCompact;
    return settings;
  }
  function payloadFromStorage(all){
    assert(object(all),'Local storage unavailable.');
    const ids=Object.keys(all).filter(k=>k.startsWith(PREFIX)).sort();
    assert(ids.length<=MAX_CONVERSATIONS,'Too many conversation records for one portable backup.');
    const chats={};
    for(const key of ids){
      const id=key.slice(PREFIX.length);
      assert(ID.test(id),'Invalid conversation key in storage.');
      // Normalize existing records without losing their supported fields.
      const r=all[key];
      const clean={...C.readCounts(r),...(r?.chatEffort!==undefined?{chatEffort:r.chatEffort}:{}),...(r?.chatModel!==undefined?{chatModel:r.chatModel}:{}),...(r?.sessionMode!==undefined?{sessionMode:r.sessionMode}:{}),...(r?.lastPicker!==undefined?{lastPicker:r.lastPicker}:{}),ledger:C.validLedger(r?.ledger,r?.replyWaits),ledgerCapped:!!r?.ledgerCapped,
        revision:typeof r?.revision==='string'?r.revision:'',updatedAt:Number.isFinite(r?.updatedAt)?r.updatedAt:0,
        legacy:!!r?.legacy,importInfo:r?.importInfo??null};
      assert(clean.ledger.length===(Array.isArray(r?.ledger)?r.ledger.length:0),'Cannot export malformed message ledger without losing records.');
      chats[id]=record(clean);
    }
    return {settings:portableSettings(all.chm4_settings),chats,commands:C.readShortcuts(all[C.SHORTCUTS_KEY])};
  }
  async function sha256(value){
    const bytes=new TextEncoder().encode(JSON.stringify(value));
    const buffer=await crypto.subtle.digest('SHA-256',bytes);
    return Array.from(new Uint8Array(buffer),b=>b.toString(16).padStart(2,'0')).join('');
  }
  async function create(all,version){
    const payload=payloadFromStorage(all);
    const hasTiming=Object.values(payload.chats).some(r=>r.ledger.some(C.validTimedRow));
    const hasProfile=Object.values(payload.chats).some(r=>r.ledger.some(row=>row[4]==='reported-sol62'||row[4]==='adjusted-wait'));
    const hasSelection=Object.values(payload.chats).some(r=>r.ledger.some(row=>['assumed-sol62','assumed-other','selected-sol62','selected-other','reported-other'].includes(row[4])));
    const needsSix=Object.keys(C.PROFILE_DEFAULTS).some(key=>Object.hasOwn(payload.settings,key))||
      Object.values(payload.chats).some(r=>r.ledger.some(row=>row[4]?.endsWith('-astra62')||row[4]==='mixed-tool'));
    const needsSeven=Object.values(payload.chats).some(r=>r.chatModel||r.ledger.some(row=>row[4]?.startsWith('manual-')));
    const needsEight=Object.values(payload.chats).some(r=>r.chatEffort);
    const needsNine=Object.values(payload.chats).some(r=>r.ledger.some(row=>row[4]==='work-clock'));
    const needsTen=Object.values(payload.chats).some(r=>r.ledger.some(row=>row.length===6||row[4]?.startsWith('work-clock-')));
    const needsEleven=Object.keys(C.WORK_DEFAULTS).some(key=>Object.hasOwn(payload.settings,key))||Object.values(payload.chats).some(r=>r.sessionMode);
    const needsTwelve=Object.values(payload.chats).some(r=>r.lastPicker||r.ledger.some(usesSavedPicker));
    const needsThirteen=expandedModel(payload.settings.fallbackModel)||Object.values(payload.chats).some(r=>r.lastPicker?.mode||expandedEffort(r.chatEffort)||expandedEffort(r.lastPicker?.effort)||expandedModel(r.chatModel)||expandedModel(r.lastPicker?.model)||
      r.ledger.some(row=>expandedModel(row[5]?.split('/')[0])||expandedEffort(row[5]?.split('/')[1])));
    const backup={format:FORMAT,schemaVersion:needsThirteen?13:needsTwelve?12:needsEleven?11:needsTen?10:needsNine?9:needsEight?8:needsSeven?7:needsSix?6:hasSelection?5:hasProfile?4:hasTiming?3:2,createdAt:new Date().toISOString(),
      sourceVersion:version,payload,sha256:await sha256(payload)};
    return backup;
  }
  async function validate(backup){
    assert(object(backup)&&backup.format===FORMAT&&[1,2,3,4,5,6,7,8,9,10,11,12,VERSION].includes(backup.schemaVersion),'Not a supported Chat Length Watch backup.');
    assert(Object.keys(backup).every(k=>['format','schemaVersion','createdAt','sourceVersion','payload','sha256'].includes(k)), 'Unexpected backup fields.');
    assert(typeof backup.createdAt==='string'&&Number.isFinite(Date.parse(backup.createdAt))&&
      typeof backup.sourceVersion==='string'&&backup.sourceVersion.length<=32, 'Invalid backup metadata.');
    assert(typeof backup.sha256==='string'&&/^[a-f0-9]{64}$/.test(backup.sha256),'Missing backup checksum.');
    const p=backup.payload;
    const expectedKeys=backup.schemaVersion===1?'chats,settings':'chats,commands,settings';
    assert(object(p)&&Object.keys(p).sort().join(',')===expectedKeys&&object(p.chats),'Invalid backup payload.');
    if(backup.schemaVersion>=2)C.validateShortcuts(p.commands);
    const keys=Object.keys(p.chats);
    assert(keys.length<=MAX_CONVERSATIONS,'Backup contains too many conversations.');
    for(const id of keys){assert(ID.test(id),'Invalid conversation identifier.');record(p.chats[id],backup.schemaVersion);}
    const settings=portableSettings(p.settings);
    assert(backup.schemaVersion>=13||!expandedModel(settings.fallbackModel),'Model default needs a newer backup schema.');
    assert(backup.schemaVersion>=11||!Object.keys(C.WORK_DEFAULTS).some(key=>Object.hasOwn(settings,key)),'Invalid Work budget version.');
    assert(backup.schemaVersion>=6||!Object.keys(C.PROFILE_DEFAULTS).some(key=>Object.hasOwn(settings,key)),'Invalid backup settings version.');
    assert(object(p.settings)&&Object.keys(p.settings).sort().join(',')===Object.keys(settings).sort().join(','), 'Invalid backup settings.');
    assert(Object.keys(settings).every(k=>p.settings[k]===settings[k]),'Invalid backup setting values.');
    assert((await sha256(p))===backup.sha256,'Backup checksum mismatch.');
    return {count:keys.length,createdAt:backup.createdAt,sourceVersion:backup.sourceVersion,payload:p};
  }
  const api=Object.freeze({FORMAT,VERSION,PREFIX,create,validate});
  root.ChatLengthWatchBackup=api;
  if(typeof module==='object'&&module?.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
