'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {publicLandmark,exactPoint}=require('./geoapify-geocoding-qa');
const {geoapifyQa}=require('./geoapify-routing-qa');
const a='100 Cambridge Street, Boston, MA 02114', b='700 Boylston St, Boston, MA 02116';
const aa={street:'Cambridge Street',housenumber:'100',postcode:'02114',city:'Boston',
 country_code:'us',state_code:'MA',result_type:'building',rank:{confidence:1},lat:42.361,lon:-71.062};
test('only known public addresses may be searched; normalizes suffix and optional ZIP',()=>{
 assert.equal(publicLandmark(a).street,'cambridge st');
 assert.equal(publicLandmark('700 Boylston Street, Boston, MA').postcode,'02116');
 for(const p of ['700 Boylston St Apt 4, Boston, MA 02116','101 Cambridge St, Boston, MA 02114','100 Cambridge Street, Cambridge, MA 02114','100 Cambridge St, Boston, TX 02114']) assert.equal(publicLandmark(p),null);
});
test('city and ZIP modes validate the same public address without silently adding fields',()=>{
 for(const input of ['800 Boylston St 02199','800 Boylston Street, 02199','800 Boylston St, MA 02199']){
  const result=publicLandmark(input);
  assert.equal(result.cityTyped,false);
  assert.equal(result.zipTyped,true);
  assert.equal(result.postcode,'02199');
 }
 for(const input of ['800 Boylston Street, Boston, MA','800 Boylston St Boston','800 Boylston St, Boston']){
  const result=publicLandmark(input);
  assert.equal(result.cityTyped,true);
  assert.equal(result.zipTyped,false);
  assert.equal(result.postcode,'02199');
 }
 assert.deepEqual(publicLandmark('100 Cambridge St, Boston').possibleZips,['02114','02129']);
 assert.equal(publicLandmark('100 Cambridge St, Boston').postcode,null);
 assert.equal(publicLandmark('100 Cambridge St, 02129').postcode,'02129');
 assert.equal(publicLandmark('02199'),null);
 assert.equal(publicLandmark('Boston'),null);
 assert.equal(publicLandmark('800 Boylston St, Cambridge, MA'),null);
});
test('rejects wrong ZIP, wrong number or street, wrong state, weak or ambiguous matches',()=>{
 const input=publicLandmark(a);
 assert.equal(exactPoint({results:[aa]},input).lat,aa.lat);
 for(const value of [{postcode:'02111'},{housenumber:'101'},{street:'Beacon St'},{state_code:'NC'},{city:'NotBoston'},
  {rank:{confidence:.7}},{result_type:'street'},{lat:1}]){
  assert.throws(()=>exactPoint({results:[{...aa,...value}]},input),{code:'ADDRESS_NOT_FOUND'});
 }
 assert.throws(()=>exactPoint({results:[aa,{...aa,lat:42.366}]},input),{code:'ADDRESS_NOT_FOUND'});
});
test('queries exact geocodes once, routes their actual coordinates, rejects bad ZIP without consuming quota',async()=>{
 const env={RENDER_SERVICE_NAME:'pimentel-stripe-sandbox-preflight',STRIPE_BOOKING_SANDBOX:'true',GEOAPIFY_QA_ENABLED:'true',GEOAPIFY_QA_GEOCODE_ENABLED:'true',GEOAPIFY_QA_API_KEY:'fake-local-test-key'};
 let time=0;const paths=[];
 const api=geoapifyQa({env,now:()=>time,wait:async ms=>{time+=ms},fetcher:async u=>{
  paths.push(u.pathname);
  assert.equal(u.origin,'https://api.geoapify.com');
  if(u.pathname==='/v1/geocode/search'){
   assert.equal(u.searchParams.get('filter'),'countrycode:us');
   assert.ok(!u.searchParams.has('text'));
   if(paths.length===5){
    assert.equal(u.searchParams.get('postcode'),'02114');
    assert.ok(!u.searchParams.has('city'));
   }
   if(paths.length===6){
    assert.ok(!u.searchParams.has('postcode'));
    assert.equal(u.searchParams.get('city'),'Boston');
   }
   const result=u.searchParams.get('housenumber')==='100'?aa:{...aa,street:'Boylston Street',housenumber:'700',postcode:'02116',lat:42.349,lon:-71.078};
   return {ok:true,json:async()=>({results:[result]})};
  }
  assert.ok(['42.361,-71.062|42.349,-71.078','42.349,-71.078|42.361,-71.062'].includes(u.searchParams.get('waypoints')));
  return {ok:true,json:async()=>({features:[{properties:{distance:5000,time:600,distance_units:'meters',legs:[{distance:5000,time:600}]}}]})};
 }});
 await assert.rejects(api.drive([a.replace('02114','02111'),b]),{code:'ADDRESS_NOT_FOUND'});
 await assert.rejects(api.drive(['100 Cambridge St Boston',b]),error=>
  error.code==='ADDRESS_NEEDS_ZIP' && /02114.*02129/.test(error.message));
 assert.equal(paths.length,0);
 const value=await api.drive([a,b]);
 assert.equal(value.distance,5000);
 assert.equal(value.qaPoints[0].lon,-71.062);
 await api.drive([b,a]);
 assert.deepEqual(paths,['/v1/geocode/search','/v1/geocode/search','/v1/routing','/v1/routing']);
 await api.drive(['100 Cambridge St 02114','700 Boylston St Boston']);
 assert.deepEqual(paths.slice(4),['/v1/geocode/search','/v1/geocode/search','/v1/routing']);
});
