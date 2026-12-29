'use strict';
const {locateWithCensus,structuredAddress}=require('./live-gps-census');
const {tripStops}=require('./trip-stops');
const crypto=require('node:crypto');
const validCoord=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&p[0]>=-80&&p[0]<=-66&&p[1]>=38&&p[1]<=48;
const publicLogan=/^(?:boston logan(?: international)? airport(?: \(bos\))?|logan(?: international)? airport(?: \(bos\))?|bos|kbos)$/i;
// Public OSM terminal access-road points, not precise curbside pickup locations.
// Verified by terminal name in Boston, Massachusetts; always label approximate.
const terminalAccess={A:[-71.0204586,42.3649241],B:[-71.0220960,42.3651806],C:[-71.0178109,42.3671127],E:[-71.0227329,42.3685602]};
const terminalAlias=/^(?:boston )?logan(?: international)?(?: airport)?[ ,]+terminal ([abce])(?:[ ,]+boston(?:[ ,]+(?:ma|massachusetts)(?:[ ,]+02128)?)?)?$/i;
const cleanAddress=v=>typeof v==='string'&&v.trim()&&v.length<=200&&!/[\x00-\x1f\x7f]/.test(v)?v.trim():null;
function itinerary(row){
 if(row.manual_service_type==='hourly')return null; // Hourly movements are not a predetermined point-to-point itinerary.
 const from=cleanAddress(row.pickup_address),to=cleanAddress(row.destination_address);
 if(!from||!to)return null;
 return [from,...tripStops(row.stops??[]),to];
}
const fingerprint=addresses=>crypto.createHash('sha256').update(JSON.stringify(addresses)).digest('hex');
const distanceMeters=(a,b)=>Math.hypot((a[0]-b[0])*Math.cos((a[1]+b[1])*Math.PI/360),a[1]-b[1])*111320;
function createRouteLookup({request=globalThis.fetch,now=Date.now}={}){
 const cache=new Map(),inFlight=new Map(); // Only the planned route, never a GPS position/history.
 const getJSON=async(url,signal)=>{
  const r=await request(url,{signal,redirect:'error',cache:'no-store',headers:{'user-agent':'PimentelTransportation route preview'}});
  if(!r.ok)throw Error('Map provider unavailable');
  return r.json();
 };
 async function resolve(address,signal){
  // Airport reference is approximate and used only if the itinerary specifies Logan generally.
  if(publicLogan.test(address))return {point:[-71.0136401,42.3631767],approximate:true};
  const terminal=terminalAlias.exec(address);
  if(terminal)return {point:terminalAccess[terminal[1].toUpperCase()],approximate:true};
  if(!structuredAddress(address))return null; // Never guess a named venue, a terminal or a partial street.
  const place=await locateWithCensus(address,signal,getJSON,{disambiguate:true});
  if(!place)return null;
  return {point:[place.lon,place.lat],approximate:false};
 }
 async function calculate(addresses){
  const signal=AbortSignal.timeout(18000);
  const places=[];
  for(const address of addresses){
   const p=await resolve(address,signal);
   if(!p||!validCoord(p.point))return {status:'unavailable'};
   places.push(p);
  }
  const coords=places.map(p=>p.point.join(',')).join(';');
  const data=await getJSON('https://router.project-osrm.org/route/v1/driving/'+coords+'?overview=simplified&geometries=geojson&steps=false&alternatives=false',signal);
  const route=data.routes?.[0],line=route?.geometry?.coordinates,waypoints=data.waypoints;
  if(data.code!=='Ok'||route?.geometry?.type!=='LineString'||!Array.isArray(line)||line.length<2||line.length>8000||!line.every(validCoord)||!Array.isArray(waypoints)||waypoints.length!==places.length||
   !Number.isFinite(route.distance)||route.distance<0||!Number.isFinite(route.duration)||route.duration<0||
   waypoints.some((wp,i)=>!validCoord(wp.location)||distanceMeters(wp.location,places[i].point)>250)||
   distanceMeters(line[0],waypoints[0].location)>100||distanceMeters(line.at(-1),waypoints.at(-1).location)>100)return {status:'unavailable'};
  return {status:'ready',geometry:{type:'LineString',coordinates:line},waypoints:places.map(p=>p.point),approximate:places.some(p=>p.approximate),distanceMiles:Math.round(route.distance/1609.344*10)/10};
 }
 return async function lookup(addresses){
  const key=fingerprint(addresses),t=now(),saved=cache.get(key);
  if(saved&&saved.expires>t)return saved.value;
  if(inFlight.has(key))return inFlight.get(key);
  if(inFlight.size>=4)return {status:'unavailable'};
  const work=calculate(addresses).catch(()=>({status:'unavailable'})).then(value=>{
   for(const [k,v] of cache)if(v.expires<=now())cache.delete(k);
   if(cache.size>=32)cache.delete(cache.keys().next().value);
   cache.set(key,{value,expires:now()+(value.status==='ready'?300000:60000)});
   return value;
  }).finally(()=>inFlight.delete(key));
  inFlight.set(key,work);
  return work;
 };
}
module.exports={createRouteLookup,itinerary,fingerprint,validCoord};
