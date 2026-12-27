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
 return {claim,complete};
}
module.exports={createApprovalOutbox};
