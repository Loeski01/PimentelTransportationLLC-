'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),express=require('express'),Stripe=require('stripe');
const {registerApprovalPaymentHTTP,registerApprovalWebhook}=require('./approval-payment-http');
const {CONSENT_VERSION,FLOW}=require('./approval-payment-gateway');
const {POLICY_VERSION,createCancellationGrant}=require('./approval-cancellation');
const ref='PT-TEST-APPROVAL-01',sessionId='cs_test_fixture',pi='pi_fixture',secret='qa-service-authorization-not-a-real-key-123';
const sign='whsec_test_fixture';
async function fixture(t,enabled=true){
 const app=express();const calls=[];
 const g=createCancellationGrant(ref);
 let row={reference:ref,sessionId,paymentIntentId:pi,expectedLivemode:false,state:'pending_card_setup'};
 const store={load:async id=>id===ref?row:null};
 const coordinator={beginCardSetup:async id=>{calls.push(['setup',id]);return {reference:id,url:'https://checkout.stripe.com/c/pay/fixture'}},
  reconcileCardSetup:async()=>{calls.push(['card']);return {...row,state:'card_registered'}},
  abandonCardSetup:async()=>{calls.push(['abandon']);return {...row,state:'expired'}},
  approveAndCharge:async(id,admin)=>{calls.push(['approval',id,admin]);return {...row,state:'paid'}},
  reconcilePayment:async()=>{calls.push(['payment']);return {...row,state:'paid'}}};
 const handlePaid=async()=>calls.push(['fulfillPaid']);
 const handleCardRegistered=async()=>calls.push(['pendingNotice']);
 const stripe=new Stripe('sk_test_fixture');
 registerApprovalWebhook({app,express,stripe,webhookSecret:sign,coordinator,store,handlePaid,handleCardRegistered,enabled});
 app.use(express.json());
 registerApprovalPaymentHTTP({app,enabled,referenceSecret:'qa-immutable-reference-secret-not-real-123',serviceSecret:secret,
  prepare:async()=>({service:'transfer',booking:{fareCents:8000,tipCents:0}}),
  registerRequest:async x=>calls.push(['register',x.amountCents]),coordinator,store,handlePaid,handleCardRegistered,
  previewCancellation:async id=>id===ref?{reference:ref,grantHash:g.hash,grantExpiresAt:new Date(Date.now()+3600000).toISOString(),
    policyVersion:POLICY_VERSION,firstPickupAt:new Date(Date.now()+72*3600000).toISOString(),paymentState:'paid',amountReceivedCents:8000,confirmed:true,state:'paid'}:null,
  requestCancellation:async()=>{calls.push(['cancel']);return {action:'cancel_and_refund',refundCents:8000}},
  rateLimit:(_req,_res,next)=>next()});
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>new Promise(r=>server.close(r)));
 const raw=async(path,body,headers={})=>fetch('http://127.0.0.1:'+server.address().port+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:typeof body==='string'?body:JSON.stringify(body)});
 const event=async(type,object,{valid=true,livemode=false}={})=>{
  const payload=JSON.stringify({type,livemode,data:{object}});
  const signature=valid?stripe.webhooks.generateTestHeaderString({payload,secret:sign}):'invalid';
  return raw('/api/approval-payment-webhook',payload,{'stripe-signature':signature});
 };
 return {calls,raw,event,token:g.token,row};
}
test('default-off routes and webhook stay closed',async t=>{
 const f=await fixture(t,false);
 assert.equal((await f.raw('/api/approval-payment/setup',{})).status,404);
 assert.equal((await f.event('checkout.session.completed',{id:sessionId,metadata:{flow:FLOW,reference:ref}})).status,404);
 assert.equal(f.calls.length,0);
});
test('public setup requires explicit consent and trusts only server amount; admin action is authenticated',async t=>{
 const f=await fixture(t),body={attempt:'11111111-2222-4333-8444-555555555555',approvalChargeConsentVersion:CONSENT_VERSION,approvalChargeConsentAccepted:true,approvalChargeAmountCents:8000,cancellationPolicyVersion:POLICY_VERSION,amount:1};
 assert.equal((await f.raw('/api/approval-payment/setup',{...body,approvalChargeConsentAccepted:false})).status,400);
 assert.equal(f.calls.length,0);
 assert.equal((await f.raw('/api/approval-payment/setup',{...body,approvalChargeAmountCents:1})).status,409);
 assert.equal(f.calls.length,0);
 const accepted=await f.raw('/api/approval-payment/setup',body);
 assert.equal(accepted.status,201);assert.deepEqual(f.calls[0],['register',8000]);
 const result=await accepted.json();assert.match(result.reference,/^PT-A-[A-F0-9]{24}$/);assert.equal(f.calls.some(c=>c[0]==='approval'),false);
 assert.equal((await f.raw('/api/internal/approval-payment/'+ref+'/approve',{adminId:'admin'})).status,403);
 assert.equal(f.calls.some(c=>c[0]==='fulfillPaid'),false);
 const paid=await f.raw('/api/internal/approval-payment/'+ref+'/approve',{adminId:'admin'},{'X-Booking-Service-Key':secret});
 assert.deepEqual(await paid.json(),{reference:ref,state:'paid'});assert.equal(f.calls.filter(c=>c[0]==='fulfillPaid').length,1);
});
test('setup completion does not indicate payment; signed webhook must match reference, mode and intent',async t=>{
 const f=await fixture(t),metadata={flow:FLOW,reference:ref};
 assert.equal((await f.event('checkout.session.completed',{id:sessionId,metadata},{valid:false})).status,400);
 assert.equal((await f.event('checkout.session.completed',{id:sessionId,metadata},{livemode:true})).status,400);
 assert.equal((await f.event('checkout.session.completed',{id:'cs_wrong',metadata})).status,400);
 assert.equal((await f.event('checkout.session.completed',{id:sessionId,metadata})).status,200);
 assert.equal(f.calls.filter(c=>c[0]==='pendingNotice').length,1);assert.equal(f.calls.some(c=>c[0]==='fulfillPaid'),false);
 assert.equal((await f.event('payment_intent.succeeded',{id:'pi_wrong',metadata})).status,400);
 assert.equal((await f.event('payment_intent.succeeded',{id:pi,metadata})).status,200);
 assert.equal(f.calls.filter(c=>c[0]==='fulfillPaid').length,1);
});
test('cancellation preview cannot cancel; explicit POST and valid grant required',async t=>{
 const f=await fixture(t);
 const p=await f.raw('/api/approval-payment/cancel-preview',{reference:ref,token:f.token});
 assert.equal(p.status,200);assert.deepEqual(await p.json(),{reference:ref,action:'cancel_and_refund',refundCents:8000,refundPercent:100});
 assert.equal(f.calls.some(c=>c[0]==='cancel'),false);
 assert.equal((await f.raw('/api/approval-payment/cancel-preview',{reference:ref,token:'wrong'})).status,404);
 assert.equal((await f.raw('/api/approval-payment/cancel',{reference:ref,token:f.token})).status,400);
 assert.equal(f.calls.some(c=>c[0]==='cancel'),false);
 assert.equal((await f.raw('/api/approval-payment/cancel',{reference:ref,token:f.token,confirmCancellation:true})).status,200);
 assert.equal(f.calls.filter(c=>c[0]==='cancel').length,1);
});

test('unused card setup can be abandoned only with explicit POST and linked session',async t=>{
 const f=await fixture(t);
 assert.equal((await f.raw('/api/approval-payment/setup-abandon',{reference:ref,sessionId,confirmAbandon:false})).status,400);
 assert.equal((await f.raw('/api/approval-payment/setup-abandon',{reference:ref,sessionId:'wrong',confirmAbandon:true})).status,404);
 assert.equal(f.calls.length,0);
 const r=await f.raw('/api/approval-payment/setup-abandon',{reference:ref,sessionId,confirmAbandon:true});
 assert.deepEqual(await r.json(),{reference:ref,state:'expired'});assert.equal(f.calls.filter(x=>x[0]==='abandon').length,1);
});
