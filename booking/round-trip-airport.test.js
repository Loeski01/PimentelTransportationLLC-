'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'), source=fs.readFileSync(path.join(root,'server.js'),'utf8');
const express=()=>({get(){},post(){},use(){},listen(){}});express.json=()=>()=>{};
const logan='1 Harborside Dr, Boston, MA 02128',city='Boston, MA',inside='Inside six miles, MA',outside='Outside six miles, MA',nearTen='Inside ten miles, MA',atTen='At ten miles, MA',pastTen='Outside ten miles, MA',airport='Boston Logan International Airport',terminal='Logan Terminal E',street='Logan Street, Boston, MA',green='T. F. Green Airport',hotel='Hilton Boston Logan Airport Hotel';
const locations={
 [logan]:[42.3656,-71.0096],[airport]:[42.3656,-71.0096],[terminal]:[42.3656,-71.0096,'Terminal access road'],
 [hotel]:[42.3676,-71.0206],['Hyatt Regency Boston Harbor']:[42.3676,-71.0206,'Hyatt Regency Boston Harbor'],['101 Harborside Dr, Boston, MA 02128']:[42.3676,-71.0206,'101 Harborside Drive, Boston MA 02128'],[city]:[42.35,-71.07],[street]:[42.35,-71.07],[green]:[41.724,-71.428],
 [inside]:[42.36294444+5.99/3958.7613*180/Math.PI,-71.00638889],
 [outside]:[42.36294444+6.01/3958.7613*180/Math.PI,-71.00638889],
 ...Object.fromEntries([[nearTen,9.99],[atTen,10],[pastTen,10.01]].map(([name,miles])=>[name,[42.36294444+miles/3958.7613*180/Math.PI,-71.00638889]]))
};
function server({miles=10,minutes=20,promotion=false}={}){
 return vm.runInNewContext(source+'\n({calculateRoundTrip,calculateFare,calculateRegularFare});',{
  process:{env:promotion?{BOOKING_DISPATCH_PRODUCTION_ENABLED:'true',BOOKING_DISPATCH_URL:'https://dispatch.test',PORT:0}:{} },URL,AbortSignal,console,
  require(id){if(id==='express')return express;if(id==='stripe')return function(){};if(id==='node:timers/promises')return {setTimeout:async()=>{}};return require(path.resolve(root,id));},
  fetch:async url=>{const u=new URL(url);let result;
   if(u.hostname==='nominatim.openstreetmap.org'){const q=u.searchParams.get('q'),[lat,lon,display_name=q]=locations[q];result=[{lat,lon,display_name}];}
   else if(u.hostname==='router.project-osrm.org')result={code:'Ok',routes:[{distance:miles*1609.344,duration:minutes*60}]};
   else if(u.hostname==='dispatch.test'&&u.pathname==='/dispatch/website-promotion')result={enabled:true};
   else throw Error('Unexpected upstream: '+u.hostname);
   return {ok:true,json:async()=>result};
  }
 });
}
const timing={date:'2026-12-10',time:'10:00',returnDate:'2026-12-10',returnTime:'12:00'};
for(const other of [city,inside,outside,nearTen,atTen]){
 for(const [from,to] of [[logan,other],[other,logan]])test('SUV one way fixed: '+from+' to '+to,async()=>{
  const q=await server({miles:12,minutes:40,promotion:true}).calculateRegularFare(from,to,'luxury');
  assert.equal(q.pricingRule,'logan_suv_flat');assert.equal(q.amount,8000);
  assert.equal(q.airportFee,0);assert.equal(q.discountCents,0);assert.equal(q.miles,12);
 });
}
for(const [from,to,discount,extras,total,tier='luxury'] of [
 [logan,nearTen,0,0,16000],[nearTen,logan,0,0,16000],
 [logan,pastTen,1000,0,15000],[pastTen,logan,1000,0,15000],
 [city,nearTen,1000,0,15000],
 [logan,inside,0,1000,13900,'comfort'],[outside,logan,0,1000,13900,'comfort']
])test('round trip '+tier+': '+from+' to '+to,async()=>{
 const q=await server().calculateRoundTrip({from,to,...timing,tier});
 assert.equal(q.discountCents,discount);assert.equal(q.discountPercent,discount?10:0);
 assert.equal(q.extrasCents,extras);assert.equal(q.totalCents,total);
});
for(const [from,to,tier,miles,minutes,fee,total] of [
 [street,city,'luxury',10,20,0,8000],[airport,city,'luxury',0.01,0.5,0,8000],
 [terminal,city,'luxury',10,20,0,8000],[city,terminal,'luxury',10,20,0,8000],
 [logan,pastTen,'luxury',15,30,0,10250],[pastTen,logan,'luxury',15,30,0,10250],
 [hotel,city,'luxury',15,30,0,10250],[city,hotel,'luxury',15,30,0,10250],
 [green,city,'luxury',10,20,10,9000],[street,city,'luxury',0.01,0.5,0,7500],
 [logan,city,'comfort',10,20,10,7450],[city,logan,'comfort',10,20,0,6450]
])test('fare and surcharge '+tier+': '+from+' to '+to,async()=>{
 const q=await server({miles,minutes}).calculateFare(from,to,tier);
 assert.equal(q.airportFee,fee);assert.equal(q.amount,total);
});
for(const [miles,mileageCents,total,tier='luxury'] of [
 [29.98,10493,14993],[30,10500,15000],[30.01,10503,15003],[40,13500,18000],
 [99,31200,35700],[100,31500,36000],[100.02,31507,36007],
 [103,32550,37050],[40,11000,14700,'comfort']
])test('mileage '+tier+' at '+miles+' road miles',async()=>{
 const q=await server({miles,minutes:20}).calculateFare(city,street,tier);
 assert.equal(Math.round(q.mileage*100),mileageCents);assert.equal(q.amount,total);
});
for(const [miles,tier,expectedDiscount,expectedTotal,excluded] of [
 [100,'luxury',3600,32400,false],[100.02,'luxury',0,36007,true],[110,'comfort',0,33950,false],
 [211.6553701383918,'luxury',0,87641,true]
])test('long-distance promotion '+tier+' at '+miles+' road miles',async()=>{
 const minutes=miles>200?271.2316666666667:20;
 const q=await server({miles,minutes,promotion:true}).calculateRegularFare(city,street,tier);
 assert.equal(q.discountCents,expectedDiscount);assert.equal(q.amount,expectedTotal);
 assert.equal(Boolean(q.promotionExclusion),excluded);
});
for(const [miles,expectedDiscount,expectedTotal] of [[100,7200,64800],[110,0,79000]])test('round trip promotion at '+miles+' road miles per leg',async()=>{
 const q=await server({miles}).calculateRoundTrip({from:city,to:street,...timing});
 assert.equal(q.discountCents,expectedDiscount);assert.equal(q.totalCents,expectedTotal);
});
test('SUV outside Logan retains current regular discount when enabled',async()=>{
 const q=await server({miles:15,minutes:30,promotion:true}).calculateRegularFare(logan,pastTen,'luxury');
 assert.equal(q.originalFareCents,10250);assert.equal(q.discountCents,1025);assert.equal(q.amount,9225);
});

test('Cadillac Logan flat fare is $100 each way and stays separate from Suburban',async()=>{
 const app=server({miles:12,minutes:40,promotion:true});
 for(const [from,to] of [[logan,atTen],[atTen,logan]]){
  const q=await app.calculateRegularFare(from,to,'cadillac');
  assert.equal(q.amount,10000);assert.equal(q.discountCents,0);assert.equal(q.airportFee,0);
 }
 assert.equal((await app.calculateRegularFare(logan,city,'luxury')).amount,8000);
 const round=await app.calculateRoundTrip({from:logan,to:city,tier:'cadillac',...timing});
 assert.equal(round.totalCents,20000);assert.equal(round.discountPercent,0);
 const outside=await server({miles:15,minutes:30}).calculateFare(logan,pastTen,'cadillac');
 assert.equal(outside.amount,11000);assert.equal(outside.airportFee,0);
});
test('Cadillac uses $90 minimum and adds exactly $0.50 per routed mile in all tiers',async()=>{
 for(const miles of [30,31,99.99,100,100.01,211]){
  const app=server({miles,minutes:20});
  const cad=await app.calculateFare(city,street,'cadillac');
  const sub=await app.calculateFare(city,street,'luxury');
  assert.ok(Math.abs(cad.mileage-sub.mileage-miles*0.50)<1e-8);
 }
 const q=await server({miles:2,minutes:5}).calculateFare(city,street,'cadillac');
 assert.equal(q.amount,9000);
 const long=await server({miles:101,minutes:20,promotion:true}).calculateRegularFare(city,street,'cadillac');
 assert.equal(long.discountCents,0);assert.equal(long.promotionExclusion,'suv_over_100_miles');
});

test('Cadillac regular transfers keep the $90 final minimum on each leg after promotion',async()=>{
 const short=server({miles:2,minutes:5,promotion:true});
 const quote=await short.calculateRegularFare(city,street,'cadillac');
 assert.equal(quote.amount,9000);
 assert.equal(quote.discountCents,0);
 const rt=await short.calculateRoundTrip({from:city,to:street,tier:'cadillac',...timing});
 assert.equal(rt.totalCents,18000);
 assert.equal(rt.discountCents,0);
 const nearFloor=await server({miles:13,minutes:20,promotion:true}).calculateRegularFare(city,street,'cadillac');
 assert.equal(nearFloor.originalFareCents,9700);
 assert.equal(nearFloor.amount,9000);
 assert.equal(nearFloor.discountCents,700);
 const fullDiscount=await server({miles:16,minutes:20,promotion:true}).calculateRegularFare(city,street,'cadillac');
 assert.equal(fullDiscount.amount,9810);
 assert.equal(fullDiscount.discountCents,1090);
});

test('Cadillac Logan trips beyond the radius keep a $100 minimum after discounts in both directions',async()=>{
 const app=server({miles:13,minutes:20,promotion:true});
 for(const [from,to] of [[logan,pastTen],[pastTen,logan]]){
  const q=await app.calculateRegularFare(from,to,'cadillac');
  assert.equal(q.amount,10000);
  assert.equal(q.minimumFareCents,10000);
  assert.equal(q.discountCents,0);
  assert.equal(q.pricingRule,undefined);
 }
 const round=await app.calculateRoundTrip({from:logan,to:pastTen,tier:'cadillac',...timing});
 assert.equal(round.totalCents,20000);
 const nearFloor=await server({miles:15,minutes:20,promotion:true}).calculateRegularFare(logan,pastTen,'cadillac');
 assert.equal(nearFloor.originalFareCents,10500);
 assert.equal(nearFloor.discountCents,500);assert.equal(nearFloor.amount,10000);
 const farther=await server({miles:24,minutes:20,promotion:true}).calculateRegularFare(logan,pastTen,'cadillac');
 assert.equal(farther.amount,12690);
 assert.equal(farther.discountCents,1410);
});

test('Logan flat requires both caps; 12.01 real miles use regular rates and local minimum, without discount',async()=>{
 for(const [tier,flat,rate] of [['luxury',8000,3.5],['sedan',8500,3.5],['cadillac',10000,4]]){
  for(const [from,to] of [[logan,atTen],[atTen,logan]]){
   const exactly=await server({miles:12,minutes:30,promotion:true}).calculateRegularFare(from,to,tier);
   assert.equal(exactly.amount,flat);assert.equal(exactly.pricingRule,'logan_suv_flat');
   const justOver=await server({miles:12.01,minutes:2,promotion:true}).calculateRegularFare(from,to,tier);
   assert.equal(justOver.amount,Math.max(flat,Math.round((35+12.01*rate+1)*100)));
   assert.equal(justOver.pricingRule,'logan_road_mileage');assert.equal(justOver.discountCents,0);
   const southShore=await server({miles:15.786183687266364,minutes:30.66,promotion:true}).calculateRegularFare(from,to,tier);
   assert.equal(southShore.amount,Math.max(flat,Math.round((35+15.786183687266364*rate+15.33)*100)));
   assert.equal(southShore.discountCents,0);assert.equal(southShore.airportFee,0);
   assert.equal(southShore.minimumFareCents,flat);
   const outside=await server({miles:11,minutes:30,promotion:true}).calculateRegularFare(logan,pastTen,tier);
   assert.notEqual(outside.pricingRule,'logan_suv_flat');
  }
  const round=await server({miles:15.786183687266364,minutes:30.66,promotion:true}).calculateRoundTrip({from:logan,to:nearTen,tier,...timing});
  assert.equal(round.totalCents,2*Math.max(flat,Math.round((35+15.786183687266364*rate+15.33)*100)));
  assert.equal(round.discountPercent,0);
 }
 const comfort=await server({miles:15.786183687266364,minutes:30.66,promotion:true}).calculateRegularFare(inside,logan,'comfort');
 assert.equal(comfort.amount,Math.round((30+15.786183687266364*2.75+30.66*.35)*100));
 assert.equal(comfort.pricingRule,undefined);
});

test('known lodging on Logan property is not a flat airport terminal pickup or dropoff for executive categories',async()=>{
 for(const lodging of ['Hyatt Regency Boston Harbor','101 Harborside Dr, Boston, MA 02128']){
  const app=server({miles:2,minutes:5,promotion:true});
  for(const [tier,minimum] of [['luxury',7500],['sedan',7500],['cadillac',9000]]){
   for(const [from,to] of [[lodging,city],[city,lodging]]){
    const q=await app.calculateRegularFare(from,to,tier);
    assert.equal(q.pricingRule,undefined);assert.equal(q.airportFee,0);assert.equal(q.amount,minimum);
   }
  }
 }
});

test('Comfort short Logan pickup adds $10 after minimum and never discounts hotels or dropoffs',async()=>{
 const app=()=>server({miles:0.5,minutes:2,promotion:true});
 for (const from of [logan,airport,terminal]) {
  const q=await app().calculateRegularFare(from,city,'comfort');
  assert.equal(q.amount,6500);assert.equal(q.airportFee,10);assert.equal(q.discountCents,0);
  const inbound=await app().calculateRegularFare(city,from,'comfort');
  assert.equal(inbound.amount,5500);assert.equal(inbound.airportFee,0);assert.equal(inbound.discountCents,0);
 }
 for(const from of [hotel,'Hyatt Regency Boston Harbor','101 Harborside Dr, Boston, MA 02128', green, street]){
  const q=await app().calculateRegularFare(from,city,'comfort');
  assert.equal(q.airportFee,0);assert.equal(q.amount,5500);assert.equal(q.discountCents,0);
 }
 for(const [from,to] of [[logan,city],[city,logan]]){
  const q=await app().calculateRoundTrip({from,to,...timing,tier:'comfort'});
  assert.equal(q.totalCents,12000);assert.equal(q.extrasCents,1000);
  assert.equal(q.discountPercent,0);assert.equal(q.discountCents,0);
 }
});
test('Comfort no promotion inside or outside old Logan radius even when promotion is active',async()=>{
 for(const other of [inside,outside,pastTen]){
  const app=server({promotion:true});
  const out=await app.calculateRegularFare(logan,other,'comfort');
  const back=await app.calculateRegularFare(other,logan,'comfort');
  assert.equal(out.amount,7450);assert.equal(out.discountCents,0);
  assert.equal(back.amount,6450);assert.equal(back.discountCents,0);
 }
 const q=await server({promotion:true}).calculateRegularFare(city,street,'comfort');
 assert.equal(q.amount,6450);assert.equal(q.discountCents,0);
});
