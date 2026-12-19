// Shared between the isolated picker, options and the serialized storage worker.
(function(){
'use strict';
const LAYOUT='clw_shortcut_layout_v1', USAGE='clw_shortcut_usage_v1';
const presets=[
  ['Studying & Learning',/keep|learn|study|anki|teach|explain|quiz|recall|tutor|flashcard/],
  ['Review & Decisions',/audit|check|review|verify|classify|decid|critique|overengineer|compare|assess/],
  ['Projects & Coding',/project|code|debug|build|implement|test|develop|plan|fix|refactor/],
  ['Writing & Reflection',/journal|concise|writ|edit|rewrite|summari|reflect|draft|proofread|polish/],
  ['Workflow & Continuity',/loop|resume|continue|context|handoff|progress|next|status|prompt|instruct|execute/],
  ['Other',/./]
];
function layout(commands,saved){
  const groups=saved?.groups.slice()||presets.map(([name])=>name);
  const pending=new Set(commands.map(c=>c.command)),items=[];
  for(const item of saved?.items||[])if(pending.delete(item.command))items.push({...item});
  for(const command of [...pending].sort()){
    const i=presets.findIndex(([,re])=>re.test(command));
    const group=groups.indexOf(presets[i][0]);
    items.push({command,group:group<0?groups.length-1:group,star:false,tags:'',description:''});
  }
  return {groups,items};
}
function validate(board,commands){
  const names=new Set(commands.map(c=>c.command));
  const {groups,items}=board;
  if(!Array.isArray(groups)||!groups.length||groups.some(g=>typeof g!=='string'||!g.trim()||g!==g.trim()||g.length>80)||
     new Set(groups.map(g=>g.toLowerCase())).size!==groups.length)throw Error('Use distinct group names of 1–80 characters.');
  if(!Array.isArray(items)||items.length!==commands.length)throw Error('Shortcut list mismatch.');
  return {groups,items:items.map(({command,group,star,tags,description})=>{
    if(!names.delete(command)||!Number.isInteger(group)||group<0||group>=groups.length||typeof star!=='boolean'||
       typeof tags!=='string'||tags.length>250||typeof description!=='string'||description.length>250)throw Error('Invalid shortcut details or different command list.');
    return {command,group,star,tags,description};
  })};
}
function day(time){
  const d=new Date(time);
  return Math.floor(Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())/86400000);
}
function record(prev,platform,chars,now=Date.now()){
  const s={first:now,last:now,total:0,chatgpt:0,gemini:0,chars:0,...prev};
  s.total++;s[platform]++;s.chars+=chars;s.last=now;
  const today=day(now);
  s.days=Object.fromEntries(Object.entries(s.days||{}).filter(([d])=>+d>today-30&&+d<=today));
  s.days[today]=(s.days[today]||0)+1;
  return s;
}
function recent(s,n,now=Date.now()){
  const today=day(now);
  return Object.entries(s?.days||{}).reduce((sum,[d,count])=>sum+(+d>today-n&&+d<=today?count:0),0);
}
function validateUsage(data,commands){
  const allowed=new Set(commands.map(c=>c.command));
  const count=n=>Number.isSafeInteger(n)&&n>=0;
  const result={};
  if(!data||typeof data!=='object'||Array.isArray(data))throw Error('Missing usage data.');
  for(const [key,s] of Object.entries(data)){
    const {first,last,total,chatgpt,gemini,chars,days}=s;
    if(!allowed.has(key)||![first,last,total,chatgpt,gemini,chars].every(count)||first>last||last>8640000000000000||
      chatgpt+gemini!==total||!days||typeof days!=='object'||Array.isArray(days)||Object.keys(days).length>30||
      Object.entries(days).some(([k,v])=>!/^\d{1,8}$/.test(k)||!count(v))||
      Object.values(days).reduce((a,b)=>a+b,0)>total)throw Error('Invalid shortcut usage.');
    result[key]={first,last,total,chatgpt,gemini,chars,days};
  }
  return result;
}
function find(rows,groups,query,mode,group=''){
  const words=query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hits=rows.filter(r=>(group===''||r.group===Number(group))&&
    (mode!=='stars'||r.star)&&(mode!=='unused'||!r.stats?.total)&&
    (!words.length||words.every(w=>[r.command,groups[r.group],r.tags,r.description,r.prompt].some(v=>v.toLowerCase().includes(w)))));
  const key=mode==='recent'?'last':mode==='frequent'?'total':null;
  if(key)hits.sort((a,b)=>(b.stats?.[key]||0)-(a.stats?.[key]||0));
  return hits;
}
const api=Object.freeze({LAYOUT,USAGE,layout,validate,record,recent,validateUsage,find});
globalThis.CLWOrganizer=api;
if(typeof module!=='undefined')module.exports=api;
})();
