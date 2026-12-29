// Standalone dispatch service; not imported by the existing booking server.
const express=require('express'),crypto=require('node:crypto');
const {Pool}=require('pg'),session=require('express-session');
const PgStore=require('connect-pg-simple')(session);
const {rateLimit}=require('express-rate-limit');
const {createLoginRouter}=require('./login');
const {createDispatchRouter}=require('./router');
const {createArrivalSmsSender}=require('./arrival-sms');
const adminAlerts=require('./admin-alerts');
const passengerSmsTransport=createArrivalSmsSender({apiKey:process.env.BREVO_API_KEY,sender:process.env.DISPATCH_PASSENGER_SMS_SENDER});
const sendArrivalSms=process.env.DISPATCH_ARRIVAL_SMS_ENABLED==='true'?passengerSmsTransport:null;
const sendAcceptance=require('./booking-acceptance').createAcceptanceMailer({apiKey:process.env.BREVO_API_KEY,senderEmail:process.env.BREVO_SENDER_EMAIL,replyTo:process.env.BOOKING_NOTIFY_EMAIL});
for(const k of ['DISPATCH_DATABASE_URL','DISPATCH_SESSION_SECRET']) if(!process.env[k]) throw Error('Missing '+k);
if(!process.env.DISPATCH_ADMIN_PASSWORD_HASH && !process.env.DISPATCH_ADMIN_PASSWORD) throw Error('Missing admin password configuration');
if(!process.env.DISPATCH_ADMIN_PASSWORD_HASH && process.env.DISPATCH_ADMIN_PASSWORD.length<16) throw Error('Admin password too short');
// Allow a Render secret as an iPhone-friendly alternative to an offline scrypt generator.
// Derive an in-memory hash at startup; never log or persist the plaintext password.
const adminPasswordHash=process.env.DISPATCH_ADMIN_PASSWORD_HASH || (()=>{
 const salt=crypto.randomBytes(16).toString('hex');
 return salt+':'+crypto.scryptSync(process.env.DISPATCH_ADMIN_PASSWORD,salt,64).toString('hex');
})();
if(process.env.DISPATCH_SESSION_SECRET.length<32) throw Error('Session secret too short');
const db=new Pool({connectionString:process.env.DISPATCH_DATABASE_URL,connectionTimeoutMillis:15000});
// Idle PostgreSQL clients can disconnect during maintenance; the pool replaces them.
db.on('error',err=>console.error('Dispatch idle database connection lost:',err.code||err.name));
const app=express();
let approvalDispatch=null;
const roundTripProduction=process.env.ROUND_TRIP_PRODUCTION_ENABLED==='true';
if(roundTripProduction && process.env.BOOKING_INTAKE_PRODUCTION_ENABLED!=='true')throw Error('Production booking intake required');
app.set('trust proxy',1);
app.use(express.json({limit:'16kb'}));
// Reject cross-site browser writes even when cookies are present.
app.use((req,res,next)=>{
 if(!['POST','PUT','PATCH','DELETE'].includes(req.method))return next();
 const origin=req.get('origin');
 if(!origin){
  const fetchSite=req.get('sec-fetch-site');
  if(fetchSite==='cross-site')return res.sendStatus(403);
  return next(); // Non-browser clients may omit Origin.
 }
 try{const u=new URL(origin);const host=req.get('host');if(u.host!==host||!['https:','http:'].includes(u.protocol))return res.sendStatus(403)}catch{return res.sendStatus(403)}
 next();
});
// The pickup feed uses an independent read-only credential, not browser sessions.
require('./pickup-agenda').mountPickupAgenda(app,{db,encodedKey:process.env.DISPATCH_AGENDA_PUBLIC_KEY});
// Private browser panel served only by the standalone dispatch service.
app.get('/',(req,res)=>res.redirect('/panel'));
app.get('/panel',(req,res)=>{res.set('Cache-Control','no-store');res.set('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'");res.set('X-Content-Type-Options','nosniff');res.set('Referrer-Policy','no-referrer');res.set('Permissions-Policy','geolocation=(self)');res.sendFile(require('node:path').join(__dirname,'private-panel.html'))});
app.get('/live-gps-client.js',(req,res)=>{res.set('Cache-Control','no-store');res.sendFile(require('node:path').join(__dirname,'live-gps-client.js'))});
app.get('/live-gps-map.json',(req,res)=>{res.set('Cache-Control','public, max-age=86400');res.sendFile(require('node:path').join(__dirname,'live-gps-map.json'))});
app.get('/manifest.webmanifest',(req,res)=>{res.type('application/manifest+json');res.set('Cache-Control','public, max-age=3600');res.sendFile(require('node:path').join(__dirname,'manifest.webmanifest'))});
app.get('/apple-touch-icon.png',(_req,res)=>res.sendFile(require('node:path').join(__dirname,'apple-touch-icon.png')));
app.get('/app-icon.svg',(req,res)=>{res.type('image/svg+xml');res.set('Cache-Control','public, max-age=86400');res.sendFile(require('node:path').join(__dirname,'app-icon.svg'))});
app.get('/welcome-logo.png',(req,res)=>{res.sendFile(require('node:path').join(__dirname,'..','assets','pimentel-approved-logo.png'))});
app.get('/health',(req,res)=>{res.set('Cache-Control','no-store').status(200).json({service:'pimentel-dispatch',status:'ok'})});
app.get('/ready',async(req,res)=>{try{if(approvalDispatch)await approvalDispatch.check();if(process.env.BOOKING_INTAKE_PRODUCTION_ENABLED==='true'||process.env.BOOKING_INTAKE_STAGING_ENABLED==='true'){await db.query('SELECT reference,status,dispatch_trip_id,acceptance_notice_status FROM booking_requests LIMIT 0');await db.query('SELECT booking_reference FROM dispatch_trips LIMIT 0')}await db.query('SELECT on_my_way_at,arrived_at,passenger_phone FROM dispatch_trips LIMIT 0');await db.query('SELECT 1 FROM dispatch_drivers LIMIT 0');await db.query('SELECT 1 FROM dispatch_trip_audit LIMIT 0');await db.query('SELECT trip_id,driver_id,event_type,created_at,read_at FROM dispatch_admin_notifications LIMIT 0');res.set('Cache-Control','no-store').status(200).json({service:'pimentel-dispatch',ready:true})}catch(e){res.set('Cache-Control','no-store').status(503).json({service:'pimentel-dispatch',ready:false})}});
app.use(session({store:new PgStore({pool:db,createTableIfMissing:true}),secret:process.env.DISPATCH_SESSION_SECRET,resave:false,saveUninitialized:false,name:'dispatch_sid',cookie:{httpOnly:true,sameSite:'lax',secure:process.env.NODE_ENV==='production',maxAge:28800000}}));
function checkAdminPassword(password){
 if(typeof password!=='string'||password.length>1024) return false;
 const [salt,hash]=adminPasswordHash.split(':');
 if(!/^[a-f0-9]{32}$/i.test(salt||'')||!/^[a-f0-9]{128}$/i.test(hash||'')) return false;
 return crypto.timingSafeEqual(crypto.scryptSync(password,salt,64),Buffer.from(hash,'hex'));
}
const rotateSession=req=>new Promise((resolve,reject)=>req.session.regenerate(e=>e?reject(e):resolve()));
const loginLimiter=rateLimit({windowMs:900000,limit:5,standardHeaders:'draft-7',legacyHeaders:false});
app.use('/auth/login',loginLimiter);
app.use('/auth',createLoginRouter({db,checkAdminPassword,rotateSession}));
const role=expected=>async(req,res,next)=>{try{if(!req.session?.userId||req.session.role!==expected)return res.sendStatus(403);if(expected==='driver'){const q=await db.query('SELECT id FROM dispatch_drivers WHERE id=$1 AND active=TRUE',[req.session.userId]);if(!q.rowCount)return res.sendStatus(403);req.driver={id:req.session.userId}}next()}catch(e){next(e)}};
const {createApprovalDispatch,renderBookingAdmin}=require('./approval-payment-app');
approvalDispatch=createApprovalDispatch({app,db,requireAdmin:role('admin')});
const driverReminders=require('./driver-reminders');
const driverReminderConfig=driverReminders.config(process.env);
if(driverReminderConfig)driverReminders.mount(app,{db,requireAdmin:role('admin'),requireDriver:role('driver')});
if(process.env.BOOKING_INTAKE_STAGING_ENABLED==='true'){
 if(process.env.BOOKING_SCHEMA_STAGING_ENABLED!=='true')throw Error('Booking schema must be enabled');
 const {router}=require('./booking-staging-router');
 app.use('/booking-staging',router({db,secret:process.env.BOOKING_SERVICE_SECRET,requireAdmin:role('admin'),sendAcceptance,publicOrigin:process.env.RENDER_EXTERNAL_URL,stagingEditSecret:process.env.ROUND_TRIP_STAGING_EDIT_SECRET,stagingEditNotificationEmail:process.env.ROUND_TRIP_STAGING_EDIT_NOTIFY_EMAIL}));
 app.get('/booking-admin',(req,res,next)=>{if(!req.session?.userId||req.session.role!=='admin')return res.redirect('/panel?open=bookings');next()},role('admin'),(req,res)=>{res.set('Cache-Control','no-store');const base=process.env.BOOKING_INTAKE_PRODUCTION_ENABLED==='true'?'/booking':'/booking-staging';res.type('html').send(renderBookingAdmin(require('node:fs').readFileSync(require('node:path').join(__dirname,'booking-admin.html'),'utf8'),base,approvalDispatch))});
}
// Dedicated production intake; never permit staging intake and production intake together.
if(process.env.BOOKING_INTAKE_PRODUCTION_ENABLED==='true'){
 if(process.env.BOOKING_INTAKE_STAGING_ENABLED==='true'||process.env.BOOKING_SCHEMA_STAGING_ENABLED==='true')
  throw Error('Production and staging booking intake must be isolated');
 if(process.env.NODE_ENV!=='production')throw Error('Production intake requires NODE_ENV=production');
 if(process.env.BOOKING_SCHEMA_PRODUCTION_ENABLED!=='true')throw Error('Production booking schema must be enabled');
 const {router}=require('./booking-staging-router');
 app.use('/booking',router({db,secret:process.env.BOOKING_SERVICE_SECRET,requireAdmin:role('admin'),sendAcceptance,publicOrigin:process.env.RENDER_EXTERNAL_URL,production:true,roundTripProduction,stagingEditSecret:process.env.ROUND_TRIP_EDIT_SECRET,stagingEditNotificationEmail:process.env.BOOKING_NOTIFY_EMAIL,productionDatabaseName:process.env.DISPATCH_PRODUCTION_DATABASE_NAME}));
 app.get('/booking-admin',(req,res,next)=>{if(!req.session?.userId||req.session.role!=='admin')return res.redirect('/panel?open=bookings');next()},role('admin'),(req,res)=>{res.set('Cache-Control','no-store');const base=process.env.BOOKING_INTAKE_PRODUCTION_ENABLED==='true'?'/booking':'/booking-staging';res.type('html').send(renderBookingAdmin(require('node:fs').readFileSync(require('node:path').join(__dirname,'booking-admin.html'),'utf8'),base,approvalDispatch))});
}
// Match the VIP entry point before the legacy single-file allowlist catches /vip/.
app.use(require('./passenger/vip/router').createVipRouter({db,requireAdmin:role('admin')}));
app.use(require('./passenger/router').createPassengerRouter({db,requireAdmin:role('admin')}));
const liveGps=require('./live-gps').createLiveGpsRouter({db,requireAdmin:role('admin'),requireDriver:role('driver'),enabled:process.env.DRIVER_LIVE_GPS_ENABLED==='true',pilotDriverIds:process.env.DRIVER_LIVE_GPS_PILOT_IDS,requireOnDeparture:process.env.DRIVER_LIVE_GPS_REQUIRED_ON_DEPARTURE==='true',traccarEnabled:process.env.DRIVER_LIVE_GPS_TRACCAR_ENABLED==='true',traccarPilotIds:process.env.DRIVER_LIVE_GPS_TRACCAR_PILOT_IDS});
app.use('/dispatch',createDispatchRouter({db,requireAdmin:role('admin'),requireDriver:role('driver'),sendArrivalSms,liveGps}));
app.use('/dispatch',liveGps);
app.use((err,req,res,next)=>{console.error(err.code||err.name);res.status(500).json({error:'Server error'});});
async function startDispatch(){
 const fs=require('node:fs');
 const path=require('node:path');
 const schema=fs.readFileSync(path.join(__dirname,'schema.sql'),'utf8');
 let alertsOptions;
 const alertsEnabled=process.env.DISPATCH_ADMIN_ALERTS_ENABLED==='true';
 const smsSmokeId=process.env.DISPATCH_ADMIN_SMS_SMOKE_ID;
 const smsSmoke=typeof smsSmokeId==='string'&&/^[a-z0-9][a-z0-9-]{7,48}$/.test(smsSmokeId);
 const operationalTestId=process.env.DISPATCH_OPERATIONAL_SMS_TEST_ID;
 const operationalTest=typeof operationalTestId==='string'&&/^[a-z0-9][a-z0-9-]{7,34}$/.test(operationalTestId);
 if(smsSmokeId&&!smsSmoke)console.error('Dispatch SMS self-test disabled: invalid identifier');
 try{
  const cfg=adminAlerts.readAlertConfig(process.env,{smoke:smsSmoke||operationalTest});
  if(cfg)alertsOptions={
   db,transport:adminAlerts.makeTransport(cfg),testPhone:cfg.recipient,alertEvents:cfg.alertEvents,
   oneWay:process.env.BOOKING_INTAKE_PRODUCTION_ENABLED==='true'||process.env.BOOKING_INTAKE_STAGING_ENABLED==='true',
   roundTrip:roundTripProduction||process.env.BOOKING_INTAKE_STAGING_ENABLED==='true'
  };
 }catch(error){console.error('Dispatch admin alerts disabled: invalid transport configuration');}
 console.info('Dispatch startup: connecting to PostgreSQL');
 const client=await db.connect();
 console.info('Dispatch startup: PostgreSQL connected; initializing schema');
 try{
  await client.query('BEGIN');
  await client.query(schema);
  // Existing staging databases need this idempotent schema upgrade: CREATE TABLE IF NOT EXISTS does not add columns.
  await client.query('ALTER TABLE dispatch_trips ADD COLUMN IF NOT EXISTS on_my_way_at TIMESTAMPTZ');
  await client.query('ALTER TABLE dispatch_trips ADD COLUMN IF NOT EXISTS passenger_phone TEXT');
  await client.query("CREATE TABLE IF NOT EXISTS dispatch_arrival_sms (trip_id BIGINT PRIMARY KEY REFERENCES dispatch_trips(id) ON DELETE CASCADE,status TEXT NOT NULL CHECK(status IN ('sending','accepted','failed')),message_id TEXT,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
  // Production booking inbox uses the same additive schema, but only in an isolated database.
  if(process.env.BOOKING_SCHEMA_PRODUCTION_ENABLED==='true'){
   if(process.env.NODE_ENV!=='production'||process.env.BOOKING_SCHEMA_STAGING_ENABLED==='true')
    throw Error('Production booking schema isolation failed');
   const database=await client.query('SELECT current_database() AS name');
   const expectedName=process.env.DISPATCH_PRODUCTION_DATABASE_NAME;
   if(!expectedName||!/^[a-z][a-z0-9_]{3,62}$/.test(expectedName))
    throw Error('Explicit production database identity required');
   if(/dev|staging|test/i.test(database.rows[0].name)||database.rows[0].name!==expectedName)
    throw Error('Production dispatch database identity mismatch');
   await client.query(`CREATE TABLE IF NOT EXISTS booking_requests (
     id BIGSERIAL PRIMARY KEY, reference TEXT NOT NULL UNIQUE,
     passenger_name TEXT NOT NULL, passenger_phone TEXT NOT NULL,
     passenger_email TEXT NOT NULL, pickup_address TEXT NOT NULL,
     destination_address TEXT NOT NULL, pickup_local_date DATE NOT NULL,
     pickup_local_time TIME NOT NULL, passenger_count TEXT,
     service_tier TEXT NOT NULL CHECK(service_tier IN ('luxury','comfort','cadillac','sedan')),
     fare_cents INTEGER NOT NULL CHECK(fare_cents>=0),
     tip_cents INTEGER NOT NULL DEFAULT 0 CHECK(tip_cents>=0),
     payment_preference TEXT NOT NULL CHECK(payment_preference IN ('later','coordinate')),
     special_instructions TEXT,
     status TEXT NOT NULL DEFAULT 'received'
       CHECK(status IN ('received','transferring','transferred','cancelled')),
     dispatch_trip_id BIGINT UNIQUE, transfer_attempts INTEGER NOT NULL DEFAULT 0,
     last_transfer_error TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), transferred_at TIMESTAMPTZ)`);
   await client.query('CREATE INDEX IF NOT EXISTS booking_requests_inbox_idx ON booking_requests(status,created_at DESC)');
   await client.query('ALTER TABLE dispatch_trips ADD COLUMN IF NOT EXISTS booking_reference TEXT');
   await client.query('CREATE UNIQUE INDEX IF NOT EXISTS dispatch_trips_booking_reference_unique ON dispatch_trips(booking_reference) WHERE booking_reference IS NOT NULL');
   if(roundTripProduction){
    const sql=fs.readFileSync(path.join(__dirname,'../round-trip/postgres-schema-draft.sql'),'utf8');
    await client.query(sql.replace(/^BEGIN;$/m,'').replace(/^COMMIT;$/m,''));
   }
  }
  // Additive staging integration schema. Never delete or rewrite existing trips.
  if(process.env.BOOKING_SCHEMA_STAGING_ENABLED==='true'){
   const database=await client.query('SELECT current_database() AS name');
   if(database.rows[0].name!=='pimentel_dispatch_dev')throw Error('Booking staging schema blocked: unexpected database');
   await client.query(`CREATE TABLE IF NOT EXISTS booking_requests (
     id BIGSERIAL PRIMARY KEY, reference TEXT NOT NULL UNIQUE,
     passenger_name TEXT NOT NULL, passenger_phone TEXT NOT NULL,
     passenger_email TEXT NOT NULL, pickup_address TEXT NOT NULL,
     destination_address TEXT NOT NULL, pickup_local_date DATE NOT NULL,
     pickup_local_time TIME NOT NULL, passenger_count TEXT,
     service_tier TEXT NOT NULL CHECK(service_tier IN ('luxury','comfort','cadillac','sedan')),
     fare_cents INTEGER NOT NULL CHECK(fare_cents>=0),
     tip_cents INTEGER NOT NULL DEFAULT 0 CHECK(tip_cents>=0),
     payment_preference TEXT NOT NULL CHECK(payment_preference IN ('later','coordinate')),
     special_instructions TEXT,
     status TEXT NOT NULL DEFAULT 'received'
       CHECK(status IN ('received','transferring','transferred','cancelled')),
     dispatch_trip_id BIGINT UNIQUE, transfer_attempts INTEGER NOT NULL DEFAULT 0,
     last_transfer_error TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), transferred_at TIMESTAMPTZ)`);
   await client.query('CREATE INDEX IF NOT EXISTS booking_requests_inbox_idx ON booking_requests(status,created_at DESC)');
   await client.query('ALTER TABLE dispatch_trips ADD COLUMN IF NOT EXISTS booking_reference TEXT');
   await client.query('CREATE UNIQUE INDEX IF NOT EXISTS dispatch_trips_booking_reference_unique ON dispatch_trips(booking_reference) WHERE booking_reference IS NOT NULL');
   const roundTripSchema=fs.readFileSync(path.join(__dirname,'../round-trip/postgres-schema-draft.sql'),'utf8');
   await client.query(roundTripSchema.replace(/^BEGIN;$/m,'').replace(/^COMMIT;$/m,''));
   console.info('Booking staging: additive schema checked');
  }
  if(process.env.BOOKING_SCHEMA_PRODUCTION_ENABLED==='true'||process.env.BOOKING_SCHEMA_STAGING_ENABLED==='true'){
   await client.query('ALTER TABLE booking_requests ADD COLUMN IF NOT EXISTS arrival_sms_consent_phone TEXT');
   await client.query(`CREATE TABLE IF NOT EXISTS booking_inbox_archive (
     booking_type TEXT NOT NULL CHECK(booking_type IN ('one_way','round_trip')),
     reference TEXT NOT NULL,
     archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     archived_by TEXT NOT NULL,
     PRIMARY KEY (booking_type, reference))`);
   await client.query(fs.readFileSync(path.join(__dirname,'migrations','006-luxury-sedan.sql'),'utf8'));
   await client.query('ALTER TABLE booking_requests ALTER COLUMN fare_cents DROP NOT NULL');
   await client.query('ALTER TABLE booking_requests ADD COLUMN IF NOT EXISTS driver_operational_details JSONB');
   await client.query("ALTER TABLE booking_requests ADD COLUMN IF NOT EXISTS stops TEXT[] NOT NULL DEFAULT '{}'::text[]");
   await client.query("ALTER TABLE booking_requests ADD COLUMN IF NOT EXISTS source_vehicle TEXT CHECK (source_vehicle IN ('vehicle-1','vehicle-2','ipad-backup'))");
   await client.query(`DO $$
   BEGIN
     IF NOT EXISTS (
       SELECT 1 FROM pg_constraint WHERE conrelid = 'booking_requests'::regclass
         AND conname = 'booking_requests_source_vehicle_check'
         AND pg_get_constraintdef(oid) LIKE '%ipad-backup%'
     ) THEN
       ALTER TABLE booking_requests DROP CONSTRAINT IF EXISTS booking_requests_source_vehicle_check;
       ALTER TABLE booking_requests ADD CONSTRAINT booking_requests_source_vehicle_check
         CHECK (source_vehicle IN ('vehicle-1', 'vehicle-2', 'ipad-backup'));
     END IF;
   END $$`);
   await client.query("ALTER TABLE booking_requests ADD COLUMN IF NOT EXISTS acceptance_notice_status TEXT NOT NULL DEFAULT 'pending' CHECK(acceptance_notice_status IN ('pending','sending','sent','failed','unknown'))");
   await client.query('ALTER TABLE booking_requests ADD COLUMN IF NOT EXISTS acceptance_notice_sent_at TIMESTAMPTZ');
   await client.query('ALTER TABLE booking_requests ADD COLUMN IF NOT EXISTS acceptance_message_id TEXT');
  }
  if(approvalDispatch)await approvalDispatch.migrate(client);
  await client.query('COMMIT');
  console.info('Dispatch startup: schema initialization complete');
 }catch(err){try{await client.query('ROLLBACK')}catch(rollbackError){console.error('Dispatch rollback unavailable:',rollbackError.code||rollbackError.name)}throw err}
 finally{client.release()}
 app.listen(Number(process.env.PORT)||3100,()=>console.info('Dispatch startup: HTTP listener ready'));
 if(driverReminderConfig){
  try{
   await db.query(driverReminders.SCHEMA);
   if(driverReminderConfig.enabled){
    driverReminders.start({db,send:driverReminders.makeSender(driverReminderConfig)});
    console.info('Dispatch driver SMS reminders enabled');
   }
  }catch(error){console.error('Dispatch driver SMS reminders unavailable:',error.code||error.name);}
 }

 if(alertsOptions){
  try{
   await db.query(adminAlerts.SCHEMA);
   if(smsSmoke){
    try{console.info('Dispatch SMS self-test result:',await adminAlerts.runSmsSmoke({db,transport:alertsOptions.transport,id:smsSmokeId}));}
    catch(error){console.error('Dispatch SMS self-test unavailable:',error.code||error.name);}
   }
   if(operationalTest){
    const phone=alertsOptions.testPhone;
    for(const [name,smoke] of [
     ['passenger',()=>passengerSmsTransport({phone,consentPhone:phone})],
     ['driver',async()=>({status:await driverReminders.makeSender({...driverReminderConfig,testOnly:true})({phone,pickupAt:new Date(Date.now()+3600000)})})]
    ]){
     try{
      const result=await adminAlerts.runSmsSmoke({db,transport:{smoke},id:operationalTestId+'-'+name});
      console.info('Dispatch operational SMS test ('+name+'):',result);
     }catch(error){console.error('Dispatch operational SMS test unavailable ('+name+'):',error.code||error.name);}
    }
   }
   if(alertsEnabled){
    adminAlerts.startAdminAlerts(alertsOptions);
    console.info('Dispatch administrator alerts enabled:',alertsOptions.alertEvents.join(','));
   }
  }catch(error){console.error('Dispatch administrator alerts unavailable:',error.code||error.name);}
 }
}
const {startWithRetry}=require('./db-recovery');
if(require.main===module)startWithRetry(startDispatch).catch(err=>{console.error('Dispatch database initialization failed:',err.code||err.name);process.exit(1)});
module.exports={app};
