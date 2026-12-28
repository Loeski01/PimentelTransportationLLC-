// Isolated dispatch router. NOT mounted in the production payments server.
// Requires express and a configured PostgreSQL 'db' adapter (node-postgres Pool).
// Admin authentication is intentionally NOT implemented here: routes must be
// mounted only after verified admin session middleware is installed.
const express = require('express');
const {tripStops}=require('./trip-stops');
const {operationalDetails}=require('../booking/driver-operational-details');
const { randomUUID } = require('node:crypto');
const { bostonPickupTime } = require('./boston-pickup-time');
const { normalizeUsPhone } = require('./arrival-sms');
const { pickupWaitMinutesSql } = require('./no-show-policy');
const { createAdminFarePreview, FareInputError, parseFareCents } = require('./admin-fare-preview');
const editableTripStatuses = ['pending', 'approved', 'assigned', 'accepted'];
const validRequestedTier=tier=>['luxury','comfort','cadillac','sedan'].includes(tier);
const validTripText = text => typeof text === 'string' && text.trim().length > 0 && text.trim().length <= 250;
const validTripPhone = phone => !phone || /^\+[1-9][0-9]{7,14}$/.test(phone);
function createDispatchRouter({db, requireAdmin, requireDriver, sendArrivalSms, liveGps, previewFare=createAdminFarePreview()}) {
  if (!db || !requireAdmin || !requireDriver) throw new Error('Missing dispatch security dependencies');
  const router = express.Router();
  router.get('/website-promotion',async(req,res,next)=>{
    try {
      const {rows}=await db.query('SELECT enabled FROM website_promotion WHERE singleton');
      const enabled=rows[0]?.enabled ?? (process.env.BOOKING_INTAKE_PRODUCTION_ENABLED==='true');
      res.set('Cache-Control','no-store').json({enabled});
    } catch(e){next(e)}
  });
  router.post('/admin/website-promotion',requireAdmin,async(req,res,next)=>{
    const enabled=req.body?.enabled;
    if(typeof enabled!=='boolean')return res.sendStatus(400);
    try {
      await db.query('INSERT INTO website_promotion(singleton,enabled) VALUES(TRUE,$1) ON CONFLICT(singleton) DO UPDATE SET enabled=EXCLUDED.enabled',[enabled]);
      res.set('Cache-Control','no-store').json({enabled});
    } catch(e){next(e)}
  });
  // A trip update and its audit record must commit together.
  async function updateAndAudit(sql,params,actorRole,actorId,action,beforeUpdate,afterUpdate){
    const client=await db.connect();
    try {
      await client.query('BEGIN');
      if(beforeUpdate)await beforeUpdate(client);
      const q=await client.query(sql,params);
      if(q.rowCount)await client.query('INSERT INTO dispatch_trip_audit(trip_id,actor_role,actor_id,action) VALUES($1,$2,$3,$4)',[q.rows[0].id,actorRole,String(actorId),action]);
      if(q.rowCount&&afterUpdate)await afterUpdate(client);
      await client.query('COMMIT');
      return q;
    }catch(e){await client.query('ROLLBACK');throw e}
    finally{client.release()}
  }
  // Admin-only queue; fare data is deliberately never exposed in driver endpoints.
  router.get('/admin/trips',requireAdmin,async(req,res,next)=>{
    try {
      const q=await db.query("SELECT id,passenger_surname,passenger_phone,pickup_address,destination_address,pickup_at,on_my_way_at,arrived_at,fare_cents,fare_cents AS admin_total_cents,(booking_reference IS NULL) AS admin_fare_editable,requested_vehicle_tier,driver_id,status,manual_service_type,manual_group,manual_duration_minutes,stops,driver_operational_details,(arrival_sms_consented_at IS NOT NULL AND COALESCE(arrival_sms_consent_phone=passenger_phone,FALSE)) AS arrival_sms_opt_in,updated_at::text AS edit_version,(status='rejected' AND driver_id IS NOT NULL AND (SELECT a.actor_role='driver' AND a.action='driver:rejected' AND a.actor_id=dispatch_trips.driver_id::text FROM dispatch_trip_audit AS a WHERE a.trip_id=dispatch_trips.id ORDER BY a.id DESC LIMIT 1) IS TRUE) AS can_return_decline_to_dispatch FROM dispatch_trips ORDER BY pickup_at DESC LIMIT 100");
      res.json(q.rows);
    } catch(e){next(e)}
  });
  // Administrator-only completed-trip cleanup; disabled until backup restoration is verified.
  router.get('/admin/trips/completed-cleanup-preview',requireAdmin,async(req,res,next)=>{
    try{
      const q=await db.query("SELECT id FROM dispatch_trips WHERE status='completed'"+(process.env.APPROVAL_PAYMENT_ENABLED==='true'?" AND NOT EXISTS(SELECT 1 FROM pt_booking_payment_dispatch_legs l WHERE l.trip_id=dispatch_trips.id)":"")+" ORDER BY id");
      res.set('Cache-Control','no-store').json({count:q.rowCount,ids:q.rows.map(r=>String(r.id)),enabled:process.env.DISPATCH_COMPLETED_DELETE_ENABLED==='yes'});
    }catch(e){next(e)}
  });
  router.post('/admin/trips/completed-cleanup',requireAdmin,async(req,res,next)=>{
    if(process.env.DISPATCH_COMPLETED_DELETE_ENABLED!=='yes')return res.status(403).json({error:'Cleanup disabled until verified backup restore'});
    const ids=req.body?.ids;
    if(!Array.isArray(ids)||!ids.length||ids.length>10000||ids.some(x=>typeof x!=='string'||!/^[1-9][0-9]*$/.test(x))||new Set(ids).size!==ids.length)return res.status(400).json({error:'Invalid completed trip selection'});
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      await client.query("SELECT pg_advisory_xact_lock(76340211)");
      const q=await client.query("SELECT id FROM dispatch_trips WHERE status='completed'"+(process.env.APPROVAL_PAYMENT_ENABLED==='true'?" AND NOT EXISTS(SELECT 1 FROM pt_booking_payment_dispatch_legs l WHERE l.trip_id=dispatch_trips.id)":"")+" ORDER BY id FOR UPDATE");
      const actual=q.rows.map(r=>String(r.id));
      if(actual.length!==ids.length||actual.some((id,i)=>id!==ids[i])){await client.query('ROLLBACK');return res.status(409).json({error:'Completed trips changed; refresh and confirm again'});}
      await client.query('DELETE FROM dispatch_admin_notifications WHERE trip_id=ANY($1::bigint[])',[ids]);
      await client.query('DELETE FROM dispatch_trip_audit WHERE trip_id=ANY($1::bigint[])',[ids]);
      const deleted=await client.query("DELETE FROM dispatch_trips WHERE status='completed' AND id=ANY($1::bigint[])",[ids]);
      if(deleted.rowCount!==ids.length)throw Error('Cleanup count mismatch');
      await client.query('COMMIT');
      res.set('Cache-Control','no-store').json({deletedTrips:deleted.rowCount});
    }catch(e){await client.query('ROLLBACK').catch(()=>{});next(e)}
    finally{client.release()}
  });
  // Admin-only driver enrollment; only a salted hash of the four-digit PIN is stored.
  router.post('/admin/drivers',requireAdmin,async(req,res,next)=>{
    try {
      const {displayName,pin}=req.body||{};
      if(typeof displayName!=='string'||!displayName.trim()||displayName.trim().length>100||typeof pin!=='string'||!/^[0-9]{4}$/.test(pin))
        return res.status(400).json({error:'Driver name and four-digit PIN required'});
      const {hashPin}=require('./auth-utils');
      const q=await db.query('INSERT INTO dispatch_drivers(display_name,pin_hash) VALUES($1,$2) RETURNING id,display_name,active',[displayName.trim(),hashPin(pin)]);
      res.status(201).json(q.rows[0]);
    }catch(e){next(e)}
  });
  router.patch('/admin/drivers/:id', requireAdmin, async (req, res, next) => {
    const { id } = req.params;
    if (!/^[1-9][0-9]*$/.test(id) || !Number.isSafeInteger(Number(id))) {
      return res.status(400).json({ error: 'Invalid driver ID' });
    }

    const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
    if (!displayName || displayName.length > 100 || displayName.includes('\0')) {
      return res.status(400).json({ error: 'Invalid driver name' });
    }

    try {
      const result = await db.query(
        'UPDATE dispatch_drivers SET display_name=$1 WHERE id=$2 RETURNING id,display_name,active',
        [displayName, id]
      );
      if (!result.rowCount) return res.status(404).json({ error: 'Driver not found' });
      res.json(result.rows[0]);
    } catch (error) {
      next(error);
    }
  });
  // Disable a driver without deleting trip or audit history.
  router.post('/admin/drivers/:id/deactivate',requireAdmin,async(req,res,next)=>{
    try {
      if(!/^[1-9][0-9]*$/.test(req.params.id))return res.status(400).json({error:'Invalid driver ID'});
      const client=await db.connect();
      let q;
      try{
        await client.query('BEGIN');
        // Prevent an in-progress trip becoming inaccessible when its driver is disabled.
        const activeTrip=await client.query("SELECT id FROM dispatch_trips WHERE driver_id=$1 AND status='started' LIMIT 1 FOR UPDATE",[req.params.id]);
        if(activeTrip.rowCount){await client.query('ROLLBACK');return res.status(409).json({error:'Driver has an in-progress trip; complete it before deactivation'});}
        q=await client.query('UPDATE dispatch_drivers SET active=FALSE WHERE id=$1 AND active=TRUE RETURNING id,display_name,active',[req.params.id]);
        if(q.rowCount){
          // Unstarted assignments return to the administrator queue for reassignment.
          const affected=await client.query("UPDATE dispatch_trips SET status='approved',driver_id=NULL,on_my_way_at=NULL,arrived_at=NULL,updated_at=NOW() WHERE driver_id=$1 AND status IN ('assigned','accepted') RETURNING id",[req.params.id]);
          for(const trip of affected.rows)await client.query('INSERT INTO dispatch_trip_audit(trip_id,actor_role,actor_id,action) VALUES($1,$2,$3,$4)',[trip.id,'admin',String(req.session?.userId||'admin'),'driver_deactivated_unassigned']);
        }
        await client.query('COMMIT');
      }catch(e){await client.query('ROLLBACK');throw e}finally{client.release()}
      if(!q.rowCount)return res.status(404).json({error:'Active driver not found'});
      res.json(q.rows[0]);
    }catch(e){next(e)}
  });
  // Restore an existing driver without changing their PIN or prior trip history.
  router.post('/admin/drivers/:id/activate',requireAdmin,async(req,res,next)=>{
    try {
      if(!/^[1-9][0-9]*$/.test(req.params.id))return res.status(400).json({error:'Invalid driver ID'});
      const q=await db.query('UPDATE dispatch_drivers SET active=TRUE WHERE id=$1 AND active=FALSE RETURNING id,display_name,active',[req.params.id]);
      if(q.rowCount)return res.set('Cache-Control','no-store').json(q.rows[0]);
      const existing=await db.query('SELECT id,display_name,active FROM dispatch_drivers WHERE id=$1',[req.params.id]);
      if(!existing.rowCount)return res.status(404).json({error:'Driver not found'});
      return res.status(409).json({error:'Driver is already active'});
    }catch(e){next(e)}
  });
  router.get('/admin/drivers',requireAdmin,async(req,res,next)=>{
    try {
      const q=await db.query("SELECT id,display_name,active FROM dispatch_drivers ORDER BY display_name");
      res.json(q.rows); // Never expose driver PIN hashes.
    } catch(e){next(e)}
  });
  router.post('/admin/fare-preview',requireAdmin,async(req,res)=>{
    res.set('Cache-Control','no-store');
    try{return res.json(await previewFare(req.body));}
    catch(error){
      if(error instanceof FareInputError)return res.status(422).json({error:error.message});
      return res.status(503).json({error:'La cotización web no está disponible. Puedes escribir la tarifa manualmente.'});
    }
  });
  router.post('/admin/trips',requireAdmin,async(req,res,next)=>{
    const body=req.body||{};
    const {passengerSurname,pickupAddress,destinationAddress,passengerPhone}=body;
    const serviceType=body.serviceType??'transfer';
    const phone=typeof passengerPhone==='string'?passengerPhone.trim():'';
    const bad=message=>res.status(400).json({error:message});
    let notes,returnNotes;
    try{
      notes=operationalDetails(body.driverDetails);
      returnNotes=operationalDetails(body.returnDriverDetails);
    }catch{return bad('Revisa el número de vuelo y las sillas de cada trayecto.');}
    let stops,returnStops;
    try{
      stops=tripStops(body.stops);
      returnStops=body.returnStops===undefined?[...stops].reverse():tripStops(body.returnStops);
    }catch{return bad('Revisa las paradas: hasta cinco direcciones completas por trayecto.');}
    const requestedTier=body.requestedVehicleTier??null;
    if(requestedTier!==null&&!validRequestedTier(requestedTier))return bad('Elige una categoría válida.');
    const fare=body.fareCents??null;
    if(fare!==null&&!parseFareCents(fare))return bad('Escribe una tarifa válida en dólares y centavos.');
    if(!['transfer','round_trip','hourly'].includes(serviceType))return bad('Elige un tipo de servicio válido.');
    const smsOptIn=body.arrivalSmsOptIn;
    if(smsOptIn!==undefined&&typeof smsOptIn!=='boolean'||smsOptIn===true&&!normalizeUsPhone(phone))return bad('Confirma el consentimiento solo para un número válido de Estados Unidos.');
    if(!validTripPhone(phone))return bad('Escribe el teléfono en formato internacional, por ejemplo +16175550123.');
    if(![passengerSurname,pickupAddress].every(validTripText))
      return bad('Completa el nombre del pasajero y la dirección de recogida.');
    const noDestination=destinationAddress==null||
      (typeof destinationAddress==='string'&&!destinationAddress.trim());
    if(!(serviceType==='hourly'&&noDestination)&&!validTripText(destinationAddress))
      return bad(serviceType==='hourly'?'Revisa la dirección final prevista.':'Completa la dirección de destino.');
    const boston=value=>{
      if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))throw RangeError();
      return bostonPickupTime(...value.split('T')).toISOString();
    };
    let pickup;
    try{
      // Keep legacy one-way clients compatible. New forms explicitly send Boston local time.
      pickup=serviceType==='transfer'&&body.pickupLocal===undefined
        ?new Date(typeof body.pickupAt==='string'?body.pickupAt:NaN).toISOString()
        :boston(body.pickupLocal);
    }catch{return bad('Indica una fecha y hora de recogida válida en Boston.');}
    const legs=[{from:pickupAddress.trim(),to:noDestination?pickupAddress.trim():destinationAddress.trim(),at:pickup,type:null,minutes:null}];
    let group=null;
    if(serviceType==='round_trip'){
      let returned;
      try{returned=boston(body.returnLocal);}catch{return bad('Indica la fecha y hora de regreso en Boston.');}
      if(returned<=pickup)return bad('La hora de regreso debe ser posterior a la ida.');
      const from=body.returnPickupAddress, to=body.returnDestinationAddress;
      if((from!=null&&from!==''&&!validTripText(from))||(to!=null&&to!==''&&!validTripText(to)))
        return bad('Revisa las direcciones de regreso.');
      group=randomUUID();
      legs[0].type='round_outbound';
      legs.push({from:from?.trim()||legs[0].to,to:to?.trim()||legs[0].from,at:returned,type:'round_return',minutes:null});
    }else if(serviceType==='hourly'){
      const minutes=body.durationMinutes;
      if(!Number.isSafeInteger(minutes)||minutes<30||minutes>1440)
        return bad('Indica una duración de entre 30 minutos y 24 horas.');
      legs[0].type='hourly';
      legs[0].minutes=minutes;
    }
    let client;
    try{
      client=await db.connect();
      await client.query('BEGIN');
      const trips=[];
      for(const [index,leg] of legs.entries()){
        const {rows:[trip]}=await client.query(`INSERT INTO dispatch_trips
          (passenger_surname,pickup_address,destination_address,pickup_at,passenger_phone,manual_service_type,manual_group,manual_duration_minutes,fare_cents,status,arrival_sms_consent_phone,arrival_sms_consented_at,driver_operational_details,stops,requested_vehicle_tier)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending',$10,CASE WHEN $10::text IS NULL THEN NULL ELSE NOW() END,$11::jsonb,$12::text[],$13::text) RETURNING id,status`,
          [passengerSurname.trim(),leg.from,leg.to,leg.at,phone||null,leg.type,group,leg.minutes,index===0?fare:null,smsOptIn===true?normalizeUsPhone(phone):null,JSON.stringify(index===0?notes:returnNotes),index===0?stops:returnStops,requestedTier]);
        await client.query('INSERT INTO dispatch_trip_audit(trip_id,actor_role,actor_id,action) VALUES($1,$2,$3,$4)',
          [trip.id,'admin',String(req.session?.userId||'admin'),'created']);
        trips.push(trip);
      }
      await client.query('COMMIT');
      res.status(201).json({...trips[0],trips});
    }catch(e){if(client)await client.query('ROLLBACK').catch(()=>{});next(e);}
    finally{client?.release();}
  });
  // Admin can cancel a trip that has not yet started; assigned drivers lose access immediately.
  router.patch('/admin/trips/:id', requireAdmin, async (req, res, next) => {
    const { passengerSurname, passengerPhone, pickupAddress, destinationAddress, pickupLocal, version, arrivalSmsOptIn, driverDetails, stops: rawStops, fareEdit } = req.body || {};
    const id = req.params.id;
    if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n ||
        typeof version !== 'string' || !version || version.length > 64 ||
        ![passengerSurname, pickupAddress, destinationAddress].every(validTripText) ||
        typeof passengerPhone !== 'string' || !validTripPhone(passengerPhone.trim()) ||
        (arrivalSmsOptIn!==undefined&&typeof arrivalSmsOptIn!=='boolean') ||
        (arrivalSmsOptIn===true&&!normalizeUsPhone(passengerPhone))) {
      return res.status(400).json({error:'Invalid trip fields'});
    }

    // No amount may change implicitly; the administrator must choose a quote or manual amount.
    if(fareEdit!==undefined&&(!fareEdit||!['manual','quote'].includes(fareEdit.mode)||
        !parseFareCents(fareEdit.cents)||(fareEdit.tier!==undefined&&!validRequestedTier(fareEdit.tier))||typeof fareEdit.targetId!=='string'||
        !/^[1-9]\d{0,18}$/.test(fareEdit.targetId)||typeof fareEdit.targetVersion!=='string'||
        !fareEdit.targetVersion||fareEdit.targetVersion.length>64||
        (fareEdit.otherVersion!==undefined&&(typeof fareEdit.otherVersion!=='string'||!fareEdit.otherVersion||fareEdit.otherVersion.length>64))))
      return res.status(400).json({error:'Invalid fare edit'});

    let notes;
    try{notes=operationalDetails(driverDetails);}catch{return res.status(400).json({error:'Invalid driver operational details'});}
    let stops=null;
    try{if(rawStops!==undefined)stops=tripStops(rawStops);}
    catch{return res.status(400).json({error:'Invalid trip stops'});}
    let pickupAt = null;
    if (pickupLocal !== undefined) {
      const parts = typeof pickupLocal === 'string' && /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(pickupLocal);
      if (!parts) return res.status(400).json({error:'Invalid Boston pickup time'});
      try {
        pickupAt = bostonPickupTime(parts[1], parts[2]).toISOString();
      } catch (error) {
        if (!(error instanceof RangeError)) return next(error);
        return res.status(400).json({error:'Invalid or ambiguous Boston pickup time'});
      }
    }

    let changedFare=null;
    const fareError=message=>Object.assign(Error(message),{code:'FARE_EDIT_CONFLICT'});
    try {
      const q = await updateAndAudit(
        `UPDATE dispatch_trips
         SET passenger_surname=$1, passenger_phone=$2, pickup_address=$3,
             destination_address=$4, pickup_at=COALESCE($5::timestamptz, pickup_at), updated_at=NOW(),
             arrival_sms_consent_phone=CASE WHEN $9::boolean IS TRUE THEN $2 WHEN $9 IS FALSE OR passenger_phone IS DISTINCT FROM $2 THEN NULL ELSE arrival_sms_consent_phone END,
             arrival_sms_consented_at=CASE WHEN $9::boolean IS TRUE THEN CASE WHEN arrival_sms_consent_phone=$2 THEN COALESCE(arrival_sms_consented_at,NOW()) ELSE NOW() END WHEN $9 IS FALSE OR passenger_phone IS DISTINCT FROM $2 THEN NULL ELSE arrival_sms_consented_at END,
             driver_operational_details=CASE WHEN $10::boolean THEN $11::jsonb ELSE driver_operational_details END,
             stops=COALESCE($12::text[],stops),
             fare_cents=CASE WHEN $13::boolean THEN $14::integer ELSE fare_cents END,
             requested_vehicle_tier=COALESCE($15::text,requested_vehicle_tier)
         WHERE id=$6 AND status=ANY($7::text[]) AND arrived_at IS NULL AND updated_at::text=$8
         RETURNING id`,
        [passengerSurname.trim(), passengerPhone.trim() || null, pickupAddress.trim(),
         destinationAddress.trim(), pickupAt, id, editableTripStatuses, version, arrivalSmsOptIn??null, driverDetails!==undefined, JSON.stringify(notes), stops, Boolean(fareEdit&&fareEdit.targetId===id), fareEdit?.cents??null, fareEdit?.tier??null],
        'admin', req.session?.userId || 'admin', 'edited',
        (pickupAt||fareEdit) ? async client => {
          // Lock both legs in stable order; a round trip stores its total only on the outbound leg.
          const {rows}=await client.query(
            `SELECT id,manual_service_type,manual_group,pickup_at,status,arrived_at,booking_reference,
              fare_cents,updated_at::text AS edit_version FROM dispatch_trips
              WHERE id=$1 OR manual_group=(SELECT manual_group FROM dispatch_trips WHERE id=$1)
              ORDER BY id FOR UPDATE`,[id]);
          const current=rows.find(trip=>String(trip.id)===id);
          if(!current)return;
          const sibling=rows.find(trip=>String(trip.id)!==id);
          if(pickupAt&&sibling){
            const delta=Date.parse(pickupAt)-new Date(sibling.pickup_at).getTime();
            if((current.manual_service_type==='round_outbound'&&delta>=0)||
               (current.manual_service_type==='round_return'&&delta<=0)){
              const error=Error('La vuelta debe programarse después de la ida.');
              error.code='ROUND_TRIP_ORDER';throw error;
            }
          }
          if(!fareEdit)return;
          if(!editableTripStatuses.includes(current.status)||current.arrived_at||current.edit_version!==version)
            throw fareError('El viaje cambió. Actualiza el panel.');
          // Website and Stripe bookings must retain the authorized amount.
          if(rows.some(trip=>trip.booking_reference!==null))
            throw fareError('La reserva está vinculada al website. Revisa el pago antes de modificar la tarifa.');
          const group=Boolean(current.manual_group);
          if(group&&(rows.length!==2||!rows.some(trip=>trip.manual_service_type==='round_outbound')||
              !rows.some(trip=>trip.manual_service_type==='round_return')))
            throw fareError('No se pudo verificar la ida y el regreso.');
          // A trip already underway cannot be repriced by editing its other leg.
          if(rows.some(trip=>!editableTripStatuses.includes(trip.status)||trip.arrived_at))
            throw fareError('Un trayecto ya comenzó. Revisa el total antes de cambiarlo.');
          const target=group?rows.find(trip=>trip.manual_service_type==='round_outbound'):current;
          if(String(target.id)!==fareEdit.targetId||target.edit_version!==fareEdit.targetVersion||
              (group&&sibling.edit_version!==fareEdit.otherVersion))
            throw fareError('La tarifa cambió. Actualiza el panel.');
          changedFare={id:target.id,previous:target.fare_cents,siblingId:sibling?.id};
        } : undefined,
        fareEdit ? async client => {
          if(!changedFare)throw fareError('No se pudo verificar la tarifa.');
          if(String(changedFare.id)!==id){
            const updated=await client.query('UPDATE dispatch_trips SET fare_cents=$2,requested_vehicle_tier=COALESCE($3::text,requested_vehicle_tier),updated_at=NOW() WHERE id=$1 RETURNING id',[changedFare.id,fareEdit.cents,fareEdit.tier??null]);
            if(!updated.rowCount)throw fareError('No se pudo actualizar el total.');
          }
          if(fareEdit.tier&&changedFare.siblingId&&String(changedFare.id)===id){
            // The two legs have one selected vehicle tariff; update them atomically.
            const paired=await client.query('UPDATE dispatch_trips SET requested_vehicle_tier=$2,updated_at=NOW() WHERE id=$1 RETURNING id',[changedFare.siblingId,fareEdit.tier]);
            if(!paired.rowCount)throw fareError('No se pudo conservar la categoría del regreso.');
          }
          await client.query('INSERT INTO dispatch_trip_audit(trip_id,actor_role,actor_id,action) VALUES($1,$2,$3,$4)',
            [changedFare.id,'admin',String(req.session?.userId||'admin'), 'fare:'+fareEdit.mode+':'+(changedFare.previous??'unset')+':'+fareEdit.cents]);
        } : undefined
      );
      if (!q.rowCount) return res.status(409).json({error:'Trip changed or can no longer be edited'});
      res.json(q.rows[0]);
    } catch (error) {
      if(['ROUND_TRIP_ORDER','FARE_EDIT_CONFLICT'].includes(error.code))return res.status(409).json({error:error.message});
      next(error);
    }
  });
  router.post('/admin/trips/:id/cancel',requireAdmin,async(req,res,next)=>{
    try {
      const q=await updateAndAudit("UPDATE dispatch_trips SET status='cancelled',updated_at=NOW() WHERE id=$1 AND status IN ('pending','approved','assigned','accepted') RETURNING id,status",[req.params.id], 'admin', req.session?.userId||'admin', 'cancelled');
      if(!q.rowCount)return res.status(409).json({error:'Trip cannot be cancelled in current state'});
      res.json(q.rows[0]);
    }catch(e){next(e)}
  });
  router.get('/admin/trips/:id/history',requireAdmin,async(req,res,next)=>{
    try {
      const q=await db.query('SELECT actor_role,actor_id,action,created_at FROM dispatch_trip_audit WHERE trip_id=$1 ORDER BY created_at DESC LIMIT 100',[req.params.id]);
      res.json(q.rows);
    }catch(e){next(e)}
  });
  router.post('/admin/trips/:id/approve', requireAdmin, async (req,res,next)=>{
    try {
      const q=await updateAndAudit("UPDATE dispatch_trips SET status='approved',updated_at=NOW() WHERE id=$1 AND status='pending' RETURNING id,status",[req.params.id], 'admin', req.session?.userId||'admin', 'approved');
      if(!q.rowCount) return res.status(409).json({error:'Trip not pending'});
      res.json(q.rows[0]);
    } catch(e){next(e)}
  });
  router.post('/admin/trips/:id/reject',requireAdmin,async(req,res,next)=>{
    try {
      const q=await updateAndAudit("UPDATE dispatch_trips SET status='rejected',updated_at=NOW() WHERE id=$1 AND status='pending' RETURNING id,status",[req.params.id], 'admin', req.session?.userId||'admin', 'rejected');
      if(!q.rowCount)return res.status(409).json({error:'Trip not pending'});
      res.json(q.rows[0]);
    }catch(e){next(e)}
  });
  router.post('/admin/trips/:id/return-decline-to-dispatch',requireAdmin,async(req,res,next)=>{
    try {
      const id=req.params.id, version=req.body?.version;
      if(!/^[1-9]\d{0,14}$/.test(id)||typeof version!=='string'||!version.trim()||version.length>80)
        return res.status(400).json({error:'Invalid trip or version'});
      const q=await updateAndAudit(`UPDATE dispatch_trips SET status='approved',driver_id=NULL,updated_at=NOW()
        WHERE id=$1 AND status='rejected' AND driver_id IS NOT NULL AND updated_at::text=$2
          AND (SELECT a.actor_role='driver' AND a.action='driver:rejected' AND a.actor_id=dispatch_trips.driver_id::text FROM dispatch_trip_audit AS a WHERE a.trip_id=dispatch_trips.id ORDER BY a.id DESC LIMIT 1) IS TRUE RETURNING id,status,driver_id`,
        [id,version], 'admin', req.session?.userId||'admin', 'returned_driver_decline_to_dispatch');
      if(!q.rowCount)return res.status(409).json({error:'Trip changed or was not declined by its driver'});
      res.json(q.rows[0]);
    }catch(e){next(e)}
  });
  router.post('/admin/trips/:id/assign',requireAdmin,async(req,res,next)=>{
    try {
      const {driverId}=req.body||{};
      if(!Number.isSafeInteger(driverId)||driverId<1) return res.status(400).json({error:'Invalid driver'});
      const q=await updateAndAudit("UPDATE dispatch_trips SET driver_id=$1,status='assigned',updated_at=NOW() WHERE id=$2 AND status='approved' AND EXISTS (SELECT 1 FROM dispatch_drivers WHERE id=$1 AND active=TRUE) RETURNING id,status,driver_id",[driverId,req.params.id], 'admin', req.session?.userId||'admin', 'assigned');
      if(!q.rowCount) return res.status(409).json({error:'Trip not assignable'});
      res.json(q.rows[0]);
    } catch(e){next(e)}
  });
  router.post('/admin/trips/:id/reassign',requireAdmin,async(req,res,next)=>{
    const {driverId,previousDriverId,version}=req.body||{};
    const id=req.params.id;
    if(!Number.isSafeInteger(driverId)||driverId<1||
       !Number.isSafeInteger(previousDriverId)||previousDriverId<1||driverId===previousDriverId||
       !/^[1-9]\d{0,18}$/.test(id)||BigInt(id)>9223372036854775807n||
       typeof version!=='string'||!version||version.length>64){
      return res.status(400).json({error:'Invalid trip, driver or version'});
    }
    try{
      const q=await updateAndAudit(
        `WITH replacement AS MATERIALIZED (
           SELECT id FROM dispatch_drivers WHERE id=$1 AND active=TRUE FOR SHARE
         )
         UPDATE dispatch_trips AS trip
         SET driver_id=replacement.id,status='assigned',updated_at=NOW()
         FROM replacement
         WHERE trip.id=$2 AND trip.driver_id=$4
           AND trip.status IN ('assigned','accepted') AND trip.on_my_way_at IS NULL AND trip.arrived_at IS NULL
           AND trip.updated_at::text=$3
         RETURNING trip.id,trip.status,trip.driver_id`,
        [driverId,id,version,previousDriverId], 'admin', req.session?.userId||'admin',
        `reassigned:${previousDriverId}:${driverId}`
      );
      if(!q.rowCount)return res.status(409).json({error:'Trip changed or replacement driver is unavailable'});
      res.json(q.rows[0]);
    }catch(e){next(e)}
  });
  router.get('/driver/trips',requireDriver,async(req,res,next)=>{
    try {
      const q=await db.query(`SELECT id,passenger_surname,passenger_phone,pickup_address,destination_address,pickup_at,on_my_way_at,arrived_at,status,manual_service_type,manual_duration_minutes,stops,driver_operational_details,
        (${pickupWaitMinutesSql}) AS no_show_wait_minutes,
        CASE WHEN arrived_at IS NULL THEN NULL ELSE LEAST((${pickupWaitMinutesSql})*60000,
          GREATEST(0, CEIL(EXTRACT(EPOCH FROM (arrived_at+(${pickupWaitMinutesSql})*INTERVAL '1 minute'-NOW()))*1000)))::int END AS no_show_remaining_ms
        FROM dispatch_trips WHERE driver_id=$1 AND status IN ('assigned','accepted','started','no_show') AND EXISTS (SELECT 1 FROM dispatch_drivers WHERE id=$1 AND active=TRUE) ORDER BY pickup_at`,[req.driver.id]);
      res.set('Cache-Control','no-store').json(q.rows.map(({driver_operational_details,...trip})=>{
        let driverDetails=null;
        try{driverDetails=operationalDetails(driver_operational_details);}catch{}
        return {...trip,driver_operational_details:driverDetails};
      })); // Intentionally NEVER return fare or payment data.
    } catch(e){next(e)}
  });
  // Record departure for pickup exactly once; transaction includes the administrator inbox.
  // Requires migration 003 on the isolated dispatch database before deployment.
  router.post('/driver/trips/:id/on-my-way',requireDriver,async(req,res,next)=>{
    try {
      const gps=liveGps?.prepareDeparture(req);
      const client=await db.connect();
      let q;
      try {
        await client.query('BEGIN');
        if(gps){
          // Serialize concurrent departures for this driver; one GPS share per active trip.
          await client.query('SELECT id FROM dispatch_drivers WHERE id=$1 AND active=TRUE FOR UPDATE',[req.driver.id]);
          const active=await client.query("SELECT id FROM dispatch_trips WHERE driver_id=$1 AND id<>$2 AND (status='started' OR (status='accepted' AND on_my_way_at IS NOT NULL)) LIMIT 1",[req.driver.id,req.params.id]);
          if(active.rows.length)throw Object.assign(Error('Termina el viaje activo antes de salir hacia otro.'),{code:'GPS_ACTIVE_TRIP'});
        }
        q=await client.query("UPDATE dispatch_trips SET on_my_way_at=NOW(),updated_at=NOW() WHERE id=$1 AND driver_id=$2 AND status='accepted' AND on_my_way_at IS NULL AND arrived_at IS NULL AND EXISTS (SELECT 1 FROM dispatch_drivers WHERE id=$2 AND active=TRUE) RETURNING id,on_my_way_at",[req.params.id,req.driver.id]);
        if(q.rowCount){
          await client.query('INSERT INTO dispatch_trip_audit(trip_id,actor_role,actor_id,action) VALUES($1,$2,$3,$4)',[q.rows[0].id,'driver',String(req.driver.id),'on_my_way']);
          await client.query("INSERT INTO dispatch_admin_notifications(trip_id,driver_id,event_type) VALUES($1,$2,'on_my_way')",[q.rows[0].id,req.driver.id]);
        }
        await client.query('COMMIT');
      }catch(e){await client.query('ROLLBACK');throw e}finally{client.release()}
      if(!q.rowCount)return res.status(409).json({error:'Departure already recorded or trip not eligible'});
      const share=gps?liveGps.departureCommitted(gps):null;
      res.json({...q.rows[0],...(share?{gpsShare:share}:{})});
    }catch(e){
      if(e.code==='GPS_DEPARTURE_REQUIRED')return res.status(422).json({error:e.message});
      if(e.code==='GPS_ACTIVE_TRIP')return res.status(409).json({error:e.message});
      next(e)
    }
  });
  router.post('/driver/trips/:id/arrive',requireDriver,async(req,res,next)=>{
    try {
      const client=await db.connect();
      let q, smsClaimed=false;
      try {
        await client.query('BEGIN');
        q=await client.query("UPDATE dispatch_trips SET arrived_at=NOW(),updated_at=NOW() WHERE id=$1 AND driver_id=$2 AND status='accepted' AND on_my_way_at IS NOT NULL AND arrived_at IS NULL AND EXISTS (SELECT 1 FROM dispatch_drivers WHERE id=$2 AND active=TRUE) RETURNING id,arrived_at,passenger_phone,arrival_sms_consent_phone,arrival_sms_consented_at",[req.params.id,req.driver.id]);
        if(q.rowCount){
          await client.query('INSERT INTO dispatch_trip_audit(trip_id,actor_role,actor_id,action) VALUES($1,$2,$3,$4)',[q.rows[0].id,'driver',String(req.driver.id),'arrived_at_pickup']);
          await client.query("INSERT INTO dispatch_admin_notifications(trip_id,driver_id,event_type) VALUES($1,$2,'arrived_at_pickup')",[q.rows[0].id,req.driver.id]);
          // Reserve the one-time SMS attempt atomically with arrival, preventing a lost attempt after commit.
          const {passenger_phone:phone,arrival_sms_consent_phone:consentPhone,arrival_sms_consented_at:consentAt}=q.rows[0];
          const recipient=normalizeUsPhone(phone);
          if(typeof sendArrivalSms==='function'&&consentAt&&recipient&&recipient===normalizeUsPhone(consentPhone)){const smsClaim=await client.query("INSERT INTO dispatch_arrival_sms(trip_id,status) VALUES($1,'sending') ON CONFLICT(trip_id) DO NOTHING RETURNING trip_id",[q.rows[0].id]);smsClaimed=smsClaim.rowCount===1;}
        }
        await client.query('COMMIT');
      }catch(e){await client.query('ROLLBACK');throw e}finally{client.release()}
      if(!q.rowCount)return res.status(409).json({error:'Arrival already recorded or trip not eligible'});
      // Arrival is already committed. A failed SMS must never undo the driver's arrival.
      // Claim once in PostgreSQL before calling Brevo: repeat button presses cannot resend.
      if(smsClaimed){
        const trip=q.rows[0];
        try{
          // Claim already committed with arrival; do not retry an uncertain send.
          try{
            const sent=await sendArrivalSms({phone:trip.passenger_phone,consentPhone:trip.arrival_sms_consent_phone});
            await db.query("UPDATE dispatch_arrival_sms SET status='accepted',message_id=$2,updated_at=NOW() WHERE trip_id=$1",[trip.id,sent.messageId]);
          }catch(error){
            await db.query("UPDATE dispatch_arrival_sms SET status='failed',updated_at=NOW() WHERE trip_id=$1",[trip.id]);
            console.error('Arrival SMS failed for trip',trip.id,error.message);
          }
        }catch(error){console.error('Arrival SMS tracking failed for trip',trip.id,error.message)}
      }
      res.json({id:q.rows[0].id,arrived_at:q.rows[0].arrived_at});
    }catch(e){next(e)}
  });
  // Admin-only SMS delivery status. "accepted" means Brevo accepted the request,
  // not that the recipient's handset confirmed delivery.
  router.get('/admin/arrival-sms',requireAdmin,async(req,res,next)=>{
    try{
      const q=await db.query("SELECT s.trip_id,s.status,s.updated_at,t.passenger_surname FROM dispatch_arrival_sms s JOIN dispatch_trips t ON t.id=s.trip_id ORDER BY s.updated_at DESC LIMIT 100");
      res.set('Cache-Control','no-store').json(q.rows);
    }catch(e){next(e)}
  });
  // Administrator-only inbox. Never exposed through driver endpoints.
  router.get('/admin/notifications',requireAdmin,async(req,res,next)=>{
    try {
      const bookingSources=[];
      if(process.env.BOOKING_INTAKE_PRODUCTION_ENABLED==='true'||process.env.BOOKING_INTAKE_STAGING_ENABLED==='true'){
        bookingSources.push('(SELECT reference,created_at FROM booking_requests ORDER BY id DESC LIMIT 100)');
      }
      if(process.env.ROUND_TRIP_PRODUCTION_ENABLED==='true'||process.env.BOOKING_INTAKE_STAGING_ENABLED==='true'){
        bookingSources.push('(SELECT reference,created_at FROM pt_customer_bookings ORDER BY id DESC LIMIT 100)');
      }
      const bookings=bookingSources.length?`
        UNION ALL
        SELECT 'booking:'||b.reference,NULL::bigint,NULL::text,'new_booking',MIN(b.created_at),
               NULL::timestamptz,NULL::text,NULL::text,b.reference
        FROM (${bookingSources.join(' UNION ALL ')}) b GROUP BY b.reference
      `:'';
      const q=await db.query(`
        SELECT notices.* FROM (
          SELECT notices.id::text,notices.trip_id,notices.driver_id,notices.event_type,
                 notices.created_at,notices.read_at,t.passenger_surname,d.display_name AS driver_name,
                 NULL::text AS reference
          FROM (
            SELECT n.id,n.trip_id,n.driver_id::text AS driver_id,n.event_type,n.created_at,n.read_at
            FROM dispatch_admin_notifications n
            UNION ALL
            SELECT -a.id,a.trip_id,a.actor_id,
                   CASE a.action WHEN 'driver:accepted' THEN 'driver_accepted'
                                 WHEN 'driver:rejected' THEN 'driver_rejected'
                                 WHEN 'driver:started' THEN 'trip_started'
                                 WHEN 'driver:no_show' THEN 'no_show' END,
                   a.created_at,NULL::timestamptz
            FROM dispatch_trip_audit a
            WHERE a.actor_role='driver'
              AND a.action IN ('driver:accepted','driver:rejected','driver:started','driver:no_show')
          ) notices
          JOIN dispatch_trips t ON t.id=notices.trip_id
          JOIN dispatch_drivers d ON d.id::text=notices.driver_id
          ${bookings}
        ) notices ORDER BY notices.created_at DESC,notices.id DESC LIMIT 100`);
      res.set('Cache-Control','no-store').json(q.rows);
    }catch(e){next(e)}
  });
  router.post('/driver/trips/:id/status',requireDriver,async(req,res,next)=>{
    try {
      const nextStatus={assigned:['accepted','rejected'],accepted:['started','no_show'],started:['completed']};
      const {status,confirmAtPickup}=req.body||{};
      // A no-show must be a deliberate assertion by the assigned driver at the pickup location.
      if(status==='no_show'&&confirmAtPickup!==true)return res.status(400).json({error:'Pickup arrival confirmation required'});
      if(!['accepted','rejected','started','completed','no_show'].includes(status)) return res.status(400).json({error:'Invalid status'});
      const allowedFrom=Object.keys(nextStatus).filter(k=>nextStatus[k].includes(status));
      let q;
      if(status==='rejected'){
        q=await updateAndAudit(`UPDATE dispatch_trips SET status='approved',driver_id=NULL,updated_at=NOW()
          WHERE id=$1 AND driver_id=$2 AND status='assigned'
            AND EXISTS (SELECT 1 FROM dispatch_drivers WHERE id=$2 AND active=TRUE) RETURNING id,status`,
          [req.params.id,req.driver.id], 'driver', req.driver.id, 'driver:rejected');
      }else if(status==='completed'){
        const client=await db.connect();
        try {
          await client.query('BEGIN');
          q=await client.query("UPDATE dispatch_trips SET status='completed',updated_at=NOW() WHERE id=$1 AND driver_id=$2 AND status='started' AND on_my_way_at IS NOT NULL AND arrived_at IS NOT NULL AND EXISTS (SELECT 1 FROM dispatch_drivers WHERE id=$2 AND active=TRUE) RETURNING id,status",[req.params.id,req.driver.id]);
          if(q.rowCount){
            await client.query('INSERT INTO dispatch_trip_audit(trip_id,actor_role,actor_id,action) VALUES($1,$2,$3,$4)',[q.rows[0].id,'driver',String(req.driver.id),'driver:completed']);
            await client.query("INSERT INTO dispatch_admin_notifications(trip_id,driver_id,event_type) VALUES($1,$2,'trip_completed')",[q.rows[0].id,req.driver.id]);
          }
          await client.query('COMMIT');
        }catch(e){await client.query('ROLLBACK');throw e}finally{client.release()}
      }else{
        q=await updateAndAudit(`UPDATE dispatch_trips SET status=$1,updated_at=NOW() WHERE id=$2 AND driver_id=$3 AND status=ANY($4::text[]) AND ($1 <> 'no_show' OR (arrived_at IS NOT NULL AND arrived_at <= NOW() - (${pickupWaitMinutesSql})*INTERVAL '1 minute')) AND ($1 <> 'started' OR (on_my_way_at IS NOT NULL AND arrived_at IS NOT NULL)) AND ($1 <> 'no_show' OR on_my_way_at IS NOT NULL) AND ($1 <> 'started' OR on_my_way_at <= arrived_at) AND EXISTS (SELECT 1 FROM dispatch_drivers WHERE id=$3 AND active=TRUE) RETURNING id,status`,[status,req.params.id,req.driver.id,allowedFrom], 'driver', req.driver.id, 'driver:'+status);
      }
      if(!q.rowCount) return res.status(404).json({error:'Trip not found or transition invalid'});
      res.json(q.rows[0]);
    } catch(e){next(e)}
  });
  return router;
}
module.exports={createDispatchRouter};
