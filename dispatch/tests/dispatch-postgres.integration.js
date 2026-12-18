'use strict';
// Optional isolated smoke suite. Use a fresh, local database named dispatch_release_fixture_*.
const assert=require('node:assert/strict');
const test=require('node:test');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const path=require('node:path');
const {Pool}=require('pg');
const {SCHEMA,ACTIONS,runOnce}=require('../admin-alerts');
const url=process.env.DISPATCH_INTEGRATION_DATABASE_URL;
const PORT=Number(process.env.DISPATCH_INTEGRATION_PORT||43108);
test('real local PostgreSQL: creation, authorization, reassignment, trip states and administrator notification outbox',{skip:!url,timeout:35000},async t=>{
 const dbUrl=new URL(url);
 assert.equal(dbUrl.hostname,'127.0.0.1');
 assert.match(dbUrl.pathname,/^\/dispatch_release_fixture_[a-z0-9_]+$/);
 const db=new Pool({connectionString:url});
 t.after(()=>db.end());
 const empty=await db.query("SELECT to_regclass('dispatch_trips') AS old");
 assert.equal(empty.rows[0].old,null,'use a fresh DB; never truncate preexisting data');
 const password='isolated-test-admin-password-only';
 const intakeKey='isolated-test-intake-secret-only-not-live';
 const child=spawn(process.execPath,[path.resolve(__dirname,'../app.js')],{
  env:{PATH:process.env.PATH,NODE_PATH:process.env.NODE_PATH,DISPATCH_DATABASE_URL:url,
       PORT:String(PORT),DISPATCH_SESSION_SECRET:'isolated-test-session-secret-only-long',
       DISPATCH_ADMIN_PASSWORD:password,BOOKING_SCHEMA_PRODUCTION_ENABLED:'true',BOOKING_INTAKE_PRODUCTION_ENABLED:'true',ROUND_TRIP_PRODUCTION_ENABLED:'true',NODE_ENV:'production',DISPATCH_PRODUCTION_DATABASE_NAME:dbUrl.pathname.slice(1),BOOKING_SERVICE_SECRET:intakeKey},
  stdio:['ignore','pipe','pipe']
 });
 let logs='';for(const stream of [child.stdout,child.stderr])stream.on('data',d=>{logs+=d;});
 t.after(async()=>{if(child.exitCode===null){child.kill();await once(child,'exit');}});
 const base='http://127.0.0.1:'+PORT;
 async function raw(route,method='GET',body,cookie,headers={}){
  return fetch(base+route,{method,headers:{'x-forwarded-proto':'https',...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{}),...headers},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(3000)});
 }
 let ready=false;for(let i=0;i<80;i++){try{ready=(await raw('/ready')).ok;}catch{}if(ready)break;await new Promise(r=>setTimeout(r,100));}
 assert(ready,logs);
 const req=async (route,method='GET',body,cookie,expected=200)=>{
  const reply=await raw(route,method,body,cookie); const txt=await reply.text();
  assert.equal(reply.status,expected,route+' '+txt+' logs:'+logs);
  return txt&&reply.headers.get('content-type')?.includes('json')?JSON.parse(txt):txt;
 };
 const login=async data=>{
  const reply=await raw('/auth/login','POST',data);assert.equal(reply.status,200,await reply.text());
  return reply.headers.get('set-cookie').split(';')[0];
 };
 const a=await login({role:'admin',password});
 const adm='/dispatch/admin';
 const dri='/dispatch/driver/trips';
 const mk=await req(adm+'/drivers','POST',{displayName:'Fixture A',pin:'0111'},a,201);
 const ms=await req(adm+'/drivers','POST',{displayName:'Fixture B',pin:'0222'},a,201);
 assert.equal((await raw('/auth/login','POST',{role:'driver',driverId:Number(mk.id),pin:'111'})).status,401);
 const d1=await login({role:'driver',driverId:Number(mk.id),pin:'0111'});
 const d2=await login({role:'driver',driverId:Number(ms.id),pin:'0222'});
 await req(adm+'/notifications','GET',null,d1,403);
 await req(adm+'/trips','GET',null,null,403);
 const v={passengerSurname:'Isolated fixture',pickupAddress:'Fixture A',destinationAddress:'Fixture B',pickupLocal:'2026-12-20T12:00',passengerPhone:''};
 const manualDetails={flightNumber:'DL400',childSeats:[{type:'Booster',age:'7 years',weight:'56 lb'}]};
 const ride=await req(adm+'/trips','POST',{...v,driverDetails:manualDetails},a,201);
 assert.deepEqual((await req(adm+'/trips','GET',null,a)).find(x=>x.id===ride.id).driver_operational_details,manualDetails);
 const paired=await req(adm+'/trips','POST',{...v,serviceType:'round_trip',returnLocal:'2026-12-21T12:00',returnPickupAddress:'Fixture C',returnDestinationAddress:'Fixture D'},a,201);
 const hourly=await req(adm+'/trips','POST',{...v,destinationAddress:undefined,serviceType:'hourly',durationMinutes:150},a,201);
 const rows=()=>req(adm+'/trips','GET',null,a);
 const get=async id=>(await rows()).find(r=>r.id===id);
 const part=paired.trips;
 assert.equal((await get(part[0].id)).manual_group,(await get(part[1].id)).manual_group);
 assert.equal((await get(part[1].id)).destination_address,'Fixture D');
 assert.equal((await get(hourly.id)).manual_duration_minutes,150);
 assert.equal((await get(hourly.id)).fare_cents,null);
 const editBody={...v,pickupLocal:'2026-12-22T12:00',version:(await get(part[0].id)).edit_version};
 const contradiction=await req(adm+'/trips/'+part[0].id,'PATCH',editBody,a,409);
 assert.match(contradiction.error,/vuelta.*después/);
 assert.equal((await get(part[0].id)).pickup_at,'2026-12-20T17:00:00.000Z');
 async function assign(id,driver){await req(adm+'/trips/'+id+'/approve','POST',{},a);return req(adm+'/trips/'+id+'/assign','POST',{driverId:Number(driver)},a);}
 const state=(driver,id,status,expected=200,extra={})=>req(dri+'/'+id+'/status','POST',{status,...extra},driver,expected);
 await assign(part[0].id,mk.id);await assign(part[1].id,ms.id);await assign(ride.id,mk.id);await assign(hourly.id,ms.id);
 const list1=await req(dri,'GET',null,d1);
 assert.deepEqual(list1.find(x=>x.id===ride.id).driver_operational_details,manualDetails);
 assert(list1.some(x=>x.id===part[0].id)&&!list1.some(x=>x.id===part[1].id));
 assert(list1.every(x=>!Object.keys(x).some(k=>/fare|payment|price|cents/.test(k))));
 await state(d1,ride.id,'accepted');
 const changeBody={previousDriverId:Number(mk.id),driverId:Number(ms.id),version:(await get(ride.id)).edit_version};
 await req(adm+'/trips/'+ride.id+'/reassign','POST',changeBody,d1,403);
 const changed=await req(adm+'/trips/'+ride.id+'/reassign','POST',changeBody,a);
 assert.equal(changed.status,'assigned');
 assert(!(await req(dri,'GET',null,d1)).some(x=>x.id===ride.id));
 assert((await req(dri,'GET',null,d2)).some(x=>x.id===ride.id&&x.status==='assigned'));
 await state(d1,ride.id,'accepted',404);
 await req(dri+'/'+ride.id+'/on-my-way','POST',{},d2,409);
 const history=await req(adm+'/trips/'+ride.id+'/history','GET',null,a);
 assert(history.some(x=>x.action==='reassigned:'+mk.id+':'+ms.id));
 await state(d2,ride.id,'accepted');await req(dri+'/'+ride.id+'/on-my-way','POST',{},d2);
 await req(adm+'/trips/'+ride.id+'/reassign','POST',{previousDriverId:Number(ms.id),driverId:Number(mk.id),version:(await get(ride.id)).edit_version},a,409);
 await state(d2,ride.id,'started',404);
 await req(dri+'/'+ride.id+'/arrive','POST',{},d2);
 await state(d2,ride.id,'started');await state(d2,ride.id,'completed');
 await state(d1,part[0].id,'rejected');await state(d2,hourly.id,'accepted');
 await req(dri+'/'+hourly.id+'/on-my-way','POST',{},d2);await req(dri+'/'+hourly.id+'/arrive','POST',{},d2);
 await state(d2,hourly.id,'no_show',400);await state(d2,hourly.id,'no_show',404,{confirmAtPickup:true});
 await db.query("UPDATE dispatch_trips SET on_my_way_at=NOW()-INTERVAL '16 minutes',arrived_at=NOW()-INTERVAL '14 minutes 58 seconds' WHERE id=$1",[hourly.id]);
 await state(d2,hourly.id,'no_show',404,{confirmAtPickup:true});
 await db.query("UPDATE dispatch_trips SET arrived_at=NOW()-INTERVAL '15 minutes' WHERE id=$1",[hourly.id]);
 await state(d2,hourly.id,'no_show',200,{confirmAtPickup:true});
 // Each round-trip leg uses its own pickup address, not its destination.
 await state(d2,part[1].id,'accepted');
 await db.query("UPDATE dispatch_trips SET pickup_address='BOS Terminal E', destination_address='Boston, MA', on_my_way_at=NOW()-INTERVAL '61 minutes', arrived_at=NOW()-INTERVAL '59 minutes 55 seconds' WHERE id=$1",[part[1].id]);
 const airport=(await req(dri,'GET',null,d2)).find(x=>x.id===part[1].id);
 assert.equal(airport.no_show_wait_minutes,60);
 assert(airport.no_show_remaining_ms>0 && airport.no_show_remaining_ms<=5000);
 await state(d2,part[1].id,'no_show',404,{confirmAtPickup:true});
 await db.query("UPDATE dispatch_trips SET arrived_at=NOW()-INTERVAL '60 minutes' WHERE id=$1",[part[1].id]);
 await state(d2,part[1].id,'no_show',200,{confirmAtPickup:true});
 assert.equal((await req(dri,'GET',null,d2)).find(x=>x.id===part[1].id).no_show_remaining_ms,0);
 const web={reference:'PT-ISOLATED01',name:'Fixture',phone:'+16175550123',email:'fixture@example.invalid',from:'Boston',to:'Cambridge',date:'2026-12-20',time:'14:30',tier:'luxury',payment:'later',fareCents:8000,tipCents:0};
 const webDetails={flightNumber:'AA234',childSeats:[{type:'Rear-facing',age:'10 months',weight:'20 lb'}]};
 const booking=await raw('/booking/intake','POST',{...web,driverDetails:{...webDetails,privateMemo:'PRIVATE',fareCents:8000},details:'PRIVATE DISPATCH NOTE'},null,{'x-booking-service-key':intakeKey});
 assert.equal(booking.status,201,await booking.text());
 const transfer=await req('/booking/'+web.reference+'/send-to-dispatch','POST',{},a);
 await assign(transfer.id,mk.id);
 const webCard=(await req(dri,'GET',null,d1)).find(x=>x.id===transfer.id);
 assert.deepEqual(webCard.driver_operational_details,webDetails);
 assert.doesNotMatch(JSON.stringify(webCard),/PRIVATE|fare|payment|cents/i);
 assert(!(await req(dri,'GET',null,d2)).some(x=>x.id===transfer.id));
 const outboundDetails={flightNumber:'B6101',childSeats:[]};
 const roundWeb={...web,reference:'PT-ISOLATED-ROUND',returnDate:'2026-12-21',returnTime:'10:00',extrasCents:0,driverLegs:{outbound:outboundDetails,inbound:webDetails}};
 const roundResp=await raw('/booking/round-trip-intake','POST',roundWeb,null,{'x-booking-service-key':intakeKey});
 assert.equal(roundResp.status,201,await roundResp.text());
 const roundTransfer=await req('/booking/round-trip/'+roundWeb.reference+'/send-to-dispatch','POST',{},a,201);
 const outgoing=roundTransfer.trips.find(x=>x.leg==='OUTBOUND').id;
 const returning=roundTransfer.trips.find(x=>x.leg==='RETURN').id;
 await assign(outgoing,mk.id);await assign(returning,ms.id);
 const driverA=await req(dri,'GET',null,d1), driverB=await req(dri,'GET',null,d2);
 assert.deepEqual(driverA.find(x=>x.id===outgoing).driver_operational_details,outboundDetails);
 assert.deepEqual(driverB.find(x=>x.id===returning).driver_operational_details,webDetails);
 assert(!driverA.some(x=>x.id===returning)&&!driverB.some(x=>x.id===outgoing));
 const inbox=await req(adm+'/notifications','GET',null,a);
 assert(inbox.some(x=>x.event_type==='new_booking'&&x.reference===web.reference));
 for(const type of Object.values(ACTIONS))assert(inbox.some(x=>x.event_type===type),type);
 await db.query(SCHEMA);
 await db.query('INSERT INTO dispatch_admin_alert_settings(singleton) VALUES(TRUE)');
 const sent=[];
 const worker={db,oneWay:true,roundTrip:true,transport:async event=>{sent.push(event);return{status:'accepted',channel:'sms',id:'local-test-only'};}};
 await runOnce(worker);assert.equal(sent.length,0,'must not backfill historical alerts');
 for(const action of Object.keys(ACTIONS))await db.query("INSERT INTO dispatch_trip_audit(trip_id,actor_role,actor_id,action) VALUES($1,'driver',$2,$3)",[ride.id,ms.id,action]);
 const fresh={...web,reference:'PT-ISOLATED02'};
 assert.equal((await raw('/booking/intake','POST',fresh,null,{'x-booking-service-key':intakeKey})).status,201);
 await db.query("INSERT INTO pt_customer_bookings(reference,customer_name,customer_email,customer_phone,trip_type,tier,outbound,fare_cents) VALUES($1,'Fixture','fixture@example.invalid','+16175550123','one_way','luxury','{}',8000),('PT-ISOLATED03','Fixture','fixture@example.invalid','+16175550123','one_way','luxury','{}',8000)",[fresh.reference]);
 await Promise.all([runOnce(worker),runOnce(worker)]);await runOnce(worker);
 assert.equal(sent.length,9);assert.equal(new Set(sent.map(x=>x.source_key)).size,9);assert.equal(sent.filter(x=>x.event_type==='new_booking').length,2);
 assert.equal((await db.query("SELECT count(*)::int AS n FROM dispatch_admin_alert_outbox WHERE status='accepted'")).rows[0].n,9);
});
