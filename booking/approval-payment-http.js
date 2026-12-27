'use strict';
const {createHmac,timingSafeEqual}=require('node:crypto');
const {CONSENT_VERSION,FLOW}=require('./approval-payment-gateway');
const {POLICY_VERSION,verifyCancellationGrant,cancellationDecision}=require('./approval-cancellation');
const refOK=v=>typeof v==='string'&&/^PT-[A-Z0-9-]{8,64}$/.test(v);
const attemptOK=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
function constantSecret(expected,actual){
 if(typeof expected!=='string'||Buffer.byteLength(expected)<32||typeof actual!=='string')return false;
 const a=Buffer.from(expected),b=Buffer.from(actual);
 return a.length===b.length&&timingSafeEqual(a,b);
}
// Route wiring is opt-in and must be composed with real, audited persistence
// and idempotent outbox. Enabled=false registers no routes.
// Register signed webhook before any express.json global middleware.
function registerApprovalWebhook({app,express,stripe,webhookSecret,coordinator,store,handleCardRegistered,handlePaid,handleOutcome,enabled=false}){
 if(!enabled)return;
 if(!webhookSecret||typeof handleCardRegistered!=='function'||typeof handlePaid!=='function')throw Error('Webhook and durable fulfillment required');
 app.post(['/api/approval-payment-webhook','/api/stripe-booking-webhook'],express.raw({type:'application/json'}),async(req,res)=>{
  let event;
  try{event=stripe.webhooks.constructEvent(req.body,req.headers['stripe-signature'],webhookSecret);}
  catch{return res.sendStatus(400);}
  const o=event.data?.object;
  if(o?.metadata?.flow!==FLOW)return res.sendStatus(200);
  const reference=o.metadata.reference;
  if(!refOK(reference))return res.sendStatus(400);
  try{
   const r=await store.load(reference);
   if(!r||r.expectedLivemode!==event.livemode)return res.sendStatus(400);
   if(event.type==='checkout.session.completed'){
    if(o.id!==r.sessionId)return res.sendStatus(400);
    const result=await coordinator.reconcileCardSetup(reference);
    if(result.state==='card_registered')await handleCardRegistered(result);
   }else if(['payment_intent.succeeded','payment_intent.payment_failed','payment_intent.processing','payment_intent.canceled'].includes(event.type)){
    if(o.id!==r.paymentIntentId)return res.sendStatus(400);
    const result=await coordinator.reconcilePayment(reference);
    if(handleOutcome)await handleOutcome(result);else if(result.state==='paid')await handlePaid(result);
   }
   return res.sendStatus(200);
  }catch{return res.sendStatus(503);}
 });
}
/**
 * Dependency contract:
 * prepare: canonical server-side quote and policy validation.
 * registerRequest: atomically persist immutable booking details + payment row;
 * compare complete record on replay, no approval, no driver assignment.
 * handlePaid/handleCardRegistered: durable outbox/idempotent trip fulfillment.
 * previewCancellation: scoped lookup (returns row, no PII); no effects.
 * requestCancellation: one-use token transaction and cancellation/refund outbox.
 */
function registerApprovalPaymentHTTP({app,enabled=false,referenceSecret,serviceSecret,prepare,registerRequest,coordinator,store,
 handlePaid,handleCardRegistered,handleOutcome,previewCancellation,requestCancellation,requestCompanyCancellation,rateLimit}){
 if(!enabled)return;
 if(!constantSecret(referenceSecret,referenceSecret)||!constantSecret(serviceSecret,serviceSecret)||
  [prepare,registerRequest,handlePaid,handleCardRegistered,previewCancellation,requestCancellation,rateLimit].some(f=>typeof f!=='function'))
  throw Error('Approval payment boundary requires persistence and security dependencies');
 const secured=(req,res,next)=>constantSecret(serviceSecret,req.get('X-Booking-Service-Key'))?next():res.sendStatus(403);
 const headers=res=>res.setHeader('Cache-Control','no-store');
 const generic=res=>res.status(503).json({error:'Payment status could not be verified. Please contact Pimentel Transportation.'});
 app.post('/api/approval-payment/setup',rateLimit,async(req,res)=>{
  headers(res);
  const body=req.body||{};
  if(!attemptOK(body.attempt)||body.approvalChargeConsentVersion!==CONSENT_VERSION||body.approvalChargeConsentAccepted!==true||
   !Number.isSafeInteger(body.approvalChargeAmountCents)||body.approvalChargeAmountCents<1||body.cancellationPolicyVersion!==POLICY_VERSION)return res.status(400).json({error:'Payment and cancellation terms must be accepted'});
  let stage='prepare';
  try{
   const canonical=await prepare(body); // recompute price from trusted server, never use client totals
   const {booking,service}=canonical;
   const amount=booking.fareCents+booking.tipCents;
   if(!Number.isSafeInteger(amount)||amount<1||amount>10000000)return res.status(422).json({error:'A verified fare is required'});
   if(amount!==body.approvalChargeAmountCents)return res.status(409).json({error:'Fare changed. Review and authorize the exact total again.'});
   const reference='PT-A-'+createHmac('sha256',referenceSecret).update(body.attempt).digest('hex').slice(0,24).toUpperCase();
   stage='register';
   await registerRequest({reference,canonical,amountCents:amount,currency:'usd',consentVersion:CONSENT_VERSION,policyVersion:POLICY_VERSION});
   stage='stripe_setup';
   const setup=await coordinator.beginCardSetup(reference);
   return res.status(201).json(setup);
  }catch(e){console.warn('QA_APPROVAL_SETUP_STAGE',stage,String(e.code||e.name||''),String(e.message||'').replace(/(?:sk|cs|pi|seti|cus|pm)_[A-Za-z0-9_]+/g,'[id]').slice(0,160));if(e.status>=400&&e.status<500)return res.status(e.status).json({error:'Review the reservation details and fare.'});return generic(res);}
 });
 // The checkout completion view never marks a trip paid or confirms it.
 app.post('/api/approval-payment/setup-status',rateLimit,async(req,res)=>{
  headers(res);const reference=req.body?.reference,sessionId=req.body?.sessionId;
  if(!refOK(reference)||typeof sessionId!=='string')return res.sendStatus(400);
  try{
   const r=await store.load(reference);
   if(!r||r.sessionId!==sessionId)return res.sendStatus(404);
   const result=await coordinator.reconcileCardSetup(reference);
   if(result.state==='card_registered')await handleCardRegistered(result);
   return res.json({reference,state:result.state});
  }catch{return generic(res);}
 });
 app.post('/api/approval-payment/setup-abandon',rateLimit,async(req,res)=>{
  headers(res);const reference=req.body?.reference,sessionId=req.body?.sessionId;
  if(!refOK(reference)||typeof sessionId!=='string'||req.body?.confirmAbandon!==true)return res.sendStatus(400);
  try{
   const r=await store.load(reference);
   if(!r||r.sessionId!==sessionId)return res.sendStatus(404);
   const result=await coordinator.abandonCardSetup(reference,sessionId);
   if(result.state==='card_registered')await handleCardRegistered(result);
   return res.json({reference,state:result.state});
  }catch{return generic(res);}
 });
 // Only the authenticated dispatch service invokes this after an admin action.
 // Never expose this endpoint to driver or customer sessions.
 app.post('/api/internal/approval-payment/:reference/approve',secured,async(req,res)=>{
  headers(res);
  const ref=req.params.reference,adminId=req.body?.adminId;
  if(!refOK(ref)||typeof adminId!=='string'||!adminId||adminId.length>100)return res.sendStatus(400);
  try{
   const result=await coordinator.approveAndCharge(ref,adminId);
   if(handleOutcome)await handleOutcome(result);else if(result.state==='paid')await handlePaid(result);
   return res.json({reference:ref,state:result.state});
  }catch{return generic(res);}
 });
 if(requestCompanyCancellation)app.post('/api/internal/approval-payment/:reference/cancel-company',secured,async(req,res)=>{
  headers(res);const ref=req.params.reference,adminId=req.body?.adminId;
  if(!refOK(ref)||typeof adminId!=='string'||!adminId||adminId.length>100)return res.sendStatus(400);
  try{const result=await requestCompanyCancellation(ref,adminId);return res.json({reference:ref,...result});}catch{return generic(res);}
 });
 // No cancellation side effect from a GET/link preview. The browser sends
 // the email capability from a URL fragment in a POST after explicit action.
 app.post('/api/approval-payment/cancel-preview',rateLimit,async(req,res)=>{
  headers(res);res.setHeader('Referrer-Policy','no-referrer');
  const reference=req.body?.reference,token=req.body?.token;
  if(!refOK(reference)||typeof token!=='string')return res.sendStatus(400);
  try{
   const r=await previewCancellation(reference);
   if(!r||!verifyCancellationGrant({reference,token,hash:r.grantHash})||r.grantConsumed||
      !Number.isFinite(Date.parse(r.grantExpiresAt))||Date.parse(r.grantExpiresAt)<=Date.now())return res.sendStatus(404);
   const plan=cancellationDecision(r,{now:new Date()});
   return res.json({reference,action:plan.action,refundCents:plan.refundCents??null,refundPercent:plan.refundPercent??null});
  }catch{return generic(res);}
 });
 app.post('/api/approval-payment/cancel',rateLimit,async(req,res)=>{
  headers(res);res.setHeader('Referrer-Policy','no-referrer');
  const reference=req.body?.reference,token=req.body?.token;
  if(!refOK(reference)||typeof token!=='string'||req.body?.confirmCancellation!==true)return res.sendStatus(400);
  try{
   // Recalculate using current locked booking state, not preview value.
   const result=await requestCancellation(reference,token);
   if(result.action==='invalid_grant')return res.sendStatus(404);
   return res.json({reference,action:result.action,refundCents:result.refundCents??null,status:result.status||'request_received'});
  }catch{return generic(res);}
 });
}
module.exports={registerApprovalWebhook,registerApprovalPaymentHTTP};
