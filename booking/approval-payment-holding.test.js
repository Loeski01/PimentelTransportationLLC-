'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const {createApprovalHoldingStore,bostonPickupTime}=require('./approval-payment-holding');
const base={service:'transfer',booking:{name:'Test Rider',email:'sample@example.invalid',phone:'5550100000',from:'Test A',to:'Test B',date:'2027-01-10',time:'03:00',passengers:'2',tier:'luxury',fareCents:8000,tipCents:0}};
const input=(n,canonical=base)=>({reference:'PT-A-'+String(n).padStart(24,'0'),canonical,amountCents:8000,currency:'usd',consentVersion:'approval-charge-v1',policyVersion:'2026-12-05-v1'});
test('Boston pickup parses AM/PM and rejects DST ambiguity or missing wall times',()=>{
 assert.equal(bostonPickupTime('2027-01-10','03:00').toISOString(),'2027-01-10T08:00:00.000Z');
 assert.equal(bostonPickupTime('2027-01-10','15:00').toISOString(),'2027-01-10T20:00:00.000Z');
 assert.throws(()=>bostonPickupTime('2027-03-14','02:30'),/ambiguous/);
 assert.throws(()=>bostonPickupTime('2027-11-07','01:30'),/ambiguous/);
});
test('atomic holding registration for all services: entire payload immutable, no duplicate or cross-mode row',async t=>{
 const pg=new PGlite();t.after(()=>pg.close());
 await pg.exec(fs.readFileSync(__dirname+'/approval-payment-schema-draft.sql','utf8'));
 const db={connect:async()=>({query:(q,p)=>pg.query(q,p),release(){}})};
 const store=createApprovalHoldingStore({db,expectedLivemode:false});
 for(const [n,service] of ['transfer','hourly','round_trip'].entries()){
  const canonical={service,booking:{...base.booking,...(service==='round_trip'?{returnDate:'2027-01-11',returnTime:'03:00'}:service==='hourly'?{durationMinutes:180}:{})}};
  const request=input(n+1,canonical);
  const row=await store.registerRequest(request);
  assert.equal(row.state,'pending_card_setup');assert.equal(row.amountCents,8000);assert.equal(row.bookingKind,service);
  assert(!Object.hasOwn(row,'booking_payload'));assert.equal((await store.registerRequest(request)).reference,row.reference);
  await assert.rejects(store.registerRequest({...request,canonical:{...canonical,booking:{...canonical.booking,from:'Different pickup'}}}),/differ/);
  await assert.rejects(store.registerRequest({...request,canonical:{...canonical,booking:{...canonical.booking,email:'other@example.invalid'}}}),/differ/);
  const live=createApprovalHoldingStore({db,expectedLivemode:true});
  await assert.rejects(live.registerRequest(request),/differ/);
 }
 assert.equal((await pg.query('SELECT count(*)::int AS n FROM pt_booking_payment_requests')).rows[0].n,3);
 assert.equal((await pg.query('SELECT count(*)::int AS n FROM pt_booking_payment_authorizations')).rows[0].n,3);
 await assert.rejects(store.registerRequest({...input(4),amountCents:1}),/Invalid/);
 assert.equal((await pg.query('SELECT count(*)::int AS n FROM pt_booking_payment_authorizations')).rows[0].n,3);
});
