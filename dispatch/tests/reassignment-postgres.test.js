'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const express = require('express');
const { Pool } = require('pg');
const { createDispatchRouter } = require('../router');

const connectionString = process.env.REASSIGN_TEST_DATABASE_URL;
// This suite is opt-in and can only create fixtures in a local, explicitly test-named DB.
test('guarded reassignment owns the same row as driver transitions and is audited', {skip: !connectionString}, async t => {
  const url = new URL(connectionString);
  assert(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  assert.match(url.pathname, /^\/dispatch_reassign_test(?:_[a-z0-9_]+)?$/);
  const schema = 'reassignment_' + randomUUID().replace(/-/g, '');
  const bootstrap = new Pool({connectionString});
  await bootstrap.query('CREATE SCHEMA ' + schema);
  const db = new Pool({connectionString, options: '-c search_path=' + schema});
  t.after(async () => {
    await db.end();
    await bootstrap.query('DROP SCHEMA ' + schema + ' CASCADE');
    await bootstrap.end();
  });
  await db.query(readFileSync(path.join(__dirname, '../schema.sql'), 'utf8'));
  // Arrival's optional SMS path is not enabled in this isolated test.
  const app = express();
  app.use(express.json());
  app.use('/dispatch', createDispatchRouter({
    db,
    requireAdmin(req, res, next) {
      if (req.get('X-Test-Role') !== 'admin') return res.sendStatus(403);
      req.session = {userId: 'test-admin'};
      next();
    },
    requireDriver(req, res, next) {
      const id = Number(req.get('X-Test-Driver'));
      if (!id) return res.sendStatus(403);
      req.driver = {id};
      next();
    }
  }));
  app.use((e, req, res, next) => { console.error(e.message); res.sendStatus(500); });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {server.once('listening', resolve); server.once('error', reject);});
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port + '/dispatch';
  async function request(endpoint, {role, driver, body} = {}) {
    const headers = {'Content-Type':'application/json'};
    if(role) headers['X-Test-Role'] = role;
    if(driver) headers['X-Test-Driver'] = String(driver);
    return fetch(base + endpoint, {headers, method:body ? 'POST':'GET', body:body ? JSON.stringify(body):undefined});
  }
  const admins = {role:'admin'};
  await db.query("INSERT INTO dispatch_drivers(id,display_name,pin_hash,active) VALUES (1,'first','fake',true),(2,'second','fake',true),(3,'third','fake',true),(4,'inactive','fake',false)");
  async function create(status) {
    const {rows:[trip]} = await db.query("INSERT INTO dispatch_trips(passenger_surname,pickup_address,destination_address,pickup_at,fare_cents,driver_id,status) VALUES ('Fixture','Pickup','Dropoff',NOW(),12500,1,$1) RETURNING id,updated_at::text version", [status]);
    return trip;
  }
  const reassign = (trip, driverId = 2, overrides = {}, opts = admins) => request('/admin/trips/' + trip.id + '/reassign', {
    ...opts, body:{driverId, previousDriverId:1, version:trip.version, ...overrides}
  });
  const move = (trip, driver) => request('/driver/trips/' + trip.id + '/on-my-way', {driver, body:{}});
  const accept = (trip, driver) => request('/driver/trips/' + trip.id + '/status', {driver, body:{status:'accepted'}});
  const history = async trip => (await request('/admin/trips/' + trip.id + '/history', admins)).json();
  const list = async driver => {
    const response = await request('/driver/trips', {driver});
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const trips = await response.json();
    assert(trips.every(trip => !Object.keys(trip).some(k => /fare|amount|payment|price|cents/i.test(k))));
    return trips;
  };

  await t.test('assigned and accepted both require replacement to accept; audit keeps old/new IDs', async () => {
    for(const status of ['assigned','accepted']) {
      const trip = await create(status);
      assert((await list(1)).some(r => r.id === trip.id));
      assert.equal((await reassign(trip)).status, 200);
      assert(!(await list(1)).some(r => r.id === trip.id));
      assert.equal((await list(2)).find(r => r.id === trip.id).status, 'assigned');
      assert.equal((await accept(trip, 1)).status, 404);
      assert.equal((await move(trip, 2)).status, 409);
      assert.equal((await accept(trip, 2)).status, 200);
      const audit = await history(trip);
      assert(audit.some(r => r.action==='reassigned:1:2' && r.actor_role==='admin' && r.actor_id==='test-admin'));
      assert.equal((await request('/admin/trips/' + trip.id + '/history', {driver:1})).status, 403);
    }
  });
  await t.test('requires admin and rejects stale version, stale previous driver, same or inactive driver', async () => {
    const trip = await create('assigned');
    assert.equal((await reassign(trip,2,{}, {driver:1})).status,403);
    assert.equal((await reassign(trip,2,{}, {})).status,403);
    assert.equal((await reassign(trip,1)).status,400);
    assert.equal((await reassign(trip,4)).status,409);
    assert.equal((await reassign(trip,2,{previousDriverId:3})).status,409);
    assert.equal((await reassign(trip,2,{version:'stale'})).status,409);
    assert.deepEqual(await history(trip),[]);
  });
  await t.test('a valid current version cannot override recorded departure or arrival', async () => {
    for(const marker of ['on_my_way_at', 'arrived_at']) {
      const trip = await create('accepted');
      const q = await db.query("UPDATE dispatch_trips SET " + marker + "=NOW(),updated_at=NOW() WHERE id=$1 RETURNING updated_at::text version",[trip.id]);
      const current = {...trip, version:q.rows[0].version};
      assert.equal((await reassign(current)).status,409);
      assert.deepEqual(await history(trip),[]);
      assert.equal((await db.query('SELECT driver_id FROM dispatch_trips WHERE id=$1',[trip.id])).rows[0].driver_id,'1');
    }
  });
  await t.test('concurrent departures and reassignments cannot both win; competing reassignments cannot both win', async () => {
    for(let i=0;i<6;i++) {
      const trip = await create('accepted');
      const [a,b] = await Promise.all(i%2 ? [move(trip,1),reassign(trip)] : [reassign(trip),move(trip,1)]);
      assert.equal([a.status,b.status].filter(x=>x===200).length,1);
      const actions = (await history(trip)).map(r=>r.action);
      assert.equal(actions.length,1);
      assert(['on_my_way','reassigned:1:2'].includes(actions[0]));
    }
    const trip = await create('accepted');
    const rs = await Promise.all([reassign(trip,2),reassign(trip,3)]);
    assert.deepEqual(rs.map(r=>r.status).sort(),[200,409]);
    assert.equal((await history(trip)).length,1);
  });
});
