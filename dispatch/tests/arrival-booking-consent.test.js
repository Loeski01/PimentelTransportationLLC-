'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const express=require('express');
const {router}=require('../booking-staging-router');
const {createDispatchRouter}=require('../router');
const candidate=process.env.ARRIVAL_SMS_TEST_PGLITE;
test('web consent reaches only the matching passenger trip and never duplicates', {skip:!candidate},async()=>{
 const {PGlite}=require(candidate);
 const database=new PGlite();
 const query=async(sql,args)=>{const r=await database.query(sql,args);return {rows:r.rows,rowCount:r.rows.length||r.affectedRows||0};};
 const db={query,connect:async()=>({query,release(){}})};
 await database.exec(fs.readFileSync(require.resolve('../schema.sql'),'utf8'));
 await database.exec(fs.readFileSync(require.resolve('../../round-trip/postgres-schema-draft.sql'),'utf8'));
 const start=fs.readFileSync(require.resolve('../app.js'),'utf8');
 await database.exec(start.match(/CREATE TABLE IF NOT EXISTS booking_requests \([\s\S]+?DEFAULT NOW\(\), transferred_at TIMESTAMPTZ\)/)[0]
   .replace('fare_cents INTEGER NOT NULL','fare_cents INTEGER'));
 await database.exec(`
   ALTER TABLE booking_requests ADD COLUMN source_vehicle TEXT;
   ALTER TABLE booking_requests ADD COLUMN arrival_sms_consent_phone TEXT;
   ALTER TABLE booking_requests ADD COLUMN driver_operational_details JSONB;
   ALTER TABLE booking_requests ADD COLUMN stops TEXT[] NOT NULL DEFAULT '{}'::text[];
   ALTER TABLE dispatch_trips ADD COLUMN booking_reference TEXT;
   CREATE UNIQUE INDEX dispatch_trips_booking_reference_unique ON dispatch_trips(booking_reference) WHERE booking_reference IS NOT NULL;
   CREATE TABLE dispatch_arrival_sms (trip_id BIGINT PRIMARY KEY,status TEXT,message_id TEXT,updated_at TIMESTAMPTZ DEFAULT NOW());
   INSERT INTO dispatch_drivers(display_name,pin_hash) VALUES ('Fixture','not-a-secret');
 `);
 const app=express(), sms=[];
 app.use(express.json());
 const admin=(req,res,next)=>{req.session={userId:1};next();};
 const driver=(req,res,next)=>{req.driver={id:1};next();};
 app.use('/booking',router({db,secret:'test-secret-safe-to-use-in-fixtures'.repeat(2),requireAdmin:admin,roundTripProduction:true}));
 app.use('/dispatch',createDispatchRouter({db,requireAdmin:admin,requireDriver:driver,sendArrivalSms:async args=>{sms.push(args);return {messageId:'simulated'};}}));
 const server=app.listen(0,'127.0.0.1');
 await new Promise(r=>server.once('listening',r));
 const post=(route,data)=>fetch('http://127.0.0.1:'+server.address().port+route,{method:'POST',headers:{'content-type':'application/json','x-booking-service-key':'test-secret-safe-to-use-in-fixtures'.repeat(2)},body:JSON.stringify(data??{})});
 const body={name:'Example Fixture',phone:'617-555-0100',email:'fixture@example.com',from:'Boston',to:'Logan',date:'2027-01-10',time:'12:30',tier:'luxury',payment:'coordinate',fareCents:8000,tipCents:0};
 try{
  for(const [ref,scope,round,alter,expected] of [
   ['PT-TESTYES','arrival-sms-en-v1',false,false,1],
   ['PT-TEST-NO',undefined,false,false,0],
   ['PT-TEST-CHANGED','arrival-sms-en-v1',false,true,0],
   ['PT-TEST-ROUND','arrival-sms-en-v1',true,false,2]
  ]){
   const intake=await post(round?'/booking/round-trip-intake':'/booking/intake',
     {...body,reference:ref,arrivalSmsConsentVersion:scope,...(round?{returnDate:'2027-01-12',returnTime:'13:20',extrasCents:0}:{})});
   assert.equal(intake.status,201,await intake.text());
   const x=await post('/booking/'+(round?'round-trip/':'')+ref+'/send-to-dispatch');
   assert.equal(x.status,round?201:200,await x.text());
   const found=await db.query('SELECT * FROM dispatch_trips WHERE booking_reference=$1 OR booking_reference IN ($2,$3)',[ref,ref+'-OUTBOUND',ref+'-RETURN']);
   assert.equal(found.rowCount,round?2:1);
   const before=sms.length;
   for(const row of found.rows){
    assert.equal(Boolean(row.arrival_sms_consented_at),Boolean(scope));
    await db.query("UPDATE dispatch_trips SET status='accepted',driver_id=1,on_my_way_at=now(),passenger_phone=$2 WHERE id=$1",[row.id,alter?'+16175550199':'+16175550100']);
    assert.equal((await post('/dispatch/driver/trips/'+row.id+'/arrive')).status,200);
    assert.equal((await post('/dispatch/driver/trips/'+row.id+'/arrive')).status,409);
   }
   assert.equal(sms.length-before,expected);
  }
 }finally{
  await new Promise(r=>server.close(r));await database.close();
 }
});
