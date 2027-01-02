const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname,'..','private-panel.html'),'utf8');

test('only passenger-screen management and driver administration are initially folded', () => {
  const folds = [...html.matchAll(/<details id="([^"]+)" class="admin-fold"([^>]*)>/g)];
  assert.deepEqual(folds.map(m=>m[1]),['adminPassengerScreensFold','adminDriversFold']);
  assert.ok(folds.every(m=> !/\bopen\b/i.test(m[2])));
  assert.match(html,/<details id="adminPassengerScreensFold"[^>]*><summary>[^<]+<\/summary>[\s\S]*?id="passengerScreens"[\s\S]*?<\/div><\/details>\s*<button id="refreshScreens"/);
  assert.match(html,/<details id="adminDriversFold"[^>]*><summary>[^<]+<\/summary>[\s\S]*?id="addDriver"[\s\S]*?id="driversList"[\s\S]*?id="driverReminderRows"[\s\S]*?<\/details><h2>Notificaciones de conductores<\/h2>/);
});
test('operational sections outside the folds and installed deep link preserved', () => {
  assert.match(html,/<section id="admin" hidden><section id="gpsAdmin" hidden>/);
  assert.match(html,/<h3>Valoraciones recientes<\/h3>\s*<div id="passengerRatings"/);
  assert.match(html,/<h2>Promoción web<\/h2>/);
  assert.match(html,/<h2>Crear viaje<\/h2>\s*<form id="createTripForm">/);
  assert.match(html,/<h2>Viajes<\/h2><button id="refreshAdmin"/);
  assert.match(html,/if \(location.hash === '#passengerScreens'\) \{ el\('adminPassengerScreensFold'\)\.open = true; el\('passengerScreens'\)\.scrollIntoView\(\); \}/);
});
