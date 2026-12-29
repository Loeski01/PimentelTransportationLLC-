'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const {createVipRouter, validSettings, publicConfig} = require('../passenger/vip/router');
const fs = require('node:fs');
const {createPassengerRouter} = require('../passenger/router');
const defaults = require('../passenger/vip/config.json');
test('VIP defaults interleave five commercial and five scenic slides', () => {
  assert.equal(validSettings(defaults),true);
  for(const modify of [
    c=>c.slides[0]=c.slides[1], c=>[c.slides[0],c.slides[1]]=[c.slides[1],c.slides[0]],
    c=>c.music.push('unapproved.mp3'), c=>c.idleSeconds=5, c=>c.welcome.en='',
    c=>c.links.reviews='https://example.com/review', c=>c.links.booking='https://example.com',
    c=>c.mode='admin', c=>c.flags.ratings='true', c=>c.qr.reviews='yes'
  ]) {
    const copy=structuredClone(defaults);modify(copy);assert.equal(validSettings(copy),false);
  }
});
test('VIP partner mode excludes commercial slides, booking QR, advertising films and service menu', () => {
  const display=publicConfig(defaults,{mode:'partner',partner_tips:true});
  assert.deepEqual(display.slides,defaults.slides.filter((_,i)=>i%2));
  assert.equal(display.flags.services,false);
  assert.equal(display.flags.booking,false);
  assert.equal(display.qr.booking,false);
  assert.equal(display.links.booking,undefined);
  assert.deepEqual(display.videos,['new-england-film']);
  assert.equal(display.qr.reviews,true);
  assert.equal(display.flags.tips,true);
  assert.equal(publicConfig(defaults,{mode:'pimentel',tips:false}).flags.tips,false);
  assert.equal(publicConfig(defaults,{mode:'pimentel',tips:true}).flags.tips,true);
  assert.equal(defaults.flags.booking,true);
});
test('VIP public routes cannot act as admin; no config or preview auth bypass', async () => {
  const app=express();app.use(express.json());
  let reads=0;
  app.use(createVipRouter({db:{query:async()=>{reads++;return {rows:[]}}},requireAdmin:(req,res)=>res.sendStatus(403)}));
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  try{
    const root='http://127.0.0.1:'+server.address().port;
    const admin=root+'/admin/passenger-vip';
    for(const [url,method] of [[admin,'GET'],[admin+'/catalog','GET'],[admin+'/vehicle-1/settings','GET'],
        [admin+'/vehicle-1/settings','PUT'],[admin+'/vehicle-1/preview','POST'],[admin+'/vehicle-1/restore','POST'],
        [root+'/passenger/vehicle-1/vip/preview/','GET']]) {
      assert.equal((await fetch(url,{method})).status,403);
    }
    assert.equal(reads,0);
    assert.equal((await fetch(root+'/passenger/not-a-vehicle/vip/')).status,404);
    assert.equal((await fetch(root+'/passenger/vehicle-2/vip/qr-booking.png')).status,404);
    const review=await fetch(root+'/passenger/vehicle-1/vip/qr-reviews.png');
    assert.equal(review.status,200);assert.equal(review.headers.get('content-type'),'image/png');
    const shell=await fetch(root+'/passenger/vehicle-1/vip/');
    assert.equal(shell.status,200);
    assert.match(shell.headers.get('content-security-policy'),/frame-ancestors 'none'/);
    assert.match(await shell.text(),/Pimentel VIP Entertainment/);
  }finally{await new Promise(resolve=>server.close(resolve))}
});

test('production mounts VIP before the legacy single-file gate, preserving both entry points', async () => {
  const wiring=fs.readFileSync(require.resolve('../app'),'utf8');
  const vip=wiring.indexOf("app.use(require('./passenger/vip/router')");
  const legacy=wiring.indexOf("app.use(require('./passenger/router')");
  assert.ok(vip>=0 && legacy>vip);
  const app=express();
  const options={db:{query:async()=>({rows:[]})},requireAdmin:(_q,r)=>r.sendStatus(403)};
  app.use(createVipRouter(options));app.use(createPassengerRouter(options));
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  try{
    const root='http://127.0.0.1:'+server.address().port+'/passenger/vehicle-1/';
    const old=await fetch(root);
    const next=await fetch(root+'vip/');
    assert.equal(old.status,200);
    assert.equal(next.status,200);
    assert.match(await next.text(),/Pimentel VIP Entertainment/);
  }finally{await new Promise(resolve=>server.close(resolve));}
});

test('YouTube follows screen settings and old settings inherit the default', () => {
  const older = structuredClone(defaults);
  delete older.flags.youtube;
  assert.equal(publicConfig(older).flags.youtube,true);
  assert.equal(Object.hasOwn(older.flags,'youtube'),false);
  const off=structuredClone(defaults);
  off.flags.youtube=false;
  assert.equal(validSettings(off),true);
  assert.equal(publicConfig(off,{mode:'partner'}).flags.youtube,false);
});

test('VIP welcomes new locales without changing old saved welcome messages', () => {
  assert.deepEqual(Object.keys(defaults.welcome),['en','es','pt-BR','fr','it','zh-Hans']);
  const old=structuredClone(defaults);
  old.welcome={en:'Custom welcome',es:'Hola'};
  assert.equal(validSettings(old),true);
  assert.equal(publicConfig(old).welcome.en,'Custom welcome');
  assert.equal(publicConfig(old).welcome.es,'Hola');
  assert.equal(publicConfig(old).welcome['zh-Hans'],'欢迎乘车');
  assert.equal(Object.hasOwn(old.welcome,'fr'),false);
  old.welcome.fr='   ';
  assert.equal(validSettings(old),false);
});
test('VIP active template strings and tour destinations are available in all six languages', async () => {
  const {languages,hasTranslation,translate,welcome}=await import('../passenger/vip/locale.mjs');
  const {tour,localizeTour}=await import('../passenger/vip/tour.mjs');
  const app=fs.readFileSync(require.resolve('../passenger/vip/app.mjs'),'utf8');
  const keys=[...app.matchAll(/\bt\('([^']+)'\s*,/g)].map(hit=>hit[1]);
  assert.ok(keys.length>35);
  for(const key of keys) assert.ok(hasTranslation(key),key);
  for(const key of ['Home','Music','Games','Language','Latin','Jazz','Instrumental','Pop','Relaxing','Ride in style','New England views','Logan Airport','Pickups and drop-offs at BOS.','Executive transportation','Corporate rides and private transfers.','Hourly chauffeur','Flexible service for meetings and special events.']) assert.ok(hasTranslation(key),key);
  assert.equal(translate('es','Language','Idioma'),'Idioma');
  for(const [locale] of languages){
    assert.equal(welcome[locale],defaults.welcome[locale]);
    assert.equal(tour.length,10);
    for(const row of tour){
      const place=localizeTour(row,locale);
      assert.ok(place.title && place.detail);
      assert.equal(place.photo,row[2]);
      assert.equal(place.url,row[5]);
    }
  }
});

test('every Explore Boston card has a served photo and the three new photos are precached and credited',async()=>{
  const {tour}=await import('../passenger/vip/tour.mjs');
  const sw=fs.readFileSync(require.resolve('../passenger/vip/sw.js'),'utf8');
  const newPhotos=['vip-boston-public-market.webp','vip-union-oyster-house.webp','vip-neptune-oyster.webp'];
  assert.deepEqual(tour.slice(-3).map(row=>row[2]),newPhotos);
  const app=express();
  app.use(createPassengerRouter({db:{query:async()=>({rows:[]})},requireAdmin:(_q,r)=>r.sendStatus(403)}));
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  try{
    const root='http://127.0.0.1:'+server.address().port;
    for(const [,,photo] of tour){
      assert.ok(photo);
      const res=await fetch(root+'/passenger-assets/'+photo);
      assert.equal(res.status,200,photo);
      assert.equal(res.headers.get('content-type'),'image/webp',photo);
      const bytes=Buffer.from(await res.arrayBuffer());
      assert.equal(bytes.subarray(8,12).toString(),'WEBP',photo);
    }
    for(const filename of newPhotos)assert.ok(sw.includes(filename));
    const credits=await (await fetch(root+'/passenger-photo-credits')).text();
    for(const author of ['NewtonCourt','Seasider53','Tim Sackton'])assert.ok(credits.includes(author),author);
  }finally{await new Promise(resolve=>server.close(resolve));}
});

test('Suburban 1 VIP splits all 17 new Boston photos and keeps everyone’s existing slides', async()=>{
  const {campaignBlocks,bostonSets,bostonSlides}=await import('../passenger/vip/boston-carousel.mjs');
  assert.deepEqual(bostonSets.map(group=>group.length),[9,8]);
  const old=defaults.slides;
  const result=campaignBlocks(old).flat();
  const known=new Set(bostonSlides.map(image=>image.file));
  assert.equal(known.size,17);
  assert.deepEqual(result.filter(file=>!known.has(file)),old);
  assert.deepEqual(result.filter(file=>known.has(file)),bostonSlides.map(x=>x.file));
  const app=express();
  const options={db:{query:async()=>({rows:[]})},requireAdmin:(_q,r)=>r.sendStatus(403)};
  app.use(createVipRouter(options));app.use(createPassengerRouter(options));
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  try{
    const root='http://127.0.0.1:'+server.address().port;
    for(const slide of bostonSlides){
      assert.ok(slide.en&&slide.es&&slide.place&&slide.detail&&slide.detailEs);
      const res=await fetch(root+'/passenger-assets/'+slide.file);
      assert.equal(res.status,200,slide.file);
      assert.equal(res.headers.get('content-type'),slide.file.endsWith('.jpg')?'image/jpeg':'image/webp');
      assert.ok((await res.arrayBuffer()).byteLength>100_000);
    }
    assert.equal((await fetch(root+'/passenger-assets/suburban1-vip-boston-18.webp')).status,404);
    const home=await fetch(root+'/passenger-assets/suburban1-vip-home.jpg');
    assert.equal(home.status,200);
    assert.equal(home.headers.get('content-type'),'image/jpeg');
    const finalCover=await fetch(root+'/passenger-assets/suburban1-vip-final-cover.jpg');
    assert.equal(finalCover.status,200);
    assert.equal(finalCover.headers.get('content-type'),'image/jpeg');
    assert.ok((await finalCover.arrayBuffer()).byteLength>100_000);
    const base=root+'/passenger/vehicle-1/vip/';
    assert.equal((await fetch(base+'boston-carousel.mjs')).status,200);
    const worker=await (await fetch(base+'sw.js')).text();
    assert.match(worker,/length:17/);
    assert.match(worker,/device==='vehicle-1'/);
  }finally{await new Promise(resolve=>server.close(resolve));}
});


test('optional split view remains backwards compatible and may be disabled per device', () => {
  const old=structuredClone(defaults);delete old.flags.splitScreen;
  assert.equal(validSettings(old),true);
  assert.equal(publicConfig(old,{mode:'partner'}).flags.splitScreen,true);
  assert.equal(Object.hasOwn(old.flags,'splitScreen'),false);
  const off=structuredClone(defaults);off.flags.splitScreen=false;
  assert.equal(validSettings(off),true);
  assert.equal(publicConfig(off,{mode:'pimentel'}).flags.splitScreen,false);
  assert.equal(publicConfig(defaults,{mode:'pimentel'}).flags.splitScreen,true);
  const wrong=structuredClone(defaults);wrong.flags.splitScreen='true';
  assert.equal(validSettings(wrong),false);
  const partner=publicConfig(defaults,{mode:'partner'});
  assert.equal(partner.flags.splitScreen,true);
  assert.equal(partner.qr.booking,false);
  assert.equal(partner.flags.booking,false);
  assert.equal(partner.links.booking,undefined);
});

test('inline video is restricted to YouTube no-cookie frames on VIP public routes and not preview', async () => {
  const app=express();
  app.use(createVipRouter({db:{query:async()=>({rows:[]})},requireAdmin:(_q,r,n)=>n()}));
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  try {
    const root='http://127.0.0.1:'+server.address().port;
    for(const id of ['vehicle-1','vehicle-2','ipad-backup']){
      const r=await fetch(root+'/passenger/'+id+'/vip/');
      assert.equal(r.status,200);
      assert.match(r.headers.get('content-security-policy'),/frame-src https:\/\/www\.youtube-nocookie\.com$/);
      assert.equal(r.headers.get('referrer-policy'),'strict-origin-when-cross-origin');
      const preview=await fetch(root+'/passenger/'+id+'/vip/preview/');
      assert.equal(preview.status,200);
      assert.doesNotMatch(preview.headers.get('content-security-policy'),/youtube/);
    }
  }finally{await new Promise(resolve=>server.close(resolve));}
});
