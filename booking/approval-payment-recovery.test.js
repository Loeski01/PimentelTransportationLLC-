'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),express=require('express');
const {registerPaymentRecovery,recoveryToken,verifyRecoveryToken,recoveryLink}=require('./approval-payment-recovery');
const reference='PT-A-'+'4'.repeat(24),secret='dedicated-fixture-recovery-secret-12345678',token=recoveryToken(reference,secret);
test('recovery capability is reference-bound and never discloses client secret without exact consent',async t=>{
 const app=express();app.use(express.json());
 let claim=0,secretRead=0,state='customer_action_required',cancelled=false;
 const row=()=>({reference,expectedLivemode:false,approvedAt:new Date().toISOString(),paymentIntentId:'pi_fixture',firstPickupAt:new Date(Date.now()+86400000).toISOString(),amountCents:8000,state,cancellationRequestedAt:cancelled?new Date().toISOString():null});
 const store={load:async r=>r===reference?row():null,claimRecovery:async(r,pi)=>{claim++;assert.equal(r,reference);assert.equal(pi,'pi_fixture');return row()}};
 const gateway={recoverExistingIntent:async()=>{secretRead++;return {state:'requires_payment_method',clientSecret:'pi_fixture_secret_fake'}}};
 registerPaymentRecovery({app,store,gateway,expectedLivemode:false,secret,publishableKey:'pk_test_fixture',
  coordinator:{reconcilePayment:async()=>row()},handleOutcome:async()=>{},rateLimit:(_req,_res,next)=>next()});
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>new Promise(r=>server.close(r)));
 const post=(path,body)=>fetch('http://127.0.0.1:'+server.address().port+'/api/approval-payment/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 assert.equal(verifyRecoveryToken('PT-A-'+'5'.repeat(24),token,secret),false);
 assert.match(recoveryLink({reference,secret,expectedLivemode:false}),/#reference=PT-A-/);
 const preview=await post('recovery-status',{reference,token});const p=await preview.json();assert.equal(p.mayRecover,true);assert.equal(p.clientSecret,undefined);
 assert.equal((await post('recover',{reference,token,confirmRecovery:false,amountCents:8000})).status,400);
 assert.equal((await post('recover',{reference,token,confirmRecovery:true,amountCents:7900})).status,400);
 assert.equal((await post('recover',{reference,token:'x'.repeat(43),confirmRecovery:true,amountCents:8000})).status,404);
 assert.equal(claim,0);assert.equal(secretRead,0);
 const r=await post('recover',{reference,token,confirmRecovery:true,amountCents:8000});
 assert.equal((await r.json()).clientSecret,'pi_fixture_secret_fake');assert.equal(r.headers.get('cache-control'),'no-store');
 assert.equal(claim,1);assert.equal(secretRead,1);
 cancelled=true;assert.equal((await post('recover',{reference,token,confirmRecovery:true,amountCents:8000})).status,409);assert.equal(secretRead,1);
});
