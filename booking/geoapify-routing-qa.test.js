'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {geoapifyQa}=require('./geoapify-routing-qa');
const env={RENDER_SERVICE_NAME:'pimentel-stripe-sandbox-preflight',STRIPE_BOOKING_SANDBOX:'true',GEOAPIFY_QA_ENABLED:'true',GEOAPIFY_QA_API_KEY:'fake-local-test-key'};
const a='149 Dudley St, Roxbury, MA 02119', b='Boston Logan International Airport', c='1961 Centre St, West Roxbury, MA 02132';
const reply=(legs,units='meters')=>({ok:true,json:async()=>({features:[{properties:{distance:16000,time:1920,distance_units:units,legs}}]})});
test('opt-in test host only; configuration fails closed without a key',()=>{
 for(const override of [{GEOAPIFY_QA_ENABLED:'false'},{STRIPE_BOOKING_SANDBOX:'false'},{RENDER_SERVICE_NAME:'production'}])
  assert.equal(geoapifyQa({env:{...env,...override}}),null);
 assert.throws(()=>geoapifyQa({env:{...env,GEOAPIFY_QA_API_KEY:''}}),{code:'QA_MAP_KEY_MISSING'});
});
test('driving requests carry ordered coordinates only and meters/seconds round-trip intact',async()=>{
 const legs=[{distance:8000,time:960},{distance:8000,time:960}];
 const api=geoapifyQa({env,fetcher:async(u,opt)=>{
  assert.equal(u.origin,'https://api.geoapify.com');
  assert.equal(u.pathname,'/v1/routing');
  assert.equal(opt.redirect,'error');
  assert.equal(u.searchParams.get('waypoints'),'42.328582364588,-71.083286261627|42.3631767,-71.0136401|42.283342586658,-71.15719228005');
  assert.equal(u.searchParams.get('optimize_stops'),'false');
  assert.equal(u.searchParams.get('mode'),'drive');
  assert.equal(u.searchParams.get('units'),'metric');
  assert.ok(!/Dudley|Roxbury/.test(u.href));
  return reply(legs);
 }});
 assert.deepEqual(await api.drive([a,b,c]),{distance:16000,duration:1920,legs});
});
test('never forwards unapproved destinations or customer information',async()=>{
 const api=geoapifyQa({env,fetcher:async()=>assert.fail('unexpected request')});
 await assert.rejects(api.drive([a,'Customer address']),{code:'QA_MAP_BAD_POINTS'});
});
test('rejects invalid units, empty legs, and incorrect leg count',async()=>{
 for(const response of [reply([], 'meters'),reply([{distance:1,time:1}], 'miles'),
  reply([{distance:0,time:1}])]){
  const api=geoapifyQa({env,fetcher:async()=>response});
  await assert.rejects(api.drive([a,b]),{code:'QA_MAP_BAD_RESPONSE'});
 }
});
test('sanitizes provider failures and respects cooldown',async()=>{
 let time=1000,calls=0;
 const api=geoapifyQa({env,now:()=>time,fetcher:async()=>{
  if(++calls===1)return {status:429};
  throw new Error('do not expose query or key '+env.GEOAPIFY_QA_API_KEY);
 }});
 await assert.rejects(api.drive([a,b]),{code:'QA_MAP_LIMIT'});
 time+=59000;
 await assert.rejects(api.drive([a,b]),{code:'QA_MAP_LIMIT'});
 assert.equal(calls,1);
 time+=2000;
 await assert.rejects(api.drive([a,b]),{code:'QA_MAP_PROVIDER_ERROR',message:'QA routing is unavailable.'});
});
test('caps daily requests and spaces calls even after failures',async()=>{
 let time=1000,calls=0;const waits=[];
 const api=geoapifyQa({env,now:()=>time,wait:async ms=>{waits.push(ms);time+=ms},fetcher:async()=>{calls++;return reply([{distance:16000,time:1920}])}});
 await api.drive([a,b]);
 await api.drive([a,b]);
 assert.deepEqual(waits,[500]);
 for(let i=0;i<58;i++){time+=500;await api.drive([a,b])}
 time+=500;
 await assert.rejects(api.drive([a,b]),{code:'QA_MAP_LIMIT'});
 assert.equal(calls,60);
 time+=86400000;
 await api.drive([a,b]);
 assert.equal(calls,61);
});
