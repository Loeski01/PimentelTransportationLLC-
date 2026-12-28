'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
function route({mailFails=false,intakeFails=false,promotion=false,locations=[],dispatchEnabled=true,roadMiles=10}={}){
 const routes={};const app={use(){},get(){},post(path,fn){routes[path]=fn},listen(){}};const express=()=>app;express.json=()=>()=>{};
 let forwarded,mailCalls=0,mapCalls=0;
 const context=vm.createContext({console:{log(){},error(){}},process:{env:{BREVO_API_KEY:'test',BREVO_SENDER_EMAIL:'sender@example.com',BOOKING_DISPATCH_PRODUCTION_ENABLED:String(dispatchEnabled),BOOKING_SERVICE_SECRET:'x'.repeat(40),BOOKING_DISPATCH_URL:'https://dispatch.onrender.com/booking/intake'}},URL,AbortSignal,AbortController,setTimeout,clearTimeout,Buffer,
  require(name){if(name==='./booking/stripe-key-mode')return require('./stripe-key-mode');if(name==='./assets/address-suggestions')return require('../assets/address-suggestions');if(name==='./booking/census-geocoder')return require('./census-geocoder');if(name==='./booking/vehicle-source')return require('./vehicle-source');if(name==='./booking/child-seats')return require('./child-seats');if(name==='./booking/driver-operational-details')return require('./driver-operational-details');if(name==='express')return express;if(name==='stripe')return function(){};if(name==='node:crypto')return require(name);if(name==='./booking/logan-airport-boundary.json')return require('./logan-airport-boundary.json');if(name==='node:timers/promises')return {setTimeout:async()=>{}};if(name==='./booking/production-dispatch-sender')return {createProductionDispatchSender:()=>async b=>{forwarded=b;if(intakeFails)throw Error('intake failed');return {stored:true,reference:b.reference}}};throw Error('Unexpected dependency '+name)},
  fetch:async url=>{
   if(String(url).endsWith('/dispatch/website-promotion'))return {ok:true,json:async()=>({enabled:promotion})};
   if(String(url).includes('brevo.com')){mailCalls++;return {ok:!mailFails,status:503,json:async()=>({messageId:'test'})}}
   mapCalls++;return {ok:true,json:async()=>mapCalls<=2?[locations[mapCalls-1]??{lat:'42',lon:'-71',display_name:'Boston'}]:{code:'Ok',routes:[{distance:roadMiles*1609.344,duration:1200}]}};
  }
 });
 vm.runInContext(fs.readFileSync('server.js','utf8'),context);
 return {async call(overrides={}){let status=200,data;const res={setHeader(){},status(n){status=n;return this},json(d){data=d}};await routes['/api/booking-request']({ip:'test',body:{name:'Test Passenger',email:'test@example.com',phone:'+16175550123',from:'Boston',to:'Woburn',date:'2026-11-20',time:'14:30',passengers:'1',details:'TEST',payment:'later',tier:'luxury',tipPercent:0,tipCents:0,expectedFareCents:8000,...overrides}},res);return {status,data}},get forwarded(){return forwarded},get mailCalls(){return mailCalls},get mapCalls(){return mapCalls}};
}
test('public booking forwards server-calculated amount and exact reference before notices',async()=>{const h=route();const r=await h.call();assert.equal(r.status,200);assert.equal(r.data.reference,h.forwarded.reference);assert.equal(h.forwarded.fareCents,8000);assert.equal(r.data.received,true);assert.equal(r.data.dispatchStored,true);assert.equal(h.mailCalls,2)});
test('a stored booking remains received when email provider fails',async()=>{const h=route({mailFails:true});const r=await h.call();assert.equal(r.status,200);assert.equal(r.data.received,true);assert.equal(r.data.adminNoticeSent,false);assert.equal(r.data.customerNoticeSent,false)});
test('failed intake does not send misleading received notices',async()=>{const h=route({intakeFails:true});const r=await h.call();assert.equal(r.status,502);assert.equal(h.mailCalls,0)});

test('unpriced request persists null fare without calling maps and preserves tip preference',async()=>{
 const h=route();const r=await h.call({quotePending:true,expectedFareCents:undefined,tipPercent:15});
 assert.equal(r.status,200);assert.equal(h.mapCalls,0);assert.equal(h.forwarded.fareCents,null);
 assert.equal(h.forwarded.quotePending,true);assert.match(h.forwarded.details,/15%/);assert.equal(h.forwarded.tipCents,0);
 assert.equal(r.data.received,true);assert.equal(h.mailCalls,2);
});
test('unpriced intake failure sends no received notices',async()=>{const h=route({intakeFails:true});const r=await h.call({quotePending:true});assert.equal(r.status,502);assert.equal(h.mailCalls,0)});

test('regular Suburban booking cannot drop below its final minimum and rejects stale prices',async()=>{
 const active=route({promotion:true});
 const accepted=await active.call({expectedFareCents:7500,tipPercent:10});
 assert.equal(accepted.status,200);
 assert.equal(active.forwarded.fareCents,7500);
 assert.equal(active.forwarded.tipCents,750);
 const stale=route({promotion:true});
 assert.equal((await stale.call()).status,409);
 assert.equal(stale.forwarded,undefined);
});

test('Logan SUV fixed fare is accepted in both directions and stale quotes are rejected',async()=>{
 const airport={lat:'42.3656',lon:'-71.0096',display_name:'Boston Logan International Airport'};
 const near={lat:'42.35',lon:'-71.07',display_name:'Boston'};
 const far={lat:'42.49',lon:'-71.15',display_name:'Woburn'};
 const street='1 Harborside Dr, Boston, MA, 02128';
 const streetLocation={...airport,display_name:street};
 const cases=[
  ['Boston Logan International Airport','Boston',[airport,near],8000],
  ['Boston','Boston Logan International Airport',[near,airport],8000],
  ['Boston Logan International Airport','Woburn',[airport,far],7500],
  ['Woburn','Boston Logan International Airport',[far,airport],7500],
  [street,'Boston',[streetLocation,near],8000],
  ['Terminal access road','Boston',[{...airport,display_name:'Terminal access road'},near],8000],
  ['Boston','Terminal access road',[near,{...airport,display_name:'Terminal access road'}],8000],
  ['Boston',street,[near,streetLocation],8000],
  [street,'Woburn',[streetLocation,far],7500],
  ['11 Harborside Dr, Boston, MA, 02128','Boston',[near,near],7500],
  ['Logan Street, Boston','Boston',[near,near],7500]
 ];
 for(const [from,to,locations,expectedFareCents] of cases){
  const h=route({promotion:true,locations});
  const r=await h.call({from,to,expectedFareCents});
  assert.equal(r.status,200,from+' to '+to);
  assert.equal(h.forwarded.fareCents,expectedFareCents);
 }
 const stale=route({promotion:true,locations:[airport,near]});
 const rejected=await stale.call({from:'Boston Logan International Airport',to:'Boston',expectedFareCents:9000});
 assert.equal(rejected.status,409);assert.equal(stale.forwarded,undefined);
});

test('priced one-way requests are never acknowledged when dispatch is disabled',async()=>{
 const h=route({dispatchEnabled:false});const r=await h.call();
 assert.equal(r.status,503);assert.equal(h.mailCalls,0);assert.equal(h.mapCalls,0);assert.equal(h.forwarded,undefined);
});

test('long SUV booking accepts the new total and rejects the earlier discounted total',async()=>{
 const applied=route({promotion:true,roadMiles:110});
 assert.equal((await applied.call({expectedFareCents:39500})).status,200);
 assert.equal(applied.forwarded.fareCents,39500);
 const stale=route({promotion:true,roadMiles:110});
 assert.equal((await stale.call({expectedFareCents:35100})).status,409);
 assert.equal(stale.forwarded,undefined);
 assert.equal(stale.mailCalls,0);
});

test('mixed child seats book online, without a separate confirmation, at $20 apiece',async()=>{
 const childSeats={seats:[
  {type:'Rear-facing',age:'10 months',weight:'20 lb'},
  {type:'Booster',age:'7 years',weight:'56 lb'}
 ]};
 const h=route();
 const r=await h.call({passengers:'3',childSeats,flightNumber:'aa 234',details:'PRIVATE NOTE',expectedFareCents:12000});
 assert.equal(r.status,200);
 assert.equal(r.data.totalCents,12000);
 assert.equal(h.forwarded.fareCents,12000);
 assert.match(h.forwarded.details,/Rear-facing.*Booster/s);
 assert.deepEqual(h.forwarded.driverDetails,{flightNumber:'AA234',childSeats:childSeats.seats});
 assert.doesNotMatch(JSON.stringify(h.forwarded.driverDetails),/PRIVATE|12000/);
 assert.equal(h.mailCalls,2);
 const wrong=route();
 assert.equal((await wrong.call({passengers:'3',childSeats,expectedFareCents:8000})).status,409);
 assert.equal(wrong.forwarded,undefined);
 const invalid=route();
 assert.equal((await invalid.call({passengers:'2',childSeats,expectedFareCents:12000})).status,400);
 assert.equal(invalid.forwarded,undefined);
});

test('flight details stay optional for regular rides and invalid flight text is rejected',async()=>{
 const h=route();
 assert.equal((await h.call()).status,200);
 assert.equal(h.forwarded.driverDetails,undefined);
 const invalid=route();
 assert.equal((await invalid.call({flightNumber:'Call me at desk'})).status,400);
 assert.equal(invalid.forwarded,undefined);
});
