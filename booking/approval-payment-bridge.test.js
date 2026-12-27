'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),express=require('express');
const {createRemoteApprovalStore,registerApprovalStoreService}=require('./approval-payment-bridge');
const secret='test-only-dedicated-service-token-123456789',reference='PT-TEST-BRIDGE-001',qa='https://pimentel-dispatch-qa-isolated.onrender.com/';
test('checkout host cannot send approval-store actions across modes or to arbitrary hosts',async()=>{
 for(const b of ['https://pimentel-dispatch-production.onrender.com/','https://evil.example/','https://pimentel-dispatch-qa-isolated.onrender.com:8443/','https://pimentel-dispatch-qa-isolated.onrender.com/foo'])
  assert.throws(()=>createRemoteApprovalStore({expectedLivemode:false,base:b,secret}),/Wrong dispatch host/);
 const calls=[];
 const s=createRemoteApprovalStore({expectedLivemode:false,base:qa,secret,fetchImpl:async(url,o)=>{calls.push({url,o});return {ok:true,json:async()=>({reference,expectedLivemode:false,record:{reference,expectedLivemode:false,state:'pending_card_setup'}})}}});
 assert.equal((await s.load(reference)).state,'pending_card_setup');
 assert.match(calls[0].url,/\/approval-payment-internal\/load$/);
 assert.equal(calls[0].o.redirect,'error');
 await assert.rejects(s.bindSetup(reference,{customerId:'cus_test',sessionId:'cs_test',sql:'DROP TABLE'}),/Invalid/);
 assert.equal(calls.length,1);
 const bad=createRemoteApprovalStore({expectedLivemode:false,base:qa,secret,fetchImpl:async()=>({ok:true,json:async()=>({reference:'PT-TEST-WRONG-001',expectedLivemode:false})})});
 await assert.rejects(bad.load(reference),/mismatch/);
});
test('dispatch bridge requires the dedicated credential and fixed operation allowlist',async t=>{
 const app=express();app.use(express.json());let calls=0;
 registerApprovalStoreService({app,expectedLivemode:false,secret,enabled:true,store:{
  load:async ref=>{calls++;return{reference:ref,expectedLivemode:false,state:'pending_card_setup'}}
 },registerCanonicalRequest:async()=>assert.fail('unexpected registration')});
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>new Promise(r=>server.close(r)));
 const req=(operation,data={},key=secret,mode=false)=>fetch('http://127.0.0.1:'+server.address().port+'/approval-payment-internal/'+operation,{method:'POST',headers:{'Content-Type':'application/json','X-Booking-Service-Key':key},body:JSON.stringify({reference,expectedLivemode:mode,data})});
 assert.equal((await req('load',{},'wrong')).status,403);
 assert.equal((await req('load',{},secret,true)).status,403);
 assert.equal((await req('dropTable')).status,400);
 assert.equal((await req('register',{amountCents:1})).status,400);
 assert.equal((await req('load',{sql:'bad'})).status,400);
 assert.equal(calls,0);
 assert.equal((await (await req('load')).json()).record.state,'pending_card_setup');
 assert.equal(calls,1);
});
