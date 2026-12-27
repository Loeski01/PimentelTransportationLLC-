'use strict';
const {paidEmailIdempotencyKey}=require('../booking/paid-email');
const refOK=v=>typeof v==='string'&&/^PT-A-[A-F0-9]{24}$/.test(v);
const notices=['request_registered','payment_confirmed','payment_action_required','cancellation_confirmed','refund_confirmed'];
const recipients=['customer','admin'];
function createApprovalOutbox({db,expectedLivemode}){
 if(!db||typeof db.connect!=='function'||typeof expectedLivemode!=='boolean')throw Error('Explicit dispatch database required');
 const validate=(ref,notice,recipient)=>{if(!refOK(ref)||!notices.includes(notice)||!recipients.includes(recipient))throw Error('Invalid notice identity')};
 async function claim(reference,notice,recipient){
  validate(reference,notice,recipient);
  const client=await db.connect();
  try{
   await client.query('BEGIN');
   const r=(await client.query(`SELECT a.*,r.booking_payload,
    EXISTS(SELECT 1 FROM pt_booking_payment_fulfillments f WHERE f.reference=a.reference) AS fulfilled
    FROM pt_booking_payment_authorizations a JOIN pt_booking_payment_requests r USING(reference)
    WHERE a.reference=$1 AND a.stripe_livemode=$2 FOR UPDATE OF a`,[reference,expectedLivemode])).rows[0];
   if(!r){await client.query('ROLLBACK');return null;}
   const allowed=notice==='request_registered'?r.state==='card_registered'&&!r.cancellation_requested_at&&r.cancellation_grant_hash:
    notice==='payment_confirmed'?r.state==='paid'&&r.fulfilled&&!r.cancellation_requested_at&&r.cancellation_grant_hash:
    notice==='payment_action_required'?r.state==='customer_action_required'&&!r.cancellation_requested_at:
    notice==='cancellation_confirmed'?!!r.cancellation_requested_at:
    notice==='refund_confirmed'?['refunded','partially_refunded'].includes(r.state):false;
   if(!allowed){await client.query('ROLLBACK');return null;}
   const q=await client.query(`UPDATE pt_booking_payment_outbox SET delivery_state='sending',claimed_at=NOW()
     WHERE reference=$1 AND notice_type=$2 AND recipient=$3 AND delivery_state='pending' RETURNING claimed_at`,[reference,notice,recipient]);
   if(!q.rows.length){await client.query('ROLLBACK');return null;}
   await client.query('COMMIT');
   // Trusted server-to-server sender only. Never serialize this object to browser/admin inbox.
   const b=r.booking_payload.booking;
   return {reference,notice,recipient,idempotencyKey:paidEmailIdempotencyKey(reference+'-'+notice,recipient),
    booking:{name:b.name,email:b.email,from:b.from,to:b.to,date:b.date,time:b.time,returnDate:b.returnDate,returnTime:b.returnTime},
    amountCents:r.amount_cents,amountReceivedCents:r.amount_received_cents,refundDueCents:r.refund_due_cents,amountRefundedCents:r.amount_refunded_cents,state:r.state,fulfilled:r.fulfilled};
  }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
 }
 async function complete(reference,notice,recipient,outcome){
  validate(reference,notice,recipient);
  if(!['sent','unknown','failed'].includes(outcome))throw Error('Invalid delivery outcome');
  // A failed or uncertain transmission is NOT automatically retried; inspect provider before resetting.
  const r=await db.query(`UPDATE pt_booking_payment_outbox o SET delivery_state=$4,completed_at=NOW()
    FROM pt_booking_payment_authorizations a WHERE o.reference=$1 AND o.notice_type=$2 AND o.recipient=$3
    AND o.delivery_state='sending' AND a.reference=o.reference AND a.stripe_livemode=$5 RETURNING o.reference`,
    [reference,notice,recipient,outcome,expectedLivemode]);
  return !!r.rows.length;
 }
 async function claimReconcileBatch(){
  const q=await db.query(`WITH selected AS (
    SELECT a.reference FROM pt_booking_payment_authorizations a
    WHERE a.stripe_livemode=$1 AND (a.last_reconcile_at IS NULL OR a.last_reconcile_at<NOW()-INTERVAL '3 minutes')
    AND ((a.state='pending_card_setup' AND a.stripe_checkout_session_id IS NOT NULL)
      OR (a.state='card_registered' AND a.cancellation_grant_hash IS NULL)
      OR a.state IN ('approved_pending_payment','pending_verification','customer_action_required','cancellation_pending','refund_pending')
      OR (a.state='paid' AND NOT EXISTS(SELECT 1 FROM pt_booking_payment_fulfillments f WHERE f.reference=a.reference))
      OR EXISTS(SELECT 1 FROM pt_booking_payment_outbox o WHERE o.reference=a.reference AND o.delivery_state='pending'))
    ORDER BY a.last_reconcile_at NULLS FIRST,a.updated_at LIMIT 12 FOR UPDATE SKIP LOCKED
   ), updated AS (UPDATE pt_booking_payment_authorizations a SET last_reconcile_at=NOW()
    FROM selected WHERE a.reference=selected.reference RETURNING a.reference)
   SELECT reference FROM updated`,[expectedLivemode]);
  return q.rows.map(r=>r.reference);
 }
 return {claim,complete,claimReconcileBatch};
}
module.exports={createApprovalOutbox};
