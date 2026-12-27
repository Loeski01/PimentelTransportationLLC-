'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const root=path.resolve(__dirname,'..');
const read=filename=>fs.readFileSync(path.join(root,filename),'utf8');
const booking=read('index.html');

test('booking and footer link the public legal pages without requiring SMS consent',()=>{
 const disclosure=booking.match(/<p id="arrivalSmsDisclosure"[\s\S]*?<\/p>/)[0];
 const footer=booking.match(/<nav aria-label="Legal information"[\s\S]*?<\/nav>/)[0];
 const checkbox=booking.match(/<input id="arrivalSmsOptIn"[^>]*>/)[0];
 assert.match(checkbox,/aria-describedby="arrivalSmsDisclosure"/);
 assert.doesNotMatch(checkbox,/\bchecked\b|\brequired\b/);
 for(const page of ['privacy.html','terms.html']){
  assert.ok(disclosure.includes('href="./'+page+'"'));
  assert.ok(footer.includes('href="./'+page+'"'));
  assert.ok(fs.existsSync(path.join(root,page)));
 }
 assert.match(disclosure,/one arrival text per booked pickup/i);
 assert.match(disclosure,/not required to book/i);
 assert.match(disclosure,/Reply STOP to opt out or HELP for help/);
 assert.match(disclosure,/Responde STOP/);
});

test('privacy and SMS terms disclose identity, consent, frequency, rates, support and opt-out',()=>{
 const privacy=read('privacy.html'),terms=read('terms.html');
 for(const page of [privacy,terms]){
  assert.match(page,/Pimentel Transportation LLC/);
  assert.match(page,/id="english"/);
  assert.match(page,/id="espanol" lang="es"/);
  assert.match(page,/one English-language arrival (?:text|notification)/i);
  assert.match(page,/consent is (?:optional|not a condition)/i);
  assert.match(page,/Message and data rates may apply/i);
  assert.match(page,/Reply STOP/);
  assert.match(page,/HELP for help/);
  assert.match(page,/tel:\+16175188281/);
  assert.match(page,/href="\.\/assets\/legal\.css"/);
 }
 assert.match(privacy,/All the above categories exclude text messaging originator opt-in data and consent; this information won't be shared with any third parties\./);
 assert.match(privacy,/do not sell customer personal information/);
 assert.match(terms,/Opting out of SMS does not cancel a booking/);
 assert.match(terms,/50% of amounts paid are refundable/);
 assert.match(terms,/Flight delay does not automatically cancel the ride/i);
});

test('approval rollout legal pages distinguish card registration from funds and preserve cancellation policy',()=>{
 const terms=read('terms.html'),privacy=read('privacy.html');
 assert.match(terms,/Registration does not charge the fare or guarantee funds/);
 assert.match(terms,/El registro no cobra la tarifa ni garantiza fondos/);
 assert.match(terms,/secure cancellation link/);
 assert.match(terms,/enlace seguro de cancelación/);
 assert.match(terms,/Existing reservations and explicitly agreed payment arrangements retain their original terms/);
 assert.match(privacy,/We do not store full card numbers or security codes/);
 assert.match(privacy,/No almacenamos números completos ni códigos de seguridad/);
});
