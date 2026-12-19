'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {Node,message}=require('./dom.cjs');

function detectorFixture(count=600){
  const html=new Node('html'),body=new Node('body'),main=new Node('main');
  html.append(body);body.append(main);
  let parent=main;
  for(let depth=0;depth<9;depth++){
    const wrapper=new Node('div');parent.append(wrapper);parent=wrapper;
  }
  for(let i=0;i<count;i++)parent.append(message('msg-'+i,'x'.repeat(100),'user'));
  let styleReads=0;
  const document={documentElement:html,querySelectorAll:s=>body.querySelectorAll(s)};
  const context=vm.createContext({document,getComputedStyle:n=>{
    styleReads++;
    return {display:n.style.display||'block',visibility:n.style.visibility||'visible',contentVisibility:n.style.contentVisibility||'visible'};
  }});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'..','detector.js'),'utf8'),context);
  return {detector:context.ChatHandoffMeterDetector,parent,document,get styleReads(){return styleReads;}};
}

test('large history uses shared ancestor visibility work instead of per-message ancestor reads',()=>{
  const f=detectorFixture();
  const first=f.detector.collect();
  assert.equal(first.rows.length,600);
  assert.ok(f.styleReads<800,`excessive computed-style lookups for 600 messages: ${f.styleReads}`);
  f.parent.style.display='none';
  const hidden=f.detector.collect();
  assert.equal(hidden.rows.length,0,'visibility must be re-evaluated on the next scan');
  f.parent.style.display='block';
  const visible=f.detector.collect();
  assert.equal(visible.rows.length,600,'previous hidden state must not persist');
});

test('display:contents, aria-hidden and hidden ancestor semantics stay intact',()=>{
  const f=detectorFixture(3);
  f.parent.style.display='contents';
  assert.equal(f.detector.collect().rows.length,3);
  f.parent.setAttribute('aria-hidden','true');
  assert.equal(f.detector.collect().rows.length,0);
  f.parent.removeAttribute('aria-hidden');
  f.parent.setAttribute('role','presentation');
  assert.equal(f.detector.collect().rows.length,0);
  f.parent.removeAttribute('role');
  assert.equal(f.detector.collect().rows.length,3);
});
