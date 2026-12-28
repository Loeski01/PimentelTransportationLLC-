'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict');
const {stripeKeyMatchesMode}=require('./stripe-key-mode');
test('accept server keys only in matching Stripe environment',()=>{
 for(const key of ['sk_live_fixture','rk_live_fixture']){
  assert.equal(stripeKeyMatchesMode(key,true),true);
  assert.equal(stripeKeyMatchesMode(key,false),false);
 }
 for(const key of ['sk_test_fixture','rk_test_fixture']){
  assert.equal(stripeKeyMatchesMode(key,false),true);
  assert.equal(stripeKeyMatchesMode(key,true),false);
 }
 for(const key of ['pk_live_fixture','pk_test_fixture','whsec_fixture','rk_live_','sk_live_fixture\n',null,undefined]){
  // Newline is rejected by validating the entire value without trimming.
  assert.equal(stripeKeyMatchesMode(key,true),false);
  assert.equal(stripeKeyMatchesMode(key,false),false);
 }
});
