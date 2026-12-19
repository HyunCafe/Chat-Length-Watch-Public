'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {render,controller,MARKER}=require('../prompt-library.js');
const commands=[{command:'/resume',prompt:'Continue.\n\n```js\nalert(1)\n```'},{command:'/check',prompt:'Check <script>literal</script> and Unicode ↑.'}];
const changed=[{command:'/check',prompt:'New prompt'}];
const t1='2026-12-02T18:00:00Z',t2='2026-12-02T18:01:00Z';
function fixture(initial='',confirm=false){
  let record,text=initial,writes=0,permission='granted',failed=false,drift=false;
  const handle={name:'Example.md',kind:'file',getFile:async()=>new Blob([text]),
    queryPermission:async()=>permission,requestPermission:async()=>permission,
    createWritable:async()=>{let staged;return {
      write:async value=>{staged=value;if(failed)throw Error('Disk full');if(drift)text='External edit';},
      close:async()=>{text=staged;writes++;},abort:async()=>{}
    };}};
  const store={get:async()=>record,put:async r=>{record=r;},clear:async()=>{record=null;}};
  const api=controller(store,async fn=>fn(),()=>confirm);
  return {api,handle,text:()=>text,writes:()=>writes,externallyEdit:v=>{text=v;},deny:()=>{permission='denied';},fail:()=>{failed=true;},drift:()=>{drift=true;}};
}
test('renders deterministic index, stable anchors, exact multiline text and back links',()=>{
  const md=render(commands,"Taylor's Prompts.md");
  assert.match(md,/^<!--[^\n]+-->\n\n# Taylor's Prompts\n/);
  for(const {command,prompt} of commands){
    const anchor='prompt-'+command.slice(1);
    assert.ok(md.includes('- [`'+command+'`](#'+anchor+')'));
    assert.ok(md.includes('## Prompt: '+command+'\n'));
    assert.ok(md.includes(prompt));
  }
  assert.ok(md.includes('````text\n'+commands[0].prompt+'\n````'));
  assert.equal(md.split('[↑ Back to index](#index)').length-1,2);
  assert.equal(render(commands,"Taylor's Prompts.md"),md);
  assert.equal(render([...commands].reverse(),"Taylor's Prompts.md"),md);
  assert.ok(md.indexOf('[`/check`]')<md.indexOf('[`/resume`]'));
  assert.match(render([]),/No saved shortcuts/);
  assert.throws(()=>render([...commands,commands[0]]),/unique/);
  assert.throws(()=>render(commands,'private.json'),/Markdown/);
});
test('link initializes, exports update and unchanged snapshots do not rewrite',async()=>{
  const f=fixture();
  await f.api.link(f.handle,commands);assert.equal(f.text(),render(commands,f.handle.name));
  const lease=await f.api.access();
  assert.equal((await f.api.sync(lease,commands,t1)).changed,false);assert.equal(f.writes(),1);
  assert.equal((await f.api.sync(lease,changed,t2)).changed,true);
  assert.equal(f.text(),render(changed,f.handle.name));assert.equal(f.writes(),2);
  await assert.rejects(f.api.sync(lease,commands,t1),/newer/);
  assert.equal(f.text(),render(changed,f.handle.name));
  await f.api.unlink();assert.equal(await f.api.access(),null);
  assert.equal(f.writes(),2);
  await assert.rejects(f.api.sync(lease,commands,t2),/link changed/);
});
test('protects unrelated or externally edited Markdown',async()=>{
  const other=fixture('# Personal notes');await assert.rejects(other.api.link(other.handle,commands),/not a generated/);assert.equal(other.writes(),0);
  const f=fixture();await f.api.link(f.handle,commands);const lease=await f.api.access();
  f.externallyEdit(MARKER+'\nEdited by user');
  await assert.rejects(f.api.sync(lease,changed,t1),/edited outside/);
  await assert.rejects(f.api.link(f.handle,changed),/preserved/);assert.equal(f.writes(),1);
  const r=fixture(MARKER+'\nPreviously generated',true);
  await r.api.link(r.handle,commands);assert.equal(r.text(),render(commands,r.handle.name));
});
test('permission denial and staged-write failures preserve existing bytes',async()=>{
  const f=fixture();await f.api.link(f.handle,commands);const lease=await f.api.access();
  f.deny();await assert.rejects(f.api.access(),/access not granted/);
  f.fail();await assert.rejects(f.api.sync(lease,changed,t1),/Disk full/);
  assert.equal(f.text(),render(commands,f.handle.name));assert.equal(f.writes(),1);
});
test('detects a concurrent external edit before closing the staged write',async()=>{
  const f=fixture();await f.api.link(f.handle,commands);const lease=await f.api.access();f.drift();
  await assert.rejects(f.api.sync(lease,changed,t1),/during export/);
  assert.equal(f.text(),'External edit');assert.equal(f.writes(),1);
});
test('relink invalidates older leases and equal-time different snapshots cannot overwrite',async()=>{
  const f=fixture();await f.api.link(f.handle,commands);const old=await f.api.access();
  await f.api.link(f.handle,commands);const lease=await f.api.access();
  await assert.rejects(f.api.sync(old,changed,t1),/link changed/);
  await f.api.sync(lease,commands,t1);
  await assert.rejects(f.api.sync(lease,changed,t1),/Conflicting/);
  assert.equal(f.text(),render(commands,f.handle.name));
});
test('a large library can be linked, verified, refreshed, shrunk and protected from external writes',async()=>{
  const f=fixture(),prompt='💡작업\n'+('\x60x'.repeat(170000))+'\n'+'a'.repeat(300000)+'\n\x60\x60\x60xml\n</code>\n\x60\x60\x60\nEND\n';
  const large=[{command:'/large',prompt}];
  await f.api.link(f.handle,large);
  assert.ok(f.text().includes('\x60\x60\x60\x60text\n'+prompt+'\n\x60\x60\x60\x60'));
  const lease=await f.api.access();
  assert.equal((await f.api.sync(lease,large,t1)).changed,false);
  assert.equal((await f.api.sync(lease,changed,t2)).changed,true);
  assert.equal(f.text(),render(changed,f.handle.name));
  const external=MARKER+'\nexternal'.repeat(70000);
  f.externallyEdit(external);
  await assert.rejects(f.api.sync(lease,changed,t2),/edited outside/);assert.equal(f.text(),external);
});
test('an updater-managed library cannot be linked as a second writer',async()=>{
  const source=MARKER+'\n<!-- CLW backup snapshot: 2026-12-12T00:00:00.000Z -->\n\n# Prompts';
  const f=fixture(source,true);
  await assert.rejects(f.api.link(f.handle,commands),/updater/i);assert.equal(f.writes(),0);assert.equal(f.text(),source);
});
