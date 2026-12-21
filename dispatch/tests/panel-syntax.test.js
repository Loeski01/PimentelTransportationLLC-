const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');

test('private driver panel inline scripts parse as JavaScript',()=>{
 const html=fs.readFileSync(path.join(__dirname,'..','private-panel.html'),'utf8');
 const scripts=[...html.matchAll(/<script\b[^>]*>([^]*?)<\/script>/gi)].map(m=>m[1]).filter(Boolean);
 assert.ok(scripts.length>0,'expected at least one inline script');
 for(const script of scripts) assert.doesNotThrow(()=>new vm.Script(script,{filename:'private-panel.html'}));
});

test('driver panel does not display fare or payment fields',()=>{
 const html=fs.readFileSync(path.join(__dirname,'..','private-panel.html'),'utf8');
 assert.doesNotMatch(html,/fare_cents|payment_intent|card_number/i);
});

test('dispatch driver API excludes fare and payment columns',()=>{
 const router=fs.readFileSync(path.join(__dirname,'..','router.js'),'utf8');
 const start=router.indexOf("router.get('/driver/trips'");
 const end=router.indexOf("router.post('/driver/trips/:id/arrive'",start);
 assert.ok(start>=0&&end>start,'driver trips endpoint must exist');
 const endpoint=router.slice(start,end);
 assert.match(endpoint,/SELECT id,passenger_surname,passenger_phone,pickup_address,destination_address,pickup_at,on_my_way_at,arrived_at,status,manual_service_type,manual_duration_minutes,stops,driver_operational_details,\s*.+? AS no_show_wait_minutes/);
 assert.doesNotMatch(endpoint,/fare_cents|payment_intent|SELECT \*/i);
});

test('driver trip query remains restricted to logged-in driver',()=>{
 const router=fs.readFileSync(path.join(__dirname,'..','router.js'),'utf8');
 const start=router.indexOf("router.get('/driver/trips'");
 const end=router.indexOf("router.post('/driver/trips/:id/arrive'",start);
 const endpoint=router.slice(start,end);
 assert.match(endpoint,/requireDriver/);
 assert.match(endpoint,/WHERE driver_id=\$1/);
 assert.match(endpoint,/\[req\.driver\.id\]/);
});

test('no-show countdown refreshes driver actions automatically at zero',()=>{
 const html=fs.readFileSync(path.join(__dirname,'..','private-panel.html'),'utf8');
 assert.match(html,/if\(!remaining\)\{clearInterval\(interval\);if\(wasWaiting\)loadDriver\(\)\.catch\(e=>msg\(e\.message\)\)\}/);
});


test('welcome sign uses passenger surname and company branding',()=>{
 const html=fs.readFileSync(path.join(__dirname,'..','private-panel.html'),'utf8');
 assert.match(html,/Cartel de bienvenida/);
 assert.match(html,/<dialog id="welcomeSign"/);
 assert.match(html,/#welcomeSign\s*\{[^}]*background: black;[^}]*color: white;/);
 assert.match(html,/src="\/welcome-logo\.png" alt="Pimentel Transportation LLC"/);
 assert.match(html,/el\('welcomeSurname'\)\.textContent=t\.passenger_surname\.toUpperCase\(\)/);
 assert.match(html,/el\('welcomeSign'\)\.showModal\(\)/);
 assert.match(html,/<form method="dialog">\s*<button[^>]*aria-label="Cerrar cartel"/);
 assert.doesNotMatch(html,/window\.open\('','_blank'\)/);
});

test('driver offers explicit start and finish trip actions',()=>{
 const html=fs.readFileSync(path.join(__dirname,'..','private-panel.html'),'utf8');
 assert.match(html,/started:\['completed'\]/);
 assert.match(html,/accepted:\(t\.on_my_way_at&&t\.arrived_at\?\['started','no_show'\]:\[\]\)/);
 assert.match(html,/started:'Iniciar viaje'/);
 assert.match(html,/completed:'Finalizar viaje'/);
});

test('driver navigation includes Google Maps, Apple Maps and Waze',()=>{
 const html=fs.readFileSync(path.join(__dirname,'..','private-panel.html'),'utf8');
 assert.match(html,/google\.com\/maps\/dir/);
 assert.match(html,/maps\.apple\.com/);
 assert.match(html,/waze\.com\/ul/);
});


test('installable driver app includes manifest and iPhone home-screen metadata',()=>{
 const html=fs.readFileSync(path.join(__dirname,'..','private-panel.html'),'utf8');
 const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'..','manifest.webmanifest'),'utf8'));
 const icon=fs.readFileSync(path.join(__dirname,'..','app-icon.svg'),'utf8');
 const app=fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8');
 assert.match(html,/rel="manifest" href="\/manifest\.webmanifest"/);
 assert.match(html,/apple-mobile-web-app-capable/);
 assert.equal(manifest.start_url,'/panel');
 assert.equal(manifest.display,'standalone');
 assert.match(icon,/<svg /);
 assert.match(app,/app\.get\('\/manifest\.webmanifest'/);
 assert.match(app,/app\.get\('\/app-icon\.svg'/);
});


test('installed app restores only server-validated sessions',()=>{
 const html=fs.readFileSync(path.join(__dirname,'..','private-panel.html'),'utf8');
 const login=fs.readFileSync(path.join(__dirname,'..','login.js'),'utf8');
 assert.match(html,/api\('\/auth\/session'\)/);
 assert.match(html,/restoreSession\(\)/);
 assert.match(login,/router\.get\('\/session'/);
 assert.match(login,/req\.session\.role==='driver'/);
 assert.match(login,/active=TRUE/);
 assert.match(login,/authenticated:false/);
});


test('logout destroys server session and clears browser session cookie',()=>{
 const login=fs.readFileSync(path.join(__dirname,'..','login.js'),'utf8');
 assert.match(login,/req\.session\.destroy/);
 assert.match(login,/res\.clearCookie\('dispatch_sid',\{path:'\/'\}\)/);
});


test('expired no-show countdown does not cause an endless refresh loop',()=>{
 const html=fs.readFileSync(path.join(__dirname,'..','private-panel.html'),'utf8');
 assert.match(html,/let wasWaiting=false/);
 assert.match(html,/if\(remaining\)wasWaiting=true/);
 assert.match(html,/if\(wasWaiting\)loadDriver\(\)/);
});


test('installed driver app refreshes assignments when returning to foreground or reconnecting',()=>{
 const html=fs.readFileSync(path.join(__dirname,'..','private-panel.html'),'utf8');
 assert.match(html,/addEventListener\('visibilitychange'/);
 assert.match(html,/document\.visibilityState!=='visible'/);
 assert.match(html,/addEventListener\('online'/);
 assert.match(html,/el\('admin'\)\.hidden\?loadDriver:loadAdmin/);
});

test('driver displays backend wait, preserves start, and locks no-show until deadline',async()=>{
 const html=fs.readFileSync(path.join(__dirname,'..','private-panel.html'),'utf8');
 const source=html.slice(html.indexOf('const driverNoShowKey='),html.indexOf('async function restoreSession()'));
 let time=100, current, pending, consent;
 const make=(tag,text='')=>({tag,textContent:text,isConnected:true,style:{},children:[],setAttribute(){},append(...items){this.children.push(...items)},replaceChildren(){this.children=[]}});
 const root=make('root'), others=new Map();
 const ctx=vm.createContext({api:async()=>[current],el:id=>{if(id==='myTrips')return root;if(!others.has(id))others.set(id,make('div'));return others.get(id)},node:make,button:(text,click)=>Object.assign(make('button',text),{click}),document:{createElement:make},dispatchTripRoute:()=>'',textoEstado:()=>'',manualTripLabel:()=>'',hourlyPickupOnly:()=>false,performance:{now:()=>time},Intl,Date,
 setTimeout:fn=>{pending=fn},setInterval:()=>1,clearInterval(){},msg(){},act:fn=>fn(),confirm:text=>{consent=text;return false;}});
 const driver=vm.runInContext(source+'\nloadDriver',ctx);
 const children=()=>root.children.find(x=>x.tag==='section').children;
 const timer=()=>children().find(x=>x.textContent.startsWith('Espera NO-SHOW:'));
 const noShow=()=>children().some(x=>x.tag==='button'&&x.textContent.startsWith('NO-SHOW'));
 for(const minutes of [60,15]){
  current={id:minutes,passenger_surname:'Fixture',status:'accepted',on_my_way_at:'2026-12-09T00:00:00Z',no_show_wait_minutes:minutes};
  await driver();
  await children().find(x=>x.tag==='button'&&x.textContent.startsWith('Llegué')).click();
  assert.match(consent,new RegExp(minutes+' minutos'));
  current={...current,arrived_at:'2026-12-09T00:01:00Z',no_show_remaining_ms:minutes*60000};
  await driver();pending();
  assert.match(timer().textContent,new RegExp(minutes+':00'));
  assert(children().some(x=>x.tag==='button'&&x.textContent==='Iniciar viaje'));
  assert(!noShow());
  if(minutes===60){time+=15*60000;pending();assert.match(timer().textContent,/45:00/);assert(!noShow());}
  current={...current,no_show_remaining_ms:0};
  await driver();
  assert(noShow());
 }
});

test('welcome sign fits one line and recalculates after resizing',()=>{
 const html=fs.readFileSync(path.join(__dirname,'..','private-panel.html'),'utf8');
 assert.match(html,/#welcomeSurname\s*\{[^}]*white-space:\s*nowrap/);
 assert.match(html,/showModal\(\);\s*fitWelcomeSurname\(\)/);
 assert.match(html,/addEventListener\('resize', fitWelcomeSurname\)/);

 const fn=html.match(/function fitWelcomeSurname\(\) \{[\s\S]*?^\}/m)[0];
 const surname={clientWidth:700,textContent:'MONTGOMERY-SANDOVAL',style:{fontSize:''}};
 const dialog={open:true};
 const size=()=>parseFloat(surname.style.fontSize)||160;
 const width=()=>size()*surname.textContent.length*.65;
 const fit=vm.runInNewContext('('+fn+')',{
  el:id=>id==='welcomeSign'?dialog:surname,
  getComputedStyle:()=>({fontSize:size()+'px'}),
  document:{createRange:()=>({selectNodeContents(){},getBoundingClientRect:()=>({width:width()})})}
 });
 fit();
 assert.ok(width()<=698);
 assert.ok((size()+1)*surname.textContent.length*.65>698);
 surname.clientWidth=360;
 fit();
 assert.ok(width()<=358);
 surname.textContent='LEE';
 fit();
 assert.equal(surname.style.fontSize,'');
 dialog.open=false;
 surname.style.fontSize='99px';
 fit();
 assert.equal(surname.style.fontSize,'99px');
});
