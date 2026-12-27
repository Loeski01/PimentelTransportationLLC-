'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createApprovalWorker}=require('./approval-payment-worker');
test('worker is bounded and reconciles existing approved states, never invents approvals or duplicates notices',async()=>{
 const events=[];
 const worker=createApprovalWorker({remote:{claimReconcileBatch:async()=>['A','B','C']},
 coordinator:{reconcileKnown:async ref=>{events.push(['reconcile',ref]);return {reference:ref,state:ref==='A'?'card_registered':ref==='B'?'paid':'refunded',cancellationRequestedAt:ref==='C'}}},
 handler:{handleCardRegistered:async r=>events.push(['card',r.reference]),handleOutcome:async r=>events.push(['outcome',r.reference]),deliver:async(r,n)=>events.push(['deliver',r,n])}});
 assert.deepEqual(await worker.run(),{checked:3,failures:0});
 assert.deepEqual(events,[['reconcile','A'],['card','A'],['reconcile','B'],['outcome','B'],['reconcile','C'],['outcome','C'],['deliver','C','cancellation_confirmed'],['deliver','C','refund_confirmed']]);
});
