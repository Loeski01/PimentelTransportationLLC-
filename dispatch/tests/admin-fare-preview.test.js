'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),express=require('express');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createAdminFarePreview,FareInputError}=require('../admin-fare-preview');
const {createDispatchRouter}=require('../router');
const base={serviceType:'transfer',tier:'luxury',pickupAddress:'Boston Logan International Airport',destinationAddress:'Cambridge',pickupLocal:'2026-12-18T10:00',returnLocal:'2026-12-18T12:00'};

test('uses the live one-way and standard round-trip quote contract without sending passenger data',async()=>{
 const calls=[];
 const preview=createAdminFarePreview({request:async(url,options)=>{
  calls.push([url,JSON.parse(options.body)]);
  return {ok:true,json:async()=>url.endsWith('/api/quote')?{amount:8000,discountCents:0}:{totalCents:16000,discountCents:0}};
 }});
 const withName={...base,passengerSurname:'Must not be shared',phone:'000'};
 assert.deepEqual(await preview(withName),{fareCents:8000,discountCents:0,currency:'usd'});
 assert.equal((await preview({...withName,serviceType:'round_trip'})).fareCents,16000);
 assert.equal(calls.length,2);
 assert.deepEqual(calls[0],['https://pimenteltransportationllc.onrender.com/api/quote',{from:base.pickupAddress,to:'Cambridge',tier:'luxury'}]);
 assert.deepEqual(calls[1][1],{from:base.pickupAddress,to:'Cambridge',tier:'luxury',date:'2026-12-18',time:'10:00',returnDate:'2026-12-18',returnTime:'12:00'});
});
test('independent return addresses use each selected leg, once, and skip discounts for long selected trips',async()=>{
 const input={...base,serviceType:'round_trip',returnPickupAddress:'Worcester',returnDestinationAddress:'Boston'};
 let long=false, calls=[];
 const preview=createAdminFarePreview({request:async(url,options)=>{
  const {from,to}=JSON.parse(options.body);calls.push([from,to]);
  const outbound=from===base.pickupAddress;
  return {ok:true,json:async()=>outbound
   ?{outboundFareCents:13000,outbound:{amount:14000},discountPercent:10}
   :{outboundFareCents:20000,outbound:{amount:20000,...(long?{promotionExclusion:'suv_over_100_miles'}:{})},discountPercent:0}};
 }});
 assert.deepEqual(await preview(input),{fareCents:30700,discountCents:3300,currency:'usd'});
 assert.deepEqual(calls,[[base.pickupAddress,'Cambridge'],['Worcester','Boston']]);
 long=true;
 assert.equal((await preview(input)).fareCents,34000);
});
test('hourly uses full rates for every tier including Sedan, without a promotion lookup',async()=>{
 const preview=createAdminFarePreview({request:async()=>assert.fail('Hourly must not read the transfer promotion')});
 for(const [tier,durationMinutes,fareCents] of [['luxury',180,28500],['sedan',180,28500],['comfort',120,15000],['cadillac',180,33000]]) {
  assert.deepEqual(await preview({serviceType:'hourly',tier,durationMinutes}),{fareCents,discountCents:0,currency:'usd'});
 }
 await assert.rejects(preview({serviceType:'hourly',tier:'luxury',durationMinutes:120}),FareInputError);
 await assert.rejects(preview({serviceType:'hourly',tier:'sedan',durationMinutes:165}),FareInputError);
 await assert.rejects(preview({serviceType:'hourly',tier:'comfort',durationMinutes:121}),FareInputError);
});
test('HTTP preview denies drivers and performs no database/payment operations',async t=>{
 const app=express(), touched={quote:0};
 app.use(express.json());app.use('/dispatch',createDispatchRouter({
  db:{query(){throw Error('quote should not use DB')},connect(){throw Error('quote should not use DB')}},
  requireDriver(req,res,next){next();},
  requireAdmin(req,res,next){if(req.get('x-test-role')!=='admin')return res.sendStatus(403);next();},
  previewFare:async(body)=>{touched.quote++;if(!body.pickupAddress)throw new FareInputError('Revisa las direcciones.');return {fareCents:87638,discountCents:0,currency:'usd'};}
 }));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>new Promise(r=>server.close(r)));
 const quote=(role,body)=>fetch('http://127.0.0.1:'+server.address().port+'/dispatch/admin/fare-preview',{
  method:'POST',headers:{'content-type':'application/json','x-test-role':role},body:JSON.stringify(body)});
 assert.equal((await quote('driver',base)).status,403);assert.equal(touched.quote,0);
 const result=await quote('admin',base);assert.equal(result.headers.get('cache-control'),'no-store');assert.equal((await result.json()).fareCents,87638);
 const invalid=await quote('admin',{});assert.equal(invalid.status,422);assert.match((await invalid.json()).error,/direcciones/);
});
test('admin panel keeps manual edits through re-quote, quote failure or route changes',async()=>{
 const h=fs.readFileSync(path.join(__dirname,'../private-panel.html'),'utf8');
 const s=h.slice(h.indexOf('const manualServiceType='),h.indexOf("el('createTripForm').onsubmit="));
 const els=new Map();
 const el=id=>{if(!els.has(id))els.set(id,{value:'',append(){},replaceChildren(){},handlers:{},addEventListener(k,f){this.handlers[k]=f;}});return els.get(id);};
 let response;
 el('manualServiceType').value='transfer';el('manualFareTier').value='luxury';el('pickup').value='Logan';el('destination').value='Cambridge';
 const api=vm.runInNewContext(s+'\n({enteredFareCents})',{el,button:()=>({}),node:()=>({append(){},addEventListener(){}}),Intl,fetch:async()=>{if(response instanceof Error)throw response;return response;}});
 const value=el('manualFareAmount'),status=el('manualFareStatus'),button=el('calculateManualFare');
 response={ok:true,json:async()=>({fareCents:8000,discountCents:0})};
 await button.onclick();assert.equal(value.value,'80.00');
 el('destination').handlers.input();assert.equal(value.value,'');
 value.value='92,50';value.handlers.input();assert.equal(api.enteredFareCents(),9250);
 await button.onclick();assert.equal(value.value,'92,50');assert.match(status.textContent,/conserva/);
 response=new Error('Failed to fetch');await button.onclick();assert.equal(value.value,'92,50');assert.match(status.textContent,/escribir/);
 el('destination').handlers.input();assert.equal(value.value,'92,50');
});

test('custom-return Suburban and sedan quotes preserve the $75 final minimum per leg',async()=>{
 const preview=createAdminFarePreview({request:async()=>({ok:true,json:async()=>({outboundFareCents:8000,outbound:{amount:8000},discountPercent:10})})});
 for(const tier of ['luxury','sedan']){
  const q=await preview({...base,tier,serviceType:'round_trip',returnPickupAddress:'Worcester'});
  assert.deepEqual(q,{fareCents:15000,discountCents:1000,currency:'usd'});
 }
});

test('custom-return Cadillac quotes keep the final $90 minimum on both legs',async()=>{
 const sides=[9500,9700];
 const preview=createAdminFarePreview({request:async()=>({ok:true,json:async()=>{const n=sides.shift();return {outboundFareCents:n,outbound:{amount:n},discountPercent:10};}})});
 const q=await preview({...base,tier:'cadillac',serviceType:'round_trip',returnPickupAddress:'Worcester'});
 assert.deepEqual(q,{fareCents:18000,discountCents:1200,currency:'usd'});
});

test('custom Cadillac return uses each route minimum: $100 for Logan and $90 for a regular leg',async()=>{
 const sides=[{n:10500,min:10000},{n:9500,min:9000}];
 const preview=createAdminFarePreview({request:async()=>({ok:true,json:async()=>{const {n,min}=sides.shift();return {outboundFareCents:n,outbound:{amount:n,minimumFareCents:min},discountPercent:10};}})});
 const q=await preview({...base,tier:'cadillac',serviceType:'round_trip',returnPickupAddress:'Worcester',returnDestinationAddress:'Boston'});
 assert.deepEqual(q,{fareCents:19000,discountCents:1000,currency:'usd'});
});

test('keeps the address order, shows miles, and rejects a direct quote that ignores stops',async()=>{
 const stops=['First stop','Second stop'];
 const oneWay={...base,stops:[' First stop ',stops[1]]};
 const seen=[];
 const preview=createAdminFarePreview({request:async(url,options)=>{
  const body=JSON.parse(options.body);seen.push(body);
  return {ok:true,json:async()=>({amount:11900,discountCents:0,miles:18.4,stops:body.stops})};
 }});
 assert.deepEqual(await preview(oneWay),{fareCents:11900,discountCents:0,currency:'usd',routeMiles:18.4});
 assert.deepEqual(seen[0].stops,stops);
 const legacy=createAdminFarePreview({request:async()=>({ok:true,json:async()=>({amount:8000,discountCents:0,miles:9})})});
 await assert.rejects(legacy(oneWay),/no se usó el precio/i);
 await assert.rejects(preview({...base,stops:Array(6).fill('Boston')}),FareInputError);
});

test('round-trip quote sends reversed default or explicit return stops and addresses',async()=>{
 const requests=[];
 const preview=createAdminFarePreview({request:async(url,options)=>{
  const body=JSON.parse(options.body);requests.push(body);
  return {ok:true,json:async()=>({totalCents:21500,discountCents:0,stops:body.stops,
   returnStops:body.returnStops, outbound:{miles:19},inbound:{miles:22}})};
 }});
 const round={...base,serviceType:'round_trip',stops:['First stop','Second stop']};
 assert.equal((await preview(round)).routeMiles,41);
 assert.deepEqual(requests[0].returnStops,['Second stop','First stop']);
 await preview({...round,returnPickupAddress:'Newton',returnDestinationAddress:'Back Bay',returnStops:[]});
 assert.deepEqual(requests[1].returnStops,[]);
 assert.equal(requests[1].returnFrom,'Newton');
 assert.equal(requests[1].returnTo,'Back Bay');
});

test('custom returns do not discount a Logan leg over the 12 road-mile flat cap',async()=>{
 for(const tier of ['luxury','sedan','cadillac']){
  const preview=createAdminFarePreview({request:async(url,options)=>{
   const outbound=JSON.parse(options.body).from===base.pickupAddress;
   return {ok:true,json:async()=>outbound?{outboundFareCents:10558,outbound:{amount:10558,pricingRule:'logan_road_mileage'},discountPercent:0}:{outboundFareCents:12000,outbound:{amount:12000},discountPercent:10}};
  }});
  assert.deepEqual(await preview({...base,tier,serviceType:'round_trip',returnPickupAddress:'Worcester',returnDestinationAddress:'Boston'}),{fareCents:22558,discountCents:0,currency:'usd'});
 }
});
