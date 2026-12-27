const { vehicleLabel } = require('./booking/vehicle-source');

const express = require("express");
const Stripe = require("stripe");

const app = express();
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "https://loeski01.github.io");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }

  next();
});

const stripeKey = process.env.STRIPE_SECRET_KEY;
const stripeSandbox = process.env.STRIPE_BOOKING_SANDBOX === 'true';
// TEMPORARY TEST-ONLY integrated QA rollout. Never use this override in production.
const stripeQaHost=process.env.RENDER_SERVICE_NAME==='pimentel-stripe-sandbox-preflight';
if(!stripeQaHost||!stripeSandbox||!/^sk_test_/.test(stripeKey||'')||!/^([a-f0-9]{64})$/.test(process.env.STRIPE_QA_TOKEN||'')||!/^qa-[a-f0-9]{24}@example\.test$/.test(process.env.STRIPE_QA_EMAIL||''))throw Error('This temporary build is restricted to isolated Stripe QA');
const stripeQa=require('./booking/qa-bridge').qaBridge();
const deriveQaSecret=scope=>require('node:crypto').createHmac('sha256',process.env.STRIPE_QA_TOKEN).update(scope).digest('hex');
const approvalPaymentEnabled=true;
if(stripeSandbox && (!stripeKey?.startsWith('sk_test_') || process.env.BOOKING_DISPATCH_PRODUCTION_ENABLED === 'true' || process.env.ROUND_TRIP_PRODUCTION_ENABLED === 'true' || process.env.BREVO_API_KEY || process.env.SMTP_APP_PASSWORD)) throw Error('Unsafe sandbox configuration');
const stripe = stripeKey ? new Stripe(stripeKey, { timeout: 12000, maxNetworkRetries: 0 }) : null;
// The preflight host never accepts other routes that could create or send a commercial booking.
if(stripeSandbox){
 const testApi=new Set(['/api/quote','/api/round-trip-quote','/api/stripe-booking-checkout',
   '/api/stripe-booking-webhook','/api/stripe-booking-cancel','/api/stripe-booking-reconcile','/api/child-seat-booking']);
 if(approvalPaymentEnabled)for(const route of ['/api/approval-payment/setup','/api/approval-payment/setup-status','/api/approval-payment/setup-abandon','/api/approval-payment/recovery-status','/api/approval-payment/recover','/api/approval-payment-webhook','/api/approval-payment/cancel-preview','/api/approval-payment/cancel','/api/manual-quote/request','/api/manual-quote/preview','/api/manual-quote/accept','/qa-approval-pilot'])testApi.add(route);
 app.use((req,res,next)=>{
  if(!['GET','HEAD'].includes(req.method)&&!(req.method==='POST'&&(testApi.has(req.path)||(approvalPaymentEnabled&&/^\/api\/internal\/approval-payment\/PT-A-[A-F0-9]{24}\/(approve|cancel-company)$/.test(req.path)||approvalPaymentEnabled&&/^\/api\/internal\/manual-quote\/PT-Q-[A-F0-9]{24}\/issue$/.test(req.path)))))return res.sendStatus(404);
  next();
 });
 const path=require('node:path');
 app.use('/assets',express.static(path.join(__dirname,'assets'),{index:false,redirect:false}));
 if(approvalPaymentEnabled){
  app.get('/cancelar-reserva.html',(_req,res)=>res.sendFile(path.join(__dirname,'cancelar-reserva.html')));
  app.get('/recuperar-pago.html',(_req,res)=>res.sendFile(path.join(__dirname,'recuperar-pago.html')));
  app.get('/cotizacion-reserva.html',(_req,res)=>res.sendFile(path.join(__dirname,'cotizacion-reserva.html')));
 }
 app.get('/booking/hourly-form-integration.js',(_req,res)=>res.sendFile(path.join(__dirname,'booking/hourly-form-integration.js')));
 app.get('/',(_req,res)=>{
  const source=require('node:fs').readFileSync(path.join(__dirname,'index.html'),'utf8');
  const marker='data-stripe-preflight="false"';
  if(!source.includes(marker))return res.sendStatus(503);
  res.set('Cache-Control','no-store').set('X-Robots-Tag','noindex, nofollow')
   .set('Content-Security-Policy',"connect-src 'self' https://photon.komoot.io; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
   .type('html').send(source.replace(marker,'data-stripe-preflight="true"'));
 });
}


const CANCELLATION_POLICY_VERSION="2026-12-05-v1";
const policyReceipt=value=>value===CANCELLATION_POLICY_VERSION
 ? ["Cancellation policy accepted / Política de cancelación aceptada: "+CANCELLATION_POLICY_VERSION] : [];

const SITE = "https://loeski01.github.io";
const BASE_PATH = "/PimentelTransportationLLC-";
const CALCULATOR = SITE + BASE_PATH + "/calculadora-gps-pimentel.html";
function bookingChildSeats(body,service,tier,passengers){
 try{return require("./booking/child-seats").childSeatDetails(body.childSeats,{service,tier,passengers});}
 catch(error){throw new QuoteError(400,"CHILD_SEATS_INVALID",error.message);}
}
function bookingDriverDetails(body,seats,round=false){
 if(!seats.note&&!body.flightNumber&&!(round&&body.returnFlightNumber))return {};
 const {operationalDetails,canonicalSeatLines}=require("./booking/driver-operational-details");
 try{
  const outbound=operationalDetails({flightNumber:body.flightNumber,childSeats:canonicalSeatLines(seats.outbound)});
  if(!round)return outbound?{driverDetails:outbound}:{};
  const inbound=operationalDetails({flightNumber:body.returnFlightNumber,childSeats:canonicalSeatLines(seats.inbound)});
  return outbound||inbound?{driverLegs:{outbound,inbound}}:{};
 }catch(error){throw new QuoteError(400,"FLIGHT_NUMBER_INVALID","Check the flight number, for example AA123. / Revisa el número de vuelo, por ejemplo AA123.");}
}
app.get("/api/child-seat-booking",(_req,res)=>{
 res.setHeader("Cache-Control","no-store");
 res.json({available:true});
});
const stripeBookingSecret=process.env.STRIPE_BOOKING_WEBHOOK_SECRET;
// Opt-in only once both exact service hosts and isolated E2E verification are ready.
const approvalComponents=approvalPaymentEnabled?(()=>{
 const expectedLivemode=!stripeSandbox;
 const keyPrefix=expectedLivemode?'sk_live_':'sk_test_';
 const serviceSecret=deriveQaSecret('pt-approval-qa-bridge-v1'),referenceSecret=deriveQaSecret('pt-approval-qa-reference-v1'),
   cancellationSecret=deriveQaSecret('pt-approval-qa-cancellation-v1'),webhookSecret=process.env.STRIPE_BOOKING_WEBHOOK_SECRET;
 if(!stripe||!stripeKey.startsWith(keyPrefix)||[serviceSecret,referenceSecret,cancellationSecret].some(s=>typeof s!=='string'||Buffer.byteLength(s)<32)||
  new Set([serviceSecret,referenceSecret,cancellationSecret]).size!==3||!webhookSecret||
  (!stripeSandbox&&(!process.env.BREVO_API_KEY||!process.env.BREVO_SENDER_EMAIL)))throw Error('Required isolated approval payment configuration missing');
 const remoteOpts={expectedLivemode,base:expectedLivemode?'https://pimentel-dispatch-production.onrender.com/':'https://pimentel-dispatch-qa-isolated.onrender.com/',secret:serviceSecret};
 const store=require('./booking/approval-payment-bridge').createRemoteApprovalStore(remoteOpts);
 const remote=require('./booking/approval-payment-fulfillment-bridge').createRemoteApprovalFulfillment(remoteOpts);
 const manualRemote=require('./booking/approval-manual-quote-bridge').createRemoteManualQuote(remoteOpts);
 const site=expectedLivemode?SITE+BASE_PATH+'/':'https://pimentel-stripe-sandbox-preflight.onrender.com/';
 const gateway=require('./booking/approval-payment-gateway').createApprovalPaymentGateway({stripe,expectedLivemode,
  successUrl:site+'?approval_setup=success&session_id={CHECKOUT_SESSION_ID}#reserva',cancelUrl:site+'?approval_setup=cancelled#reserva'});
 const coordinator=require('./booking/approval-payment-coordinator').createApprovalPaymentCoordinator({store,gateway});
 const handler=require('./booking/approval-payment-notices').createApprovalNoticeHandler({remote,coordinator,expectedLivemode,cancellationSecret,
  notificationEmail:stripeSandbox?'owner@example.invalid':(process.env.BOOKING_NOTIFY_EMAIL||'Cesarloeski17@gmail.com'),
  sendEmail:stripeSandbox?async()=>{}:sendBookingEmail});
 const publishableKey=process.env.APPROVAL_PAYMENT_PUBLISHABLE_KEY||process.env.STRIPE_PUBLISHABLE_KEY||'pk_test_51UQnAg7xPfhohR7uHMhMBTO21ORewF26JHbPTqDqCuw0u9dHshLsamn8UXj3BIuVeAr1RU6nufmfBhZwWNucck2y00TQTyW12C'; // Public QA key visible on the hosted test Checkout
 return {store,remote,manualRemote,gateway,coordinator,handler,serviceSecret,referenceSecret,webhookSecret,cancellationSecret,publishableKey,expectedLivemode};
})():null;
if(approvalComponents){
 const c=approvalComponents;
 require('./booking/approval-payment-http').registerApprovalWebhook({app,express,stripe,webhookSecret:c.webhookSecret,coordinator:c.coordinator,store:c.store,...c.handler,enabled:true});
}
const registerStripeBookingRoutes=stripe&&stripeBookingSecret
 ? require("./booking/stripe-booking").registerStripeBooking({
  app,express,stripe,secret:stripeBookingSecret,site:stripeSandbox ? "https://pimentel-stripe-sandbox-preflight.onrender.com/" : SITE+BASE_PATH+"/",
  prepare:preparePaidBooking,forward:forwardPaidBooking,notify:notifyPaidBooking,
  checkoutEnabled:!approvalPaymentEnabled&&process.env.STRIPE_BOOKING_CHECKOUT_ENABLED==='true',
  ignoredSessionId:process.env.STRIPE_BOOKING_IGNORED_SESSION_ID
 })
 : null;
app.use(express.json({limit:"10kb"}));
if(approvalComponents){
 const c=approvalComponents,throttle=new Map();
 const rateLimit=(req,res,next)=>{
  const key=String(req.ip||'unknown'),now=Date.now(),previous=throttle.get(key);
  if(throttle.size>5000)throttle.clear();
  const current=previous&&now-previous.start<60000?previous:{start:now,count:0};
  if(++current.count>20)return res.sendStatus(429);
  throttle.set(key,current);next();
 };
 const directLegacy=new Set(['/api/booking-request','/api/hourly-booking-request','/api/round-trip-request','/api/test/round-trip-request','/api/stripe-booking-checkout']);
 app.use((req,res,next)=>req.method==='POST'&&directLegacy.has(req.path)?res.status(409).json({error:'Please use secure card authorization for new reservations.'}):next());
 require('./booking/approval-payment-http').registerApprovalPaymentHTTP({app,enabled:true,referenceSecret:c.referenceSecret,serviceSecret:c.serviceSecret,
  prepare:async body=>{
   const canonical=await preparePaidBooking(body);
   if(!stripeQa.matches(canonical.booking))throw new QuoteError(400,'QA_FIXTURE_ONLY','Only the dedicated fictional QA fixture is allowed');
   if(canonical.service==='hourly')canonical.booking.durationMinutes=Math.round(body.hours*60);
   return canonical;
  },registerRequest:c.store.registerRequest,coordinator:c.coordinator,store:c.store,...c.handler,rateLimit});
 if(c.publishableKey?.startsWith('pk_test_'))require('./booking/approval-payment-recovery').registerPaymentRecovery({app,store:c.store,gateway:c.gateway,coordinator:c.coordinator,handleOutcome:c.handler.handleOutcome,secret:c.cancellationSecret,publishableKey:c.publishableKey,expectedLivemode:c.expectedLivemode,rateLimit});
 const manualWorker=require('./booking/approval-manual-quote-http').registerManualQuoteHTTP({app,remote:c.manualRemote,coordinator:c.coordinator,
  prepare:async body=>{const canonical=await preparePaidBooking({...body,service:'transfer'},{manualQuote:true});if(!stripeQa.matches(canonical.booking))throw Error('Only QA fixture allowed');return canonical;},serviceSecret:c.serviceSecret,referenceSecret:c.referenceSecret,
  quoteSecret:c.cancellationSecret,expectedLivemode:c.expectedLivemode,rateLimit,
  sendEmail:stripeSandbox?async()=>{}:sendBookingEmail,notificationEmail:stripeSandbox?'owner@example.invalid':(process.env.BOOKING_NOTIFY_EMAIL||'Cesarloeski17@gmail.com')});
 const worker=require('./booking/approval-payment-worker').createApprovalWorker({remote:c.remote,coordinator:c.coordinator,handler:c.handler,
  logger:r=>{if(r.failures)console.warn('APPROVAL_RECONCILIATION',r);}});
 const timer=setInterval(()=>{worker.run().catch(()=>console.warn('APPROVAL_RECONCILIATION_BATCH_UNAVAILABLE'));manualWorker.deliverPending().catch(()=>console.warn('APPROVAL_QUOTE_NOTICES_UNAVAILABLE'));},60000);
 timer.unref();

}
// Isolated fixture only. The browser's session proof selects a test booking;
// the existing secret-authenticated receiver exercises the actual child admin route.
app.get('/qa-approval-fixture',(_req,res)=>res.json({synthetic:true,email:process.env.STRIPE_QA_EMAIL,name:'Pimentel Stripe QA Fixture',phone:'6175550100',from:'100 QA Origin, Boston, MA',to:'200 QA Destination, Boston, MA'}));
app.post('/qa-approval-pilot',async(req,res)=>{
 const c=approvalComponents,{reference,sessionId,action}=req.body||{};
 if(!/^PT-A-[A-F0-9]{24}$/.test(reference||'')||!/^cs_test_[A-Za-z0-9]+$/.test(sessionId||'')||!['approve','cancel-company','status','cancel-link','recover-link'].includes(action))return res.sendStatus(400);
 try{
  const row=await c.store.load(reference);
  if(!row||row.expectedLivemode!==false||row.sessionId!==sessionId)return res.sendStatus(404);
  if(action==='cancel-link'){
   if(!['card_registered','paid','customer_action_required'].includes(row.state))return res.sendStatus(409);
   return res.json({reference,token:require('./booking/approval-cancellation').deriveCancellationGrant(reference,c.cancellationSecret).token});
  }
  if(action==='recover-link'){
   if(row.state!=='customer_action_required')return res.sendStatus(409);
   return res.json({reference,url:require('./booking/approval-payment-recovery').recoveryLink({reference,secret:c.cancellationSecret,expectedLivemode:false})});
  }
  if(action!=='status'){
   const r=await fetch('https://pimentel-dispatch-qa-isolated.onrender.com/qa/approval-admin',{method:'POST',redirect:'error',signal:AbortSignal.timeout(45000),
    headers:{Authorization:'Bearer '+process.env.STRIPE_QA_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({reference,action})});
   if(!r.ok)return res.sendStatus(503);
  }
  const r=await fetch('https://pimentel-dispatch-qa-isolated.onrender.com/qa/approval-status/'+reference,{redirect:'error',signal:AbortSignal.timeout(15000),
   headers:{Authorization:'Bearer '+process.env.STRIPE_QA_TOKEN}});
  return res.status(r.status).type('json').send(await r.text());
 }catch{return res.sendStatus(503);}
});
app.get('/api/approval-payment-availability',(_req,res)=>{res.setHeader('Cache-Control','no-store');res.json({available:!!approvalComponents});});
if(registerStripeBookingRoutes)registerStripeBookingRoutes();
else app.get("/api/stripe-booking-availability",(req,res)=>{
 res.setHeader("Cache-Control","no-store");
 res.json({available:false,bookingPaymentPreferences:true});
});

app.get("/", (req, res) => {
  res.json({ service: "Pimentel Transportation Payments", status: "online" });
});

class QuoteError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const quoteCache = new Map();
let nextGeocode = 0;
const addressCache = new Map();
const addressInFlight = new Map();
const routeCache = new Map();
const routeInFlight = new Map();

async function shareMapRequest(pending, key, load) {
  const existing = pending.get(key);
  if (existing) return existing;
  const promise = load();
  pending.set(key, promise);
  try { return await promise; }
  finally { if (pending.get(key) === promise) pending.delete(key); }
}
let geocodeBlockedUntil = 0;
let geocodePrimaryUnavailableUntil = 0;
let photonUnavailableUntil = 0;
const LOGAN_QUOTE_ALIASES = /^(?:boston logan(?: international)? airport(?: \(bos\))?|logan(?: international)? airport(?: \(bos\))?|bos|kbos)$/i;
// Same airport reference point returned by the normal providers (OpenStreetMap way 291828579).
// https://www.openstreetmap.org/copyright — general airport quotes only, never a terminal substitute.
const LOGAN_QUOTE_POINT = {lat:42.3631767,lon:-71.0136401,display_name:"Boston Logan International Airport"};
function mapWithDeadline(signal, milliseconds) {
  return AbortSignal.any([signal, AbortSignal.timeout(milliseconds)]);
}
function checkGeocoderCooldown() {
  if (Date.now() < geocodeBlockedUntil) throw new QuoteError(503, "MAP_RATE_LIMIT", "El servicio de direcciones está ocupado. Inténtalo en unos segundos.");
}
async function getJSON(url, signal, options = {}) {
  let response;
  try {
    response = await fetch(url, {
      ...options, signal,
      headers: { Accept: "application/json", "User-Agent": "PimentelTransportationLLC/1.0 (https://loeski01.github.io/PimentelTransportationLLC-/)" }
    });
  } catch (error) {
    // Do not record a request URL, street address, or routing coordinates.
    const networkCode = error.cause?.code || error.code;
    const detail = typeof networkCode === "string" && /^[A-Z][A-Z0-9_]{1,40}$/.test(networkCode) ? networkCode : "UNKNOWN";
    console.error("Map provider network error:", new URL(url).hostname, error.name, detail);
    throw error;
  }
  if (!response.ok) {
    if (new URL(url).hostname === "nominatim.openstreetmap.org" && response.status === 429) {
      const retry = response.headers?.get?.("retry-after");
      const seconds = retry && /^\d+$/.test(retry) ? Number(retry) : 0;
      const until = seconds ? Date.now() + seconds * 1000 : Date.parse(retry || "");
      geocodeBlockedUntil = Math.max(Date.now() + 60000, Number.isFinite(until) ? until : 0);
      checkGeocoderCooldown();
    }
    console.error("Map provider rejected request:", new URL(url).hostname, "HTTP", response.status);
    throw new QuoteError(503, "MAP_UNAVAILABLE", "El servicio de mapas no está disponible. Inténtalo más tarde.");
  }
  try { return await response.json(); }
  catch (error) {
    console.error("Map provider JSON error:", new URL(url).hostname, error.name);
    throw error;
  }
}
// Amtrak/MBTA's public street address for the Westwood station.
const WESTWOOD_STATION = "50 University Ave, Westwood, MA 02090";
const WESTWOOD_STATION_ALIAS = /^route 128(?: (?:train )?station)?(?: university (?:ave|avenue))? westwood (?:ma|massachusetts)(?: 02090)?(?: (?:usa|us|united states))?$/i;
const {alternateBostonStreet, BOSTON_PLACES, knownBostonStreetZipConflict} = require("./assets/address-suggestions");
async function locate(address, signal) {
  if (knownBostonStreetZipConflict(address))
    throw new QuoteError(422,"BOSTON_STREET_ZIP","El código postal de 8 Boston St en South Boston es 02127.");

  // Match only this station in Westwood, not arbitrary Route 128 addresses.
  const alias = address.trim().replace(/[,.]/g, " ").replace(/\s+/g, " ").trim();
  if (WESTWOOD_STATION_ALIAS.test(alias)) address = WESTWOOD_STATION;
  const key = address.trim().replace(/\s+/g, " ").toLowerCase();
  const cached = addressCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.place;
  if (signal.aborted) throw signal.reason;
  return shareMapRequest(addressInFlight, key, async () => {
    try {
      return await locateUncached(address, signal, key);
    } catch (error) {
      const alternate = alternateBostonStreet(address);
      if (signal.aborted || error.code !== "ADDRESS_NOT_FOUND" || !alternate) throw error;
      // Keep the customer-entered address and use Boston only as a lookup fallback.
      const place = await locate(alternate, signal);
      const resolved = addressCache.get(alternate.toLowerCase().replace(/\s+/g, " "));
      if (resolved?.place === place) {
        if (addressCache.size >= 1000) addressCache.delete(addressCache.keys().next().value);
        addressCache.set(key, resolved);
      }
      return place;
    }
  });
}
async function locateUncached(address, signal, key) {
  let place;
  const backupEnabled = process.env.CENSUS_BACKUP_GEOCODING === "true";
  if(backupEnabled&&process.env.CENSUS_CITY_OR_ZIP_QUOTES==='true'){
    const {structuredAddress,locateWithCensus}=require("./booking/census-geocoder");
    const requested=structuredAddress(address);
    if(requested&&(!requested.city||!requested.zip)){
      // New input modes require exact verification; never use a ZIP centroid
      // or silently select one of several same-number streets.
      const verified=await locateWithCensus(address,mapWithDeadline(signal,5200),getJSON,{disambiguate:true});
      if(!verified)throw new QuoteError(422,"ADDRESS_NEEDS_DETAIL","Check the street, city and state or valid ZIP. / Verifica la calle, la ciudad y el estado o un ZIP válido.");
      if(addressCache.size>=1000)addressCache.delete(addressCache.keys().next().value);
      addressCache.set(key,{place:verified,expires:Date.now()+300000});
      return verified;
    }
  }

  if (!backupEnabled) checkGeocoderCooldown();
  let primaryError;
  let degraded = false;
  if (Date.now() >= Math.max(geocodePrimaryUnavailableUntil, geocodeBlockedUntil)) {
    try {
      place = await locateWithNominatim(address, signal, backupEnabled);
    } catch (error) {
      if (signal.aborted || (!backupEnabled && (error.name === "TimeoutError" || error.name === "AbortError")) ||
          (error instanceof QuoteError && (error.status < 500 || (!backupEnabled && (error.code === "MAP_RATE_LIMIT" || error.code === "BUSY"))))) throw error;
      primaryError = error;
      // During an outage avoid hitting a failed provider again for every address.
      if (!["MAP_RATE_LIMIT","BUSY"].includes(error.code)) geocodePrimaryUnavailableUntil = Date.now() + 60000;
    }
  }
  if (!place) {
    let fallbackError;
    if (!backupEnabled || Date.now() >= photonUnavailableUntil) {
      try {
        place = await locateWithPhoton(address, backupEnabled ? mapWithDeadline(signal, 1800) : signal);
      } catch (error) {
        if (signal.aborted || (!backupEnabled && ["TimeoutError","AbortError"].includes(error.name))) throw error;
        if (error instanceof QuoteError && error.status < 500) throw error;
        fallbackError = error;
        if (backupEnabled) photonUnavailableUntil = Date.now() + 30000;
        console.error("Map backup result:", error.code || error.name);
      }
    }
    if (backupEnabled && !place) {
      try {
        if (LOGAN_QUOTE_ALIASES.test(address.trim())) place = LOGAN_QUOTE_POINT;
        else {
          const {locateWithCensus} = require("./booking/census-geocoder");
          place = await locateWithCensus(address, mapWithDeadline(signal, 5200), getJSON);
        }
        degraded = Boolean(place);
      } catch (error) {
        if (signal.aborted) throw error;
        console.error("Map tertiary backup result:", error.code || error.name);
      }
    }
    if (!place) {
      if (fallbackError instanceof QuoteError) throw fallbackError;
      if (primaryError instanceof QuoteError) throw primaryError;
      throw new QuoteError(503, "MAP_UNAVAILABLE", "El servicio de mapas no está disponible. Inténtalo más tarde.");
    }
  }
  if (addressCache.size >= 1000) addressCache.delete(addressCache.keys().next().value);
  addressCache.set(key, { place, expires: Date.now() + (degraded ? 300000 : 86400000) });
  return place;
}
async function locateWithNominatim(address, signal, backupEnabled) {
  checkGeocoderCooldown();
  // Space all Nominatim requests, including concurrent visitors, at least one second apart.
  const slot = Math.max(Date.now(), nextGeocode);
  if (slot - Date.now() > 3000) throw new QuoteError(503, "BUSY", "Hay varias consultas en curso. Inténtalo en unos segundos.");
  nextGeocode = slot + 1100;
  await require("node:timers/promises").setTimeout(Math.max(0, slot - Date.now()), undefined, { signal });
  checkGeocoderCooldown();
  const url = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=us&q=" + encodeURIComponent(address);
  const results = await getJSON(url, backupEnabled ? mapWithDeadline(signal, 2300) : signal);
  if (!Array.isArray(results)) throw new Error("Invalid geocoder response");
  if (!results.length) throw new QuoteError(422, "ADDRESS_NOT_FOUND", "No se encontró la dirección: " + address + ". Incluye ciudad y estado.");
  const place = results[0];
  if (!Number.isFinite(Number(place.lat)) || !Number.isFinite(Number(place.lon))) throw new Error("Invalid coordinates");
  return place;
}
const NEW_ENGLAND_STATES = {
  ma:"massachusetts", nh:"new hampshire", ri:"rhode island", ct:"connecticut",
  me:"maine", vt:"vermont", ny:"new york", nj:"new jersey"
};
function normalizedStreet(value) {
  return String(value || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(street|avenue|road|drive|boulevard|lane|court|place|parkway|terrace)\b/g,m=>({
      street:"st", avenue:"ave", road:"rd", drive:"dr", boulevard:"blvd", lane:"ln", court:"ct",
      place:"pl", parkway:"pkwy", terrace:"ter"
    })[m]).replace(/[^a-z0-9 ]+/g," ").replace(/\s+/g," ").trim();
}
async function locateWithPhoton(address, signal) {
  const query = "q=" + encodeURIComponent(address) + "&countrycode=US&limit=6&lat=42.36&lon=-71.06&zoom=8";
  const data = await getJSON("https://photon.komoot.io/api/?" + query, signal);
  if (!Array.isArray(data?.features)) {
    console.error("Map backup response missing features:", data?.code || (Array.isArray(data) ? "array" : typeof data));
    throw new Error("Invalid geocoder response");
  }
  const input = " " + normalizedStreet(address) + " ";
  const streetNumber = address.match(/^\s*(\d+[a-z]?)\b/i)?.[1].toLowerCase();
  const zip = address.match(/(?:^|[ ,])(\d{5})(?:-\d{4})?\s*$/)?.[1];
  const stateSuffix = address.match(/(?:,\s*|\s+)([a-z]{2})(?:\s+\d{5}(?:-\d{4})?)?\s*$/i)?.[1].toLowerCase();
  const needsLoganAirport = /\b(?:logan(?: international)? airport|boston logan)\b/i.test(address) &&
    !/\b(?:terminal|hotel|memorial|parking)\b/i.test(address) && !streetNumber;
  for (const feature of data.features) {
    const fields = feature.properties || {};
    const state = String(fields.state || "").trim().toLowerCase();
    const stateCode = Object.entries(NEW_ENGLAND_STATES).find(([code,name])=>state===code||state===name)?.[0];
    if (String(fields.countrycode).toUpperCase() !== "US" || !stateCode) continue;
    if (stateSuffix && NEW_ENGLAND_STATES[stateSuffix] && stateCode !== stateSuffix) continue;
    if (zip && String(fields.postcode || "").slice(0,5)!==zip) continue;
    if (streetNumber) {
      const street = normalizedStreet(fields.street);
      const placeNames = String(fields.city || fields.town || fields.village || fields.locality || "").split(";").map(normalizedStreet).filter(Boolean);
      if (String(fields.housenumber || "").toLowerCase() !== streetNumber || !street || !input.includes(" "+street+" ")) continue;
      if (/\bboston\b/i.test(address) && placeNames.length &&
          !placeNames.every(name => BOSTON_PLACES.has(name))) continue;
    }
    if (needsLoganAirport && (fields.osm_value !== "aerodrome" || !/\blogan\b/i.test(fields.name || ""))) continue;
    if (!streetNumber && !["house","street","city","town","village","locality"].includes(fields.type) && fields.osm_value !== "aerodrome") continue;
    const [lon, lat] = feature.geometry?.coordinates || [];
    if (Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon) <= 180 && Math.abs(lat) <= 90) {
      return {lon, lat, display_name: [fields.name, fields.street, fields.city, fields.state].filter(Boolean).join(", ")};
    }
  }
  throw new QuoteError(422, "ADDRESS_NOT_FOUND", "Address not found. Include the street number, city and state. / Dirección no encontrada. Incluye número, ciudad y estado.");
}
function validAddresses(from, to) {
  return [from, to].every(v => typeof v === "string" && v.trim() && v.length <= 200);
}
function bookingStops(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 5 || value.some(address =>
    typeof address !== "string" || !address.trim() || address.length > 200 || /[\x00-\x1f\x7f]/.test(address))) {
    throw new QuoteError(400, "INVALID_STOPS", "Enter up to five complete stop addresses. / Escribe un máximo de cinco direcciones completas para las paradas.");
  }
  return value.map(address => address.trim());
}
function stopLines(stops = [], label = "Stop / Parada") {
  return stops.map((address,index)=>label+" "+(index+1)+": "+address);
}
function sendError(res, error) {
  if (error.name === "TimeoutError" || error.name === "AbortError") {
    return res.status(504).json({ code: "QUOTE_TIMEOUT", error: "El cálculo tardó demasiado. Inténtalo nuevamente en unos segundos." });
  }
  if(error.code==='ADDRESS_NEEDS_ZIP'&&Array.isArray(error.zipOptions))
    return res.status(422).json({code:error.code,zipOptions:error.zipOptions,error:error.message});
  res.status(error.status || 502).json({ code: error.code || "MAP_ERROR", error: error.status ? error.message : "No se pudo consultar la ruta. Inténtalo más tarde." });
}

function airportPickup(address, location) {
  const value = (address + " " + location.display_name).toLowerCase();
  return /\b(airport|aeropuerto|bos international|manchester.boston regional|boston airport|tf green|t\. ?f\. ?green|bradley international|pvd airport)\b/i.test(value);
}

// FAA Logan airport reference point, used for the straight-line fare and promotion radii.
const LOGAN_REFERENCE = {lat: 42.36294444, lon: -71.00638889};
const LOGAN_PROMOTION_RADIUS_MILES = 6;
const LOGAN_SUV_RADIUS_MILES = 10;
const LOGAN_FLAT_MAX_ROAD_MILES = 12;
const LOGAN_SUV_FLAT_FARE = 80;
const SUV_FIRST_TIER_MILES = 30;
const SUV_MID_TIER_LIMIT_MILES = 100;
const SUV_MID_TIER_MILE_RATE = 3;

const {ring: loganAirportBoundary} = require("./booking/logan-airport-boundary.json");

function insideLoganAirport(location) {
  const lat = Number(location.lat);
  const lon = Number(location.lon);
  let inside = false;
  for (let i = 1; i < loganAirportBoundary.length; i++) {
    const [west, south] = loganAirportBoundary[i - 1];
    const [east, north] = loganAirportBoundary[i];
    if ((south > lat) !== (north > lat) &&
        lon < west + (east - west) * (lat - south) / (north - south)) {
      inside = !inside;
    }
  }
  return inside;
}

function loganAirportEndpoint(address, location) {
  const airportName = /\b(?:logan(?: international)? (?:airport|aeropuerto)|aeropuerto(?: internacional)? (?:de )?(?:boston )?logan|boston logan|(?:bos|kbos) (?:international )?airport|logan terminal [a-e])\b/i;
  const loganStreetAddress = /^1\s+harborside\s+(?:dr\.?|drive)(?=[,\s]|$)/i;
  const isLoganStreetAddress = value => loganStreetAddress.test(value.trim()) &&
    /\b(?:boston|02128)\b/i.test(value);
  return isLoganStreetAddress(address) || isLoganStreetAddress(location.display_name || '') ||
    /^(?:bos|kbos)$/i.test(address.trim()) ||
    airportName.test(address) || airportName.test(location.display_name) || insideLoganAirport(location);
}

function isLoganLodging(address, location) {
  return [address, location.display_name || ''].some(value =>
    /\blogan\b/i.test(value) && /\b(?:hotel|hilton|hyatt|marriott|inn|suites|lodging)\b/i.test(value));
}

function insideLoganRadius(location, radiusMiles) {
  const radians = degrees => degrees * Math.PI / 180;
  const latitude = radians(Number(location.lat));
  const referenceLatitude = radians(LOGAN_REFERENCE.lat);
  const longitudeDelta = radians(Number(location.lon) - LOGAN_REFERENCE.lon);
  const halfChord = Math.sin((latitude - referenceLatitude) / 2) ** 2 +
    Math.cos(latitude) * Math.cos(referenceLatitude) * Math.sin(longitudeDelta / 2) ** 2;
  const distanceMiles = 3958.7613 * 2 * Math.asin(Math.min(1, Math.sqrt(halfChord)));
  return distanceMiles <= radiusMiles + 1e-9;
}

const SERVICE_RATES = Object.freeze({
  luxury: {base:35, mile:3.5, minute:0.5, minimum:75, hourly:95},
  comfort: {base:30, mile:2.75, minute:0.35, minimum:55, hourly:75},
  cadillac: {base:35, mile:4, minute:0.5, minimum:90, hourly:110},
  sedan: {base:35, mile:3.5, minute:0.5, minimum:75}
});
const serviceTierName = tier => ({comfort:'Comfort Private Ride',luxury:'Executive Black SUV',cadillac:'Cadillac Premium',sedan:'Luxury Sedan'})[tier];
const validTier = tier => Object.prototype.hasOwnProperty.call(SERVICE_RATES, tier);
async function getRoute(from, to, stops = []) {
 const fixture=stripeQa.fixtureRoute(from,to,stops);if(fixture)return fixture;
 throw new QuoteError(400,'QA_FIXTURE_ADDRESS','Use only the isolated fictional QA addresses');
  // Route distance and duration don't depend on the selected vehicle.
  const key = JSON.stringify([from, ...stops, to]);
  const cached = routeCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.value;
  return shareMapRequest(routeInFlight, key, async () => {
    const signal = AbortSignal.timeout(stops.length ? 30000 : 10000); // One deadline for the complete map operation.
    const canParallelize = process.env.CENSUS_BACKUP_GEOCODING === "true" &&
      !LOGAN_QUOTE_ALIASES.test(from) && !LOGAN_QUOTE_ALIASES.test(to);
    // Each fallback may need a network round trip. Keep both within the shared deadline.
    const [a, b] = canParallelize ? await Promise.all([locate(from, signal),locate(to, signal)]) :
      [await locate(from, signal),await locate(to, signal)];
    const intermediate = [];
    // Keep the existing shared geocoding rate limit. The route provider makes one
    // ordered driving request for the whole journey, not independent quotes.
    for (const address of stops) intermediate.push(await locate(address, signal));
    const coordinates = [a,...intermediate,b].map(point=>`${point.lon},${point.lat}`).join(";");

    const data = await getJSON(`https://router.project-osrm.org/route/v1/driving/${coordinates}?overview=false&steps=false`, signal);
    if (data.code === "NoRoute" || (data.code === "Ok" && !data.routes?.length)) {
      throw new QuoteError(422, "NO_ROUTE", "No se encontró una ruta en automóvil entre esas direcciones.");
    }
    const route = data.routes?.[0];
    if (data.code !== "Ok" || !route || !Number.isFinite(route.distance) || !Number.isFinite(route.duration) || route.distance < 0 || route.duration < 0) throw new Error("Invalid route response");
    const value = {a, b, route, intermediate};
    if (routeCache.size >= 500) routeCache.delete(routeCache.keys().next().value);
    routeCache.set(key, {value, expires:Date.now()+300000});
    return value;
  });
}

async function calculateFare(from, to, tier = 'luxury', stops = []) {
  if (!validTier(tier)) throw new QuoteError(400, 'INVALID_TIER', 'Selecciona una categoría de servicio válida.');
  const rates = SERVICE_RATES[tier];
  const key = JSON.stringify([from, to, tier, stops]);
  const cached = quoteCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.value;
  // A flat fare requires a measured driving route. The existing verified-route
  // cache remains available, but a geocoded radius alone cannot establish the cap.
  const mapped=await getRoute(from,to,stops);
  const {a,b,route,intermediate}=mapped;
  const miles = route.distance / 1609.344;
  const minutes = route.duration / 60;
  const suv = tier !== 'comfort';
  const cadillac = tier === 'cadillac';
  const loganFlatFare = cadillac ? 100 : tier==='sedan' ? 85 : LOGAN_SUV_FLAT_FARE;
  const pickupLodging = suv && isLoganLodging(from, a);
  const loganPickup = !pickupLodging && loganAirportEndpoint(from, a);
  const loganDropoff = !(suv && isLoganLodging(to, b)) && loganAirportEndpoint(to, b);
  const radius = suv ? LOGAN_SUV_RADIUS_MILES : LOGAN_PROMOTION_RADIUS_MILES;
  const loganLocalTransfer = (loganPickup && insideLoganRadius(b, radius)) ||
    (loganDropoff && insideLoganRadius(a, radius));
  const flatLogan = suv && loganLocalTransfer && miles <= LOGAN_FLAT_MAX_ROAD_MILES + 1e-9 &&
    intermediate.every(point=>insideLoganRadius(point, radius));
  const pricedMileage = distance => suv
    ? Math.min(distance, SUV_FIRST_TIER_MILES) * rates.mile +
      Math.max(0, Math.min(distance, SUV_MID_TIER_LIMIT_MILES) - SUV_FIRST_TIER_MILES) * (SUV_MID_TIER_MILE_RATE + (cadillac ? 0.50 : 0)) +
      Math.max(0, distance - SUV_MID_TIER_LIMIT_MILES) * rates.mile
    : distance * rates.mile;
  const minimum = (cadillac && (loganPickup || loganDropoff)) || (suv && loganLocalTransfer)
    ? loganFlatFare : rates.minimum;
  const airportFee = loganPickup ? (suv ? 0 : 10) : (!pickupLodging && airportPickup(from, a) ? 10 : 0);
  const longSuvTrip = suv && !flatLogan && miles > SUV_MID_TIER_LIMIT_MILES + 1e-9;
  const direct = flatLogan && stops.length ? (await getRoute(from,to)).route : null;
  const mileage = flatLogan
    ? (direct ? Math.max(0, pricedMileage(miles)-pricedMileage(direct.distance/1609.344)) : 0)
    : pricedMileage(miles);
  const time = flatLogan ? (direct ? Math.max(0,minutes-direct.duration/60)*rates.minute : 0) : minutes * rates.minute;
  const transportFare = (flatLogan ? loganFlatFare : rates.base) + mileage + time;
  const quote = { tier, miles, minutes, base: flatLogan ? loganFlatFare : rates.base,
    mileage, time, airportFee: flatLogan ? 0 : airportFee,
    amount: Math.round((flatLogan ? transportFare : Math.max(minimum, transportFare + airportFee)) * 100),
    currency: "usd", ...((cadillac || (suv && loganLocalTransfer)) ? { minimumFareCents: minimum * 100 } : {}),
    ...(flatLogan ? {pricingRule: stops.length ? 'logan_suv_flat_with_detour' : 'logan_suv_flat'} : suv && loganLocalTransfer ? {pricingRule:'logan_road_mileage'} : {}),
    ...(stops.length ? {stops} : {}),
    ...(longSuvTrip ? {promotionExclusion: 'suv_over_100_miles'} : {}) };
  if (quoteCache.size >= 500) quoteCache.delete(quoteCache.keys().next().value);
  const transportOnlyCents = Math.round((flatLogan ? transportFare : Math.max(minimum, transportFare)) * 100);
  Object.defineProperties(quote, {
    transportOnlyCents: {value: transportOnlyCents},
    loganLocalTransfer: {value: loganLocalTransfer}
  });
  quoteCache.set(key, { value: quote, expires: Date.now() + 300000 });
  return quote;
}
async function regularDiscountEnabled() {
  if (process.env.BOOKING_DISPATCH_PRODUCTION_ENABLED !== "true" || !process.env.BOOKING_DISPATCH_URL) return false;
  try {
    const url = new URL("/dispatch/website-promotion", process.env.BOOKING_DISPATCH_URL);
    const response = await fetch(url, {redirect:"error", signal:AbortSignal.timeout(3500)});
    if (response.status === 404) return false;
    if (response.ok) {
      const {enabled} = await response.json();
      if (typeof enabled === "boolean") return enabled;
    }
  } catch {
    // Quote checks below prevent a stale price from reaching dispatch or Stripe.
  }
  throw new QuoteError(503, "PROMOTION_UNAVAILABLE", "No se pudo verificar la tarifa vigente. Inténtalo nuevamente.");
}

const usesFinalMinimum = tier => tier === 'luxury' || tier === 'sedan' || tier === 'cadillac';
function regularSavings(cents, enabled, tier, minimumFareCents = SERVICE_RATES[tier].minimum * 100) {
  if (!enabled) return 0;
  const quoted = Math.round(cents / 10);
  return usesFinalMinimum(tier) ? Math.min(quoted, Math.max(0, cents - minimumFareCents)) : quoted;
}

async function calculateRegularFare(from, to, tier, stops = []) {
  const [fare, enabled] = await Promise.all([calculateFare(from, to, tier, stops), regularDiscountEnabled()]);
  const discountCents = regularSavings(fare.amount, enabled && !fare.loganLocalTransfer && !fare.promotionExclusion, tier, fare.minimumFareCents);
  return {...fare, originalFareCents:fare.amount, discountCents, amount:fare.amount - discountCents};
}

app.post("/api/quote", async (req, res) => {
  const { from, to, tier = 'luxury' } = req.body || {};
  if (!validAddresses(from, to)) return res.status(400).json({ code: "INVALID_ADDRESS", error: "Escribe las dos direcciones (máximo 200 caracteres cada una)." });
  try { res.setHeader("Cache-Control", "no-store"); res.json(await calculateRegularFare(from.trim(), to.trim(), tier, bookingStops(req.body?.stops))); }
  catch (error) { sendError(res, error); }
});

async function calculateRoundTrip(body, {allowReturnEndpoints = false} = {}) {
  const { roundTripTotals, validReturnSchedule } = require("./round-trip/pricing");
  const { from, to, date, time, returnDate, returnTime, tier = "luxury" } = body;
  if (!validAddresses(from, to) || !validTier(tier) ||
      !validReturnSchedule(date, time, returnDate, returnTime)) {
    throw new QuoteError(400, "INVALID_ROUND_TRIP", "Check pickup, destination, and return schedule.");
  }
  const stops = bookingStops(body.stops);
  const returnStops = body.returnStops === undefined ? [...stops].reverse() : bookingStops(body.returnStops);
  const returnFrom = allowReturnEndpoints && body.returnFrom !== undefined ? body.returnFrom : to;
  const returnTo = allowReturnEndpoints && body.returnTo !== undefined ? body.returnTo : from;
  if (!validAddresses(returnFrom, returnTo)) {
    throw new QuoteError(400, "INVALID_ADDRESS", "Enter valid return addresses. / Escribe direcciones válidas para el regreso.");
  }
  const outbound = await calculateFare(from.trim(), to.trim(), tier, stops);
  const inbound = await calculateFare(returnFrom.trim(), returnTo.trim(), tier, returnStops);
  const airportExtrasCents = outbound.amount - outbound.transportOnlyCents + inbound.amount - inbound.transportOnlyCents;
  const promotionExclusion = outbound.promotionExclusion || inbound.promotionExclusion;
  const discountPercent = outbound.loganLocalTransfer || inbound.loganLocalTransfer || promotionExclusion ||
    (tier==='sedan' && !await regularDiscountEnabled()) ? 0 : 10;
  const totals = roundTripTotals(outbound.transportOnlyCents, inbound.transportOnlyCents, airportExtrasCents, discountPercent);
  if (usesFinalMinimum(tier)) {
    totals.discountCents = regularSavings(outbound.transportOnlyCents, Boolean(discountPercent), tier, outbound.minimumFareCents) +
      regularSavings(inbound.transportOnlyCents, Boolean(discountPercent), tier, inbound.minimumFareCents);
    totals.totalCents = totals.subtotalCents + totals.extrasCents - totals.discountCents;
  }
  return { tripType: "round_trip", tier, from: from.trim(), to: to.trim(),
    date, time, returnDate, returnTime, outbound, inbound, ...totals,
    ...(stops.length || returnStops.length ? {stops,returnStops} : {}),
    discountPercent, ...(promotionExclusion ? {promotionExclusion} : {}), currency: "usd" };
}

// Round-trip preview only: does not create bookings, dispatch trips or charge cards.
app.post("/api/round-trip-quote", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const quote = await calculateRoundTrip(req.body || {}, {allowReturnEndpoints:true});
    let bookingAvailable=roundTripTest||(stripeSandbox&&Boolean(stripeBookingSecret)&&process.env.STRIPE_BOOKING_CHECKOUT_ENABLED==='true');
    if (roundTripForward) {
      bookingAvailable=await roundTripForward.verifyReady().then(()=>true,()=>false);
    }
    return res.json({ ...quote, status: "estimate_only", bookingAvailable });
  } catch (error) {
    return sendError(res, error);
  }
});

// Test-only bridge to a loopback dispatch process and its isolated database.
const roundTripTest = process.env.NODE_ENV === "test" && Boolean(process.env.ROUND_TRIP_TEST_INTAKE_PORT);
const roundTripProduction = process.env.NODE_ENV === "production" &&
  process.env.ROUND_TRIP_PRODUCTION_ENABLED === "true" &&
  process.env.BOOKING_DISPATCH_PRODUCTION_ENABLED === "true";
const roundTripForward = roundTripProduction ? require("./booking/production-dispatch-sender").createProductionDispatchSender({
  endpoint: process.env.BOOKING_DISPATCH_URL,
  promotedProductionHost: process.env.BOOKING_DISPATCH_PROMOTED_HOST,
  secret: process.env.BOOKING_SERVICE_SECRET, enabled: true, roundTrip: true
}) : null;
if (roundTripTest || roundTripProduction) {
  const intakePort = Number(process.env.ROUND_TRIP_TEST_INTAKE_PORT);
  const secret = process.env.BOOKING_SERVICE_SECRET;
  if (roundTripTest && (!Number.isInteger(intakePort) || intakePort < 1 || intakePort > 65535 ||
      !secret || Buffer.byteLength(secret) < 32)) {
    throw new Error("Invalid isolated round-trip intake configuration");
  }
  if (roundTripTest) app.get("/test/round-trip-calculator", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.sendFile(require("node:path").join(__dirname, "calculadora-gps-pimentel.html"));
  });
  const recentSubmissions = new Map();
  app.post(roundTripTest ? "/api/test/round-trip-request" : "/api/round-trip-request", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const body = req.body || {};
    const { name, phone, email, passengers, expectedFareCents, sourceVehicle, payment = "coordinate" } = body;
    const arrivalSmsConsentVersion = body.arrivalSmsConsentVersion === "arrival-sms-en-v1" ? body.arrivalSmsConsentVersion : undefined;
    if(!["later","coordinate"].includes(payment)) return res.status(400).json({error:"Invalid payment preference."});
    const {tipPercent=0,tipCents=0}=body;
    if(![0,10,15,20].includes(tipPercent)||!Number.isSafeInteger(tipCents)||tipCents<0||tipCents>100000||(tipPercent&&tipCents))return res.status(400).json({error:"Invalid gratuity."});
    const sourceLabel = vehicleLabel(sourceVehicle);
    if (sourceVehicle != null && !sourceLabel) return res.status(400).json({error:"Invalid booking source."});
    const validText = (value, maximum) =>
      typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= maximum;
    if (!validText(name, 100) || !validText(phone, 40) || !validText(email, 254) ||
        !emailPattern.test(email) || (passengers != null && !validText(passengers, 20)) ||
        !Number.isSafeInteger(expectedFareCents) || expectedFareCents < 0) {
      return res.status(400).json({ error: "Invalid booking details." });
    }
    try {
      if (roundTripProduction) {
        const now = Date.now();
        for (const [ip, expiry] of recentSubmissions) {
          if (expiry <= now) recentSubmissions.delete(ip);
        }
        if (recentSubmissions.has(req.ip) || recentSubmissions.size >= 2000) return res.sendStatus(429);
        recentSubmissions.set(req.ip, now + 15000);
      }
      const quote = await calculateRoundTrip(body);
      const seats=bookingChildSeats(body,"round_trip",quote.tier,passengers);
      const totalFare=quote.totalCents+seats.feeCents;
      if (expectedFareCents !== totalFare) {
        return res.status(409).json({ code: "FARE_CHANGED", fareCents: totalFare });
      }
      const reference = "PT-" + require("node:crypto").randomBytes(8).toString("hex").toUpperCase();
      const { from, to, date, time, returnDate, returnTime, tier } = quote;
      const booking = { reference, name, phone, email, passengers, from, to, date, time,
        returnDate, returnTime, tier, payment, ...(quote.stops ? {stops:quote.stops,returnStops:quote.returnStops} : {}), fareCents: totalFare, extrasCents: quote.extrasCents, tipCents: tipPercent ? Math.round(totalFare*tipPercent/100) : tipCents, ...bookingDriverDetails(body,seats,true), ...(seats.note ? {seatLegs: {outbound:seats.outbound, inbound:seats.inbound}} : {}), ...(sourceLabel ? {sourceVehicle} : {}), ...(arrivalSmsConsentVersion ? {arrivalSmsConsentVersion} : {}) };
      let stored;
      if (roundTripForward) {
        stored = await roundTripForward(booking);
      } else {
        const response = await fetch("http://127.0.0.1:" + intakePort + "/booking-staging/round-trip-intake", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Booking-Service-Key": secret },
          redirect: "error",
          signal: AbortSignal.timeout(5000),
          body: JSON.stringify(booking)
        });
        stored = response.status === 201 ? await response.json() : null;
      }
      if (stored?.stored !== true || stored.reference !== reference || stored.status !== "pending") {
        throw new Error("Invalid test intake acknowledgement");
      }
      let customerNoticeSent=false,adminNoticeSent=false;
      if (roundTripProduction && mailReady) {
        const summary=[reference, ...(sourceLabel ? ["Origen: "+sourceLabel] : []),
          "Passenger / Pasajero: "+name, "Outbound / Ida: "+from+" → "+to+" · "+date+" "+time,
          ...stopLines(booking.stops,"Outbound stop / Parada de ida"),
          "Return / Regreso: "+to+" → "+from+" · "+returnDate+" "+returnTime,
          ...stopLines(booking.returnStops,"Return stop / Parada de regreso"),
          "Fare / Tarifa: $"+(booking.fareCents/100).toFixed(2), "Tip / Propina: $"+(booking.tipCents/100).toFixed(2),
          "Total: $"+((booking.fareCents+booking.tipCents)/100).toFixed(2),
          payment==="later" ? "Pay after trip / Pagar al finalizar." : "Zelle or Venmo / Zelle o Venmo.",
          ...policyReceipt(body.cancellationPolicyVersion),...(seats.note?[seats.note]:[]),
          "Request received; pending approval. No payment collected. / Solicitud recibida; pendiente de aprobación. Sin cobro."].join("\n");
        const notices=await Promise.allSettled([
          sendBookingEmail({to:email,replyTo:notificationEmail,subject:"Request received / Solicitud recibida - "+reference,text:summary,idempotencyKey:reference+"-receipt"}),
          sendBookingEmail({to:notificationEmail,replyTo:email,subject:(sourceLabel?"["+sourceLabel+"] ":"")+"Round-trip request / Solicitud ida y vuelta - "+reference,text:summary,idempotencyKey:reference+"-admin"})
        ]);
        [customerNoticeSent,adminNoticeSent]=notices.map(result=>result.status==="fulfilled");
        if(!customerNoticeSent||!adminNoticeSent)console.error("Round-trip notice failed after durable dispatch intake");
      }
      return res.status(201).json({reference,status:"pending",fareCents:booking.fareCents,tipCents:booking.tipCents,totalCents:booking.fareCents+booking.tipCents,customerNoticeSent,adminNoticeSent});
    } catch (error) {
      if (error instanceof QuoteError) return sendError(res, error);
      return res.status(502).json({ code: "INTAKE_UNVERIFIED", error: "Booking receipt could not be verified." });
    }
  });
}

app.post("/api/create-checkout-session", async (req, res) => {
  // Fail closed: the legacy one-way flow must never silently accept round-trip details.
  if (req.body?.tripType === "round_trip" || req.body?.returnDate != null || req.body?.returnTime != null) {
    return res.status(409).json({ code: "ROUND_TRIP_NOT_ENABLED", error: "Round-trip booking and payment are not yet available. / Las reservas y pagos de ida y vuelta aún no están disponibles." });
  }
  if (!stripe) {
    return res.status(503).json({ error: "Stripe is not configured" });
  }

  const { from, to, customerName, phone, tipPercent = 0, tipCents = 0, expectedFareCents, paymentKind = "ride", tier = 'luxury' } = req.body || {};

  if (
    typeof from !== "string" ||
    typeof to !== "string" ||
    typeof customerName !== "string" ||
    typeof phone !== "string" ||
    !from.trim() || !to.trim() ||
    !customerName.trim() || !phone.trim() ||
    from.length > 200 || to.length > 200 ||
    customerName.length > 100 || phone.length > 40
  ) {
    return res.status(400).json({ error: "Invalid booking details" });
  }

  if (![0, 10, 15, 20].includes(tipPercent) || !Number.isSafeInteger(tipCents) || tipCents < 0 || tipCents > 100000 ||
      (tipPercent !== 0 && tipCents !== 0) || !["ride", "tip_only"].includes(paymentKind) ||
      !Number.isSafeInteger(expectedFareCents) || expectedFareCents < 0 || !validTier(tier)) {
    return res.status(400).json({ error: "Propina o datos de pago inválidos." });
  }
  try {
    if (bookingStops(req.body?.stops).length) throw new QuoteError(400,"INVALID_STOPS","Use the reservation form for a ride with stops.");
    const { amount } = await calculateRegularFare(from.trim(), to.trim(), tier);
    if (amount !== expectedFareCents) return res.status(409).json({ error: "La tarifa cambió. Vuelve a calcular y revisa el total antes de pagar." });
    const gratuity = tipPercent ? Math.round(amount * tipPercent / 100) : tipCents;
    if (paymentKind === "tip_only" && gratuity < 50) return res.status(400).json({ error: "Para pagar solo la propina, elige al menos $0.50." });
    const lineItems = [];
    if (paymentKind === "ride") lineItems.push({price_data:{currency:"usd",unit_amount:amount,product_data:{name:"Pimentel Transportation - "+serviceTierName(tier)}},quantity:1});
    if (gratuity > 0) lineItems.push({price_data:{currency:"usd",unit_amount:gratuity,product_data:{name:"Optional driver gratuity / Propina voluntaria"}},quantity:1});

    const session = await stripe.checkout.sessions.create({
      ui_mode: "hosted",
      mode: "payment",
      billing_address_collection: "required",
      phone_number_collection: { enabled: true },
      automatic_tax: { enabled: false },
      allow_promotion_codes: false,
      submit_type: "auto",
      customer_creation: "always",
      line_items: lineItems,
      metadata: {
        from: from.trim(),
        to: to.trim(),
        customerName: customerName.trim(),
        phone: phone.trim(),
        tier,
        paymentKind,
        tipCents: String(gratuity)
      },
      success_url: CALCULATOR + "?payment=success&session_id={CHECKOUT_SESSION_ID}",
      cancel_url: CALCULATOR + "?payment=cancelled"
    });

    res.json({ url: session.url });
  } catch (error) {
    console.error("Checkout creation failed:", error.message);
    if (error.type?.startsWith("Stripe")) return res.status(502).json({ error: "No se pudo abrir el pago. Inténtalo más tarde o contacta a la compañía." });
    sendError(res, error);
  }
});


// Brevo Transactional Email uses HTTPS, compatible with Render free services.
// Configure BREVO_API_KEY and a sender verified in Brevo before enabling.
const notificationEmail = process.env.BOOKING_NOTIFY_EMAIL || "Cesarloeski17@gmail.com";
const brevoApiKey = process.env.BREVO_API_KEY;
const senderEmail = process.env.BREVO_SENDER_EMAIL;
const senderName = "Pimentel Transportation LLC";
const mailReady = Boolean(brevoApiKey && senderEmail);
async function sendBookingEmail({to, subject, text, replyTo, idempotencyKey, paidRetry=false}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const payload = {
      sender: { name: senderName, email: senderEmail },
      to: [{ email: to }],
      subject,
      textContent: text
    };
    if (idempotencyKey) payload.headers = {idempotencyKey};
    if (replyTo) payload.replyTo = { email: replyTo };
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json", "api-key": brevoApiKey },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    if (!response.ok) {
      if(paidRetry&&idempotencyKey&&[400,409].includes(response.status)){
        const error=await response.json().catch(()=>null);
        if(require('./booking/paid-email').isBrevoIdempotencyReplay(error))return {alreadyAccepted:true};
      }
      console.error("Brevo email request rejected; HTTP status:", response.status);
      throw new Error("Email provider rejected the request");
    }
    return response.json();
  } finally {
    clearTimeout(timeout);
  }
}
app.get("/api/vehicle-options",(_req,res)=>{
  res.setHeader("Cache-Control","no-store");
  res.json({sedanTransfers:true,sedanHourly:true,hourlyPromotion:false,orderedStops:true});
});
app.get("/api/website-promotion", async (req,res) => {
  res.setHeader("Cache-Control", "no-store");
  try {res.json({enabled:await regularDiscountEnabled()});}
  catch(error){sendError(res,error);}
});

// Hourly requests use the same durable production dispatch intake as one-way bookings.
// The existing dispatch schema stores the hourly metadata in special_instructions
// until dedicated service-type columns and admin presentation are deployed.
app.post("/api/hourly-booking-request", async (req,res)=>{
 res.setHeader("Cache-Control","no-store");
 if(process.env.BOOKING_DISPATCH_PRODUCTION_ENABLED!=="true"||!mailReady)
  return res.status(503).json({error:"Hourly booking reception is not available yet."});
 const b=req.body||{},cleanHourly=(v,max)=>typeof v==="string"?v.trim().slice(0,max):"";
 const payment=b.payment===undefined?"coordinate":b.payment;
 if(!["later","coordinate"].includes(payment)) return res.status(400).json({error:"Invalid payment preference."});
 const sourceLabel = vehicleLabel(b.sourceVehicle);
 if (b.sourceVehicle != null && !sourceLabel) return res.status(400).json({error:"Invalid booking source."});
 const name=cleanHourly(b.name,100),phone=cleanHourly(b.phone,40),email=cleanHourly(b.email,254);
 const from=cleanHourly(b.from,200),itinerary=cleanHourly(b.itinerary,200);
 const date=cleanHourly(b.date,10),time=cleanHourly(b.time,5),passengers=cleanHourly(b.passengers,20),details=cleanHourly(b.details,500);
 const tier=cleanHourly(b.tier||"luxury",20);
 const {calculateHourlyBooking}=require("./booking/hourly-pricing");
 let pricing,seats,driverOperational;
 try{
  seats=bookingChildSeats(b,"hourly",tier,passengers);
  driverOperational=bookingDriverDetails(b,seats);
  pricing=calculateHourlyBooking({hours:b.hours,tier,tipPercent:b.tipPercent,tipCents:b.tipCents});
  const originalFareCents=pricing.fareCents, fareCents=originalFareCents+seats.feeCents;
  const tipCents=b.tipPercent?Math.round(fareCents*b.tipPercent/100):pricing.tipCents;
  if(b.expectedFareCents !== undefined && b.expectedFareCents !== fareCents)
   return res.status(409).json({code:"FARE_CHANGED",error:"The hourly fare changed. Review the new total before booking."});
  pricing={...pricing,fareCents,tipCents,totalCents:fareCents+tipCents,originalFareCents,discountCents:0};
 }
 catch(error){
  if(error instanceof QuoteError)return sendError(res,error);
  return res.status(400).json({error:"Invalid hourly duration, tier or tip."});
 }
 if(!name||!phone||!emailPattern.test(email)||!from||!/^\d{4}-\d{2}-\d{2}$/.test(date)||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)||
    (passengers!=="6 or more / 6 o más"&&(!/^\d{1,2}$/.test(passengers)||Number(passengers)<1||Number(passengers)>30)))
   return res.status(400).json({error:"Invalid hourly booking contact or schedule."});
 const ip=req.ip||"unknown",last=bookingThrottle.get(ip)||0;
 if(Date.now()-last<60000)return res.status(429).json({error:"Wait one minute before submitting another request."});
 bookingThrottle.set(ip,Date.now());
 const reference="PT-"+require("node:crypto").randomBytes(8).toString("hex").toUpperCase();
 const destination=itinerary||"Hourly chauffeur service — itinerary to be confirmed";
 const metadata=["SERVICE TYPE: HOURLY / SERVICIO POR HORAS","HOURS / HORAS: "+pricing.hours,
   "RATE / TARIFA POR HORA: $"+(pricing.originalFareCents/pricing.hours/100).toFixed(2),
   "ITINERARY / ITINERARIO: "+(itinerary||"To be confirmed"),"NOT A ONE-WAY TRANSFER",
   "PAYMENT PREFERENCE: "+payment,...policyReceipt(b.cancellationPolicyVersion),...(seats.note?[seats.note]:[]),"CUSTOMER DETAILS: "+details].join("\n");
 try{
  const {createProductionDispatchSender}=require("./booking/production-dispatch-sender");
  const forward=createProductionDispatchSender({enabled:true,endpoint:process.env.BOOKING_DISPATCH_URL,
    promotedProductionHost:process.env.BOOKING_DISPATCH_PROMOTED_HOST,secret:process.env.BOOKING_SERVICE_SECRET});
  const ack=await forward({reference,name,phone,email,from,to:destination,date,time,passengers,
    payment,tier,fareCents:pricing.fareCents,tipCents:pricing.tipCents,details:metadata,...driverOperational,...(sourceLabel ? {sourceVehicle:b.sourceVehicle} : {}),...(b.arrivalSmsConsentVersion==="arrival-sms-en-v1"?{arrivalSmsConsentVersion:b.arrivalSmsConsentVersion}:{})});
  if(!ack||ack.stored!==true||ack.reference!==reference)throw Error("Dispatch acknowledgement invalid");
 }catch(e){console.error("Hourly dispatch intake failed:",e.message);
   return res.status(503).json({error:"Hourly dispatch receipt not verified. Contact the company before retrying."});}
 const summary=["Hourly request / Solicitud por horas: "+reference,"Passenger / Pasajero: "+name,
   "Email: "+email,"Phone: "+phone,"Pickup: "+from,"Date: "+date,"Time: "+time,
   "Hours: "+pricing.hours,"Itinerary: "+destination,"Tier: "+tier,"Passengers: "+passengers,
   "Fare: $"+(pricing.fareCents/100).toFixed(2),"Tip: $"+(pricing.tipCents/100).toFixed(2),
   "Total: $"+(pricing.totalCents/100).toFixed(2),"Details: "+details,
   payment==="later"?"Pay after trip / Pagar al finalizar.":"Zelle or Venmo / Zelle o Venmo.",
   ...policyReceipt(b.cancellationPolicyVersion),...(seats.note?[seats.note]:[]),
   "PENDING APPROVAL / PENDIENTE DE APROBACIÓN — NO PAYMENT COLLECTED"].join("\n");
 let adminNoticeSent=false,customerNoticeSent=false;
 try{await sendBookingEmail({to:notificationEmail,replyTo:email,subject:(sourceLabel ? "["+sourceLabel+"] " : "")+"Hourly booking request "+reference,text:sourceLabel ? "Origen: "+sourceLabel+"\n"+summary : summary});adminNoticeSent=true;}
 catch(e){console.error("Hourly admin notification failed:",e.message);}
 try{await sendBookingEmail({to:email,replyTo:notificationEmail,subject:"Request received / Solicitud recibida - "+reference,
   text:"Your hourly service request is received but NOT confirmed until approved. / Solicitud recibida, NO confirmada hasta aprobación.\n\n"+summary});customerNoticeSent=true;}
 catch(e){console.error("Hourly customer notification failed:",e.message);}
 res.status(201).json({received:true,reference,status:"pending",fareCents:pricing.fareCents,tipCents:pricing.tipCents,totalCents:pricing.totalCents,adminNoticeSent,customerNoticeSent});
});

const bookingThrottle = new Map();
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clean = (v, max) => typeof v === "string" ? v.trim().slice(0, max) : "";
function paidBookingForwarder(service){
 if(stripeSandbox) return Object.assign(async booking=>({stored:true,reference:booking.reference,simulated:true}),{verifyReady:async()=>{}});
 if(!mailReady||process.env.BOOKING_DISPATCH_PRODUCTION_ENABLED!=="true")
  throw Error("Booking intake unavailable");
 if(service==="round_trip"){
  if(!roundTripForward)throw Error("Round trip intake unavailable");
  return roundTripForward;
 }
 return require("./booking/production-dispatch-sender").createProductionDispatchSender({
  enabled:true,endpoint:process.env.BOOKING_DISPATCH_URL,
  promotedProductionHost:process.env.BOOKING_DISPATCH_PROMOTED_HOST,
  secret:process.env.BOOKING_SERVICE_SECRET
 });
}

async function preparePaidBooking(body,{manualQuote=false}={}){
 const {service,expectedFareCents,sourceVehicle,tipPercent=0,tipCents=0}=body;
 const tier=clean(body.tier,20),name=clean(body.name,100),email=clean(body.email,254);
 const phone=clean(body.phone,40),from=clean(body.from,200),to=clean(body.to,200);
 const date=clean(body.date,10),time=clean(body.time,5),passengers=clean(body.passengers,20);
 const details=[...policyReceipt(body.cancellationPolicyVersion),clean(body.details,300)].filter(Boolean).join("\n");
 if(!["transfer","round_trip","hourly"].includes(service)||!validTier(tier)||!name||!phone||
    !emailPattern.test(email)||!from||(service!=="hourly"&&!validAddresses(from,to))||
    !/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)||
    (passengers!=="6 or more / 6 o más"&&(!/^\d{1,2}$/.test(passengers)||Number(passengers)<1||Number(passengers)>30))||
    (sourceVehicle!=null&&!vehicleLabel(sourceVehicle))||
    ![0,10,15,20].includes(tipPercent)||!Number.isSafeInteger(tipCents)||tipCents<0||
    tipCents>100000||(tipPercent&&tipCents)||(!manualQuote&&!Number.isSafeInteger(expectedFareCents))||(manualQuote&&service!=='transfer'))
  throw new QuoteError(400,"BOOKING_INVALID","Check the trip and payment details. / Revisa los datos del viaje y el pago.");
 const stops=bookingStops(body.stops);
 if(service==="hourly"&&(stops.length||body.returnStops!==undefined)) throw new QuoteError(400,"INVALID_STOPS","Use the itinerary for hourly service. / Usa el itinerario para servicios por horas.");
 const seats=bookingChildSeats(body,service,tier,passengers);
 await paidBookingForwarder(service).verifyReady({orderedStops:Boolean(stops.length||bookingStops(body.returnStops).length)});
 const booking={name,email,phone,from,to,date,time,passengers,tier,details,...(stops.length ? {stops} : {}),...bookingDriverDetails(body,seats,service==="round_trip"),...(sourceVehicle?{sourceVehicle}:{}),...(body.arrivalSmsConsentVersion==="arrival-sms-en-v1"?{arrivalSmsConsentVersion:body.arrivalSmsConsentVersion}:{})};
 if(manualQuote){
  if(seats.note)booking.details=[seats.note,booking.details].filter(Boolean).join("\n");
  return {service,booking,manualTerms:{tipPercent,tipCents,seatFeeCents:seats.feeCents||0}};
 }
 let fareCents;
 if(service==="round_trip"){
  const fare=await calculateRoundTrip({...body,from,to,date,time,tier});
  fareCents=fare.totalCents;
  Object.assign(booking,{returnDate:fare.returnDate,returnTime:fare.returnTime,extrasCents:fare.extrasCents,...(fare.stops ? {stops:fare.stops,returnStops:fare.returnStops} : {})});
 }else if(service==="hourly"){
  let fare;
  try{fare=require("./booking/hourly-pricing").calculateHourlyBooking({hours:body.hours,tier,tipPercent,tipCents});}
  catch{throw new QuoteError(400,"HOURS_INVALID","Invalid hourly duration. / Duración por horas inválida.");}
  fareCents=fare.fareCents;
  booking.to=to||"Hourly chauffeur service — itinerary to be confirmed";
  booking.details="Hourly chauffeur / Servicio por horas: "+fare.hours+" h. "+details;
 }else{
  fareCents=(await calculateRegularFare(from,to,tier,stops)).amount;
 }
 if(seats.note){
  fareCents+=seats.feeCents;
  booking.details=[seats.note,booking.details].filter(Boolean).join("\n");
  if(service==="round_trip")booking.seatLegs={outbound:seats.outbound,inbound:seats.inbound};
 }
 if(fareCents!==expectedFareCents)
  throw new QuoteError(409,"FARE_CHANGED","The fare changed. Review the total before paying. / La tarifa cambió. Revisa el total antes de pagar.");
 return {service,booking:{...booking,fareCents,tipCents:tipPercent?Math.round(fareCents*tipPercent/100):tipCents}};
}

async function forwardPaidBooking(service,booking){
 const forward=paidBookingForwarder(service);
 if(service==="round_trip")return forward({...booking,stripePaid:true});
 return forward({...booking,payment:"coordinate",
  details:"PAYMENT RECEIVED THROUGH STRIPE / PAGO RECIBIDO POR STRIPE\n"+booking.details});
}

async function notifyPaidBooking(reference,booking,total,checkpoints){
 if(stripeSandbox) return; // Never send real email from sandbox.
 const subject="Paid booking / Reserva pagada — "+reference;
 const text=["Payment received and your ride request is on file. / Recibimos el pago y registramos tu solicitud de viaje.",reference,
  booking.name,booking.from+" → "+booking.to,booking.date+" "+booking.time,
  ...stopLines(booking.stops),
  ...(booking.returnDate?["Return / Regreso: "+booking.returnDate+" "+booking.returnTime,...stopLines(booking.returnStops,"Return stop / Parada de regreso")]:[]),
  "Total paid / Total pagado: $"+(total/100).toFixed(2),booking.details].join("\n");
 await require('./booking/paid-email').sendPaidEmailRecipients({reference,checkpoints,send:(recipient,idempotencyKey)=>{
  const customer=recipient==='customer';
  return sendBookingEmail({to:customer?booking.email:notificationEmail,subject,text,
   replyTo:customer?notificationEmail:booking.email,idempotencyKey,paidRetry:true});
 }});
}

app.post("/api/booking-request", async (req, res) => {
  // Fail closed: the legacy one-way flow must never silently accept round-trip details.
  if (req.body?.tripType === "round_trip" || req.body?.returnDate != null || req.body?.returnTime != null) {
    return res.status(409).json({ code: "ROUND_TRIP_NOT_ENABLED", error: "Round-trip booking and payment are not yet available. / Las reservas y pagos de ida y vuelta aún no están disponibles." });
  }
  res.setHeader("Cache-Control", "no-store");
  if (!mailReady) return res.status(503).json({ error: "Las notificaciones automáticas todavía no están activadas. Usa WhatsApp o correo." });
  const ip = req.ip || "unknown";
  const last = bookingThrottle.get(ip) || 0;
  if (Date.now() - last < 60000) return res.status(429).json({ error: "Espera un minuto antes de enviar otra solicitud." });
  if (bookingThrottle.size > 2000) bookingThrottle.clear();
  const body = req.body || {};
  const sourceLabel = vehicleLabel(body.sourceVehicle);
  if (body.sourceVehicle != null && !sourceLabel) return res.status(400).json({error:"Invalid booking source."});
  if (process.env.BOOKING_DISPATCH_PRODUCTION_ENABLED !== "true")
    return res.status(503).json({error:"Dispatch intake is unavailable."});
  const name = clean(body.name, 100), phone = clean(body.phone, 40);
  const email = clean(body.email, 254), from = clean(body.from, 200), to = clean(body.to, 200);
  const date = clean(body.date, 10), time = clean(body.time, 5);
  const passengers = clean(body.passengers, 20);
  let details = clean([...policyReceipt(body.cancellationPolicyVersion),clean(body.details,500)].filter(Boolean).join("\n"),500);
  const payment = clean(body.payment, 30);
  const tier = clean(body.tier || 'luxury', 20);
  const tipPercent = Number(body.tipPercent), tipCents = Number(body.tipCents);
  const quotePending = body.quotePending === true;
  if (!name || !phone || !emailPattern.test(email) || !validAddresses(from, to) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ||
      (!quotePending && (!Number.isSafeInteger(body.expectedFareCents) || body.expectedFareCents < 0)) ||
      ![0, 10, 15, 20].includes(tipPercent) || !Number.isSafeInteger(tipCents) ||
      tipCents < 0 || tipCents > 100000 || (tipPercent > 0 && tipCents > 0) ||
      !["later", "coordinate"].includes(payment) || !validTier(tier)) {
    return res.status(400).json({ error: "Revisa los datos de la reserva." });
  }
  bookingThrottle.set(ip, Date.now());
  try {
    const seats=bookingChildSeats(body,"transfer",tier,passengers);
    if(seats.note)details=[seats.note,details].filter(Boolean).join("\n");
    const stops=bookingStops(body.stops);
    const fare = quotePending ? {amount:null} : await calculateRegularFare(from, to, tier, stops);
    if(!quotePending && seats.feeCents)fare.amount+=seats.feeCents;
    if (!quotePending && fare.amount !== body.expectedFareCents) return res.status(409).json({ error: "La tarifa cambió. Calcula nuevamente antes de reservar." });
    const tip = quotePending && tipPercent ? 0 : tipPercent ? Math.round(fare.amount * tipPercent / 100) : tipCents;
    const dollars = cents => "$" + (cents / 100).toFixed(2);
    const reference = "PT-" + require("node:crypto").randomBytes(8).toString("hex").toUpperCase();
    // Forward to the dedicated production dispatch only after explicit activation.
    // Do not send to staging or confirm the booking when intake fails.
    {
      const {createProductionDispatchSender} = require("./booking/production-dispatch-sender");
      const forward = createProductionDispatchSender({
        enabled: true,
        endpoint: process.env.BOOKING_DISPATCH_URL,
        promotedProductionHost: process.env.BOOKING_DISPATCH_PROMOTED_HOST,
        secret: process.env.BOOKING_SERVICE_SECRET
      });
      const ack = await forward({
        reference, name, phone, email, from, to, date, time, passengers,
        payment, tier, ...(stops.length ? {stops} : {}), fareCents: fare.amount, tipCents: tip, quotePending, ...bookingDriverDetails(body,seats), ...(sourceLabel ? {sourceVehicle:body.sourceVehicle} : {}), ...(body.arrivalSmsConsentVersion==="arrival-sms-en-v1"?{arrivalSmsConsentVersion:body.arrivalSmsConsentVersion}:{}), details: quotePending ? details + "\nTarifa pendiente de cotización. Preferencia de propina: " + tipPercent + "% / " + tipCents + " cents" : details
      });
      if (!ack || ack.stored !== true || ack.reference !== reference)
        throw new Error("Dispatch intake acknowledgement invalid");
    }
    const summary = [
      "Solicitud: " + reference, "Nombre: " + name, "Correo: " + email,
      "Teléfono: " + phone, "Fecha: " + date, "Hora: " + time,
      "Categoría: " + serviceTierName(tier),
      "Recogida: " + from, ...stopLines(stops), "Destino: " + to, "Pasajeros: " + passengers,
      "Tarifa estimada: " + (quotePending ? "PENDIENTE DE COTIZACIÓN" : dollars(fare.amount)), "Propina opcional: " + dollars(tip),
      "Total estimado: " + (quotePending ? "PENDIENTE DE COTIZACIÓN" : dollars(fare.amount + tip)),
      "Pago: " + payment, "Detalles: " + details,
      "Estado: PENDIENTE DE CONFIRMACIÓN"
    ].join("\n");
    let adminNoticeSent = false;
    try {
    await sendBookingEmail({
      to: notificationEmail,
      replyTo: email,
      subject: (sourceLabel ? "["+sourceLabel+"] " : "") + "Nueva solicitud de reserva " + reference,
      text: sourceLabel ? "Origen: "+sourceLabel+"\n"+summary : summary
    });
    adminNoticeSent = true;
    } catch (error) {
      // A persisted request remains received even when the email provider fails.
      console.error("Admin notification failed after dispatch persistence");
    }
    let customerNoticeSent = false;
    try {
      await sendBookingEmail({
        to: email,
        replyTo: notificationEmail,
        subject: "Solicitud recibida / Request received - " + reference,
        text: "Gracias por elegir Pimentel Transportation LLC.\n\nHemos recibido tu solicitud. Tu viaje NO está confirmado hasta que nuestra empresa lo apruebe.\n\nThank you for your request. Your ride is NOT confirmed until our company approves it.\n\n" + summary + "\n\nContacto: " + notificationEmail
      });
      customerNoticeSent = true;
    } catch (error) {
      console.error("Customer email delivery error:", error.message);
    }
    res.json({ reference, received: true, dispatchStored: true, customerNoticeSent, adminNoticeSent, ...(seats.note && !quotePending ? {totalCents:fare.amount+tip} : {}) });
  } catch (error) {
    console.error("Booking request failed:", error.message);
    if (error.status) return sendError(res, error);
    res.status(502).json({ error: "No se pudo enviar la solicitud. Intenta nuevamente o utiliza WhatsApp." });
  }
});

// Safe rollout preflight: report configuration presence only, never secrets or customer data.
// This endpoint does not forward bookings, charge cards, or change existing behavior.
app.get("/api/integration-preflight", (req, res) => {
  res.set("Cache-Control", "no-store");
  const checks = {
    stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY),
    emailConfigured: Boolean(process.env.BREVO_API_KEY && process.env.BREVO_SENDER_EMAIL),
    dispatchEndpointConfigured: Boolean(process.env.BOOKING_DISPATCH_URL),
    dispatchAuthenticationConfigured: Boolean(process.env.BOOKING_SERVICE_SECRET && Buffer.byteLength(process.env.BOOKING_SERVICE_SECRET) >= 32)
  };
  res.json({
    service: "booking-production-preflight",
    configurationReady: Object.values(checks).every(Boolean),
    checks,
    forwardingEnabled: process.env.BOOKING_DISPATCH_PRODUCTION_ENABLED === "true",
    note: "Configuration presence only; does not verify dispatch connectivity, persistence, email delivery, or payment"
  });
});

const PORT = process.env.PORT || 10000;
app.listen(PORT, "0.0.0.0", () => {
  console.log("Payment server listening on port", PORT);
});
