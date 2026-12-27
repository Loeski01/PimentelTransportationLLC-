'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createCancellationGrant,verifyCancellationGrant,cancellationDecision,POLICY_VERSION}=require('./approval-cancellation');
const ref='PT-TEST-APPROVAL-001';
const firstPickupAt='2027-01-10T08:00:00Z'; // 3 AM Boston
const base={reference:ref,policyVersion:POLICY_VERSION,state:'confirmed',paymentState:'paid',amountReceivedCents:8000,confirmed:true,firstPickupAt};
test('secure cancellation capability binds a token to one reservation; no raw token in stored hash',()=>{
 const g=createCancellationGrant(ref);assert.notEqual(g.token,g.hash);
 assert.equal(verifyCancellationGrant({reference:ref,...g}),true);
 assert.equal(verifyCancellationGrant({reference:'PT-TEST-OTHER-001',...g}),false);
 assert.equal(verifyCancellationGrant({reference:ref,token:g.token.slice(0,-1)+'!',hash:g.hash}),false);
});
test('published 24-hour boundary: full refund at 24 hours, half one millisecond later',()=>{
 let result=cancellationDecision(base,{now:'2027-01-09T08:00:00Z'});
 assert.deepEqual(result,{action:'cancel_and_refund',refundCents:8000,refundPercent:100});
 result=cancellationDecision(base,{now:'2027-01-09T08:00:00.001Z'});
 assert.deepEqual(result,{action:'cancel_and_refund',refundCents:4000,refundPercent:50});
});
test('unapproved and company cancellations refund full received amount, registered card alone no payment',()=>{
 const now='2027-01-10T07:00:00Z';
 assert.equal(cancellationDecision({...base,confirmed:false},{now}).refundCents,8000);
 assert.equal(cancellationDecision(base,{now,actor:'company'}).refundCents,8000);
 const r=cancellationDecision({...base,state:'pending',confirmed:false,paymentState:'card_registered',amountReceivedCents:0},{now});
 assert.deepEqual(r,{action:'cancel_without_payment',refundCents:0,refundPercent:100});
});
test('do not guess a refund when payment or execution is uncertain; existing cancellation is idempotent',()=>{
 const now='2027-01-10T07:00:00Z';
 for(const paymentState of ['approved_pending_payment','pending_verification','processing'])assert.equal(cancellationDecision({...base,paymentState},{now}).action,'cancel_and_reconcile');
 for(const state of ['cancelled','cancellation_pending','refund_pending','refunded','partially_refunded'])assert.equal(cancellationDecision({...base,state},{now}).action,'existing_cancellation');
 for(const tripState of ['started','completed','arrived','no_show','waiting'])assert.equal(cancellationDecision({...base,tripState},{now}).action,'manual_review');
 assert.equal(cancellationDecision({...base,anyLegCompleted:true},{now}).action,'manual_review');
 assert.equal(cancellationDecision(base,{now:firstPickupAt}).action,'manual_review');
});
