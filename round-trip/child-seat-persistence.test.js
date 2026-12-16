'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {persistRoundTripRequest}=require('./persist-request');
const booking={reference:'PT-TEST-1234',name:'Example',email:'guest@example.test',phone:'5550100',
 from:'Boston',to:'Cambridge',date:'2027-01-15',time:'10:00',returnDate:'2027-01-15',returnTime:'12:00',tier:'luxury',passengers:'3',
 fareCents:20000,extrasCents:0,tipCents:0};
test('seat preparation details stored with the selected leg and no schema change',async()=>{
 const db={query:async(_sql,params)=>{
  assert.equal(JSON.parse(params[6]).seatNotes,undefined);
  assert.match(JSON.parse(params[7]).seatNotes,/Rear-facing.*Booster/s);
  assert.equal(params[8],20000);
  return {rows:[{reference:booking.reference,status:'pending'}]};
 }};
 assert.equal((await persistRoundTripRequest({db,booking:{...booking,seatLegs:{inbound:'Rear-facing\nBooster'}}})).status,'pending');
 await assert.rejects(persistRoundTripRequest({db,booking:{...booking,seatLegs:{inbound:'a'.repeat(1201)}}}),RangeError);
});
