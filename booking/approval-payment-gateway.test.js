'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createApprovalPaymentGateway,CONSENT_VERSION,FLOW}=require('./approval-payment-gateway');
const base={reference:'PT-TEST-APPROVAL-001',amountCents:8000,currency:'usd',consentVersion:CONSENT_VERSION,consentAccepted:true,state:'pending_card_setup'};
const m={flow:FLOW,reference:base.reference,amount_cents:'8000',currency:'usd',consent_version:CONSENT_VERSION};
function h(){
 const calls=[];
 const customer={id:'cus_test123',livemode:false,metadata:m};
 const setup={id:'seti_test123',livemode:false,metadata:m,customer:customer.id,payment_method:'pm_test123',status:'succeeded',usage:'off_session'};
 const session={id:'cs_test_test123',livemode:false,metadata:m,customer:customer.id,mode:'setup',status:'open',url:'https://checkout.stripe.com/c/pay/test',setup_intent:setup};
 const pm={id:'pm_test123',livemode:false,customer:customer.id,type:'card'};
 const pi={id:'pi_test123',livemode:false,metadata:m,amount:8000,currency:'usd',customer:customer.id,payment_method:pm.id,status:'requires_confirmation',amount_received:0};
 const state={failConfirm:false,unknownConfirm:false};
 const refund={id:'re_test123',payment_intent:pi.id,amount:4000,status:'succeeded'};
 const stripe={
  customers:{create:async(p,o)=>{calls.push(['customer',p,o]);return customer}},
  checkout:{sessions:{create:async(p,o)=>{calls.push(['checkout',p,o]);return session},retrieve:async()=>{calls.push(['session']);return session},expire:async()=>{calls.push(['expire']);session.status='expired';return session}}},
  setupIntents:{retrieve:async()=>{calls.push(['setup']);return setup}},
  paymentMethods:{retrieve:async()=>{calls.push(['method']);return pm}},
  refunds:{create:async(p,o)=>{calls.push(['refund',p,o]);return refund},retrieve:async()=>refund},
  paymentIntents:{
   create:async(p,o)=>{calls.push(['createIntent',p,o]);return pi},
   retrieve:async()=>{calls.push(['retrieveIntent']);return pi},
   cancel:async()=>{calls.push(['cancelIntent']);pi.status='canceled';pi.amount_received=0;return pi},
   confirm:async(id,p,o)=>{
    calls.push(['confirmIntent',id,p,o]);
    if(state.failConfirm){pi.status='requires_payment_method';throw Error('Synthetic decline')}
    if(state.unknownConfirm){pi.status='processing';throw Error('Synthetic timeout')}
    pi.status='succeeded';pi.amount_received=8000;return pi;
   }
  }
 };
 const api=createApprovalPaymentGateway({stripe,expectedLivemode:false,successUrl:'https://example.com/complete',cancelUrl:'https://example.com/cancel'});
 const bound={...base,sessionId:session.id,customerId:customer.id};
 const approved={...base,state:'approved_pending_payment',approvedAt:'2026-12-27T13:00:00Z',customerId:customer.id,setupIntentId:setup.id,paymentMethodId:pm.id};
 return {api,calls,session,setup,pm,pi,bound,approved,state,refund};
}
test('setup creates secure checkout without a payment, and requires explicit consent',async()=>{
 const v=h();
 await assert.rejects(v.api.createSetupCheckout({...base,consentAccepted:false}),/consent/);
 assert.equal(v.calls.length,0);
 const r=await v.api.createSetupCheckout(base);
 assert.equal(r.sessionId,'cs_test_test123');
 assert.deepEqual(v.calls.map(c=>c[0]),['customer','checkout']);
 const body=v.calls[1][1];assert.equal(body.mode,'setup');assert.equal(body.line_items,undefined);
 assert.equal(body.metadata.amount_cents,'8000');assert.deepEqual(body.payment_method_types,['card']);
});
test('a validated, successful setup binds precisely the named customer and card, never paid',async()=>{
 const v=h();
 assert.deepEqual(await v.api.verifySetupCheckout(v.bound),{state:'pending_card_setup'});
 v.session.status='complete';
 const r=await v.api.verifySetupCheckout(v.bound);
 assert.equal(r.state,'card_registered');assert.equal(r.paymentMethodId,'pm_test123');
 assert.equal(v.calls.some(x=>x[0].includes('Intent')),false);
 v.pm.customer='cus_other';await assert.rejects(v.api.verifySetupCheckout(v.bound),/unbound/);
});
test('wrong amount, currency, reference, consent, mode or payment method cannot create or confirm a payment',async()=>{
 const v=h();v.session.status='complete';v.session.livemode=true;
 await assert.rejects(v.api.verifySetupCheckout(v.bound),/mode mismatch/);
 v.session.livemode=false;await assert.rejects(v.api.verifySetupCheckout({...v.bound,amountCents:8001}),/terms/);
 for(const record of [{...v.approved,state:'card_registered'},{...v.approved,approvedAt:null},{...v.approved,consentAccepted:false},{...v.approved,amountCents:8100},{...v.approved,paymentMethodId:'pm_wrong'},{...v.approved,intentCreationUncertain:true}]){
  await assert.rejects(v.api.createApprovedIntent(record));
 }
 assert.equal(v.calls.some(x=>x[0]==='createIntent'),false);
});
test('create unconfirmed intent only after approval; persist ID, then confirm exact amount once',async()=>{
 const v=h();
 await assert.rejects(v.api.confirmApprovedIntent(v.approved),/claim/);
 const intent=await v.api.createApprovedIntent(v.approved);
 assert.equal(v.calls.filter(x=>x[0]==='confirmIntent').length,0);
 const record={...v.approved,...intent,state:'pending_verification',confirmationClaimedAt:'2026-12-27T13:00:01Z'};
 const paid=await v.api.confirmApprovedIntent(record);
 assert.deepEqual(paid,{state:'paid',paymentIntentId:v.pi.id,amountReceived:8000});
 const repeat=await v.api.confirmApprovedIntent(record);assert.deepEqual(repeat,paid);
 assert.equal(v.calls.filter(x=>x[0]==='confirmIntent').length,1);
 assert.equal(v.calls.find(x=>x[0]==='createIntent')[1].amount,8000);
 assert.deepEqual(v.calls.find(x=>x[0]==='confirmIntent')[2],{off_session:true});
});
test('decline and uncertainty are not paid; no new intent on recheck',async()=>{
 for(const kind of ['failConfirm','unknownConfirm']){
  const v=h();v.state[kind]=true;
  const intent=await v.api.createApprovedIntent(v.approved);const record={...v.approved,...intent,state:'pending_verification',confirmationClaimedAt:'2026-12-27T13:00:01Z'};
  const r=await v.api.confirmApprovedIntent(record);
  assert.equal(r.state,kind==='failConfirm'?'customer_action_required':'pending_verification');
  const check=await v.api.verifyPayment(record);assert.equal(check.state,r.state);
  assert.equal(v.calls.filter(x=>x[0]==='createIntent').length,1);
  assert.equal(v.calls.filter(x=>x[0]==='confirmIntent').length,1);
 }
});
test('full amount must be received and cross-mode/mismatched intents fail closed',async()=>{
 const v=h();const record={...v.approved,paymentIntentId:v.pi.id};
 v.pi.status='succeeded';v.pi.amount_received=7999;
 await assert.rejects(v.api.verifyPayment(record),/Full agreed amount/);
 v.pi.amount_received=8000;v.pi.livemode=true;
 await assert.rejects(v.api.verifyPayment(record),/mode mismatch/);
 v.pi.livemode=false;v.pi.customer='cus_other';
 await assert.rejects(v.api.verifyPayment(record),/integrity mismatch/);
});

test('linked refund requires durable claim, verified payment, exact amount and reuses refund ID',async()=>{
 const v=h(),r={...v.approved,paymentIntentId:v.pi.id,state:'refund_pending',cancellationRequestedAt:'2026-12-28T12:00:00Z',refundDueCents:4000};
 v.pi.status='succeeded';v.pi.amount_received=8000;
 await assert.rejects(v.api.requestOrVerifyRefund(r),/claim/);
 const claimed={...r,refundClaimedAt:'2026-12-28T12:00:01Z'};
 const result=await v.api.requestOrVerifyRefund(claimed);
 assert.deepEqual(result,{refundId:'re_test123',amountRefundedCents:4000,status:'succeeded'});
 assert.deepEqual(await v.api.requestOrVerifyRefund({...claimed,refundId:result.refundId}),result);
 assert.equal(v.calls.filter(c=>c[0]==='refund').length,1);
 v.refund.amount=3999;await assert.rejects(v.api.requestOrVerifyRefund({...claimed,refundId:result.refundId}),/integrity/);
});

test('abandoning unused setup expires only the exact session and never creates a charge',async()=>{
 const v=h();assert.deepEqual(await v.api.abandonSetupCheckout(v.bound),{state:'expired'});assert.equal(v.calls.filter(x=>x[0]==='expire').length,1);
 assert.deepEqual(await v.api.abandonSetupCheckout(v.bound),{state:'expired'});assert.equal(v.calls.filter(x=>x[0]==='expire').length,1);
 const completed=h();completed.session.status='complete';assert.equal((await completed.api.abandonSetupCheckout(completed.bound)).state,'card_registered');assert.equal(completed.calls.some(x=>x[0]==='expire'),false);
 assert.equal(v.calls.some(x=>x[0].includes('Intent')),false);
});

test('cancel an unpaid intent only after locked cancellation and never create a second intent',async()=>{
 const v=h();const row={...v.approved,paymentIntentId:v.pi.id,state:'cancellation_pending',cancellationRequestedAt:new Date().toISOString()};
 await assert.rejects(v.api.cancelUnpaidIntent({...row,cancellationRequestedAt:null}),/durably/);
 v.pi.status='requires_payment_method';v.pi.payment_method=null;
 assert.deepEqual(await v.api.cancelUnpaidIntent(row),{state:'cancelled',paymentIntentId:v.pi.id});
 assert.deepEqual(await v.api.cancelUnpaidIntent(row),{state:'cancelled',paymentIntentId:v.pi.id});
 assert.equal(v.calls.filter(x=>x[0]==='cancelIntent').length,1);assert.equal(v.calls.some(x=>x[0]==='createIntent'),false);
});
test('recovery exposes only the same approved intent after durable claim and validates replacement card',async()=>{
 const v=h();const row={...v.approved,paymentIntentId:v.pi.id,state:'customer_action_required',recoveryAuthorizedAt:new Date().toISOString()};
 v.pi.status='requires_action';v.pi.client_secret=v.pi.id+'_secret_fixture';
 await assert.rejects(v.api.recoverExistingIntent({...row,recoveryAuthorizedAt:null}),/not authorized/);
 assert.deepEqual(await v.api.recoverExistingIntent(row),{state:'requires_action',clientSecret:v.pi.client_secret});
 v.pi.status='requires_payment_method';v.pi.payment_method=null;assert.equal((await v.api.recoverExistingIntent(row)).state,'requires_payment_method');
 v.pi.status='succeeded';v.pi.amount_received=8000;v.pi.payment_method='pm_new123';v.pm.id='pm_new123';
 await assert.rejects(v.api.verifyPayment({...row,recoveryAuthorizedAt:null}),/mismatch/);
 assert.equal((await v.api.verifyPayment(row)).state,'paid');
 v.pm.type='us_bank_account';await assert.rejects(v.api.verifyPayment(row),/Invalid recovered card/);
 assert.equal(v.calls.some(x=>x[0]==='createIntent'),false);
});
