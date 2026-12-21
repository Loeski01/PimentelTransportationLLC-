'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {ACTIONS,LABELS,readAlertConfig,makeTransport,runOnce}=require('../admin-alerts');
const fixture={apiKey:'fake-key',smsSender:'registered-sender',recipient:'+12025550123'};
const ready={DISPATCH_ADMIN_ALERTS_ENABLED:'true',BREVO_API_KEY:'fake-key',DISPATCH_ADMIN_ALERT_SMS_SENDER:'registered-sender',DISPATCH_ADMIN_ALERT_RECIPIENT:'202-555-0123'};
const sample={event_type:'driver_accepted',reference:'142'};
function mockTransport(responses,options={}){
  const calls=[];
  const send=makeTransport({...fixture,...options,fetchImpl:async(url,req)=>{
    calls.push([url,JSON.parse(req.body)]);
    const value=responses.shift();
    if(value instanceof Error)throw value;
    return {ok:value===201,status:value,json:async()=>({messageId:'example-id'})};
  }});
  return {send,calls};
}
const waOptions={whatsappSender:'12025550125',templates:{driver_accepted:4321}};

test('feature flag off does not start sender, and configuration is validated',()=>{
  assert.equal(readAlertConfig({}),null);
  assert.equal(readAlertConfig({...ready,DISPATCH_ADMIN_ALERTS_ENABLED:'false'}),null);
  assert.throws(()=>readAlertConfig({DISPATCH_ADMIN_ALERTS_ENABLED:'true'}));
  assert.throws(()=>readAlertConfig({...ready,DISPATCH_ADMIN_ALERT_WA_TEMPLATES_JSON:'{"driver_accepted":4321}'}));
  assert.equal(readAlertConfig({...ready,DISPATCH_ADMIN_ALERT_WA_SENDER:waOptions.whatsappSender,DISPATCH_ADMIN_ALERT_WA_TEMPLATES_JSON:JSON.stringify(waOptions.templates)}).recipient,fixture.recipient);
});

test('all newly requested dispatch states have distinct alerts',()=>{
  assert.deepEqual(Object.keys(ACTIONS),['driver:accepted','driver:rejected','on_my_way','arrived_at_pickup','driver:started','driver:completed','driver:no_show']);
  assert.deepEqual(Object.keys(LABELS),['new_booking',...Object.values(ACTIONS)]);
});

test('WhatsApp is preferred with exact approved template and stops after provider acceptance',async()=>{
  const {send,calls}=mockTransport([201],waOptions);
  assert.deepEqual(await send(sample),{channel:'whatsapp',status:'accepted',id:'example-id'});
  assert.deepEqual(calls,[['https://api.brevo.com/v3/whatsapp/sendMessage',{templateId:4321,senderNumber:'12025550125',contactNumbers:['12025550123']}]]);
});

test('an unconfigured template or definite rejection falls back to SMS without customer details',async()=>{
  for(const [responses,options,expectedAttempts] of [[[201],{},1],[[403,201],waOptions,2]]){
    const {send,calls}=mockTransport(responses,options);
    assert.deepEqual(await send({...sample,passenger_name:'private',fare_cents:5000}),{channel:'sms',status:'accepted',id:'example-id'});
    assert.equal(calls.length,expectedAttempts);
    const [url,payload]=calls.at(-1);
    assert.equal(url,'https://api.brevo.com/v3/transactionalSMS/send');
    assert.equal(payload.recipient,fixture.recipient.slice(1));
    assert.equal(payload.type,'transactional');
    assert.match(payload.content,/Conductor acepto #142/);
    assert.doesNotMatch(JSON.stringify(payload),/private|5000/);
  }
});

test('ambiguous timeout or upstream failure is tracked without another send',async()=>{
  for(const value of [new Error('socket reset'),408,500]){
    const {send,calls}=mockTransport([value],waOptions);
    assert.deepEqual(await send(sample),{channel:'whatsapp',status:'unknown'});
    assert.equal(calls.length,1);
  }
});

test('opaque references only and definitive failure is not reported as delivered',async()=>{
  const {send,calls}=mockTransport([400]);
  await assert.rejects(()=>send({event_type:'new_booking',reference:'private passenger name'}));
  assert.equal(calls.length,0);
  assert.deepEqual(await send({event_type:'new_booking',reference:'PT-DEMO1'}),{channel:'sms',status:'failed'});
});

test('alert loop uses durable activation cutoff, separate booking sources and atomically claimed deliveries',async()=>{
  const queries=[];
  let claimCount=0;
  const db={async query(sql,params){
    queries.push([sql,params]);
    if(sql.includes('FOR UPDATE SKIP LOCKED')&&++claimCount===1)return {rows:[{source_key:'audit:10',...sample}]};
    return {rows:[]};
  }};
  await runOnce({db,oneWay:true,roundTrip:true,transport:async()=>({channel:'sms',status:'accepted',id:'example-id'})});
  const creation=queries.filter(([sql])=>sql.includes('activated_at'));
  assert.equal(creation.length,3);
  assert.ok(creation.every(([sql])=>/NOT EXISTS.*source_key/.test(sql)&&sql.includes('ON CONFLICT(source_key) DO NOTHING')));
  assert.ok(creation[1][0].includes('FROM booking_requests'));
  assert.ok(creation[2][0].includes('FROM pt_customer_bookings'));
  assert.match(queries[0][0],/settings\(singleton\).*ON CONFLICT DO NOTHING/);
  assert.ok(queries.some(([sql])=>sql.includes("SET status='unknown'")&&sql.includes("interval '2 minutes'")));
  assert.ok(queries.some(([sql,params])=>sql.includes('SET status=$2')&&params.join(':')==='audit:10:accepted:sms:example-id'));
});

test('failure collecting one source does not prevent another source or queued sends',async()=>{
  const called=[];
  const db={async query(sql){
    called.push(sql);
    if(sql.includes('FROM booking_requests'))throw Error('transient collection failure');
    return {rows:[]};
  }};
  await assert.rejects(runOnce({db,oneWay:true,roundTrip:true,transport:async()=>assert.fail('no event')}),/transient collection failure/);
  assert.ok(called.some(sql=>sql.includes('FROM pt_customer_bookings')));
  assert.ok(called.some(sql=>sql.includes('FOR UPDATE SKIP LOCKED')));
});

test('registered numeric SMS sender uses country code without the plus prefix',async()=>{
  const {send,calls}=mockTransport([201],{smsSender:'+18775550125'});
  await send(sample);
  assert.equal(calls[0][1].sender,'18775550125');
});

test('isolated SMS test uses the approved number and sends at most once per durable test id',async()=>{
 const {runSmsSmoke}=require('../admin-alerts');
 const claims=new Set(), calls=[], updates=[];
 const db={async query(sql,params){
   if(sql.includes('INSERT')){
     if(claims.has(params[0]))return {rows:[]};
     claims.add(params[0]);return {rows:[{}]};
   }
   updates.push(params);return {rows:[]};
 }};
 const cfg=readAlertConfig({...ready,DISPATCH_ADMIN_ALERTS_ENABLED:'false',DISPATCH_ADMIN_ALERT_SMS_SENDER:'+18772892060'},{smoke:true});
 const transport=makeTransport({...cfg,fetchImpl:async(url,req)=>{
   calls.push([url,JSON.parse(req.body)]);
   return {ok:true,json:async()=>({messageId:7})};
 }});
 const results=await Promise.all([1,2].map(()=>runSmsSmoke({db,transport,id:'internal-test-1'})));
 assert.deepEqual(results.sort(),['accepted','already_claimed']);
 assert.equal(calls.length,1);
 assert.equal(calls[0][1].recipient,'12025550123');
 assert.equal(calls[0][1].sender,'18772892060');
 assert.match(calls[0][1].content,/No es una reserva/);
 assert.deepEqual(updates,[['sms-smoke:internal-test-1','accepted','7']]);
 await assert.rejects(runSmsSmoke({db,transport,id:'bad token'}));
 assert.equal(calls.length,1);
});

test('a smoke test surfaces only a safe provider failure category',async()=>{
 const sender=makeTransport({...fixture,fetchImpl:async()=>({ok:false,status:403,json:async()=>({code:'unauthorized',message:'IP address 192.0.2.10 rejected; api private-value'})})});
 const r=await sender.smoke();
 assert.deepEqual(r,{channel:'sms',status:'failed',http:403,reason:'ip_restriction'});
 assert(!JSON.stringify(r).includes('private-value'));
});

test('configured SMS allowlist collects and claims only new bookings and completions',async()=>{
 const alertEvents=readAlertConfig({...ready,DISPATCH_ADMIN_SMS_EVENTS:'new_booking,trip_completed'}).alertEvents;
 assert.deepEqual(alertEvents,['new_booking','trip_completed']);
 assert.throws(()=>readAlertConfig({...ready,DISPATCH_ADMIN_SMS_EVENTS:'bad'}),/Invalid admin SMS event selection/);
 const q=[],sent=[],events=[{source_key:'booking:test',event_type:'new_booking',reference:'PT-TEST'},{source_key:'audit:9',event_type:'trip_completed',reference:'9'}];
 await runOnce({db:{query:async(sql,params)=>{q.push({sql,params});return {rows:sql.includes('SKIP LOCKED')?events.splice(0,1):[]};}},
   transport:async x=>{sent.push(x.event_type);return {status:'accepted',channel:'sms'};},alertEvents,oneWay:true,roundTrip:true});
 assert.deepEqual(q.find(x=>x.sql.includes('FROM dispatch_trip_audit')).params[1],['driver:completed']);
 assert.equal(q.filter(x=>/FROM (booking_requests|pt_customer_bookings) b/.test(x.sql)).length,2);
 for(const x of q.filter(x=>x.sql.includes('SKIP LOCKED'))){
   assert.match(x.sql,/event_type=ANY\(\$1::text\[\]\)/);
   assert.deepEqual(x.params,[alertEvents]);
 }
 assert.deepEqual(sent,alertEvents);
});
