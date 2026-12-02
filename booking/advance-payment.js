'use strict';

// Only the existing public booking service can speak to the payment ledger.
// The public webhook is independently authenticated with the Stripe signing secret.
const referencePattern=/^PT-[A-F0-9]{16}$/;
const modes=new Set(['one_way','hourly','round_trip']);
const stripeId=(value,prefix)=>typeof value==='string'&&value.startsWith(prefix)&&/^[A-Za-z0-9_]{8,200}$/.test(value);
const marker='pimentel-advance-booking-v1';
const route='/booking/payments';
const publicReturn='https://loeski01.github.io/PimentelTransportationLLC-/?bookingPayment=';
function createPaymentService({stripe,key,webhookSecret,dispatchUrl,promotedHost,accountId,env,fetchImpl=fetch}) {
 if(env!=='production'||!stripe||!stripeId(accountId,'acct_')||!key||Buffer.byteLength(key)<32||!/^whsec_[A-Za-z0-9]+$/.test(webhookSecret||'')) return null;
 const origin=new URL(dispatchUrl);
 if(origin.protocol!=='https:'||origin.username||origin.password||origin.search||origin.hash||
    origin.pathname!=='/booking/intake'||
    !((origin.hostname==='pimentel-dispatch-production.onrender.com')||origin.hostname===promotedHost))
  throw Error('Invalid production dispatch payment destination');
 async function send(action,body){
  const response=await fetchImpl(new URL(route+'/'+action,origin),{method:body===undefined?'GET':'POST',
   headers:{'Content-Type':'application/json','X-Booking-Service-Key':key},...(body===undefined?{}:{body:JSON.stringify(body)}),
   cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!response.ok)throw Error('Payment ledger returned '+response.status);
  return response.json();
 }
 function amountOK(value){return Number.isSafeInteger(value)&&value>=50&&value<=99999999;}
 let accountVerifiedUntil=0;
 async function verifyAccount(){
  if(Date.now()<accountVerifiedUntil)return;
  const current=await stripe.accounts.retrieve();
  if(current.id!==accountId||current.charges_enabled!==true)throw Error('Unexpected or inactive Stripe account');
  accountVerifiedUntil=Date.now()+60000;
 }
 async function available(){
  try{await verifyAccount();const result=await send('ready');return result.ready===true;}catch{return false;}
 }
 async function checkout({reference,mode,amount,email}){
  if(!referencePattern.test(reference)||!modes.has(mode)||!amountOK(amount))throw Error('Invalid payment request');
  await verifyAccount();
  await send('reserve',{reference,mode,amount});
  const meta={pimentel:marker,booking_reference:reference,booking_mode:mode};
  const session=await stripe.checkout.sessions.create({
   mode:'payment',ui_mode:'hosted',customer_email:email,client_reference_id:reference,
   line_items:[{quantity:1,price_data:{currency:'usd',unit_amount:amount,product_data:{name:'Pimentel Transportation · '+reference}}}],
   metadata:meta,payment_intent_data:{metadata:meta},
   success_url:publicReturn+'submitted#cotizar',cancel_url:publicReturn+'cancelled#cotizar'
  },{idempotencyKey:'pimentel-checkout-v1:'+reference});
  if(!stripeId(session.id,'cs_'))throw Error('Missing checkout identifier');
  await send('attach',{reference,session:session.id});
  const url=new URL(session.url);
  if(url.protocol!=='https:'||url.hostname!=='checkout.stripe.com'||url.username||url.password||url.port)
   throw Error('Unexpected checkout destination');
  return url.href;
 }
 async function settle(session){
  if(session?.metadata?.pimentel!==marker)return false;
  const reference=session.metadata.booking_reference,mode=session.metadata.booking_mode;
  if(!referencePattern.test(reference)||!modes.has(mode)||session.client_reference_id!==reference||
     session.currency!=='usd'||!amountOK(session.amount_total)||!stripeId(session.id,'cs_'))
   throw Error('Invalid checkout identifiers');
  if(session.payment_status!=='paid')return false;
  if(!stripeId(session.payment_intent,'pi_'))throw Error('Invalid payment identifier');
  await send('paid',{reference,mode,amount:session.amount_total,session:session.id,intent:session.payment_intent});
  return true;
 }
 async function webhook(body,signature){
  let event;
  try{event=stripe.webhooks.constructEvent(body,signature,webhookSecret);}catch{return 400;}
  if(['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type)){
   if(await settle(event.data.object)){void work();}
  }else if(['checkout.session.expired','checkout.session.async_payment_failed'].includes(event.type)){
   const session=event.data.object;
   if(session?.metadata?.pimentel===marker&&referencePattern.test(session.metadata.booking_reference)&&stripeId(session.id,'cs_'))
    await send('closed',{reference:session.metadata.booking_reference,session:session.id});
  }
  return 200;
 }
 let working=false;
 async function work(){
  if(working)return;
  working=true;
  try{
   for(let i=0;i<8;i++){
    const {item}=await send('claim',{});
    if(!item)return;
    const {reference,amount,session,intent,refund}=item;
    if(!referencePattern.test(reference)||!amountOK(amount))throw Error('Invalid queued payment');
    if(intent){
     await verifyAccount();
     if(!stripeId(intent,'pi_'))throw Error('Invalid queued intent');
     // The idempotency key prevents duplicate refunds after a timeout or process restart.
     // Stripe also prevents refunding more than was paid on the intent.
     const result=refund?await stripe.refunds.retrieve(refund):
      await stripe.refunds.create({payment_intent:intent,amount,
       metadata:{booking_reference:reference,pimentel:marker}},
       {idempotencyKey:'pimentel-refund-v1:'+reference});
     if(!stripeId(result.id,'re_')||result.amount!==amount||result.payment_intent!==intent)throw Error('Unexpected refund result');
     await send('refund-result',{reference,intent,refund:result.id,status:result.status});
    }else if(stripeId(session,'cs_')){
     const current=await stripe.checkout.sessions.retrieve(session);
     if(await settle(current))continue;
     if(current.status==='open'){
      const expired=await stripe.checkout.sessions.expire(session);
      if(expired.status==='expired')await send('closed',{reference,session});
     }else if(current.status==='expired')await send('closed',{reference,session});
    }
   }
  }catch{console.error('Booking payment reconciliation will retry');}
  finally{working=false;}
 }
 return {checkout,webhook,available,work};
}
module.exports={createPaymentService};
