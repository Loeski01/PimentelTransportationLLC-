'use strict';
const {createHmac,timingSafeEqual}=require('node:crypto');
const refOK=r=>typeof r==='string'&&/^PT-A-[A-F0-9]{24}$/.test(r);
function recoveryToken(reference,secret){
 if(!refOK(reference)||typeof secret!=='string'||Buffer.byteLength(secret)<32)throw Error('Dedicated recovery capability required');
 return createHmac('sha256',secret).update('pt-payment-recovery-v1\0'+reference).digest('base64url');
}
function verifyRecoveryToken(reference,token,secret){
 if(!refOK(reference)||typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))return false;
 return timingSafeEqual(Buffer.from(token),Buffer.from(recoveryToken(reference,secret)));
}
function recoveryLink({reference,secret,expectedLivemode}){
 const base=expectedLivemode?'https://loeski01.github.io/PimentelTransportationLLC-/recuperar-pago.html':'https://pimentel-stripe-sandbox-preflight.onrender.com/recuperar-pago.html';
 return base+'#'+new URLSearchParams({reference,token:recoveryToken(reference,secret)}).toString();
}
function registerPaymentRecovery({app,store,gateway,coordinator,handleOutcome,secret,publishableKey,expectedLivemode,rateLimit}){
 if(typeof expectedLivemode!=='boolean'||typeof publishableKey!=='string'||!publishableKey.startsWith(expectedLivemode?'pk_live_':'pk_test_')||
 !store||!gateway||!coordinator||typeof handleOutcome!=='function'||typeof rateLimit!=='function'||typeof secret!=='string'||Buffer.byteLength(secret)<32)throw Error('Secure recovery configuration required');
 const authorize=async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
  const {reference,token}=req.body||{};
  if(!verifyRecoveryToken(reference,token,secret))return null;
  const row=await store.load(reference);
  if(!row||row.expectedLivemode!==expectedLivemode||!row.approvedAt||!row.paymentIntentId)return null;
  return row;
 };
 app.post('/api/approval-payment/recovery-status',rateLimit,async(req,res)=>{
  try{
   let r=await authorize(req,res);if(!r)return res.sendStatus(404);
   if(!r.cancellationRequestedAt&&['customer_action_required','pending_verification','approved_pending_payment'].includes(r.state)){
    r=await coordinator.reconcilePayment(r.reference);await handleOutcome(r);
   }
   return res.json({reference:r.reference,amountCents:r.amountCents,state:r.state,
    mayRecover:r.state==='customer_action_required'&&!r.cancellationRequestedAt&&Date.parse(r.firstPickupAt)>Date.now()});
  }catch{return res.sendStatus(503);}
 });
 app.post('/api/approval-payment/recover',rateLimit,async(req,res)=>{
  try{
   let r=await authorize(req,res);if(!r)return res.sendStatus(404);
   if(req.body?.confirmRecovery!==true||req.body?.amountCents!==r.amountCents)return res.sendStatus(400);
   if(r.state!=='customer_action_required'||r.cancellationRequestedAt||Date.parse(r.firstPickupAt)<=Date.now())return res.status(409).json({state:r.state});
   // The caller explicitly accepts this exact, already-approved payment.
   // Persist the recovery claim before revealing the *same* intent secret.
   r=await store.claimRecovery(r.reference,r.paymentIntentId);if(!r)return res.sendStatus(409);
   const response=await gateway.recoverExistingIntent(r);
   if(!response.clientSecret){
    const result=await coordinator.reconcilePayment(r.reference);await handleOutcome(result);
    return res.json({reference:r.reference,state:result.state});
   }
   return res.json({reference:r.reference,state:response.state,amountCents:r.amountCents,clientSecret:response.clientSecret,publishableKey});
  }catch{return res.sendStatus(503);}
 });
}
module.exports={recoveryToken,verifyRecoveryToken,recoveryLink,registerPaymentRecovery};
