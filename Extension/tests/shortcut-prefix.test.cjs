'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const a=fs.readFileSync(require('node:path').join(__dirname,'../shortcuts.js'),'utf8');
const boundary="document.addEventListener('keydown',expandShortcut,true);";
const script=a.slice(a.indexOf('const SHORTCUT_EDITOR='),a.indexOf("globalThis.CLWShortcuts={"));
assert.ok(script.includes(boundary));
function fixture(rows,extras=[]){
 const handlers=new Map(), children=[];
 const editor={id:'',tagName:'DIV',innerText:'',isContentEditable:true,closest:()=>null,matches:()=>true,getClientRects:()=>[{}],getBoundingClientRect:()=>({left:60,top:300,bottom:350}),contains:()=>true};
 const selection={rangeCount:1,anchorNode:{},focusNode:{},getRangeAt:()=>({cloneRange:()=>({})}),removeAllRanges(){},addRange(){}};
 const document={activeElement:editor,querySelectorAll:()=>[editor,...extras.map(i=>({...editor,...i}))],getSelection:()=>selection,createRange:()=>({selectNodeContents(){}}),execCommand:(_,ui,text)=>{assert.equal(ui,false);editor.innerText=text;return true},createElement:()=>({style:{},offsetWidth:220,offsetHeight:60,setAttribute(){},remove(){children.splice(children.indexOf(this),1);}}),body:{append(n){children.push(n)}},addEventListener:(key,cb)=>handlers.set(key,[...(handlers.get(key)||[]),cb])};
 const call=(key,data={})=>{let tab=false;for(const handler of handlers.get(key)||[])handler({target:editor,key:'Tab',isTrusted:true,preventDefault(){tab=true},stopImmediatePropagation(){},...data});return tab;};
 vm.runInNewContext(script,{C:require('../core.js'),document,window:{addEventListener(){}},getComputedStyle:()=>({visibility:'visible'}),innerWidth:600,innerHeight:700,shortcuts:rows});
 return {editor,call,children,write(s){editor.innerText=s;call('input');},hint(){return children[0]?.textContent}};
}
const f=fixture([{command:'/clarify',prompt:'clarification prompt'},{command:'/clean',prompt:'cleaning prompt'},{command:'/resume',prompt:'resume prompt'},{command:'/resume-long',prompt:'long resume'}],[{getClientRects:()=>[]},{closest:()=>({})}]);
f.write('/cl');assert.match(f.hint(),/\/clarify.*\/clean/);assert.match(f.hint(),/Keep typing/);assert.equal(f.call('keydown'),false);assert.equal(f.editor.innerText,'/cl');
f.write('/cla');assert.match(f.hint(),/\/clarify\nTab to expand/);assert.equal(f.call('keydown'),true);assert.equal(f.editor.innerText,'clarification prompt');assert.equal(f.hint(),undefined);
f.write('/re');assert.match(f.hint(),/\/resume.*\/resume-long/);f.write('/resum');assert.equal(f.call('keydown'),false);
f.write('/resume');assert.match(f.hint(),/^\/resume\nTab to expand$/);assert.equal(f.call('keydown'),true);assert.equal(f.editor.innerText,'resume prompt');
f.write('/resume-');assert.equal(f.call('keydown'),true);assert.equal(f.editor.innerText,'long resume');
for(const v of ['/','/unknown','check /cl',' /clarify','/clarify\n','/CL']){
 f.write(v);assert.equal(f.hint(),undefined);assert.equal(f.call('keydown'),false);assert.equal(f.editor.innerText,v);
}
f.write('/cla');assert.equal(f.call('keydown',{isComposing:true}),false);f.call('input',{isComposing:true});assert.equal(f.hint(),undefined);
f.call('compositionend');assert.match(f.hint(),/Tab to expand/);
f.call('keydown',{key:'Escape'});assert.equal(f.hint(),undefined);assert.equal(f.call('keydown'),false);assert.equal(f.editor.innerText,'/cla');
f.write('/cla');f.call('focusout');assert.equal(f.hint(),undefined);
f.write('/cla');assert.equal(f.call('keydown',{shiftKey:true}),false);assert.equal(f.call('keydown',{isTrusted:false}),false);
const amb=fixture([{command:'/clarify',prompt:'no'}],[{}]);
amb.write('/cl');assert.equal(amb.hint(),undefined);assert.equal(amb.call('keydown'),false);
// Chromium emits <br><div>line</div> for a blank first line. The placeholder
// occupies that line but does not add an extra one before the block.
const read=vm.runInNewContext(script+'\ninsertedShortcutText',{document:{addEventListener(){}},window:{addEventListener(){}}});
const line=s=>({nodeType:3,nodeValue:s}),div=(...childNodes)=>({tagName:'DIV',childNodes}),br={tagName:'BR'};
assert.equal(read(div(br,div(line('second')),div(br))),'\nsecond\n');
assert.equal(read(div(br,div(br),div(line('third')))),'\n\nthird');
assert.equal(read(div(line('first'),br,line('second'))),'first\nsecond');
assert.equal(read(div(br,line('after inline break'))),'\nafter inline break');
console.log('PASS: arbitrary prefixes, multiple/single matches, exact aliases, unrelated drafts, IME, Escape, focus, duplicate-editor guard, and rich-text blank lines.');
