const test=require('node:test');
const {PGlite}=require('@electric-sql/pglite');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const root=require('node:path').join(__dirname,'/');
const {createApprovalPaymentStore}=require(root+'approval-payment-store');
const {createCancellationGrant}=require(root+'approval-cancellation');
test('isolated PostgreSQL engine: approved payment and cancellation are durably gated',async t=>{
 const pg=new PGlite();
 t.after(()=>pg.close());
 const db={query:(q,p)=>pg.query(q,p),connect:async()=>({query:(q,p)=>pg.query(q,p),release(){}})};
 await pg.exec(fs.readFileSync(root+'approval-payment-schema-draft.sql','utf8'));
 const s=createApprovalPaymentStore({db,expectedLivemode:false});
 const later=new Date(Date.now()+72*3600000).toISOString();
 const terms={bookingKind:'transfer',amountCents:8000,consentVersion:'approval-charge-v1',consentAcceptedAt:new Date().toISOString(),policyVersion:'2026-12-05-v1',firstPickupAt:later};
 async function register(ref,n){
  await s.register({...terms,reference:ref});
  await assert.rejects(s.register({...terms,reference:ref,amountCents:8001}),/differ/);
  assert.equal(await s.approve(ref,'admin1'),undefined);
  await s.bindSetup(ref,{customerId:'cus_test'+n,sessionId:'cs_test'+n});
  await s.registerCard(ref,{customerId:'cus_test'+n,sessionId:'cs_test'+n,setupIntentId:'seti_test'+n,paymentMethodId:'pm_test'+n});
  return s.load(ref);
 }
 const ref='PT-TEST-STORE-001';await register(ref,'1111');
 assert.equal((await s.approve(ref,'admin1')).state,'approved_pending_payment');
 assert.equal(await s.approve(ref,'admin1'),undefined); // no second approval
 const claim=await s.claimIntentCreation(ref);assert.equal(claim.intentCreationUncertain,false);
 assert.equal(await s.claimIntentCreation(ref),null);
 await s.storeIntent(ref,'pi_test1111');
 assert.equal((await s.claimConfirmation(ref,'pi_test1111')).state,'pending_verification');
 assert.equal(await s.claimConfirmation(ref,'pi_test1111'),undefined);
 assert.equal(await s.recordVerifiedPayment(ref,{paymentIntentId:'pi_test1111',amountReceivedCents:7999}),undefined);
 assert.equal((await s.recordVerifiedPayment(ref,{paymentIntentId:'pi_test1111',amountReceivedCents:8000})).state,'paid');
 assert.equal(await s.recordNonPaid(ref,{paymentIntentId:'pi_test1111',state:'customer_action_required'}),undefined);
 const cancelled='PT-TEST-STORE-002';await register(cancelled,'2222');const grant=createCancellationGrant(cancelled);
 await s.storeCancellationGrant(cancelled,{hash:grant.hash,expiresAt:later});
 const getTrip=async()=>({confirmed:false,tripState:'pending',anyLegStarted:false,anyLegCompleted:false});
 assert.equal((await s.claimCustomerCancellation(cancelled,grant.token,getTrip)).action,'cancel_without_payment');
 assert.equal(await s.approve(cancelled,'admin1'),undefined);
 assert.equal((await s.claimCustomerCancellation(cancelled,grant.token,getTrip)).action,'invalid_grant');
 const race='PT-TEST-STORE-003';await register(race,'3333');
 await s.approve(race,'admin1');await s.claimIntentCreation(race);await s.storeIntent(race,'pi_test3333');await s.claimConfirmation(race,'pi_test3333');
 const gr=createCancellationGrant(race);await s.storeCancellationGrant(race,{hash:gr.hash,expiresAt:later});
 assert.equal((await s.claimCustomerCancellation(race,gr.token,getTrip)).action,'cancel_and_reconcile');
 const paidAfterCancel=await s.recordVerifiedPayment(race,{paymentIntentId:'pi_test3333',amountReceivedCents:8000});
 assert.equal(paidAfterCancel.state,'cancellation_pending');assert.equal(paidAfterCancel.refundDueCents,8000);
 assert.equal(await s.claimConfirmation(race,'pi_test3333'),undefined);
 const refundClaim=await s.claimRefund(race);assert.equal(refundClaim.state,'refund_pending');
 assert.equal(await s.claimRefund(race),undefined);
 assert.equal(await s.recordVerifiedRefund(race,{refundId:'re_test3333',amountRefundedCents:7999,status:'succeeded'}),undefined);
 assert.equal((await s.recordVerifiedRefund(race,{refundId:'re_test3333',amountRefundedCents:8000,status:'succeeded'})).state,'refunded');
 assert.equal(await s.recordVerifiedRefund(race,{refundId:'re_otherr',amountRefundedCents:8000,status:'succeeded'}),undefined);
 const {createApprovalPaymentCoordinator}=require(root+'approval-payment-coordinator');
 const flow='PT-TEST-STORE-004';await register(flow,'4444');
 let creates=0,confirms=0;
 const coord=createApprovalPaymentCoordinator({store:s,gateway:{
  async createApprovedIntent(record){assert.equal(record.intentCreationUncertain,false);assert.equal(record.state,'approved_pending_payment');creates++;return {paymentIntentId:'pi_test4444'}},
  async confirmApprovedIntent(record){assert.equal(record.state,'pending_verification');assert(record.confirmationClaimedAt);confirms++;return {state:'paid',paymentIntentId:record.paymentIntentId,amountReceived:8000}},
  async verifyPayment(record){return {state:'paid',paymentIntentId:record.paymentIntentId,amountReceived:8000}}
 }});
 assert.equal((await coord.approveAndCharge(flow,'admin1')).state,'paid');
 assert.equal((await coord.approveAndCharge(flow,'admin1')).state,'paid');
 assert.equal(creates,1);assert.equal(confirms,1);
 const noConfirm='PT-TEST-STORE-005';await register(noConfirm,'5555');
 const noGrant=createCancellationGrant(noConfirm);await s.storeCancellationGrant(noConfirm,{hash:noGrant.hash,expiresAt:later});
 await s.claimCustomerCancellation(noConfirm,noGrant.token,getTrip);
 assert.equal((await coord.approveAndCharge(noConfirm,'admin1')).state,'cancellation_pending');
 assert.equal(creates,1);assert.equal(confirms,1);

});
