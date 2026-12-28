/* First-party GPS, opt-in per active ride. No coordinates in browser storage or third-party calls. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const request=async(path,body,keepalive=false)=>{
    const r=await fetch('/dispatch'+path,{method:body?'POST':'GET',credentials:'same-origin',
      cache:'no-store',headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,keepalive});
    if(!r.ok){let message='Solicitud no disponible';if(path.endsWith('/on-my-way')&&[409,422].includes(r.status)){const result=await r.json().catch(()=>null);if(typeof result?.error==='string')message=result.error;}const e=new Error(message);e.status=r.status;throw e;}
    return r.status===204?null:r.json();
  };
  let config=null,configPromise=null,tripId=null,token=null,watchTimer=null,serial=0,started=false,latestTrips=[],resumeAuthorized=false,paused=false,departureBusy=false;
  const acceptedConsent=new Set();
  const active=trip=>trip.status==='started'||(trip.status==='accepted'&&!!trip.on_my_way_at);
  const visible=()=>document.visibilityState==='visible'&&!$('driver').hidden&&$('login').hidden;
  const status=message=>{$('gpsDriverStatus').textContent=message;};
  function drawControl(){
    $('gpsDriver').hidden=!(config?.enabled&&visible()&&tripId);
    $('gpsDeparturePolicy').hidden=!(config?.requiredDeparture===true&&visible());
    $('gpsDriverHeading').textContent=config?.requiredDeparture?'GPS del viaje':'Compartir GPS con despacho (opcional)';
    // Normal departure has no additional sharing button, only a visible status and stop control.
    const automaticActive=config?.requiredDeparture&&(started||paused);
    $('gpsConsentLabel').hidden=Boolean(automaticActive);
    $('gpsStart').hidden=Boolean(automaticActive);
    $('gpsStart').textContent=config?.requiredDeparture?'Reanudar GPS':'Compartir ubicación';
    $('gpsTrip').textContent=tripId?'Viaje activo #'+tripId:'';
    $('gpsConsent').disabled=started||paused;
    $('gpsStart').disabled=started||paused||!$('gpsConsent').checked||!tripId;
    $('gpsStop').disabled=!started&&!paused;
  }
  function stop(message='Ubicación desactivada.'){
    if(tripId)acceptedConsent.delete(tripId);
    const old=token; serial++; token=null; started=false;paused=false;resumeAuthorized=false;clearTimeout(watchTimer);
    $('gpsConsent').checked=false;status(message);drawControl();
    if(old)void request('/driver/live-gps/stop',{token:old},true).catch(()=>{});
  }
  function pause(){
    if(!started&&!paused)return;
    if(!resumeAuthorized){stop('GPS pausado antes de confirmar la primera ubicación. Actívalo cuando estés estacionado.');return;}
    serial++;started=false;paused=true;clearTimeout(watchTimer);
    status('GPS pausado: se reanudará al volver a este viaje con la app abierta.');drawControl();
    if(token)void request('/driver/live-gps/pause',{token},true).catch(()=>{});
  }
  async function sendReading(generation){
    if(generation!==serial||!started||!token||!visible()||!latestTrips.some(t=>String(t.id)===tripId&&active(t))){
      if(generation===serial){if(!visible())pause();else stop();}return;
    }
    navigator.geolocation.getCurrentPosition(async p=>{
      if(generation!==serial||!token||!visible())return;
      try{
        await request('/driver/live-gps/position',{token,latitude:p.coords.latitude,longitude:p.coords.longitude,
          accuracy:p.coords.accuracy,observedAt:p.timestamp});
        if(generation===serial){resumeAuthorized=config?.consentVersion==='driver-gps-v2'&&$('gpsConsent').dataset.consentVersion==='driver-gps-v2';status('Ubicación compartida · '+new Date().toLocaleTimeString('es-US')+' · mantén la app visible.');}
      }catch(e){
        if(generation!==serial)return;
        if(e.status===403||e.status===409){stop('Seguimiento terminado o sesión vencida.');return;}
        status('Sin actualización confirmada; reintentando.');
      }
      if(generation===serial)watchTimer=setTimeout(()=>sendReading(generation),20000);
    },error=>{
      if(generation!==serial)return;
      if(error.code===1){stop('Permiso de ubicación denegado.');return;}
      status('Sin señal GPS; reintentando.');
      watchTimer=setTimeout(()=>sendReading(generation),20000);
    },{enableHighAccuracy:true,maximumAge:0,timeout:15000});
  }
  async function start(resume=false){
    if(!config?.enabled||!tripId||!visible()||started||!$('gpsConsent').checked)return;
    if(resume&&(!paused||!resumeAuthorized||config.consentVersion!=='driver-gps-v2'))return;
    if(!navigator.geolocation||!window.isSecureContext){status('GPS no disponible en este navegador seguro.');return;}
    const gen=++serial, selected=tripId;started=true;paused=false;drawControl();status(resume?'Reanudando ubicación del viaje...':'Solicitando permiso GPS...');
    try {
      const r=await request('/driver/live-gps/start',{tripId:selected,consent:true,consentVersion:$('gpsConsent').dataset.consentVersion==='driver-gps-v2'?config.consentVersion:'driver-gps-v1'});
      if(gen!==serial||!visible()||tripId!==selected){void request('/driver/live-gps/stop',{token:r.token},true).catch(()=>{});if(gen===serial)stop();return;}
      token=r.token;void sendReading(gen);
    }catch(e){if(gen===serial)stop('No se pudo iniciar. Verifica el viaje y vuelve a intentarlo.');}
  }
  async function ensureConfig(){
    if(config)return config;
    if(!configPromise)configPromise=request('/driver/live-gps/config').then(value=>{config=value;drawControl();return value;}).finally(()=>{configPromise=null;});
    return configPromise;
  }
  async function prepareAcceptance(id){
    const cfg=await ensureConfig().catch(()=>null);
    if(!cfg?.requiredDeparture)return true;
    const ok=confirm('¿Aceptas este viaje y compartir la ubicación con despacho desde En camino hasta Finalizar? Solo el administrador verá tu última posición; puedes detenerla. Si el teléfono se bloquea, no se garantiza seguimiento continuo. No manipules el teléfono conduciendo.');
    if(ok)acceptedConsent.add(String(id));
    return ok;
  }
  async function depart(id){
    const selected=String(id);
    if(departureBusy)throw Error('La salida ya se está verificando.');
    departureBusy=true;
    try{
      const cfg=await ensureConfig().catch(()=>null);
      if(!cfg?.requiredDeparture)return await request('/driver/trips/'+selected+'/on-my-way',{});
      const chosen=latestTrips.find(t=>String(t.id)===selected&&t.status==='accepted'&&!t.on_my_way_at);
      if(!chosen||latestTrips.some(t=>String(t.id)!==selected&&active(t)))throw Error('Actualiza el viaje o termina el servicio activo antes de salir.');
      if(!visible()||!window.isSecureContext||!navigator.geolocation)throw Error('GPS no disponible. Estaciónate y avisa a despacho.');
      if(!acceptedConsent.has(selected)){
        if(!confirm('Al marcar En camino compartirás tu ubicación con despacho durante este viaje. Se detiene al finalizar o al dejar de compartir. ¿Autorizas activar el GPS?'))return null;
        acceptedConsent.add(selected);
      }
      const position=await new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(
        p=>resolve({latitude:p.coords.latitude,longitude:p.coords.longitude,accuracy:p.coords.accuracy,observedAt:p.timestamp}),
        ()=>reject(Error('No se pudo confirmar la ubicación. Revisa el permiso o la señal mientras estás estacionado y avisa a despacho.')),
        {enableHighAccuracy:true,maximumAge:0,timeout:15000}));
      if(!visible())throw Error('Vuelve a la app cuando estés estacionado y marca En camino.');
      const result=await request('/driver/trips/'+selected+'/on-my-way',{gpsDeparture:{tripId:selected,consent:true,consentVersion:cfg.consentVersion,position}});
      if(!result?.gpsShare?.token)throw Error('Salida registrada, pero falta confirmar el GPS. Actualiza el viaje y avisa a despacho.');
      // The server accepted the departure AND recorded the first live point.
      tripId=selected;token=result.gpsShare.token;started=true;paused=false;resumeAuthorized=true;
      $('gpsConsent').checked=true;
      latestTrips=latestTrips.map(t=>String(t.id)===selected?{...t,on_my_way_at:result.on_my_way_at}:t);
      const gen=++serial;clearTimeout(watchTimer);
      status('Ubicación compartida · GPS activo desde En camino.');
      drawControl();
      if(!visible())pause();else watchTimer=setTimeout(()=>sendReading(gen),20000);
      return result;
    }catch(error){if(error.status===422)config=null;throw error;}finally{departureBusy=false;}
  }
  async function syncTrips(trips){
    latestTrips=trips;
    const next=trips.find(t=>t.status==='started')||trips.find(active);
    const nextId=next?String(next.id):null;
    if(nextId!==tripId){stop();tripId=nextId;}
    for(const id of acceptedConsent)if(!trips.some(t=>String(t.id)===id&&['assigned','accepted','started'].includes(t.status)))acceptedConsent.delete(id);
    if(!config&&visible())try{await ensureConfig();}catch{}
    drawControl();
    // Only this fresh server-validated trip list can resume an opted-in session.
    if(paused&&resumeAuthorized&&visible()&&tripId)void start(true);
  }

  let adminRows=[],mapData=null,mapPending=false,adminBusy=false,adminSequence=0,focusDriver=null,adminEnabled=null;
  const NS='http://www.w3.org/2000/svg';
  const svgEl=(tag,attrs={},label)=>{const e=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));if(label!==undefined)e.textContent=label;return e;};
  const cities=[['Boston',-71.0589,42.3601],['Logan',-71.0096,42.3656],['Worcester',-71.8023,42.2626],['Providence',-71.4128,41.824],['Manchester',-71.4548,42.9956],['Springfield',-72.5898,42.1015],['Plymouth',-70.6673,41.9584],['Newport',-71.3128,41.4901],['New York',-74.006,40.7128],['Hartford',-72.6851,41.7637],['Portsmouth',-70.7626,43.0718],['Lowell',-71.3162,42.6334],['Framingham',-71.4162,42.2793]];
  function renderMap(){
    const svg=$('gpsMap');svg.replaceChildren();
    const W=Math.max(300,Math.min(760,svg.clientWidth||760)),H=Math.round(W*.64);
    svg.setAttribute('viewBox','0 0 '+W+' '+H);
    const points=adminRows.filter(r=>r.point);
    let focused=points.find(r=>String(r.driverId)===focusDriver);
    let minX=-73.35,maxX=-69.9,minY=41.25,maxY=43.2;
    if(focused){minX=focused.point.longitude-.32;maxX=focused.point.longitude+.32;minY=focused.point.latitude-.16;maxY=focused.point.latitude+.16;}
    else if(points.length){minX=Math.min(...points.map(r=>r.point.longitude))-.25;maxX=Math.max(...points.map(r=>r.point.longitude))+.25;minY=Math.min(...points.map(r=>r.point.latitude))-.15;maxY=Math.max(...points.map(r=>r.point.latitude))+.15;}
    const cos=Math.max(.2,Math.cos((minY+maxY)/2*Math.PI/180)), cx=(minX+maxX)/2,cy=(minY+maxY)/2;
    const scale=Math.min((W-42)/((maxX-minX)*cos),(H-72)/(maxY-minY));
    const project=(lon,lat)=>[W/2+(lon-cx)*cos*scale,H/2-(lat-cy)*scale];
    const pathFor=(geo)=>{
      if(!geo)return '';
      const line=(coords,close=false)=>coords.map(([lon,lat],i)=>(i?'L':'M')+project(lon,lat).map(n=>n.toFixed(1)).join(' ')).join(' ')+(close?'Z':'');
      if(geo.type==='Polygon')return geo.coordinates.map(r=>line(r,true)).join(' ');
      if(geo.type==='MultiPolygon')return geo.coordinates.flatMap(p=>p.map(r=>line(r,true))).join(' ');
      if(geo.type==='LineString')return line(geo.coordinates);
      if(geo.type==='MultiLineString')return geo.coordinates.map(r=>line(r)).join(' ');
      return '';
    };
    svg.append(svgEl('rect',{width:W,height:H,fill:'#152b3d'}));
    if(mapData){
      for(const s of mapData.states)svg.append(svgEl('path',{d:pathFor(s.geometry),fill:'#283b36',stroke:'#698075','stroke-width':1,'fill-rule':'evenodd'}));
      for(const r of mapData.secondary||[])svg.append(svgEl('path',{d:pathFor(r.geometry),fill:'none',stroke:'#53645b','stroke-width':.85,opacity:.85}));
      for(const r of mapData.roads)svg.append(svgEl('path',{d:pathFor(r.geometry),fill:'none',stroke:'#9b8b67','stroke-width':1.05,opacity:.8}));
    }
    for(const [name,lon,lat] of cities){
      const [x,y]=project(lon,lat);if(x<5||x>W-60||y<12||y>H-12)continue;
      svg.append(svgEl('circle',{cx:x,cy:y,r:2.5,fill:'#ccd3d1'}),svgEl('text',{x:x+5,y:y-5,fill:'#dfe8de','font-size':11,'paint-order':'stroke',stroke:'#172b29','stroke-width':3},name));
    }
    for(const r of points){
      const [x,y]=project(r.point.longitude,r.point.latitude);if(x<0||x>W||y<0||y>H)continue;
      const labelLeft=x>W-145;
      const color=r.state==='live'?'#59dfa0':'#e9ba62';
      const accuracy=Math.min(140,Math.max(6,r.point.accuracy/111320*scale));
      svg.append(svgEl('circle',{cx:x,cy:y,r:accuracy,fill:color,'fill-opacity':.17,stroke:color,'stroke-opacity':.6}));
      svg.append(svgEl('circle',{cx:x,cy:y,r:8,fill:color,stroke:'#0c1110','stroke-width':3}),
        svgEl('text',{x:x+(labelLeft?-11:11),y:y+4,'text-anchor':labelLeft?'end':'start',fill:'#fff','font-size':12,'font-weight':700,stroke:'#14201c','stroke-width':4,'paint-order':'stroke'},r.displayName));
    }
    const km=10**Math.floor(Math.log10(111.32*100/scale));
    const bar=km/111.32*scale;
    svg.append(svgEl('line',{x1:23,y1:H-21,x2:23+bar,y2:H-21,stroke:'#fff','stroke-width':3}),svgEl('text',{x:23,y:H-27,fill:'#fff','font-size':11},km+' km'));
    svg.append(svgEl('text',{x:W-24,y:26,fill:'#fff','font-size':16,'text-anchor':'end'},'↑ N'));
    $('gpsMapStatus').textContent=mapData?'Mapa regional · US Census TIGERweb · sin tráfico en vivo':'Mapa regional: cartografía temporalmente no disponible';
  }
  function renderDrivers(){
    const list=$('gpsDriverRows');list.replaceChildren();
    if(!adminRows.length)list.textContent='No hay conductores piloto en servicio activo.';
    for(const r of adminRows){
      const card=document.createElement('div');card.className='gps-row';
      const line=document.createElement('strong');line.textContent=r.displayName+' · Viaje #'+r.tripId;
      const detail=document.createElement('p');
      const state={'live':'🟢 En vivo','stale':'🟠 Sin señal reciente','paused':'🟠 GPS en pausa · última posición, si disponible','waiting':'Esperando GPS','not-sharing':'No comparte ubicación · GPS no confirmado','awaiting-departure':'Aceptó el viaje · esperando En camino y GPS'}[r.state]||'No disponible';
      detail.textContent=state+(r.point?' · '+new Date(r.point.observedAt).toLocaleTimeString('es-US',{timeZone:'America/New_York'})+' Boston · precisión ±'+r.point.accuracy+' m':'');
      card.append(line,detail);
      if(r.point){const b=document.createElement('button');b.type='button';b.textContent='Centrar mapa';b.onclick=()=>{focusDriver=String(r.driverId);renderMap();};card.append(b);}
      list.append(card);
    }
    renderMap();
  }
  const adminVisible=()=>document.visibilityState==='visible'&&!$('admin').hidden&&$('login').hidden;
  async function refreshAdmin(){
    if(!adminVisible()||adminBusy||adminEnabled===false)return;
    adminBusy=true;const seq=++adminSequence;
    try{
      const r=await request('/admin/live-gps');
      if(seq!==adminSequence||!adminVisible())return;
      $('gpsAdmin').hidden=false;
      adminEnabled=r.enabled;
      adminRows=r.enabled?r.drivers:[];
      if(!mapData&&!mapPending){
        mapPending=true;
        void fetch('/live-gps-map.json',{credentials:'same-origin'}).then(r=>{if(!r.ok)throw Error();return r.json()}).then(data=>{mapData=data;if(adminVisible()&&!$('gpsAdmin').hidden)renderMap();}).catch(()=>{}).finally(()=>{mapPending=false;});
      }
      $('gpsAdminStatus').textContent=r.enabled?'Actualizado '+new Date().toLocaleTimeString('es-US',{timeZone:'America/New_York'})+' Boston':'Piloto desactivado: todavía no se comparte ninguna ubicación.';
      renderDrivers();
    }catch{if(seq===adminSequence){adminRows=[];$('gpsDriverRows').textContent='No se pudo actualizar el seguimiento.';$('gpsMap').replaceChildren();$('gpsAdminStatus').textContent='Sin conexión; ubicaciones ocultas.';}}
    finally{adminBusy=false;}
  }
  function init(){
    $('gpsConsent').onchange=drawControl;$('gpsStart').onclick=()=>start(false);$('gpsStop').onclick=()=>stop();
    $('gpsRefresh').onclick=()=>{adminEnabled=null;void refreshAdmin();};$('gpsFit').onclick=()=>{focusDriver=null;renderMap();};
    document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'){pause();adminSequence++;adminRows=[];$('gpsMap').replaceChildren();$('gpsDriverRows').replaceChildren();}else{if(adminEnabled===false)adminEnabled=null;void refreshAdmin();}});
    window.addEventListener('pagehide',event=>{if(event.persisted)pause();else stop();});
    window.addEventListener('resize',()=>{if(adminVisible()&&!$('gpsAdmin').hidden)renderMap();});
    $('logout').addEventListener('click',()=>{acceptedConsent.clear();stop();config=null;adminSequence++;adminRows=[];$('gpsAdmin').hidden=true;$('gpsMap').replaceChildren();$('gpsDriverRows').replaceChildren();},true);
    setInterval(refreshAdmin,15000);
  }
  window.PimentelLiveGps={init,syncTrips,refreshAdmin,prepareAcceptance,depart};
})();
