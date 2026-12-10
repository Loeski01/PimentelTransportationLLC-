'use strict';

const {createHash,createHmac,createCipheriv,createDecipheriv}=require('node:crypto');

function registerStripeBooking({app,express,stripe,secret,site,prepare,forward,notify,checkoutEnabled=false,ignoredSessionId}){
 const ready=Boolean(stripe&&secret);
 const key=ready?createHmac('sha256',secret).update('booking-payload-v1').digest():null;
 function encodeBooking(booking,attempt){
  const value=JSON.stringify(booking);
  const iv=createHmac('sha256',key).update(attempt).update(value).digest().subarray(0,12);
  const cipher=createCipheriv('aes-256-gcm',key,iv);
  const encrypted=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64url');
 }
 function decodeBooking(metadata){
  const parts=Object.keys(metadata).filter(key=>/^booking_\d+$/.test(key));
  parts.sort((a,b)=>Number(a.slice(8))-Number(b.slice(8)));
  const payload=Buffer.from(parts.map(key=>metadata[key]).join(''),'base64url');
  const decipher=createDecipheriv('aes-256-gcm',key,payload.subarray(0,12));
  decipher.setAuthTag(payload.subarray(12,28));
  return JSON.parse(Buffer.concat([decipher.update(payload.subarray(28)),decipher.final()]).toString('utf8'));
 }
 const referenceFor=id=>'PT-S-'+createHash('sha256').update(id).digest('hex').slice(0,24).toUpperCase();

 const validSession=id=>typeof id==='string'&&/^cs_(test|live)_[A-Za-z0-9]{10,200}$/.test(id);
 const isIgnored=id=>Boolean(ignoredSessionId)&&id===ignoredSessionId;
 const inFlight=new Map();
 const recentReturnRequests=new Map();

 function summarize(session){
  if(session?.metadata?.flow!=='website_booking')return {status:'unknown'};
  if(isIgnored(session.id))return {status:'not_booked',paid:session.payment_status==='paid'};
  if(session.metadata.recorded==='yes')return {status:'recorded',paid:true,reference:referenceFor(session.id)};
  return {status:session.status==='expired'?'expired':'pending',paid:session.payment_status==='paid'};
 }

 async function recordPaidSession(id,source){
  if(isIgnored(id))return {status:'not_booked',paid:true};
  if(inFlight.has(id))return inFlight.get(id);
  if(inFlight.size>=80)throw Error('Busy');
  let stage='stripe_lookup';
  const task=(async()=>{
   try {
    const session=await stripe.checkout.sessions.retrieve(id);
    const result=summarize(session);
    if(result.status!=='pending'||!result.paid)return result;
    if(source==='return'&&session.metadata.return_reconcile!=='yes')return result;
    stage='booking_payload';
    const {service, ...booking}=decodeBooking(session.metadata);
    if(session.id!==id||session.currency!=='usd'||session.amount_total!==booking.fareCents+booking.tipCents)
     throw Error('Payment total or session mismatch');
    booking.reference=referenceFor(session.id);
    stage='dispatch';
    if(session.metadata.dispatch_recorded!=='yes'){
     await forward(service,booking);
     stage='stripe_dispatch_marker';
     await stripe.checkout.sessions.update(session.id,{metadata:{dispatch_recorded:'yes'}});
    }
    stage='email';
    if(session.metadata.email_recorded!=='yes'){
     const emailMarker=recipient=>({customer:'customer_email_recorded',admin:'admin_email_recorded'})[recipient];
     await notify(booking.reference,booking,session.amount_total,{
      isRecorded: recipient=>session.metadata[emailMarker(recipient)]==='yes',
      markRecorded: recipient=>stripe.checkout.sessions.update(session.id,{metadata:{[emailMarker(recipient)]:'yes'}})
     });
     stage='stripe_email_marker';
     await stripe.checkout.sessions.update(session.id,{metadata:{email_recorded:'yes'}});
    }
    stage='stripe_recorded_marker';
    await stripe.checkout.sessions.update(session.id,{metadata:{recorded:'yes'}});
    return {status:'recorded',paid:true,reference:booking.reference};
   } catch(error){
    console.warn('Stripe booking processing failed',source,stage,error.name);
    throw error;
   }
  })();
  inFlight.set(id,task);
  try{return await task;}finally{inFlight.delete(id);}
 }

 // Accept signed Stripe events with the unmodified body. Never log card or booking data.
 app.post('/api/stripe-booking-webhook',express.raw({type:'application/json'}),async(req,res)=>{
  if(!ready)return res.sendStatus(503);
  let event;
  try{event=stripe.webhooks.constructEvent(req.body,req.headers['stripe-signature'],secret);}
  catch{
   if(req.headers['stripe-signature'])console.warn('Stripe booking webhook signature rejected');
   return res.sendStatus(400);
  }
  if(!['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type))return res.sendStatus(200);
  const id=event.data?.object?.id;
  if(!validSession(id))return res.sendStatus(400);
  if(isIgnored(id)){console.info('Stripe booking webhook accepted excluded test');return res.sendStatus(200);}
  try{await recordPaidSession(id,'webhook');return res.sendStatus(200);}
  catch{return res.sendStatus(503);}
 });

 return function registerBookingRoutes(){
  app.get('/api/stripe-booking-availability',(req,res)=>{
   res.setHeader('Cache-Control','no-store');
   res.json({available:ready&&checkoutEnabled,webhookConfigured:ready,bookingPaymentPreferences:true});
  });
  app.post('/api/stripe-booking-checkout',async(req,res)=>{
   if(!ready||!checkoutEnabled)return res.sendStatus(503);
   try{
    if(!/^[a-f0-9-]{36}$/i.test(req.body?.attempt||''))return res.sendStatus(400);
    const {service,booking}=await prepare(req.body);
    const encoded=encodeBooking({service,...booking},req.body.attempt);
    const chunks=encoded.match(/.{1,450}/g);
    const metadata={flow:'website_booking',return_reconcile:'yes'};
    chunks.forEach((chunk,index)=>{metadata['booking_'+index]=chunk;});
    const line=(name,amount)=>({price_data:{currency:'usd',unit_amount:amount,product_data:{name}},quantity:1});
    const items=[line('Pimentel Transportation – '+{transfer:'One-way ride',round_trip:'Round trip',hourly:'Hourly chauffeur'}[service]+(({cadillac:' · Cadillac Premium',sedan:' · Luxury Sedan'})[booking.tier]||''),booking.fareCents)];
    if(booking.tipCents)items.push(line('Optional driver gratuity',booking.tipCents));
    const session=await stripe.checkout.sessions.create({
     mode:'payment',excluded_payment_method_types:['paypal'],customer_email:booking.email,line_items:items,metadata,
      success_url:site+'?stripe_booking=return&session_id={CHECKOUT_SESSION_ID}#paymentReturn',
     cancel_url:site+'?stripe_booking=cancelled#bookingStatus'
    },{idempotencyKey:'website-booking-'+req.body.attempt});
    if(session.status!=='open'||!session.url)
     return res.status(409).json({error:'This Checkout is closed. Check your payment status before trying again.'});
    res.json({url:session.url,sessionId:session.id});
   }catch(error){
    if(error.status&&error.status<500)return res.status(error.status).json({error:error.message});
    console.error('Booking Checkout unavailable:',error.name);
    res.status(503).json({error:'Stripe Checkout is temporarily unavailable. / El pago por Stripe no está disponible temporalmente.'});
   }
  });
  app.post('/api/stripe-booking-cancel',async(req,res)=>{
   if(!ready)return res.sendStatus(503);
   try{
    const session=await stripe.checkout.sessions.retrieve(req.body?.sessionId);
    if(session.metadata?.flow!=='website_booking')return res.sendStatus(404);
    if(session.status==='open')await stripe.checkout.sessions.expire(session.id);
    else if(session.status!=='expired')return res.sendStatus(409);
    res.json({cancelled:true});
   }catch{res.sendStatus(503);}
  });
  app.post('/api/stripe-booking-reconcile',async(req,res)=>{
   res.setHeader('Cache-Control','no-store');
   const id=req.body?.sessionId;
   if(!ready||!validSession(id))return res.sendStatus(404);
   if(isIgnored(id))return res.json({status:'not_booked',paid:true});
   const now=Date.now();
   for(const [key,until] of recentReturnRequests)if(until<=now)recentReturnRequests.delete(key);
   const ip=req.ip||'unknown', key=ip+' '+id, ipKey='ip '+ip;
   if(recentReturnRequests.has(key)||recentReturnRequests.has(ipKey)||recentReturnRequests.size>=3000)return res.sendStatus(429);
   recentReturnRequests.set(key,now+8000);
   recentReturnRequests.set(ipKey,now+1000);
   try{
    const result=await recordPaidSession(id,'return');
    if(result.status==='unknown')return res.sendStatus(404);
    res.json(result);
   }catch{return res.sendStatus(503);}
  });
  app.get('/api/stripe-booking-status',async(req,res)=>{
   res.setHeader('Cache-Control','no-store');
   if(!ready||!validSession(req.query.session_id))return res.sendStatus(404);
   try{
    const session=await stripe.checkout.sessions.retrieve(req.query.session_id);
    const result=summarize(session);
    if(result.status==='unknown')return res.sendStatus(404);
    res.json(result);
   }catch{return res.sendStatus(503);}
  });
 };
}

module.exports={registerStripeBooking};
