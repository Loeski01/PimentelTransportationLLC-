'use strict';
const {createHash}=require('node:crypto');
const {bostonPickupTime}=require('../booking/approval-payment-holding');
const {operationalDetails}=require('../booking/driver-operational-details');
const refOK=v=>typeof v==='string'&&/^PT-A-[A-F0-9]{24}$/.test(v);
const activeBeforeStart=new Set(['pending','approved','assigned','accepted','rejected']);
const tierOK=v=>['luxury','comfort','cadillac','sedan'].includes(v);
function safeStops(value){
 if(value===undefined)return [];
 if(!Array.isArray(value)||value.length>5)throw Error('Invalid stops');
 return value.map(v=>{if(typeof v!=='string'||!v.trim()||v.length>200||/[\u0000-\u001f\u007f]/u.test(v))throw Error('Invalid stop');return v.trim();});
}
function consentPhone(b){
 if(b.arrivalSmsConsentVersion!=='arrival-sms-en-v1')return null;
 const digits=b.phone.replace(/\D/g,'');
 return digits.length===10?'+1'+digits:digits.length===11&&digits[0]==='1'?'+'+digits:null;
}
function groupUuid(ref){
 const a=createHash('sha256').update('approval-trip-group-v1\0'+ref).digest('hex').slice(0,32);
 return a.slice(0,8)+'-'+a.slice(8,12)+'-4'+a.slice(13,16)+'-8'+a.slice(17,20)+'-'+a.slice(20);
}
function legsFor(reference,canonical){
 const {service,booking:b}=canonical;
 if(!tierOK(b.tier))throw Error('Invalid vehicle tier');
 const common={surname:b.name.trim().split(/\s+/).at(-1),phone:b.phone,tier:b.tier,smsPhone:consentPhone(b)};
 const outbound={...common,leg:'single',bookingReference:reference,from:b.from,to:b.to,pickup:bostonPickupTime(b.date,b.time),
  fareCents:b.fareCents,stops:safeStops(b.stops),details:operationalDetails(b.driverDetails),duration:null,manualType:null,group:null};
 if(service==='hourly'){
  if(!Number.isInteger(b.durationMinutes)||b.durationMinutes<30||b.durationMinutes>1440||b.durationMinutes%15!==0)throw Error('Invalid hourly duration');
  return [{...outbound,duration:b.durationMinutes,manualType:'hourly'}];
 }
 if(service==='round_trip'){
  const group=groupUuid(reference),pickup=bostonPickupTime(b.returnDate,b.returnTime);
  if(pickup<=outbound.pickup)throw Error('Invalid return pickup');
  return [{...outbound,leg:'outbound',bookingReference:reference+'-OUTBOUND',details:operationalDetails(b.driverLegs?.outbound),fareCents:null,manualType:'round_outbound',group},
   {...common,leg:'return',bookingReference:reference+'-RETURN',from:b.to,to:b.from,pickup,fareCents:null,
    stops:safeStops(b.returnStops),details:operationalDetails(b.driverLegs?.inbound),duration:null,manualType:'round_return',group}];
 }
 if(service!=='transfer')throw Error('Invalid service type');
 return [outbound];
}
async function enqueueNotice(client,reference,notice){
 await client.query(`INSERT INTO pt_booking_payment_outbox(reference,notice_type,recipient)
 VALUES($1,$2,'customer'),($1,$2,'admin') ON CONFLICT DO NOTHING`,[reference,notice]);
}
function createApprovalFulfillment({db,expectedLivemode,paymentStore}){
 if(!db||typeof db.connect!=='function'||typeof expectedLivemode!=='boolean'||!paymentStore)throw Error('Dispatch and payment store required');
 async function transaction(fn){
  const client=await db.connect();
  try{await client.query('BEGIN');const result=await fn(client);await client.query('COMMIT');return result;}
  catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
 }
 async function lockedAuthorization(client,reference){
  if(!refOK(reference))throw Error('Invalid reference');
  const q=await client.query(`SELECT a.*,r.booking_payload FROM pt_booking_payment_authorizations a
    JOIN pt_booking_payment_requests r USING(reference) WHERE a.reference=$1 AND a.stripe_livemode=$2 FOR UPDATE OF a`,[reference,expectedLivemode]);
  return q.rows[0];
 }
 async function lockedTrips(client,reference,kind){
  const f=await client.query('SELECT reference FROM pt_booking_payment_fulfillments WHERE reference=$1 FOR UPDATE',[reference]);
  const q=await client.query(`SELECT l.leg,t.id,t.status,t.arrived_at,t.driver_id FROM pt_booking_payment_dispatch_legs l
    JOIN dispatch_trips t ON t.id=l.trip_id WHERE l.reference=$1 ORDER BY l.leg FOR UPDATE OF t`,[reference]);
  if(f.rows.length&&q.rows.length!==(kind==='round_trip'?2:1)||!f.rows.length&&q.rows.length)throw Error('Fulfillment leg mismatch');
  return {confirmed:!!f.rows.length,tripState:'pending',anyLegStarted:q.rows.some(r=>r.arrived_at||!activeBeforeStart.has(r.status)&&r.status!=='completed'),
    anyLegCompleted:q.rows.some(r=>r.status==='completed'||r.status==='no_show'),trips:q.rows};
 }
 async function registerCardNotice(reference,hash){
  if(!/^[a-f0-9]{64}$/.test(hash||''))throw Error('Invalid grant');
  return transaction(async client=>{
   const a=await lockedAuthorization(client,reference);
   if(!a||!['card_registered','paid','approved_pending_payment','pending_verification','customer_action_required'].includes(a.state)||a.cancellation_requested_at)return {reference,registered:false};
   if(a.cancellation_grant_hash&&a.cancellation_grant_hash!==hash)throw Error('Cancellation grant mismatch');
   if(!a.cancellation_grant_hash){
    await client.query('UPDATE pt_booking_payment_authorizations SET cancellation_grant_hash=$3,cancellation_grant_expires_at=first_pickup_at WHERE reference=$1 AND stripe_livemode=$2',[reference,expectedLivemode,hash]);
   }
   if(a.state==='card_registered')await enqueueNotice(client,reference,'request_registered');
   return {reference,registered:true};
  });
 }
 async function fulfillPaid(reference){
  return transaction(async client=>{
   const a=await lockedAuthorization(client,reference);
   if(!a)throw Error('Unknown payment reservation');
   if(a.state!=='paid'||a.cancellation_requested_at||a.amount_received_cents!==a.amount_cents||!a.stripe_payment_intent_id||!a.approval_requested_at||!a.approved_by)return {reference,state:a.state,fulfilled:false};
   const existing=await lockedTrips(client,reference,a.booking_kind);
   if(existing.confirmed)return {reference,state:'paid',fulfilled:true,tripIds:existing.trips.map(t=>String(t.id))};
   const legs=legsFor(reference,a.booking_payload);
   if(legs[0].pickup.getTime()!==new Date(a.first_pickup_at).getTime())throw Error('Booking pickup mismatch');
   // No confirmation is issued if the agreed service time has already passed.
   if(legs[0].pickup<=new Date())throw Error('Pickup requires manual review');
   await client.query('INSERT INTO pt_booking_payment_fulfillments(reference) VALUES($1)',[reference]);
   const tripIds=[];
   for(const l of legs){
    const inserted=await client.query(`INSERT INTO dispatch_trips
      (booking_reference,passenger_surname,passenger_phone,pickup_address,destination_address,pickup_at,
       fare_cents,requested_vehicle_tier,status,arrival_sms_consent_phone,arrival_sms_consented_at,
       driver_operational_details,stops,manual_service_type,manual_duration_minutes,manual_group)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,'approved',$9,CASE WHEN $9::text IS NULL THEN NULL ELSE $10::timestamptz END,
      $11::jsonb,$12::text[],$13,$14,$15::uuid) RETURNING id`,
      [l.bookingReference,l.surname,l.phone,l.from,l.to,l.pickup,l.fareCents,l.tier,l.smsPhone,a.consent_accepted_at,
       JSON.stringify(l.details),l.stops,l.manualType,l.duration,l.group]);
    const id=inserted.rows[0].id;
    await client.query('INSERT INTO pt_booking_payment_dispatch_legs(reference,leg,trip_id) VALUES($1,$2,$3)',[reference,l.leg,id]);
    await client.query("INSERT INTO dispatch_trip_audit(trip_id,actor_role,actor_id,action) VALUES($1,'admin',$2,'created_after_verified_payment')",[id,a.approved_by]);
    tripIds.push(String(id));
   }
   await client.query("UPDATE pt_booking_payment_outbox SET delivery_state='suppressed' WHERE reference=$1 AND notice_type IN ('request_registered','payment_action_required') AND delivery_state='pending'",[reference]);
   await enqueueNotice(client,reference,'payment_confirmed');
   return {reference,state:'paid',fulfilled:true,tripIds};
  });
 }
 async function applyLockedCancellation(client,ref,trip,plan,{actor,adminId}){

   for(const row of trip.trips){
    const result=await client.query("UPDATE dispatch_trips SET status='cancelled',updated_at=NOW() WHERE id=$1 AND status=$2 RETURNING id",[row.id,row.status]);
    if(!result.rows.length)throw Error('Trip changed during cancellation');
    await client.query("INSERT INTO dispatch_trip_audit(trip_id,actor_role,actor_id,action) VALUES($1,$2,$3,$4)",[row.id,actor==='company'?'admin':'customer',actor==='company'?adminId:ref,actor==='company'?'cancelled_by_company_payment_flow':'cancelled_from_booking_link']);
   }
   // The cancellation wins before any email can be claimed for a confirmation.
   await client.query("UPDATE pt_booking_payment_outbox SET delivery_state='suppressed' WHERE reference=$1 AND notice_type IN ('payment_confirmed','request_registered','payment_action_required') AND delivery_state IN ('pending','failed')",[ref]);
   // No-charge cancellation is final only when no PaymentIntent can still settle.
   if(plan.action==='cancel_without_payment'){
    await client.query(`UPDATE pt_booking_payment_authorizations SET state='cancelled',updated_at=NOW()
     WHERE reference=$1 AND stripe_livemode=$2 AND amount_received_cents=0 AND stripe_payment_intent_id IS NULL`,[ref,expectedLivemode]);
   }
   await enqueueNotice(client,ref,'cancellation_confirmed');
 }
 async function requestCancellation(reference,token){
  return paymentStore.claimCustomerCancellation(reference,token,lockedTrips,applyLockedCancellation);
 }
 async function requestCompanyCancellation(reference,adminId){
  return paymentStore.claimCompanyCancellation(reference,adminId,lockedTrips,applyLockedCancellation);
 }
 async function previewCancellation(reference){
  return transaction(async client=>{
   const r=await lockedAuthorization(client,reference);
   if(!r)return null;
   const trip=await lockedTrips(client,reference,r.booking_kind);
   return {reference,grantHash:r.cancellation_grant_hash,grantExpiresAt:r.cancellation_grant_expires_at,grantConsumed:!!r.cancellation_grant_consumed_at,
    policyVersion:r.cancellation_policy_version,firstPickupAt:r.first_pickup_at,state:r.state,paymentState:['pending_card_setup','expired'].includes(r.state)?'unpaid':r.state,
    amountReceivedCents:r.amount_received_cents,confirmed:trip.confirmed,tripState:trip.tripState,anyLegStarted:trip.anyLegStarted,anyLegCompleted:trip.anyLegCompleted};
  });
 }
 return {fulfillPaid,requestCancellation,requestCompanyCancellation,previewCancellation,registerCardNotice};
}
module.exports={createApprovalFulfillment,legsFor,enqueueNotice};
