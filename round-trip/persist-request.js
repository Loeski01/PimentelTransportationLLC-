'use strict';

const {tripStops}=require('../dispatch/trip-stops');
const {operationalDetails}=require('../booking/driver-operational-details');
const {vehicleLabel}=require('../booking/vehicle-source');
const {validReturnSchedule}=require('./pricing');
const {webArrivalConsent}=require('../dispatch/arrival-sms');

async function persistRoundTripRequest({db, booking}) {
  const {reference, name, email, phone, passengers, from, to, date, time,
    returnDate, returnTime, tier, fareCents, extrasCents, tipCents, sourceVehicle, stripePaid, seatLegs, driverLegs, payment=null, arrivalSmsConsentVersion}=booking;
  const validText=(value,max)=>typeof value==='string' && value.trim().length>0 && value.length<=max;
  if ((payment!==null && !['later','coordinate'].includes(payment)) || (sourceVehicle != null && !vehicleLabel(sourceVehicle)) || typeof reference!=='string' || !/^PT-[A-Z0-9-]{4,64}$/.test(reference) ||
      !validText(name,100) || !validText(phone,40) || !validText(email,254) ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !validText(from,200) || !validText(to,200) ||
      (passengers!=null && !validText(passengers,20)) ||
      !['luxury','comfort','cadillac','sedan'].includes(tier) ||
      !validReturnSchedule(date,time,returnDate,returnTime) ||
      ![fareCents,extrasCents,tipCents].every(value=>Number.isSafeInteger(value) && value>=0) ||
      extrasCents>fareCents) {
    throw new RangeError('Invalid round-trip request');
  }
  if(seatLegs!==undefined && (!seatLegs || typeof seatLegs!=='object' ||
      ![seatLegs.outbound,seatLegs.inbound].some(value=>typeof value==='string'&&value.trim()) ||
      [seatLegs.outbound,seatLegs.inbound].some(value=>value!==undefined&&!validText(value,1200))))
    throw new RangeError('Invalid round-trip seat notes');
  const stops=tripStops(booking.stops);
  const returnStops=booking.returnStops===undefined?[...stops].reverse():tripStops(booking.returnStops);
  const outboundDetails=operationalDetails(driverLegs?.outbound);
  const inboundDetails=operationalDetails(driverLegs?.inbound);
  const outbound=JSON.stringify({from,to,date,time,...(stops.length?{stops}:{}),...(outboundDetails?{driverDetails:outboundDetails}:{}),...(seatLegs?.outbound?{seatNotes:seatLegs.outbound}:{}),...(stripePaid===true?{payment:"stripe_paid"}:{})});
  const inbound=JSON.stringify({date:returnDate,time:returnTime,...(returnStops.length?{stops:returnStops}:{}),...(inboundDetails?{driverDetails:inboundDetails}:{}),...(seatLegs?.inbound?{seatNotes:seatLegs.inbound}:{})});
  const result=await db.query(`INSERT INTO pt_customer_bookings
    (reference,customer_name,customer_email,customer_phone,passengers,trip_type,tier,
     outbound,return_leg,fare_cents,extras_cents,tip_cents,source_vehicle,payment_preference,arrival_sms_consent_phone)
    VALUES ($1,$2,$3,$4,$5,'round_trip',$6,$7::jsonb,$8::jsonb,$9,$10,$11,$12,$13,$14)
    ON CONFLICT (reference) DO UPDATE SET reference=EXCLUDED.reference
    WHERE EXCLUDED.outbound->>'payment'='stripe_paid'
      AND pt_customer_bookings.outbound=EXCLUDED.outbound
      AND pt_customer_bookings.return_leg=EXCLUDED.return_leg
      AND pt_customer_bookings.customer_email=EXCLUDED.customer_email
      AND pt_customer_bookings.customer_name=EXCLUDED.customer_name
      AND pt_customer_bookings.customer_phone=EXCLUDED.customer_phone
      AND pt_customer_bookings.arrival_sms_consent_phone IS NOT DISTINCT FROM EXCLUDED.arrival_sms_consent_phone
      AND pt_customer_bookings.passengers IS NOT DISTINCT FROM EXCLUDED.passengers
      AND pt_customer_bookings.tier=EXCLUDED.tier
      AND pt_customer_bookings.fare_cents=EXCLUDED.fare_cents
      AND pt_customer_bookings.extras_cents=EXCLUDED.extras_cents
      AND pt_customer_bookings.tip_cents=EXCLUDED.tip_cents
      AND pt_customer_bookings.source_vehicle IS NOT DISTINCT FROM EXCLUDED.source_vehicle
      AND pt_customer_bookings.payment_preference IS NOT DISTINCT FROM EXCLUDED.payment_preference
    RETURNING reference,status`,
  [reference,name,email,phone,passengers??null,tier,outbound,inbound,fareCents,extrasCents,tipCents,sourceVehicle??null,stripePaid===true?null:payment,webArrivalConsent(arrivalSmsConsentVersion,phone)]);
  return result.rows[0] ?? null;
}

module.exports={persistRoundTripRequest};
