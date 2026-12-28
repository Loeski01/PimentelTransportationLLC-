'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createDispatchRouter } = require('../router');

test('admin creation saves one-way, paired round trips, and hourly trips without charging or assigning', async t => {
  const rows = [], audit = [];
  let rollsBack = 0;
  let breakSecondLeg = false;
  let transactionOpens = 0;
  const db = { connect: async () => {
    let pending = [], pendingAudit = [];
    return { release() {}, async query(sql, args) {
      if (sql === 'BEGIN') transactionOpens++;
      else if (sql === 'COMMIT') { rows.push(...pending); audit.push(...pendingAudit); }
      else if (sql === 'ROLLBACK') { rollsBack++; pending = []; pendingAudit = []; }
      else if (sql.includes('INSERT INTO dispatch_trips')) {
        assert.match(sql, /'pending'/);
        assert.doesNotMatch(sql, /payment|driver_id/i);
        assert.match(sql, /fare_cents/);
        if (breakSecondLeg && args[5] === 'round_return') throw Error('Simulated insert failure');
        pending.push(args);
        return { rows: [{ id: rows.length + pending.length, status: 'pending' }] };
      } else if (sql.includes('INSERT INTO dispatch_trip_audit')) pendingAudit.push(args);
      else throw Error('Unexpected database operation');
    } };
  } };
  const app = express();
  app.use(express.json());
  app.use('/dispatch', createDispatchRouter({
    db,
    requireAdmin(req, res, next) {
      if (req.get('X-Test-Role') !== 'admin') return res.sendStatus(403);
      req.session = { userId: 11 };
      next();
    },
    requireDriver(req, res) { res.sendStatus(403); },
    sendArrivalSms() { assert.fail('New trips must not send messages'); }
  }));
  app.use((err, req, res, next) => res.sendStatus(500));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => server.once('listening', resolve).once('error', reject));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const send = (body, role = 'admin') => fetch('http://127.0.0.1:' + server.address().port + '/dispatch/admin/trips', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Test-Role': role }, body: JSON.stringify(body)
  });
  const base = { passengerSurname: 'Example', pickupAddress: 'Boston', destinationAddress: 'Logan', passengerPhone: '+16175550100', pickupLocal: '2026-12-20T10:15' };

  assert.equal((await send(base, 'driver')).status, 403);
  assert.equal((await send({ ...base, serviceType: 'bad' })).status, 400);
  assert.equal((await send({ ...base, destinationAddress: '' })).status, 400);
  assert.equal((await send({ ...base, serviceType: 'round_trip', returnLocal: base.pickupLocal })).status, 400);
  assert.equal((await send({ ...base, serviceType: 'round_trip', returnLocal: '2026-11-01T01:30' })).status, 400);
  assert.equal((await send({ ...base, serviceType: 'hourly', destinationAddress: {}, durationMinutes: 120 })).status, 400);
  assert.equal((await send({ ...base, serviceType: 'round_trip', returnLocal: '2026-12-20T09:15' })).status, 400);
  assert.equal((await send({ ...base, serviceType: 'hourly', durationMinutes: 0 })).status, 400);
  assert.equal((await send({ ...base, pickupLocal: '2026-03-08T02:30' })).status, 400);
  assert.equal((await send({...base,stops:['Valid',' ']})).status,400);
  assert.equal((await send({...base,stops:Array(6).fill('Boston')})).status,400);
  assert.equal(transactionOpens, 0);

  assert.equal((await send({...base,fareCents:'8000'})).status,400);
  assert.equal((await send({...base,requestedVehicleTier:'other'})).status,400);
  assert.equal((await send({...base,fareCents:-1})).status,400);
  assert.equal((await send({...base,fareCents:10000001})).status,400);
  const one = await send({...base,requestedVehicleTier:'cadillac',fareCents:8000,stops:[' First stop ','Second stop']});
  assert.equal(one.status, 201);
  assert.equal((await one.json()).status, 'pending');
  assert.equal(rows[0][3], '2026-12-20T15:15:00.000Z');
  assert.equal(rows[0][8],8000);
  assert.deepEqual(rows[0][11],['First stop','Second stop']);
  assert.equal(rows[0][12],'cadillac');
  const rd = { ...base, serviceType: 'round_trip', returnLocal: '2026-12-21T12:00' };
  const pair = await send({...rd,requestedVehicleTier:'comfort',fareCents:17500,stops:['One','Two']});
  assert.equal(pair.status, 201);
  assert.equal((await pair.json()).trips.length, 2);
  assert.deepEqual(rows[2].slice(1, 3), ['Logan', 'Boston']);
  assert.equal(rows[1][5], 'round_outbound');
  assert.equal(rows[2][5], 'round_return');
  assert.ok(rows[1][6]);
  assert.equal(rows[1][6], rows[2][6]);
  assert.equal(rows[1][8],17500);
  assert.equal(rows[2][8],null);
  assert.deepEqual(rows[1][11],['One','Two']);
  assert.deepEqual(rows[2][11],['Two','One']);
  assert.equal(rows[1][12],'comfort');assert.equal(rows[2][12],'comfort');

  assert.equal((await send({ ...rd, returnPickupAddress: 'Terminal E', returnDestinationAddress: 'Cambridge', stops:['One'], returnStops:[] })).status, 201);
  assert.deepEqual(rows[4].slice(1, 3), ['Terminal E', 'Cambridge']);
  assert.deepEqual(rows[4][11],[]);
  assert.equal((await send({ ...base, serviceType: 'hourly', durationMinutes: 150 })).status, 201);
  assert.deepEqual(rows[5].slice(5), ['hourly', null, 150, null, null, 'null', [],null]);
  const { destinationAddress, ...pickupOnly } = base;
  assert.equal((await send({ ...pickupOnly, serviceType: 'hourly', durationMinutes: 120 })).status, 201);
  assert.deepEqual(rows[6].slice(1, 3), ['Boston', 'Boston']);
  assert.equal((await send({ ...pickupOnly, serviceType: 'hourly', destinationAddress: ' ', durationMinutes: 60 })).status, 201);
  assert.deepEqual(rows[7].slice(1, 3), ['Boston', 'Boston']);
  assert.equal(audit.length, 8);

  assert.equal(rows[0][9],null);
  assert.equal((await send({...base,arrivalSmsOptIn:true})).status,201);
  assert.equal(rows[8][9],base.passengerPhone);
  assert.equal((await send({...base,arrivalSmsOptIn:'true'})).status,400);
  assert.equal((await send({...base,passengerPhone:'+442079460123',arrivalSmsOptIn:true})).status,400);
  breakSecondLeg = true;
  assert.equal((await send(rd)).status, 500);
  assert.equal(rollsBack, 1);
  assert.equal(rows.length, 9);
  assert.equal(audit.length, 9);
});
