'use strict';
const base=new URL('./',self.location.href).pathname;
const device=base.split('/')[2];
const name='pimentel-vip-'+device+(device==='vehicle-1'?'-v24':device==='vehicle-2'?'-v10':'-v8');
const app=['','app.mjs','locale.mjs','vip.css','games.mjs','games.css','tour.mjs','manifest.webmanifest',...(['vehicle-1','vehicle-2'].includes(device)?['boston-carousel.mjs']:[])].map(p=>base+p);
const extra=['logo.png','passenger-green-180.png','passenger-green-192.png','passenger-green-512.png',
 'suburban.webp','seaport.webp','logan.webp','new-hampshire.webp','rhode-island.webp','faneuil-hall.webp',
 'suburban1-fenway-park.webp','suburban1-td-garden.webp','suburban1-meet-cesar.webp','suburban1-meet-cesar-es.webp',
 'suburban1-logan-cesar.webp','suburban1-logan-cesar-es.webp','suburban1-escalade-exterior.webp','suburban1-fleet-detail.webp',
 'vip-boston-public-market.webp', 'vip-union-oyster-house.webp', 'vip-neptune-oyster.webp',
 'cash-app.png','venmo.png','zelle.png'].map(f=>'/passenger-assets/'+f);
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(name);
 await cache.addAll(app);
 const photos=['vehicle-1','vehicle-2'].includes(device)?Array.from({length:17},(_,i)=>'/passenger-assets/suburban1-vip-boston-'+String(i+1).padStart(2,'0')+(i<2?'.jpg':'.webp')):[];
 if(device==='vehicle-1')photos.push('/passenger-assets/suburban1-vip-final-cover.jpg',...['suburban','escalade','mercedes','highlander'].map(k=>'/passenger-assets/vip-fleet-'+k+'.webp'));
 await Promise.allSettled([...extra,...photos,base+'qr-booking.png',base+'qr-reviews.png','/passenger-photo-credits'].map(p=>cache.add(p)));
 await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 const prefix='pimentel-vip-'+device+'-';
 await Promise.all((await caches.keys()).filter(k=>k.startsWith(prefix)&&k!==name).map(k=>caches.delete(k)));
 await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
 const {request}=event,url=new URL(request.url);
 if(request.method!=='GET'||url.origin!==location.origin||url.pathname.includes('/preview/')||request.headers.has('range'))return;
 const path=url.pathname;
 if(path===base+'state'){
  event.respondWith((async()=>{
   const cache=await caches.open(name);
   try{const fresh=await fetch(request);if(fresh.ok){await cache.put(path,fresh.clone()).catch(()=>{});return fresh;}return fresh;}
   catch{const saved=await cache.match(path);if(!saved)return Response.error();const headers=new Headers(saved.headers);headers.set('X-VIP-Offline','1');return new Response(await saved.blob(),{headers});}
  })());return;
 }
 if(!app.includes(path)&&!path.startsWith('/passenger-assets/')&&![base+'driver-contact-qr.png',base+'qr-booking.png',base+'qr-reviews.png','/passenger-photo-credits'].includes(path))return;
 event.respondWith((async()=>{
  const cache=await caches.open(name);
  try{const response=await fetch(request);if(response.ok&&response.status===200){await cache.put(path,response.clone()).catch(()=>{});return response;}return (await cache.match(path))??response;}
  catch{return (await cache.match(path))??Response.error();}
 })());
});
