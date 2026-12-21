'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const airport='1 Harborside Drive, Boston, MA';
const rox='149 Dudley St, Roxbury, MA 02119';
const west='1961 Centre St, West Roxbury, MA 02132';
const points={
  '149 DUDLEY ST':{city:'ROXBURY',zip:'02119',x:-71.083286261627,y:42.328582364588},
  '1961 CENTRE ST':{city:'WEST ROXBURY',zip:'02132',x:-71.15719228005,y:42.283342586658},
  '1950 CENTRE ST':{city:'WEST ROXBURY',zip:'02132',x:-71.174,y:42.281}
};
function harness({wrongNumber=false,refuseCensus=false,promotion=true,duplicate=false,flag=true}={}){
 const routes={};const express=()=>({get(){},post(k,...handlers){routes[k]=handlers.at(-1)},use(){},listen(){}});express.json=()=>()=>{};
 const requested=[];
 vm.runInNewContext(fs.readFileSync(path.join(root,'server.js'),'utf8'),{
  process:{env:{CENSUS_BACKUP_GEOCODING:String(flag),BOOKING_DISPATCH_PRODUCTION_ENABLED:'true',BOOKING_DISPATCH_URL:'https://dispatch.test/booking/intake'}},URL,AbortSignal,console:{log(){},error(){},warn(){},info(){}},
  require(id){if(id==='express')return express;if(id==='stripe')return function(){};if(id==='node:timers/promises')return {setTimeout:async()=>{}};return require(id.startsWith('.')?path.resolve(root,id):id);},
  async fetch(value){
   const u=new URL(value);
   if(u.hostname==='dispatch.test')return {ok:true,json:async()=>({enabled:promotion})};
   if(u.hostname==='geocoding.geo.census.gov'){
    const street=u.searchParams.get('street').toUpperCase();requested.push(street);
    if(refuseCensus)return {ok:false,status:503};
    const v=points[street];
    if(!v)return{ok:true,json:async()=>({result:{addressMatches:[]}})};
    const item={matchedAddress:(wrongNumber?'148 DUDLEY ST':street)+', '+v.city+', MA, '+v.zip,coordinates:{x:v.x,y:v.y},addressComponents:{city:v.city,zip:v.zip,state:'MA'}};
    return {ok:true,json:async()=>({result:{addressMatches:duplicate?[item,item]:[item]}})};
   }
   return {ok:false,status:503};
  }
 });
 async function run(route,body){let code=200,data;await routes[route]({body},{setHeader(){},status(n){code=n;return this},json(x){data=JSON.parse(JSON.stringify(x));}});return {code,data};}
 return {run,requested};
}
test('when routing vendors are down, verified Roxbury and West Roxbury direct Logan fares remain available both directions',async()=>{
 for(const [from,to] of [[rox,airport],[airport,west],[airport,rox],[west,airport]]){
  for(const [tier,amount] of [['luxury',8000],['cadillac',10000],['sedan',8500]]){
   const {data,code}=await harness().run('/api/quote',{from,to,tier});
   assert.equal(code,200);
   assert.equal(data.amount,amount);assert.equal(data.discountCents,0);assert.equal(data.airportFee,0);
   assert.equal(data.pricingRule,'logan_suv_flat');assert.equal(data.routeDetailsUnavailable,true);
   assert.equal(data.miles,null);assert.equal(data.minutes,null);
  }
 }
});
test('fixed Logan round trip totals both existing flat fares without estimating mileage',async()=>{
 const {code,data}=await harness().run('/api/round-trip-quote',{from:west,to:airport,tier:'luxury',date:'2027-01-05',time:'09:00',returnDate:'2027-01-05',returnTime:'14:00'});
 assert.equal(code,200);assert.equal(data.totalCents,16000);assert.equal(data.discountCents,0);assert.equal(data.outbound.miles,null);assert.equal(data.inbound.minutes,null);
});
test('the fallback cannot guess fare for stops, Comfort, hotels, unmatched or out-of-radius addresses',async()=>{
 const bad=[
  [{from:rox,to:airport,stops:['12 Sample St, Boston, MA']},{}],
  [{from:rox,to:airport,tier:'comfort'},{}],
  [{from:rox,to:'Hilton Boston Logan Airport Hotel'},{}],
  [{from:rox,to:'2 Harborside Drive, Boston, MA'},{}],
  [{from:rox,to:'1 Harborside Drive, Boston, MA 02129'},{}],
  [{from:'1950 Centre St, West Roxbury, MA 02132',to:airport},{}],
  [{from:'149 Dudley St, Roxbury, MA 02132',to:airport},{}],
  [{from:rox,to:airport},{wrongNumber:true}],
  [{from:rox,to:airport},{refuseCensus:true}],
  [{from:rox,to:airport},{duplicate:true}],
  [{from:rox,to:airport},{flag:false}]
 ];
 for(const [body,flags] of bad){const r=await harness(flags).run('/api/quote',body);assert.equal(r.code,503,JSON.stringify(body));assert.equal(r.data.amount,undefined);}
});
test('website accepts a verified flat fare without showing invented trip distance',()=>{
 const ui=fs.readFileSync(path.join(root,'index.html'),'utf8');
 assert.match(ui,/verifiedFlatOnly=!stops.length&&data.pricingRule==='logan_suv_flat'&&data.routeDetailsUnavailable===true&&data.miles===null&&data.minutes===null/);
 assert.match(ui,/Distance and travel time temporarily unavailable/);
});
