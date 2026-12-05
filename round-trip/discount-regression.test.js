const test=require('node:test');
const assert=require('node:assert/strict');
const {roundTripTotals,validReturnSchedule}=require('./pricing');
test('10 percent discount excludes extras',()=>assert.deepEqual(roundTripTotals(10000,10000,2000),{outboundFareCents:10000,returnFareCents:10000,subtotalCents:20000,discountCents:2000,extrasCents:2000,totalCents:20000}));
test('reject invalid fare',()=>assert.throws(()=>roundTripTotals(-1,10000)));
test('accept later return',()=>assert.equal(validReturnSchedule('2026-12-10','10:00','2026-12-10','12:00'),true));
test('reject earlier or equal return',()=>{for(const t of ['09:00','10:00'])assert.equal(validReturnSchedule('2026-12-10','10:00','2026-12-10',t),false);});
test('reject impossible date',()=>assert.equal(validReturnSchedule('2026-12-10','10:00','2026-12-32','12:00'),false));
