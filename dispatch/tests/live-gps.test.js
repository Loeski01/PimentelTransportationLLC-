'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const {createLiveGpsRouter,validPosition,CONSENT}=require('../live-gps');
async function fixture(run,{enabled=true,ids='7',traccarEnabled=false}={}){
  let current=Date.now(),active=true,driverId='7',trip='31',sessionValid=true;
  const db={query:async(sql,params)=>{
    assert.doesNotMatch(sql,/passenger_|fare|phone|payment/i);
    if(sql.includes('WHERE t.id=$1')){
      assert.match(sql,/d\.active=TRUE/);assert.match(sql,/on_my_way_at IS NOT NULL/);
      return {rows:active&&params[0]===trip&&params[1]===driverId?[{id:trip}]:[]};
    }
    assert.match(sql,/d\.id=ANY/);assert.match(sql,/d\.active=TRUE/);
    return {rows:active&&params[0].includes(driverId)?[{driver_id:driverId,display_name:'Pilot',trip_id:trip}]:[]};
  }};
  const role=expected=>(req,res,next)=>{
    if(req.get('x-role')!==expected)return res.sendStatus(403);
    req.driver={id:req.get('x-driver')||'7'};req.sessionID=req.get('x-session')||'session-a';next();
  };
  const app=express();app.use(express.json());app.use(createLiveGpsRouter({db,requireAdmin:role('admin'),requireDriver:role('driver'),enabled,pilotDriverIds:ids,traccarEnabled,externalSessionIsActive:async()=>sessionValid,now:()=>current}));
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const request=async(path,body,role='driver',who='7',session='session-a')=>{
    const resp=await fetch('http://127.0.0.1:'+server.address().port+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','x-role':role,'x-driver':who,'x-session':session},body:body?JSON.stringify(body):undefined});
    const txt=await resp.text();let data;try{data=JSON.parse(txt);}catch{data=txt;}
    return {status:resp.status,data,cache:resp.headers.get('cache-control')};
  };
  const start=async()=>request('/driver/live-gps/start',{tripId:trip,consent:true,consentVersion:CONSENT});
  const traccarStart=async()=>request('/driver/live-gps/traccar/start',{tripId:trip,consent:true,consentVersion:'driver-gps-traccar-v1'});
  const packet=deviceId=>({device_id:deviceId,location:{coords:{latitude:42.36,longitude:-71.05,accuracy:9},timestamp:new Date(current).toISOString(),battery:{level:0.3}}});
  const traccarForm=async(deviceId)=>fetch('http://127.0.0.1:'+server.address().port+'/live-gps/traccar',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({id:deviceId,lat:'42.36',lon:'-71.05',accuracy:'9.0',timestamp:String(Math.floor(current/1000)),altitude:'10.0',speed:'15.2',bearing:'30.0',batt:'85.0',charge:'false'})});
  const point=token=>({token,longitude:-71.05,latitude:42.36,accuracy:9,observedAt:current});
  try{await run({request,start,point,traccarStart,packet,traccarForm,expireSession:()=>{sessionValid=false;},tick:ms=>{current+=ms;},end:()=>{active=false;},reassign:()=>{driverId='8';}})}
  finally{await new Promise(r=>server.close(r));}
}
test('disabled by default or missing pilot allowlist',async()=>{
  for(const opts of [{enabled:false},{ids:''}]){
    await fixture(async({request,start})=>{
      assert.equal((await request('/driver/live-gps/config')).data.enabled,false);
      assert.equal((await start()).status,403);
      assert.deepEqual((await request('/admin/live-gps',null,'admin')).data,{enabled:false,drivers:[]});
    },opts);
  }
});
test('explicit per-trip opt-in, role and session isolation, no phone data',()=>fixture(async({request,start,point})=>{
  assert.equal((await request('/admin/live-gps')).status,403);
  assert.equal((await request('/driver/live-gps/start',{tripId:'31',consent:false,consentVersion:CONSENT})).status,400);
  assert.equal((await request('/driver/live-gps/start',{tripId:'32',consent:true,consentVersion:CONSENT})).status,409);
  assert.equal((await request('/driver/live-gps/start',{tripId:'31',consent:true,consentVersion:CONSENT},'driver','8')).status,403);
  const s=await start();assert.equal(s.status,200);const token=s.data.token;
  assert.equal((await request('/driver/live-gps/position',point(token),'driver','7','session-b')).status,409);
  assert.equal((await request('/driver/live-gps/position',point('bad'))).status,409);
  assert.equal((await request('/driver/live-gps/position',point(token))).status,204);
  const admin=await request('/admin/live-gps',null,'admin');assert.equal(admin.status,200);
  assert.equal(admin.data.drivers[0].state,'live');assert.equal(admin.data.drivers[0].point.latitude,42.36);
  assert.match(admin.cache,/no-store/);assert.doesNotMatch(JSON.stringify(admin.data),/session-a|token|phone/);
  assert.equal((await request('/driver/live-gps/position',point(token))).status,429);
}));
test('stale points labeled, then discarded; old token cannot revive',()=>fixture(async({request,start,point,tick})=>{
  let s=await start();const token=s.data.token;
  assert.equal((await request('/driver/live-gps/position',point(token))).status,204);
  tick(46_000);
  assert.equal((await request('/admin/live-gps',null,'admin')).data.drivers[0].state,'stale');
  tick(75_000);
  const result=(await request('/admin/live-gps',null,'admin')).data.drivers[0];
  assert.equal(result.state,'not-sharing');assert.equal(result.point,null);
  assert.equal((await request('/driver/live-gps/position',point(token))).status,409);
}));
test('explicit stop and trip completion/reassignment remove points immediately from admin',()=>fixture(async({request,start,point,tick,end})=>{
  const s=await start();const token=s.data.token;await request('/driver/live-gps/position',point(token));
  assert.equal((await request('/driver/live-gps/stop',{token})).status,204);
  assert.equal((await request('/admin/live-gps',null,'admin')).data.drivers[0].point,null);
  assert.equal((await request('/driver/live-gps/position',point(token))).status,409);
  const again=await start();await request('/driver/live-gps/position',point(again.data.token));
  end();tick(20_000);
  assert.deepEqual((await request('/admin/live-gps',null,'admin')).data.drivers,[]);
  assert.equal((await request('/driver/live-gps/position',point(again.data.token))).status,409);
}));
test('reassignment never reveals previous driver',()=>fixture(async({request,start,point,reassign,tick})=>{
  const s=await start();await request('/driver/live-gps/position',point(s.data.token));
  reassign();tick(20_000);
  assert.deepEqual((await request('/admin/live-gps',null,'admin')).data.drivers,[]);
  assert.equal((await request('/driver/live-gps/position',point(s.data.token))).status,409);
}));
test('reject out-of-range or stale GPS readings',()=>{
  const now=Date.now();const p={latitude:42,longitude:-71,accuracy:12,observedAt:now};
  assert.equal(validPosition(p,now),true);
  for(const patch of [{latitude:91},{longitude:-181},{longitude:'-71'},{accuracy:-1},{observedAt:now-60_000},{observedAt:now+10_000}])assert.equal(validPosition({...p,...patch},now),false);
});
test('v2 pause labels the last point, rejects hidden updates, and expires without storing history',()=>fixture(async({request,start,point,tick})=>{
  const s=await start();const token=s.data.token;
  assert.equal((await request('/driver/live-gps/position',point(token))).status,204);
  tick(20_000);
  assert.equal((await request('/driver/live-gps/pause',{token},'driver','7','session-b')).status,204);
  assert.equal((await request('/admin/live-gps',null,'admin')).data.drivers[0].state,'live');
  assert.equal((await request('/driver/live-gps/pause',{token})).status,204);
  const paused=(await request('/admin/live-gps',null,'admin')).data.drivers[0];
  assert.equal(paused.state,'paused');assert.ok(paused.point);
  assert.equal((await request('/driver/live-gps/position',point(token))).status,409);
  tick(101_000);const expired=(await request('/admin/live-gps',null,'admin')).data.drivers[0];assert.equal(expired.point,null);
  const resumed=await start();assert.equal(resumed.status,200);assert.notEqual(resumed.data.token,token);
  assert.equal((await request('/driver/live-gps/position',point(resumed.data.token))).status,204);
}));
test('v2 paused point disappears immediately on explicit stop',()=>fixture(async({request,start,point})=>{
  const {data:{token}}=await start();await request('/driver/live-gps/position',point(token));await request('/driver/live-gps/pause',{token});
  await request('/driver/live-gps/stop',{token});const row=(await request('/admin/live-gps',null,'admin')).data.drivers[0];assert.equal(row.point,null);assert.equal(row.state,'not-sharing');
}));

test('Traccar independently disabled by default, also requires original pilot',()=>fixture(async({request,traccarStart,packet})=>{
  assert.equal((await request('/driver/live-gps/config')).data.traccarEnabled,false);
  assert.equal((await traccarStart()).status,403);
  assert.equal((await request('/live-gps/traccar',packet('a'.repeat(48)),'none')).status,403);
}));
test('Traccar needs explicit separate consent, pilot and active trip',()=>fixture(async({request,traccarStart,start})=>{
  for(const body of [{tripId:'31',consent:false,consentVersion:'driver-gps-traccar-v1'},{tripId:'31',consent:true,consentVersion:CONSENT}]){
    assert.equal((await request('/driver/live-gps/traccar/start',body)).status,400);
  }
  assert.equal((await request('/driver/live-gps/traccar/start',{tripId:'32',consent:true,consentVersion:'driver-gps-traccar-v1'})).status,409);
  assert.equal((await request('/driver/live-gps/traccar/start',{tripId:'31',consent:true,consentVersion:'driver-gps-traccar-v1'},'admin')).status,403);
  assert.equal((await request('/driver/live-gps/traccar/start',{tripId:'31',consent:true,consentVersion:'driver-gps-traccar-v1'},'driver','8')).status,403);
  assert.equal((await traccarStart()).status,200);
  assert.equal((await traccarStart()).status,409);
  assert.equal((await start()).status,409);
},{traccarEnabled:true}));
test('Traccar synthetic JSON and OsmAnd POST form lead to same admin map; never expose code or telemetry',()=>fixture(async({request,traccarStart,packet,traccarForm,tick})=>{
  const result=await traccarStart();const key=result.data.deviceId;
  assert.match(key,/^[a-f0-9]{48}$/);
  assert.equal((await request('/live-gps/traccar',packet('a'.repeat(48)),'none')).status,403);
  assert.equal((await request('/live-gps/traccar',packet(key),'none')).status,200);
  const admin=(await request('/admin/live-gps',null,'admin')).data;
  assert.equal(admin.drivers[0].source,'traccar'); assert.equal(admin.drivers[0].state,'live');
  assert.deepEqual(Object.keys(admin.drivers[0].point).sort(),['accuracy','latitude','longitude','observedAt']);
  assert.ok(!JSON.stringify(admin).includes(key));
  assert.equal((await request('/admin/live-gps',null,'driver')).status,403);
  assert.equal((await request('/live-gps/traccar',packet(key),'none')).status,429);
  tick(20_000);assert.equal((await traccarForm(key)).status,200);
  assert.equal((await request('/driver/live-gps/traccar/status')).data.active,true);
  assert.equal((await request('/admin/live-gps',null,'admin')).data.drivers[0].point.observedAt%1000,0);
  // Official client may register a notification token independently. No positions,
  // credentials or notification registration/remote control are accepted in this packet.
  assert.equal((await request('/live-gps/traccar',{id:key,notificationToken:'synthetic-notification-token'},'none')).status,400);
  assert.doesNotMatch(JSON.stringify((await request('/admin/live-gps',null,'admin')).data),/synthetic-notification-token/);
  assert.equal((await request('/live-gps/traccar?id='+key,packet(key),'none')).status,400);
},{traccarEnabled:true}));
test('Traccar stop, expired login, trip end, and reassignment revoke credentials',async()=>{
 for(const cause of ['stop','logout','end','reassign']){
  await fixture(async({request,traccarStart,packet,tick,end,reassign,expireSession})=>{
    const key=(await traccarStart()).data.deviceId;
    assert.equal((await request('/live-gps/traccar',packet(key),'none')).status,200);
    tick(20_000);
    if(cause==='stop')assert.equal((await request('/driver/live-gps/traccar/stop',{tripId:'31'})).status,204);
    else if(cause==='logout')expireSession();else if(cause==='end')end();else reassign();
    assert.equal((await request('/live-gps/traccar',packet(key),'none')).status,403);
    const listed=(await request('/admin/live-gps',null,'admin')).data.drivers;
    assert.ok(!listed.some(row=>row.point));
  },{traccarEnabled:true});
 }
});
test('Traccar setup timeout, stale positions, idle expiry and no replay',()=>fixture(async({request,traccarStart,packet,tick})=>{
  const old=(await traccarStart()).data.deviceId;tick(600_001);
  assert.equal((await request('/live-gps/traccar',packet(old),'none')).status,403);
  const key=(await traccarStart()).data.deviceId;
  const earlier=packet(key);earlier.location.timestamp=new Date(Date.parse(earlier.location.timestamp)-1).toISOString();
  assert.equal((await request('/live-gps/traccar',earlier,'none')).status,400);
  const stale=packet(key);tick(41_000);
  assert.equal((await request('/live-gps/traccar',stale,'none')).status,400);
  assert.equal((await request('/live-gps/traccar',packet(key),'none')).status,200);
  tick(120_001);
  assert.equal((await request('/live-gps/traccar',packet(key),'none')).status,403);
  assert.equal((await request('/admin/live-gps',null,'admin')).data.drivers[0].point,null);
},{traccarEnabled:true}));
