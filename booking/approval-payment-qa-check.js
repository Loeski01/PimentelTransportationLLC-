'use strict';
// Diagnostic experiment only. Never exported from a customer-facing route.
// Uses Stripe's documented sandbox test PaymentMethods. It must not run
// outside the existing isolated QA service or beyond the test window.
const assert=require('node:assert/strict');
const RUN='pimentel-approval-qa-20261227-v1';
const AMOUNT=8000;
const expiry=Date.parse('2026-12-27T16:00:00Z');
function assertSandbox(env, now=Date.now()){
 if(env.RENDER_SERVICE_NAME!=='pimentel-stripe-sandbox-preflight'||env.STRIPE_BOOKING_SANDBOX!=='true'||
   !env.STRIPE_SECRET_KEY?.startsWith('sk_test_')||env.BOOKING_DISPATCH_PRODUCTION_ENABLED==='true'||
   env.ROUND_TRIP_PRODUCTION_ENABLED==='true'||env.BREVO_API_KEY||env.SMTP_APP_PASSWORD||now>=expiry)
  throw Error('Sandbox diagnostic disallowed');
}
function testMode(obj){
 assert.equal(obj.livemode,false,'test-mode object required');
 return obj;
}
async function runApprovalPaymentCheck(stripe,env=process.env){
 assertSandbox(env);
 const opts=step=>({idempotencyKey:RUN+'-'+step});
 const metadata={qa_run:RUN, purpose:'approval_payment_test_no_real_customer'};
 const customer=testMode(await stripe.customers.create({description:'Synthetic approval-payment QA',metadata},opts('customer')));
 let charge;
 try {
  const setup=testMode(await stripe.setupIntents.create({
   customer:customer.id,usage:'off_session',payment_method:'pm_card_visa',confirm:true,
   automatic_payment_methods:{enabled:true,allow_redirects:'never'},metadata
  },opts('setup')));
  assert.equal(setup.status,'succeeded');
  // The card setup itself must not create a payment intent.
  const before=await stripe.paymentIntents.list({customer:customer.id,limit:10});
  const prior=before.data.filter(x=>x.metadata?.qa_run===RUN);
  assert(prior.length<=1,'unexpected prior intent count');
  console.info('APPROVAL_PAYMENT_QA card_setup=succeeded test_mode=true', 'payment_intents_before='+before.data.length);
  // Simulate an approved booking, using its immutable USD amount. No real
  // admin click or reservation is involved; this is solely a test exercise.
  charge=prior[0]||testMode(await stripe.paymentIntents.create({
   customer:customer.id,payment_method:setup.payment_method,amount:AMOUNT,currency:'usd',metadata
  },opts('intent')));
  testMode(charge);assert.equal(charge.amount,AMOUNT);assert.equal(charge.currency,'usd');
  if(charge.status!=='succeeded') charge=testMode(await stripe.paymentIntents.confirm(charge.id,{off_session:true},opts('approval-confirm')));
  assert.equal(charge.status,'succeeded');assert.equal(charge.amount_received,AMOUNT);
  const after=await stripe.paymentIntents.list({customer:customer.id,limit:10});
  assert.equal(after.data.filter(x=>x.metadata?.qa_run===RUN).length,1);
  console.info('APPROVAL_PAYMENT_QA approved_payment=succeeded amount_cents='+AMOUNT+' count=1');
  // Always close the synthetic payment with a sandbox refund. No real money.
  let refunds=await stripe.refunds.list({payment_intent:charge.id,limit:10});
  const refund=refunds.data.find(x=>x.metadata?.qa_run===RUN)||await stripe.refunds.create({payment_intent:charge.id,amount:AMOUNT,metadata},opts('refund'));
  assert.equal(refund.payment_intent,charge.id);
  assert.equal(refund.amount,AMOUNT);assert.equal(refund.status,'succeeded');
  console.info('APPROVAL_PAYMENT_QA sandbox_refund=succeeded');
  // Independent second scenario: registered card rejected before approval.
  const cancelledCustomer=testMode(await stripe.customers.create({description:'Synthetic cancellation-before-approval QA',metadata:{...metadata,case:'cancelled'}},opts('cancelled-customer')));
  const cancelledSetup=testMode(await stripe.setupIntents.create({
   customer:cancelledCustomer.id,usage:'off_session',payment_method:'pm_card_visa',confirm:true,
   automatic_payment_methods:{enabled:true,allow_redirects:'never'},metadata:{...metadata,case:'cancelled'}
  },opts('cancelled-setup')));
  assert.equal(cancelledSetup.status,'succeeded');
  const noCharge=await stripe.paymentIntents.list({customer:cancelledCustomer.id,limit:10});
  assert.equal(noCharge.data.length,0);
  console.info('APPROVAL_PAYMENT_QA cancelled_before_approval=no_payment');
  // A successful payment-method setup is not proof that a later charge succeeds.
  const failedCustomer=testMode(await stripe.customers.create({description:'Synthetic later-decline QA',metadata:{...metadata,case:'declined'}},opts('failed-customer')));
  const failedSetup=testMode(await stripe.setupIntents.create({
   customer:failedCustomer.id,usage:'off_session',payment_method:'pm_card_chargeCustomerFail',confirm:true,
   automatic_payment_methods:{enabled:true,allow_redirects:'never'},metadata:{...metadata,case:'declined'}
  },opts('failed-setup')));
  assert.equal(failedSetup.status,'succeeded');
  const badIntent=testMode(await stripe.paymentIntents.create({
   customer:failedCustomer.id,payment_method:failedSetup.payment_method,amount:AMOUNT,currency:'usd',metadata:{...metadata,case:'declined'}
  },opts('failed-intent')));
  try{
   await stripe.paymentIntents.confirm(badIntent.id,{off_session:true},opts('failed-confirm'));
   throw Error('Expected decline was not returned');
  }catch(e){assert.equal(e.type,'StripeCardError');}
  const badResult=testMode(await stripe.paymentIntents.retrieve(badIntent.id));
  assert.notEqual(badResult.status,'succeeded');
  assert.equal(badResult.amount_received,0);
  console.info('APPROVAL_PAYMENT_QA later_charge_declined no_funds_received=true');
  return true;
 }catch(error){
  // If an unexpected error happened after the test charge, try to refund it.
  // Do not leak any provider payload or card/secret data in logs.
  if(charge?.livemode===false&&charge.status==='succeeded')await stripe.refunds.create({payment_intent:charge.id,amount:AMOUNT,metadata},opts('refund')).catch(()=>{});
  console.error('APPROVAL_PAYMENT_QA failed',error.name,error.code||'UNKNOWN');
  return false;
 }
}
module.exports={runApprovalPaymentCheck,assertSandbox};
