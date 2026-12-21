'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { qaBridge } = require('./qa-bridge');
const env={
 STRIPE_BOOKING_SANDBOX:'true',RENDER_SERVICE_NAME:'pimentel-stripe-sandbox-preflight',
 STRIPE_QA_TOKEN:'0'.repeat(64),STRIPE_QA_EMAIL:'qa-'+'0'.repeat(24)+'@example.test'
};
const fixture={email:env.STRIPE_QA_EMAIL,name:'Pimentel Stripe QA Fixture',phone:'6175550100',passengers:'2',tier:'luxury',tipCents:100,reference:'PT-S-'+'A'.repeat(24)};
test('QA sender requires configured sandbox and fixture, then reaches only isolated receiver',async()=>{
 const requests=[];
 const bridge=qaBridge({env,fetcher:async(url,options)=>{
  const u=new URL(url);requests.push(u.pathname);
  assert.equal(u.origin,'https://pimentel-dispatch-qa-isolated.onrender.com');
  assert.equal(options.redirect,'error');
  return {ok:true,json:async()=>u.pathname==='/ready'?{ready:true,mode:'stripe_qa',isolated:true,externalNotices:false}:{stored:true,reference:fixture.reference}};
 }});
 assert.equal(qaBridge({env:{...env,STRIPE_BOOKING_SANDBOX:'false'}}),null);
 assert.equal(bridge.matches(fixture),true);
 await assert.rejects(bridge.forward('round_trip',{...fixture,email:'other@example.test'}),/Not a permitted QA fixture/);
 assert.deepEqual(requests,[]);
 await bridge.verifyReady();
 await bridge.forward('round_trip',fixture);
 assert.deepEqual(requests,['/ready','/qa/intake']);
});
test('QA sender refuses to rely on an unhealthy or unverified receiver',async()=>{
 for(const row of [{ready:false},{ready:true,mode:'stripe_qa',isolated:true,externalNotices:true}]){
  const bridge=qaBridge({env,fetcher:async()=>({ok:true,json:async()=>row})});
  await assert.rejects(bridge.verifyReady(),/isolation was not verified/);
 }
});

test('synthetic routes exist only in the isolated test bridge and only for explicit fixtures',()=>{
 const bridge=qaBridge({env});
 const a='100 QA Origin, Boston, MA',b='200 QA Destination, Boston, MA',c='300 QA Stop, Boston, MA';
 assert.equal(bridge.fixtureRoute(a,b,[c]).route.duration,2160);
 assert.equal(bridge.fixtureRoute(b,a,[]).route.duration,1800);
 assert.equal(bridge.fixtureRoute(a,'149 Dudley St, Roxbury, MA'),null);
 assert.equal(bridge.fixtureRoute(a,b,[c,c]),null);
 assert.equal(qaBridge({env:{...env,RENDER_SERVICE_NAME:'pimenteltransportationllc'}}),null);
});
