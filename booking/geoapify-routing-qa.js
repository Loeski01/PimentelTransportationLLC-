'use strict';

// This adapter is deliberately unavailable outside the isolated Stripe QA host.
const HOST='pimentel-stripe-sandbox-preflight';
const ENDPOINT='https://api.geoapify.com/v1/routing';
const {publicLandmark,exactPoint,publicAddressError,needsZip}=require('./geoapify-geocoding-qa');
const {setTimeout:delay}=require('node:timers/promises');
const safeError=(code)=>Object.assign(new Error('QA routing is unavailable.'),{status:503,code});
const testPoint=(lat,lon)=>Object.freeze({lat,lon});
const publicPoints=new Map([
 ['149 dudley st, roxbury, ma 02119',testPoint(42.328582364588,-71.083286261627)],
 ['1961 centre st, west roxbury, ma 02132',testPoint(42.283342586658,-71.15719228005)],
 ['boston logan international airport',testPoint(42.3631767,-71.0136401)],
 ['800 boylston st, boston, ma 02199',testPoint(42.3472,-71.0826)],
 ['50 university ave, westwood, ma 02090',testPoint(42.2111,-71.1471)]
]);
// Points are for public-landmark test routes only, not an address lookup table.
function geoapifyQa({env=process.env,fetcher=fetch,now=Date.now,wait=delay}={}){
 if(env.RENDER_SERVICE_NAME!==HOST||env.STRIPE_BOOKING_SANDBOX!=='true'||
    env.GEOAPIFY_QA_ENABLED!=='true')return null;
 const key=env.GEOAPIFY_QA_API_KEY?.trim();
 if(!key)throw safeError('QA_MAP_KEY_MISSING');
 let day='', requests=0,next=-Infinity,blockedUntil=0;
 const pointFor=address=>publicPoints.get(String(address).trim().toLowerCase().replace(/\s+/g,' '));
 const dynamic=env.GEOAPIFY_QA_GEOCODE_ENABLED==='true';
 const placeCache=new Map();
 const recognizes=address=>Boolean((dynamic&&publicLandmark(address))||pointFor(address));
 async function query(endpoint, params,outerSignal){
  const time=now();
  const signal=outerSignal ? AbortSignal.any([outerSignal,AbortSignal.timeout(4000)]) : AbortSignal.timeout(4000);
  if(signal.aborted)throw safeError('QA_MAP_TIMEOUT');
  const date=new Date(time).toISOString().slice(0,10);
  if(day!==date){day=date;requests=0}
  // Low test budget and conservative request spacing; not a cross-instance billing limiter.
  const slot=Math.max(time,next);
  if(time<blockedUntil||slot-time>3000||requests>=60)throw safeError('QA_MAP_LIMIT');
  requests++;next=slot+500;
  const url=new URL(endpoint);
  url.search=new URLSearchParams({...params,apiKey:key});
  try{
   if(slot>time)await wait(slot-time,undefined,{signal});
   if(now()<blockedUntil)throw safeError('QA_MAP_LIMIT');
   const response=await fetcher(url,{signal,redirect:'error',headers:{Accept:'application/json'}});
   if(response.status===429){blockedUntil=now()+60000;throw safeError('QA_MAP_LIMIT')}
   if(!response.ok)throw safeError('QA_MAP_PROVIDER_ERROR');
   return await response.json();
  }catch(error){
   // Do not rethrow network errors that may include the URL/key.
   if(error?.status===503&&/^QA_MAP_/.test(error?.code||''))throw error;
   throw safeError(signal.aborted?'QA_MAP_TIMEOUT':'QA_MAP_PROVIDER_ERROR');
  }
 } async function locate(address,signal){
  const input=dynamic&&publicLandmark(address);
  if(!input){
   const point=pointFor(address);
   if(!point)throw safeError('QA_MAP_BAD_POINTS');
   return {...point,display_name:address};
  }
  if(!input.zipTyped&&input.possibleZips.length>1)throw needsZip(input.possibleZips);
  if(!input.possibleZips.includes(input.postcode))throw publicAddressError();
  const {housenumber,street,city,state,postcode}=input;
  const params={housenumber,street,state,...(input.cityTyped?{city}:{}),...(input.zipTyped?{postcode}:{}),
   country:'United States',filter:'countrycode:us',format:'json',limit:'5'};
  const cacheKey=JSON.stringify(params);
  const old=placeCache.get(cacheKey);
  if(old&&old.until>now())return old.point;
  const response=await query('https://api.geoapify.com/v1/geocode/search',params,signal);
  const point=exactPoint(response,input);
  placeCache.set(cacheKey,{point,until:now()+300000});
  return point;
 }
 async function drive(addresses, signal){
  if(!Array.isArray(addresses)||addresses.length<2||addresses.length>7||!addresses.every(recognizes))throw safeError('QA_MAP_BAD_POINTS');
  const points=[];
  for(const address of addresses)points.push(await locate(address,signal));
  const data=await query(ENDPOINT,{waypoints:points.map(p=>p.lat+','+p.lon).join('|'),
   mode:'drive',units:'metric',format:'geojson',optimize_stops:'false',intermediate_waypoint_mode:'stopover'},signal);
  const route=data?.features?.[0]?.properties;
  const positive=x=>Number.isFinite(x)&&x>0;
  if(String(route?.distance_units).toLowerCase()!=='meters'||!positive(route.distance)||!positive(route.time)||
     !Array.isArray(route.legs)||route.legs.length!==points.length-1||
     !route.legs.every(leg=>positive(leg.distance)&&positive(leg.time)))throw safeError('QA_MAP_BAD_RESPONSE');
  const out={distance:route.distance,duration:route.time,legs:route.legs.map(({distance,time})=>({distance,time}))};
  Object.defineProperty(out,'qaPoints',{value:points});
  return out;
 }
 return {drive,recognizes};
}
module.exports={geoapifyQa};
