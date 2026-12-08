'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {paidEmailIdempotencyKey,isBrevoIdempotencyReplay,sendPaidEmailRecipients}=require('./paid-email');
test('paid email uses a stable distinct provider UUID for each recipient and reservation',()=>{
 const customer=paidEmailIdempotencyKey('test-one','customer');
 assert.match(customer,/^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
 assert.equal(customer,paidEmailIdempotencyKey('test-one','customer'));
 assert.notEqual(customer,paidEmailIdempotencyKey('test-one','admin'));
 assert.notEqual(customer,paidEmailIdempotencyKey('test-two','customer'));
 assert.equal(isBrevoIdempotencyReplay({code:'duplicate_parameter',message:'Email for the idempotency key has already been processed'}),true);
 assert.equal(isBrevoIdempotencyReplay({code:'duplicate_parameter',message:'Duplicate contact parameter'}),false);
});
test('partial email recovery does not resend an already checkpointed recipient',async()=>{
 const completed=new Set(), attempted=[];
 const checkpoints={isRecorded:recipient=>completed.has(recipient),markRecorded:async recipient=>completed.add(recipient)};
 let adminTemporarilyUnavailable=true;
 const send=async(recipient,key)=>{
  attempted.push([recipient,key]);
  if(recipient==='admin'&&adminTemporarilyUnavailable)throw Error('not accepted');
 };
 await assert.rejects(()=>sendPaidEmailRecipients({reference:'test-one',checkpoints,send}));
 assert.deepEqual([...completed],['customer']);
 adminTemporarilyUnavailable=false;
 await sendPaidEmailRecipients({reference:'test-one',checkpoints,send});
 assert.deepEqual(attempted.map(([r])=>r),['customer','admin','admin']);
 assert.equal(attempted[1][1],attempted[2][1]);
 assert.deepEqual([...completed],['customer','admin']);
});
