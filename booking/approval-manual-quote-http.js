'use strict';
const {createHmac,createHash,timingSafeEqual}=require('node:crypto');
const {CONSENT_VERSION}=require('./approval-payment-gateway');
const {POLICY_VERSION}=require('./approval-cancellation');
const refOK=r=>typeof r==='string'&&/^PT-Q-[A-F0-9]{24}$/.test(r);
function quoteToken(reference,secret){
 if(!refOK(reference)||typeof secret!=='string'||Buffer.byteLength(secret)<32)throw Error('Quote token configuration missing');
 return createHmac('sha256',secret).update('pt-manual-quote-v1\0'+reference).digest('base64url');
}
const hashToken=token=>createHash('sha256').update('pt-manual-quote-hash\0'+token).digest('hex');
function verify(reference,token,secret){
 if(!refOK(reference)||typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))return false;
 return timingSafeEqual(Buffer.from(token),Buffer.from(quoteToken(reference,secret)));
}
function quoteLink(reference,secret,expectedLivemode){
 const site=expectedLivemode?'https://loeski01.github.io/PimentelTransportationLLC-/':'https://pimentel-stripe-sandbox-preflight.onrender.com/';
 return site+'cotizacion-reserva.html#'+new URLSearchParams({reference,token:quoteToken(reference,secret)});
}
function registerManualQuoteHTTP({app,remote,coordinator,prepare,serviceSecret,referenceSecret,quoteSecret,expectedLivemode,rateLimit,sendEmail,notificationEmail}){
 if(!remote||!coordinator||typeof prepare!=='function'||typeof rateLimit!=='function'||typeof sendEmail!=='function')throw Error('Manual quote dependencies missing');
 const refs=(attempt)=>'PT-Q-'+createHmac('sha256',referenceSecret).update('manual-quote-request\0'+attempt).digest('hex').slice(0,24).toUpperCase();
 const paymentRef=ref=>'PT-A-'+createHmac('sha256',referenceSecret).update('manual-quote-payment\0'+ref).digest('hex').slice(0,24).toUpperCase();
 async function notify(reference,notice,recipient){
  const info=await remote.claim(reference,notice,recipient);if(!info)return;
  try{
   const b=info.booking,customer=recipient==='customer';
   const lines=notice==='quote'?['Your requested fare is ready. / Tu cotización está lista.',
    'Total including requested seats and tip / Total con sillas solicitadas y propina: $'+(info.totalCents/100).toFixed(2),
    'Review and authorize the total securely. No charge until we approve your reservation. / Revisa y autoriza el total de forma segura. No se cobrará hasta aprobar tu reserva.',
    quoteLink(reference,quoteSecret,expectedLivemode)]:
    ['Fare request received / Solicitud de cotización recibida. No payment collected; no reservation confirmed. / No se ha cobrado ni confirmado la reserva.'];
   await sendEmail({to:customer?b.email:notificationEmail,subject:(notice==='quote'?'Quote ready / Cotización lista':'Quote request / Solicitud de cotización')+' — '+reference,
    text:[...lines,reference,b.name,b.from+' → '+b.to,b.date+' '+b.time+' (Boston)'].join('\n\n'),replyTo:customer?notificationEmail:b.email,idempotencyKey:info.idempotencyKey});
   await remote.complete(reference,notice,recipient,'sent');
  }catch{await remote.complete(reference,notice,recipient,'unknown').catch(()=>{});}
 }
 app.post('/api/manual-quote/request',rateLimit,async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  const b=req.body||{};
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(b.attempt||'')||b.cancellationPolicyVersion!==POLICY_VERSION)return res.sendStatus(400);
  try{
   const canonical=await prepare(b);const reference=refs(b.attempt);
   await remote.register(reference,canonical);
   await notify(reference,'request','admin').catch(()=>{});await notify(reference,'request','customer').catch(()=>{});
   return res.status(201).json({reference,received:true,quotePending:true});
  }catch{return res.sendStatus(503);}
 });
 app.post('/api/internal/manual-quote/:reference/issue',async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  const provided=req.get('X-Booking-Service-Key')||'',a=Buffer.from(serviceSecret),b=Buffer.from(provided);
  if(a.length!==b.length||!timingSafeEqual(a,b))return res.sendStatus(403);
  const {reference}=req.params,{baseFareCents,adminId}=req.body||{};
  if(!refOK(reference)||!Number.isSafeInteger(baseFareCents)||baseFareCents<1||typeof adminId!=='string'||!adminId)return res.sendStatus(400);
  try{const result=await remote.issue(reference,baseFareCents,adminId,hashToken(quoteToken(reference,quoteSecret)));await notify(reference,'quote','customer').catch(()=>{});return res.json(result);}
  catch{return res.sendStatus(503);}
 });
 app.post('/api/manual-quote/preview',rateLimit,async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
  const {reference,token}=req.body||{};if(!verify(reference,token,quoteSecret))return res.sendStatus(404);
  try{const result=await remote.preview(reference,hashToken(token));return result?res.json(result):res.sendStatus(404);}catch{return res.sendStatus(503);}
 });
 app.post('/api/manual-quote/accept',rateLimit,async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
  const {reference,token,amountCents,confirmQuote,consentVersion,cancellationPolicyVersion}=req.body||{};
  if(!verify(reference,token,quoteSecret)||confirmQuote!==true||consentVersion!==CONSENT_VERSION||cancellationPolicyVersion!==POLICY_VERSION||!Number.isSafeInteger(amountCents))return res.sendStatus(400);
  try{
   const result=await remote.accept(reference,hashToken(token),amountCents,paymentRef(reference));
   if(!result)return res.sendStatus(404);
   if(result.state!=='pending_card_setup')return res.json({reference:result.paymentReference,state:result.state});
   return res.json(await coordinator.beginCardSetup(result.paymentReference));
  }catch{return res.sendStatus(409);}
 });
 let sending=false;
 return {async deliverPending(){
  if(sending)return;sending=true;
  try{for(const n of await remote.listPending())await notify(n.reference,n.notice,n.recipient).catch(()=>{});}
  finally{sending=false;}
 }};
}
module.exports={registerManualQuoteHTTP,quoteToken,verify,hashToken,quoteLink};
