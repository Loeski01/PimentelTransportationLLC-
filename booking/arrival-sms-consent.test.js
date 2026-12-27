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
 const exact=html.slice(html.indexOf("const arrivalOptIn="),html.indexOf("\n}",html.indexOf("function arrivalSmsConsentPayload"))+2);
 const field={checked:false};let input;
 const ctx=vm.createContext({document:{getElementById:id=>id==='arrivalSmsOptIn'?field:{addEventListener:(_,fn)=>{input=fn;}}}});
 vm.runInContext(exact,ctx);
 const payload=()=>JSON.parse(JSON.stringify(vm.runInContext('arrivalSmsConsentPayload()',ctx)));
 assert.deepEqual(payload(),{});
 field.checked=true;assert.deepEqual(payload(),{arrivalSmsConsentVersion:'arrival-sms-en-v1'});
 input();assert.deepEqual(payload(),{});
});
test('all website booking paths pass the same explicit version without changing payment or terms',()=>{
 assert.equal((html.match(/\.\.\.arrivalSmsConsentPayload\(\)/g)||[]).length,6);
 assert.match(html,/async function sendSecureManualQuote[\s\S]*?arrivalSmsConsentPayload\(\)/);
 assert.equal((backend.match(/===\s*["']arrival-sms-en-v1["']/g)||[]).length,4);
 assert.match(html,/Pimentel Transportation LLC text in English when my driver arrives/);
});

test('booking flight fields are optional and hidden return flight never enters a single trip',()=>{
 const pick=id=>html.match(new RegExp('<input id="'+id+'"[^>]*>'))[0];
 assert.doesNotMatch(pick('flightNumber'),/\brequired\b/);
 assert.doesNotMatch(pick('returnFlightNumber'),/\brequired\b/);
 assert.match(pick('returnFlightNumber'),/\bhidden disabled\b/);
 const fn=html.match(/function driverFlightPayload\(\)\{[\s\S]+?^\}/m)[0];
 const inputs={flightNumber:{value:''},returnFlightNumber:{value:'B6102',disabled:true}};
 const get=vm.runInNewContext(fn+'\ndriverFlightPayload',{el:id=>inputs[id]});
 const read=()=>JSON.parse(JSON.stringify(get()));
 assert.deepEqual(read(),{});
 inputs.flightNumber.value=' AA101 ';
 assert.deepEqual(read(),{flightNumber:'AA101'});
 inputs.returnFlightNumber.disabled=false;
 assert.deepEqual(read(),{flightNumber:'AA101',returnFlightNumber:'B6102'});
});
