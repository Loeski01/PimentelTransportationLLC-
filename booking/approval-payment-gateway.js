'use strict';
const {createHash}=require('node:crypto');

// No HTTP endpoint in this module. Integrate only behind an authenticated
// reservation service and admin approval backed by a durable transaction.
const CONSENT_VERSION='approval-charge-v1';
const FLOW='website_booking_charge_on_approval';
const refPattern=/^PT-[A-Z0-9-]{8,64}$/;
const stripeId=(id,prefix)=>typeof id==='string'&&new RegExp('^'+prefix+'_[A-Za-z0-9_]{4,200}$').test(id);
const objId=v=>typeof v==='string'?v:v?.id;
const fail=(message)=>{throw Error(message)};
function terms(value){
 if(!value||!refPattern.test(value.reference||'')||!Number.isSafeInteger(value.amountCents)||
   value.amountCents<1||value.amountCents>10000000||value.currency!=='usd'||
   value.consentVersion!==CONSENT_VERSION)fail('Invalid or missing immutable payment terms');
 return {reference:value.reference,amountCents:value.amountCents,currency:'usd',consentVersion:CONSENT_VERSION};
}
const metadataFor=t=>({flow:FLOW,reference:t.reference,amount_cents:String(t.amountCents),currency:t.currency,consent_version:t.consentVersion});
function sameMeta(m,t){
 const expected=metadataFor(t);
 if(!m||Object.entries(expected).some(([key,v])=>m[key]!==v))fail('Payment terms do not match');
}
function idempotency(t,step){return 'pt-approval-'+createHash('sha256').update(t.reference).digest('hex')+'-'+step+'-v1';}
function createApprovalPaymentGateway({stripe,expectedLivemode,successUrl,cancelUrl}){
 if(!stripe||typeof expectedLivemode!=='boolean')fail('Explicit Stripe mode required');
 for(const address of [successUrl,cancelUrl]){
  try{if(new URL(address).protocol!=='https:')fail('HTTPS return URL required');}catch{fail('Invalid return URL');}
 }
 const modeCheck=o=>{if(!o||o.livemode!==expectedLivemode)fail('Stripe mode mismatch');return o;};
 async function createSetupCheckout(record){
  const t=terms(record);
  if(record.state!=='pending_card_setup'||record.consentAccepted!==true)fail('Booking consent required');
  const customer=modeCheck(await stripe.customers.create({
   ...(record.customerEmail?{email:record.customerEmail}:{}),
   metadata:metadataFor(t)
  },{idempotencyKey:idempotency(t,'customer')}));
  sameMeta(customer.metadata,t);
  if(!stripeId(customer.id,'cus'))fail('Invalid customer');
  const session=modeCheck(await stripe.checkout.sessions.create({
   mode:'setup',currency:'usd',payment_method_types:['card'],customer:customer.id,metadata:metadataFor(t),
   setup_intent_data:{metadata:metadataFor(t)},success_url:successUrl,cancel_url:cancelUrl
  },{idempotencyKey:idempotency(t,'setup-checkout')}));
  sameMeta(session.metadata,t);
  if(objId(session.customer)!==customer.id||session.mode!=='setup'||session.status!=='open'||!stripeId(session.id,'cs'))fail('Invalid setup checkout');
  // The caller must persist these IDs before handing out the hosted URL.
  let url;
  try{url=new URL(session.url);}catch{fail('No setup checkout URL');}
  if(url.protocol!=='https:'||url.hostname!=='checkout.stripe.com')fail('Unexpected setup checkout origin');
  return {sessionId:session.id,customerId:customer.id,url:url.href};
 }
 async function verifySetupCheckout(record){
  const t=terms(record);
  if(record.state!=='pending_card_setup'||record.consentAccepted!==true||
   !stripeId(record.sessionId,'cs')||!stripeId(record.customerId,'cus'))fail('Setup link not bound to the booking');
  const session=modeCheck(await stripe.checkout.sessions.retrieve(record.sessionId,{expand:['setup_intent']}));
  sameMeta(session.metadata,t);
  if(session.id!==record.sessionId||session.mode!=='setup'||objId(session.customer)!==record.customerId)fail('Wrong checkout');
  if(session.status!=='complete')return {state:session.status==='expired'?'expired':'pending_card_setup'};
  const si=modeCheck(typeof session.setup_intent==='object'?session.setup_intent:await stripe.setupIntents.retrieve(session.setup_intent));
  sameMeta(si.metadata,t);
  if(si.status!=='succeeded'||si.usage!=='off_session'||objId(si.customer)!==record.customerId||!stripeId(si.id,'seti')||!stripeId(objId(si.payment_method),'pm'))fail('Card not successfully registered');
  const pm=modeCheck(await stripe.paymentMethods.retrieve(objId(si.payment_method)));
  if(pm.type!=='card'||objId(pm.customer)!==record.customerId||pm.id!==objId(si.payment_method))fail('Unsupported or unbound payment method');
  return {state:'card_registered',customerId:record.customerId,setupIntentId:si.id,paymentMethodId:pm.id};
 }
 async function abandonSetupCheckout(record){
  const t=terms(record);
  if(record.state!=='pending_card_setup'||!stripeId(record.sessionId,'cs')||!stripeId(record.customerId,'cus'))fail('Setup not pending');
  const verify=session=>{
   modeCheck(session);sameMeta(session.metadata,t);
   if(session.id!==record.sessionId||session.mode!=='setup'||objId(session.customer)!==record.customerId)fail('Wrong checkout');
   return session;
  };
  let session=verify(await stripe.checkout.sessions.retrieve(record.sessionId));
  if(session.status==='open'){
   try{session=verify(await stripe.checkout.sessions.expire(record.sessionId));}
   catch{session=verify(await stripe.checkout.sessions.retrieve(record.sessionId));}
  }
  if(session.status==='expired')return {state:'expired'};
  if(session.status==='complete')return verifySetupCheckout(record);
  return {state:'pending_card_setup'};
 }
 function approvedTerms(record,{creating=false,confirming=false}={}){
  const t=terms(record);
  // These fields are assigned by the authenticated admin's durable DB
  // transaction, never by public checkout form data.
  if(!['approved_pending_payment','pending_verification','customer_action_required','paid','cancellation_pending','refund_pending','refunded','partially_refunded'].includes(record.state)||record.consentAccepted!==true||
   !record.approvedAt||!Number.isFinite(Date.parse(record.approvedAt))||
   !stripeId(record.customerId,'cus')||!stripeId(record.paymentMethodId,'pm')||!stripeId(record.setupIntentId,'seti'))fail('No valid approved booking');
  if(creating&&(record.state!=='approved_pending_payment'||record.cancellationRequestedAt))fail('No valid approved booking');
  if(confirming&&(record.state!=='pending_verification'||!record.confirmationClaimedAt||record.cancellationRequestedAt))fail('Durable confirmation claim required');
  return t;
 }
 function checkIntent(pi,record){
  const t=approvedTerms(record);
  modeCheck(pi);sameMeta(pi.metadata,t);
  if(pi.amount!==t.amountCents||pi.currency!==t.currency||
   objId(pi.customer)!==record.customerId||(!record.recoveryAuthorizedAt&&objId(pi.payment_method)!==record.paymentMethodId&&!(pi.payment_method==null&&['requires_payment_method','canceled'].includes(pi.status)&&pi.amount_received===0))||
   (record.paymentIntentId&&record.paymentIntentId!==pi.id))fail('Payment integrity mismatch');
  if(!stripeId(pi.id,'pi'))fail('Invalid payment intent');
  return pi;
 }
 async function findClaimedIntent(record){
  const t=approvedTerms(record);
  if(!record.intentCreationUncertain||record.paymentIntentId)fail('No uncertain intent claim');
  const page=await stripe.paymentIntents.list({customer:record.customerId,limit:100});
  if(page.has_more)fail('Intent search requires manual review');
  const matches=page.data.filter(pi=>pi.metadata?.flow===FLOW&&pi.metadata?.reference===t.reference);
  if(matches.length>1)fail('Multiple matching PaymentIntents require review');
  if(!matches.length)return null;
  return {paymentIntentId:checkIntent(matches[0],record).id};
 }
 async function createApprovedIntent(record){
  const t=approvedTerms(record,{creating:true});
  // An existing stored intent is always reused. The DB caller must treat
  // unknown creation outcomes as reconciliation-needed; never create a
  // second intent after expiration of Stripe's idempotency key.
  if(record.paymentIntentId)return {paymentIntentId:checkIntent(await stripe.paymentIntents.retrieve(record.paymentIntentId),record).id};
  if(record.intentCreationUncertain)fail('Reconcile uncertain intent; do not create another');
  // Re-prove SetupIntent binding at the moment of approval.
  const si=modeCheck(await stripe.setupIntents.retrieve(record.setupIntentId));
  sameMeta(si.metadata,t);
  if(si.status!=='succeeded'||si.usage!=='off_session'||objId(si.customer)!==record.customerId||objId(si.payment_method)!==record.paymentMethodId)fail('Setup authorization no longer valid');
  const pi=checkIntent(await stripe.paymentIntents.create({
   amount:t.amountCents,currency:t.currency,customer:record.customerId,payment_method:record.paymentMethodId,
   metadata:metadataFor(t),capture_method:'automatic',payment_method_types:['card']
  },{idempotencyKey:idempotency(t,'intent')}),record);
  return {paymentIntentId:pi.id};
 }
 async function verifyRecoveredMethod(pi,record){
  if(pi.status==='succeeded'&&objId(pi.payment_method)!==record.paymentMethodId){
   if(!record.recoveryAuthorizedAt||!stripeId(objId(pi.payment_method),'pm'))fail('Replacement card was not authorized');
   const pm=modeCheck(await stripe.paymentMethods.retrieve(objId(pi.payment_method)));
   if(pm.id!==objId(pi.payment_method)||pm.type!=='card'||(pm.customer&&objId(pm.customer)!==record.customerId))fail('Invalid recovered card');
  }
 }
 async function recoverExistingIntent(record){
  approvedTerms(record);
  if(record.state!=='customer_action_required'||!record.recoveryAuthorizedAt||record.cancellationRequestedAt||!stripeId(record.paymentIntentId,'pi'))fail('Recovery not authorized');
  const pi=checkIntent(await stripe.paymentIntents.retrieve(record.paymentIntentId),record);
  if(!['requires_action','requires_payment_method'].includes(pi.status))return {state:classify(pi,record).state};
  if(typeof pi.client_secret!=='string'||!pi.client_secret.startsWith(pi.id+'_secret_')||pi.amount_received!==0)fail('Unverified recovery capability');
  return {state:pi.status,clientSecret:pi.client_secret};
 }
 function classify(pi,record){
  checkIntent(pi,record);
  if(pi.status==='succeeded'){
   if(pi.amount_received!==record.amountCents)fail('Full agreed amount not received');
   return {state:'paid',paymentIntentId:pi.id,amountReceived:pi.amount_received};
  }
  if(['requires_payment_method','requires_action'].includes(pi.status))return {state:'customer_action_required',paymentIntentId:pi.id};
  if(pi.status==='canceled')return {state:'cancelled',paymentIntentId:pi.id};
  return {state:'pending_verification',paymentIntentId:pi.id};
 }
 async function confirmApprovedIntent(record){
  const t=approvedTerms(record,{confirming:true});
  if(!stripeId(record.paymentIntentId,'pi'))fail('Persist the payment intent before confirming');
  let pi=checkIntent(await stripe.paymentIntents.retrieve(record.paymentIntentId),record);
  if(pi.status==='requires_confirmation'){
   try{
    pi=checkIntent(await stripe.paymentIntents.confirm(pi.id,{off_session:true},
     {idempotencyKey:idempotency(t,'confirm')}),record);
   }catch(error){
    // A decline or network timeout is not proof of payment; fetch only the
    // same persisted intent. Never fallback to creating a second charge.
    try{pi=checkIntent(await stripe.paymentIntents.retrieve(record.paymentIntentId),record);}
    catch{return {state:'pending_verification',paymentIntentId:record.paymentIntentId};}
   }
  }
  return classify(pi,record);
 }
 async function verifyPayment(record){
  approvedTerms(record);
  if(!stripeId(record.paymentIntentId,'pi'))fail('Missing persisted payment intent');
  const pi=checkIntent(await stripe.paymentIntents.retrieve(record.paymentIntentId),record);
  await verifyRecoveredMethod(pi,record);return classify(pi,record);
 }
 async function cancelUnpaidIntent(record){
  const t=approvedTerms(record);
  if(record.state!=='cancellation_pending'||!record.cancellationRequestedAt||!stripeId(record.paymentIntentId,'pi'))fail('Cancellation not durably requested');
  let pi=checkIntent(await stripe.paymentIntents.retrieve(record.paymentIntentId),record);
  if(['requires_payment_method','requires_confirmation','requires_action'].includes(pi.status)&&pi.amount_received===0){
   try{pi=checkIntent(await stripe.paymentIntents.cancel(pi.id,{}, {idempotencyKey:idempotency(t,'cancel')}),record);}
   catch{pi=checkIntent(await stripe.paymentIntents.retrieve(pi.id),record);}
  }
  if(pi.status==='canceled'&&pi.amount_received!==0)fail('Cancellation amount uncertain');
  await verifyRecoveredMethod(pi,record);
  return classify(pi,record);
 }
 async function findClaimedRefund(record){
  const t=approvedTerms(record);
  if(record.state!=='refund_pending'||!record.refundClaimedAt||record.refundId)fail('No uncertain refund claim');
  const pi=checkIntent(await stripe.paymentIntents.retrieve(record.paymentIntentId),record);
  if(pi.status!=='succeeded'||pi.amount_received!==t.amountCents)fail('Payment not verified');
  const page=await stripe.refunds.list({payment_intent:pi.id,limit:100});
  if(page.has_more)fail('Refund search requires manual review');
  const matches=page.data.filter(refund=>refund.metadata?.flow===FLOW&&refund.metadata?.reference===t.reference);
  if(matches.length>1)fail('Multiple matching refunds require review');
  if(!matches.length)return null;
  const refund=matches[0];sameMeta(refund.metadata,t);
  if(objId(refund.payment_intent)!==pi.id||refund.amount!==record.refundDueCents||!stripeId(refund.id,'re'))fail('Refund integrity mismatch');
  return ['succeeded','pending'].includes(refund.status)?{refundId:refund.id,amountRefundedCents:refund.amount,status:refund.status}:null;
 }
 async function requestOrVerifyRefund(record){
  const t=approvedTerms(record);
  if(record.state!=='refund_pending'||!record.cancellationRequestedAt||!record.refundClaimedAt||
    !stripeId(record.paymentIntentId,'pi')||!Number.isSafeInteger(record.refundDueCents)||
    record.refundDueCents<1||record.refundDueCents>t.amountCents)fail('Durable refund claim required');
  const pi=checkIntent(await stripe.paymentIntents.retrieve(record.paymentIntentId),record);
  if(pi.status!=='succeeded'||pi.amount_received!==t.amountCents)fail('Payment not verified');
  // A Refund object does not expose livemode; bind it to the verified-mode
  // PaymentIntent and the immutable amount, no use of unrelated charges.
  const refund=record.refundId?
    await stripe.refunds.retrieve(record.refundId):
    await stripe.refunds.create({payment_intent:pi.id,amount:record.refundDueCents,metadata:metadataFor(t)},
      {idempotencyKey:idempotency(t,'refund')});
  if(objId(refund.payment_intent)!==pi.id||refund.amount!==record.refundDueCents||!stripeId(refund.id,'re'))fail('Refund integrity mismatch');
  if(!['succeeded','pending'].includes(refund.status))return {state:'refund_needs_review',refundId:refund.id};
  return {refundId:refund.id,amountRefundedCents:refund.amount,status:refund.status};
 }
 return {createSetupCheckout,verifySetupCheckout,abandonSetupCheckout,findClaimedIntent,createApprovedIntent,confirmApprovedIntent,verifyPayment,recoverExistingIntent,cancelUnpaidIntent,findClaimedRefund,requestOrVerifyRefund};
}
module.exports={createApprovalPaymentGateway,CONSENT_VERSION,FLOW};
