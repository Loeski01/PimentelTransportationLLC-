'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const start = html.indexOf('const childSeatUnitCents=');
const end = html.indexOf('const updateChildSeatFee=', start);
function amount(count, service, leg, preflight = false) {
 const values = { childSeatCount: { value: count }, childSeatLegs: { value: leg } };
 return vm.runInNewContext(html.slice(start, end) + 'childSeatFeeCents()', {
   el: id => values[id], stripePreflight: preflight, tripType: { value: service }
 });
}
test('charge exactly $20 per seat for each requested leg, with no hourly multiplier', () => {
 assert.equal(amount(0, 'transfer'), 0);
 assert.equal(amount(2, 'transfer'), 4000);
 assert.equal(amount(2, 'round_trip', 'both'), 8000);
 assert.equal(amount(2, 'round_trip', 'return'), 4000);
 assert.equal(amount(2, 'round_trip', 'outbound'), 4000);
 assert.equal(amount(2, 'hourly'), 4000);
 assert.equal(amount(2, 'transfer', null, true), 0);
});
test('child and booster seat selections join the existing booking and checkout flows', () => {
 assert.match(html, /Rear-facing child seat/);
 assert.match(html, /Booster seat/);
 assert.match(html, /no separate confirmation/i);
 assert.doesNotMatch(html, /prepareChildSeatRequest|verify seat and vehicle availability/);
 assert.match(html, /sourceVehicle,cancellationPolicyVersion,\.\.\.childSeatPayload\(\),\.\.\.pricing/);
 for(const endpoint of ['round-trip','hourly-booking','booking']){
   const start=html.indexOf("API+'/api/"+endpoint+"-request'");
   assert.notEqual(start,-1);
   assert.match(html.slice(start,start+700), /childSeatPayload\(\)/);
 }
});
