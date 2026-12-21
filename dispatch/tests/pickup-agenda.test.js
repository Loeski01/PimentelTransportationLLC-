'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {generateKeyPairSync,sign}=require('node:crypto');
const express=require('express');
const {mountPickupAgenda,PATH,signedMessage}=require('../pickup-agenda');

const NOW=Date.parse('2026-12-14T23:40:00Z');
const {publicKey,privateKey}=generateKeyPairSync('ed25519');
const encodedKey=publicKey.export({type:'spki',format:'der'}).toString('base64url');
const other=generateKeyPairSync('ed25519').privateKey;
function header(ms=NOW,key=privateKey){
  const timestamp=Math.floor(ms/1000).toString();
  return 'Agenda-v1 '+timestamp+'.'+sign(null,signedMessage(timestamp),key).toString('base64url');
}
async function run(t,{rows=[],encode=encodedKey,fail=false}={}){
  const app=express(),calls=[];
  mountPickupAgenda(app,{now:()=>NOW,encodedKey:encode,db:{async query(...args){
    calls.push(args);
    if(fail)throw Error('private error');
    return {rows};
  }}});
  app.use((_err,_req,res,_next)=>res.sendStatus(500));
  const server=await new Promise(resolve=>{let s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  t.after(()=>server.close());
  const endpoint='http://127.0.0.1:'+server.address().port+PATH;
  const send=(authorization,method='GET',suffix='')=>fetch(endpoint+suffix,{
    method,headers:authorization?{authorization}:{},redirect:'manual'
  });
  return {calls,send};
}
test('agenda only returns trip ID, absolute pickup time and active status',async t=>{
  const {calls,send}=await run(t,{rows:[{id:'31',pickup_at:'2026-12-16T11:30:00Z',status:'accepted',
      passenger_phone:'not part of the agenda',pickup_address:'not part of the agenda',fare_cents:9}]});
  const r=await send(header());assert.equal(r.status,200);
  assert.match(r.headers.get('cache-control'),/no-store/);
  const j=await r.json();
  assert.deepEqual(j.trips,[{id:'31',pickupAt:'2026-12-16T11:30:00.000Z',status:'accepted'}]);
  assert.equal(j.asOf,new Date(NOW).toISOString());
  assert.equal(j.through,'2027-01-13T23:40:00.000Z');
  const [[sql,args]]=calls;
  assert.match(sql,/^SELECT id::text AS id,pickup_at,status FROM dispatch_trips/);
  assert.match(sql,/arrived_at IS NULL/);
  assert.deepEqual(args.slice(2),[['pending','approved','assigned','accepted'],501]);
});
test('missing, stale, future, wrong-account and malformed signatures never query the database',async t=>{
  const {calls,send}=await run(t);
  for(const h of [null,header(NOW-61000),header(NOW+61000),header(NOW,other),'Agenda-v1 broken','Bearer x']) {
    const r=await send(h);assert.equal(r.status,401);
    assert.match(r.headers.get('cache-control'),/no-store/);
  }
  assert.equal(calls.length,0);
});
test('agenda does not accept alternate methods, parameters or a bad configuration',async t=>{
  const {calls,send}=await run(t);
  for(const method of ['POST','HEAD','PUT','DELETE'])assert.equal((await send(header(),method)).status,405);
  assert.equal((await send(header(),'GET','?status=completed')).status,400);
  assert.equal(calls.length,0);
  const bad=await run(t,{encode:'misconfigured'});
  assert.equal((await bad.send(header())).status,404);
  assert.equal(bad.calls.length,0);
});
test('overflow and source errors are never returned as an empty schedule',async t=>{
  const full=await run(t,{rows:Array(501).fill({})});
  assert.equal((await full.send(header())).status,503);
  const unavailable=await run(t,{fail:true});
  assert.equal((await unavailable.send(header())).status,500);
});
