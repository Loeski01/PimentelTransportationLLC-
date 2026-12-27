'use strict';
const {createHash,timingSafeEqual}=require('node:crypto');
const {stable,bostonPickupTime,canonicalTerms}=require('../booking/approval-payment-holding');
const {CONSENT_VERSION}=require('../booking/approval-payment-gateway');
const {POLICY_VERSION}=require('../booking/approval-cancellation');
const {paidEmailIdempotencyKey}=require('../booking/paid-email');
const refOK=r=>typeof r==='string'&&/^PT-Q-[A-F0-9]{24}$/.test(r);
const hashOK=h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h);
function validateManual(c){
 if(c?.service!=='transfer'||!c.booking||!c.manualTerms)throw Error('Invalid manual quote');
 const b=c.booking,{tipPercent,tipCents,seatFeeCents}=c.manualTerms;
 if(b.fareCents!==undefined||b.tipCents!==undefined||!Number.isSafeInteger(seatFeeCents)||seatFeeCents<0||seatFeeCents>10000||
   ![0,10,15,20].includes(tipPercent)||!Number.isSafeInteger(tipCents)||tipCents<0||tipCents>100000||tipPercent&&tipCents)throw Error('Invalid manual quote terms');
 // Reuse exact canonical validation with a dummy fare that is never persisted or charged.
 canonicalTerms({reference:'PT-A-'+'0'.repeat(24),canonical:{service:'transfer',booking:{...b,fareCents:1,tipCents:0}},amountCents:1,currency:'usd',consentVersion:CONSENT_VERSION,policyVersion:POLICY_VERSION});
 return bostonPickupTime(b.date,b.time);
}
function price(c,base){
 if(!Number.isSafeInteger(base)||base<1||base>10000000)throw Error('Invalid manually quoted fare');
 const fare=base+c.manualTerms.seatFeeCents,tip=c.manualTerms.tipPercent?Math.round(fare*c.manualTerms.tipPercent/100):c.manualTerms.tipCents;
 if(fare+tip>10000000)throw Error('Invalid total');
 return {fareCents:fare,tipCents:tip,totalCents:fare+tip};
}
function createManualQuoteStore({db,expectedLivemode,holding}){
 if(!db||typeof db.connect!=='function'||typeof expectedLivemode!=='boolean'||!holding)throw Error('Explicit mode required');
 async function tx(fn){const c=await db.connect();try{await c.query('BEGIN');const r=await fn(c);await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release()}}
 const args=ref=>{if(!refOK(ref))throw Error('Invalid quote reference');return [ref,expectedLivemode]};
 async function locked(c,ref){return (await c.query('SELECT * FROM pt_manual_payment_quotes WHERE reference=$1 AND stripe_livemode=$2 FOR UPDATE',args(ref))).rows[0]}
 async function register(ref,canonical){
  const pickup=validateManual(canonical),payload=stable(canonical),digest=createHash('sha256').update(payload).digest('hex');
  if(Buffer.byteLength(payload)>32768||pickup<=new Date())throw Error('Invalid pickup or payload');
  return tx(async c=>{
   await c.query(`INSERT INTO pt_manual_payment_quotes(reference,stripe_livemode,canonical_digest,booking_payload,first_pickup_at)
    VALUES($1,$2,$3,$4::jsonb,$5) ON CONFLICT DO NOTHING`,[...args(ref),digest,payload,pickup]);
   const r=await locked(c,ref);if(!r||r.canonical_digest!==digest)throw Error('Quote details differ');
   await c.query("INSERT INTO pt_manual_payment_quote_outbox(reference,notice,recipient) VALUES($1,'request','admin'),($1,'request','customer') ON CONFLICT DO NOTHING",[ref]);
   return {reference:ref,status:r.status};
  });
 }
 async function issue(ref,baseFareCents,adminId,grantHash){
  if(!hashOK(grantHash)||typeof adminId!=='string'||!adminId||adminId.length>100)throw Error('Authenticated administrator required');
  return tx(async c=>{
   const r=await locked(c,ref);if(!r)throw Error('Unknown quote');
   const p=price(r.booking_payload,baseFareCents);
   if(r.status==='quoted'&&r.base_fare_cents===baseFareCents&&r.grant_hash===grantHash)return {reference:ref,status:'quoted',...p};
   if(r.status!=='pending_quote'||new Date(r.first_pickup_at)<=new Date())throw Error('Quote cannot be changed');
   await c.query(`UPDATE pt_manual_payment_quotes SET status='quoted',base_fare_cents=$3,total_cents=$4,
   quoted_by=$5,quoted_at=NOW(),grant_hash=$6,grant_expires_at=LEAST(first_pickup_at,NOW()+INTERVAL '7 days') WHERE reference=$1 AND stripe_livemode=$2`,[...args(ref),baseFareCents,p.totalCents,adminId,grantHash]);
   await c.query("INSERT INTO pt_manual_payment_quote_outbox(reference,notice,recipient) VALUES($1,'quote','customer') ON CONFLICT DO NOTHING",[ref]);
   return {reference:ref,status:'quoted',...p};
  });
 }
 function verified(r,hash){
  return r&&hashOK(hash)&&hashOK(r.grant_hash)&&timingSafeEqual(Buffer.from(hash,'hex'),Buffer.from(r.grant_hash,'hex'))&&['quoted','converted'].includes(r.status)&&new Date(r.grant_expires_at)>new Date();
 }
 async function preview(ref,hash){
  return tx(async c=>{
   const r=await locked(c,ref);if(!verified(r,hash))return null;
   const b=r.booking_payload.booking,p=price(r.booking_payload,r.base_fare_cents);
   return {reference:ref,status:r.status,from:b.from,to:b.to,date:b.date,time:b.time,...p};
  });
 }
 async function accept(ref,hash,amountCents,paymentReference){
  return tx(async c=>{
   const r=await locked(c,ref);if(!verified(r,hash))return null;
   const p=price(r.booking_payload,r.base_fare_cents);
   if(amountCents!==p.totalCents||r.total_cents!==amountCents)throw Error('Exact quote consent required');
   if(r.status==='converted'&&r.payment_reference!==paymentReference)throw Error('Converted reference mismatch');
   const canonical={service:'transfer',booking:{...r.booking_payload.booking,fareCents:p.fareCents,tipCents:p.tipCents}};
   const row=await holding.registerInTransaction(c,{reference:paymentReference,canonical,amountCents,currency:'usd',consentVersion:CONSENT_VERSION,policyVersion:POLICY_VERSION});
   await c.query("UPDATE pt_manual_payment_quotes SET status='converted',payment_reference=$3 WHERE reference=$1 AND stripe_livemode=$2",[...args(ref),paymentReference]);
   return {reference:ref,paymentReference:row.reference,state:row.state};
  });
 }
 async function claim(ref,notice,recipient){
  if(!['request','quote'].includes(notice)||!['admin','customer'].includes(recipient))throw Error('Invalid notice');
  return tx(async c=>{
   const r=await locked(c,ref);if(!r||notice==='quote'&&r.status!=='quoted'||notice==='request'&&!['pending_quote','quoted'].includes(r.status))return null;
   const q=await c.query("UPDATE pt_manual_payment_quote_outbox SET state='sending' WHERE reference=$1 AND notice=$2 AND recipient=$3 AND state='pending' RETURNING reference",[ref,notice,recipient]);
   if(!q.rows.length)return null;
   const b=r.booking_payload.booking;
   return {reference:ref,notice,recipient,booking:{name:b.name,email:b.email,from:b.from,to:b.to,date:b.date,time:b.time},totalCents:r.total_cents,idempotencyKey:paidEmailIdempotencyKey(ref+'-'+notice,recipient)};
  });
 }
 async function complete(ref,notice,recipient,outcome){
  if(!['sent','unknown'].includes(outcome)||!['request','quote'].includes(notice)||!['admin','customer'].includes(recipient))throw Error('Invalid notice');
  return Boolean((await db.query(`UPDATE pt_manual_payment_quote_outbox o SET state=$4 FROM pt_manual_payment_quotes q
   WHERE o.reference=$1 AND o.notice=$2 AND o.recipient=$3 AND o.state='sending' AND q.reference=o.reference AND q.stripe_livemode=$5 RETURNING o.reference`,[ref,notice,recipient,outcome,expectedLivemode])).rows.length);
 }
 async function listPending(){
  const q=await db.query(`SELECT o.reference,o.notice,o.recipient FROM pt_manual_payment_quote_outbox o JOIN pt_manual_payment_quotes q USING(reference)
   WHERE q.stripe_livemode=$1 AND o.state='pending' AND ((o.notice='request' AND q.status IN ('pending_quote','quoted')) OR (o.notice='quote' AND q.status='quoted'))
   ORDER BY q.created_at LIMIT 12`,[expectedLivemode]);
  return q.rows;
 }
 return {register,issue,preview,accept,claim,complete,listPending};
}
module.exports={createManualQuoteStore,validateManual,price};
