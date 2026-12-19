'use strict';
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'..');
function loadWorker(globals,afterImport){
 const context=vm.createContext(globals);
 const run=file=>vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),context,{filename:file});
 context.importScripts=(...files)=>files.forEach(file=>{run(file);afterImport?.(file,context);});
 run('background.js');
 return context;
}
function worker(seed={},options={}){
 let db=structuredClone(seed),listener,writes=0,usageChecks=0,ledgerValidations=0;
 const chrome={runtime:{id:'test-extension',getURL:p=>'chrome-extension://test-extension/'+p,getManifest:()=>require('../manifest.json'),onMessage:{addListener(fn){listener=fn;}}},action:{onClicked:{addListener(){} }},storage:{local:{QUOTA_BYTES:options.quotaBytes??10485760,async get(keys){if(keys===null&&options.forbidFullRead)throw Error("unexpected full history read");return keys===null?structuredClone(db):Object.fromEntries((typeof keys==='string'?[keys]:keys).filter(k=>k in db).map(k=>[k,structuredClone(db[k])]));},async set(v){
   if(options.failEventWrite&&Object.keys(v).some(k=>k.startsWith('clw_research_events_v1_')))throw new Error('event write failed');
   if(options.failResearchWrite&&Object.keys(v).some(k=>k.startsWith('clw_research_case_v1_')))throw new Error('research write failed');
   const next={...db,...structuredClone(v)};
   if(Number.isFinite(options.maxBytes)&&JSON.stringify(next).length>options.maxBytes)
     throw new Error('QUOTA_BYTES quota exceeded');
   db=next;writes++;
  },async remove(keys){for(const k of (typeof keys==='string'?[keys]:keys))delete db[k];},async getBytesInUse(){usageChecks++;if(options.failUsage)throw new Error('unavailable');return options.reportedBytes??JSON.stringify(db).length;}}}};
 loadWorker({chrome,crypto:require('node:crypto').webcrypto,TextEncoder,URL,console},options.measureLedger?(file,context)=>{
   if(file==='core.js'){
     const core=context.ChatHandoffMeterCore;
     context.ChatHandoffMeterCore=Object.freeze({...core,validLedger(input){ledgerValidations++;return core.validLedger(input);}});
   }
 }:undefined);
 const sender={id:'test-extension',frameId:0,tab:{id:1},url:'https://chatgpt.com/c/aaaaaaaa'};
 return {send:(m,s=sender)=>new Promise(r=>listener(m,s,v=>r(structuredClone(v)))),db:()=>db,writes:()=>writes,usageChecks:()=>usageChecks,ledgerValidations:()=>ledgerValidations};
}
module.exports={loadWorker,worker};
