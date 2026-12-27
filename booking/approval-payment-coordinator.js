'use strict';
// Coordinates the Stripe gateway with durable CAS-style claims. These methods
// are only invoked by authenticated internal adapters or verified webhooks.
// They do not themselves create reservations, assign drivers or send messages.
function createApprovalPaymentCoordinator({store,gateway}){
 if(!store||!gateway)throw Error('Durable store and gateway required');
 const get=async ref=>{const r=await store.load(ref);if(!r)throw Error('Payment reservation not found');return r;};
 async function beginCardSetup(reference){
  const r=await get(reference);
  if(r.state!=='pending_card_setup'||r.cancellationRequestedAt)throw Error('Cannot register card now');
  const setup=await gateway.createSetupCheckout(r);
  const bound=await store.bindSetup(reference,{customerId:setup.customerId,sessionId:setup.sessionId});
  if(!bound)throw Error('Card registration was cancelled or changed');
  return {reference,url:setup.url,sessionId:setup.sessionId};
 }
 async function reconcileCardSetup(reference){
  const r=await get(reference);
  if(r.state!=='pending_card_setup')return r;
  const evidence=await gateway.verifySetupCheckout(r);
  if(evidence.state==='expired')return await store.expireSetup(reference,r.sessionId)||await get(reference);
  if(evidence.state!=='card_registered')return r;
  return await store.registerCard(reference,{customerId:evidence.customerId,sessionId:r.sessionId,setupIntentId:evidence.setupIntentId,paymentMethodId:evidence.paymentMethodId})||await get(reference);
 }
 async function abandonCardSetup(reference,sessionId){
  const r=await get(reference);
  if(r.sessionId!==sessionId)throw Error('Checkout not linked');
  if(r.state!=='pending_card_setup')return r;
  const evidence=await gateway.abandonSetupCheckout(r);
  if(evidence.state==='expired')return await store.expireSetup(reference,r.sessionId)||await get(reference);
  if(evidence.state==='card_registered')return await store.registerCard(reference,{customerId:evidence.customerId,sessionId:r.sessionId,setupIntentId:evidence.setupIntentId,paymentMethodId:evidence.paymentMethodId})||await get(reference);
  return r;
 }
 async function applyVerifiedOutcome(reference,outcome){
  if(outcome.state==='paid'){
   await store.recordVerifiedPayment(reference,{paymentIntentId:outcome.paymentIntentId,amountReceivedCents:outcome.amountReceived});
  }else if(outcome.state==='cancelled'){
   const current=await get(reference);
   if(current.cancellationRequestedAt)await store.recordVerifiedCancellation(reference,outcome.paymentIntentId);
   else await store.recordNonPaid(reference,{paymentIntentId:outcome.paymentIntentId,state:'customer_action_required'});
  }else if(['pending_verification','customer_action_required'].includes(outcome.state)){
   await store.recordNonPaid(reference,outcome);
  }
  return get(reference);
 }
 async function reconcilePayment(reference){
  const r=await get(reference);
  if(!r.paymentIntentId)return r;
  return applyVerifiedOutcome(reference,await gateway.verifyPayment(r));
 }
 async function approveAndCharge(reference,authenticatedAdminId){
  if(typeof authenticatedAdminId!=='string'||!authenticatedAdminId)throw Error('Authenticated admin required');
  let r=await store.approve(reference,authenticatedAdminId)||await get(reference);
  if(r.cancellationRequestedAt||r.state!=='approved_pending_payment'){
   return r.paymentIntentId&&['pending_verification','customer_action_required','cancellation_pending'].includes(r.state)
    ?reconcilePayment(reference):r;
  }
  if(!r.paymentIntentId){
   const claim=await store.claimIntentCreation(reference);
   if(!claim){
    const current=await get(reference);
    if(!current.intentCreationUncertain)return current;
    const discovered=await gateway.findClaimedIntent(current);
    if(!discovered)return current;
    r=await store.storeIntent(reference,discovered.paymentIntentId)||await get(reference);
   }else{
   // A crash or exception after claiming leaves a durable claim. Never clear it
   // automatically; the payment service must reconcile before retrying.
   const draft=await gateway.createApprovedIntent(claim);
   r=await store.storeIntent(reference,draft.paymentIntentId)||await get(reference);
   }
  }
  if(!r.paymentIntentId||r.cancellationRequestedAt)return r;
  const confirmation=await store.claimConfirmation(reference,r.paymentIntentId);
  if(!confirmation)return get(reference); // race with cancellation or second approval
  return applyVerifiedOutcome(reference,await gateway.confirmApprovedIntent(confirmation));
 }
 async function reconcileCancellation(reference){
  let r=await get(reference);
  if(r.state==='cancellation_pending'&&r.paymentIntentId){
   if(r.amountReceivedCents===r.amountCents)return processRefund(reference);
   r=await applyVerifiedOutcome(reference,await gateway.cancelUnpaidIntent(r));
   if(r.state==='cancellation_pending'&&r.refundDueCents>0&&r.amountReceivedCents===r.amountCents)return processRefund(reference);
  }else if(r.state==='refund_pending')return processRefund(reference);
  return r;
 }
 async function processRefund(reference){
  let r=await get(reference);
  if(r.state==='cancellation_pending'&&r.refundDueCents>0){
   const claim=await store.claimRefund(reference);
   if(!claim)return get(reference);
   // A failure after claiming requires reconciliation, never another refund.
   const result=await gateway.requestOrVerifyRefund(claim);
   if(result.state!=='refund_needs_review')await store.recordVerifiedRefund(reference,result);
  }else if(r.state==='refund_pending'){
   const result=r.refundId?await gateway.requestOrVerifyRefund(r):await gateway.findClaimedRefund(r);
   if(result&&result.state!=='refund_needs_review')await store.recordVerifiedRefund(reference,result);
  }
  return get(reference);
 }
 async function reconcileKnown(reference){
  const r=await get(reference);
  if(r.state==='pending_card_setup'&&r.sessionId)return reconcileCardSetup(reference);
  if(r.state==='approved_pending_payment'&&r.approvedBy)return approveAndCharge(reference,r.approvedBy);
  if(['cancellation_pending','refund_pending'].includes(r.state))return reconcileCancellation(reference);
  if(r.state==='pending_verification'&&r.confirmationClaimedAt&&!r.recoveryAuthorizedAt&&!r.cancellationRequestedAt)
   return applyVerifiedOutcome(reference,await gateway.confirmApprovedIntent(r));
  if(['pending_verification','customer_action_required'].includes(r.state))return reconcilePayment(reference);
  return r;
 }
 return {reconcileKnown,beginCardSetup,reconcileCardSetup,abandonCardSetup,approveAndCharge,reconcilePayment,reconcileCancellation,processRefund};
}
module.exports={createApprovalPaymentCoordinator};
