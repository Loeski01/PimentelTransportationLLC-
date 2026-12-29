'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const {createLiveGpsRouter,CONSENT}=require('../live-gps');
const {itinerary,createRouteLookup}=require('../live-gps-route');
const a='10 Main St, Boston, MA 02108',b='20 State St, Boston, MA 02109',stop='30 Park St, Boston, MA 02108';
const locations=[[ -71.06,42.36],[-71.055,42.362],[-71.05,42.365]];
function requests({ambiguous=false,badGeometry=false}={}){
 const calls=[];
 const request=async url=>{
  const u=new URL(url);calls.push(u);
  if(u.hostname==='geocoding.geo.census.gov'){
   const street=u.searchParams.get('street'),zip=u.searchParams.get('zip'),p=street==='10 Main St'?locations[0]:street==='30 Park St'?locations[1]:locations[2];
   const match={coordinates:{x:p[0],y:p[1]},matchedAddress:street+', Boston, MA '+zip,addressComponents:{state:'MA',city:'Boston',zip}};
   return {ok:true,json:async()=>({result:{addressMatches:ambiguous?[match,match]:[match]}})};
  }
  assert.equal(u.hostname,'router.project-osrm.org');
  assert.equal(u.searchParams.get('geometries'),'geojson');
  const points=u.pathname.split('/').at(-1).split(';').map(x=>x.split(',').map(Number));
  return {ok:true,json:async()=>({code:'Ok',routes:[{distance:4000,duration:900,geometry:{type:'LineString',coordinates:badGeometry?[[0,0],[0,1]]:points}}],waypoints:points.map(location=>({location}))})};
 };
 return {request,calls};
}
test('planned route preserves waypoint order, deduplicates lookups, and uses only booked addresses',async()=>{
 const f=requests(),lookup=createRouteLookup(f);
 const r=await lookup([a,stop,b]);assert.equal(r.status,'ready');assert.deepEqual(r.waypoints,locations);
 assert.deepEqual(r.geometry.coordinates,locations);assert.equal(r.approximate,false);
 assert.equal(f.calls.length,4);assert.deepEqual(await lookup([a,stop,b]),r);assert.equal(f.calls.length,4);
 assert.deepEqual(itinerary({pickup_address:a,destination_address:b,stops:[stop]}),[a,stop,b]);
 assert.equal(itinerary({pickup_address:a,destination_address:b,manual_service_type:'hourly'}),null);
 assert.equal(itinerary({pickup_address:'',destination_address:b}),null);
});
test('ambiguous or incomplete locations, invalid route and hourly plans are never approximated as road routes',async()=>{
 const f=requests({ambiguous:true});assert.equal((await createRouteLookup(f)([a,b])).status,'unavailable');assert.equal(f.calls.length,1);
 const g=requests();assert.equal((await createRouteLookup(g)(['Unknown location',b])).status,'unavailable');assert.equal(g.calls.length,0);
 const h=requests({badGeometry:true});assert.equal((await createRouteLookup(h)([a,b])).status,'unavailable');
});
test('known Logan terminal access routes are explicitly approximate',async()=>{
 const f=requests();const p=await createRouteLookup(f)(['Boston Logan Airport terminal B',b]);assert.equal(p.status,'ready');assert.equal(p.approximate,true);
 assert.equal(f.calls.length,2);
});
test('private route requires matching active share, authenticated admin and unchanged itinerary; no driver coordinates passed',async t=>{
 let active=true,now=100000,release;const pending=new Promise(r=>release=r);let wait=false;
 let routeCalls=0;
 const db={query:async(sql)=>{
  if(sql.includes('pickup_address'))return{rows:active?[{pickup_address:a,destination_address:b,stops:[stop]}]:[]};
  return{rows:active?[{id:'31'}]:[]};
 }};
 const role=who=>(req,res,next)=>{if(req.get('x-role')!==who)return res.sendStatus(403);req.driver={id:'7'};req.sessionID='fixture';next();};
 const lookup=async addresses=>{routeCalls++;assert.deepEqual(addresses,[a,stop,b]);if(wait)await pending;return{status:'ready',geometry:{type:'LineString',coordinates:locations},waypoints:locations};};
 const router=createLiveGpsRouter({db,requireAdmin:role('admin'),requireDriver:role('driver'),enabled:true,pilotDriverIds:'7',now:()=>now,routeLookup:lookup});
 const app=express();app.use(express.json());app.use(router);
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>server.close());
 const call=async(path,body,role='admin')=>{const res=await fetch('http://127.0.0.1:'+server.address().port+path,{method:body?'POST':'GET',headers:{'content-type':'application/json','x-role':role},body:body?JSON.stringify(body):undefined});return {status:res.status,data:await res.json().catch(()=>null),cache:res.headers.get('cache-control')};};
 const path='/admin/live-gps/route/31';assert.equal((await call(path,null,'driver')).status,403);assert.equal((await call(path)).status,404);
 const s=await call('/driver/live-gps/start',{tripId:'31',consent:true,consentVersion:CONSENT},'driver');
 assert.equal(s.status,200);
 await call('/driver/live-gps/position',{token:s.data.token,longitude:-71.1,latitude:42.4,accuracy:10,observedAt:now},'driver');
 const result=await call(path);assert.equal(result.data.status,'ready');assert.match(result.cache,/no-store/);
 assert.equal(routeCalls,1);assert.doesNotMatch(JSON.stringify(result.data),/fixture|token|-71\.1/);
 wait=true;const inFlight=call(path);while(routeCalls<2)await new Promise(r=>setTimeout(r,1));
 await call('/driver/live-gps/stop',{token:s.data.token},'driver');release();
 assert.equal((await inFlight).data.status,'unavailable');assert.equal((await call(path)).status,404);
});
