const {test}=require('node:test');
const assert=require('node:assert/strict');
const {startWithRetry}=require('../db-recovery');
const failure=code=>Object.assign(new Error(code),{code});
test('recovers after PostgreSQL startup and connection refusal',async()=>{
 let calls=0;const waits=[];
 await startWithRetry(async()=>{calls++;if(calls===1)throw failure('57P03');if(calls===2)throw failure('ECONNREFUSED')},async ms=>waits.push(ms));
 assert.equal(calls,3);assert.deepEqual(waits,[1000,2000]);
});
test('permanent errors fail immediately',async()=>{
 let calls=0;
 await assert.rejects(startWithRetry(async()=>{calls++;throw failure('28P01')},async()=>assert.fail('unexpected retry')), {code:'28P01'});
 assert.equal(calls,1);
});
test('persistent outage stops after eight attempts with capped delays',async()=>{
 let calls=0;const waits=[];
 await assert.rejects(startWithRetry(async()=>{calls++;throw failure('ECONNREFUSED')},async ms=>waits.push(ms)),{code:'ECONNREFUSED'});
 assert.equal(calls,8);assert.deepEqual(waits,[1000,2000,4000,8000,16000,30000,30000]);
});

test('uncoded connection timeout and disconnect recover',async()=>{
 let calls=0;const waits=[];
 await startWithRetry(async()=>{calls++;if(calls===1)throw new Error('timeout exceeded when trying to connect');if(calls===2)throw new Error('Connection terminated unexpectedly');},async ms=>waits.push(ms));
 assert.equal(calls,3);assert.deepEqual(waits,[1000,2000]);
});
