'use strict';
const test=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm');
const fs=require('node:fs'), path=require('node:path');
const root=path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(root,'server.js'),'utf8');
const timing={date:'2027-01-01',time:'10:00',returnDate:'2027-01-02',returnTime:'12:00'};
const A='1 Harborside Dr, Boston, MA 02128', B='200 Test St, Boston, MA', C='300 Test Ave, Boston, MA', D='400 Test Rd, Boston, MA', E='500 Test St, Framingham, MA';
const pts={[A]:[42.3656,-71.0096],[B]:[42.35,-71.08],[C]:[42.34,-71.05],[D]:[42.36,-71.06],[E]:[42.304,-71.427]};
const cord=arr=>arr.map(k=>pts[k].slice().reverse().join(',')).join(';');
function fake() {
 let time=Date.now();
 class TestDate extends Date {static now(){return time;}}
 const routes=[],handlers={};
 const express=()=>({get(p,f){handlers[p]=f},post(p,f){handlers[p]=f},use(){},listen(){}});express.json=()=>()=>{};
 const app=vm.runInNewContext(source+'\n({calculateRoundTrip,calculateRegularFare,bookingStops});',{
   process:{env:{}},Date:TestDate,URL,AbortSignal,console,
   require(id){if(id==='express')return express;if(id==='stripe')return function(){};if(id==='node:timers/promises')return {setTimeout:async ms=>{time+=ms;}};return require(path.resolve(root,id));},
   fetch:async url=>{
    const u=new URL(url);
    if(u.hostname==='nominatim.openstreetmap.org'){
     const q=u.searchParams.get('q'),point=pts[q];
     return {ok:true,json:async()=>point?[{lat:point[0],lon:point[1],display_name:q}]:[]};
    }
    if(u.hostname==='router.project-osrm.org'){
     const coordinates=u.pathname.split('/').pop();routes.push(coordinates);
     const count=coordinates.split(';').length;
     return {ok:true,json:async()=>({code:'Ok',routes:[{distance:(10+5*(count-2))*1609.344,duration:(20+10*(count-2))*60}]})};
    }
    throw new Error('Unexpected outbound fetch');
   }
 });
 const quote=async(path,body)=>{
   const r={code:200,setHeader(){},status(x){this.code=x;return this;},json(x){this.data=x;}};
   await handlers[path]({body},r);return JSON.parse(JSON.stringify(r));
 };
 return {...app,quote,routes};
}

test('ordered route is priced as a single itinerary, not individual base fares',async()=>{
 const v=fake();
 const base=await v.quote('/api/quote',{from:B,to:D});
 const changed=await v.quote('/api/quote',{from:B,to:D,stops:[C,E]});
 assert.equal(base.data.amount,8000);assert.equal(changed.data.amount,12500);
 assert.equal(changed.data.miles,20);assert.equal(changed.data.minutes,40);
 assert.deepEqual(changed.data.stops,[C,E]);
 assert.deepEqual(v.routes,[cord([B,D]),cord([B,C,E,D])]);
 const reorder=await v.quote('/api/quote',{from:B,to:D,stops:[E,C]});
 assert.deepEqual(reorder.data.stops,[E,C]);assert.equal(v.routes.at(-1),cord([B,E,C,D]));
});

test('local Logan price adds just additional mileage and time; stops beyond radius use routed rates',async()=>{
 const v=fake();
 const same=await v.quote('/api/quote',{from:A,to:B});
 const local=await v.quote('/api/quote',{from:A,to:B,stops:[C]});
 const far=await v.quote('/api/quote',{from:A,to:B,stops:[E]});
 assert.equal(same.data.amount,8000);assert.equal(local.data.amount,10250);
 assert.equal(local.data.pricingRule,'logan_road_mileage');
 assert.equal(far.data.amount,10250);assert.equal(far.data.pricingRule,'logan_road_mileage');
});
test('round trip returns through reversed stops unless estimator supplies a separate return plan',async()=>{
 const v=fake();
 const normal=await v.quote('/api/round-trip-quote',{from:B,to:D,stops:[C,E],...timing});
 assert.deepEqual(normal.data.stops,[C,E]);assert.deepEqual(normal.data.returnStops,[E,C]);
 assert.deepEqual(v.routes,[cord([B,C,E,D]),cord([D,E,C,B])]);
 const custom=await v.quote('/api/round-trip-quote',{from:B,to:D,stops:[C],returnFrom:E,returnTo:B,returnStops:[],...timing});
 assert.deepEqual(custom.data.returnStops,[]);
 assert.equal(v.routes.at(-1),cord([E,B]));
});
test('invalid lists cannot become silently ignored stops',async()=>{
 const v=fake();
 for(const stops of [null,'address',[{}],['  '],['a\nb'],['x'.repeat(201)],Array(6).fill(C)]){
   const result=await v.quote('/api/quote',{from:A,to:B,stops});
   assert.equal(result.code,400);assert.equal(result.data.code,'INVALID_STOPS');
 }
 assert.deepEqual(v.routes,[]);
 const notFound=await v.quote('/api/quote',{from:A,to:B,stops:['864 Nonexistent Test Avenue, MA']});
 assert.equal(notFound.code,422);assert.equal(notFound.data.code,'ADDRESS_NOT_FOUND');
 assert.deepEqual(v.routes,[]);
});
