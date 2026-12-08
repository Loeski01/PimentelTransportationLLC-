'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {registerStripeBooking}=require('./stripe-booking');
const {randomUUID}=require('node:crypto');
const sessionId='cs_test_exampleSession123456';
function setup({ignored,enabled=true,events=[],sessions=new Map(),failMarker=false,failNotify=false}={}){
 const routes=new Map();
 let serial=0;
 const app={post(p,...f){routes.set('POST '+p,f.at(-1))},get(p,...f){routes.set('GET '+p,f.at(-1))}};
 const stripe={webhooks:{constructEvent(body,sig){if(sig!=='valid')throw Error('bad signature');return body;}},checkout:{sessions:{
  create:async body=>{const amount=body.line_items.reduce((sum,l)=>sum+l.price_data.unit_amount,0), id=serial++?sessionId+serial:sessionId;
    const x={id,metadata:body.metadata,status:'open',payment_status:'unpaid',currency:'usd',amount_total:amount,url:'https://checkout.stripe.com/mock'};sessions.set(id,x);return x;},
  retrieve:async id=>{const x=sessions.get(id);if(!x)throw Error('missing');return x;},
  update:async(id,body)=>{if(failMarker&&body.metadata.recorded==='yes')throw Error('simulated marker failure');Object.assign(sessions.get(id).metadata,body.metadata);},
  expire:async id=>{sessions.get(id).status='expired';}
 }}};
 const init=registerStripeBooking({app,express:{raw:()=>()=>{}},stripe,secret:'test-only-secret',site:'https://example.com/',
  checkoutEnabled:enabled,ignoredSessionId:ignored,prepare:async()=>({service:'transfer',booking:{fareCents:7592,tipCents:0,email:'test@example.test'}}),
  forward:async()=>{events.push('dispatch');},notify:async()=>{if(failNotify)throw Error('simulated email failure');events.push('email');}});
 init();
 async function call(url,body,headers={},ip='same'){
  const u=new URL(url,'https://example.com');let status=200,data;
  const res={setHeader(){},status(n){status=n;return this;},json(x){data=x;return this;},sendStatus(n){status=n;return this;}};
  await routes.get((body?'POST ':'GET ')+u.pathname)({body,headers,ip,query:Object.fromEntries(u.searchParams)},res);
  return {status,data};
 }
 const create=async()=> (await call('/api/stripe-booking-checkout',{attempt:randomUUID()})).data.sessionId;
 const pay=id=>Object.assign(sessions.get(id),{status:'complete',payment_status:'paid'});
 const event=(id,sig='valid')=>call('/api/stripe-booking-webhook',{type:'checkout.session.completed',data:{object:{id}}},{'stripe-signature':sig});
 const reconcile=(id,ip)=>call('/api/stripe-booking-reconcile',{sessionId:id},{},ip);
 return {events,sessions,create,pay,event,reconcile,call};
}
test('both Stripe event and return use one durable dispatch and one email',async()=>{
 const t=setup(),id=await t.create();t.pay(id);
 const results=await Promise.all([t.reconcile(id,'1'),t.event(id),t.reconcile(id,'2')]);
 assert.deepEqual(results.map(x=>x.status),[200,200,200]);assert.deepEqual(t.events,['dispatch','email']);
 const state=(await t.call('/api/stripe-booking-status?session_id='+id)).data;
 assert.equal(state.status,'recorded');assert.match(state.reference,/^PT-S-/);
 assert.equal((await t.event(id)).status,200);assert.equal(t.events.length,2);
});
test('unsigned or unpaid Checkout cannot record; GET does not mutate',async()=>{
 const t=setup(),id=await t.create();
 assert.equal((await t.event(id,'invalid')).status,400);
 assert.equal((await t.reconcile(id)).data.paid,false);
 assert.equal((await t.call('/api/stripe-booking-status?session_id='+id)).data.status,'pending');
 assert.deepEqual(t.events,[]);
});
test('old sessions are not recovered on return and the designated test never reaches dispatch',async()=>{
 const t=setup({ignored:sessionId}),id=await t.create(),old=await t.create();t.pay(id);t.pay(old);delete t.sessions.get(old).metadata.return_reconcile;
 assert.equal((await t.reconcile(id)).data.status,'not_booked');
 assert.equal((await t.call('/api/stripe-booking-status?session_id='+id)).data.status,'not_booked');
 assert.equal((await t.event(id)).status,200);
 assert.equal((await t.reconcile(old)).data.status,'pending');assert.equal(t.events.length,0);
});
test('mismatched Stripe amount is not forwarded',async()=>{
 const t=setup(),id=await t.create();t.pay(id);t.sessions.get(id).amount_total=1;
 assert.equal((await t.reconcile(id)).status,503);assert.equal(t.events.length,0);
});
test('checkout pause preserves status checking',async()=>{
 const t=setup({enabled:false});
 const a=await t.call('/api/stripe-booking-availability');assert.equal(a.data.available,false);assert.equal(a.data.bookingPaymentPreferences,true);
 assert.equal((await t.call('/api/stripe-booking-checkout',{attempt:randomUUID()})).status,503);
});

test('recorded payment remains recorded after a server restart',async()=>{
 const first=setup(),id=await first.create();first.pay(id);
 assert.equal((await first.event(id)).status,200);
 const restarted=setup({events:first.events,sessions:first.sessions});
 assert.equal((await restarted.event(id)).status,200);
 assert.equal((await restarted.reconcile(id)).data.status,'recorded');
 assert.deepEqual(first.events,['dispatch','email']);
});

test('failed final marker leaves paid session recoverable after restart',async()=>{
 const first=setup({failMarker:true}),id=await first.create();first.pay(id);
 assert.equal((await first.event(id)).status,503);
 assert.equal((await first.call('/api/stripe-booking-status?session_id='+id)).data.status,'pending');
 const restarted=setup({events:first.events,sessions:first.sessions});
 assert.equal((await restarted.event(id)).status,200);
 assert.equal((await restarted.call('/api/stripe-booking-status?session_id='+id)).data.status,'recorded');
 // Completed checkpoints survive a restart even if the final marker failed.
 assert.deepEqual(first.events,['dispatch','email']);
});

test('email failure retries notification without repeating recorded dispatch',async()=>{
 const first=setup({failNotify:true}),id=await first.create();first.pay(id);
 assert.equal((await first.event(id)).status,503);
 assert.deepEqual(first.events,['dispatch']);
 const restarted=setup({events:first.events,sessions:first.sessions});
 assert.equal((await restarted.event(id)).status,200);
 assert.deepEqual(first.events,['dispatch','email']);
 assert.equal((await restarted.call('/api/stripe-booking-status?session_id='+id)).data.status,'recorded');
});
