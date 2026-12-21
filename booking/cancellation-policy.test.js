'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const start=html.indexOf('const cancellationPolicyVersion=');
const cutoff=html.indexOf(' try{sessionStorage.removeItem(bookingPaymentKey);}',start);
assert.ok(start>=0&&cutoff>start);
const code=html.slice(start,cutoff)+' advance();\n});';
function fixture(method){
 let continued=0, focused=0,invalid=false;
 const e={
  cancellationPolicy:{open:false,querySelector(){return {focus(){focused++;}}}},
  acceptCancellationPolicy:{hidden:true},
  bookingStatus:{textContent:''},submitBooking:{disabled:false},pago:{value:method},pasajeros:{value:"1"},
  unifiedForm:{requestSubmit(){if(!invalid)this.submit({preventDefault(){}});}}
 };
 for(const node of Object.values(e))node.addEventListener=function(type,cb){this[type]=cb;};
 vm.runInNewContext(code,{el:id=>e[id],siteText:(en)=>en,stripePreflight:false,passengerLimit:()=>6,advance(){continued++;}});
 return {e,attempt:()=>e.unifiedForm.requestSubmit(),advance:()=>continued,focused:()=>focused,setInvalid:v=>{invalid=v;}};
}
for(const method of ['now','coordinate','later'])test('explicit acceptance before continuing for '+method,()=>{
 const f=fixture(method);const {e}=f;
 assert.equal(e.cancellationPolicy.open,false);e.acceptCancellationPolicy.click();assert.equal(f.advance(),0);
 f.attempt();assert.equal(f.advance(),0);assert.equal(f.focused(),1);assert.equal(e.cancellationPolicy.open,true);
 e.acceptCancellationPolicy.click();assert.equal(f.advance(),1);assert.equal(e.cancellationPolicy.open,false);
 f.attempt();assert.equal(f.advance(),1);
 e.acceptCancellationPolicy.click();assert.equal(f.advance(),2);
});
test('invalid form on acceptance cannot continue or silently accept on retry',()=>{
 const f=fixture('now');f.attempt();f.setInvalid(true);f.e.acceptCancellationPolicy.click();
 assert.equal(f.advance(),0);f.setInvalid(false);f.attempt();assert.equal(f.advance(),0);
});
test('policy is collapsed by default, bilingual and applies approved windows',()=>{
 assert.match(html,/<details id="cancellationPolicy">\s*<summary><span data-es="Política de cancelación">Cancellation policy/);
 assert.match(html,/at least 24 hours before your scheduled pickup/);
 assert.match(html,/ride is confirmed, 50% of any amount paid is refunded/);
 assert.match(html,/If you cancel before we confirm your ride, or if Pimentel cancels/);
});
test('legacy calculator routes new public round trips through policy-enabled form',()=>{
 const legacy=fs.readFileSync(path.join(root,'calculadora-gps-pimentel.html'),'utf8');
 assert.match(legacy,/roundTripBookingForm'\)\.hidden=!testCalculator\|\|!bookingAvailable/);
 assert.match(legacy,/tripType:'round_trip',from,to,\.\.\.schedule/);
 assert.match(legacy,/if\(!afterTripMode\|\|!currentQuote\)return/);
});
