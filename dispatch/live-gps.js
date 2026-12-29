'use strict';
const express = require('express');
const crypto = require('node:crypto');
const {createRouteLookup,itinerary,fingerprint}=require('./live-gps-route');

const CONSENT = 'driver-gps-v2';
const LEGACY_CONSENT = 'driver-gps-v1';
const SESSION_TTL = 120_000;
const FRESH_MS = 45_000;
const MIN_UPDATE_MS = 10_000;
const eligible = "(t.status='started' OR (t.status='accepted' AND t.on_my_way_at IS NOT NULL))";
const id = v => typeof v === 'string' && /^[1-9][0-9]{0,14}$/.test(v) ? v : null;
const finite = v => typeof v === 'number' && Number.isFinite(v);
function validPosition(p, now) {
  return p && finite(p.latitude) && Math.abs(p.latitude) <= 90 &&
    finite(p.longitude) && Math.abs(p.longitude) <= 180 &&
    finite(p.accuracy) && p.accuracy >= 0 && p.accuracy <= 10000 &&
    finite(p.observedAt) && p.observedAt <= now + 5000 && p.observedAt >= now - 40_000;
}

function createLiveGpsRouter({db, requireAdmin, requireDriver, enabled=false, pilotDriverIds='', requireOnDeparture=false, now=Date.now, routeLookup=createRouteLookup({now})}) {
  const router = express.Router();
  const allow = new Set(String(pilotDriverIds).split(',').map(x=>id(x.trim())).filter(Boolean));
  const on = enabled === true && allow.size > 0;
  // Store latest point only in volatile memory; never persist, audit or log coordinates.
  // Restart intentionally forgets consent and location. No history or third-party tracking.
  const sharing = new Map();
  function purge() {
    const t=now();
    for (const [key,record] of sharing) if (t-record.lastReceived >= SESSION_TTL) sharing.delete(key);
  }
  const timer=setInterval(purge, 15_000); timer.unref();
  router.use((req,res,next)=>{res.set('Cache-Control','no-store, private');next();});
  const driverAllowed = req => on && allow.has(String(req.driver.id));
  const reject=(res,status,error)=>res.status(status).json({error});
  const departureRequired=req=>requireOnDeparture===true&&driverAllowed(req);
  // A fresh point comes from the driver's own explicit departure action.
  // This is not a remotely enabled tracker; no point is retained before the trip transition commits.
  function prepareDeparture(req){
    if(!departureRequired(req))return null;
    const body=req.body?.gpsDeparture,tripId=id(req.params.id);
    if(!tripId||!req.sessionID||body?.consent!==true||body.consentVersion!==CONSENT||
       body.tripId!==tripId||!validPosition(body.position,now()))
      throw Object.assign(Error('Activa el permiso de ubicación antes de marcar En camino. Si no hay señal, avisa a despacho estando estacionado.'),{code:'GPS_DEPARTURE_REQUIRED'});
    const p=body.position;
    return {tripId,driverId:String(req.driver.id),sessionId:req.sessionID,
      point:{latitude:p.latitude,longitude:p.longitude,accuracy:Math.round(p.accuracy),observedAt:p.observedAt}};
  }
  function departureCommitted(prepared){
    if(!prepared)return null;
    purge();
    const token=crypto.randomBytes(24).toString('hex');
    // Only the active trip, in memory. An expired reading is not represented as live.
    sharing.set(prepared.driverId,{...prepared,token,lastReceived:now(),paused:false,consentVersion:CONSENT});
    return {token,expiresAfterMs:SESSION_TTL,consentVersion:CONSENT};
  }
  router.departureRequired=departureRequired;
  router.prepareDeparture=prepareDeparture;
  router.departureCommitted=departureCommitted;
  async function currentTrip(driverId, tripId) {
    const q=await db.query(`SELECT t.id FROM dispatch_trips t JOIN dispatch_drivers d ON d.id=t.driver_id
      WHERE t.id=$1 AND t.driver_id=$2 AND d.active=TRUE AND ${eligible} LIMIT 1`,[tripId,driverId]);
    return q.rows.length === 1;
  }
  const wrap=fn=>async(req,res,next)=>{try{await fn(req,res)}catch(e){next(e)}};
  router.get('/driver/live-gps/config',requireDriver,(req,res)=>res.json({enabled:driverAllowed(req),requiredDeparture:departureRequired(req),consentVersion:CONSENT}));
  router.post('/driver/live-gps/start',requireDriver,wrap(async(req,res)=>{
    if(!driverAllowed(req))return reject(res,403,'Pilot disabled');
    const driverId=String(req.driver.id), tripId=id(req.body?.tripId);
    if(!tripId || ![CONSENT,LEGACY_CONSENT].includes(req.body?.consentVersion) || req.body?.consent!==true || !req.sessionID)
      return reject(res,400,'Explicit consent and valid trip required');
    if(!await currentTrip(driverId,tripId))return reject(res,409,'Trip not eligible');
    purge();
    // Requiring new explicit consent on each new sharing session; not persisted on refresh.
    const token=crypto.randomBytes(24).toString('hex');
    sharing.set(driverId,{driverId,tripId,token,sessionId:req.sessionID,lastReceived:now(),point:null,paused:false,consentVersion:req.body.consentVersion});
    return res.json({token,expiresAfterMs:SESSION_TTL});
  }));
  router.post('/driver/live-gps/position',requireDriver,wrap(async(req,res)=>{
    const driverId=String(req.driver.id);
    if(!driverAllowed(req))return reject(res,403,'Pilot disabled');
    purge(); const record=sharing.get(driverId);
    if(!record || record.sessionId!==req.sessionID || record.token!==req.body?.token || record.paused)
      return reject(res,409,'Sharing inactive');
    if(!validPosition(req.body,now()))return reject(res,400,'Invalid or stale GPS reading');
    if(record.point && (now()-record.lastReceived < MIN_UPDATE_MS || req.body.observedAt <= record.point.observedAt))
      return reject(res,429,'Update too soon or repeated');
    if(!await currentTrip(driverId,record.tripId)) {
      if(sharing.get(driverId)===record)sharing.delete(driverId);
      return reject(res,409,'Trip not eligible');
    }
    // A stop, replacement or expiry during the async trip check must never revive a share.
    if(sharing.get(driverId)!==record || record.paused || now()-record.lastReceived>=SESSION_TTL)
      return reject(res,409,'Sharing inactive');
    const p=req.body;
    record.point={latitude:p.latitude,longitude:p.longitude,accuracy:Math.round(p.accuracy),observedAt:p.observedAt};
    record.lastReceived=now();
    return res.sendStatus(204);
  }));
  // A background pause does not collect another point. The last point may remain
  // as explicitly labelled, old information for at most the original TTL.
  router.post('/driver/live-gps/pause',requireDriver,(req,res)=>{
    const driverId=String(req.driver.id),record=sharing.get(driverId);
    if(record && record.sessionId===req.sessionID && record.token===req.body?.token && record.consentVersion===CONSENT)record.paused=true;
    return res.sendStatus(204);
  });
  router.post('/driver/live-gps/stop',requireDriver,(req,res)=>{
    const driverId=String(req.driver.id),record=sharing.get(driverId);
    if(record && record.sessionId===req.sessionID && record.token===req.body?.token)sharing.delete(driverId);
    return res.sendStatus(204);
  });
  // Planned route only. The driver's precise position is never given to a map provider.
  router.get('/admin/live-gps/route/:tripId',requireAdmin,wrap(async(req,res)=>{
    purge();
    const tripId=id(req.params.tripId);
    if(!on||!tripId)return reject(res,404,'Route unavailable');
    const record=[...sharing.values()].find(r=>r.tripId===tripId&&r.point);
    const hasShare=()=>record&&sharing.get(record.driverId)===record&&allow.has(record.driverId)&&
      record.point&&now()-record.point.observedAt<SESSION_TTL&&now()-record.lastReceived<SESSION_TTL;
    if(!hasShare())return reject(res,404,'Route unavailable');
    async function readPlan(){
      const result=await db.query(`SELECT t.pickup_address,t.destination_address,t.stops,t.manual_service_type
        FROM dispatch_trips t JOIN dispatch_drivers d ON d.id=t.driver_id
        WHERE t.id=$1 AND t.driver_id=$2 AND d.active=TRUE AND ${eligible} LIMIT 1`,[tripId,record.driverId]);
      if(result.rows.length!==1)return null;
      try{return itinerary(result.rows[0]);}catch{return null;}
    }
    const plan=await readPlan();
    if(!plan||!hasShare())return res.json({status:'unavailable'});
    const route=await routeLookup(plan);
    // Do not reveal a route from an ended, reassigned or edited reservation.
    const latest=await readPlan();
    if(!hasShare()||!latest||fingerprint(latest)!==fingerprint(plan))return res.json({status:'unavailable'});
    return res.json(route);
  }));
  router.get('/admin/live-gps',requireAdmin,wrap(async(req,res)=>{
    purge();
    if(!on)return res.json({enabled:false,drivers:[]});
    const q=await db.query(`SELECT d.id AS driver_id,d.display_name,t.id AS trip_id,t.status,t.on_my_way_at,t.updated_at
      FROM dispatch_drivers d JOIN dispatch_trips t ON t.driver_id=d.id
      WHERE d.active=TRUE AND d.id=ANY($1::bigint[]) AND (${eligible}${requireOnDeparture===true?" OR (t.status='accepted' AND t.on_my_way_at IS NULL)":''})
      ORDER BY d.id,t.id`,[[...allow]]);
    const eligibleKeys=new Set(q.rows.filter(row=>!(row.status==='accepted'&&!row.on_my_way_at)).map(row=>String(row.driver_id)+':'+String(row.trip_id)));
    for(const [key,record] of sharing) if(!eligibleKeys.has(key+':'+record.tripId))sharing.delete(key);
    const drivers=q.rows.map(row=>{
      const record=sharing.get(String(row.driver_id));
      const awaiting=row.status==='accepted'&&!row.on_my_way_at;
      const match=!awaiting&&record&&String(row.trip_id)===record.tripId?record:null;
      const age=match?.point ? now()-match.point.observedAt:null;
      const point=age!==null && age<SESSION_TTL ? match.point:null;
      return {driverId:row.driver_id,displayName:row.display_name,tripId:row.trip_id,
        state:awaiting?'awaiting-departure':match?.paused?'paused':point?(age<=FRESH_MS?'live':'stale'):(match?'waiting':'not-sharing'),
        point,receivedAt:point?match.lastReceived:null,routeVersion:row.updated_at||null};
    });
    return res.json({enabled:true,drivers});
  }));
  return router;
}
module.exports={createLiveGpsRouter,validPosition,CONSENT};
