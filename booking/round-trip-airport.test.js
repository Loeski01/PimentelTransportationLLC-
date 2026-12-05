'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'), source=fs.readFileSync(path.join(root,'server.js'),'utf8');
const express=()=>({get(){},post(){},use(){},listen(){}});express.json=()=>()=>{};
const logan='1 Harborside Dr, Boston, MA 02128',city='Boston, MA',inside='Inside six miles, MA',outside='Outside six miles, MA',airport='Boston Logan International Airport',terminal='Logan Terminal E',street='Logan Street, Boston, MA',green='T. F. Green Airport';
const locations={
 [logan]:[42.3656,-71.0096],[airport]:[42.3656,-71.0096],[terminal]:[42.3656,-71.0096,'Terminal access road'],
 [city]:[42.35,-71.07],[street]:[42.35,-71.07],[green]:[41.724,-71.428],
 [inside]:[42.36294444+5.99/3958.7613*180/Math.PI,-71.00638889],
 [outside]:[42.36294444+6.01/3958.7613*180/Math.PI,-71.00638889]
};
function server(short=false){
 return vm.runInNewContext(source+'\n({calculateRoundTrip,calculateFare});',{
  process:{env:{}},URL,AbortSignal,console,
  require(id){if(id==='express')return express;if(id==='stripe')return function(){};if(id==='node:timers/promises')return {setTimeout:async()=>{}};return require(path.resolve(root,id));},
  fetch:async url=>{const u=new URL(url);let result;
   if(u.hostname==='nominatim.openstreetmap.org'){const q=u.searchParams.get('q'),[lat,lon,display_name=q]=locations[q];result=[{lat,lon,display_name}];}
   else if(u.hostname==='router.project-osrm.org')result={code:'Ok',routes:[{distance:short?10:16093.44,duration:short?30:1200}]};
   else throw Error('Unexpected upstream: '+u.hostname);
   return {ok:true,json:async()=>result};
  }
 });
}
for(const [from,to,discount,extras] of [[logan,inside,0,1000],[inside,logan,0,1000],[logan,outside,1600,1000],[outside,logan,1600,1000],[city,inside,1600,0]])test('round-trip discount: '+from+' to '+to,async()=>{
 const q=await server().calculateRoundTrip({from,to,date:'2026-12-10',time:'10:00',returnDate:'2026-12-10',returnTime:'12:00'});
 assert.equal(q.discountCents,discount);assert.equal(q.discountPercent,discount?10:0);assert.equal(q.extrasCents,extras);assert.equal(q.totalCents,16000+extras-discount);
});
for(const [from,to,fee,total,short=false] of [[street,city,0,8000],[city,street,0,8000],[airport,city,10,9000],[terminal,city,10,9000],[logan,city,10,9000],[city,terminal,0,8000],[green,city,10,9000],[airport,city,10,6500,true],[street,city,0,6500,true]])test('surcharge: '+from+' to '+to+(short?' (minimum route)':''),async()=>{
 const q=await server(short).calculateFare(from,to);assert.equal(q.airportFee,fee);assert.equal(q.amount,total);
});
