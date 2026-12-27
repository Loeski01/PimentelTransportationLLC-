'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createApprovalPaymentStore}=require('../booking/approval-payment-store');
const {createApprovalHoldingStore}=require('../booking/approval-payment-holding');
const {registerApprovalStoreService}=require('../booking/approval-payment-bridge');
const {createApprovalFulfillment}=require('./approval-payment-fulfillment');
const {createApprovalOutbox}=require('./approval-payment-outbox');
const {registerApprovalFulfillmentService}=require('../booking/approval-payment-fulfillment-bridge');
const {registerApprovalAdminRoutes,createApprovalChargeClient}=require('./approval-payment-admin');
function createApprovalDispatch({app,db,requireAdmin,env=process.env}){
 if(env.APPROVAL_PAYMENT_ENABLED!=='true')return null;
 const expectedLivemode=env.BOOKING_INTAKE_PRODUCTION_ENABLED==='true';
 const host=expectedLivemode?'https://pimentel-dispatch-production.onrender.com':'https://pimentel-dispatch-qa-isolated.onrender.com';
 const secret=env.APPROVAL_PAYMENT_SERVICE_SECRET;
 if((env.RENDER_EXTERNAL_URL||'').replace(/\/$/,'')!==host||typeof secret!=='string'||Buffer.byteLength(secret)<32||
   (!expectedLivemode&&env.BOOKING_INTAKE_STAGING_ENABLED!=='true')||
   (expectedLivemode&&env.BOOKING_INTAKE_STAGING_ENABLED==='true'))throw Error('Unsafe dispatch approval mode');
 const store=createApprovalPaymentStore({db,expectedLivemode});
 const holding=createApprovalHoldingStore({db,expectedLivemode});
 const manual=require('./approval-manual-quote').createManualQuoteStore({db,expectedLivemode,holding});
 require('../booking/approval-manual-quote-bridge').registerManualQuoteBridge({app,store:manual,secret,expectedLivemode});
 const fulfillment=createApprovalFulfillment({db,expectedLivemode,paymentStore:store});
 const outbox=createApprovalOutbox({db,expectedLivemode});
 const charge=createApprovalChargeClient({expectedLivemode,base:expectedLivemode?'https://pimenteltransportationllc.onrender.com/':'https://pimentel-stripe-sandbox-preflight.onrender.com/',secret});
 registerApprovalStoreService({app,store,expectedLivemode,secret,registerCanonicalRequest:holding.registerRequest,enabled:true});
 registerApprovalFulfillmentService({app,expectedLivemode,secret,fulfillment,outbox,enabled:true});
 registerApprovalAdminRoutes({app,db,requireAdmin,expectedLivemode,charge,cancelCompany:(reference,adminId)=>charge(reference,adminId,'cancel-company'),enabled:true});
 app.get('/approval-manual-admin/inbox',requireAdmin,async(_req,res)=>{
  res.setHeader('Cache-Control','no-store');
  try{
   const r=await db.query(`SELECT reference,status,total_cents,base_fare_cents,
    booking_payload->'booking'->>'name' AS passenger_name,booking_payload->'booking'->>'from' AS pickup_address,
    booking_payload->'booking'->>'to' AS destination_address,booking_payload->'booking'->>'date' AS pickup_date,
    booking_payload->'booking'->>'time' AS pickup_time,booking_payload->'booking'->>'tier' AS tier,
    booking_payload->'manualTerms'->>'seatFeeCents' AS seat_fee_cents,booking_payload->'manualTerms'->>'tipPercent' AS tip_percent,
    booking_payload->'manualTerms'->>'tipCents' AS tip_cents
    FROM pt_manual_payment_quotes WHERE stripe_livemode=$1 ORDER BY created_at DESC LIMIT 100`,[expectedLivemode]);
   return res.json({quotes:r.rows});
  }catch{return res.sendStatus(503);}
 });
 app.post('/approval-manual-admin/:reference/issue',requireAdmin,async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  let origin;try{origin=new URL(req.get('origin'))}catch{return res.sendStatus(403);}
  if(!['http:','https:'].includes(origin.protocol)||origin.host!==req.get('host')||req.get('sec-fetch-site')==='cross-site')return res.sendStatus(403);
  const reference=req.params.reference,adminId=String(req.session?.userId??''),baseFareCents=req.body?.baseFareCents;
  if(!/^PT-Q-[A-F0-9]{24}$/.test(reference)||!adminId||!Number.isSafeInteger(baseFareCents)||baseFareCents<1||req.body?.confirmQuote!==true)return res.sendStatus(400);
  try{
   const root=expectedLivemode?'https://pimenteltransportationllc.onrender.com':'https://pimentel-stripe-sandbox-preflight.onrender.com';
   const result=await fetch(root+'/api/internal/manual-quote/'+reference+'/issue',{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),
    headers:{'Content-Type':'application/json','X-Booking-Service-Key':secret},body:JSON.stringify({adminId,baseFareCents})});
   if(!result.ok)return res.sendStatus(503);
   const body=await result.json();if(body.reference!==reference||body.status!=='quoted')return res.sendStatus(503);
   return res.json(body);
  }catch{return res.sendStatus(503);}
 });
 app.get('/approval-payment-admin-ui.js',requireAdmin,(_req,res)=>res.set('Cache-Control','no-store').sendFile(path.join(__dirname,'approval-payment-admin-ui.js')));
 return {async migrate(client){
   await client.query(fs.readFileSync(path.join(__dirname,'../booking/approval-payment-schema-draft.sql'),'utf8'));
   await client.query(fs.readFileSync(path.join(__dirname,'approval-payment-fulfillment-schema.sql'),'utf8'));
   await client.query(fs.readFileSync(path.join(__dirname,'approval-manual-quote-schema.sql'),'utf8'));
 },async check(){
   await db.query('SELECT reference FROM pt_booking_payment_authorizations LIMIT 0');
   await db.query('SELECT reference FROM pt_booking_payment_dispatch_legs LIMIT 0');
   await db.query('SELECT reference FROM pt_manual_payment_quotes LIMIT 0');
 }};
}
function renderBookingAdmin(source,base,approval){
 let html=source.replace('__BOOKING_API_BASE__',JSON.stringify(base));
 if(!approval)return html;
 const section='<section id="approvalPaymentSection" hidden><h2>Reservas con tarjeta registrada</h2><div id="approvalPaymentList"></div></section><section id="approvalManualSection" hidden><h2>Cotizaciones pendientes de precio</h2><div id="approvalManualList"></div></section>';
 const insertion='<script src="/approval-payment-admin-ui.js"></script><script>const ptApprovalLoad=window.PimentelApprovalAdmin.mount({section:document.getElementById("approvalPaymentSection"),container:document.getElementById("approvalPaymentList"),manualSection:document.getElementById("approvalManualSection"),manualContainer:document.getElementById("approvalManualList"),message:document.getElementById("message"),refresh:document.getElementById("refresh")});ptApprovalLoad().catch(e=>document.getElementById("message").textContent=e.message);</script>';
 if(!html.includes('<script>')||!html.includes('</html>'))throw Error('Admin panel layout unexpected');
 return html.replace('<script>',section+'<script>').replace('</html>',insertion+'</html>');
}
module.exports={createApprovalDispatch,renderBookingAdmin};
