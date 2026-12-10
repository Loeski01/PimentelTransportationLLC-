'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const express = require('express'), Stripe = require('stripe');
const {randomUUID} = require('node:crypto');
const {registerStripeBooking} = require('./stripe-booking');

test('the localhost sandbox exercises signed webhook, return recovery and dedup for all three services',async t=>{
 const app=express(), sessions=new Map(), attempts=new Map(), dispatch=new Map(), confirmations=new Map();
 const signer=new Stripe('sk_test_local_fixture_only'), secret='whsec_local_fixture_only';
 let failure;
 const stripe={webhooks:signer.webhooks,checkout:{sessions:{
  create:async(body,{idempotencyKey})=>{
   if(attempts.has(idempotencyKey))return sessions.get(attempts.get(idempotencyKey));
   const id='cs_test_'+randomUUID().replaceAll('-','');
   const x={id,productName:body.line_items[0].price_data.product_data.name,metadata:body.metadata,status:'open',payment_status:'unpaid',currency:'usd',
    amount_total:body.line_items.reduce((sum,item)=>sum+item.price_data.unit_amount,0), url:'https://checkout.stripe.com/mock',
    success_url:body.success_url,cancel_url:body.cancel_url};
   attempts.set(idempotencyKey,id);sessions.set(id,x);return x;
  },
  retrieve:async id=>sessions.get(id),
  update:async(id,{metadata})=>Object.assign(sessions.get(id).metadata,metadata),
  expire:async id=>{sessions.get(id).status='expired';}
 }}};
 const init=registerStripeBooking({app,express,stripe,secret,site:'https://example.test/',
  checkoutEnabled:true,
  prepare:async({service,tier})=>({service,booking:{tier,email:'fixture@example.test',fareCents:(tier==='sedan'?{transfer:7500,round_trip:17000}:tier==='cadillac'?{transfer:10000,round_trip:20000,hourly:33000}:{transfer:6935,round_trip:13482,hourly:28500})[service],tipCents:0}}),
  forward:async(service,booking)=>{const old=dispatch.get(booking.reference);dispatch.set(booking.reference,{count:(old?.count||0)+1,tier:booking.tier});},
  notify:async reference=>{
   if(failure===reference)throw Error('simulated notification outage');
   confirmations.set(reference,(confirmations.get(reference)||0)+1);
  }});
 app.use(express.json());init();
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
 t.after(()=>server.close());
 const origin='http://127.0.0.1:'+server.address().port;
 const post=(path,json,headers={})=>fetch(origin+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:typeof json==='string'?json:JSON.stringify(json)});
 const prefix='/api/stripe-booking-';
 const status=async id=>(await fetch(origin+prefix+'status?session_id='+id)).json();
 function signed(id,eventType='checkout.session.completed'){
  const payload=JSON.stringify({type:eventType,data:{object:{id}}});
  const header=signer.webhooks.generateTestHeaderString({payload,secret});
  return post(prefix+'webhook',payload,{'Stripe-Signature':header});
 }
 for(const tier of ['luxury','cadillac','sedan'])for(const [index,service] of (tier==='sedan'?['transfer','round_trip']:['transfer','round_trip','hourly']).entries()){
  const booking={service,tier,attempt:randomUUID()};
  const first=await (await post(prefix+'checkout',booking)).json(), second=await (await post(prefix+'checkout',booking)).json();
  assert.equal(first.sessionId,second.sessionId);
  const id=first.sessionId, session=sessions.get(id);
  assert.equal(session.productName.includes('Cadillac Premium'),tier==='cadillac');
  assert.equal(session.productName.includes('Luxury Sedan'),tier==='sedan');
  if(tier==='sedan')assert.equal(session.amount_total,service==='transfer'?7500:17000);
  assert.match(session.success_url,/stripe_booking=return/);
  assert.match(session.cancel_url,/stripe_booking=cancelled/);
  assert.deepEqual(await status(id),{status:'pending',paid:false});
  Object.assign(session,{status:'complete',payment_status:'paid'});
  if(index===0)assert.equal((await signed(id)).status,200);
  if(index===1){
   // Delay the real webhook: the customer's return recovers the already-paid reservation.
   await new Promise(resolve=>setTimeout(resolve,1100));
   const recovery=await post(prefix+'reconcile',{sessionId:id}); assert.equal((await recovery.json()).status,'recorded');
  }
  if(index===2){
   const {createHash}=require('node:crypto');
   failure='PT-S-'+createHash('sha256').update(id).digest('hex').slice(0,24).toUpperCase();
   assert.equal((await signed(id,'checkout.session.async_payment_succeeded')).status,503);
   assert.deepEqual(await status(id),{status:'pending',paid:true});
   failure=null;
   assert.equal((await signed(id,'checkout.session.async_payment_succeeded')).status,200);
  }
  const final=await status(id);
  assert.equal(final.status,'recorded');assert.equal(final.paid,true);
  assert.equal((await signed(id)).status,200);
  assert.deepEqual(dispatch.get(final.reference),{count:1,tier});
  assert.equal(confirmations.get(final.reference),1);
 }
 assert.equal(attempts.size,8);
});
