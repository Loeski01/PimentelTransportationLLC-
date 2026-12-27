'use strict';
const fs=require('node:fs'),path=require('node:path'),test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {createApprovalPaymentStore}=require('./approval-payment-store');
const {createApprovalHoldingStore}=require('./approval-payment-holding');
const {createApprovalFulfillment}=require('../dispatch/approval-payment-fulfillment');
const {createCancellationGrant,deriveCancellationGrant}=require('./approval-cancellation');
const {createApprovalOutbox}=require('../dispatch/approval-payment-outbox');
test('isolated PostgreSQL dispatch fulfillment locks actual trips and creates no unpaid or duplicate legs',async t=>{
 const pg=new PGlite();t.after(()=>pg.close());
 const db={query:(q,p)=>pg.query(q,p),connect:async()=>({query:(q,p)=>pg.query(q,p),release(){}})};
 const root=path.join(__dirname,'..');
 await pg.exec(fs.readFileSync(root+'/dispatch/schema.sql','utf8'));
 // Match the currently deployed dispatch schema (additive fields not yet in website main).
 await pg.exec(`ALTER TABLE dispatch_trips ADD COLUMN IF NOT EXISTS booking_reference TEXT;
 CREATE UNIQUE INDEX IF NOT EXISTS dispatch_trips_booking_reference_unique ON dispatch_trips(booking_reference) WHERE booking_reference IS NOT NULL;
 ALTER TABLE dispatch_trips ADD COLUMN IF NOT EXISTS requested_vehicle_tier TEXT CHECK (requested_vehicle_tier IN ('luxury','comfort','cadillac','sedan'));
 ALTER TABLE dispatch_trips ADD COLUMN IF NOT EXISTS arrival_sms_consent_phone TEXT;
 ALTER TABLE dispatch_trips ADD COLUMN IF NOT EXISTS arrival_sms_consented_at TIMESTAMPTZ;
 ALTER TABLE dispatch_trips ADD COLUMN IF NOT EXISTS driver_operational_details JSONB;
 ALTER TABLE dispatch_trips ADD COLUMN IF NOT EXISTS stops TEXT[] NOT NULL DEFAULT '{}'::text[];
 ALTER TABLE dispatch_trips ADD COLUMN IF NOT EXISTS manual_service_type TEXT CHECK (manual_service_type IN ('round_outbound','round_return','hourly'));
 ALTER TABLE dispatch_trips ADD COLUMN IF NOT EXISTS manual_duration_minutes SMALLINT CHECK (manual_duration_minutes BETWEEN 30 AND 1440);
 ALTER TABLE dispatch_trips ADD COLUMN IF NOT EXISTS manual_group UUID;`);
 await pg.exec(fs.readFileSync(__dirname+'/approval-payment-schema-draft.sql','utf8'));
 await pg.exec(fs.readFileSync(root+'/dispatch/approval-payment-fulfillment-schema.sql','utf8'));
 const store=createApprovalPaymentStore({db,expectedLivemode:false}),hold=createApprovalHoldingStore({db,expectedLivemode:false});
 const f=createApprovalFulfillment({db,expectedLivemode:false,paymentStore:store});
 const outbox=createApprovalOutbox({db,expectedLivemode:false});
 const date=new Date(Date.now()+4*86400000).toISOString().slice(0,10),returnDate=new Date(Date.now()+5*86400000).toISOString().slice(0,10);
 const ref=n=>'PT-A-'+String(n).padStart(24,'0');
 const grant=async reference=>{const g=createCancellationGrant(reference);await store.storeCancellationGrant(reference,{hash:g.hash,expiresAt:new Date(Date.now()+86400000)});return g.token};
 const register=async(n,service)=>{
  const fareCents=service==='hourly'?28500:service==='round_trip'?16000:8000,tipCents=1000;
  const booking={name:'Fictitious Rider',email:'fixture@example.invalid',phone:'6175550100',from:'Fixture A',to:'Fixture B',date,time:'15:00',passengers:'2',tier:'luxury',fareCents,tipCents,arrivalSmsConsentVersion:'arrival-sms-en-v1',
   ...(service==='hourly'?{durationMinutes:180}:service==='round_trip'?{returnDate,returnTime:'08:00',stops:['Stop One'],returnStops:['Stop Two'],driverLegs:{outbound:{flightNumber:'AA123'},inbound:{flightNumber:'B6123'}}}:{stops:['Stop A'],driverDetails:{flightNumber:'AA123',childSeats:[{type:'Booster',age:'8',weight:'65 lb'}]}})};
  const reference=ref(n);
  await hold.registerRequest({reference,canonical:{service,booking},amountCents:fareCents+tipCents,currency:'usd',consentVersion:'approval-charge-v1',policyVersion:'2026-12-05-v1'});
  await store.bindSetup(reference,{customerId:'cus_fixture'+n,sessionId:'cs_fixture'+n});
  await store.registerCard(reference,{customerId:'cus_fixture'+n,sessionId:'cs_fixture'+n,setupIntentId:'seti_fixture'+n,paymentMethodId:'pm_fixture'+n});
  return {reference,amount:fareCents+tipCents};
 };
 const pay=async({reference,amount},n)=>{await store.approve(reference,'admin1');await store.claimIntentCreation(reference);await store.storeIntent(reference,'pi_fixture'+n);await store.claimConfirmation(reference,'pi_fixture'+n);await store.recordVerifiedPayment(reference,{paymentIntentId:'pi_fixture'+n,amountReceivedCents:amount})};
 const count=async()=>Number((await pg.query('SELECT count(*) FROM dispatch_trips')).rows[0].count);
 const a=await register(1,'transfer'),b=await register(2,'round_trip'),c=await register(3,'hourly');
 assert.equal((await f.fulfillPaid(a.reference)).fulfilled,false);assert.equal(await count(),0);
 await assert.rejects(pg.query("INSERT INTO dispatch_trips(booking_reference,passenger_surname,pickup_address,destination_address,pickup_at,status) VALUES($1,'Fixture','A','B',NOW(),'approved')",[a.reference]),/Payment must be verified/);
 
 const stable=deriveCancellationGrant(a.reference,'test-only-cancellation-secret-123456789');
 assert.deepEqual(stable,deriveCancellationGrant(a.reference,'test-only-cancellation-secret-123456789'));
 await f.registerCardNotice(a.reference,stable.hash);
 await f.registerCardNotice(a.reference,stable.hash);
 const receipt=await outbox.claim(a.reference,'request_registered','customer');assert.equal(receipt.amountReceivedCents,0);
 assert.equal(receipt.booking.email,'fixture@example.invalid');assert.equal(await outbox.claim(a.reference,'request_registered','customer'),null);
 assert.equal(await outbox.complete(a.reference,'request_registered','customer','sent'),true);
 assert.equal(await outbox.claim(a.reference,'payment_confirmed','customer'),null);
 await pay(a,1);await pay(b,2);await pay(c,3);
 for(const x of [a,b,c]){const first=await f.fulfillPaid(x.reference),again=await f.fulfillPaid(x.reference);assert.equal(first.fulfilled,true);assert.deepEqual(again.tripIds,first.tripIds);}
 assert.equal(await count(),4);
 await assert.rejects(pg.query("UPDATE dispatch_trips SET fare_cents=1 WHERE booking_reference=$1",[a.reference]),/require reconciliation/);
 await assert.rejects(pg.query("UPDATE dispatch_trips SET status='cancelled' WHERE booking_reference=$1",[a.reference]),/Cancel through/);
 await assert.rejects(pg.query("DELETE FROM dispatch_trips WHERE booking_reference=$1",[a.reference]),/audit history/);
 // Legacy manual trips remain unaffected.
 const legacy=(await pg.query("INSERT INTO dispatch_trips(passenger_surname,pickup_address,destination_address,pickup_at,status) VALUES('Legacy','A','B',NOW(),'pending') RETURNING id")).rows[0];
 await pg.query("UPDATE dispatch_trips SET status='cancelled',fare_cents=1 WHERE id=$1",[legacy.id]);
 await pg.query("DELETE FROM dispatch_trips WHERE id=$1",[legacy.id]);
 const trips=(await pg.query('SELECT * FROM dispatch_trips ORDER BY booking_reference')).rows;
 assert(trips.every(r=>r.driver_id===null&&r.status==='approved'&&r.requested_vehicle_tier==='luxury'&&r.arrival_sms_consent_phone==='+16175550100'));
 assert.equal(trips[0].driver_operational_details.childSeats[0].type,'Booster');
 assert.deepEqual(trips[0].stops,['Stop A']);assert.equal(trips[0].fare_cents,8000);
 assert.equal(trips[1].fare_cents,null);assert.equal(trips[2].fare_cents,null);assert.equal(trips[1].manual_group,trips[2].manual_group);
 assert.deepEqual(trips[1].stops,['Stop One']);assert.deepEqual(trips[2].stops,['Stop Two']);assert.equal(trips[3].manual_duration_minutes,180);
 assert.equal(Number((await pg.query("SELECT count(*) FROM pt_booking_payment_outbox WHERE notice_type='payment_confirmed'")).rows[0].count),6);
 const sent=await outbox.claim(a.reference,'payment_confirmed','customer');assert.equal(sent.fulfilled,true);assert.equal(sent.amountReceivedCents,a.amount);
 assert.equal(await outbox.complete(a.reference,'payment_confirmed','customer','sent'),true);
 assert.equal(await outbox.claim(a.reference,'payment_confirmed','customer'),null);
 const token=await grant(b.reference);
 const preview=await f.previewCancellation(b.reference);assert.equal(preview.confirmed,true);assert.equal(preview.amountReceivedCents,b.amount);
 const cancelled=await f.requestCancellation(b.reference,token);assert.equal(cancelled.action,'cancel_and_refund');assert.equal(cancelled.refundCents,b.amount);
 const legs=(await pg.query("SELECT status FROM dispatch_trips WHERE booking_reference LIKE $1",[b.reference+'-%'])).rows;assert.equal(legs.length,2);assert(legs.every(r=>r.status==='cancelled'));
 assert.equal((await f.fulfillPaid(b.reference)).fulfilled,false);
 assert.equal((await f.requestCancellation(b.reference,token)).action,'invalid_grant');
 assert.equal(Number((await pg.query("SELECT count(*) FROM pt_booking_payment_outbox WHERE reference=$1 AND notice_type='payment_confirmed' AND delivery_state='suppressed'",[b.reference])).rows[0].count),2);
 await pg.query("UPDATE dispatch_trips SET status='started' WHERE booking_reference=$1",[a.reference]);
 assert.equal((await f.requestCancellation(a.reference,stable.token)).action,'manual_review');
 assert.equal((await store.load(a.reference)).state,'paid');
 const d=await register(4,'transfer');assert.equal((await f.requestCancellation(d.reference,await grant(d.reference))).action,'cancel_without_payment');
 assert.equal((await store.load(d.reference)).state,'cancelled');assert.equal(await store.approve(d.reference,'admin1'),undefined);assert.equal(await count(),4);
 const e=await register(5,'transfer');await store.approve(e.reference,'admin1');await store.claimIntentCreation(e.reference);await store.storeIntent(e.reference,'pi_fixture5');await store.claimConfirmation(e.reference,'pi_fixture5');
 assert.equal((await f.requestCancellation(e.reference,await grant(e.reference))).action,'cancel_and_reconcile');
 await store.recordVerifiedPayment(e.reference,{paymentIntentId:'pi_fixture5',amountReceivedCents:e.amount});
 assert.equal((await f.fulfillPaid(e.reference)).fulfilled,false);assert.equal(await count(),4);
 // Company cancellation uses its own authenticated actor and full refund even
 // when the pickup falls within the customer's 24-hour partial-refund window.
 const company=await register(6,'transfer');await pay(company,6);await f.fulfillPaid(company.reference);
 await pg.query("UPDATE pt_booking_payment_authorizations SET first_pickup_at=NOW()+INTERVAL '12 hours' WHERE reference=$1",[company.reference]);
 const plan=await f.requestCompanyCancellation(company.reference,'admin1');
 assert.equal(plan.action,'cancel_and_refund');assert.equal(plan.refundCents,company.amount);assert.equal(plan.refundPercent,100);
 assert.equal((await f.requestCompanyCancellation(company.reference,'admin1')).action,'existing_cancellation');
 const audit=(await pg.query("SELECT cancellation_actor,cancellation_admin_id FROM pt_booking_payment_authorizations WHERE reference=$1",[company.reference])).rows[0];
 assert.deepEqual(audit,{cancellation_actor:'company',cancellation_admin_id:'admin1'});
 assert.equal((await pg.query("SELECT status FROM dispatch_trips WHERE booking_reference=$1",[company.reference])).rows[0].status,'cancelled');
 const batch=await outbox.claimReconcileBatch();assert(batch.includes(company.reference));assert(batch.length<=12);
 assert.deepEqual(await outbox.claimReconcileBatch(),[]);
 
});
