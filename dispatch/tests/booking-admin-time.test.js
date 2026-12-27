'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'../booking-admin.html'),'utf8');
function evaluate(){
 const script=html.replace('__BOOKING_API_BASE__',JSON.stringify('/booking')).match(/<script>([\s\S]*?)<\/script>/)[1];
 const node=()=>({children:[],textContent:'',style:{},append(...children){this.children.push(...children)},addEventListener(){},replaceChildren(...children){this.children=children}});
 const document={getElementById:()=>node(),createElement:node,createTextNode:value=>({textContent:value})};
 const context=vm.createContext({document,fetch:()=>new Promise(()=>{})});
 vm.runInContext(script,context);
 return context;
}
const textTree=node=>[node.textContent,...(node.children||[]).flatMap(textTree)].join('\n');
test('booking pickup formats Boston local time and unambiguous Spanish calendar date',()=>{
 const c=evaluate(),format=c.formatBookingPickup;
 for(const [time,expected] of [['03:00:00','3:00 AM'],['15:00','3:00 PM'],['00:00','12:00 AM'],['12:00:00','12:00 PM'],['23:59:12','11:59:12 PM']]){
  assert.equal(format('2027-01-10',time),`10 de enero de 2027 · ${expected} (hora de Boston)`);
 }
 assert.equal(format('2027-07-10','02:30'),'10 de julio de 2027 · 2:30 AM (hora de Boston)');
 assert.match(format('2027-02-30','25:00'),/Fecha no disponible · Hora no disponible/);
 assert.match(format('2027-01-10',null),/Hora no disponible/);
});
test('all reservation cards render explicit AM/PM without changing stored fields',()=>{
 const c=evaluate();
 const b={reference:'PT-TEST',passenger_name:'Persona de prueba',pickup_local_date:'2027-01-10',pickup_local_time:'03:00:00',pickup_address:'Weymouth',destination_address:'Logan',fare_cents:8000,status:'received',payment_display:'later',service_tier:'luxury'};
 const original=JSON.stringify(b);
 for(const type of ['transfer','hourly']){
  const text=textTree(c.standardCard(b,type));
  assert.match(text,/10 de enero de 2027 · 3:00 AM \(hora de Boston\)/);
  assert.match(text,/Tarifa estimada: \$80\.00/);assert.doesNotMatch(text,/03:00:00/);
 }
 const round={reference:'PT-ROUND',customer_name:'Persona de prueba',outbound:{from:'Weymouth',to:'Logan',date:'2027-01-10',time:'03:00'},return_leg:{date:'2027-01-11',time:'15:15'},fare_cents:16000,status:'pending',tier:'luxury'};
 const text=textTree(c.roundTripCard(round,false));
 assert.match(text,/10 de enero de 2027 · 3:00 AM \(hora de Boston\)/);
 assert.match(text,/11 de enero de 2027 · 3:15 PM \(hora de Boston\)/);
 assert.equal(JSON.stringify(b),original);
});
