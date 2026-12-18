'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createProductionDispatchSender}=require('./production-dispatch-sender');
const secret='x'.repeat(40);
test('disabled unless explicitly enabled',()=>assert.throws(()=>createProductionDispatchSender({endpoint:'https://dispatch.onrender.com/booking/intake',secret}),/disabled/));
test('rejects staging and non-HTTPS destinations',()=>{
 for(const endpoint of ['https://dispatch-staging.onrender.com/booking/intake','http://dispatch.onrender.com/booking/intake','https://dispatch.onrender.com/booking-staging/intake','https://example.com/booking/intake'])
 assert.throws(()=>createProductionDispatchSender({endpoint,secret,enabled:true}),/production intake/);
});
test('rejects short authentication secrets',()=>assert.throws(()=>createProductionDispatchSender({endpoint:'https://dispatch.onrender.com/booking/intake',secret:'short',enabled:true}),/secret/));
test('forwards only valid booking reference to dedicated intake',async()=>{
 let called=false;
 const send=createProductionDispatchSender({endpoint:'https://dispatch.onrender.com/booking/intake',secret,enabled:true,fetchImpl:async(url,options)=>{
 called=true;assert.equal(url,'https://dispatch.onrender.com/booking/intake');assert.equal(options.headers['X-Booking-Service-Key'],secret);
 return {ok:true,json:async()=>({stored:true,reference:'PT-ABC1234'})};
 }});
 await assert.rejects(send({reference:'bad'}),/reference/);
 assert.equal(called,false);
 assert.deepEqual(await send({reference:'PT-ABC1234'}),{stored:true,reference:'PT-ABC1234'});
 assert.equal(called,true);
});

test('rejects mismatched dispatch acknowledgement',async()=>{
 const send=createProductionDispatchSender({endpoint:'https://dispatch.onrender.com/booking/intake',secret,enabled:true,
  fetchImpl:async()=>({ok:true,json:async()=>({stored:true,reference:'PT-OTHER'})})});
 await assert.rejects(send({reference:'PT-ABC1234'}),/acknowledgement mismatch/);
});

test('rejects unpersisted acknowledgement and HTTP failures',async()=>{
 for(const response of [
  {ok:true,json:async()=>({stored:false,reference:'PT-ABC1234'})},
  {ok:false,status:503,json:async()=>({stored:true,reference:'PT-ABC1234'})}
 ]){
  const send=createProductionDispatchSender({endpoint:'https://dispatch.onrender.com/booking/intake',secret,enabled:true,fetchImpl:async()=>response});
  await assert.rejects(send({reference:'PT-ABC1234'}),/acknowledg|not acknowledged/);
 }
});
test('rejects endpoints with credentials, query strings, and redirects',()=>{
 for(const endpoint of [
  'https://user:pass@dispatch.onrender.com/booking/intake',
  'https://dispatch.onrender.com/booking/intake?debug=true',
  'https://dispatch.onrender.com/booking/intake#fragment',
  'https://dispatch-dev.onrender.com/booking/intake'
 ]) assert.throws(()=>createProductionDispatchSender({endpoint,secret,enabled:true}),/production intake/);
});

test('reusing an existing service requires authenticated production database attestation',async()=>{
 const endpoint='https://pimentel-dispatch-oregon-staging.onrender.com/booking/intake';
 const host='pimentel-dispatch-oregon-staging.onrender.com';
 for(const environment of [{mode:'staging',databaseVerified:true},{mode:'production',databaseVerified:false}]){
  let intakeCalled=false;
  const send=createProductionDispatchSender({endpoint,secret,enabled:true,promotedProductionHost:host,fetchImpl:async url=>{
   if(url.endsWith('/booking/intake'))intakeCalled=true;
   return {ok:true,json:async()=>environment};
  }});
  await assert.rejects(send({reference:'PT-ABC1234'}),/not verified/);assert.equal(intakeCalled,false);
 }
 let calls=0;
 const send=createProductionDispatchSender({endpoint,secret,enabled:true,promotedProductionHost:host,fetchImpl:async url=>{
  calls++;return {ok:true,json:async()=>url.endsWith('/environment')?{mode:'production',databaseVerified:true}:{stored:true,reference:'PT-ABC1234'}};
 }});
 assert.equal((await send({reference:'PT-ABC1234'})).stored,true);assert.equal(calls,2);
});

test('dispatch must attest ordered itinerary support before forwarding a booking with stops',async()=>{
 const booking={reference:'PT-ABC1234',stops:['1 Test St, Boston, MA'],returnStops:['2 Test Ave, Boston, MA']};
 let supports=false,intakes=0;
 const send=createProductionDispatchSender({endpoint:'https://dispatch.onrender.com/booking/intake',secret,enabled:true,roundTrip:true,fetchImpl:async(url,options)=>{
  if(url.endsWith('/booking/environment'))return {ok:true,json:async()=>({mode:'production',databaseVerified:true,roundTripReady:true,orderedStops:supports})};
  intakes++;assert.deepEqual(JSON.parse(options.body),booking);
  return {ok:true,json:async()=>({stored:true,reference:booking.reference})};
 }});
 await assert.rejects(send(booking),/not verified/);assert.equal(intakes,0);
 supports=true;assert.equal((await send(booking)).stored,true);assert.equal(intakes,1);
});
