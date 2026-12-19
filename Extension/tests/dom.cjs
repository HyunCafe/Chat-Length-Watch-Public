/* Minimal DOM/timer simulation used only for lifecycle tests. Not a browser, layout engine or live ChatGPT fixture. */
'use strict';
class Node{
 constructor(tag='div'){this.tagName=tag.toLowerCase();this.nodeType=1;this.children=[];this.attrs={};this.style={};this._text='';this.className='';this.events={};this.reads=0;
  this.classList={add:c=>{if(!this.className.split(' ').includes(c))this.className+=' '+c;},remove:c=>{this.className=this.className.split(' ').filter(x=>x!==c).join(' ');},toggle:(c,f)=>{const on=f??!this.className.split(' ').includes(c);on?this.classList.add(c):this.classList.remove(c);return on;}};}
 set textContent(t){this._text=String(t);for(const n of this.children)n.parentElement=null;this.children=[];}get textContent(){this.reads++;return this._text+this.children.map(n=>n.textContent).join('');}
 append(...ns){for(const n of ns){n.remove();this.children.push(n);n.parentElement=this;}}
 remove(){if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(n=>n!==this);this.parentElement=null;}
 setAttribute(k,v){this.attrs[k]=String(v);}getAttribute(k){return this.attrs[k]??null;}hasAttribute(k){return k in this.attrs;}removeAttribute(k){delete this.attrs[k];}
 get id(){return this.getAttribute('id')||'';}
 matches(selector){return selector.split(',').some(s=>{
  s=s.trim();const parts=s.match(/(?:\[[^\]]+\]|[^\s])+?/g); // descendant form only used for Conversation li
  const descendant=s.match(/^(\[.*?\])\s+(\w+)$/);
  if(descendant)return this.tagName===descendant[2]&&!!this.parentElement?.closest(descendant[1]);
  if(s==='dialog:not([open])')return this.tagName==='dialog'&&!this.hasAttribute('open');
  if(s.startsWith('.'))return this.className.split(' ').includes(s.slice(1));
  const m=s.match(/^(\w+)?\[([^=\]^]+)(\^?=)?(?:"([^"]*)")?\]$/);
  if(m)return (!m[1]||this.tagName===m[1])&&this.hasAttribute(m[2])&&(!m[3]||(m[3]==='^='?this.attrs[m[2]].startsWith(m[4]):this.attrs[m[2]]===m[4]));
  return this.tagName===s;
 });}
 closest(s){return this.matches(s)?this:this.parentElement?.closest(s)||null;}
 querySelectorAll(s){return this.children.flatMap(n=>[...(n.matches(s)?[n]:[]),...n.querySelectorAll(s)]);}
 querySelector(s){return this.querySelectorAll(s)[0]||null;}
 contains(n){return n===this||this.children.some(c=>c.contains(n));}
 attachShadow(){this.shadow=new Node('shadow');this.shadow.host=this;return this.shadow;}
 addEventListener(k,f){(this.events[k]??=[]).push(f);}
 async fire(k,event={}){const e={target:this,stopPropagation(){},...event};if(this['on'+k])await this['on'+k](e);for(const f of this.events[k]||[])await f(e);}
 get isConnected(){return this.tagName==='html'||!!this.parentElement?.isConnected;}
 get offsetWidth(){return 310;}get offsetHeight(){return 300;}getBoundingClientRect(){return {left:10,top:72};}getClientRects(){return this.style.display==='contents'?[]:[{}];}
 focus(){}select(){}setPointerCapture(){}
}
function message(id,text='x'.repeat(400),role='user',tag='div'){const n=new Node(tag);n.setAttribute('data-message-author-role',role);if(id)n.setAttribute('data-message-id',id);n.textContent=text;return n;}
module.exports={Node,message};
