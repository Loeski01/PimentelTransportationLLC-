'use strict';

const {vehicleLabel}=require('../booking/vehicle-source');
const {validReturnSchedule}=require('./pricing');

async function persistRoundTripRequest({db, booking}) {
  const {reference, name, email, phone, passengers, from, to, date, time,
    returnDate, returnTime, tier, fareCents, extrasCents, tipCents, sourceVehicle, paymentPreference = "coordinate", paymentSession}=booking;
  const validText=(value,max)=>typeof value==='string' && value.trim().length>0 && value.length<=max;
  if ((sourceVehicle != null && !vehicleLabel(sourceVehicle)) || typeof reference!=='string' || !/^PT-[A-Z0-9-]{4,64}$/.test(reference) ||
      !validText(name,100) || !validText(phone,40) || !validText(email,254) ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !validText(from,200) || !validText(to,200) ||
      (passengers!=null && !validText(passengers,20)) ||
      !['luxury','comfort'].includes(tier) ||
      !validReturnSchedule(date,time,returnDate,returnTime) ||
      ![fareCents,extrasCents,tipCents].every(value=>Number.isSafeInteger(value) && value>=0) ||
      extrasCents>fareCents || !['later','coordinate','now'].includes(paymentPreference) ||
      (paymentPreference==='now' ? typeof paymentSession!=='string'||!/^cs_(test|live)_[a-zA-Z0-9]+$/.test(paymentSession) : paymentSession!=null)) {
    throw new RangeError('Invalid round-trip request');
  }
  const outbound=JSON.stringify({from,to,date,time});
  const inbound=JSON.stringify({date:returnDate,time:returnTime});
  const result=await db.query(`INSERT INTO pt_customer_bookings
    (reference,customer_name,customer_email,customer_phone,passengers,trip_type,tier,
     outbound,return_leg,fare_cents,extras_cents,tip_cents,source_vehicle,payment_preference,payment_session)
    VALUES ($1,$2,$3,$4,$5,'round_trip',$6,$7::jsonb,$8::jsonb,$9,$10,$11,$12,$13,$14)
    ON CONFLICT (reference) DO NOTHING RETURNING reference,status`,
  [reference,name,email,phone,passengers??null,tier,outbound,inbound,fareCents,extrasCents,tipCents,sourceVehicle??null,paymentPreference,paymentSession??null]);
  if (result.rows[0] || !paymentSession) return result.rows[0] ?? null;
  const existing=await db.query('SELECT reference,status FROM pt_customer_bookings WHERE reference=$1 AND payment_session=$2',
    [reference,paymentSession]);
  return existing.rows[0] ?? null;
}

module.exports={persistRoundTripRequest};
