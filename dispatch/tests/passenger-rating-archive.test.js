'use strict';
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const express = require('express');
const { createPassengerRouter } = require('../passenger/router');
const schema = readFileSync(join(__dirname, '../schema.sql'), 'utf8');
const panel = readFileSync(join(__dirname, '../private-panel.html'), 'utf8');

test('admin panel archives ratings, refreshes the active list, and renders private paginated history', async () => {
  const nodes = new Map();
  const el = id => {
    if (!nodes.has(id)) nodes.set(id, {
      children: [], textContent: '', disabled: false, hidden: true, open: false,
      get childElementCount() { return this.children.length; },
      replaceChildren(...children) { this.children = children; },
      append(...children) { this.children.push(...children); }
    });
    return nodes.get(id);
  };
  let archived = false;
  const calls = [];
  const rating = { label: 'Suburban', score: 5, date: '2026-12-08T00:00:00Z' };
  const historical = { ...rating, archivedAt: '2026-12-08T10:00:00Z' };
  const api = async (route, method = 'GET') => {
    calls.push([route, method]);
    if (route === '/admin/ratings') return archived ? [] : [rating];
    if (route === '/admin/ratings/archive') { archived = true; return { archived: 1 }; }
    if (route === '/admin/ratings/history') return { ratings: [historical], nextCursor: 'next' };
    if (route === '/admin/ratings/history?before=next') return { ratings: [historical], nextCursor: null };
    throw Error(route);
  };
  const code = panel.slice(panel.indexOf("const screenStatus ="), panel.indexOf("async function loadScreens()"));
  const ctx = vm.createContext({ el, api, Intl, Date, node: (tag, textContent) => ({ tag, textContent }) });
  vm.runInContext(code, ctx);
  await vm.runInContext('loadPassengerRatings()', ctx);
  assert.match(el('passengerRatings').children[0].textContent, /Suburban · 5\/5/);
  assert.equal(await vm.runInContext('archivePassengerRatings()', ctx), 1);
  assert.deepEqual(calls, [['/admin/ratings', 'GET'], ['/admin/ratings/archive', 'POST'], ['/admin/ratings', 'GET']]);
  assert.equal(el('passengerRatings').children[0].textContent, 'No hay valoraciones recientes.');
  assert.match(el('ratingsStatus').textContent, /archivadas/);
  el('ratingsHistory').open = true;
  await vm.runInContext('loadArchivedRatings(true)', ctx);
  assert.match(el('archivedPassengerRatings').children[0].textContent, /Archivada:/);
  assert.equal(el('moreArchivedRatings').hidden, false);
  await el('moreArchivedRatings').onclick();
  assert.equal(el('archivedPassengerRatings').children.length, 2);
  assert.equal(el('moreArchivedRatings').hidden, true);
});

const pgliteModule = process.env.DISPATCH_RATINGS_PGLITE_MODULE;
test('isolated PostgreSQL: authorized archive never deletes ratings; history paginates and new ratings stay active', {
  skip: !pgliteModule, timeout: 20000
}, async t => {
  const { PGlite } = require(pgliteModule);
  const db = new PGlite();
  t.after(() => db.close());

  // Emulate an existing deployment, then apply the same startup schema twice.
  await db.exec(`CREATE TABLE passenger_ratings (
      submission_id TEXT PRIMARY KEY, vehicle_id TEXT NOT NULL, score SMALLINT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    INSERT INTO passenger_ratings (submission_id, vehicle_id, score)
    VALUES ('00000000-0000-4000-8000-000000000001', 'vehicle-1', 5);`);
  await db.exec(schema);
  await db.exec(schema);
  await db.exec(`INSERT INTO passenger_ratings (submission_id, vehicle_id, score)
    SELECT '00000000-0000-4000-8000-' || lpad(i::text, 12, '0'),
      CASE WHEN i % 2 = 0 THEN 'vehicle-2' ELSE 'vehicle-1' END, 4 FROM generate_series(2, 33) AS i;`);
  const adapter = { query: async (sql, params) => {
    const result = await db.query(sql, params);
    return { ...result, rowCount: result.affectedRows ?? 0 };
  }};
  const app = express();
  app.use(express.json());
  app.use(createPassengerRouter({ db: adapter, requireAdmin: (req, res, next) => {
    if (req.get('x-test-role') !== 'admin') return res.sendStatus(403);
    next();
  }}));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const request = async (path, { role = 'admin', method = 'GET', body, expect = 200 } = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, headers: { 'x-test-role': role, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    const content = await res.text();
    assert.equal(res.status, expect, content);
    return res.headers.get('content-type')?.includes('application/json') ? JSON.parse(content) : content;
  };

  await request('/admin/ratings', { role: '', expect: 403 });
  await request('/admin/ratings/history', { role: 'driver', expect: 403 });
  await request('/admin/ratings/archive', { role: 'driver', method: 'POST', expect: 403 });
  await request('/admin/ratings/history?before=nope', { expect: 400 });
  await request('/admin/ratings/archive', { expect: 404 });
  assert.equal((await request('/admin/ratings')).length, 30);
  assert.deepEqual(await request('/admin/ratings/history'), { ratings: [], nextCursor: null });
  assert.deepEqual(await request('/admin/ratings/archive', { method: 'POST' }), { archived: 33 });
  assert.deepEqual(await request('/admin/ratings/archive', { method: 'POST' }), { archived: 0 });
  assert.deepEqual(await request('/admin/ratings'), []);

  const first = await request('/admin/ratings/history');
  const second = await request('/admin/ratings/history?before=' + first.nextCursor);
  assert.equal(first.ratings.length, 30);
  assert.equal(second.ratings.length, 3);
  assert.equal(second.nextCursor, null);
  assert.equal([...first.ratings, ...second.ratings].filter(x => x.score === 5).length, 1);
  assert.ok([...first.ratings, ...second.ratings].some(x => x.label === 'Vehículo 2'));
  assert.ok([...first.ratings, ...second.ratings].every(x => x.archivedAt && !('submission_id' in x)));

  await request('/passenger/vehicle-1/rating', {
    role: '', method: 'POST', expect: 204,
    body: { score: 3, submissionId: '00000000-0000-4000-8000-000000000034' }
  });
  assert.deepEqual((await request('/admin/ratings')).map(x => x.score), [3]);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM passenger_ratings')).rows[0].n, 34);
});
