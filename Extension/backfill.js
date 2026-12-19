/* Opt-in, DOM-only history traversal. Never accesses a ChatGPT API or authenticates. */
(function(root){
'use strict';
function isScroller(node, getStyle){
  if(!node||!Number.isFinite(node.scrollHeight)||!Number.isFinite(node.clientHeight)||node.scrollHeight-node.clientHeight<90)return false;
  const tag=(node.tagName||'').toLowerCase();
  if(['pre','code','textarea'].includes(tag)||node.closest?.('[data-chm-host]'))return false;
  const style=getStyle(node);
  return node.hasAttribute?.('data-app-action-timeline-scroll') || ['auto','scroll','overlay'].includes(style.overflowY);
}
function findScroller(rows,doc,getStyle){
  // Follow actual message ancestors; arbitrary sidebar and page scrollbars must be ignored.
  for(const row of rows.slice(0,12)){
    let parent=row.node?.parentElement;
    while(parent&&parent!==doc.documentElement){
      if(isScroller(parent,getStyle))return parent;
      parent=parent.parentElement;
    }
  }
  const known=doc.querySelector?.('[data-app-action-timeline-scroll]');
  if(known&&isScroller(known,getStyle))return known;
  const root=doc.scrollingElement;
  if(root&&root.scrollHeight-root.clientHeight>90&&rows.some(row=>root.contains(row.node)))return root;
  return null;
}
function isReverse(scroller,getStyle){
  if(getStyle(scroller).flexDirection==='column-reverse')return true;
  // Timeline attributes identify the container, not its scroll direction.
  // Some ChatGPT variants use ordinary positive scrollTop; inferring reverse
  // solely from the attribute can restore the wrong end of the conversation.
  return scroller.scrollTop < -1;
}
function capturePosition(scroller,getStyle){
  const reverse=isReverse(scroller,getStyle);
  const latest=reverse?0:Math.max(0,scroller.scrollHeight-scroller.clientHeight);
  return {top:scroller.scrollTop,reverse,wasLatest:Math.abs(scroller.scrollTop-latest)<=48,
    behavior:scroller.style.scrollBehavior};
}
function moveEarlier(scroller){
  const before=scroller.scrollTop;
  const distance=Math.max(180,Math.min(950,Math.round(scroller.clientHeight*.75)));
  scroller.scrollTop=before-distance; // Standard and column-reverse scrollers both go older with decreasing scrollTop.
  return Math.abs(scroller.scrollTop-before)>2;
}
function restore(scroller,position){
  const target=position.wasLatest?(position.reverse?0:Math.max(0,scroller.scrollHeight-scroller.clientHeight)):position.top;
  scroller.scrollTop=target;
}
const api=Object.freeze({findScroller,capturePosition,moveEarlier,restore,isReverse});
root.ChatHandoffMeterBackfill=api;
if(typeof module==='object'&&module?.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
