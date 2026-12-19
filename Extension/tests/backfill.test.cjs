'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),B=require('../backfill.js');
function mkScroller(reverse=false,top=3400){
 const scroller={tagName:'DIV',scrollHeight:4000,clientHeight:600,scrollTop:top,style:{scrollBehavior:'smooth'},parentElement:null,
   hasAttribute:name=>name==='data-app-action-timeline-scroll'&&reverse,
   closest:()=>null};
 const row={node:{parentElement:scroller}},doc={documentElement:{},querySelector:()=>null,
   scrollingElement:{scrollHeight:600,clientHeight:600}};
 const css=n=>({overflowY:n===scroller?'auto':'visible',flexDirection:reverse?'column-reverse':'column'});
 return {scroller,row,doc,css};
}
test('finds message scroll ancestor instead of unrelated page or sidebar',()=>{
 const x=mkScroller();assert.equal(B.findScroller([x.row],x.doc,x.css),x.scroller);
 const y=mkScroller();y.scroller.scrollHeight=600;assert.equal(B.findScroller([y.row],y.doc,y.css),null);
});
test('normal long chat moves toward oldest and returns to latest even if height expands',()=>{
 const x=mkScroller(false,3400),saved=B.capturePosition(x.scroller,x.css);
 assert.equal(saved.wasLatest,true);assert.equal(B.moveEarlier(x.scroller),true);assert.equal(x.scroller.scrollTop,2950);
 x.scroller.scrollHeight=5000;B.restore(x.scroller,saved);assert.equal(x.scroller.scrollTop,4400);
});
test('reversed ChatGPT timeline uses negative scrollTop and restores newest at zero',()=>{
 const x=mkScroller(true,0),saved=B.capturePosition(x.scroller,x.css);
 assert.equal(saved.reverse,true);assert.equal(saved.wasLatest,true);assert.equal(B.moveEarlier(x.scroller),true);
 assert.equal(x.scroller.scrollTop,-450);B.restore(x.scroller,saved);assert.equal(x.scroller.scrollTop,0);
});
test('middle position restores its prior numeric scroll offset without pretending to anchor a message',()=>{
 const x=mkScroller(false,1400),saved=B.capturePosition(x.scroller,x.css);assert.equal(saved.wasLatest,false);
 B.moveEarlier(x.scroller);B.restore(x.scroller,saved);assert.equal(x.scroller.scrollTop,1400);
});
test('unsafe or unscrollable code containers never become a chat scrollbar',()=>{
 const x=mkScroller();x.scroller.tagName='PRE';assert.equal(B.findScroller([x.row],x.doc,x.css),null);
});
test('timeline marker does not imply reversed scrolling when scrollTop is positive',()=>{
 const x=mkScroller(true,3400);
 const normalCss=n=>({overflowY:'auto',flexDirection:'column'});
 const saved=B.capturePosition(x.scroller,normalCss);
 assert.equal(saved.reverse,false);
 assert.equal(saved.wasLatest,true);
 B.moveEarlier(x.scroller);
 x.scroller.scrollHeight=5000;
 B.restore(x.scroller,saved);
 assert.equal(x.scroller.scrollTop,4400);
});
test('negative scrollTop identifies a reversed timeline even without an explicit flex marker',()=>{
 const x=mkScroller(false,-140);
 assert.equal(B.isReverse(x.scroller,x.css),true);
 const saved=B.capturePosition(x.scroller,x.css);
 assert.equal(saved.wasLatest,false);
 B.moveEarlier(x.scroller);B.restore(x.scroller,saved);
 assert.equal(x.scroller.scrollTop,-140);
});
