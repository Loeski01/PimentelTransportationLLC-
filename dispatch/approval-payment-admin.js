'use strict';
const HOSTS={true:'pimenteltransportationllc.onrender.com',false:'pimentel-stripe-sandbox-preflight.onrender.com'};
const refOK=v=>typeof v==='string'&&/^PT-A-[A-F0-9]{24}$/.test(v);
const states=new Set(['card_registered','approved_pending_payment','pending_verification','customer_action_required','paid','cancelled','cancellation_pending','refund_pending','refunded','partially_refunded','expired']);
// Fixed booking service; browser cannot specify a host, amount, or admin ID.
function createApprovalChargeClient({expectedLivemode,base,secret,fetchImpl=fetch}){
 if(typeof expectedLivemode!=='boolean'||typeof secret!=='string'||Buffer.byteLength(secret)<32)throw Error('Dedicated approval charge configuration required');
 const u=new URL(base);
 if(u.protocol!=='https:'||u.hostname!==HOSTS[String(expectedLivemode)]||u.port||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error('Wrong booking server for Stripe mode');
 return async(reference,adminId,operation='approve')=>{
  if(!['approve','cancel-company'].includes(operation)||!refOK(reference)||typeof adminId!=='string'||!adminId||adminId.length>100)throw Error('Invalid approval action');
  const r=await fetchImpl(new URL('/api/internal/approval-payment/'+reference+'/'+operation,u),{
   method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),
   headers:{'Content-Type':'application/json','X-Booking-Service-Key':secret},body:JSON.stringify({adminId})
  });
  if(!r.ok)throw Error('Payment outcome uncertain; refresh before further action');
  const out=await r.json();
  if(out.reference!==reference)throw Error('Invalid booking acknowledgement');
  if(operation==='cancel-company'){
   if(!['cancel_without_payment','cancel_and_refund','cancel_and_reconcile','manual_review','existing_cancellation','invalid_grant'].includes(out.action))throw Error('Invalid cancellation acknowledgement');
   return {reference,action:out.action,refundCents:Number.isSafeInteger(out.refundCents)?out.refundCents:null};
  }
  if(!states.has(out.state))throw Error('Invalid approval acknowledgement');
  return {reference,state:out.state};
 };
}
function registerApprovalAdminRoutes({app,db,requireAdmin,expectedLivemode,charge,cancelCompany,enabled=false}){
 if(!enabled)return;
 if(typeof expectedLivemode!=='boolean'||!db||typeof db.query!=='function'||typeof requireAdmin!=='function'||typeof charge!=='function')throw Error('Dedicated admin payment dependencies required');
 app.get('/approval-payment-admin/inbox',requireAdmin,async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  try{
   const q=await db.query(`SELECT a.reference,a.booking_kind,a.amount_cents,a.state,
    EXISTS(SELECT 1 FROM pt_booking_payment_fulfillments f WHERE f.reference=a.reference) AS fulfilled,
    r.booking_payload->'booking'->>'name' AS passenger_name,
    r.booking_payload->'booking'->>'from' AS pickup_address,
    r.booking_payload->'booking'->>'to' AS destination_address,
    r.booking_payload->'booking'->>'date' AS pickup_date,
    r.booking_payload->'booking'->>'time' AS pickup_time,
    r.booking_payload->'booking'->>'returnDate' AS return_date,
    r.booking_payload->'booking'->>'returnTime' AS return_time,
    r.booking_payload->'booking'->>'tier' AS tier,
    r.booking_payload->'booking'->>'passengers' AS passengers
    FROM pt_booking_payment_authorizations a JOIN pt_booking_payment_requests r USING(reference)
    WHERE a.stripe_livemode=$1 AND a.state<>'pending_card_setup' ORDER BY r.created_at DESC LIMIT 100`,[expectedLivemode]);
   return res.json({bookings:q.rows});
  }catch{return res.sendStatus(503);}
 });
 app.post('/approval-payment-admin/:reference/approve',requireAdmin,async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  // Explicit same-origin user action. No approval via navigation, link scanner,
  // driver or caller-supplied actor; reject cross-site and absent Origin.
  let origin;try{origin=new URL(req.get('origin'));}catch{return res.sendStatus(403);}
  if(!['https:','http:'].includes(origin.protocol)||origin.host!==req.get('host')||req.get('sec-fetch-site')==='cross-site')return res.sendStatus(403);
  const reference=req.params.reference,adminId=String(req.session?.userId??'');
  if(!refOK(reference)||!adminId||req.body?.confirmCharge!==true||Object.keys(req.body).length!==1)return res.sendStatus(400);
  try{
   const row=(await db.query(`SELECT a.state FROM pt_booking_payment_authorizations a JOIN pt_booking_payment_requests r USING(reference)
    WHERE a.reference=$1 AND a.stripe_livemode=$2`,[reference,expectedLivemode])).rows[0];
   if(!row)return res.sendStatus(404);
   // Only card_registered initiates approval. An unresolved already-approved
   // state may invoke reconciliation of the same durable payment, not new approval.
   if(!['card_registered','approved_pending_payment','pending_verification'].includes(row.state))return res.json({reference,state:row.state});
   return res.json(await charge(reference,adminId));
  }catch{return res.status(503).json({error:'Resultado no verificado. Actualiza el estado antes de volver a intentar.'});}
 });
 if(cancelCompany)app.post('/approval-payment-admin/:reference/cancel-company',requireAdmin,async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  let origin;try{origin=new URL(req.get('origin'));}catch{return res.sendStatus(403);}
  if(!['https:','http:'].includes(origin.protocol)||origin.host!==req.get('host')||req.get('sec-fetch-site')==='cross-site')return res.sendStatus(403);
  const reference=req.params.reference,adminId=String(req.session?.userId??'');
  if(!refOK(reference)||!adminId||req.body?.confirmCompanyCancellation!==true||Object.keys(req.body).length!==1)return res.sendStatus(400);
  try{return res.json(await cancelCompany(reference,adminId));}
  catch{return res.status(503).json({error:'Resultado de cancelación no verificado. Actualiza antes de reintentar.'});}
 });
}
module.exports={createApprovalChargeClient,registerApprovalAdminRoutes};
