'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const fixtures={
 '800 BOYLSTON ST':[['BOSTON','02199',-71.0826,42.3472]],
 '700 BOYLSTON ST':[['BOSTON','02116',-71.0782,42.3493]],
 '100 CAMBRIDGE ST':[['BOSTON','02114',-71.0617,42.361],['BOSTON','02129',-71.0679,42.375]],
 '1961 CENTRE ST':[['WEST ROXBURY','02132',-71.15719,42.28334]]
};
function harness(){
 const routes={},seen=[];
 const express=()=>({get(){},post(k,...h){routes[k]=h.at(-1)},use(){},listen(){}});express.json=()=>()=>{};
 vm.runInNewContext(fs.readFileSync(path.join(root,'server.js'),'utf8'),{
   process:{env:{CENSUS_BACKUP_GEOCODING:'true',CENSUS_CITY_OR_ZIP_QUOTES:'true'}},URL,AbortSignal,console:{log(){},error(){},warn(){}},
   require:id=>id==='express'?express:id==='stripe'?function(){}:require(id.startsWith('.')?path.resolve(root,id):id),
   async fetch(value){const u=new URL(value);seen.push(u);
    if(u.hostname==='geocoding.geo.census.gov'){
     const st=u.searchParams.get('street').toUpperCase(),zip=u.searchParams.get('zip');
     return {ok:true,json:async()=>({result:{addressMatches:(fixtures[st]||[]).filter(x=>!zip||x[1]===zip).map(([city,zip,x,y])=>({
       matchedAddress:st+', '+city+', MA, '+zip,addressComponents:{city,state:'MA',zip},coordinates:{x,y}}))}})};
    }
    if(u.hostname==='router.project-osrm.org')return {ok:true,json:async()=>({code:'Ok',routes:[{distance:15000,duration:900}]})};
    return {ok:false,status:503};
   }
 });
 return {seen,async quote(from,to,stops){let code=200,body;await routes['/api/quote']({body:{from,to,tier:'luxury',stops}},
  {setHeader(){},status(n){code=n;return this},json(o){body=JSON.parse(JSON.stringify(o));}});return {code,body}}};
}
test('quotes same route whether street lookup uses city or ZIP',async()=>{
 const city=harness(),zip=harness();
 const a=await city.quote('800 Boylston St, Boston','1961 Centre St, West Roxbury');
 const b=await zip.quote('800 Boylston St 02199','1961 Centre St, 02132');
 assert.equal(a.code,200);assert.deepEqual(a,b);
 const firstCity=city.seen.find(u=>u.hostname==='geocoding.geo.census.gov').searchParams;
 const firstZip=zip.seen.find(u=>u.hostname==='geocoding.geo.census.gov').searchParams;
 assert.equal(firstCity.has('city'),true);assert.equal(firstCity.has('zip'),false);
 assert.equal(firstZip.has('city'),false);assert.equal(firstZip.has('zip'),true);
});
test('ambiguous addresses do not route or charge before a ZIP is selected',async()=>{
 const a=harness();
 const r=await a.quote('800 Boylston St, Boston','100 Cambridge St, Boston');
 assert.equal(r.code,422);assert.equal(r.body.code,'ADDRESS_NEEDS_ZIP');assert.deepEqual(r.body.zipOptions,['02114','02129']);
 assert.equal(a.seen.some(x=>x.hostname==='router.project-osrm.org'),false);
 const one=harness(),two=harness();
 assert.equal((await one.quote('800 Boylston St 02199','100 Cambridge St 02114')).code,200);
 assert.equal((await two.quote('800 Boylston St 02199','100 Cambridge St 02129')).code,200);
 assert.notEqual(one.seen.find(x=>x.hostname==='router.project-osrm.org').pathname,
  two.seen.find(x=>x.hostname==='router.project-osrm.org').pathname);
});
test('wrong ZIP fails safely and wrong number is not silently redirected',async()=>{
 for(const invalid of ['800 Boylston St 02116','801 Boylston St 02199']){
  const a=harness();const r=await a.quote(invalid,'1961 Centre St 02132');
  assert.equal(r.code,422);assert.equal(r.body.code,'ADDRESS_NEEDS_DETAIL');
 }
});
test('website displays ambiguity guidance, not an automatic or manual-booking price',()=>{
 const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
 const src=html.slice(html.indexOf("['ADDRESS_NEEDS_ZIP','ADDRESS_NEEDS_DETAIL'].includes(data.code)"));
 assert.match(src.slice(0,1000),/setManualQuoteButton\(false\)/);
 assert.match(src.slice(0,1000),/Añade el ZIP correcto/);
 assert.match(src.slice(0,1000),/zips.join/);
});
test('complete street input normalizes commas, suffix and state without changing original ZIP or ambiguous partial inputs',()=>{
 const {canonicalCompleteAddress}=require('./census-geocoder');
 const expected='800 Boylston St, Boston, MA 02199';
 for(const input of [expected,'800 Boylston Street Boston Massachusetts 02199','800 Boylston St Boston MA 02199','800 Boylston Street, Boston, Massachusetts 02199'])
   assert.equal(canonicalCompleteAddress(input),expected);
 for(const partial of ['100 Cambridge St, Boston','800 Boylston St 02199','Logan Terminal A','Hyatt Regency Boston Harbor'])
   assert.equal(canonicalCompleteAddress(partial),partial);
 assert.equal(canonicalCompleteAddress('800 Boylston St Boston MA 02116'),'800 Boylston St, Boston, MA 02116');
});
test('equivalent complete addresses share exactly one driving route and identical fare',async()=>{
 const a=harness();
 const from='800 Boylston St, Boston, MA 02199',to='1961 Centre St, West Roxbury, MA 02132';
 const first=await a.quote(from,to);
 const second=await a.quote('800 Boylston Street Boston Massachusetts 02199',to);
 assert.equal(first.code,200);assert.deepEqual(first,second);
 assert.equal(a.seen.filter(u=>u.hostname==='router.project-osrm.org').length,1);
});
