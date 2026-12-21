'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {start}=require('./qa-receiver');
const ref=()=> 'PT-S-'+randomBytes(12).toString('hex').toUpperCase();

test('isolated PostgreSQL receiver: protected fixtures, three services, durable retry and two legs', {timeout:45000}, async(t)=>{
 const token=randomBytes(32).toString('hex');
 const email='qa-'+randomBytes(12).toString('hex')+'@example.test';
 const run=await start({testOptions:{token,email}});
 t.after(()=>run.close());
 assert.equal(run.listener.address().address,'127.0.0.1');
 const origin='http://127.0.0.1:'+run.listener.address().port;
 const headers={'content-type':'application/json',authorization:'Bearer '+token};
 const req=(url,body,opts={})=>fetch(origin+url,{method:body?'POST':'GET',headers,...(body?{body:JSON.stringify(body)}:{}),...opts});
 const ready=await req('/ready');
 assert.equal(ready.status,200);
 assert.deepEqual(await ready.json(),{ready:true,mode:'stripe_qa',isolated:true,externalNotices:false});
 const base={name:'Pimentel Stripe QA Fixture',phone:'6175550100',tier:'luxury',passengers:'2',fareCents:14800,extrasCents:0,tipCents:1850,email,
  from:'1 Harborside Drive, Boston, MA',to:'Boston Common, Boston, MA',date:'2030-12-26',time:'09:00',returnDate:'2030-12-27',returnTime:'14:00',stops:['7 Park Street, Boston, MA']};
 assert.equal((await req('/qa/status/'+ref(),null,{headers:{}})).status,403);
 let roundReference;
 for(const service of ['transfer','hourly','round_trip']){
  const reference=ref();
  if(service==='round_trip')roundReference=reference;
  const booking={...base,reference,details:service==='hourly'?'Hourly chauffeur / Servicio por horas: 3':'Synthetic test fixture'};
  const intake=b=>req('/qa/intake',{service,booking:b});
  assert.equal((await intake({...booking,email:'wrong@example.test'})).status,400);
  const results=await Promise.all([intake(booking),intake(booking)]);
  assert.deepEqual(results.map(x=>x.status).sort(),[200,201]);
  assert.equal((await intake({...booking,tipCents:100})).status,409);
  assert.equal((await intake({...booking,date:'2030-12-25'})).status,409);
  for(const role of ['admin','customer']){
   const message={reference,role,to:role==='admin'?'admin-qa@example.test':email,
    subject:'Paid booking / Reserva pagada — '+reference,text:'Total paid / Total pagado: $166.50 '+reference};
   assert.equal((await req('/qa/confirmation',message)).status,200);
   assert.equal((await req('/qa/confirmation',message)).status,200);
   assert.equal((await req('/qa/confirmation',{...message,text:message.text+' changed'})).status,409);
  }
  const observed=await req('/qa/status/'+reference);
  assert.equal(observed.status,200);
  const status=await observed.json();
  assert.equal(status.single+status.round,1);
  assert.equal(status.panelMatches,1);
  assert.equal(status.fare,14800);
  assert.equal(status.tip,1850);
  assert.equal(status.notices,2);
  assert.deepEqual(status.roles,['admin','customer']);
 }
 const login=await fetch(run.origin+'/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({role:'admin',password:run.admin})});
 assert.equal(login.status,200);
 const cookie=login.headers.get('set-cookie').split(';')[0];
 const transfer=()=>fetch(run.origin+'/booking-staging/round-trip/'+roundReference+'/send-to-dispatch',{method:'POST',headers:{cookie,'content-type':'application/json'},body:'{}'});
 let sent=await transfer();
 assert.equal(sent.status,201);
 const receipt=await sent.json();
 assert.deepEqual(receipt.trips.map(x=>x.leg),['OUTBOUND','RETURN']);
 assert.equal(new Set(receipt.trips.map(x=>x.id)).size,2);
 sent=await transfer();
 assert.equal(sent.status,409);
});
