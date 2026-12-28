const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const express=require(root+'/node_modules/express');
const {chromium}=require('playwright');
const {createLiveGpsRouter}=require(root+'/live-gps');
const app=express();app.use(express.json());
const trip={id:'31',driver_id:'7',status:'accepted',on_my_way_at:new Date().toISOString(),pickup_at:new Date().toISOString(),passenger_surname:'FICTICIO',pickup_address:'Test origin',destination_address:'Test destination'};
let active=true;
const db={query:async(s,p)=>s.includes('WHERE t.id=$1')?{rows:active&&p[0]==='31'&&p[1]==='7'?[{id:'31'}]:[]}:{rows:active?[{driver_id:'7',display_name:'Conductor de prueba',trip_id:'31'}]:[]}};
const role=expected=>(req,res,next)=>{if(req.get('x-role')!==expected)return res.sendStatus(403);req.driver={id:'7'};req.sessionID='test-session';next();};
app.get('/panel',(req,res)=>res.sendFile(root+'/private-panel.html'));
app.get('/live-gps-client.js',(req,res)=>res.sendFile(root+'/live-gps-client.js'));
app.get('/live-gps-map.json',(req,res)=>res.sendFile(root+'/live-gps-map.json'));
app.get('/auth/session',(req,res)=>res.json({authenticated:true,role:req.get('x-role')}));
app.post('/auth/logout',(req,res)=>res.sendStatus(204));
app.use('/dispatch',createLiveGpsRouter({db,requireAdmin:role('admin'),requireDriver:role('driver'),enabled:true,pilotDriverIds:'7',traccarEnabled:true,externalSessionIsActive:async()=>true}));
app.get('/dispatch/driver/trips',(req,res)=>res.json(active?[trip]:[]));
app.get('/dispatch/admin/trips',(req,res)=>res.json(active?[trip]:[]));
app.get('/dispatch/admin/drivers',(req,res)=>res.json([{id:'7',display_name:'Conductor de prueba',active:true}]));
app.get('/dispatch/admin/notifications',(req,res)=>res.json([]));
app.get('/dispatch/website-promotion',(req,res)=>res.json({enabled:false}));
app.use((req,res)=>res.json([]));
(async()=>{
const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const url='http://127.0.0.1:'+server.address().port+'/panel';
let browser;
try{
 browser=await chromium.launch({...(process.env.GPS_TEST_CHROMIUM?{executablePath:process.env.GPS_TEST_CHROMIUM}:{}),headless:true,args:['--no-sandbox']});
 const ac=await browser.newContext({extraHTTPHeaders:{'x-role':'admin'},viewport:{width:430,height:932}});
 const dc=await browser.newContext({extraHTTPHeaders:{'x-role':'driver'},permissions:['geolocation'],geolocation:{latitude:42.3601,longitude:-71.0589,accuracy:10},viewport:{width:390,height:844}});
 const admin=await ac.newPage(),driver=await dc.newPage();
 const errors=[];for(const pg of [admin,driver])pg.on('pageerror',e=>errors.push(String(e)));
 await driver.goto(url);await driver.locator('#gpsDriver').waitFor({state:'visible'});
 assert.equal(await driver.locator('#gpsStart').isDisabled(),true);
 await admin.goto(url);await admin.locator('#gpsAdmin').waitFor({state:'visible'});
 await admin.locator('#gpsDriverRows').getByText('No comparte ubicación',{exact:false}).waitFor();
 assert.equal(await admin.locator('#gpsMap circle').count()>0,true); // Base-map city markers, not GPS.
 await driver.locator('#gpsConsent').check();await driver.locator('#gpsStart').click();
 await driver.locator('#gpsDriverStatus').getByText('Ubicación compartida',{exact:false}).waitFor({timeout:20000});
 await admin.locator('#gpsRefresh').click();await admin.locator('#gpsDriverRows').getByText('En vivo',{exact:false}).waitFor();
 await admin.locator('#gpsMap').getByText('Conductor de prueba',{exact:true}).waitFor();
 if(process.env.GPS_TEST_SCREENSHOT)await admin.locator('#gpsAdmin').screenshot({path:process.env.GPS_TEST_SCREENSHOT});
 await driver.locator('#gpsStop').click();await admin.locator('#gpsRefresh').click();await admin.locator('#gpsDriverRows').getByText('No comparte ubicación',{exact:false}).waitFor();
 assert.equal(await admin.locator('#gpsMap').getByText('Conductor de prueba',{exact:true}).count(),0);
 // Explicit separate Traccar consent and endpoint simulation (no phone or real data).
 await driver.locator('#gpsTraccar').waitFor({state:'visible'});
 assert.equal(await driver.locator('#gpsTraccarStart').isDisabled(),true);
 await driver.locator('#gpsTraccarConsent').check();
 await driver.locator('#gpsTraccarStart').click();
 await driver.locator('#gpsTraccarSetup').waitFor({state:'visible'});
 const privateCode=await driver.locator('#gpsTraccarCode').inputValue();
 const ingest=await driver.locator('#gpsTraccarUrl').inputValue();
 assert.match(privateCode,/^[a-f0-9]{48}$/);assert.equal(new URL(ingest).pathname,'/dispatch/live-gps/traccar');
 await driver.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'hidden'});document.dispatchEvent(new Event('visibilitychange'));});
 const fakePacket=()=>({device_id:privateCode,location:{coords:{latitude:42.3601,longitude:-71.0589,accuracy:10},timestamp:new Date().toISOString()}});
 const received=await fetch(ingest,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(fakePacket())});assert.equal(received.status,200);
 await admin.locator('#gpsRefresh').click();await admin.locator('#gpsDriverRows').getByText('En vivo',{exact:false}).waitFor();
 await admin.locator('#gpsDriverRows').getByText('Traccar',{exact:false}).waitFor();
 await admin.locator('#gpsMap').getByText('Conductor de prueba',{exact:true}).waitFor();
 await driver.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'visible'});document.dispatchEvent(new Event('visibilitychange'));});
 await driver.locator('#gpsTraccarStop').click();await driver.locator('#gpsTraccarStatus').getByText('ya no acepta',{exact:false}).waitFor();
 assert.equal((await fetch(ingest,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(fakePacket())})).status,403);
 await admin.locator('#gpsRefresh').click();await admin.locator('#gpsDriverRows').getByText('No comparte ubicación',{exact:false}).waitFor();

 await driver.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'hidden'});document.dispatchEvent(new Event('visibilitychange'));Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'visible'});document.dispatchEvent(new Event('visibilitychange'));});
 assert.equal(await driver.locator('#gpsStart').isDisabled(),true);
 await driver.locator('#gpsConsent').check();await driver.locator('#gpsStart').click();await driver.locator('#gpsDriverStatus').getByText('Ubicación compartida',{exact:false}).waitFor();
 // Simulate browser visibility change; after hiding, the token must be revoked.
 await driver.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'hidden'});document.dispatchEvent(new Event('visibilitychange'));});
 await driver.locator('#gpsDriverStatus').getByText('GPS pausado',{exact:false}).waitFor({state:'attached'});
 await admin.locator('#gpsRefresh').click();await admin.locator('#gpsDriverRows').getByText('GPS en pausa',{exact:false}).waitFor();
 await driver.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'visible'});document.dispatchEvent(new Event('visibilitychange'));});
 await driver.locator('#gpsDriver').waitFor({state:'visible'});
 assert.equal(await driver.locator('#gpsStart').isDisabled(),true);
 // No new button press or consent: fresh validated trip reload resumes explicitly opted-in sharing.
 await driver.locator('#gpsDriverStatus').getByText('Ubicación compartida',{exact:false}).waitFor({timeout:15000});
 await admin.locator('#gpsRefresh').click();await admin.locator('#gpsDriverRows').getByText('En vivo',{exact:false}).waitFor();
 // Trip finalized on server: do not wait for phone's next polling cycle.
 active=false;await admin.locator('#gpsRefresh').click();await admin.locator('#gpsDriverRows').getByText('No hay conductores piloto',{exact:false}).waitFor();
 assert.equal(await admin.locator('#gpsMap').getByText('Conductor de prueba',{exact:true}).count(),0);
 assert.equal(await driver.locator('#gpsAdmin').isVisible(),false);
 assert.deepEqual(errors,[]);
 console.log('UI smoke: opt-in, fictitious GPS, admin map, stop, finalization, Traccar background packet, revoke and role isolation passed.');
}finally{if(browser) await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
