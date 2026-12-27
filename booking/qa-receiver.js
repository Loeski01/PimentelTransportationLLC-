'use strict';
// Isolated checkout proof receiver. No production credentials, network database,
// mail provider, or public dispatcher routes are used.
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {spawn}=require('node:child_process');
const {createServer}=require('node:net');
const {createRequire}=require('node:module');
const {pathToFileURL}=require('node:url');
const qaRequire=createRequire(path.join(__dirname,'../dispatch/package.json'));
const {randomBytes,createHash,createHmac,timingSafeEqual}=require('node:crypto');
const {setTimeout:sleep}=require('node:timers/promises');
const express=qaRequire('express');
const {Pool}=qaRequire('pg');
const REF=/^PT-S-[A-F0-9]{24}$/;
const QA_HOST='pimentel-dispatch-qa-isolated';
const MODES=new Set(['transfer','round_trip','hourly']);
const hex=()=>randomBytes(32).toString('hex');
function guard({token,email}){
 if(!/^[a-f0-9]{64}$/.test(token||'')||!/^qa-[a-f0-9]{24}@example\.test$/.test(email||''))
   throw Error('Dedicated QA credentials required');
}
function api({token,email,db,receive,ready,checkInbox,approvalProxy,checkApprovalInbox,runApprovalAdmin}){
 guard({token,email});
 const app=express(); app.disable('x-powered-by');
 app.use((_req,res,next)=>{res.set('Cache-Control','no-store');next()});
 app.get('/ready',async(_req,res)=>{const ok=await ready().catch(()=>false);res.status(ok?200:503).json({ready:ok,mode:'stripe_qa',isolated:true,externalNotices:false});});
 const auth=(req,res,next)=>{
  const hash=x=>createHash('sha256').update(x).digest();
  const value=req.get('authorization')||'';
  if(!timingSafeEqual(hash(value),hash('Bearer '+token)))return res.sendStatus(403);
  next();
 };
 app.use('/qa',auth,express.json({limit:'12kb'}));
 if(approvalProxy){
  // The outer isolated receiver exposes only the three authenticated bridge
  // paths; all actual work runs in the embedded child dispatch app.
  app.post(/^\/approval-(payment|fulfillment|manual)-internal\/[a-zA-Z-]+$/,express.json({limit:'48kb'}),async(req,res)=>{
   try{const outcome=await approvalProxy(req.path,req.get('X-Booking-Service-Key'),req.body);return res.status(outcome.status).type('json').send(outcome.body);}catch{return res.sendStatus(503);}
  });
  app.post('/qa/approval-admin',async(req,res)=>{
   const {reference,action}=req.body||{};
   if(!/^PT-A-[A-F0-9]{24}$/.test(reference||'')||!['approve','cancel-company'].includes(action))return res.sendStatus(400);
   try{const result=await runApprovalAdmin(reference,action);return res.status(result.status).type('json').send(result.body);}catch{return res.sendStatus(503);}
  });
  app.get('/qa/approval-status/:ref',async(req,res)=>{
   const reference=req.params.ref;if(!/^PT-A-[A-F0-9]{24}$/.test(reference))return res.sendStatus(400);
   try{
    const row=(await db.query(`SELECT a.state,a.amount_cents,a.amount_received_cents,a.amount_refunded_cents,
      (SELECT count(*)::int FROM pt_booking_payment_dispatch_legs l WHERE l.reference=a.reference) AS legs,
      (SELECT count(*)::int FROM pt_booking_payment_dispatch_legs l JOIN dispatch_trips t ON t.id=l.trip_id WHERE l.reference=a.reference AND t.status='cancelled') AS cancelled_legs,
      (SELECT count(*)::int FROM pt_booking_payment_outbox o WHERE o.reference=a.reference AND o.delivery_state='sent') AS sent_notices
      FROM pt_booking_payment_authorizations a WHERE a.reference=$1 AND a.stripe_livemode=false`,[reference])).rows[0];
    if(!row)return res.sendStatus(404);
    return res.json({reference,...row,panelMatches:await checkApprovalInbox(reference)});
   }catch{return res.sendStatus(503);}
  });
 }

 const select=async(ref)=> (await db.query(`SELECT (SELECT count(*)::int FROM booking_requests WHERE reference=$1) AS single,
     (SELECT count(*)::int FROM pt_customer_bookings WHERE reference=$1) AS round,
     (SELECT count(*)::int FROM qa_confirmation_capture WHERE reference=$1) AS notices,
     (SELECT array_agg(role ORDER BY role) FROM qa_confirmation_capture WHERE reference=$1) AS roles,
     (SELECT CASE WHEN special_instructions LIKE $2 THEN 'hourly' ELSE 'transfer' END
       FROM booking_requests WHERE reference=$1) AS service,
     COALESCE((SELECT fare_cents FROM booking_requests WHERE reference=$1),
              (SELECT fare_cents FROM pt_customer_bookings WHERE reference=$1))::int AS fare,
     COALESCE((SELECT tip_cents FROM booking_requests WHERE reference=$1),
              (SELECT tip_cents FROM pt_customer_bookings WHERE reference=$1))::int AS tip
     `,[ref,"PAYMENT RECEIVED THROUGH STRIPE / PAGO RECIBIDO POR STRIPE\nHourly chauffeur / Servicio por horas: %"])).rows[0];
 app.post('/qa/intake',async(req,res,next)=>{
  try{
   const {service,booking:b}=req.body??{};
   if(!MODES.has(service)||!REF.test(b?.reference||'')||b.email!==email||
      b.name!=='Pimentel Stripe QA Fixture'||b.phone!=='6175550100'||
      b.tier!=='luxury'||b.passengers!=='2'||!Number.isSafeInteger(b.tipCents)||b.tipCents<0||b.tipCents>1000000||
      !Number.isSafeInteger(b.fareCents)||b.fareCents<1||b.fareCents>1000000||
      ![b.from,b.to,b.details].every(s=>typeof s==='string'&&s.length>0&&s.length<=1000))
    return res.sendStatus(400);
   const same=r=>Number(r.fare)===b.fareCents&&r.tip===b.tipCents&&
      (service==='round_trip'?r.round===1&&r.single===0:r.round===0&&r.single===1&&r.service===service);
   // Protect a fixture reference across the two distinct tables. Let dispatch
   // make its own full-payload idempotency determination on every retry.
   const client=await db.connect();
   try{
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[b.reference]);
    const before=await select(b.reference);
    if(before.single+before.round>0&&!same(before)){await client.query('ROLLBACK');return res.sendStatus(409);}
    const result=await receive(service,b);
    if([400,409,422].includes(result)){await client.query('ROLLBACK');return res.sendStatus(result);}
    if(![200,201].includes(result)){await client.query('ROLLBACK');return res.sendStatus(502);}
    const after=await select(b.reference);
    await client.query('COMMIT');
    if(!same(after))return res.sendStatus(409);
    res.status(before.single+before.round>0?200:result).json({stored:true,reference:b.reference});
   }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
   finally{client.release();}
  }catch(e){next(e);}
 });
 app.post('/qa/confirmation',async(req,res,next)=>{
  try{
   const {reference,role,to,subject,text}=req.body??{};
   if(!REF.test(reference||'')||!['admin','customer'].includes(role)||
      to!==(role==='admin'?'admin-qa@example.test':email)||
      typeof subject!=='string'||subject!=='Paid booking / Reserva pagada — '+reference||
      typeof text!=='string'||text.length>4000||!text.includes(reference)||!text.includes('Total paid / Total pagado: $'))
    return res.sendStatus(400);
   const row=await select(reference);
   if(row.single+row.round!==1)return res.sendStatus(409);
   const result=await db.query(`INSERT INTO qa_confirmation_capture (reference,role,recipient,subject,message)
    VALUES ($1,$2,$3,$4,$5) ON CONFLICT (reference,role) DO UPDATE SET reference=EXCLUDED.reference
    WHERE qa_confirmation_capture.recipient=EXCLUDED.recipient AND qa_confirmation_capture.subject=EXCLUDED.subject
       AND qa_confirmation_capture.message=EXCLUDED.message RETURNING role`,[reference,role,to,subject,text]);
   if(result.rowCount!==1)return res.sendStatus(409);
   res.json({captured:true});
  }catch(e){next(e);}
 });
 app.get('/qa/status/:ref',async(req,res,next)=>{
  try{const reference=req.params.ref;if(!REF.test(reference))return res.sendStatus(400);
   const row=await select(reference);
   res.json({reference,...row,panelMatches:await checkInbox(reference,row.round===1)});
  }catch(e){next(e);}
 });
 app.use((error,_req,res,_next)=>{console.error('QA receiver:',error.code||error.name);res.sendStatus(503)});
 return app;
}

async function start({testOptions}={}){
 const options=testOptions??{token:process.env.STRIPE_QA_TOKEN,email:process.env.STRIPE_QA_EMAIL};
 if(!testOptions&&process.env.RENDER_SERVICE_NAME!==QA_HOST)throw Error('Dedicated Render service required');
 guard(options);
 const freeLoopbackPort=()=>new Promise((resolve,reject)=>{
  const probe=createServer();probe.once('error',reject);
  probe.listen(0,'127.0.0.1',()=>{const port=probe.address().port;probe.close(error=>error?reject(error):resolve(port));});
 });
 const dbPort=await freeLoopbackPort();let dispatchPort;
 do{dispatchPort=await freeLoopbackPort();}while(dispatchPort===dbPort);
 const Embedded=(await import(pathToFileURL(qaRequire.resolve('embedded-postgres')).href)).default;
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pimentel-qa-')), password=hex(), serviceKey=hex(), admin=hex();
 const approvalEnabled=!testOptions&&process.env.RENDER_SERVICE_NAME===QA_HOST;
 const approvalSecret=approvalEnabled?createHmac('sha256',options.token).update('pt-approval-qa-bridge-v1').digest('hex'):null;
 const postgres=new Embedded({databaseDir:path.join(dir,'pg'),user:'qa',password,port:dbPort,persistent:false,
   autoRehydrateSymlinks:true,postgresFlags:['-h','127.0.0.1','-k','','-c','shared_buffers=16MB','-c','max_connections=24'],
   onLog:()=>{},onError:()=>{}});
 let child,db,listener;
 const close=async()=>{
  if(listener){listener.closeIdleConnections?.();await new Promise(resolve=>listener.close(resolve));}
  await db?.end().catch(()=>{});
  if(child&&child.exitCode===null&&child.signalCode===null){
   const exited=new Promise(r=>child.once('exit',r));child.kill();await Promise.race([exited,sleep(2500)]);
  }
  await postgres.stop().catch(()=>{});
  fs.rmSync(dir,{recursive:true,force:true});
 };
 try{
  await postgres.initialise();await postgres.start();await postgres.createDatabase('pimentel_dispatch_dev');
  const databaseUrl='postgresql://qa:'+password+'@127.0.0.1:'+dbPort+'/pimentel_dispatch_dev';
  const home=path.join(__dirname,'../dispatch');
  child=spawn(process.execPath,['app.js'],{cwd:home,env:{PATH:process.env.PATH,
    NODE_ENV:'test',DISPATCH_BIND_HOST:'127.0.0.1',PORT:String(dispatchPort),BOOKING_INTAKE_STAGING_ENABLED:'true',BOOKING_SCHEMA_STAGING_ENABLED:'true',
    BOOKING_SERVICE_SECRET:serviceKey,DISPATCH_DATABASE_URL:databaseUrl,DISPATCH_SESSION_SECRET:hex(),DISPATCH_ADMIN_PASSWORD:admin,
    ...(approvalEnabled?{APPROVAL_PAYMENT_ENABLED:'true',APPROVAL_PAYMENT_SERVICE_SECRET:approvalSecret,RENDER_EXTERNAL_URL:'https://pimentel-dispatch-qa-isolated.onrender.com'}:{})},
    stdio:['ignore','pipe','inherit']});
  const origin='http://127.0.0.1:'+dispatchPort;
  await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>fail(Error('Isolated dispatch startup timed out')),15000);
   function cleanup(){clearTimeout(timer);child.off('exit',exit);child.off('error',fail);child.stdout.off('data',onData);}
   function fail(error){cleanup();reject(error);}
   function exit(){fail(Error('Isolated dispatch stopped before readiness'));}
   function onData(data){if(String(data).includes('HTTP listener ready')){cleanup();child.stdout.resume();resolve();}}
   child.once('exit',exit);child.once('error',fail);child.stdout.on('data',onData);
  });
  const ready=async()=>{const r=await fetch(origin+'/ready',{signal:AbortSignal.timeout(1500)});return r.ok&&(await r.json()).ready===true;};
  for(let i=0;i<100&&!await ready().catch(()=>false);i++)await sleep(100);
  if(!await ready())throw Error('Isolated dispatch did not become ready');
  db=new Pool({connectionString:databaseUrl});
  db.on('error',error=>console.error('QA database connection:',error.code||error.name));
  await db.query(`CREATE TABLE qa_confirmation_capture(reference text, role text, recipient text, subject text,message text, PRIMARY KEY(reference,role))`);
  const receive=async(service,booking)=>{
   const round=service==='round_trip';
   const route=round?'/booking-staging/round-trip-intake':'/booking-staging/intake';
   const payload=round?{...booking,stripePaid:true}:{...booking,payment:'coordinate',
     details:'PAYMENT RECEIVED THROUGH STRIPE / PAGO RECIBIDO POR STRIPE\n'+booking.details};
   const r=await fetch(origin+route,{method:'POST',signal:AbortSignal.timeout(4000),
    headers:{'Content-Type':'application/json','X-Booking-Service-Key':serviceKey},body:JSON.stringify(payload)});
   return r.status;
  };
  let cookie;
  const checkInbox=async(ref,round)=>{
   const init=async()=>{
    const r=await fetch(origin+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({role:'admin',password:admin}),signal:AbortSignal.timeout(3000)});
    if(!r.ok||!r.headers.get('set-cookie'))throw Error('Isolated admin sign-in failed');
    cookie=r.headers.get('set-cookie').split(';')[0];
   };
   if(!cookie)await init();
   let p=await fetch(origin+(round?'/booking-staging/round-trip/inbox':'/booking-staging/inbox'),
     {headers:{cookie},signal:AbortSignal.timeout(3000)});
   if(!p.ok){cookie=null;throw Error('Isolated admin inbox unavailable');}
   let j=await p.json();return (round?j.bookings:j).filter(b=>b.reference===ref).length;
  };
  const approvalProxy=approvalEnabled?async(route,key,body)=>{
   const hash=x=>createHash('sha256').update(x).digest();
   if(!timingSafeEqual(hash(key||''),hash(approvalSecret)))return {status:403,body:'{}'};
   const r=await fetch(origin+route,{method:'POST',signal:AbortSignal.timeout(15000),
    headers:{'Content-Type':'application/json','X-Booking-Service-Key':approvalSecret},body:JSON.stringify(body)});
   return {status:r.status,body:await r.text()};
  }:null;
  const checkApprovalInbox=async ref=>{
   if(!cookie)await checkInbox(ref,false);
   const r=await fetch(origin+'/approval-payment-admin/inbox',{headers:{cookie},signal:AbortSignal.timeout(3000)});
   if(!r.ok)throw Error('Isolated approval admin inbox not ready');
   return (await r.json()).bookings.filter(b=>b.reference===ref).length;
  };
  const runApprovalAdmin=async(ref,action)=>{
   await checkApprovalInbox(ref);
   const r=await fetch(origin+'/approval-payment-admin/'+ref+'/'+action,{method:'POST',headers:{cookie,Origin:origin,'Content-Type':'application/json'},
     body:JSON.stringify(action==='approve'?{confirmCharge:true}:{confirmCompanyCancellation:true}),signal:AbortSignal.timeout(40000)});
   return {status:r.status,body:await r.text()};
  };
  listener=await new Promise(resolve=>{
    const srv=api({...options,db,receive,ready,checkInbox,approvalProxy,checkApprovalInbox,runApprovalAdmin}).listen(testOptions?0:(Number(process.env.PORT)||10000),testOptions?'127.0.0.1':'0.0.0.0',()=>resolve(srv));
  });
  console.log('Isolated dispatch QA ready; no external notifications');
  return {listener,close,admin,origin};
 }catch(e){await close();throw e}
}
if(require.main===module)start().then(({close})=>{
 for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>close().finally(()=>process.exit(0)));
}).catch(e=>{console.error('Isolated QA startup failed:',e.code||e.name,e.message);process.exitCode=1});
module.exports={start,api};
