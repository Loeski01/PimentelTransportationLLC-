'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {WAIT_MS,canMarkNoShow}=require('../no-show-policy');
const now=Date.parse('2026-10-29T15:00:00Z');
const arrival=ms=>new Date(now-ms).toISOString();
test('wait is exactly fifteen minutes',()=>assert.equal(WAIT_MS,900000));
test('no-show denied before fifteen minutes',()=>assert.equal(canMarkNoShow({status:'accepted',arrivedAt:arrival(WAIT_MS-1),now}),false));
test('no-show allowed at fifteen minutes',()=>assert.equal(canMarkNoShow({status:'accepted',arrivedAt:arrival(WAIT_MS),now}),true));
test('no-show allowed after fifteen minutes',()=>assert.equal(canMarkNoShow({status:'accepted',arrivedAt:arrival(WAIT_MS+1000),now}),true));
test('no-show denied without arrival',()=>assert.equal(canMarkNoShow({status:'accepted',now}),false));
test('no-show denied for completed trip',()=>assert.equal(canMarkNoShow({status:'completed',arrivedAt:arrival(WAIT_MS),now}),false));
test('no-show denied for invalid arrival',()=>assert.equal(canMarkNoShow({status:'accepted',arrivedAt:'bad-date',now}),false));

const {pickupWaitMinutes}=require('../no-show-policy');
test('airport pickup policy recognizes airport names, codes and Logan terminal aliases',()=>{
 for(const address of ['Boston Logan International Airport','BOS Terminal E','Terminal C, Boston','Terminal C (BOS)','1 Harborside Drive','1 Harborside Dr.','1 Harborside Dr, East Boston, MA 02128','PVD','T.F. Green','Aeropuerto de Boston Logan','Manchester-Boston Regional Airport','JFK, Terminal 4','Worcester Regional Airport, 375 Airport Drive','Hampton Airfield']){
  assert.equal(pickupWaitMinutes(address),60,address);
 }
 for(const address of ['10 Airport Road, Boston','Hilton Boston Logan Airport','Airport Hotel','Hotel en el aeropuerto de Boston','Boston, MA','12 Boswell St','1 Harborside Drive, Providence, RI','11 Harborside Drive','Terminal C (Bostonville)','']){
  assert.equal(pickupWaitMinutes(address),15,address);
 }
});
test('airport no-show remains locked until exactly sixty minutes',()=>{
 const pickupAddress='Boston Logan Airport';
 for(const [elapsed,allowed] of [[900000,false],[3599999,false],[3600000,true],[3600001,true]]){
  assert.equal(canMarkNoShow({status:'accepted',arrivedAt:arrival(elapsed),pickupAddress,now}),allowed);
 }
});
