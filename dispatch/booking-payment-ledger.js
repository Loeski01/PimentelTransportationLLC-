'use strict';
const schema=`
CREATE TABLE IF NOT EXISTS booking_advance_payments (
 reference text PRIMARY KEY,
 mode text NOT NULL CHECK(mode IN ('one_way','hourly','round_trip')),
 amount integer NOT NULL CHECK(amount BETWEEN 50 AND 99999999),
 stripe_session text UNIQUE,
 stripe_intent text UNIQUE,
 stripe_refund text UNIQUE,
 closed_at timestamptz,
 rejected_at timestamptz,
 refund_status text CHECK(refund_status IN ('pending','succeeded','review')),
 retry_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS booking_advance_payments_reconcile
 ON booking_advance_payments(retry_at) WHERE rejected_at IS NOT NULL;
`;
const ref=v=>typeof v==='string'&&/^PT-[A-F0-9]{16}$/.test(v);
const modes=new Set(['one_way','hourly','round_trip']);
const id=(v,prefix)=>typeof v==='string'&&v.startsWith(prefix)&&/^[A-Za-z0-9_]{8,200}$/.test(v);
const validAmount=v=>Number.isSafeInteger(v)&&v>=50&&v<=99999999;
function bookingTarget(round){
 return round?{table:'pt_customer_bookings',qualifier:"AND trip_type='round_trip'",pending:'pending',extra:',version=version+1'}:
  {table:'booking_requests',qualifier:'',pending:'received',extra:''};
}
function statusSelect(enabled){
 if(!enabled)return ",NULL::text AS payment_status";
 return `,(SELECT CASE
 WHEN p.refund_status='succeeded' THEN 'refunded'
 WHEN p.refund_status='review' THEN 'refund_review'
 WHEN p.rejected_at IS NOT NULL AND p.stripe_intent IS NOT NULL THEN 'refund_pending'
 WHEN p.stripe_intent IS NOT NULL THEN 'paid'
 WHEN p.closed_at IS NOT NULL THEN 'closed'
 ELSE 'checkout_pending' END FROM booking_advance_payments p WHERE p.reference=b.reference) AS payment_status`;
}
function registerPaymentLedger(router,{db,auth,requireAdmin,roundTripProduction,wakeRefundProcessor}){
 const transaction=async(fn)=>{
  const client=await db.connect();
  try{await client.query('BEGIN');const x=await fn(client);await client.query('COMMIT');return x;}
  catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}
  finally{client.release();}
 };
 function post(path,guard,handler){router.post(path,guard,async(req,res,next)=>{
  res.set('Cache-Control','no-store');
  try{const result=await handler(req.body||{},req);if(typeof result==='number')return res.sendStatus(result);res.json(result);}
  catch(error){next(error);}
 });}
 router.get('/payments/ready',auth,async(req,res,next)=>{
  try{await db.query('SELECT reference FROM booking_advance_payments LIMIT 0');res.set('Cache-Control','no-store').json({ready:true});}
  catch(error){next(error);}
 });
 post('/payments/reserve',auth,({reference,mode,amount})=>{
  if(!ref(reference)||!modes.has(mode)||!validAmount(amount)||(mode==='round_trip'&&!roundTripProduction))return 400;
  const {table,qualifier,pending}=bookingTarget(mode==='round_trip');
  return transaction(async(client)=>{
   // Lock the booking row first, like the admin reject/transfer actions.
   const x=await client.query(`SELECT status,fare_cents,tip_cents FROM ${table} WHERE reference=$1 ${qualifier} FOR UPDATE`,[reference]);
   const b=x.rows[0];
   if(!b||b.status!==pending||b.fare_cents===null||Number(b.fare_cents)+Number(b.tip_cents)!==amount)return 409;
   const r=await client.query(`INSERT INTO booking_advance_payments(reference,mode,amount) VALUES($1,$2,$3)
    ON CONFLICT(reference) DO UPDATE SET reference=EXCLUDED.reference
    WHERE booking_advance_payments.mode=EXCLUDED.mode AND booking_advance_payments.amount=EXCLUDED.amount
    AND booking_advance_payments.rejected_at IS NULL AND booking_advance_payments.closed_at IS NULL
    AND booking_advance_payments.stripe_intent IS NULL RETURNING reference`,[reference,mode,amount]);
   return r.rowCount?{reserved:true}:409;
  });
 });
 post('/payments/attach',auth,async({reference,session})=>{
  if(!ref(reference)||!id(session,'cs_'))return 400;
  const q=await db.query(`UPDATE booking_advance_payments SET stripe_session=$2,updated_at=now()
   WHERE reference=$1 AND (stripe_session IS NULL OR stripe_session=$2) RETURNING rejected_at`,[reference,session]);
  return q.rowCount&&!q.rows[0].rejected_at?{attached:true}:409;
 });
 post('/payments/paid',auth,async({reference,mode,amount,session,intent})=>{
  if(!ref(reference)||!modes.has(mode)||!validAmount(amount)||!id(session,'cs_')||!id(intent,'pi_'))return 400;
  const q=await db.query(`UPDATE booking_advance_payments SET stripe_session=$4,stripe_intent=$5,closed_at=NULL,
   retry_at=CASE WHEN stripe_intent IS NULL THEN now() ELSE retry_at END,updated_at=now()
   WHERE reference=$1 AND mode=$2 AND amount=$3 AND (stripe_session IS NULL OR stripe_session=$4)
   AND (stripe_intent IS NULL OR stripe_intent=$5) RETURNING reference`,[reference,mode,amount,session,intent]);
  return q.rowCount?{recorded:true}:409;
 });
 post('/payments/closed',auth,async({reference,session})=>{
  if(!ref(reference)||!id(session,'cs_'))return 400;
  const q=await db.query(`UPDATE booking_advance_payments
   SET closed_at=CASE WHEN stripe_intent IS NULL THEN COALESCE(closed_at,now()) ELSE closed_at END,
       stripe_session=COALESCE(stripe_session,$2),updated_at=now()
   WHERE reference=$1 AND (stripe_session IS NULL OR stripe_session=$2) RETURNING reference`,[reference,session]);
  return q.rowCount?{recorded:true}:409;
 });
 post('/payments/claim',auth,async()=>{
  const q=await db.query(`WITH next AS (
   SELECT reference FROM booking_advance_payments WHERE rejected_at IS NOT NULL AND retry_at<=now()
    AND ((stripe_intent IS NULL AND stripe_session IS NOT NULL AND closed_at IS NULL)
        OR (stripe_intent IS NOT NULL AND (refund_status IS NULL OR refund_status='pending')))
   ORDER BY retry_at,reference LIMIT 1 FOR UPDATE SKIP LOCKED)
   UPDATE booking_advance_payments p SET retry_at=now()+interval '90 seconds'
   FROM next WHERE p.reference=next.reference RETURNING p.reference,p.amount,
    p.stripe_session AS session,p.stripe_intent AS intent,p.stripe_refund AS refund`);
  return {item:q.rows[0]??null};
 });
 post('/payments/refund-result',auth,async({reference,intent,refund,status})=>{
  if(!ref(reference)||!id(intent,'pi_')||!id(refund,'re_')||
    !['succeeded','pending','requires_action','failed','canceled'].includes(status))return 400;
  const state=['succeeded','pending'].includes(status)?status:'review';
  const q=await db.query(`UPDATE booking_advance_payments SET stripe_refund=$3,refund_status=$4,updated_at=now()
   WHERE reference=$1 AND stripe_intent=$2 AND rejected_at IS NOT NULL AND (stripe_refund IS NULL OR stripe_refund=$3)
    AND (refund_status IS DISTINCT FROM 'succeeded' OR $4='succeeded') RETURNING reference`,[reference,intent,refund,state]);
  return q.rowCount?{recorded:true}:409;
 });
 function reject(round){return async(_,req)=>{
  const reference=req.params.reference;
  if(typeof reference!=='string'||!/^PT-[A-Z0-9-]{4,64}$/.test(reference))return 400;
  const {table,qualifier,pending,extra}=bookingTarget(round);
  const result=await transaction(async(client)=>{
   const q=await client.query(`SELECT status FROM ${table} WHERE reference=$1 ${qualifier} FOR UPDATE`,[reference]);
   const current=q.rows[0]?.status;
   if(current===(round?'dispatched':'transferred')){
    const keys=round?[reference+'-OUTBOUND',reference+'-RETURN']:[reference];
    const trips=await client.query(`SELECT id,status FROM dispatch_trips
     WHERE booking_reference=ANY($1::text[]) ORDER BY id FOR UPDATE`,[keys]);
    if(trips.rowCount!==keys.length||trips.rows.some(t=>t.status!=='pending'))return 409;
    for(const trip of trips.rows){
     await client.query("UPDATE dispatch_trips SET status='rejected',updated_at=now() WHERE id=$1",[trip.id]);
     await client.query("INSERT INTO dispatch_trip_audit(trip_id,actor_role,actor_id,action) VALUES($1,'admin',$2,'rejected')",
      [trip.id,String(req.session?.userId||'admin')]);
    }
   }else if(current!==pending)return 409;
   await client.query(`UPDATE ${table} SET status='cancelled',updated_at=now() ${extra} WHERE reference=$1`,[reference]);
   const p=await client.query(`UPDATE booking_advance_payments SET rejected_at=now(),retry_at=now(),updated_at=now()
    WHERE reference=$1 RETURNING stripe_intent`,[reference]);
   return {rejected:true,refundQueued:Boolean(p.rows[0]?.stripe_intent),checkoutWasOpened:Boolean(p.rowCount)};
  });
  if(result?.checkoutWasOpened&&wakeRefundProcessor)void wakeRefundProcessor();
  return result;
 };}
 post('/:reference/reject',requireAdmin,reject(false));
 if(roundTripProduction)post('/round-trip/:reference/reject',requireAdmin,reject(true));
}
module.exports={schema,statusSelect,registerPaymentLedger};
