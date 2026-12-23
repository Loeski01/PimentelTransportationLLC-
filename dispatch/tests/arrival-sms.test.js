'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {normalizeUsPhone,createArrivalSmsSender}=require('../arrival-sms');
test('normalizes US phone numbers and rejects invalid ones',()=>{
  assert.equal(normalizeUsPhone('(617) 555-0100'),'+16175550100');
  assert.equal(normalizeUsPhone('+1 617 555 0100'),'+16175550100');
  assert.equal(normalizeUsPhone('123'),null);
});
test('arrival SMS uses Brevo transport only when invoked',async()=>{
  const calls=[];
  const send=createArrivalSmsSender({apiKey:'test-key',sender:'+18775550100',fetchImpl:async(url,options)=>{
    calls.push({url,options});return {ok:true,json:async()=>({messageId:42})};
  }});
  assert.equal(calls.length,0);
  const result=await send({phone:'6175550100',consentPhone:'+16175550100',pickupAddress:'Boston Logan'});
  assert.equal(result.messageId,42);
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,'https://api.brevo.com/v3/transactionalSMS/send');
  assert.deepEqual(JSON.parse(calls[0].options.body),{type:'transactional',unicodeEnabled:false,sender:'18775550100',recipient:'16175550100',content:'Pimentel Transportation LLC: Your driver has arrived at your pickup location. Reply STOP to opt out or HELP for help. Msg & data rates may apply.'});
});
test('invalid numbers do not call Brevo',async()=>{
  let called=false;
  const send=createArrivalSmsSender({apiKey:'test-key',sender:'+18775550100',fetchImpl:async()=>{called=true;}});
  await assert.rejects(send({phone:'bad'}),/Invalid passenger phone/);
  assert.equal(called,false);
});

test('Brevo failure is reported without a false success',async()=>{
  const send=createArrivalSmsSender({apiKey:'test-key',sender:'+18775550100',fetchImpl:async()=>({ok:false,status:401,json:async()=>({})})});
  await assert.rejects(send({phone:'6175550100',consentPhone:'+16175550100'}),/HTTP 401/);
});
test('Brevo timeout or network failure propagates',async()=>{
  const send=createArrivalSmsSender({apiKey:'test-key',sender:'+18775550100',fetchImpl:async()=>{throw new Error('timeout')}});
  await assert.rejects(send({phone:'6175550100',consentPhone:'+16175550100'}),/timeout/);
});
test('missing API key never contacts provider',async()=>{
  let called=false;
  const send=createArrivalSmsSender({fetchImpl:async()=>{called=true;}});
  await assert.rejects(send({phone:'6175550100',consentPhone:'+16175550100'}),/API key not configured/);
  assert.equal(called,false);
});

test('no consent or consent for a different number prevents contacting Brevo',async()=>{
  let calls=0;
  const send=createArrivalSmsSender({apiKey:'test-key',sender:'+18775550100',fetchImpl:async()=>{calls++;}});
  for(const consentPhone of [undefined,'6175550199']) await assert.rejects(send({phone:'6175550100',consentPhone}),/No SMS consent/);
  assert.equal(calls,0);
});

test('arrival content includes identity, STOP, HELP and rates in one GSM segment',()=>{
  const {ARRIVAL_MESSAGE}=require('../arrival-sms');
  assert.match(ARRIVAL_MESSAGE,/^Pimentel Transportation LLC:/);
  assert.match(ARRIVAL_MESSAGE,/Reply STOP to opt out or HELP for help/);
  assert.match(ARRIVAL_MESSAGE,/Msg & data rates may apply/);
  assert.match(ARRIVAL_MESSAGE,/^[A-Za-z0-9 :.&]+$/);
  assert.ok(ARRIVAL_MESSAGE.length<=160);
});

test('manual arrival consent shows disclosure without preselecting permission',()=>{
  const fs=require('node:fs'),path=require('node:path');
  const html=fs.readFileSync(path.join(__dirname,'../private-panel.html'),'utf8');
  for(const field of ['id="manualArrivalSmsOptIn"','name="arrivalSmsOptIn"']){
    const label=html.match(new RegExp('<label class="arrival-sms-control"><input '+field+'[^>]*>[\\s\\S]*?<\\/label>'))[0];
    const checkbox=label.match(/<input[^>]*>/)[0];
    assert.doesNotMatch(checkbox,/\bchecked\b|\brequired\b/);
    assert.match(label,/un SMS de llegada en inglés por recogida/);
    assert.match(label,/Es opcional/);
    assert.match(label,/STOP.*HELP/);
  }
});
