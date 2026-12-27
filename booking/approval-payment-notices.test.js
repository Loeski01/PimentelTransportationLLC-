'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),express=require('express');
const {createRemoteApprovalFulfillment,registerApprovalFulfillmentService}=require('./approval-payment-fulfillment-bridge');
const {createApprovalNoticeHandler,emailText}=require('./approval-payment-notices');
const reference='PT-A-'+'2'.repeat(24),secret='test-only-service-credential-1234567890',cancelSecret='test-only-cancel-grant-secret-0987654321';
const booking={name:'Fictional Test',email:'customer@example.invalid',from:'A',to:'B',date:'2027-01-10',time:'03:00'};
test('fulfillment bridge rejects arbitrary routes, credentials, wrong mode and malformed requests',async t=>{
 const app=express();app.use(express.json());let calls=0;
 const fulfillment={fulfillPaid:async ref=>{calls++;return {reference:ref,state:'paid',fulfilled:true}}};
 registerApprovalFulfillmentService({app,expectedLivemode:false,secret,fulfillment,outbox:{},enabled:true});
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>new Promise(r=>server.close(r)));
 const base='http://127.0.0.1:'+server.address().port;
 const post=(op,data={},key=secret,mode=false)=>fetch(base+'/approval-fulfillment-internal/'+op,{method:'POST',headers:{'Content-Type':'application/json','X-Booking-Service-Key':key},body:JSON.stringify({reference,expectedLivemode:mode,data})});
 assert.equal((await post('fulfillPaid',{},'invalid')).status,403);
 assert.equal((await post('fulfillPaid',{},secret,true)).status,403);
 assert.equal((await post('dropTable')).status,400);assert.equal((await post('fulfillPaid',{amount:1})).status,400);
 assert.equal(calls,0);
 const remote=createRemoteApprovalFulfillment({expectedLivemode:false,base:'https://pimentel-dispatch-qa-isolated.onrender.com/',secret,fetchImpl:(url,req)=>fetch(base+url.pathname,req)});
 assert.deepEqual(await remote.fulfillPaid(reference),{reference,state:'paid',fulfilled:true});assert.equal(calls,1);
 assert.throws(()=>createRemoteApprovalFulfillment({expectedLivemode:false,base:'https://pimentel-dispatch-production.onrender.com/',secret}),/Wrong/);
});
test('notices use exact state, customer-only cancellation capability and stable delivery claims',async()=>{
 const sent=[],claimed=new Set(),completions=[];let fulfilled=false;
 const remote={registerCardNotice:async()=>({registered:true}),fulfillPaid:async()=>({fulfilled}),
  claimNotice:async(ref,notice,recipient)=>{
   const key=notice+recipient;if(claimed.has(key))return null;claimed.add(key);
   return {reference:ref,notice,recipient,booking,amountCents:8000,amountReceivedCents:notice==='payment_confirmed'?8000:0,
    state:notice==='payment_confirmed'?'paid':'card_registered',fulfilled,idempotencyKey:key};
  },completeNotice:async(ref,notice,recipient,outcome)=>{completions.push(outcome);return true;},
  requestCancellation:async()=>({action:'cancel_and_refund',refundCents:8000})};
 const handler=createApprovalNoticeHandler({remote,coordinator:{processRefund:async()=>({state:'refund_pending'})},expectedLivemode:false,cancellationSecret:cancelSecret,notificationEmail:'owner@example.invalid',sendEmail:async mail=>sent.push(mail)});
 await handler.handleCardRegistered({reference});await handler.handleCardRegistered({reference});
 assert.equal(sent.length,2);assert.match(sent[0].text,/No payment has been collected/);assert.match(sent[0].text,/cancelar-reserva.html#/);assert.doesNotMatch(sent[1].text,/cancelar-reserva.html#/);
 await handler.handlePaid({reference});assert.equal(sent.length,2);
 fulfilled=true;await handler.handlePaid({reference});await handler.handlePaid({reference});assert.equal(sent.length,4);
 assert.match(sent[2].text,/payment has been verified/);assert(sent.every(x=>x.to.endsWith('.invalid')));assert.deepEqual(completions,['sent','sent','sent','sent']);
 assert.throws(()=>emailText({reference,booking,notice:'payment_confirmed',state:'paid',fulfilled:false,amountCents:8000,amountReceivedCents:8000},false,cancelSecret),/Unverified/);
});
test('dispatch composition defaults off and refuses cross-mode configuration',()=>{
 const fs=require('node:fs');
 const {createApprovalDispatch,renderBookingAdmin}=require('../dispatch/approval-payment-app');
 assert.equal(createApprovalDispatch({env:{}}),null);
 assert.throws(()=>createApprovalDispatch({env:{APPROVAL_PAYMENT_ENABLED:'true',BOOKING_INTAKE_STAGING_ENABLED:'true',RENDER_EXTERNAL_URL:'https://pimentel-dispatch-production.onrender.com',APPROVAL_PAYMENT_SERVICE_SECRET:secret}}),/Unsafe/);
 const source=fs.readFileSync(__dirname+'/../dispatch/booking-admin.html','utf8');
 assert(!renderBookingAdmin(source,'/booking',null).includes('/approval-payment-admin-ui.js'));
 const rendered=renderBookingAdmin(source,'/booking-staging',{});
 assert.match(rendered,/id="approvalPaymentSection"/);
 assert.match(rendered,/src="\/approval-payment-admin-ui.js"/);
 assert.match(rendered,/const bookingBase="\/booking-staging"/);
});
