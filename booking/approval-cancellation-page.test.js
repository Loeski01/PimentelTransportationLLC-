'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {cancellationLink,cancellationEmailText}=require('./approval-cancellation-link');
const {createCancellationGrant}=require('./approval-cancellation');
const ref='PT-TEST-CANCEL-001',token=createCancellationGrant(ref).token;
const html=fs.readFileSync(path.join(__dirname,'../cancelar-reserva.html'),'utf8');
test('secure link pins domain, token only in fragment, bilingual copy',()=>{
 const link=new URL(cancellationLink({reference:ref,token,expectedLivemode:true}));
 assert.equal(link.hostname,'loeski01.github.io');assert.equal(link.search,'');assert.match(link.hash,new RegExp(token));
 assert.equal(new URL(cancellationLink({reference:ref,token,expectedLivemode:false})).hostname,'pimentel-stripe-sandbox-preflight.onrender.com');
 assert.match(cancellationEmailText({reference:ref,token,expectedLivemode:true}),/verificar|reembolso/);
 assert.throws(()=>cancellationLink({reference:ref,token:'wrong',expectedLivemode:true}));
 assert.match(html,/connect-src https:\/\/pimenteltransportationllc.onrender.com/);
 assert.doesNotMatch(html,/https?:\/\/[^/]*analytics/);
});
async function page({valid=true,failCancellation=false}={}){
 const ids=['language','title','reference','status','preview','confirm'];const elements=Object.fromEntries(ids.map(k=>[k,{textContent:'',hidden:false,disabled:false}]));
 const calls=[],historyCalls=[];const hash=valid?'#'+new URLSearchParams({reference:ref,token}):'';
 vm.runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1],{
  document:{getElementById:id=>elements[id],documentElement:{lang:'en'}},
  location:{hostname:'loeski01.github.io',pathname:'/PimentelTransportationLLC-/cancelar-reserva.html',hash},
  history:{replaceState:(...args)=>historyCalls.push(args)},URLSearchParams,Intl,AbortSignal,
  fetch:async(url,o)=>{
   calls.push({url,body:JSON.parse(o.body)});
   if(url.endsWith('/cancel-preview'))return {ok:true,json:async()=>({reference:ref,action:'cancel_and_refund',refundCents:4000,refundPercent:50})};
   if(failCancellation)return {ok:false,status:503};
   return {ok:true,json:async()=>({reference:ref,action:'cancel_and_refund',refundCents:4000,status:'request_received'})};
  }
 });
 await new Promise(r=>setImmediate(r));
 return {elements,calls,historyCalls};
}
test('opening emailed link only previews, shows refund, erases fragment; explicit button sends one cancellation',async()=>{
 const p=await page();
 assert.equal(p.calls.length,1);assert.match(p.calls[0].url,/cancel-preview$/);
 assert.equal(p.historyCalls[0][2],'/PimentelTransportationLLC-/cancelar-reserva.html');
 assert.match(p.elements.preview.textContent,/\$40\.00/);assert.equal(p.elements.confirm.hidden,false);
 await p.elements.confirm.onclick();await p.elements.confirm.onclick();
 assert.equal(p.calls.length,2);assert.match(p.calls[1].url,/\/cancel$/);assert.equal(p.calls[1].body.confirmCancellation,true);
 assert.match(p.elements.status.textContent,/received/);assert.equal(p.elements.confirm.hidden,true);
});
test('missing link causes no request and uncertain cancellation does not resubmit',async()=>{
 const invalid=await page({valid:false});assert.equal(invalid.calls.length,0);
 const p=await page({failCancellation:true});await p.elements.confirm.onclick();await p.elements.confirm.onclick();
 assert.equal(p.calls.length,2);assert.match(p.elements.status.textContent,/could not be verified/);
});
