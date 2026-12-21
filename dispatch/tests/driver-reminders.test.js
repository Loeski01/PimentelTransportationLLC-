'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {SCHEMA,config,makeSender,sendNext,mount}=require('../driver-reminders');

test('off by default, independently gated from administrator alerts',()=>{
  assert.equal(config({DISPATCH_ADMIN_ALERTS_ENABLED:'true'}),null);
  assert.equal(config({DISPATCH_DRIVER_REMINDERS_ENABLED:'yes'}),null);
  assert.deepEqual(config({DISPATCH_DRIVER_REMINDER_ENROLLMENT_ENABLED:'true'}),{
    enabled:false,enrollment:true,apiKey:undefined,sender:null
  });
  assert.throws(()=>makeSender({sender:'+18775550100'}),/not configured/);
});
test('Brevo transactional transport uses Boston time and contains no passenger details',async()=>{
  const calls=[];
  const send=makeSender({apiKey:'test-not-a-secret',sender:'+18775550100',fetchImpl:async(url,req)=>{
    calls.push({url,body:JSON.parse(req.body)});
    return {ok:true};
  }});
  assert.equal(await send({phone:'+16175550100',pickupAt:'2026-12-18T11:15:00Z',passenger:'Do not include'}),'accepted');
  assert.deepEqual(calls,[{
    url:'https://api.brevo.com/v3/transactionalSMS/send',
    body:{sender:'18775550100',recipient:'16175550100',type:'transactional',unicodeEnabled:false,
      content:'Pimentel Transportation: You have a trip scheduled for 6:15 AM (Boston time). Open Dispatch for details.'}
  }]);
});
test('durable claim is written before recheck and send; a retry never calls provider again',async()=>{
  const steps=[];
  let claimed=false;
  const db={
    async query(sql){
      assert.match(sql,/ON CONFLICT DO NOTHING/);
      steps.push('claim');
      if(claimed)return {rows:[]};
      claimed=true;return {rows:[{trip_id:'1',driver_id:'2',pickup_at:'2026-12-18 11:15:00+00'}]};
    },
    async connect(){
      return {release(){steps.push('release');},async query(sql,args){
        if(sql.includes('FOR UPDATE OF')){steps.push('recheck');return {rows:[{phone:'+16175550100',pickup_at:args[2]}]};}
        if(sql.includes('UPDATE')){steps.push(args[3]);return {};}
        steps.push(sql);
      }};
    }
  };
  const send=async()=>{steps.push('send');throw new Error('timeout');};
  assert.equal(await sendNext({db,send}),'unknown');
  assert.equal(await sendNext({db,send}),null);
  assert.deepEqual(steps,['claim','BEGIN','recheck','send','unknown','COMMIT','release','claim']);
});

const pglite=process.env.DRIVER_REMINDER_TEST_PGLITE;
test('disposable PostgreSQL + HTTP: only admin can bind opt-in, reassign/drop/shift are rechecked, and same occurrence never resends',{skip:!pglite},async()=>{
  const {PGlite}=require(pglite);
  const express=require('express');
  const database=new PGlite();
  await database.exec(`
    CREATE TABLE dispatch_drivers(id BIGINT PRIMARY KEY,display_name TEXT NOT NULL,active BOOLEAN NOT NULL);
    CREATE TABLE dispatch_trips(id BIGINT PRIMARY KEY,driver_id BIGINT REFERENCES dispatch_drivers(id),
      pickup_at TIMESTAMPTZ NOT NULL,status TEXT NOT NULL,arrived_at TIMESTAMPTZ);
    INSERT INTO dispatch_drivers VALUES(1,'Fixture 1',true),(2,'Fixture 2',true),(3,'Fixture 3',false);
  `+SCHEMA);
  const query=async(sql,params)=>{const q=await database.query(sql,params);return {...q,rowCount:q.rows.length||q.affectedRows||0};};
  const db={query,connect:async()=>({query,release(){}})};
  const app=express();
  app.use(express.json());
  // Fixtures only: emulate the app's existing authenticated roles.
  mount(app,{db,requireAdmin:(req,res,next)=>req.get('x-fixture-role')==='admin'?next():res.sendStatus(403),
    requireDriver:(req,res,next)=>{if(req.get('x-fixture-role')!=='driver')return res.sendStatus(403);req.driver={id:1};next();}});
  const server=await new Promise(resolve=>{const x=app.listen(0,'127.0.0.1',()=>resolve(x));});
  const base='http://127.0.0.1:'+server.address().port;
  const admin='/dispatch/admin/driver-reminders';
  const request=(route,role,method='GET',body)=>fetch(base+route,{method,headers:{'x-fixture-role':role,'content-type':'application/json'},body:JSON.stringify(body)});
  const internal=async(id,phone)=>request(admin+'/'+id,'admin','PUT',{phone,consentConfirmed:true});
  const calls=[];
  const send=async e=>{calls.push(e.phone);return 'accepted';};
  async function trip(id,driver=1,status='accepted',delta='59 minutes 40 seconds'){
    await query('INSERT INTO dispatch_trips VALUES($1,$2,clock_timestamp()+$3::interval,$4,NULL)',[id,driver,delta,status]);
  }
  try{
    await trip(10);
    assert.equal(await sendNext({db,send}),null);
    assert.equal((await request(admin,'driver')).status,403);
    assert.equal((await request(admin+'/1','admin','PUT',{phone:'6175550100'})).status,400);
    assert.equal((await internal(3,'6175550102')).status,404);
    assert.equal((await internal(1,'6175550100')).status,200);
    assert.equal((await internal(2,'6175550101')).status,200);
    assert.equal((await request('/dispatch/driver/reminders','driver').then(r=>r.json())).enabled,true);
    assert.equal(await sendNext({db,send}), 'accepted');
    assert.equal(await sendNext({db,send}),null); // restart/worker duplicate path
    assert.deepEqual(calls,['+16175550100']);
    await trip(11,1,'assigned');
    await trip(12,1,'accepted','61 minutes');
    await trip(13,1,'accepted','58 minutes');
    assert.equal(await sendNext({db,send}),null);
    await trip(14);
    assert.equal(await sendNext({db,send,beforeRecheck:()=>query("UPDATE dispatch_trips SET status='cancelled' WHERE id=14")}), 'skipped');
    await trip(15);
    assert.equal(await sendNext({db,send,beforeRecheck:()=>query("UPDATE dispatch_trips SET pickup_at=pickup_at+interval '2 hours' WHERE id=15")}), 'skipped');
    await trip(16);
    assert.equal(await sendNext({db,send,beforeRecheck:()=>query("UPDATE dispatch_trips SET driver_id=2,status='assigned' WHERE id=16")}), 'skipped');
    await query("UPDATE dispatch_trips SET status='accepted' WHERE id=16");
    assert.equal(await sendNext({db,send}), 'accepted');
    assert.equal(calls.at(-1),'+16175550101');
    await trip(17);
    assert.equal(await sendNext({db,send,beforeRecheck:async()=>{
      assert.equal((await request('/dispatch/driver/reminders','driver','DELETE')).status,200);
    }}), 'skipped');
    assert.equal((await request('/dispatch/driver/reminders','driver').then(r=>r.json())).enabled,false);
    assert.equal(calls.length,2);
  }finally{await new Promise(resolve=>server.close(resolve));await database.close();}
});
