'use strict';
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {createServer}=require('node:net');
const {test}=require('node:test');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');

test('QA quote HTTP entrypoint keeps fare rules and orders Geoapify stopovers', {timeout:12000},async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pimentel-geo-http-'));
 const preload=path.join(dir,'mock.cjs');
 fs.writeFileSync(preload,`
  const assert=require('node:assert/strict');
  global.fetch=async(url)=>{
   const u=new URL(url);
   assert.equal(u.origin,'https://api.geoapify.com'); // No network requests leave this process.
   const points=u.searchParams.get('waypoints').split('|');
   assert.equal(u.searchParams.get('optimize_stops'),'false');
   if(points.length===3){
    assert.equal(points[1],'42.328582364588,-71.083286261627');
   }
   const distance=points.length===3?25000:16000, time=points.length===3?2400:1800;
   const legs=Array.from({length:points.length-1},()=>({distance:distance/(points.length-1),time:time/(points.length-1)}));
   return {ok:true,json:async()=>({features:[{properties:{distance,time,distance_units:'Meters',legs}}]})};
  };
 `);
 const ports=createServer().listen(0,'127.0.0.1');
 await once(ports,'listening');
 const port=ports.address().port;
 await new Promise(resolve=>ports.close(resolve));
 const child=spawn(process.execPath,['--require',preload,'server.js'],{
  cwd:path.resolve(__dirname,'..'),
  env:{PATH:process.env.PATH,PORT:String(port),STRIPE_SECRET_KEY:'sk_test_local_mock_only',
   RENDER_SERVICE_NAME:'pimentel-stripe-sandbox-preflight',STRIPE_BOOKING_SANDBOX:'true',
   GEOAPIFY_QA_ENABLED:'true',GEOAPIFY_QA_API_KEY:'fake-local-test-key',
   STRIPE_QA_TOKEN:'a'.repeat(64),STRIPE_QA_EMAIL:'qa-'+'b'.repeat(24)+'@example.test'}
 });
 t.after(()=>{child.kill();fs.rmSync(dir,{recursive:true,force:true})});
 await new Promise((resolve,reject)=>{
  child.once('error',reject); child.once('exit',code=>reject(Error('QA writer exit '+code)));
  child.stdout.on('data',data=>{if(String(data).includes('Payment server listening'))resolve()});
 });
 const base='http://127.0.0.1:'+port;
 const post=async(url,payload)=>{
  const response=await fetch(base+url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const data=await response.json();
  assert.equal(response.status,200,JSON.stringify(data));
  return data;
 };
 const home=await (await fetch(base+'/')).text();
 assert.match(home,/Geoapify/);
 assert.doesNotMatch(home,/fake-local-test-key/);
 const airport='Boston Logan International Airport';
 const rox='149 Dudley St, Roxbury, MA 02119';
 const west='1961 Centre St, West Roxbury, MA 02132';
 const exact=await post('/api/quote',{from:rox,to:airport,tier:'luxury'});
 assert.equal(exact.amount,8000);
 assert.equal(exact.minutes,30);
 const round=await post('/api/round-trip-quote',{from:airport,to:west,tier:'luxury',date:'2027-01-05',time:'12:00',returnDate:'2027-01-06',returnTime:'12:00'});
 assert.equal(round.totalCents,16000);
 const direct=await post('/api/quote',{from:airport,to:west,tier:'luxury'});
 const detour=await post('/api/quote',{from:airport,to:west,tier:'luxury',stops:[rox]});
 assert.deepEqual(detour.stops,[rox]);
 assert.ok(detour.amount>direct.amount);
 assert.ok(detour.miles>direct.miles);
 assert.equal(detour.minutes,40);
 const regular=await post('/api/quote',{from:rox,to:west,tier:'comfort'});
 assert.ok(regular.amount>0);
 assert.equal(regular.minutes,30);
});
