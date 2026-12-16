'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {childSeatDetails}=require('./child-seats');
const seats=[
 {type:'Rear-facing',age:'10 months',weight:'20 lb'},
 {type:'Booster',age:'7 years',weight:'56 lb'}
];
const context={service:'transfer',tier:'luxury',passengers:'3'};
test('independent seat types cost $20 each; extra charges from clients are ignored',()=>{
 const r=childSeatDetails({seats,feeCents:1},{...context});
 assert.equal(r.feeCents,4000);
 assert.match(r.note,/Rear-facing.*Booster/s);
 assert.equal(childSeatDetails(undefined,context).feeCents,0);
 assert.equal(childSeatDetails({seats},{...context,service:'hourly'}).feeCents,4000);
});
test('round-trip notes and charges follow the chosen legs',()=>{
 const r=childSeatDetails({seats,legs:'return'},{...context,service:'round_trip'});
 assert.equal(r.feeCents,4000);
 assert.equal(r.outbound,undefined);
 assert.match(r.inbound,/Booster/);
 const both=childSeatDetails({seats,legs:'both'},{...context,service:'round_trip'});
 assert.equal(both.feeCents,8000);
 assert.equal(both.outbound,both.inbound);
});
test('mismatched counts, missing measurements and unknown types fail before booking',()=>{
 for(const req of [{seats:[]},{seats:[{...seats[0],weight:'unknown'}]},{seats:[{...seats[1],type:'other'}]}])
  assert.throws(()=>childSeatDetails(req,context),RangeError);
 assert.throws(()=>childSeatDetails({seats},{...context,passengers:'2'}),RangeError);
 assert.throws(()=>childSeatDetails({seats},{...context,passengers:'5',tier:'sedan'}),RangeError);
});
