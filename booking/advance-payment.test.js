'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createPaymentService}=require('./advance-payment');
const Stripe=require('stripe');
const ref='PT-1234567890ABCDEF',session='cs_test_example',intent='pi_test_example';
const webhookSecret='whsec_testonly',opts={key:'s'.repeat(40),webhookSecret,accountId:'acct_test_example',env:'production',dispatchUrl:'https://pimentel-dispatch-production.onrender.com/booking/intake'};
function harness(){
 const calls=[],stripeCalls=[],queue=[];
 let failLedger='',refundOutcome='succeeded';
 const sdk=new Stripe('sk_test_fake_only');
 const stripe={accounts:{retrieve:async()=>({id:opts.accountId,charges_enabled:true})},webhooks:sdk.webhooks,checkout:{sessions:{create:async(payload,options)=>{
  stripeCalls.push({payload,options});return {id:session,url:'https://checkout.stripe.com/c/pay/cs_test_example'};
 }}},refunds:{
  create:async(payload,options)=>{stripeCalls.push({payload,options});return {payment_intent:intent,id:'re_test_example',amount:payload.amount,status:refundOutcome};},
  retrieve:async(id)=>{stripeCalls.push({id});return {payment_intent:intent,id,amount:12000,status:refundOutcome};}
 }};
 const service=createPaymentService({...opts,stripe,fetchImpl:async(url,o)=>{
  const action=url.pathname.split('/').pop(),body=o.body?JSON.parse(o.body):undefined;
  calls.push({action,body});assert.equal(o.headers['X-Booking-Service-Key'],opts.key);assert.equal(o.redirect,'error');
  return {ok:failLedger!==action,status:failLedger===action?503:200,json:async()=>action==='claim'?{item:queue.shift()??null}:{ready:true}};
 }});
 const deliver=(type,metadata={},extra={})=>{
  const body=JSON.stringify({type,data:{object:{id:session,payment_intent:intent,payment_status:'paid',currency:'usd',amount_total:12000,client_reference_id:ref,metadata,...extra}}});
  const sig=sdk.webhooks.generateTestHeaderString({payload:body,secret:webhookSecret});
  return service.webhook(Buffer.from(body),sig);
 };
 return {service,calls,stripeCalls,deliver,fail:v=>failLedger=v,outcome:v=>refundOutcome=v,queue};
}
test('only configured production service may make advance payments',()=>{
 assert.equal(createPaymentService({...opts,stripe:{},env:'test'}),null);
 assert.equal(createPaymentService({...opts,stripe:{},webhookSecret:''}),null);
 assert.throws(()=>createPaymentService({...opts,stripe:{},dispatchUrl:'https://example.test/booking/intake'}));
});
for(const mode of ['one_way','round_trip','hourly']){
 test('checkout for '+mode+' locks the stored amount and uses an idempotency key',async()=>{
  const h=harness();
  assert.match(await h.service.checkout({reference:ref,mode,amount:12000,email:'fake@example.test'}),/^https:\/\/checkout\.stripe\.com/);
  assert.deepEqual(h.calls.map(c=>c.action),['reserve','attach']);
  const [{payload,options}]=h.stripeCalls;
  assert.equal(payload.client_reference_id,ref);assert.equal(payload.metadata.booking_mode,mode);
  assert.equal(payload.line_items[0].price_data.unit_amount,12000);
  assert.equal(payload.payment_method_types,undefined);
  assert.equal(options.idempotencyKey,'pimentel-checkout-v1:'+ref);
 });
}
test('failure to reserve does not open Stripe',async()=>{
 const h=harness();h.fail('reserve');await assert.rejects(h.service.checkout({reference:ref,mode:'hourly',amount:12000}));
 assert.equal(h.stripeCalls.length,0);
});
test('ignore unrelated events, reject forged signatures, and wait for settled payment',async()=>{
 const h=harness();const meta={pimentel:'pimentel-advance-booking-v1',booking_reference:ref,booking_mode:'round_trip'};
 assert.equal(await h.service.webhook(Buffer.from('{}'),'fake'),400);
 await h.deliver('checkout.session.completed',{},{});assert.equal(h.calls.length,0);
 await h.deliver('checkout.session.completed',meta,{payment_status:'unpaid'});assert.equal(h.calls.length,0);
 await h.deliver('checkout.session.async_payment_succeeded',meta);
 assert.deepEqual(h.calls[0],{action:'paid',body:{reference:ref,mode:'round_trip',amount:12000,session,intent}});
});
test('queued rejects refund the full amount only once using a stable key',async()=>{
 const h=harness();h.queue.push({reference:ref,session,intent,amount:12000,refund:null});await h.service.work();
 assert.deepEqual(h.stripeCalls[0],{payload:{payment_intent:intent,amount:12000,metadata:{booking_reference:ref,pimentel:'pimentel-advance-booking-v1'}},options:{idempotencyKey:'pimentel-refund-v1:'+ref}});
 assert.deepEqual(h.calls[1],{action:'refund-result',body:{reference:ref,intent,refund:'re_test_example',status:'succeeded'}});
});
test('pending refunds are looked up, not reissued',async()=>{
 const h=harness();h.outcome('pending');h.queue.push({reference:ref,session,intent,amount:12000,refund:'re_test_example'});await h.service.work();
 assert.deepEqual(h.stripeCalls[0],{id:'re_test_example'});assert.equal(h.calls[1].body.status,'pending');
});
