'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const express=require('express');
const {Pool}=require('pg');
const {schema,statusSelect,registerPaymentLedger}=require('../booking-payment-ledger');
const local=process.env.LOCAL_BOOKING_PAYMENT_TEST;
function localURL(value){const u=new URL(value);if(u.protocol!=='postgresql:'||u.hostname!=='127.0.0.1')throw Error('Use an isolated loopback test database');return u.href;}
test('isolated PostgreSQL booking, asynchronous payment, rejection and single refund queue',{skip:!local},async()=>{
 const connectionString=localURL(local),name='advance_test_'+require('node:crypto').randomBytes(6).toString('hex');
 const root=new Pool({connectionString});
 const db=new Pool({connectionString,options:'-c search_path='+name});
 const key='test-only';
 const a=express();a.use(express.json());
 const guard=(req,res,next)=>req.get('test-auth')===key?next():res.sendStatus(403);
 const admin=(req,res,next)=>req.get('test-auth')==='admin-only'?next():res.sendStatus(403);
 registerPaymentLedger(a,{db,auth:guard,requireAdmin:admin,roundTripProduction:true});
 a.use((err,req,res,next)=>{console.error(err);res.sendStatus(500);});
 const server=a.listen(0,'127.0.0.1');
 await new Promise(r=>server.once('listening',r));
 const base='http://127.0.0.1:'+server.address().port;
 const post=(p,body={},auth=key)=>fetch(base+p,{method:'POST',headers:{'content-type':'application/json','test-auth':auth},body:JSON.stringify(body)});
 const pt=n=>'PT-'.padEnd(19,String(n));
 const read=async(reference)=>(await db.query('SELECT status'+statusSelect(true)+' FROM '+(reference===pt(3)?'pt_customer_bookings':'booking_requests')+' b WHERE reference=$1',[reference])).rows[0];
 try{
  await root.query('CREATE SCHEMA '+name);
  await db.query(schema);
  await db.query(`CREATE TABLE booking_requests(reference text PRIMARY KEY,status text,fare_cents integer,tip_cents integer,updated_at timestamptz default now());
    CREATE TABLE pt_customer_bookings(reference text PRIMARY KEY,status text,fare_cents integer,tip_cents integer,trip_type text,version integer,updated_at timestamptz default now());
    CREATE TABLE dispatch_trips(id bigserial PRIMARY KEY,booking_reference text,status text,updated_at timestamptz DEFAULT now());
    CREATE TABLE dispatch_trip_audit(trip_id bigint,actor_role text,actor_id text,action text);`);
  await db.query("INSERT INTO booking_requests VALUES($1,'received',12000,1000),($2,'received',12000,0),($3,'received',12000,0)",[pt(1),pt(2),pt(4)]);
  await db.query("INSERT INTO pt_customer_bookings VALUES($1,'pending',12000,0,'round_trip',1)",[pt(3)]);
  assert.equal((await post('/payments/reserve',{reference:pt(1),amount:13000,mode:'one_way'},'wrong')).status,403);
  assert.equal((await post('/payments/reserve',{reference:pt(1),amount:1,mode:'one_way'})).status,400);
  assert.equal((await post('/payments/reserve',{reference:pt(1),amount:12000,mode:'one_way'})).status,409);
  for(const [n,mode,amount] of [[1,'one_way',13000],[2,'hourly',12000],[3,'round_trip',12000]]){
   const reference=pt(n),session='cs_test_000'+n,intent='pi_test_000'+n;
   assert.equal((await post('/payments/reserve',{reference,mode,amount})).status,200);
   assert.equal((await post('/payments/attach',{reference,session})).status,200);
   assert.equal((await read(reference)).payment_status,'checkout_pending');
   if(n===2){
    assert.equal((await post('/'+reference+'/reject',{},'admin-only')).status,200);
   }
   assert.equal((await post('/payments/paid',{reference,mode,amount,session,intent})).status,200);
   const row=await read(reference);
   assert.equal(row.status,n===3?'pending':n===2?'cancelled':'received');
   assert.equal(row.payment_status,n===2?'refund_pending':'paid');
   assert.equal((await post('/payments/paid',{reference,mode,amount,session,intent:'pi_wrong_999'})).status,409);
  }
  await db.query("UPDATE booking_requests SET status='transferred' WHERE reference=$1",[pt(1)]);
  await db.query("UPDATE pt_customer_bookings SET status='dispatched' WHERE reference=$1",[pt(3)]);
  await db.query("INSERT INTO dispatch_trips(booking_reference,status) VALUES ($1,'pending'),($2,'pending'),($3,'approved')",[pt(1),pt(3)+'-OUTBOUND',pt(3)+'-RETURN']);
  assert.equal((await post('/round-trip/'+pt(3)+'/reject',{},'admin-only')).status,409);
  await db.query("UPDATE dispatch_trips SET status='pending' WHERE status='approved'");
  assert.equal((await post('/'+pt(1)+'/reject')).status,403);
  assert.equal((await post('/'+pt(1)+'/reject',{},'admin-only')).status,200);
  assert.equal((await post('/round-trip/'+pt(3)+'/reject',{},'admin-only')).status,200);
  assert.deepEqual(await read(pt(3)),{status:'cancelled',payment_status:'refund_pending'});
  assert.equal((await db.query("SELECT * FROM dispatch_trip_audit WHERE action='rejected'")).rowCount,3);
  const claims=await Promise.all(Array.from({length:5},async()=>((await (await post('/payments/claim')).json()).item)));
  const paid=claims.filter(Boolean);assert.equal(paid.length,3);
  assert.equal(new Set(paid.map(x=>x.reference)).size,3);
  const item=paid.find(i=>i.reference===pt(1));assert.equal(item.amount,13000);
  assert.equal((await post('/payments/refund-result',{reference:item.reference,intent:item.intent,refund:'re_test_0001',status:'succeeded'})).status,200);
  assert.deepEqual(await read(pt(1)),{status:'cancelled',payment_status:'refunded'});
  assert.equal((await post('/'+pt(1)+'/reject',{},'admin-only')).status,409);
  assert.equal((await post('/'+pt(4)+'/reject',{},'admin-only')).status,200);
  assert.equal((await post('/payments/reserve',{reference:pt(4),amount:12000,mode:'one_way'})).status,409);
 }finally{
  await new Promise(r=>server.close(r));
  await db.end();
  try{await root.query('DROP SCHEMA IF EXISTS '+name+' CASCADE');}finally{await root.end();}
 }
});
