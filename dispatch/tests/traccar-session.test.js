'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const session=require('express-session');
const {createLiveGpsRouter}=require('../live-gps');

// Real signed browser cookies and express-session store, synthetic trip and GPS data.
// No external server, production database, credentials, or hardware required.
async function fixture(run){
  let current=Date.now(),tripActive=true,gate=null;
  const driverTrips=new Map([['7','31'],['8','32']]);
  const store=new session.MemoryStore();
  const app=express();app.use(express.json());
  app.use(session({store,secret:'synthetic-test-secret-not-used-in-production',resave:false,saveUninitialized:false,
    cookie:{httpOnly:true,sameSite:'lax',maxAge:8*60*60*1000}}));
  app.post('/test/login',(req,res)=>{
    req.session.role=req.body.role;req.session.userId=req.body.id;
    req.session.save(err=>err?res.sendStatus(500):res.sendStatus(204));
  });
  app.post('/test/logout',(req,res)=>req.session.destroy(err=>res.sendStatus(err?500:204)));
  const role=expected=>(req,res,next)=>{
    if(req.session?.role!==expected||!req.session.userId)return res.sendStatus(403);
    if(expected==='driver')req.driver={id:req.session.userId};next();
  };
  const db={async query(sql,params){
    if(sql.includes('WHERE t.id=$1')){
      if(gate){const g=gate;gate=null;g.enter();await g.wait;}
      return {rows:tripActive&&driverTrips.get(params[1])===params[0]?[{id:params[0]}]:[]};
    }
    return {rows:tripActive?[...driverTrips].filter(([d])=>params[0].includes(d))
      .map(([d,t])=>({driver_id:d,trip_id:t,display_name:'Synthetic '+d,status:'started'})):[]};
  }};
  app.use(createLiveGpsRouter({db,requireAdmin:role('admin'),requireDriver:role('driver'),
    enabled:true,pilotDriverIds:'7,8',traccarEnabled:true,traccarPilotIds:'7',now:()=>current}));
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const request=async(path,body,cookie)=>{
    const resp=await fetch('http://127.0.0.1:'+server.address().port+path,{
      method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},
      body:body===undefined?undefined:JSON.stringify(body)});
    const txt=await resp.text();let data;try{data=JSON.parse(txt)}catch{data=txt}
    return {status:resp.status,data,cookie:resp.headers.get('set-cookie')?.split(';')[0]};
  };
  const login=async(role,id)=>{
    const r=await request('/test/login',{role,id});assert.equal(r.status,204);assert.ok(r.cookie);return r.cookie;
  };
  const form=async(key,patch={})=>{
    const body=new URLSearchParams({id:key,lat:'42.36',lon:'-71.05',timestamp:String(Math.floor(current/1000)),accuracy:'9',...patch});
    return fetch('http://127.0.0.1:'+server.address().port+'/live-gps/traccar',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body}).then(r=>r.status);
  };
  const start=async(cookie,tripId='31')=>request('/driver/live-gps/traccar/start',{tripId,consent:true,consentVersion:'driver-gps-traccar-v1'},cookie);
  const packet=key=>({device_id:key,location:{coords:{latitude:42.36,longitude:-71.05,accuracy:9},timestamp:new Date(current).toISOString()}});
  const receive=key=>request('/live-gps/traccar',packet(key));
  const blockTrip=()=>{
    let enter,release;const entered=new Promise(r=>{enter=r}),wait=new Promise(r=>{release=r});gate={enter,wait};return {entered,release};
  };
  try{await run({request,login,start,receive,form,blockTrip,tick:ms=>{current+=ms;},end:()=>{tripActive=false;},switchDriver:()=>{driverTrips.set('7','99')}})}
  finally{if(gate){gate.enter();gate=null;}await new Promise(r=>server.close(r));}
}
const row=(result,id='7')=>result.data.drivers.find(d=>d.driverId===id);
test('real signed login permits private packet without a browser cookie; logout destroys its authorization',()=>fixture(async({request,login,start,receive,tick})=>{
  const driver=await login('driver','7'),admin=await login('admin','a'),other=await login('driver','8');
  assert.equal((await start(undefined)).status,403);
  assert.equal((await start(admin)).status,403);
  assert.equal((await start(other)).status,403);
  assert.equal((await request('/driver/live-gps/config',undefined,other)).data.traccarEnabled,false);
  const {data:{deviceId}}=await start(driver);
  assert.equal((await receive(deviceId)).status,200);
  assert.equal((await request('/admin/live-gps',undefined,driver)).status,403);
  assert.equal(row(await request('/admin/live-gps',undefined,admin)).state,'live');
  // Another driver's valid session cannot revoke the assigned driver's trip.
  assert.equal((await request('/driver/live-gps/traccar/stop',{tripId:'31'},other)).status,204);
  assert.equal(row(await request('/admin/live-gps',undefined,admin)).state,'live');
  assert.equal((await request('/test/logout',{},driver)).status,204);
  tick(20_000);
  assert.equal((await receive(deviceId)).status,403);
  assert.equal(row(await request('/admin/live-gps',undefined,admin)).point,null);
  const relogin=await login('driver','7');
  const renewed=(await start(relogin)).data.deviceId;assert.notEqual(renewed,deviceId);
  assert.equal((await receive(deviceId)).status,403);
  assert.equal((await receive(renewed)).status,200);
}));
test('revocation during a slow DB lookup cannot resurrect sharing; in-flight duplicate is refused',()=>fixture(async({request,login,start,receive,blockTrip})=>{
  const driver=await login('driver','7'),admin=await login('admin','a');
  const key=(await start(driver)).data.deviceId;
  const q=blockTrip();const pending=receive(key);
  await q.entered;
  try{
    assert.equal((await receive(key)).status,429);
    assert.equal((await request('/driver/live-gps/traccar/stop',{tripId:'31'},driver)).status,204);
  }finally{q.release()}
  assert.equal((await pending).status,403);
  assert.equal(row(await request('/admin/live-gps',undefined,admin)).point,null);
}));
test('logout during a slow database check rejects a packet before recording its position',()=>fixture(async({request,login,start,receive,blockTrip})=>{
  const driver=await login('driver','7'),admin=await login('admin','a');
  const key=(await start(driver)).data.deviceId;
  const q=blockTrip();const pending=receive(key);await q.entered;
  try{assert.equal((await request('/test/logout',{},driver)).status,204)}finally{q.release()}
  assert.equal((await pending).status,403);
  assert.equal(row(await request('/admin/live-gps',undefined,admin)).point,null);
}));
test('active session with reassigned or completed trip loses its original key even with fresh GPS',()=>fixture(async({request,login,start,receive,tick,switchDriver,end})=>{
  const driver=await login('driver','7'),admin=await login('admin','a');
  const key=(await start(driver)).data.deviceId;
  assert.equal((await receive(key)).status,200);tick(20_000);
  switchDriver();assert.equal((await receive(key)).status,403);
  assert.equal(row(await request('/admin/live-gps',undefined,admin)).tripId,'99');
  assert.equal(row(await request('/admin/live-gps',undefined,admin)).point,null);
  const newKey=(await start(driver,'99')).data.deviceId;
  assert.equal((await receive(newKey)).status,200);
  end();tick(20_000);
  assert.equal((await receive(newKey)).status,403);
  assert.deepEqual((await request('/admin/live-gps',undefined,admin)).data.drivers,[]);
}));
test('six-hour hard cap cannot be extended by continuously refreshed valid positions',()=>fixture(async({login,start,receive,tick,request})=>{
  const driver=await login('driver','7'),admin=await login('admin','a'),key=(await start(driver)).data.deviceId;
  // 6 hours in synthetic time, no actual waiting or live data.
  assert.equal((await receive(key)).status,200);
  for(let i=1;i<216;i++){tick(100_000);assert.equal((await receive(key)).status,200)}
  tick(100_000);
  assert.equal((await receive(key)).status,403);
  assert.equal(row(await request('/admin/live-gps',undefined,admin)).point,null);
}));

test('real form transport: source identified, stale packets rejected, no query credentials and only explicit pilot allowed',()=>fixture(async({request,login,start,receive,form,tick})=>{
 const driver=await login('driver','7'),admin=await login('admin','a'),other=await login('driver','8');
 assert.equal((await start(other,'32')).status,403);
 const key=(await start(driver)).data.deviceId;tick(2000);
 assert.equal(await form(key),200);
 const r=row(await request('/admin/live-gps',undefined,admin));
 assert.equal(r.source,'traccar');assert.equal(r.state,'live');
 assert.equal(await form(key),429);
 tick(130_000);assert.equal(await form(key),403);
 assert.equal(row(await request('/admin/live-gps',undefined,admin)).point,null);
}));

test('a new authenticated session of the same driver can revoke its own old background authorization',()=>fixture(async({login,start,receive,request})=>{
 const first=await login('driver','7'),sameDriver=await login('driver','7');
 const key=(await start(first)).data.deviceId;assert.equal((await receive(key)).status,200);
 assert.equal((await request('/driver/live-gps/traccar/stop',{tripId:'31'},sameDriver)).status,204);
 assert.equal((await receive(key)).status,403);
}));
