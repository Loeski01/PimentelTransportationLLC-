'use strict';

const {createHash,createHmac,createCipheriv,createDecipheriv}=require('node:crypto');

function registerStripeBooking({app,express,stripe,secret,site,prepare,forward,notify,checkoutEnabled=false}){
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

 // Stripe requires the unmodified body for signature verification.
 app.post('/api/stripe-booking-webhook',express.raw({type:'application/json'}),async(req,res)=>{
  if(!ready)return res.sendStatus(503);
  let event;
  try{event=stripe.webhooks.constructEvent(req.body,req.headers['stripe-signature'],secret);}
  catch{return res.sendStatus(400);}
  if(!['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type))return res.sendStatus(200);
  try{
   const session=await stripe.checkout.sessions.retrieve(event.data.object.id);
   const metadata=session.metadata||{};
   if(metadata.flow!=='website_booking'||session.payment_status!=='paid'||metadata.recorded==='yes')return res.sendStatus(200);
   const {service, ...booking}=decodeBooking(metadata);
   if(session.currency!=='usd'||session.amount_total!==booking.fareCents+booking.tipCents)throw Error('Payment total mismatch');
   booking.reference=referenceFor(session.id);
   await forward(service,booking);
   await notify(booking.reference,booking,session.amount_total);
   await stripe.checkout.sessions.update(session.id,{metadata:{recorded:'yes'}});
   res.sendStatus(200);
  }catch(error){
   console.error('Paid booking delivery failed:',error.name);
   res.sendStatus(503);
  }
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
    const metadata={flow:'website_booking'};
    chunks.forEach((chunk,index)=>{metadata['booking_'+index]=chunk;});
    const line=(name,amount)=>({price_data:{currency:'usd',unit_amount:amount,product_data:{name}},quantity:1});
    const items=[line('Pimentel Transportation – '+{transfer:'One-way ride',round_trip:'Round trip',hourly:'Hourly chauffeur'}[service],booking.fareCents)];
    if(booking.tipCents)items.push(line('Optional driver gratuity',booking.tipCents));
    const session=await stripe.checkout.sessions.create({
     mode:'payment',excluded_payment_method_types:['paypal'],customer_email:booking.email,line_items:items,metadata,
      success_url:site+'?stripe_booking=return&session_id={CHECKOUT_SESSION_ID}#bookingStatus',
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
  app.get('/api/stripe-booking-status',async(req,res)=>{
   res.setHeader('Cache-Control','no-store');
   if(!ready||!/^cs_(test|live)_[A-Za-z0-9]{10,200}$/.test(req.query.session_id||''))return res.sendStatus(404);
   try{
    const session=await stripe.checkout.sessions.retrieve(req.query.session_id);
    if(session.metadata?.flow!=='website_booking')return res.sendStatus(404);
    const status=session.metadata.recorded==='yes'?'recorded':session.status==='expired'?'expired':'pending';
    res.json({status,...(status==='recorded'?{reference:referenceFor(session.id)}:{})});
   }catch{res.sendStatus(503);}
  });
 };
}

module.exports={registerStripeBooking};
