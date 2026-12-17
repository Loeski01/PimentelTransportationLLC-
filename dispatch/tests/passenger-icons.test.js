'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { once } = require('node:events');
const express = require('express');
const { createVipRouter } = require('../passenger/vip/router');
const { createPassengerRouter } = require('../passenger/router');

test('green passenger icons are installable without changing the assigned tablet', async t => {
  const app = express();
  const options={
    db: { query() { assert.fail('Installing a shortcut must not read or write the database'); } },
    requireAdmin(_req, res) { res.sendStatus(403); }
  };
  app.use(createVipRouter(options));
  app.use(createPassengerRouter(options));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;

  for (const vehicle of ['vehicle-1', 'vehicle-2', 'ipad-backup']) {
    const start = '/passenger/' + vehicle + '/';
    const html = await (await fetch(origin + start)).text();
    assert.match(html, /rel="apple-touch-icon" sizes="180x180" href="\/passenger-assets\/passenger-green-180\.png"/);
    const manifest = await (await fetch(origin + start + 'app.webmanifest')).json();
    for (const key of ['id', 'start_url', 'scope']) assert.equal(manifest[key], start);
    assert.deepEqual(manifest.icons.map(x => x.src), [192,512].map(n => '/passenger-assets/passenger-green-' + n + '.png'));
  }

  for (const vehicle of ['vehicle-1','vehicle-2','ipad-backup']) {
    const start='/passenger/'+vehicle+'/vip/';
    const color=vehicle==='ipad-backup'?'blue':'green';
    const icon='/passenger-assets/passenger-'+color+'-';
    const html=await (await fetch(origin+start)).text();
    assert.ok(html.includes('rel="apple-touch-icon" href="'+icon+'180.png"'));
    const manifest=await (await fetch(origin+start+'manifest.webmanifest')).json();
    for (const key of ['id','start_url','scope']) assert.equal(manifest[key],start);
    assert.deepEqual(manifest.icons.map(x=>x.src),[192,512].map(n=>icon+n+'.png'));
  }
  for (const color of ['green','blue']) for (const size of [180, 192, 512]) {
    const response = await fetch(origin + '/passenger-assets/passenger-'+color+'-' + size + '.png');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/png');
    const png = Buffer.from(await response.arrayBuffer());
    assert.equal(png.toString('hex', 0, 8), '89504e470d0a1a0a');
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
  }
  assert.equal((await fetch(origin + '/passenger-assets/icon-192.png')).status, 200);
});
