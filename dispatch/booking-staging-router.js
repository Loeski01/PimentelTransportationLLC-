'use strict';
const {tripStops}=require('./trip-stops');
const {operationalDetails,canonicalSeatLines}=require('../booking/driver-operational-details');
const {normalizeUsPhone,webArrivalConsent}=require('./arrival-sms');
const consentFor=(phone,saved)=>saved&&normalizeUsPhone(phone)===saved?saved:null;
const { vehicleLabel } = require('../booking/vehicle-source');
const express=require('express'),crypto=require('node:crypto');
const stripeHeader='PAYMENT RECEIVED THROUGH STRIPE / PAGO RECIBIDO POR STRIPE\n';
const hourlyHeader='SERVICE TYPE: HOURLY / SERVICIO POR HORAS\n';
function paymentDisplay(reference,details,preference){
 const memo=String(details||'');
 const stripePaid=/^PT-S-[A-F0-9]{24}$/.test(reference)&&memo.startsWith(stripeHeader);
 return {
  service_type:memo.startsWith(hourlyHeader)||(stripePaid&&memo.slice(stripeHeader.length).startsWith('Hourly chauffeur / Servicio por horas: '))?'hourly':'transfer',
  payment_display:stripePaid?'stripe_paid':preference
 };
}
function bostonPickupTime(localDate,localTime){
  // Resolve Boston wall-clock time using America/New_York, including daylight saving.
  // Reject nonexistent spring-forward times rather than silently shifting a pickup.
  const parts=/^(\d{4})-(\d{2})-(\d{2})$/.exec(localDate);
  const clock=/^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(localTime);
  if(!parts||!clock)throw RangeError('Invalid pickup time');
  const y=Number(parts[1]),m=Number(parts[2]),d=Number(parts[3]);
  const hh=Number(clock[1]),mm=Number(clock[2]),ss=Number(clock[3]||0);
  const wall=Date.UTC(y,m-1,d,hh,mm,ss);
  const fmt=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hourCycle:'h23',
    year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'});
  const matches=[];
  for(const hours of [4,5]){
    const candidate=new Date(wall+hours*3600000);
    const fields=Object.fromEntries(fmt.formatToParts(candidate).filter(p=>p.type!=='literal').map(p=>[p.type,Number(p.value)]));
    if(fields.year===y&&fields.month===m&&fields.day===d&&fields.hour===hh&&fields.minute===mm&&fields.second===ss)
      matches.push(candidate);
  }
  if(matches.length!==1)throw RangeError('Invalid, nonexistent or ambiguous Boston pickup time');
  return matches[0];
}
function router({db,secret,requireAdmin,sendAcceptance,production=false,roundTripProduction=false,productionDatabaseName,stagingEditSecret,stagingEditNotificationEmail,publicOrigin}){
 if(typeof secret!=='string'||Buffer.byteLength(secret)<32)throw Error('Staging booking intake secret missing');
 const r=express.Router();
 require('./booking-acceptance').registerAcceptanceRoute(r,{db,requireAdmin,sendAcceptance});
 function archiveInboxReservation(type, source) {
  return async (req, res, next) => {
   const {reference}=req.params;
   if(!/^PT-[A-Z0-9-]{4,64}$/.test(reference))return res.sendStatus(400);
   try {
    const result=await db.query(`INSERT INTO booking_inbox_archive (booking_type,reference,archived_by)
      SELECT $1,b.reference,$3 FROM ${source}
      ON CONFLICT (booking_type,reference) DO UPDATE SET reference=EXCLUDED.reference
      RETURNING reference`,[type,reference,String(req.session.userId)]);
    if(!result.rowCount)return res.sendStatus(404);
    res.status(204).end();
   }catch(error){next(error)}
  };
 }
 r.post('/:reference/archive-inbox',requireAdmin,
  archiveInboxReservation('one_way','booking_requests b WHERE b.reference=$2'));
 const auth=(req,res,next)=>{
  const supplied=req.get('X-Booking-Service-Key')||'';
  const a=crypto.createHash('sha256').update(supplied).digest();
  const b=crypto.createHash('sha256').update(secret).digest();
  if(!supplied||!crypto.timingSafeEqual(a,b))return res.sendStatus(403);
  next();
 };
 r.get('/environment',auth,async(req,res,next)=>{
  try{const q=await db.query('SELECT current_database() AS name');res.set('Cache-Control','no-store').json({mode:production?'production':'staging',orderedStops:true,databaseVerified:production&&!!productionDatabaseName&&q.rows[0].name===productionDatabaseName,...(roundTripProduction?{roundTripReady:true}:{})})}catch(e){next(e)}
 });
 if(!production||roundTripProduction){
  if(stagingEditSecret){
   require('./round-trip-edit-staging').registerStagingEdits(r,{
    db,requireAdmin,signingSecret:stagingEditSecret,notificationEmail:stagingEditNotificationEmail,sendAcceptance,publicOrigin
   });
  }
  r.post('/round-trip/:reference/archive-inbox',requireAdmin,
   archiveInboxReservation('round_trip',"pt_customer_bookings b WHERE b.reference=$2 AND b.trip_type='round_trip'"));
  r.get('/round-trip/inbox',requireAdmin,async(req,res,next)=>{
   res.set('Cache-Control','no-store');
   try{
    const result=await db.query(`SELECT reference,customer_name,tier,outbound,return_leg,fare_cents,tip_cents,payment_preference,status,
      acceptance_notice_status,source_vehicle,created_at FROM pt_customer_bookings b WHERE trip_type='round_trip'
      AND NOT EXISTS (SELECT 1 FROM booking_inbox_archive a WHERE a.booking_type='round_trip' AND a.reference=b.reference)
      ORDER BY created_at DESC LIMIT 100`);
    res.json({editLinksAvailable:Boolean(stagingEditSecret&&publicOrigin&&sendAcceptance),bookings:result.rows.map(row=>({...row,source_vehicle_label:vehicleLabel(row.source_vehicle),payment_display:row.outbound?.payment==='stripe_paid'?'stripe_paid':row.payment_preference}))});
   }catch(error){next(error);}
  });
  r.post('/round-trip/:reference/send-to-dispatch',requireAdmin,async(req,res,next)=>{
   const {reference}=req.params;
   if(!/^PT-[A-Z0-9-]{4,64}$/.test(reference))return res.sendStatus(400);
   let client;
   try{
    client=await db.connect();
    await client.query('BEGIN');
    const {rows:[booking]}=await client.query(
     "SELECT * FROM pt_customer_bookings WHERE reference=$1 AND trip_type='round_trip' FOR UPDATE",[reference]);
    if(!booking){
     await client.query('ROLLBACK');
     return res.sendStatus(404);
    }
    if(booking.status!=='pending'){
     await client.query('ROLLBACK');
     return res.sendStatus(409);
    }
    const {from,to,date,time}=booking.outbound;
    const legs=[
     {key:'OUTBOUND',from,to,pickup:bostonPickupTime(date,time),details:booking.outbound},
     {key:'RETURN',from:to,to:from,pickup:bostonPickupTime(booking.return_leg.date,booking.return_leg.time),details:booking.return_leg}
    ];
    if(legs[1].pickup<=legs[0].pickup)throw RangeError('Return is not after departure');
    const surname=booking.customer_name.trim().split(/\s+/).at(-1);
    const trips=[];
    for(const leg of legs){
     // The combined fare stays on the booking. Dispatch legs do not carry separate fares.
     const trip=await client.query(`INSERT INTO dispatch_trips
      (booking_reference,passenger_surname,passenger_phone,pickup_address,destination_address,pickup_at,requested_vehicle_tier,status,arrival_sms_consent_phone,arrival_sms_consented_at,driver_operational_details,stops)
      VALUES ($1,$2,$3,$4,$5,$6,$7,'pending',$8,CASE WHEN $8::text IS NULL THEN NULL ELSE $9::timestamptz END,$10::jsonb,$11::text[]) RETURNING id`,
     [reference+'-'+leg.key,surname,booking.customer_phone,leg.from,leg.to,leg.pickup,booking.tier,consentFor(booking.customer_phone,booking.arrival_sms_consent_phone),booking.created_at,JSON.stringify(operationalDetails(leg.details.driverDetails??{childSeats:canonicalSeatLines(leg.details.seatNotes)})),tripStops(leg.details.stops)]);
     const id=trip.rows[0].id;
     await client.query(`INSERT INTO dispatch_trip_audit(trip_id,actor_role,actor_id,action)
      VALUES ($1,'admin',$2,'created_from_round_trip')`,[id,String(req.session.userId)]);
     trips.push({leg:leg.key,id});
    }
    await client.query("UPDATE pt_customer_bookings SET status='dispatched',version=version+1,updated_at=now() WHERE id=$1",[booking.id]);
    await client.query('COMMIT');
    res.status(201).json({reference,trips});
   }catch(error){
    if(client)await client.query('ROLLBACK').catch(()=>{});
    if(error instanceof RangeError)return res.status(422).json({error:error.message});
    if(error.code==='23505')return res.sendStatus(409);
    next(error);
   }finally{client?.release();}
  });
  r.post('/round-trip/:reference/confirm',requireAdmin,async(req,res,next)=>{
   if(!sendAcceptance)return res.sendStatus(503);
   const {reference}=req.params;
   if(!/^PT-[A-Z0-9-]{4,64}$/.test(reference))return res.sendStatus(400);
   let booking;
   try{
    const claimed=await db.query(`UPDATE pt_customer_bookings
     SET acceptance_notice_status='sending'
     WHERE reference=$1 AND trip_type='round_trip' AND status='dispatched'
     AND acceptance_notice_status IN ('pending','failed')
     AND (SELECT count(*) FROM dispatch_trips
       WHERE booking_reference IN ($1||'-OUTBOUND',$1||'-RETURN')
       AND status IN ('approved','assigned','accepted'))=2
     RETURNING *`,[reference]);
    booking=claimed.rows[0];
    if(!booking)return res.sendStatus(409);
   }catch(error){return next(error);}
   try{
    await sendAcceptance({
     reference,passenger_email:booking.customer_email,passenger_name:booking.customer_name,
     pickup_address:booking.outbound.from,destination_address:booking.outbound.to,
     pickup_local_date:booking.outbound.date,pickup_local_time:booking.outbound.time,
     return_leg:booking.return_leg,fare_cents:booking.fare_cents,stops:booking.outbound.stops
    });
    await db.query("UPDATE pt_customer_bookings SET acceptance_notice_status='accepted' WHERE reference=$1",[reference]);
    res.json({notice:'accepted_by_provider'});
   }catch(error){
    const status=error.deliveryRejected?'failed':'unknown';
    await db.query('UPDATE pt_customer_bookings SET acceptance_notice_status=$2 WHERE reference=$1',[reference,status]).catch(()=>{});
    res.status(502).json({notice:status});
   }
  });
  r.post('/round-trip-intake',auth,async(req,res,next)=>{
   const {persistRoundTripRequest}=require('../round-trip/persist-request');
   res.set('Cache-Control','no-store');
   try{
    const stored=await persistRoundTripRequest({db,booking:req.body||{}});
    if(!stored)return res.status(409).json({error:'Booking reference already exists'});
    res.status(201).json({stored:true,reference:stored.reference,status:stored.status});
   }catch(error){
    if(error instanceof RangeError)return res.status(400).json({error:'Invalid round-trip request'});
    next(error);
   }
  });
 }
 r.post('/intake',auth,async(req,res,next)=>{
  const b=req.body||{};
  let stops;
  try{stops=tripStops(b.stops);}catch{return res.status(400).json({error:'Invalid trip stops'});}
  let driverDetails;
  try{driverDetails=operationalDetails(b.driverDetails);}catch{return res.status(400).json({error:'Invalid driver operational details'});}
  if((b.sourceVehicle != null && !vehicleLabel(b.sourceVehicle)) ||
   !/^PT-[A-Z0-9-]{4,64}$/.test(b.reference||'')||
   !['luxury','comfort','cadillac','sedan'].includes(b.tier)||!['later','coordinate'].includes(b.payment)||
   !/^\d{4}-\d{2}-\d{2}$/.test(b.date||'')||!/^([01]\d|2[0-3]):[0-5]\d$/.test(b.time||'')||
   ![b.name,b.phone,b.email,b.from,b.to].every(x=>typeof x==='string'&&x.trim()&&x.length<=254)||
   (!(b.quotePending===true&&b.fareCents===null)&&(!Number.isSafeInteger(b.fareCents)||b.fareCents<0))||!Number.isSafeInteger(b.tipCents)||b.tipCents<0)
   return res.status(400).json({error:'Invalid booking'});
  try{
   const q=await db.query(`INSERT INTO booking_requests
    (reference,passenger_name,passenger_phone,passenger_email,pickup_address,destination_address,
     pickup_local_date,pickup_local_time,passenger_count,service_tier,fare_cents,tip_cents,
     payment_preference,special_instructions,source_vehicle,arrival_sms_consent_phone,driver_operational_details,stops)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,$18::text[])
    ON CONFLICT(reference) DO NOTHING RETURNING reference`,
    [b.reference,b.name,b.phone,b.email,b.from,b.to,b.date,b.time,b.passengers||null,b.tier,b.fareCents,b.tipCents,b.payment,b.details||null,b.sourceVehicle??null,webArrivalConsent(b.arrivalSmsConsentVersion,b.phone),JSON.stringify(driverDetails),stops]);
   if(!q.rowCount){
    // A duplicate reference is only idempotent when every persisted booking field matches.
    // Never silently acknowledge a different passenger, time, route or price.
    const existing=await db.query(`SELECT passenger_name,passenger_phone,passenger_email,pickup_address,destination_address,
      pickup_local_date::text AS pickup_local_date,pickup_local_time::text AS pickup_local_time,
      passenger_count,service_tier,fare_cents,tip_cents,payment_preference,special_instructions,source_vehicle,arrival_sms_consent_phone,driver_operational_details,stops
      FROM booking_requests WHERE reference=$1`,[b.reference]);
    const row=existing.rows[0];
    const equal=row&&row.passenger_name===b.name&&row.passenger_phone===b.phone&&
      row.passenger_email===b.email&&row.pickup_address===b.from&&row.destination_address===b.to&&
      String(row.pickup_local_date).slice(0,10)===b.date&&String(row.pickup_local_time).slice(0,5)===b.time&&
      String(row.passenger_count??'')===String(b.passengers??'')&&row.service_tier===b.tier&&
      (row.fare_cents===null?null:Number(row.fare_cents))===b.fareCents&&
      Number(row.tip_cents)===b.tipCents&&row.payment_preference===b.payment&&
      (row.special_instructions??null)===(b.details??null)&&
      (row.source_vehicle??null)===(b.sourceVehicle??null)&&
      (row.arrival_sms_consent_phone??null)===webArrivalConsent(b.arrivalSmsConsentVersion,b.phone)&&
      JSON.stringify(operationalDetails(row.driver_operational_details))===JSON.stringify(driverDetails)&&
      JSON.stringify(tripStops(row.stops))===JSON.stringify(stops);
    if(!equal)return res.status(409).json({error:'Booking reference already exists with different details'});
   }
   res.status(q.rowCount?201:200).json({stored:true,reference:b.reference});
  }catch(e){next(e)}
 });
 r.get('/inbox',requireAdmin,async(req,res,next)=>{
  try{const q=await db.query(`SELECT reference,passenger_name,pickup_address,destination_address,stops,
   pickup_local_date::text AS pickup_local_date,pickup_local_time::text AS pickup_local_time,
   service_tier,fare_cents,tip_cents,payment_preference,special_instructions,source_vehicle,status,dispatch_trip_id,acceptance_notice_status,created_at FROM booking_requests b
   WHERE NOT EXISTS (SELECT 1 FROM booking_inbox_archive a WHERE a.booking_type='one_way' AND a.reference=b.reference)
   ORDER BY created_at DESC LIMIT 100`);
   res.set('Cache-Control','no-store').json(q.rows.map(row=>({...row,source_vehicle_label:vehicleLabel(row.source_vehicle),...paymentDisplay(row.reference,row.special_instructions,row.payment_preference)})))
  }catch(e){next(e)}
 });
 r.post('/:reference/quote',requireAdmin,async(req,res,next)=>{
  const fare=req.body?.fareCents;
  if(!/^PT-[A-Z0-9-]{4,64}$/.test(req.params.reference)||!Number.isSafeInteger(fare)||fare<=0||fare>10000000)return res.status(400).json({error:'Tarifa inválida'});
  try{
   const result=await db.query("UPDATE booking_requests SET fare_cents=$2,updated_at=NOW() WHERE reference=$1 AND status='received' AND fare_cents IS NULL RETURNING reference",[req.params.reference,fare]);
   if(!result.rowCount)return res.status(409).json({error:'La tarifa ya fue definida o la reserva cambió'});
   res.json({quoted:true});
  }catch(e){next(e)}
 });
 r.post('/:reference/send-to-dispatch',requireAdmin,async(req,res,next)=>{
  const ref=req.params.reference;
  if(!/^PT-[A-Z0-9-]{4,64}$/.test(ref))return res.sendStatus(400);
  const client=await db.connect();
  try{
   await client.query('BEGIN');
   const q=await client.query('SELECT * FROM booking_requests WHERE reference=$1 FOR UPDATE',[ref]);
   if(!q.rowCount){await client.query('ROLLBACK');return res.sendStatus(404)}
   const b=q.rows[0];
   if(b.fare_cents===null){await client.query('ROLLBACK');return res.status(409).json({error:'Define la tarifa antes de enviar a despacho'})}
   if(b.status==='transferred'){await client.query('COMMIT');return res.json({status:'transferred',id:b.dispatch_trip_id})}
   if(b.status!=='received'){await client.query('ROLLBACK');return res.status(409).json({error:'Not transferable'})}
   const localDate=b.pickup_local_date instanceof Date?b.pickup_local_date.toISOString().slice(0,10):String(b.pickup_local_date).slice(0,10);
   const localTime=String(b.pickup_local_time).slice(0,8);
   const dt=bostonPickupTime(localDate,localTime);
   const surname=b.passenger_name.trim().split(/\s+/).slice(-1)[0];
   const inserted=await client.query(`INSERT INTO dispatch_trips
    (booking_reference,passenger_surname,passenger_phone,pickup_address,destination_address,pickup_at,fare_cents,requested_vehicle_tier,status,arrival_sms_consent_phone,arrival_sms_consented_at,driver_operational_details,stops)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9,CASE WHEN $9::text IS NULL THEN NULL ELSE $10::timestamptz END,$11::jsonb,$12::text[])
    ON CONFLICT(booking_reference) WHERE booking_reference IS NOT NULL DO NOTHING RETURNING id,status`,
    [ref,surname,b.passenger_phone,b.pickup_address,b.destination_address,dt.toISOString(),b.fare_cents,b.service_tier,consentFor(b.passenger_phone,b.arrival_sms_consent_phone),b.created_at,JSON.stringify(operationalDetails(b.driver_operational_details)),tripStops(b.stops)]);
   const trip=inserted.rowCount?inserted.rows[0]:(await client.query('SELECT id,status FROM dispatch_trips WHERE booking_reference=$1',[ref])).rows[0];
   if(!trip)throw Error('Transfer unresolved');
   if(inserted.rowCount)await client.query(`INSERT INTO dispatch_trip_audit(trip_id,actor_role,actor_id,action)
    VALUES($1,'admin',$2,'created_from_booking')`,[trip.id,String(req.session.userId)]);
   await client.query(`UPDATE booking_requests SET status='transferred',dispatch_trip_id=$2,transferred_at=NOW(),updated_at=NOW()
    WHERE reference=$1`,[ref,trip.id]);
   await client.query('COMMIT');
   res.json({status:'transferred',id:trip.id});
  }catch(e){await client.query('ROLLBACK').catch(()=>{});next(e)}finally{client.release()}
 });
 return r;
}
module.exports={router};
