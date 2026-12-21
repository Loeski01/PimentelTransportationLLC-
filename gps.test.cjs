const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
function backend(fetch, stripeCreate, env={}){
 const routes={}; const app={use(){},get(){},post(path,...handlers){routes[path]=handlers.at(-1);},listen(){}};
 const express=()=>app; express.json=()=>()=>{}; express.raw=()=>()=>{};
 const context=vm.createContext({require:n=>n==='express'?express:n==='stripe'?function(){return {checkout:{sessions:{create:stripeCreate}}};}:n==='node:timers/promises'?{setTimeout:async()=>{}}:require(n),fetch,AbortSignal,URL,console,process:{env:{...env,...(stripeCreate?{STRIPE_SECRET_KEY:'sk_test_mock'}:{})}}});
 vm.runInContext(fs.readFileSync('server.js','utf8'),context);
 return async(body,path='/api/quote')=>{let status=200,data;const res={setHeader(){},status(n){status=n;return this;},json(d){data=d;}}; await routes[path]({body},res);return {status,data};};
}
const place={lat:'42',lon:'-71',display_name:'Boston'};
test('Stripe webhook configuration can register raw middleware without disrupting the quote server',async()=>{
 const quote=backend(async()=>{throw Error('No network expected')},
  async()=>{throw Error('No Stripe checkout expected')},
  {STRIPE_BOOKING_WEBHOOK_SECRET:'isolated-webhook-fixture'});
 assert.equal((await quote({from:'',to:''})).status,400);
});

test('quote computes cents, caches repeated requests and rejects invalid input',async()=>{
 let calls=0; const quote=backend(async()=>({ok:true,json:async()=>++calls<=2?[place]:{code:'Ok',routes:[{distance:16093.44,duration:1200}]}}));
 const first=await quote({from:'Boston',to:'Woburn'});
 assert.equal(first.status,200);assert.equal(first.data.amount,8000);
 assert.equal((await quote({from:'Boston',to:'Woburn'})).data.amount,8000);assert.equal(calls,3);
 assert.equal((await quote({from:'',to:'Woburn'})).status,400);
});
test('Comfort and Luxury tiers quote independently and reject unknown categories',async()=>{
 const service=()=>{let calls=0;return backend(async()=>({ok:true,json:async()=>++calls<=2?[place]:{code:'Ok',routes:[{distance:16093.44,duration:1200}]}}));};
 const luxury=await service()({from:'Boston',to:'Woburn',tier:'luxury'});
 const comfort=await service()({from:'Boston',to:'Woburn',tier:'comfort'});
 assert.equal(luxury.status,200);assert.equal(luxury.data.amount,8000);
 assert.equal(comfort.status,200);assert.equal(comfort.data.amount,6450);
 assert.equal(comfort.data.tier,'comfort');
 assert.equal((await service()({from:'Boston',to:'Woburn',tier:'unknown'})).status,400);
});
test('missing address, provider failure, timeout, no route, malformed route are explicit errors',async()=>{
 for(const [fetch,status,code] of [
 [async()=>({ok:true,json:async()=>[]}),422,'ADDRESS_NOT_FOUND'],
 [async()=>({ok:false}),503,'MAP_UNAVAILABLE'],
 [async()=>{throw Object.assign(new Error(),{name:'TimeoutError'});},504,'QUOTE_TIMEOUT'],
 ...[{code:'NoRoute'},{code:'Ok',routes:[{distance:null,duration:2}]}].map(route=>{
 let calls=0;return [async()=>({ok:true,json:async()=>++calls<=2?[place]:route}),route.code==='NoRoute'?422:502,route.code==='NoRoute'?'NO_ROUTE':'MAP_ERROR'];})
 ]) {const result=await backend(fetch)({from:'A',to:'B'});assert.equal(result.status,status);assert.equal(result.data.code,code);}
});
function frontend(fetch,location={}){
 const elements={};const element=id=>elements[id]??=( {value:({from:'Boston',to:'Woburn',tipChoice:'0',tripType:'one_way',paymentKind:'ride',customerName:'Test rider',phone:'6175550100'})[id]||'',style:{},setAttribute(name,value){this[name]=value;},addEventListener(event,fn){this[event]=fn;}} );
 const context=vm.createContext({document:{getElementById:element,documentElement:{},addEventListener(){}},fetch,window:{location:{search:'',...location,assign(url){elements.redirect=url;}}},URL,AbortController,AbortSignal,URLSearchParams,Intl,TypeError,setTimeout,clearTimeout});
 const html=fs.readFileSync('calculadora-gps-pimentel.html','utf8');
 for(const [,script] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) vm.runInContext(script,context);
 return {elements,element};
}
test('browser uses only backend, renders result and restores button',async()=>{
 const {element}=frontend(async(url,opts)=>{assert.equal(url,'https://pimenteltransportationllc.onrender.com/api/quote');assert.equal(opts.method,'POST');return {ok:true,json:async()=>({miles:10,minutes:20,base:35,mileage:35,time:10,airportFee:0,amount:8000})};});
 await element('calculate').click();assert.equal(element('total').textContent,'$80.00');assert.equal(element('calculate').disabled,false);
});
test('browser restores button and hides result on timeout, network, backend and malformed responses',async()=>{
 for(const fetch of [async()=>{throw Object.assign(new Error(),{name:'AbortError'});},async()=>{throw new TypeError();},async()=>({ok:false,json:async()=>({error:'No route'})}),async()=>({ok:true,json:async()=>({})})]){
 const {element}=frontend(fetch);await element('calculate').click();assert.equal(element('calculate').disabled,false);assert.equal(element('result').style.display,'none');assert.equal(element('status').className,'status error');
 }
});
test('server passes one shared 10 second deadline through all map calls',async()=>{
 const signals=[];let calls=0;
 const quote=backend(async(_,opts)=>{signals.push(opts.signal);return {ok:true,json:async()=>++calls<=2?[place]:{code:'Ok',routes:[{distance:0,duration:0}]}};});
 assert.equal((await quote({from:'A',to:'B'})).status,200);
 assert.equal(signals.length,3);assert.ok(signals.every(signal=>signal===signals[0]));
});

test('pay-later link preserves addresses and selects the booking preference',async()=>{
 const {element}=frontend(async()=>({ok:true,json:async()=>({miles:10,minutes:20,base:35,mileage:35,time:10,airportFee:0,amount:8000})}));
 await element('calculate').click();
 const url=new URL(element('payLater').href);
 assert.equal(url.searchParams.get('payment'),'after_trip');
 assert.equal(url.searchParams.get('from'),'Boston');
 assert.equal(url.hash,'#reserva');
});
test('unified booking has selectable tiers, separate contact links and payment options',()=>{
 const html=fs.readFileSync('index.html','utf8');
 assert.match(html,/name="tier" value="luxury" checked/);
 assert.match(html,/name="tier" value="comfort"/);
 assert.match(html,/id="unifiedForm"/);
 assert.match(html,/tier:selectedTier\(\)/);
 assert.match(html,/value="later">Pay after trip<\/option>/);
 assert.match(html,/href="tel:\+16175188281"/);
 assert.match(html,/href="sms:\+16177855657"/);
});

const sampleQuote={miles:10,minutes:20,base:35,mileage:35,time:10,airportFee:0,amount:8000};
const booking={from:'Boston',to:'Woburn',customerName:'Test rider',phone:'6175550100',expectedFareCents:8000};
function paymentBackend(create){let count=0;return backend(async()=>({ok:true,json:async()=>++count<=2?[place]:{code:'Ok',routes:[{distance:16093.44,duration:1200}]}}),create);}
test('Stripe calculates percentages and custom tips server-side and tip-only never charges the ride',async()=>{
 for(const [tip,kind,expected] of [[{tipPercent:0},'ride',[8000]],[{tipPercent:10},'ride',[8000,800]],[{tipPercent:15},'ride',[8000,1200]],[{tipPercent:20},'ride',[8000,1600]],[{tipCents:1234},'ride',[8000,1234]],[{tipCents:1234},'tip_only',[1234]]]){
  let session;
  const request=paymentBackend(async payload=>{session=payload;return {url:'https://checkout.stripe.com/c/pay/mock'};});
  const result=await request({...booking,...tip,paymentKind:kind,amount:1},'/api/create-checkout-session');
  assert.equal(result.status,200);assert.deepEqual(Array.from(session.line_items,x=>x.price_data.unit_amount),expected);
 }
});
test('Stripe rejects invalid gratuities, unsupported percentages, stale fare and zero tip-only payments',async()=>{
 let calls=0; const request=paymentBackend(async()=>{calls++;return {};});
 for(const tip of [{tipCents:-1},{tipCents:1.5},{tipCents:100001},{tipPercent:100},{tipPercent:'20'},{tipPercent:20,tipCents:100},{paymentKind:'unknown'},{paymentKind:'tip_only',tipCents:0}]){
  const result=await request({...booking,...tip},'/api/create-checkout-session');assert.equal(result.status,400);
 }
 assert.equal((await request({...booking,expectedFareCents:1},'/api/create-checkout-session')).status,409);
 assert.equal(calls,0);
});
test('tip changes update payment preview and reservation link; custom values are validated',async()=>{
 const {element}=frontend(async()=>({ok:true,json:async()=>sampleQuote}));
 await element('calculate').click();
 element('tipChoice').value='20';element('tipChoice').change();
 assert.equal(element('tipTotal').textContent,'$16.00');assert.equal(element('paymentTotal').textContent,'$96.00');
 assert.equal(new URL(element('payLater').href).searchParams.get('tip'),'20');
 element('paymentKind').value='tip_only';element('paymentKind').change();assert.equal(element('paymentTotal').textContent,'$16.00');
 element('tipChoice').value='custom';element('customTip').value='12.34';element('tipChoice').change();assert.equal(element('tipTotal').textContent,'$12.34');
 element('customTip').value='-1';element('customTip').input();assert.equal(element('checkout').disabled,true);
});
test('checkout sends selected tip and server fare, and restores controls on payment failure',async()=>{
 const {element}=frontend(async(url,opts)=>{
  if(url.endsWith('/api/quote'))return {ok:true,json:async()=>sampleQuote};
  const payload=JSON.parse(opts.body);assert.equal(payload.tipPercent,15);assert.equal(payload.expectedFareCents,8000);assert.equal(payload.paymentKind,'tip_only');
  return {ok:false,json:async()=>({error:'Payment unavailable'})};
 },{search:'?mode=after_trip'});
 await element('calculate').click();element('tipChoice').value='15';element('tipChoice').change();element('paymentKind').value='tip_only';element('paymentKind').change();
 await element('checkout').click();assert.equal(element('checkoutStatus').textContent,'Payment unavailable');assert.equal(element('checkout').disabled,false);assert.equal(element('from').disabled,false);
});

test('resolved addresses are reused across service tiers and reverse trips',async()=>{
 let geocodes=0;
 const request=backend(async url=>({ok:true,json:async()=>url.includes('/search?')?(geocodes++,[place]):{code:'Ok',routes:[{distance:16093.44,duration:1200}]}}));
 for(const body of [{from:'Boston',to:'Woburn'},{from:'Boston',to:'Woburn',tier:'comfort'},{from:'woburn',to:'  BOSTON  '}])assert.equal((await request(body)).status,200);
 assert.equal(geocodes,2);
});
test('provider rate limit stops subsequent geocoder calls during cooldown',async()=>{
 let calls=0;
 const request=backend(async()=>{calls++;return {ok:false,status:429,headers:{get:()=> '120'}};});
 assert.equal((await request({from:'Boston',to:'Woburn'})).data.code,'MAP_RATE_LIMIT');
 assert.equal((await request({from:'Cambridge',to:'Logan'})).data.code,'MAP_RATE_LIMIT');
 assert.equal(calls,1);
});
test('automatic fare waits for both address fields to be completed and does not repeat on blur',()=>{
 const html=fs.readFileSync('index.html','utf8');
 const source=html.slice(html.indexOf(' let timer;\n const type='),html.indexOf(' window.sendUnpricedRequest='));
 let next=0,calls=0;const tasks=new Map(),elements={};
 const el=id=>elements[id]??={value:id==='serviceType'?'transfer':'',disabled:false,events:{},addEventListener(name,fn){(this.events[name]??=[]).push(fn);},click(){calls++;}};
 const fire=(id,event)=>{for(const fn of el(id).events[event]||[])fn();};
 const flush=()=>{for(const [id,fn] of [...tasks]){tasks.delete(id);fn();}};
 vm.runInNewContext(source,{el,quote:null,stopValues:()=>[],sameStops:()=>true,selectedTier:()=> 'luxury',setTimeout(fn){tasks.set(++next,fn);return next;},clearTimeout(id){tasks.delete(id);}});
 el('origen').value='Boston';fire('origen','input');fire('origen','blur');flush();assert.equal(calls,0);
 el('destino').value='Woburn';fire('destino','input');flush();assert.equal(calls,0);
 fire('destino','change');fire('destino','blur');flush();assert.equal(calls,1);
 fire('origen','blur');fire('destino','blur');flush();assert.equal(calls,1);
});

test('round-trip test form sends the quoted schedule once and shows a pending reference',async()=>{
 const origin='http://127.0.0.1:55483';
 const paths=[];
 const {element}=frontend(async(url,options)=>{
  paths.push(new URL(url).pathname);
  const body=JSON.parse(options.body);
  assert.equal(body.returnTime,'11:00');
  if(paths.length===1)return {ok:true,json:async()=>({
   outbound:{miles:10,minutes:20,base:35,mileage:35,time:10,airportFee:0},
   outboundFareCents:8000,returnFareCents:8000,subtotalCents:16000,discountCents:1000,extrasCents:0,totalCents:15000,bookingAvailable:true
  })};
  assert.equal(body.expectedFareCents,15000);
  assert.equal(body.email,'rider@example.test');
  return {status:201,json:async()=>({status:'pending',reference:'PT-TEST1234'})};
 },{origin,pathname:'/test/round-trip-calculator'});
 for(const [id,value] of Object.entries({tripType:'round_trip',outboundDate:'2026-12-01',outboundTime:'14:30',
   returnDate:'2026-12-02',returnTime:'11:00',roundTripBookingEmail:'rider@example.test'}))element(id).value=value;
 await element('calculate').click();
 assert.equal(element('roundTripBookingForm').hidden,false);
 const event={preventDefault(){}};
 await element('roundTripBookingForm').submit(event);
 await element('roundTripBookingForm').submit(event);
 assert.deepEqual(paths,['/api/round-trip-quote','/api/test/round-trip-request']);
 assert.match(element('roundTripBookingStatus').textContent,/PT-TEST1234/);
});

test('geocoder falls back on an upstream outage, avoids revisiting the failed host, and stays on the exact street',async()=>{
 const seen=[];
 const request=backend(async(url,opts)=>{
  const parsed=new URL(url);
  seen.push([parsed.hostname,opts.signal]);
  if(parsed.hostname==='nominatim.openstreetmap.org')return {ok:false,status:629};
  if(parsed.hostname==='photon.komoot.io'){
   const airport=parsed.searchParams.get('q').includes('Logan');
   const entry=(properties,coordinates)=>({properties,geometry:{coordinates}});
   return {ok:true,json:async()=>({features:airport?[
    entry({countrycode:'US',state:'Massachusetts',type:'house',osm_value:'hotel',name:'Airport Hotel'},[-71.1,42.4]),
    entry({countrycode:'US',state:'Massachusetts',type:'house',osm_value:'aerodrome',name:'Logan International Airport'},[-71,42.36])
   ]:[
    entry({countrycode:'US',state:'MA',type:'house',city:'Boston',housenumber:'1',street:'Newbury Road'},[-71.09,42.35]),
    entry({countrycode:'US',state:'Massachusetts',type:'house',city:'Boston',housenumber:'1',street:'Newbury St.'},[-71.07,42.35])
   ]})};
  }
  assert.match(url,/-71,42\.36;-71\.07,42\.35/);
  return {ok:true,json:async()=>({code:'Ok',routes:[{distance:16093.44,duration:1200}]})};
 });
 const result=await request({from:'Boston Logan International Airport',to:'1 Newbury Street, Boston, MA'});
 assert.equal(result.status,200);assert.equal(result.data.airportFee,0);assert.equal(result.data.amount,8000);assert.equal(result.data.pricingRule,'logan_suv_flat');
 assert.deepEqual(seen.map(x=>x[0]),['nominatim.openstreetmap.org','photon.komoot.io','photon.komoot.io','router.project-osrm.org']);
 assert.ok(seen.every(([,signal])=>signal===seen[0][1]));
});

const censusMatch = (matchedAddress='1 NEWBURY ST, BOSTON, MA, 02116',addressComponents={state:'MA',city:'BOSTON',zip:'02116'})=>({matchedAddress,addressComponents,coordinates:{x:-71.071177988641,y:42.352707895179}});
const roundSchedule={date:'2026-12-10',time:'15:00',returnDate:'2026-12-11',returnTime:'11:00'};
test('tertiary backup independently quotes both directions, without forwarding customer or unit information',async()=>{
 const calls=[];
 const request=backend(async (url, options)=>{
  const u=new URL(url);calls.push(u.hostname);
  if(u.hostname==='nominatim.openstreetmap.org')return {ok:false,status:629};
  if(u.hostname==='photon.komoot.io')throw new TypeError('connect failed',{cause:{code:'ECONNREFUSED'}});
  if(u.hostname==='geocoding.geo.census.gov'){
   assert.equal(options.redirect,'error');
   assert.deepEqual(Object.fromEntries(u.searchParams),{street:'1 Newbury Street',city:'Boston',state:'MA',benchmark:'Public_AR_Current',format:'json',zip:'02116'});
   return {ok:true,json:async()=>({result:{addressMatches:[censusMatch()]}})};
  }
  assert.equal(u.hostname,'router.project-osrm.org');
  assert.match(u.pathname,/42\.3631767/);
  assert.match(u.pathname,/42\.352707895179/);
  return {ok:true,json:async()=>({code:'Ok',routes:[{distance:16093.44,duration:1200}]})};
 },undefined,{CENSUS_BACKUP_GEOCODING:'true',ROUND_TRIP_TEST:'true'});
 const trip={from:'Boston Logan International Airport',to:'1 Newbury Street Apt 5, Boston, MA 02116',tier:'luxury',customerName:'Do Not Share',phone:'6175550100'};
 const one=await request(trip);
 assert.equal(one.status,200);assert.equal(one.data.amount,8000);
 const both=await request({...trip,...roundSchedule},'/api/round-trip-quote');
 assert.equal(both.status,200);assert.equal(both.data.totalCents,16000);assert.equal(both.data.discountCents,0);assert.equal(both.data.discountPercent,0);
 assert.deepEqual(calls,['nominatim.openstreetmap.org','photon.komoot.io','geocoding.geo.census.gov','router.project-osrm.org','router.project-osrm.org']);
});
test('Census rejects incomplete, non-street, wrong-city, wrong-street, wrong-house, ZIP and ambiguous addresses',async()=>{
 const {locateWithCensus}=require('./booking/census-geocoder');
 const signal=new AbortController().signal;
 for(const address of ['Logan Terminal E','1 Newbury Street','Passenger name, 1 Newbury Street, Boston, MA','1 Newbury Street at 617-555-0100, Boston, MA 02116']){
  assert.equal(await locateWithCensus(address,signal,()=>assert.fail('must not send this input')),null);
 }
 for(const matches of [
  [censusMatch('1 NEWBURY RD, BOSTON, MA, 02116')],
  [censusMatch('11 NEWBURY ST, BOSTON, MA, 02116')],
  [censusMatch(undefined,{state:'MA',city:'CAMBRIDGE',zip:'02116'})],
  [censusMatch(undefined,{state:'MA',city:'BOSTON',zip:'02117'})],
  [censusMatch(),censusMatch()]
 ]){
  assert.equal(await locateWithCensus('1 Newbury Street, Boston, MA 02116',signal,async()=>({result:{addressMatches:matches}})),null);
 }
});
test('Census is never called when disabled or when the primary provider finds the addresses',async()=>{
 const calls=[];
 const disabled=backend(async url=>{calls.push(new URL(url).hostname);return {ok:false,status:503}});
 assert.equal((await disabled({from:'Boston Logan International Airport',to:'1 Newbury Street, Boston, MA'})).status,503);
 assert.ok(!calls.includes('geocoding.geo.census.gov'));
 const enabled=backend(async url=>{
  const host=new URL(url).hostname;
  assert.notEqual(host,'geocoding.geo.census.gov');
  return {ok:true,json:async()=>host==='nominatim.openstreetmap.org'?[place]:{code:'Ok',routes:[{distance:16093.44,duration:1200}]}};
 },undefined,{CENSUS_BACKUP_GEOCODING:'true'});
 assert.equal((await enabled({from:'Boston Logan International Airport',to:'1 Newbury Street, Boston, MA'})).status,200);
});

test('legacy calculator cannot open checkout without an existing-trip payment link',async()=>{
 let checkoutCalls=0;
 const {element}=frontend(async url=>{
  if(url.endsWith('/api/quote'))return {ok:true,json:async()=>sampleQuote};
  checkoutCalls++;throw Error('Unexpected checkout');
 });
 await element('calculate').click();await element('checkout').click();
 assert.equal(checkoutCalls,0);
 assert.equal(element('legacyAfterTripPayment').hidden,true);
});

test('Westwood station alias and comma-free street work during the geocoder outage',async()=>{
 const queries=[];
 const request=backend(async url=>{
  const u=new URL(url);
  if(u.hostname==='nominatim.openstreetmap.org') return {ok:false,status:503};
  if(u.hostname==='photon.komoot.io') throw new Error('Unavailable');
  if(u.hostname==='geocoding.geo.census.gov'){
   const street=u.searchParams.get('street'),city=u.searchParams.get('city');
   queries.push([street,city,u.searchParams.get('zip')]);
   const match=censusMatch(street+', '+city+', MA',{state:'MA',city,zip:u.searchParams.get('zip')});
   return {ok:true,json:async()=>({result:{addressMatches:[match]}})};
  }
  assert.equal(u.hostname,'router.project-osrm.org');
  return {ok:true,json:async()=>({code:'Ok',routes:[{distance:16093.44,duration:1200}]})};
 },undefined,{CENSUS_BACKUP_GEOCODING:'true'});
 const from='1 Hanover Rd Carlisle MA, USA',to='Route 128 University Avenue Westwood MA';
 const alias=await request({from,to});
 const numbered=await request({from,to:'50 University Ave, Westwood, MA 02090'});
 assert.equal(alias.status,200);
 assert.equal(alias.data.amount,numbered.data.amount);
 assert.deepEqual(queries,[['1 Hanover Rd','Carlisle',null],['50 University Ave','Westwood','02090']]);
 const other=await request({from,to:'Route 128 University Avenue Dedham MA'});
 assert.notEqual(other.status,200);
 assert.equal(queries.length,2);
});

test('website offers exactly four independent vehicle choices including the existing Escalade image',()=>{
 const index=require('node:fs').readFileSync('index.html','utf8');
 const choices=[...index.matchAll(/name="tier" value="([^"]+)"/g)].map(m=>m[1]);
 assert.deepEqual(choices,['luxury','cadillac','sedan','comfort']);
 assert.match(index,/<label class="vehicle-option"><img src="assets\/escalade-2.webp"[^>]*>.*value="cadillac"/);
 assert.match(index,/\$110 per hour/);
});

test('concurrent vehicle quotes and reverse legs reuse lookups without changing fares', async()=>{
 const addresses=new Map();let routes=0;
 const quote=backend(async url=>{
  const u=new URL(url);
  if(u.hostname==='nominatim.openstreetmap.org'){
   const address=u.searchParams.get('q');
   addresses.set(address,(addresses.get(address)||0)+1);
   await new Promise(resolve=>setImmediate(resolve));
   return {ok:true,json:async()=>[{lat:'42.4',lon:address==='Boston'?'-71.06':'-71.10',display_name:address}]};
  }
  assert.equal(u.hostname,'router.project-osrm.org');routes++;
  return {ok:true,json:async()=>({code:'Ok',routes:[{distance:16093.44,duration:1200}]})};
 });
 const from='Boston',to='Woburn';
 const results=await Promise.all([
  ...['luxury','cadillac','sedan','comfort'].map(tier=>quote({from,to,tier})),
  quote({from:to,to:from,tier:'luxury'})
 ]);
 assert.deepEqual(results.map(r=>[r.status,r.data.amount]),[[200,8000],[200,9000],[200,8000],[200,6450],[200,8000]]);
 assert.deepEqual([...addresses],[['Boston',1],['Woburn',1]]);
 assert.equal(routes,2);
 assert.equal((await quote({from,to,tier:'cadillac'})).data.amount,9000);
 assert.equal(routes,2);
});

test('failed shared routing is not cached and a subsequent quote can recover',async()=>{
 let routes=0;
 const quote=backend(async url=>{
  if(new URL(url).hostname==='nominatim.openstreetmap.org')return {ok:true,json:async()=>[place]};
  if(++routes===1)return {ok:false,status:503};
  return {ok:true,json:async()=>({code:'Ok',routes:[{distance:16093.44,duration:1200}]})};
 });
 const args={from:'Boston',to:'Woburn'};
 const results=await Promise.all([quote({...args,tier:'luxury'}),quote({...args,tier:'cadillac'})]);
 assert.deepEqual(results.map(r=>r.status),[503,503]);
 assert.equal(routes,1);
 assert.equal((await quote({...args,tier:'luxury'})).status,200);
 assert.equal(routes,2);
});

test('sedan minimum is enforced after promotion, independently on both legs',async()=>{
 let miles=10;
 const makeQuote=()=>backend(async url=>{
  if(String(url).includes('website-promotion'))return {ok:true,json:async()=>({enabled:true})};
  if(url.includes('search?'))return {ok:true,json:async()=>[place]};
  return {ok:true,json:async()=>({code:'Ok',routes:[{distance:miles*1609.344,duration:1200}]})};
 },undefined,{BOOKING_DISPATCH_PRODUCTION_ENABLED:'true',BOOKING_DISPATCH_URL:'https://dispatch.example.test/booking/intake'});
 const quote=makeQuote();
 const schedule={date:'2026-12-18',time:'10:00',returnDate:'2026-12-18',returnTime:'16:00'};
 const req={from:'Boston',to:'Woburn',tier:'sedan'};
 const floor=await quote(req);
 assert.equal(floor.status,200);assert.equal(floor.data.amount,7500);assert.equal(floor.data.discountCents,500);
 const round=await quote({...req,...schedule},'/api/round-trip-quote');
 assert.equal(round.status,200);assert.equal(round.data.totalCents,15000);assert.equal(round.data.discountCents,1000);
 miles=16;
 const high=await quote({...req,to:'Cambridge'});
 assert.equal(high.data.originalFareCents,10100);assert.equal(high.data.amount,9090);
 miles=101;
 const long=await makeQuote()({...req,to:'New York'});
 assert.equal(long.status,200);assert.equal(long.data.discountCents,0);assert.equal(long.data.promotionExclusion,'suv_over_100_miles');
});

test('Luxury Sedan quotes Logan at $85 in each direction with no surcharge or discount',async()=>{
 const quote=backend(async url=>{
  if(String(url).includes('website-promotion'))return {ok:true,json:async()=>({enabled:true})};
  if(url.includes('search?'))return {ok:true,json:async()=>[{lat:'42.365',lon:'-71.023',display_name:'Fixture'}]};
  return {ok:true,json:async()=>({code:'Ok',routes:[{distance:14484.096,duration:1100}]})};
 },undefined,{BOOKING_DISPATCH_PRODUCTION_ENABLED:'true',BOOKING_DISPATCH_URL:'https://dispatch.example.test/booking/intake'});
 const airport='Boston Logan International Airport',city='Cambridge';
 for(const [from,to] of [[airport,city],[city,airport]]){
  const result=await quote({from,to,tier:'sedan'});
  assert.equal(result.status,200);assert.equal(result.data.amount,8500);
  assert.equal(result.data.airportFee,0);assert.equal(result.data.discountCents,0);
 }
 const round=await quote({from:airport,to:city,tier:'sedan',date:'2026-12-18',time:'10:00',returnDate:'2026-12-18',returnTime:'16:00'},'/api/round-trip-quote');
 assert.equal(round.status,200);assert.equal(round.data.totalCents,17000);
});

test('Boston locality fallbacks preserve street number, ZIP and original input scope',()=>{
 const {alternateBostonStreet}=require('./assets/address-suggestions');
 for(const [input,expected] of [
   ['149 Dudley St, Roxbury, MA','149 Dudley St, Boston, MA'],
   ['1961 Centre St West Roxbury MA 02132','1961 Centre St, Boston, MA 02132'],
   ['1350 Blue Hill Ave, Mattapan, Boston, Massachusetts','1350 Blue Hill Ave, Boston, MA'],
   ['690 Adams St, Dorchester, MA 02122-1234, USA','690 Adams St, Boston, MA 02122-1234, USA'],
   ['12 Sample St, Roxbury, NY',null],['Roxbury, MA',null],
   ['12 Roxbury Rd, Cambridge, MA',null],['12 Sample St, Boston, MA',null],
 ]) assert.equal(alternateBostonStreet(input),expected,input);
});

test('suggestions accept Boston and its neighborhood labels but reject mismatched addresses',()=>{
 const {matchesRequestedAddress}=require('./assets/address-suggestions');
 for(const [n,street,neighborhood,zip] of [
   ['149','Dudley St','Roxbury','02119'],
   ['1961','Centre St','West Roxbury','02132'],
   ['1350','Blue Hill Ave','Mattapan','02126'],
   ['690','Adams St','Dorchester','02122'],
 ]) {
   const q=n+' '+street+', Boston, MA '+zip;
   const p={housenumber:n,street,city:neighborhood,state:'Massachusetts',postcode:zip};
   assert.equal(matchesRequestedAddress(q,p),true);
   assert.equal(matchesRequestedAddress(q,{...p,city:neighborhood+';Boston'}),true);
   assert.equal(matchesRequestedAddress(n+' '+street+', '+neighborhood+', MA '+zip,{...p,city:'Boston'}),true);
   for(const wrong of [{housenumber:'99999'},{street:'Different Rd'},{state:'New York'},{city:'Cambridge'},{postcode:'02222'}])
     assert.equal(matchesRequestedAddress(q,{...p,...wrong}),false,JSON.stringify(wrong));
 }
 assert.equal(matchesRequestedAddress('10 Boston Post Rd, Weston, MA',{housenumber:'10',street:'Boston Post Road',city:'Weston',state:'Massachusetts'}),true);
});

test('quote retries known Massachusetts neighborhoods only after address-not-found, in either field',async()=>{
 const seen=[];
 const makeQuote=()=>backend(async url=>{
   const u=new URL(url),q=u.searchParams.get('q');
   if(u.hostname==='nominatim.openstreetmap.org'){
     seen.push(q);
     return {ok:true,json:async()=>q?.includes('Roxbury')?[]:[place]};
   }
   return {ok:true,json:async()=>({code:'Ok',routes:[{distance:16093.44,duration:1200}]})};
 });
 const quote=makeQuote();
 const original='149 Dudley St, Roxbury, MA', alt='149 Dudley St, Boston, MA';
 assert.equal((await quote({from:original,to:'Woburn'})).data.amount,8000);
 assert.equal((await quote({from:'Woburn',to:original})).data.amount,8000);
 assert.deepEqual(seen,[original,alt,'Woburn']);
 const attempts=seen.length;
 assert.equal((await makeQuote()({from:'12 Sample St, Roxbury, NY',to:'Woburn'})).data.code,'ADDRESS_NOT_FOUND');
 assert.equal(seen.length,attempts+1);
});

test('manual quote does not replace a neighborhood that the provider already recognizes',async()=>{
 const seen=[];
 const makeQuote=()=>backend(async url=>{
   const u=new URL(url),q=u.searchParams.get('q');
   if(q) seen.push(q);
   return {ok:true,json:async()=>q?[place]:{code:'Ok',routes:[{distance:16093.44,duration:1200}]}};
 });
 for(const from of ['1961 Centre St, West Roxbury, MA','1350 Blue Hill Ave, Mattapan, MA','690 Adams St, Dorchester, MA'])
   assert.equal((await makeQuote()({from,to:'Woburn'})).status,200);
 assert.deepEqual(seen,['1961 Centre St, West Roxbury, MA','Woburn','1350 Blue Hill Ave, Mattapan, MA','Woburn','690 Adams St, Dorchester, MA','Woburn']);
});

test('form suggests the exact house after a neighborhood lookup returns no matches, on both fields',async()=>{
 const inputAddress='149 Dudley St, Roxbury, MA 02119';
 const fallback='149 Dudley St, Boston, MA 02119';
 const suggestions=fs.readFileSync('assets/address-suggestions.js','utf8');
 for (const [field,found] of [['origen',true],['destino',true],['origen',false]]) {
   let document,scheduled;
   const requests=[];
   class Element {
     constructor() {this.events={};this.children=[];this.value='';this.hidden=false;}
     before(wrapper) {this.wrapper=wrapper;}
     append(...nodes){this.children.push(...nodes);}
     replaceChildren(){this.children.length=0;}
     get childElementCount(){return this.children.length;}
     setAttribute(){}
     addEventListener(event,fn){this.events[event]=fn;}
     dispatchEvent(event){this.events[event.type]?.(event);}
     focus(){document.activeElement=this;}
   }
   const input=new Element();
   document={activeElement:input,documentElement:{lang:'en'},getElementById:id=>id===field?input:null,createElement:()=>new Element()};
   vm.runInNewContext(suggestions,{document,AbortController,Event,URLSearchParams,
     setTimeout(fn){scheduled=fn;},clearTimeout(){scheduled=null;},
     async fetch(url){
       const q=new URL(url).searchParams.get('q');requests.push(q);
       return {ok:true,json:async()=>({features:q===fallback&&found?[{properties:{
         housenumber:'149',street:'Dudley Street',city:'Roxbury',state:'Massachusetts',postcode:'02119'
       }}]:[]})};
     }
   });
   input.value=inputAddress;
   input.dispatchEvent(new Event('input'));
   await scheduled();
   assert.deepEqual(requests,[inputAddress,fallback]);
   const [,panel]=input.wrapper.children;
   assert.equal(panel.hidden,false);
   const button=panel.children[0].children[0];
   if(found) assert.match(button.textContent,/149 Dudley Street, Roxbury/);
   else assert.equal(button.textContent,'Use address as entered');
   button.events.click();
   assert.equal(input.value,found?button.textContent:inputAddress);
   assert.equal(panel.hidden,true);
 }
});

test('the verified South Boston house never offers the map provider’s Springfield-area ZIP', () => {
 const {knownBostonStreetZipConflict,repairSuggestedAddress,formatAddress,matchesRequestedAddress}=require('./assets/address-suggestions');
 const raw={housenumber:'8',street:'Boston Street',city:'Boston',state:'Massachusetts',postcode:'01125'};
 const fixed=repairSuggestedAddress(raw);
 assert.equal(formatAddress(fixed),'8 Boston Street, South Boston, MA, 02127');
 assert.equal(matchesRequestedAddress('8 Boston Street, Boston, MA 02127',fixed),true);
 assert.equal(knownBostonStreetZipConflict('8 Boston Street, Boston, Massachusetts, 01125'),true);
 assert.equal(knownBostonStreetZipConflict('8 Boston Street, Boston, Massachusetts, 011'),true);
 assert.equal(knownBostonStreetZipConflict('8 Boston St, South Boston, MA 02127'),false);
 assert.equal(knownBostonStreetZipConflict('8 Boston St, Springfield, MA 01125'),false);
 assert.equal(repairSuggestedAddress({...raw,housenumber:'10'}).postcode,'');
 assert.equal(repairSuggestedAddress({...raw,city:'Springfield'}).postcode,'01125');
});
