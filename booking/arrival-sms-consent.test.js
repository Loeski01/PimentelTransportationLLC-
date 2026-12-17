'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const test=require('node:test');
const html=fs.readFileSync(path.resolve(__dirname,'../index.html'),'utf8');
const backend=fs.readFileSync(path.resolve(__dirname,'../server.js'),'utf8');

test('public arrival consent is optional, distinct and resets when the phone changes',()=>{
 const checkbox=html.match(/<input id="arrivalSmsOptIn"[^>]*>/)[0];
 assert.match(checkbox,/type="checkbox"/);
 assert.doesNotMatch(checkbox,/\bchecked\b|\brequired\b/);
 assert.match(html,/el\('unifiedForm'\);\s*form.reset\(\)/);
 const exact=html.match(/const arrivalOptIn=[\s\S]+?^\}/m)[0];
 const field={checked:false};let input;
 const ctx=vm.createContext({document:{getElementById:id=>id==='arrivalSmsOptIn'?field:{addEventListener:(_,fn)=>{input=fn;}}}});
 vm.runInContext(exact,ctx);
 const payload=()=>JSON.parse(JSON.stringify(vm.runInContext('arrivalSmsConsentPayload()',ctx)));
 assert.deepEqual(payload(),{});
 field.checked=true;assert.deepEqual(payload(),{arrivalSmsConsentVersion:'arrival-sms-en-v1'});
 input();assert.deepEqual(payload(),{});
});
test('all website booking paths pass the same explicit version without changing payment or terms',()=>{
 assert.equal((html.match(/\.\.\.arrivalSmsConsentPayload\(\)/g)||[]).length,5);
 assert.equal((backend.match(/===\s*["']arrival-sms-en-v1["']/g)||[]).length,4);
 assert.match(html,/Pimentel Transportation LLC text in English when my driver arrives/);
});
