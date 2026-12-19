'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const dir=path.join(__dirname,'..'),manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'),'utf8'));
test('manifest restricts runtime surface to storage and top-frame isolated ChatGPT and shortcut-only Gemini pages',()=>{
 assert.deepEqual(manifest.permissions,['storage','unlimitedStorage']);assert.deepEqual(manifest.content_scripts[0].matches,['https://chatgpt.com/*']);
 assert.equal(manifest.content_scripts[0].all_frames,false);assert.equal(manifest.content_scripts[0].world,'ISOLATED');
 assert.equal(manifest.content_scripts.length,2);
 assert.deepEqual(manifest.content_scripts[1],{matches:['https://gemini.google.com/*'],js:['core.js','organizer.js','shortcuts.js'],world:'ISOLATED',all_frames:false,run_at:'document_idle'});
 for(const k of ['host_permissions','optional_host_permissions','optional_permissions','externally_connectable','web_accessible_resources','update_url'])assert.ok(!manifest[k]);
 assert.match(manifest.content_security_policy.extension_pages,/connect-src 'none'/);
});
test('runtime source has no network clients, remote imports, HTML sinks or credential APIs (static scan only)',()=>{
 for(const f of ['core.js','shortcuts.js','organizer.js','detector.js','backfill.js','content.js','background.js','backup.js','research.js','research-worker.js','research-titles.js','prompt-library.js','options.js']){
  const source=fs.readFileSync(path.join(dir,f),'utf8');
  for(const re of [/\bfetch\s*\(/,/\bXMLHttpRequest\b/,/\bWebSocket\s*\(/,/\bsendBeacon\s*\(/,/\bimport\s*\(/,/\beval\s*\(/,/\.innerHTML\s*=/,/\.outerHTML\s*=/,/document\.cookie/,/chrome\.cookies/,/localStorage/,/sessionStorage/,/addEventListener\(['"]message/])assert.equal(re.test(source),false,f+' '+re);
 }
});

test('portable backup requires an extension-only page without additional permissions or credential fetching',()=>{
 assert.equal(manifest.options_ui.page,'options.html');
 assert.ok(!manifest.options_page);
 const bg=fs.readFileSync(path.join(dir,'background.js'),'utf8');
 const content=fs.readFileSync(path.join(dir,'content.js'),'utf8');
 assert.equal(bg.includes("m.type==='importHistory'"),false);
 assert.equal(content.includes('Import offline history'),false);
});
