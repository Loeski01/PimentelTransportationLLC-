'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const root=require('node:path').resolve(__dirname,'..');
const express=require(root+'/node_modules/express');
if(!process.env.DISPATCH_FARE_PGLITE_MODULE)throw Error('Set DISPATCH_FARE_PGLITE_MODULE to an isolated PGlite installation');
const {PGlite}=require(process.env.DISPATCH_FARE_PGLITE_MODULE);
const {chromium}=require(process.env.PANEL_TEST_PLAYWRIGHT_MODULE||'playwright');
const {createDispatchRouter}=require(root+'/router');
(async()=>{
 const pg=new PGlite();await pg.exec(fs.readFileSync(root+'/schema.sql','utf8'));await pg.exec("CREATE TABLE dispatch_arrival_sms (trip_id BIGINT PRIMARY KEY REFERENCES dispatch_trips(id),status TEXT NOT NULL,message_id TEXT,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
 const query=async(sql,params)=>{const r=await pg.query(sql,params);return {...r,rowCount:r.affectedRows||r.rows.length}};
 const db={query,connect:async()=>({query,release(){}})};const calls=[];
 const app=express();app.use(express.json());
 app.get('/panel',(req,res)=>res.sendFile(root+'/private-panel.html'));
 app.get('/live-gps-client.js',(req,res)=>res.sendFile(root+'/live-gps-client.js'));
 app.get('/auth/session',(req,res)=>res.json({authenticated:true,role:'admin'}));
 app.use('/dispatch',createDispatchRouter({db,requireAdmin(req,res,next){req.session={userId:1};next()},requireDriver(req,res){res.sendStatus(403)},previewFare:async payload=>{calls.push(payload);return {fareCents:payload.destinationAddress==='New destination'?8500:7500,discountCents:0,currency:'usd'}}}));
 app.get('/dispatch/admin/live-gps',(req,res)=>res.json({enabled:false,drivers:[]}));app.use((req,res)=>res.json([]));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 let browser;try{
 browser=await chromium.launch({...(process.env.PANEL_TEST_CHROMIUM?{executablePath:process.env.PANEL_TEST_CHROMIUM}:{}),headless:true,args:['--no-sandbox']});
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.goto('http://127.0.0.1:'+server.address().port+'/panel');await page.locator('#createTripForm').waitFor({state:'visible'});
 await page.locator('#surname').fill('Fixture only');await page.locator('#pickup').fill('Old origin');await page.locator('#destination').fill('Old destination');await page.locator('#pickupAt').fill('2027-01-10T10:00');await page.locator('#manualFareTier').selectOption('comfort');await page.locator('#calculateManualFare').click();
 await page.waitForFunction(()=>document.getElementById('manualFareAmount').value==='75.00');
 await page.locator('#create').click();const card=page.locator('#trips section').filter({hasText:'Fixture only'});
 await card.getByText('Vehículo solicitado: Comfort').waitFor();
 let row=(await pg.query('SELECT requested_vehicle_tier,fare_cents FROM dispatch_trips')).rows[0];assert.deepEqual(row,{requested_vehicle_tier:'comfort',fare_cents:7500});
 await card.getByRole('button',{name:'Editar viaje',exact:true}).click();
 assert.equal(await page.locator('#editRouteTier').inputValue(),'comfort');await page.locator('[name=destinationAddress]').fill('New destination');
 // No calculate button click necessary; the selected tier was restored automatically.
 await page.waitForFunction(()=>!document.getElementById('applyEditFare').disabled);
 assert.equal(calls.at(-1).tier,'comfort');assert.equal(calls.at(-1).destinationAddress,'New destination');
 await page.locator('#applyEditFare').click();await page.locator('#saveTripEdit').click();
 await card.getByText('Tarifa: $85.00').waitFor();
 row=(await pg.query('SELECT requested_vehicle_tier,fare_cents FROM dispatch_trips')).rows[0];assert.deepEqual(row,{requested_vehicle_tier:'comfort',fare_cents:8500});
 assert.deepEqual(errors,[]);console.log('PASS: mobile creates synthetic Comfort trip, persists tier, auto recalculates changed destination, saves explicit new fare.');
 }finally{await browser?.close();server.closeAllConnections();server.close();await pg.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
