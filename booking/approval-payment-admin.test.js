'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),express=require('express');
const {createApprovalChargeClient,registerApprovalAdminRoutes}=require('../dispatch/approval-payment-admin');
const reference='PT-A-'+'1'.repeat(24),secret='test-only-service-credential-1234567890';
test('admin charge bridge fixes host, authenticates server, and never accepts browser amount',async()=>{
 let called=0;
 assert.throws(()=>createApprovalChargeClient({expectedLivemode:false,base:'https://pimenteltransportationllc.onrender.com/',secret}),/Wrong/);
 const charge=createApprovalChargeClient({expectedLivemode:false,base:'https://pimentel-stripe-sandbox-preflight.onrender.com/',secret,
  fetchImpl:async(url,req)=>{called++;assert.equal(url.hostname,'pimentel-stripe-sandbox-preflight.onrender.com');assert.equal(req.redirect,'error');assert.deepEqual(JSON.parse(req.body),{adminId:'owner'});return {ok:true,json:async()=>({reference,state:'paid'})}}});
 assert.deepEqual(await charge(reference,'owner'),{reference,state:'paid'});assert.equal(called,1);
});
test('admin inbox and charge action remain private, explicit, scoped and default-off',async t=>{
 const app=express();app.use(express.json());
 app.use((req,res,next)=>{if(req.get('X-Test-Role')==='admin')req.session={userId:'owner',role:'admin'};next()});
 const requireAdmin=(req,res,next)=>req.session?.role==='admin'?next():res.sendStatus(403);
 let state='card_registered',calls=0,cancelCalls=0;
 const db={query:async(q,p)=>{assert.equal(p.at(-1),false);if(q.includes('SELECT a.state'))return {rows:[{state}]};return {rows:[{reference,state,amount_cents:8000}]} }};
 const charge=async(ref,admin)=>{calls++;assert.equal(ref,reference);assert.equal(admin,'owner');state='paid';return {reference,state}};
 registerApprovalAdminRoutes({app,db,requireAdmin,expectedLivemode:false,charge}); // no routes registered
 registerApprovalAdminRoutes({app,db,requireAdmin,expectedLivemode:false,charge,cancelCompany:async(ref,admin)=>{cancelCalls++;assert.equal(ref,reference);assert.equal(admin,'owner');return {reference,action:'cancel_and_refund',refundCents:8000}},enabled:true});
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>new Promise(r=>server.close(r)));
 const base='http://127.0.0.1:'+server.address().port;
 const post=(body,role='admin',origin=base)=>fetch(base+'/approval-payment-admin/'+reference+'/approve',{method:'POST',headers:{'Content-Type':'application/json','X-Test-Role':role,Origin:origin},body:JSON.stringify(body)});
 assert.equal((await fetch(base+'/approval-payment-admin/inbox')).status,403);
 assert.equal((await fetch(base+'/approval-payment-admin/inbox',{headers:{'X-Test-Role':'admin'}})).status,200);
 assert.equal((await post({confirmCharge:true},'driver')).status,403);
 assert.equal((await post({confirmCharge:true},'admin','https://other.example')).status,403);
 assert.equal((await post({confirmCharge:true,amountCents:1})).status,400);
 assert.equal((await post({confirmCharge:false})).status,400);assert.equal(calls,0);
 assert.equal((await (await post({confirmCharge:true})).json()).state,'paid');
 assert.equal((await (await post({confirmCharge:true})).json()).state,'paid');assert.equal(calls,1);
 const cancel=body=>fetch(base+'/approval-payment-admin/'+reference+'/cancel-company',{method:'POST',headers:{'Content-Type':'application/json','X-Test-Role':'admin',Origin:base},body:JSON.stringify(body)});
 assert.equal((await cancel({confirmCompanyCancellation:false})).status,400);assert.equal(cancelCalls,0);
 assert.equal((await (await cancel({confirmCompanyCancellation:true})).json()).refundCents,8000);assert.equal(cancelCalls,1);
});

test('admin panel displays Boston AM/PM and never claims paid bookings were dispatched',()=>{
 const {timeLabel,statusLabel}=require('../dispatch/approval-payment-admin-ui');
 assert.equal(timeLabel('2027-01-10','03:00'),'10/01/2027 · 3:00 AM (Boston)');
 assert.equal(timeLabel('2027-01-10','15:00'),'10/01/2027 · 3:00 PM (Boston)');
 assert.match(statusLabel('paid'),/Pago verificado · confirmar estado del despacho/);
 assert.match(statusLabel('card_registered'),/sin cobro/);
 assert.match(statusLabel('customer_action_required'),/no completado/);
});
