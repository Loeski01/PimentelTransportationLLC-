'use strict';
// Dedicated, temporary synthetic-device test. No production DB, accounts, bookings,
// notifications or other services are connected, and no location is returned.
const express=require('express'),session=require('express-session'),crypto=require('node:crypto');
const {createLiveGpsRouter}=require('./live-gps');
const config=require('./qa-gps-config');
const host='pimentel-dispatch-review.onrender.com';
const hash=x=>crypto.createHash('sha256').update(String(x||'')).digest('hex');
const match=(x,expected)=>crypto.timingSafeEqual(Buffer.from(hash(x)),Buffer.from(expected));
function makeApp({origin='https://'+host,secure=true,expires=Date.parse(config.expires),settings=config}={}){
 const app=express();app.disable('x-powered-by');app.set('trust proxy',1);
 app.use((req,res,next)=>{res.set({'Cache-Control':'no-store, private','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"});next();});
 let used=false,active=false,finished=false,loginFailures=0,reportCount=0,lastReceived=null;
 const now=()=>Date.now(),expired=()=>now()>=expires;
 app.use(express.json({limit:'8kb'}));
 app.use(session({secret:crypto.randomBytes(32).toString('hex'),name:'pimentel_gps_qa',resave:false,saveUninitialized:false,cookie:{secure,httpOnly:true,sameSite:'strict',maxAge:3600000}}));
 app.get('/health',(_req,res)=>res.json({service:'synthetic-gps-qa',ready:true,isolated:true,expired:expired()}));
 app.get('/ready',(_req,res)=>res.json({service:'synthetic-gps-qa',ready:true,isolated:true,expired:expired()}));
 const privateDriver=(req,res,next)=>{if(expired()||finished||req.session?.role!=='driver'||req.session.userId!=='7')return res.sendStatus(403);req.driver={id:'7'};next();};
 app.post('/qa/login',async(req,res)=>{
  if(expired()||finished||used||loginFailures>=8)return res.sendStatus(403);
  if(!match(req.body?.code,settings.setupHash)){loginFailures++;return res.sendStatus(403);}
  used=true;
  req.session.regenerate(e=>{if(e)return res.sendStatus(503);req.session.role='driver';req.session.userId='7';req.session.save(err=>err?res.sendStatus(503):res.json({ok:true}));});
 });
 const testState=()=>({active:active&&!finished&&!expired(),finished:finished||expired(),reports:reportCount,lastReceivedAt:lastReceived?new Date(lastReceived).toISOString():null,fresh:!!lastReceived&&!finished&&!expired()&&now()-lastReceived<45000});
 app.get('/qa/status',privateDriver,(req,res)=>res.json(testState()));
 app.get('/qa/observe',(req,res)=>match(req.get('authorization')?.replace(/^Bearer /,''),settings.observerHash)?res.json(testState()):res.sendStatus(403));
 app.post('/qa/consent',privateDriver,(req,res)=>{if(req.body?.consent!==true||active)return res.sendStatus(403);active=true;res.json({ok:true});});
 app.post('/qa/finish',privateDriver,(req,res)=>{active=false;finished=true;req.session.destroy(()=>res.json({finished:true}));});
 // Mock with only the isolated synthetic trip. No connection to the dispatch database.
 const db={query:async(sql,args)=>{if(sql.includes('SELECT t.id FROM dispatch_trips')&&Array.isArray(args)&&args[0]==='1'&&args[1]==='7')return{rows:active&&!finished&&!expired()?[{id:'1'}]:[]};return{rows:[]};}};
 const gps=createLiveGpsRouter({db,requireAdmin:(_req,res)=>res.sendStatus(403),requireDriver:privateDriver,enabled:true,pilotDriverIds:'7',traccarEnabled:true,traccarPilotIds:'7'});
 app.use('/dispatch',(req,res,next)=>{
  const path=req.path;
  const external=path==='/live-gps/traccar'&&req.method==='POST';
  const setup=path==='/driver/live-gps/traccar/start'&&req.method==='POST';
  if(!external&&!setup)return res.sendStatus(404);
  if(!active||finished||expired())return res.sendStatus(403);
  if(external)res.on('finish',()=>{if(res.statusCode===200){reportCount++;lastReceived=now();}});
  next();
 },gps);
 app.get('/',(_req,res)=>res.type('html').send(page(origin)));
 app.use((_e,_req,res,_next)=>res.sendStatus(503));
 return app;
}
function page(origin){return `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Prueba GPS privada</title><style>
body{background:#141311;color:#fff9e7;font:18px system-ui;margin:0;padding:24px}main{max-width:480px;margin:auto}h1{color:#efc649}section{border:1px solid #8c7443;border-radius:14px;padding:16px;margin:16px 0}button,input{font:inherit;border-radius:10px;padding:12px;max-width:100%;box-sizing:border-box}button{background:#eac252;color:#17120a;border:0;margin:6px 0;min-height:44px;font-weight:bold}input:not([type=checkbox]){width:100%;background:#282522;color:white;border:1px solid #a58c42}p{line-height:1.5}.warn{color:#ffdd89}button:disabled{opacity:.45}small{display:block}label{display:block}</style><main>
<h1>Pimentel · Prueba GPS</h1><p>Prueba aislada; no es una reserva real. Solo se comprueba si llegan reportes de ubicación desde tu propio iPhone. No hay historial, ni se muestra tu ubicación aquí. Estaciónate y desactiva Traccar al terminar.</p><section id="login"><label>Código privado de entrada<input id="code" type="password" autocomplete="off"></label><button id="enter">Entrar</button></section><section id="consent" hidden><label><input id="agree" type="checkbox"> Autorizo esta prueba de mi GPS durante unos minutos, incluso con la pantalla bloqueada o usando Waze. Puedo pararla cuando quiera.</label><button id="begin">Preparar código de la prueba</button></section><section id="setup" hidden><p><strong>1. URL del servidor:</strong></p><input id="serverUrl" value="${origin}/dispatch/live-gps/traccar" readonly><button id="copyUrl">Copiar URL</button><p><strong>2. Identificador del dispositivo (privado):</strong></p><input id="deviceCode" readonly autocomplete="off"><button id="copyCode">Copiar identificador</button><p>En Traccar, guarda ambos valores, desactiva el almacenamiento sin conexión y activa el seguimiento solo si deseas realizar la prueba. No compartas una captura del identificador.</p></section><section id="status" hidden><p id="report">Esperando reporte.</p><button id="refresh">Actualizar estado</button><button id="finish">Terminar prueba</button><p class="warn">Antes de terminar, apaga «Seguimiento continuo» directamente en Traccar.</p></section><p id="msg" role="status"></p></main><script>
const $=id=>document.getElementById(id);let timer;
const call=async(path,body)=>{const r=await fetch(path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,cache:'no-store'});if(!r.ok)throw Error('No disponible');return r.json()};
$('enter').onclick=async()=>{try{await call('/qa/login',{code:$('code').value.trim()});$('code').value='';$('login').hidden=true;$('consent').hidden=false;$('msg').textContent='Acceso confirmado.'}catch{$('msg').textContent='Código incorrecto, usado o expirado.'}};
$('begin').onclick=async()=>{if(!$('agree').checked){$('msg').textContent='Confirma personalmente el consentimiento.';return}try{await call('/qa/consent',{consent:true});const r=await call('/dispatch/driver/live-gps/traccar/start',{tripId:'1',consent:true,consentVersion:'driver-gps-traccar-v1'});$('deviceCode').value=r.deviceId;$('setup').hidden=false;$('consent').hidden=true;$('status').hidden=false;$('msg').textContent='Configura los dos valores en Traccar. Aún no se recibe GPS.';timer=setInterval(refresh,5000)}catch{$('msg').textContent='No pudo prepararse la prueba. No actives Traccar.'}};
async function copy(id){try{await navigator.clipboard.writeText($(id).value);$('msg').textContent='Copiado.'}catch{$(id).select();$('msg').textContent='Selecciona y copia el valor.'}}
$('copyUrl').onclick=()=>copy('serverUrl');$('copyCode').onclick=()=>copy('deviceCode');
async function refresh(){try{const s=await call('/qa/status');$('report').textContent='Reportes recibidos: '+s.reports+(s.lastReceivedAt?' · Último: '+new Date(s.lastReceivedAt).toLocaleTimeString()+(s.fresh?' · señal reciente':' · señal antigua'):' · aún sin señal.') }catch{$('report').textContent='Prueba terminada o sin conexión.'}}
$('refresh').onclick=refresh;$('finish').onclick=async()=>{clearInterval(timer);try{await call('/qa/finish',{});$('deviceCode').value='';$('setup').hidden=true;$('status').hidden=true;$('msg').textContent='Prueba finalizada. Verifica que Traccar esté desactivado.'}catch{$('msg').textContent='Detén Traccar. No se confirmó el cierre.'}};
</script></html>`;}
if(require.main===module){
 if(process.env.RENDER_SERVICE_NAME!=='pimentel-dispatch-review')throw Error('Dedicated review QA service required');
 makeApp().listen(Number(process.env.PORT)||10000,'0.0.0.0',()=>console.log('Isolated temporary GPS QA ready'));
}
module.exports={makeApp};
