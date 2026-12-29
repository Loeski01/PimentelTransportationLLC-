'use strict';
const express = require('express');
const QRCode = require('qrcode');
const { rateLimit } = require('express-rate-limit');
const path = require('node:path');
const { readFileSync } = require('node:fs');
const { vehicleLabel } = require('../../../booking/vehicle-source');
const defaults = require('./config.json');
const backupHtml=readFileSync(path.join(__dirname,'index.html'),'utf8').replace('/passenger-assets/passenger-green-180.png','/passenger-assets/passenger-blue-180.png');
const commercial = new Set(['suburban.webp','suburban1-meet-cesar.webp','suburban1-escalade-exterior.webp','suburban1-logan-cesar.webp','suburban1-fleet-detail.webp','suburban1-executive-cesar.webp','suburban1-hourly-cesar.webp','suburban1-fleet-night.webp','suburban1-comfort-ride.webp','pimentel-hotel-ad.webp','pimentel-waterfront-ad.webp']);
const scenic = new Set(['seaport.webp','logan.webp','new-hampshire.webp','rhode-island.webp','faneuil-hall.webp','skyline.webp','back-bay.webp','suburban1-fenway-park.webp','suburban1-td-garden.webp','old-state-house.webp','uss-constitution.webp']);
const vehicles={'vehicle-1':'Pantalla 1 · Suburban propia','vehicle-2':'Pantalla 2 · Otra compañía','ipad-backup':'iPad de respaldo'};
const defaultFor=id=>({...defaults,mode:id==='vehicle-1'?'pimentel':id==='vehicle-2'?'partner':'inherit'});
const welcomeLanguages=Object.keys(defaults.welcome);
const meta = {welcomeLanguages,flags:Object.keys(defaults.flags),commercial:[...commercial],scenic:[...scenic],music:defaults.music,videos:defaults.videos,games:defaults.games};
const bookOrigin='https://loeski01.github.io/PimentelTransportationLLC-/';
const safeReview = url => typeof url==='string' && /^https:\/\/g\.page\/r\/[a-zA-Z0-9_-]{8,64}\/review$/.test(url);
const qrLink=(settings,key,id)=>key==='reviews'?(settings.links?.reviews??defaults.links.reviews):bookOrigin+'?vehicle='+id+'#'+(settings.links?.booking??'reserva');
const forbiddenPartner = ['booking','services'];
function validSettings(c) {
  const allowed = (list, items, max = items.length) => Array.isArray(list) && list.length <= max && new Set(list).size === list.length && list.every(x=>items.includes(x));
  const bools = (o, keys) => o && Object.keys(o).length === keys.length && keys.every(k=>typeof o[k]==='boolean');
  return !!(c && Object.keys(c).length===Object.keys(defaults).length &&
    ['pimentel','partner','inherit'].includes(c.mode) && (bools(c.flags,meta.flags) || bools(c.flags,meta.flags.filter(k=>k!=='splitScreen'))) && bools(c.qr,['reviews','booking']) &&
    c.links && Object.keys(c.links).length===2 && safeReview(c.links.reviews) && c.links.booking==='reserva' &&
    c.welcome && ['en','es'].every(k=>Object.hasOwn(c.welcome,k)) && Object.entries(c.welcome).every(([k,v])=>welcomeLanguages.includes(k) && typeof v==='string' && v.trim().length>0 && v.length<=64) &&
    allowed(c.slides,[...commercial,...scenic],10) && c.slides.length===10 && c.slides.every((s,i)=>(i%2?scenic:commercial).has(s)) &&
    Number.isInteger(c.idleSeconds) && c.idleSeconds>=60 && c.idleSeconds<=1800 &&
    allowed(c.music,meta.music) && allowed(c.videos,meta.videos) && allowed(c.games,meta.games));
}
function withFlagDefaults(settings) {
  const c=structuredClone(settings);
  c.flags={...defaults.flags,...c.flags};
  c.welcome={...defaults.welcome,...c.welcome};
  return c;
}
function publicConfig(settings, row) {
  const c = withFlagDefaults(settings??defaults);
  const mode=c.mode==='inherit'?(row?.mode==='pimentel'?'pimentel':'partner'):c.mode;
  if(mode==='partner') {
    forbiddenPartner.forEach(k=>{c.flags[k]=false});
    c.slides=c.slides.filter(s=>scenic.has(s));
    c.qr.booking=false;
    delete c.links.booking;
    c.videos=c.videos.filter(v=>v==='new-england-film'); // No fleet advertisements in partner mode.
  }
  if(c.mode==='inherit')c.flags.tips &&= mode==='pimentel'?row?.tips===true:row?.partner_tips!==false;
  return {...c,mode};
}
function createVipRouter({db,requireAdmin}) {
  const r=express.Router();
  const lastSeen=new Map();
  const admin='/admin/passenger-vip';
  const start='/passenger/:vehicle/vip';
  const screenPolicy="default-src 'self'; img-src 'self'; media-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors ";
  function headers(res, policy, referrerPolicy='no-referrer') {
    res.set({'Cache-Control':'no-store','Content-Security-Policy':policy,'Referrer-Policy':referrerPolicy,'X-Content-Type-Options':'nosniff'});
  }
  const sqlActive='SELECT settings, revision, previous FROM passenger_vip_settings WHERE vehicle_id=$1';
  const getMode=async id=>(await db.query('SELECT mode, tips, partner_tips FROM passenger_screens WHERE vehicle_id=$1',[id])).rows[0];
  r.param('vehicle',(_req,res,next,id)=>vehicleLabel(id)?next():res.sendStatus(404));
  r.get(admin,requireAdmin,(_req,res)=>{headers(res,screenPolicy+"'none'; frame-src 'self'");res.sendFile(path.join(__dirname,'admin.html'))});
  r.get(admin+'/admin.mjs',requireAdmin,(_req,res)=>res.type('text/javascript').sendFile(path.join(__dirname,'admin.mjs')));
  r.get(admin+'/vip.css',requireAdmin,(_req,res)=>res.sendFile(path.join(__dirname,'vip.css')));
  r.get(admin+'/catalog',requireAdmin,(_req,res)=>{res.set('Cache-Control','no-store');res.json({meta,vehicles,defaults})});
  r.get(admin+'/:vehicle/settings',requireAdmin,async(req,res,next)=>{
    try {
      const id=req.params.vehicle;
      const {rows:[data]}=await db.query(sqlActive,[id]);
      const mode=await getMode(id);
      const settings=withFlagDefaults(data?.settings??defaultFor(id));
      res.set('Cache-Control','no-store').json({settings,revision:data?.revision??0,canRestore:!!data?.previous,lastSeen:lastSeen.get(id)??null,mode:publicConfig(settings,mode).mode});
    }catch(e){next(e)}
  });
  r.post(admin+'/:vehicle/preview',requireAdmin,async(req,res,next)=>{
    try{
      if(!validSettings(req.body?.settings))return res.sendStatus(400);
      const id=req.params.vehicle;
      const settings=publicConfig(req.body.settings,await getMode(id));
      const codes={};
      for(const key of ['booking','reviews']){
        if(settings.qr[key]&&(key!=='booking'||settings.flags.booking))codes[key]=await QRCode.toDataURL(qrLink(settings,key,id),{width:360,margin:4});
      }
      res.set('Cache-Control','no-store').json({...settings,previewCodes:codes});
    }catch(e){next(e)}
  });
  r.put(admin+'/:vehicle/settings',requireAdmin,async(req,res,next)=>{
    const {settings,revision}=req.body??{};
    if(!validSettings(settings)||!Number.isInteger(revision)||revision<0||revision>2000000000)return res.sendStatus(400);
    try{
      const id=req.params.vehicle;
      const data=revision===0
        ? await db.query('INSERT INTO passenger_vip_settings(vehicle_id,settings,previous,revision) VALUES($1,$2,$3,1) ON CONFLICT DO NOTHING RETURNING revision',[id,settings,defaultFor(id)])
        : await db.query('UPDATE passenger_vip_settings SET previous=settings, settings=$2, revision=revision+1 WHERE vehicle_id=$1 AND revision=$3 RETURNING revision',[id,settings,revision]);
      if(!data.rowCount)return res.sendStatus(409);
      res.json(data.rows[0]);
    }catch(e){next(e)}
  });
  r.post(admin+'/:vehicle/restore',requireAdmin,async(req,res,next)=>{
    const revision=req.body?.revision;
    if(!Number.isInteger(revision)||revision<1)return res.sendStatus(400);
    try{
      const data=await db.query('UPDATE passenger_vip_settings SET settings=previous, previous=settings, revision=revision+1 WHERE vehicle_id=$1 AND revision=$2 AND previous IS NOT NULL RETURNING revision',[req.params.vehicle,revision]);
      if(!data.rowCount)return res.sendStatus(409);
      res.json(data.rows[0]);
    }catch(e){next(e)}
  });
  r.get(start+'/preview/',requireAdmin,(_req,res)=>{
    headers(res,screenPolicy.replace("img-src 'self'", "img-src 'self' data:")+"'self'");
    res.sendFile(path.join(__dirname,'index.html'));
  });
  r.get(start+'/',(req,res)=>{
    if(!req.path.endsWith('/'))return res.redirect(req.path+'/');
    const youtubeFrame="; frame-src https://www.youtube-nocookie.com";
    // The embedded player requires an origin referrer, not the screen path or query.
    headers(res,screenPolicy+"'none'"+youtubeFrame,youtubeFrame?"strict-origin-when-cross-origin":undefined);
    if(req.params.vehicle==='ipad-backup')return res.type('html').send(backupHtml);
    res.sendFile(path.join(__dirname,'index.html'));
  });
  r.get(start+'/state',async(req,res,next)=>{
    try{
      const id=req.params.vehicle;
      const row=await getMode(id);
      const {rows:[data]}=await db.query(sqlActive,[id]);
      res.set('Cache-Control','no-store').json(publicConfig(data?.settings??defaultFor(id),row));
    }catch(e){next(e)}
  });
  const publicLimit=rateLimit({windowMs:60000,limit:90,standardHeaders:'draft-7',legacyHeaders:false});
  r.get(start+'/:type(qr-booking|qr-reviews).png',publicLimit,async(req,res,next)=>{
    try{
      const id=req.params.vehicle;
      const {rows:[data]}=await db.query(sqlActive,[id]);
      const key=req.params.type==='qr-booking'?'booking':'reviews';
      const config=publicConfig(data?.settings??defaultFor(id),await getMode(id));
      if(!config.qr[key]||(key==='booking'&&!config.flags.booking))return res.sendStatus(404);
      res.set('Cache-Control','no-store').type('png').send(await QRCode.toBuffer(qrLink(config,key,id),{width:360,margin:4,errorCorrectionLevel:'M'}));
    }catch(e){next(e)}
  });
  r.post(start+'/presence',publicLimit,(req,res)=>{
    if(req.body?.installed===true) lastSeen.set(req.params.vehicle,new Date().toISOString());
    res.sendStatus(204);
  });
  r.get(start+'/manifest.webmanifest',(req,res)=>{
    const base='/passenger/'+req.params.vehicle+'/vip/';
    const iconColor=req.params.vehicle==='ipad-backup'?'blue':'green';
    const label={'vehicle-1':'Suburban 1 VIP','vehicle-2':'Vehículo 2 VIP','ipad-backup':'iPad Respaldo VIP'}[req.params.vehicle];
    res.type('application/manifest+json').json({id:base,start_url:base,scope:base,name:label,short_name:label,display:'standalone',orientation:'landscape',theme_color:'#11100e',background_color:'#11100e',icons:[192,512].map(n=>({src:'/passenger-assets/passenger-'+iconColor+'-'+n+'.png',sizes:n+'x'+n,type:'image/png'}))});
  });
  const staticFiles=new Set(['app.mjs','locale.mjs','games.mjs','games.css','tour.mjs','boston-carousel.mjs','vip.css','driver-contact-qr.png','sw.js','media/latin.mp3','media/jazz.mp3','media/instrumental.mp3','media/pop.mp3','media/relax.mp3','media/logan-film.mp4','media/suburban-film-hd.mp4','media/suburban-cesar-clip.mp4','media/suburban-cesar-poster.webp','media/new-england-film.mp4']);
  for(const file of staticFiles) {
    r.get([start+'/'+file,start+'/preview/'+file],(req,res,next)=>{
      res.set('Cache-Control',file==='driver-contact-qr.png'?'public, max-age=86400':'no-cache');
      if(file.endsWith('.mjs'))res.type('text/javascript');
      res.sendFile(path.join(__dirname,file),e=>{
        if(!e||e.code==='ECONNABORTED'||req.aborted||res.destroyed)return;
        if(e.status===404&&!res.headersSent)return res.sendStatus(404);
        next(e);
      });
    });
  }
  return r;
}
module.exports={createVipRouter,validSettings,publicConfig,meta};
