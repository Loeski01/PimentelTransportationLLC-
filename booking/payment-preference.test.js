'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createProductionDispatchSender}=require('./production-dispatch-sender');
for(const roundTrip of [false,true])for(const payment of ['later','coordinate']){
 test('forward '+payment+' roundTrip='+roundTrip,async()=>{
  let sent;
  const forward=createProductionDispatchSender({endpoint:'https://example.onrender.com/booking/intake',secret:'x'.repeat(32),enabled:true,roundTrip,fetchImpl:async(url,options)=>{
   if(url.endsWith('/booking/environment'))return {ok:true,json:async()=>({mode:'production',databaseVerified:true,roundTripReady:true})};
   sent=JSON.parse(options.body);
   assert.equal(new URL(url).pathname,roundTrip?'/booking/round-trip-intake':'/booking/intake');
   return {ok:true,json:async()=>({stored:true,reference:sent.reference})};
  }});
  await forward({reference:'PT-TEST1234',payment});
  assert.equal(sent.payment,payment);
 });
}
test('reject mismatched acknowledgement',async()=>{
 const forward=createProductionDispatchSender({endpoint:'https://example.onrender.com/booking/intake',secret:'x'.repeat(32),enabled:true,fetchImpl:async()=>({ok:true,json:async()=>({stored:true,reference:'PT-OTHER'})})});
 await assert.rejects(forward({reference:'PT-TEST1234',payment:'later'}),/acknowledgement mismatch/);
});
