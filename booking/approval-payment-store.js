'use strict';
const {CONSENT_VERSION}=require('./approval-payment-gateway');
const {POLICY_VERSION,verifyCancellationGrant,cancellationDecision}=require('./approval-cancellation');
const instant=v=>v instanceof Date?v.getTime():Date.parse(v);
const validRef=s=>typeof s==='string'&&/^PT-[A-Z0-9-]{8,64}$/.test(s);
function fail(message){throw Error(message)}
const idOK=(id,prefix)=>typeof id==='string'&&new RegExp('^'+prefix+'_[A-Za-z0-9_]{4,200}$').test(id);
function rowRecord(r){
 return r&&{reference:r.reference,bookingKind:r.booking_kind,amountCents:r.amount_cents,currency:r.currency,
  consentAccepted:Boolean(r.consent_accepted_at),consentVersion:r.consent_version,policyVersion:r.cancellation_policy_version,
  firstPickupAt:r.first_pickup_at,expectedLivemode:r.stripe_livemode,state:r.state,
  customerId:r.stripe_customer_id,sessionId:r.stripe_checkout_session_id,setupIntentId:r.stripe_setup_intent_id,
  paymentMethodId:r.stripe_payment_method_id,paymentIntentId:r.stripe_payment_intent_id,
  approvedAt:r.approval_requested_at,approvedBy:r.approved_by,intentCreationUncertain:Boolean(r.intent_creation_claimed_at&&!r.stripe_payment_intent_id),
  confirmationClaimedAt:r.confirmation_claimed_at,recoveryAuthorizedAt:r.recovery_authorized_at,amountReceivedCents:r.amount_received_cents,
  cancellationRequestedAt:r.cancellation_requested_at,refundDueCents:r.refund_due_cents,refundId:r.stripe_refund_id,refundClaimedAt:r.refund_claimed_at};
}
function createApprovalPaymentStore({db,expectedLivemode}){
 if(!db||typeof db.query!=='function'||typeof db.connect!=='function'||typeof expectedLivemode!=='boolean')fail('Database and explicit Stripe mode required');
 const args=reference=>{if(!validRef(reference))fail('Invalid reference');return [reference,expectedLivemode];};
 async function load(reference,client=db,lock=false){
  const q=await client.query('SELECT * FROM pt_booking_payment_authorizations WHERE reference=$1 AND stripe_livemode=$2'+(lock?' FOR UPDATE':''),args(reference));
  return rowRecord(q.rows[0]);
 }
 const update=async(reference,sql,values=[])=>rowRecord((await db.query(sql+' RETURNING *',[...args(reference),...values])).rows[0]);
 async function register({reference,bookingKind,amountCents,consentVersion,consentAcceptedAt,policyVersion,firstPickupAt}){
  args(reference);
  if(!['transfer','hourly','round_trip'].includes(bookingKind)||!Number.isSafeInteger(amountCents)||amountCents<1||amountCents>10000000||
   consentVersion!==CONSENT_VERSION||policyVersion!==POLICY_VERSION||!Number.isFinite(instant(consentAcceptedAt))||!Number.isFinite(instant(firstPickupAt)))fail('Invalid immutable terms');
  // Called only by the authenticated booking service after a canonical booking
  // record is stored and totals verified; DB registration is idempotent.
  await db.query(`INSERT INTO pt_booking_payment_authorizations(reference,stripe_livemode,booking_kind,amount_cents,currency,
  consent_version,consent_accepted_at,cancellation_policy_version,first_pickup_at)
  VALUES($1,$2,$3,$4,'usd',$5,$6,$7,$8) ON CONFLICT(reference) DO NOTHING`,
  [...args(reference),bookingKind,amountCents,consentVersion,consentAcceptedAt,policyVersion,firstPickupAt]);
  const r=await load(reference);
  if(!r||r.bookingKind!==bookingKind||r.amountCents!==amountCents||r.consentVersion!==consentVersion||r.policyVersion!==policyVersion||
   instant(r.firstPickupAt)!==instant(firstPickupAt))fail('Existing payment terms differ; no mutation');
  return r;
 }
 async function bindSetup(reference,{customerId,sessionId}){
  if(!idOK(customerId,'cus')||!idOK(sessionId,'cs'))fail('Invalid setup identifiers');
  return update(reference,`UPDATE pt_booking_payment_authorizations SET stripe_customer_id=$3,stripe_checkout_session_id=$4,updated_at=NOW()
    WHERE reference=$1 AND stripe_livemode=$2 AND state='pending_card_setup' AND cancellation_requested_at IS NULL
    AND (stripe_customer_id IS NULL OR stripe_customer_id=$3) AND (stripe_checkout_session_id IS NULL OR stripe_checkout_session_id=$4)`,[customerId,sessionId]);
 }
 async function expireSetup(reference,sessionId){
  if(!idOK(sessionId,'cs'))fail('Invalid checkout session');
  return update(reference,`UPDATE pt_booking_payment_authorizations SET state='expired',updated_at=NOW()
   WHERE reference=$1 AND stripe_livemode=$2 AND state='pending_card_setup'
   AND stripe_checkout_session_id=$3 AND stripe_setup_intent_id IS NULL AND approval_requested_at IS NULL`,[sessionId]);
 }
 async function registerCard(reference,{customerId,sessionId,setupIntentId,paymentMethodId}){
  if(!idOK(customerId,'cus')||!idOK(sessionId,'cs')||!idOK(setupIntentId,'seti')||!idOK(paymentMethodId,'pm'))fail('Invalid setup evidence');
  return update(reference,`UPDATE pt_booking_payment_authorizations SET stripe_setup_intent_id=$5,stripe_payment_method_id=$6,state='card_registered',updated_at=NOW()
    WHERE reference=$1 AND stripe_livemode=$2 AND stripe_customer_id=$3 AND stripe_checkout_session_id=$4
    AND state='pending_card_setup' AND cancellation_requested_at IS NULL`,[customerId,sessionId,setupIntentId,paymentMethodId]);
 }
 async function approve(reference,adminId){
  if(typeof adminId!=='string'||!adminId||adminId.length>100)fail('Authenticated admin required');
  // Exactly one call wins. This is payment approval, NOT dispatch approval.
  return update(reference,`UPDATE pt_booking_payment_authorizations SET state='approved_pending_payment',approval_requested_at=NOW(),approved_by=$3,updated_at=NOW()
    WHERE reference=$1 AND stripe_livemode=$2 AND state='card_registered' AND cancellation_requested_at IS NULL`,[adminId]);
 }
 async function claimIntentCreation(reference){
  const claimed=await update(reference,`UPDATE pt_booking_payment_authorizations SET intent_creation_claimed_at=NOW(),updated_at=NOW()
    WHERE reference=$1 AND stripe_livemode=$2 AND state='approved_pending_payment' AND cancellation_requested_at IS NULL AND approval_requested_at IS NOT NULL
    AND stripe_payment_intent_id IS NULL AND intent_creation_claimed_at IS NULL`);
  return claimed?{...claimed,intentCreationUncertain:false}:null;
 }
 async function storeIntent(reference,paymentIntentId){
  if(!idOK(paymentIntentId,'pi'))fail('Invalid intent');
  // Persist even if cancellation arrived during creation; later confirm
  // guard will refuse to charge a cancellation-requested booking.
  return update(reference,`UPDATE pt_booking_payment_authorizations SET stripe_payment_intent_id=$3,updated_at=NOW()
    WHERE reference=$1 AND stripe_livemode=$2 AND approval_requested_at IS NOT NULL AND intent_creation_claimed_at IS NOT NULL
    AND (stripe_payment_intent_id IS NULL OR stripe_payment_intent_id=$3)`,[paymentIntentId]);
 }
 async function claimConfirmation(reference,paymentIntentId){
  if(!idOK(paymentIntentId,'pi'))fail('Invalid intent');
  return update(reference,`UPDATE pt_booking_payment_authorizations SET confirmation_claimed_at=NOW(),state='pending_verification',updated_at=NOW()
    WHERE reference=$1 AND stripe_livemode=$2 AND stripe_payment_intent_id=$3 AND state='approved_pending_payment'
    AND approval_requested_at IS NOT NULL AND confirmation_claimed_at IS NULL AND cancellation_requested_at IS NULL`,[paymentIntentId]);
 }
 async function claimRecovery(reference,paymentIntentId){
  if(!idOK(paymentIntentId,'pi'))fail('Invalid recovery intent');
  return update(reference,`UPDATE pt_booking_payment_authorizations SET recovery_authorized_at=COALESCE(recovery_authorized_at,NOW()),updated_at=NOW()
   WHERE reference=$1 AND stripe_livemode=$2 AND stripe_payment_intent_id=$3 AND state='customer_action_required'
   AND approval_requested_at IS NOT NULL AND confirmation_claimed_at IS NOT NULL AND cancellation_requested_at IS NULL
   AND first_pickup_at>NOW() AND amount_received_cents=0`,[paymentIntentId]);
 }
 async function recordVerifiedPayment(reference,{paymentIntentId,amountReceivedCents}){
  if(!idOK(paymentIntentId,'pi')||!Number.isSafeInteger(amountReceivedCents)||amountReceivedCents<=0)fail('Invalid verified payment');
  // Stripe evidence is independently checked by the gateway. A pending
  // cancellation wins over granting the ride, even if payment succeeded.
  return update(reference,`UPDATE pt_booking_payment_authorizations SET amount_received_cents=$4,
   state=CASE WHEN cancellation_requested_at IS NULL THEN 'paid' ELSE 'cancellation_pending' END,
   refund_due_cents=CASE WHEN cancellation_requested_at IS NOT NULL AND cancellation_refund_percent IS NOT NULL THEN round(($4::numeric*cancellation_refund_percent)/100)::integer ELSE refund_due_cents END,updated_at=NOW()
   WHERE reference=$1 AND stripe_livemode=$2 AND stripe_payment_intent_id=$3 AND amount_cents=$4 AND approval_requested_at IS NOT NULL
   AND confirmation_claimed_at IS NOT NULL AND state IN ('pending_verification','customer_action_required','approved_pending_payment','cancellation_pending')`,
   [paymentIntentId,amountReceivedCents]);
 }
 async function recordNonPaid(reference,{paymentIntentId,state}){
  if(!idOK(paymentIntentId,'pi')||!['pending_verification','customer_action_required'].includes(state))fail('Invalid payment state');
  const q=await db.query(`WITH updated AS (
    UPDATE pt_booking_payment_authorizations SET state=$4,updated_at=NOW()
    WHERE reference=$1 AND stripe_livemode=$2 AND stripe_payment_intent_id=$3 AND state IN ('approved_pending_payment','pending_verification','customer_action_required')
    AND cancellation_requested_at IS NULL AND amount_received_cents=0 RETURNING *
   ), notices AS (
    INSERT INTO pt_booking_payment_outbox(reference,notice_type,recipient)
    SELECT u.reference,'payment_action_required',r.recipient FROM updated u CROSS JOIN (VALUES ('customer'),('admin')) r(recipient)
    WHERE u.state='customer_action_required' ON CONFLICT DO NOTHING
   ) SELECT * FROM updated`,[...args(reference),paymentIntentId,state]);
  return rowRecord(q.rows[0]);
 }
 async function storeCancellationGrant(reference,{hash,expiresAt}){
  if(!/^[a-f0-9]{64}$/.test(hash||'')||!Number.isFinite(instant(expiresAt)))fail('Invalid cancellation grant');
  return update(reference,`UPDATE pt_booking_payment_authorizations SET cancellation_grant_hash=$3,cancellation_grant_expires_at=$4,updated_at=NOW()
   WHERE reference=$1 AND stripe_livemode=$2 AND cancellation_grant_consumed_at IS NULL AND cancellation_requested_at IS NULL
   AND (cancellation_grant_hash IS NULL OR cancellation_grant_hash=$3)`,[hash,expiresAt]);
 }
 // Caller supplies a LOCKED trip-status reader that reads all relevant legs
 // in the same transaction. No cancellation based on a cached UI card.
 async function claimCustomerCancellation(reference,token,readLockedTripState,applyLockedCancellation){
  return claimCancellation(reference,{actor:'customer',token},readLockedTripState,applyLockedCancellation);
 }
 async function claimCompanyCancellation(reference,adminId,readLockedTripState,applyLockedCancellation){
  if(typeof adminId!=='string'||!adminId||adminId.length>100)fail('Authenticated administrator required');
  return claimCancellation(reference,{actor:'company',adminId},readLockedTripState,applyLockedCancellation);
 }
 async function claimCancellation(reference,{actor,token,adminId},readLockedTripState,applyLockedCancellation){
  if(typeof readLockedTripState!=='function')fail('Locked booking status reader required');
  const client=await db.connect();
  try{
   await client.query('BEGIN');
   const q=await client.query('SELECT *, NOW() AS cancellation_now FROM pt_booking_payment_authorizations WHERE reference=$1 AND stripe_livemode=$2 FOR UPDATE',args(reference));
   const r=q.rows[0];
   if(!r){await client.query('ROLLBACK');return {action:'invalid_grant'};}
   if(actor==='customer'&&(!verifyCancellationGrant({reference,token,hash:r.cancellation_grant_hash})||
    r.cancellation_grant_consumed_at||!Number.isFinite(instant(r.cancellation_grant_expires_at))||instant(r.cancellation_grant_expires_at)<=instant(r.cancellation_now))){
    await client.query('ROLLBACK');return {action:'invalid_grant'};
   }
   if(r.cancellation_requested_at){await client.query('ROLLBACK');return {action:'existing_cancellation'};}
   const trip=await readLockedTripState(client,reference,r.booking_kind);
   const state=r.state==='pending_card_setup'||r.state==='expired'?'unpaid':r.state;
   let plan=cancellationDecision({policyVersion:r.cancellation_policy_version,firstPickupAt:r.first_pickup_at,
     state:r.state,paymentState:state,amountReceivedCents:r.amount_received_cents,
     confirmed:trip.confirmed,tripState:trip.tripState,anyLegStarted:trip.anyLegStarted,anyLegCompleted:trip.anyLegCompleted},
     {now:r.cancellation_now,actor});
   if(plan.action==='cancel_without_payment'&&r.stripe_payment_intent_id)plan={action:'cancel_and_reconcile',reason:'payment_intent_requires_cancellation'};
   if(plan.action==='manual_review'||plan.action==='existing_cancellation'){
    await client.query('ROLLBACK');return plan;
   }
   // Cancel intent verification may still be running; don't promise a refund
   // amount until actual processor status is reconciled.
   const refundPercent=actor==='company'||!trip.confirmed||instant(r.first_pickup_at)-instant(r.cancellation_now)>=86400000?100:50;
   await client.query(`UPDATE pt_booking_payment_authorizations SET cancellation_requested_at=NOW(),cancellation_actor=$6,cancellation_admin_id=$7,
    cancellation_grant_consumed_at=NOW(),state='cancellation_pending',refund_due_cents=$3,
    cancellation_confirmed_at_request=$4,cancellation_refund_percent=$5,updated_at=NOW()
    WHERE reference=$1 AND stripe_livemode=$2`,[...args(reference),plan.refundCents??null,trip.confirmed===true,refundPercent,actor,adminId??null]);
   if(applyLockedCancellation)await applyLockedCancellation(client,reference,trip,plan,{actor,adminId});
   await client.query('COMMIT');return plan;
  }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
 }
 async function recordVerifiedCancellation(reference,paymentIntentId){
  if(!idOK(paymentIntentId,'pi'))fail('Invalid cancelled intent');
  return update(reference,`UPDATE pt_booking_payment_authorizations SET state='cancelled',refund_due_cents=0,updated_at=NOW()
   WHERE reference=$1 AND stripe_livemode=$2 AND stripe_payment_intent_id=$3 AND state='cancellation_pending'
   AND cancellation_requested_at IS NOT NULL AND amount_received_cents=0`,[paymentIntentId]);
 }
 async function claimRefund(reference){
  return update(reference,`UPDATE pt_booking_payment_authorizations SET refund_claimed_at=NOW(),state='refund_pending',updated_at=NOW()
   WHERE reference=$1 AND stripe_livemode=$2 AND state='cancellation_pending' AND cancellation_requested_at IS NOT NULL
   AND stripe_payment_intent_id IS NOT NULL AND amount_received_cents=amount_cents AND refund_due_cents>0
   AND stripe_refund_id IS NULL AND refund_claimed_at IS NULL`);
 }
 async function recordVerifiedRefund(reference,{refundId,amountRefundedCents,status}){
  if(!idOK(refundId,'re')||!Number.isSafeInteger(amountRefundedCents)||amountRefundedCents<1||!['pending','succeeded'].includes(status))fail('Invalid refund evidence');
  const q=await db.query(`WITH updated AS (
   UPDATE pt_booking_payment_authorizations SET stripe_refund_id=$3,
   amount_refunded_cents=CASE WHEN $5='succeeded' THEN $4 ELSE 0 END,
   state=CASE WHEN $5='succeeded' AND $4=amount_received_cents THEN 'refunded'
              WHEN $5='succeeded' THEN 'partially_refunded' ELSE 'refund_pending' END,updated_at=NOW()
   WHERE reference=$1 AND stripe_livemode=$2 AND state='refund_pending' AND refund_claimed_at IS NOT NULL
   AND refund_due_cents=$4 AND (stripe_refund_id IS NULL OR stripe_refund_id=$3) RETURNING *
   ), notices AS (
    INSERT INTO pt_booking_payment_outbox(reference,notice_type,recipient)
    SELECT u.reference,'refund_confirmed',r.recipient FROM updated u CROSS JOIN (VALUES ('customer'),('admin')) r(recipient)
    WHERE u.state IN ('refunded','partially_refunded') ON CONFLICT DO NOTHING
   ) SELECT * FROM updated`,[...args(reference),refundId,amountRefundedCents,status]);
  return rowRecord(q.rows[0]);
 }
 return {load,register,bindSetup,expireSetup,registerCard,approve,claimIntentCreation,storeIntent,claimConfirmation,claimRecovery,recordVerifiedPayment,recordNonPaid,storeCancellationGrant,claimCustomerCancellation,claimCompanyCancellation,recordVerifiedCancellation,claimRefund,recordVerifiedRefund};
}
module.exports={createApprovalPaymentStore,rowRecord};
