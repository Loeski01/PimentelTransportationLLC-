'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const express=require('express');
const {createDispatchRouter}=require('../router');
const pgliteModule=process.env.DISPATCH_FARE_PGLITE_MODULE;
test('admin edit UI requires explicit fresh calculation or manual amount and offers both',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../private-panel.html'),'utf8');
 const edit=html.slice(html.indexOf('let tripEdit,editQuoteSequence'),html.indexOf('const screenStatus'));
 assert.match(html,/id="applyEditFare"[^>]*>Usar tarifa calculada/);
 assert.match(html,/id="editFareManual"/);
 assert.match(edit,/editQuote\.key===JSON\.stringify\(editQuotePayload\(\)\)/);
 assert.match(edit,/La ruta cambió\. Usa la tarifa calculada o escribe una tarifa manual antes de guardar/);
 assert.match(edit,/fareEdit\?\{fareEdit\}:\{\}/);
 assert.match(edit,/confirm\('¿Guardar la nueva tarifa/);
 assert.match(edit,/admin_fare_editable===true/);
});
test('isolated PostgreSQL: admin fare edits save route and confirmed amount atomically without touching website charges or return fare',{skip:!pgliteModule,timeout:20000},async t=>{
 const {PGlite}=require(pgliteModule),pg=new PGlite();
 t.after(()=>pg.close());
 const schema=fs.readFileSync(path.join(__dirname,'../schema.sql'),'utf8');
 await pg.exec(schema);await pg.exec(schema);
 const query=async(sql,params)=>{const r=await pg.query(sql,params);return {...r,rowCount:r.affectedRows||r.rows.length}};
 const db={query,connect:async()=>({query,release(){}})};
 const app=express();app.use(express.json());
 app.use('/dispatch',createDispatchRouter({db,requireAdmin(req,res,next){if(req.get('x-role')!=='admin')return res.sendStatus(403);req.session={userId:1};next()},requireDriver(req,res){res.sendStatus(403)},sendArrivalSms(){assert.fail('must not send SMS')},previewFare:async ()=>({fareCents:8000,currency:'usd',discountCents:0})}));
 app.use((err,req,res,next)=>res.status(500).json({error:err.message}));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(()=>{server.closeAllConnections();server.close()});
 async function call(route,method='GET',body,expect=200,role='admin'){
  const r=await fetch('http://127.0.0.1:'+server.address().port+'/dispatch'+route,{method,headers:{'content-type':'application/json','x-role':role},...(body?{body:JSON.stringify(body)}:{})});
  const txt=await r.text();assert.equal(r.status,expect,txt);return r.headers.get('content-type')?.includes('json')?JSON.parse(txt):txt;
 }
 const base={passengerSurname:'Fixture',passengerPhone:'',pickupAddress:'Fixture Logan',destinationAddress:'Old destination',pickupLocal:'2027-01-10T10:00'};
 const row=await call('/admin/trips','POST',{...base,requestedVehicleTier:'luxury',fareCents:11000},201);
 const get=async id=>(await call('/admin/trips')).find(r=>String(r.id)===String(id));
 const editPath='/admin/trips/'+row.id;
 let current=await get(row.id);assert.equal(current.admin_fare_editable,true);assert.equal(current.admin_total_cents,11000);assert.equal(current.requested_vehicle_tier,'luxury');
 const quoted=await call('/admin/fare-preview','POST',{serviceType:'transfer',tier:'luxury',pickupAddress:base.pickupAddress,destinationAddress:'New destination'});
 const change={...base,destinationAddress:'New destination',version:current.edit_version,fareEdit:{mode:'quote',tier:'cadillac',cents:quoted.fareCents,targetId:String(row.id),targetVersion:current.edit_version}};
 await call(editPath,'PATCH',change,403,'driver');
 await call(editPath,'PATCH',{...change,fareEdit:{...change.fareEdit,cents:-1}},400);
 await call(editPath,'PATCH',change);
 current=await get(row.id);assert.equal(current.destination_address,'New destination');assert.equal(current.admin_total_cents,8000);assert.equal(current.requested_vehicle_tier,'cadillac');
 await call(editPath,'PATCH',change,409);
 await call(editPath,'PATCH',{...change,version:current.edit_version,destinationAddress:'Second new destination',fareEdit:{mode:'manual',cents:9500,targetId:String(row.id),targetVersion:current.edit_version}});
 current=await get(row.id);assert.equal(current.admin_total_cents,9500);assert.equal(current.destination_address,'Second new destination');
 const history=await call(editPath+'/history');assert(history.some(h=>h.action==='fare:quote:11000:8000'));assert(history.some(h=>h.action==='fare:manual:8000:9500'));
 await query('UPDATE dispatch_trips SET booking_reference=$2 WHERE id=$1',[row.id,'PT-S-FIXTURE']);
 current=await get(row.id);assert.equal(current.admin_fare_editable,false);
 await call(editPath,'PATCH',{...base,version:current.edit_version,fareEdit:{mode:'manual',cents:1,targetId:String(row.id),targetVersion:current.edit_version}},409);
 current=await get(row.id);assert.equal(current.admin_total_cents,9500);assert.equal(current.destination_address,'Second new destination');
 const pair=await call('/admin/trips','POST',{...base,serviceType:'round_trip',returnLocal:'2027-01-11T10:00',fareCents:18000},201);
 const out=await get(pair.trips[0].id),back=await get(pair.trips[1].id);
 // Make requests sequential; PGlite executes on one isolated connection.
 const returned={...base,pickupAddress:'New return pickup',destinationAddress:back.destination_address,pickupLocal:undefined,version:back.edit_version,
  fareEdit:{mode:'manual',tier:'comfort',cents:21000,targetId:String(out.id),targetVersion:out.edit_version,otherVersion:out.edit_version}};
 await call('/admin/trips/'+back.id,'PATCH',returned);
 assert.equal((await get(back.id)).pickup_address,'New return pickup');
 assert.equal((await get(back.id)).admin_total_cents,null);
 assert.equal((await get(out.id)).admin_total_cents,21000);
 assert.equal((await get(out.id)).requested_vehicle_tier,'comfort');assert.equal((await get(back.id)).requested_vehicle_tier,'comfort');
 await call('/admin/trips/'+back.id,'PATCH',returned,409);
});
