'use strict';
const express = require('express');
const crypto = require('node:crypto');

const CONSENT = 'driver-gps-v2';
const TRACCAR_CONSENT = 'driver-gps-traccar-v1';
const TRACCAR_SETUP_MS=600_000,TRACCAR_MAX_MS=6*60*60*1000;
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

// Accept POST bodies only; avoid coordinates or credentials in URLs/access logs.
function parseTraccar(body) {
  const number=v=>typeof v==='number'?v:typeof v==='string'&&/^-?\d+(?:\.\d+)?$/.test(v)?Number(v):NaN;
  const timestamp=v=>{
    if(typeof v==='string'&&/^\d{10}(?:\d{3})?$/.test(v))v=Number(v);
    if(typeof v==='number')return v<1e12?v*1000:v;
    return typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(v)?Date.parse(v):NaN;
  };
  const nested=body?.location?.coords, source=nested||body;
  const key=nested?body?.device_id:(body?.id??body?.deviceid);
  if(typeof key!=='string'||! /^[a-f0-9]{48}$/.test(key)||!source||
    body?.valid===false||body?.valid===0||['false','0'].includes(body?.valid))return null;
  return {key,position:{latitude:number(nested?source.latitude:source.lat),longitude:number(nested?source.longitude:source.lon),
    accuracy:number(source.accuracy),observedAt:timestamp(nested?body.location.timestamp:source.timestamp)}};
}
const digest=key=>crypto.createHash('sha256').update(key).digest('hex');
function createLiveGpsRouter({db, requireAdmin, requireDriver, enabled=false, pilotDriverIds='', traccarEnabled=false,
  externalSessionIsActive=async(req,record)=>new Promise(resolve=>{
    if(!req.sessionStore?.get)return resolve(false);
    req.sessionStore.get(record.sessionId,(err,session)=>resolve(!err&&session?.role==='driver'&&
      String(session.userId)===record.driverId&&(!session.cookie?.expires||Date.parse(session.cookie.expires)>Date.now())));
  }), now=Date.now}) {
  const router = express.Router();
  const allow = new Set(String(pilotDriverIds).split(',').map(x=>id(x.trim())).filter(Boolean));
  const on = enabled === true && allow.size > 0;
  const externalOn=on&&traccarEnabled===true;
  // Store latest point only in volatile memory; never persist, audit or log coordinates.
  // Restart intentionally forgets consent and location. No history or third-party tracking.
  const sharing = new Map();
  function purge() {
    const t=now();
    for (const [key,record] of sharing) if (t-record.lastReceived >= (record.mode==='traccar'&&!record.point?TRACCAR_SETUP_MS:SESSION_TTL) ||
      (record.mode==='traccar'&&t>=record.expiresAt)) sharing.delete(key);
  }
  const timer=setInterval(purge, 15_000); timer.unref();
  router.use((req,res,next)=>{res.set('Cache-Control','no-store, private');next();});
  const driverAllowed = req => on && allow.has(String(req.driver.id));
  const reject=(res,status,error)=>res.status(status).json({error});
  async function currentTrip(driverId, tripId) {
    const q=await db.query(`SELECT t.id FROM dispatch_trips t JOIN dispatch_drivers d ON d.id=t.driver_id
      WHERE t.id=$1 AND t.driver_id=$2 AND d.active=TRUE AND ${eligible} LIMIT 1`,[tripId,driverId]);
    return q.rows.length === 1;
  }
  const wrap=fn=>async(req,res,next)=>{try{await fn(req,res)}catch(e){next(e)}};
  router.get('/driver/live-gps/config',requireDriver,(req,res)=>res.json({enabled:driverAllowed(req),consentVersion:CONSENT,
    traccarEnabled:externalOn&&driverAllowed(req),traccarConsentVersion:TRACCAR_CONSENT}));
  // Separate, default-off, explicit consent. The random one-trip device identifier is a bearer
  // credential, not a phone number or hardware identifier; only its hash is kept.
  router.post('/driver/live-gps/traccar/start',requireDriver,wrap(async(req,res)=>{
    if(!externalOn||!driverAllowed(req))return reject(res,403,'Pilot disabled');
    const driverId=String(req.driver.id), tripId=id(req.body?.tripId);
    if(!tripId||req.body?.consent!==true||req.body?.consentVersion!==TRACCAR_CONSENT||!req.sessionID)
      return reject(res,400,'Explicit background consent and valid trip required');
    if(!await currentTrip(driverId,tripId))return reject(res,409,'Trip not eligible');
    purge();
    if(sharing.get(driverId)?.mode==='traccar')return reject(res,409,'Revoke previous background sharing first');
    const key=crypto.randomBytes(24).toString('hex'),t=now();
    sharing.set(driverId,{driverId,tripId,keyHash:digest(key),sessionId:req.sessionID,mode:'traccar',
      lastReceived:t,consentedAt:t,point:null,expiresAt:t+TRACCAR_MAX_MS,paused:false});
    return res.json({deviceId:key,setupExpiresAfterMs:TRACCAR_SETUP_MS,expiresAfterMs:TRACCAR_MAX_MS});
  }));
  router.get('/driver/live-gps/traccar/status',requireDriver,wrap(async(req,res)=>{
    purge();const driverId=String(req.driver.id),record=sharing.get(driverId);
    if(!externalOn||!driverAllowed(req)||record?.mode!=='traccar')return res.json({active:false});
    if(!await currentTrip(driverId,record.tripId)||!await externalSessionIsActive(req,record)){
      if(sharing.get(driverId)===record)sharing.delete(driverId);
      return res.json({active:false});
    }
    if(sharing.get(driverId)!==record)return res.json({active:false});
    return res.json({active:true,tripId:record.tripId,received:!!record.point});
  }));
  router.post('/driver/live-gps/traccar/stop',requireDriver,(req,res)=>{
    const driverId=String(req.driver.id),record=sharing.get(driverId);
    if(record?.mode==='traccar'&&record.tripId===id(req.body?.tripId))sharing.delete(driverId);
    return res.sendStatus(204);
  });
  router.post('/live-gps/traccar',express.urlencoded({extended:false,limit:'8kb',parameterLimit:30}),wrap(async(req,res)=>{
    if(!externalOn)return reject(res,403,'Pilot disabled');
    if(Object.keys(req.query).length)return reject(res,400,'POST body required');
    const p=parseTraccar(req.body);
    if(!p)return reject(res,400,'Invalid GPS packet');
    purge();
    const hash=digest(p.key),record=[...sharing.values()].find(r=>r.mode==='traccar'&&r.keyHash===hash);
    if(!record||!allow.has(record.driverId))return reject(res,403,'Sharing inactive');
    if(!validPosition(p.position,now())||p.position.observedAt<record.consentedAt)return reject(res,400,'Invalid or stale GPS reading');
    if(record.inFlight)return reject(res,429,'Update too soon');
    if(record.point&&(now()-record.lastReceived<MIN_UPDATE_MS||p.position.observedAt<=record.point.observedAt))
      return reject(res,429,'Update too soon or repeated');
    record.inFlight=true;
    try {
      // Check the real login session after the awaited trip lookup, so a logout
      // while the database query is pending cannot accept that packet.
      if(!await currentTrip(record.driverId,record.tripId)||!await externalSessionIsActive(req,record)){
        if(sharing.get(record.driverId)===record)sharing.delete(record.driverId);
        return reject(res,403,'Sharing inactive');
      }
      purge();
      if(sharing.get(record.driverId)!==record)return reject(res,403,'Sharing inactive');
      if(!validPosition(p.position,now())||p.position.observedAt<record.consentedAt)return reject(res,400,'Invalid or stale GPS reading');
      record.point={...p.position,accuracy:Math.round(p.position.accuracy)};
      record.lastReceived=now();
      return res.sendStatus(200);
    } finally {record.inFlight=false;}
  }));
  router.post('/driver/live-gps/start',requireDriver,wrap(async(req,res)=>{
    if(!driverAllowed(req))return reject(res,403,'Pilot disabled');
    const driverId=String(req.driver.id), tripId=id(req.body?.tripId);
    if(!tripId || ![CONSENT,LEGACY_CONSENT].includes(req.body?.consentVersion) || req.body?.consent!==true || !req.sessionID)
      return reject(res,400,'Explicit consent and valid trip required');
    if(!await currentTrip(driverId,tripId))return reject(res,409,'Trip not eligible');
    purge();
    if(sharing.get(driverId)?.mode==='traccar')return reject(res,409,'Revoke background sharing first');
    // Requiring new explicit consent on each new sharing session; not persisted on refresh.
    const token=crypto.randomBytes(24).toString('hex');
    sharing.set(driverId,{driverId,tripId,token,sessionId:req.sessionID,lastReceived:now(),point:null,paused:false,consentVersion:req.body.consentVersion});
    return res.json({token,expiresAfterMs:SESSION_TTL});
  }));
  router.post('/driver/live-gps/position',requireDriver,wrap(async(req,res)=>{
    const driverId=String(req.driver.id);
    if(!driverAllowed(req))return reject(res,403,'Pilot disabled');
    purge(); const record=sharing.get(driverId);
    if(!record || record.mode==='traccar' || record.sessionId!==req.sessionID || record.token!==req.body?.token || record.paused)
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
    if(record && record.mode!=='traccar' && record.sessionId===req.sessionID && record.token===req.body?.token && record.consentVersion===CONSENT)record.paused=true;
    return res.sendStatus(204);
  });
  router.post('/driver/live-gps/stop',requireDriver,(req,res)=>{
    const driverId=String(req.driver.id),record=sharing.get(driverId);
    if(record && record.mode!=='traccar' && record.sessionId===req.sessionID && record.token===req.body?.token)sharing.delete(driverId);
    return res.sendStatus(204);
  });
  router.get('/admin/live-gps',requireAdmin,wrap(async(req,res)=>{
    purge();
    if(!on)return res.json({enabled:false,drivers:[]});
    const q=await db.query(`SELECT d.id AS driver_id,d.display_name,t.id AS trip_id
      FROM dispatch_drivers d JOIN dispatch_trips t ON t.driver_id=d.id
      WHERE d.active=TRUE AND d.id=ANY($1::bigint[]) AND ${eligible}
      ORDER BY d.id,t.id`,[[...allow]]);
    const eligibleKeys=new Set(q.rows.map(row=>String(row.driver_id)+':'+String(row.trip_id)));
    for(const [key,record] of sharing) if(!eligibleKeys.has(key+':'+record.tripId)||
      (record.mode==='traccar'&&!await externalSessionIsActive(req,record))) {
      if(sharing.get(key)===record)sharing.delete(key);
    }
    purge();
    const drivers=q.rows.map(row=>{
      const record=sharing.get(String(row.driver_id));
      const match=record && String(row.trip_id)===record.tripId ? record:null;
      const age=match?.point ? now()-match.point.observedAt:null;
      const point=age!==null && age<SESSION_TTL ? match.point:null;
      return {driverId:row.driver_id,displayName:row.display_name,tripId:row.trip_id,
        state:match?.paused?'paused':point?(age<=FRESH_MS?'live':'stale'):(match?'waiting':'not-sharing'),
        point,receivedAt:point?match.lastReceived:null,...(match?.mode==='traccar'?{source:'traccar'}:{})};
    });
    return res.json({enabled:true,drivers});
  }));
  return router;
}
module.exports={createLiveGpsRouter,validPosition,CONSENT};
