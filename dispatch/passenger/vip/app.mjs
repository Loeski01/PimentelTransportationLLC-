import {mountGames} from './games.mjs';
import {tour,localizeTour} from './tour.mjs';
import {languages,welcome,translate} from './locale.mjs';
const main=document.querySelector('#main'), menu=document.querySelector('#menu'), brand=document.querySelector('#brand'), dock=document.querySelector('#dock'), network=document.querySelector('#network');
const segments=location.pathname.split('/');
const id=segments[2], preview=segments.includes('preview'), base='/passenger/'+id+'/', vip=base+'vip/';
const web='https://loeski01.github.io/PimentelTransportationLLC-/';
const bookingUrl=web+'?vehicle='+id+'#reserva';
const youtube='https://www.youtube.com/';
const driverContactQr='./driver-contact-qr.png';
const labels={
home:['⌂','Home','Inicio'],music:['♫','Music','Música'],videos:['▸','Videos','Videos'],
games:['♟','Games','Juegos'],explore:['◇','Explore Boston','Explora Boston'],services:['◈','Our Services','Servicios'],
booking:['→','Book a Ride','Reserva un viaje'],tips:['♥','Tip Your Driver','Deja una propina'],
rating:['★','Rate Your Ride','Califica tu viaje'],language:['◎','Language','Idioma']};
const catalog={
latin:['BossaBossa','Latin','Latina','USUAN1600055'],
jazz:['Off to Osaka','Jazz','Jazz','USUAN1100128'],
instrumental:['Reawakening','Instrumental','Instrumental','USUAN1400017'],
pop:['Life of Riley','Pop','Pop','USUAN1400054'],
relax:['Continue Life','Relaxing','Relajante','USUAN1100282']};
const films={
 'logan-film':['Ride in style','Viaja con estilo','latin','suburban.webp'],
 'new-england-film':['New England views','Vistas de Nueva Inglaterra','relax','seaport.webp']
};
const spanishFilms=new Map(['meet','logan','hourly','executive'].map(k=>['suburban1-'+k+'-cesar.webp','suburban1-'+k+'-cesar-es.webp']));
const fallback={mode:'partner',welcome,flags:{games:true,explore:true},qr:{reviews:true},links:{reviews:'https://g.page/r/CX3wBE94TpFqEBI/review'},slides:['seaport.webp','logan.webp','new-hampshire.webp','rhode-island.webp','faneuil-hall.webp'],idleSeconds:120,games:['boston','general','memory','star','puzzle','tic','riddles'],music:[],videos:[]};
let c=fallback,lang='en',route='home',slide=-1,idleTimer,cycleTimer,gameActive=false,cleanup=()=>{},player=null,sourceIndex=0,submission=null,pending;
let stateSignature='',online=navigator.onLine,youtubeDock=null;
const shell=document.querySelector('#shell');
const stage=document.querySelector('#stage');
const promo=elPromo();
let split=false,promoTimer,promoIndex=0,promoSignature='',promoPaused=false;
function elPromo(){
  const n=document.createElement('section');n.id='vip-promo';n.hidden=true;
  n.setAttribute('aria-label','VIP');stage.insertBefore(n,dock);return n;
}
function savedSplit(){try{return !preview&&localStorage.getItem('vip-split:'+id)==='1'}catch{return false}}
function setSplit(value){
  split=Boolean(value&&c.flags.splitScreen);
  if(!preview){try{localStorage.setItem('vip-split:'+id,split?'1':'0')}catch{}}
  if(!split&&youtubeDock)closeYouTubeDock();
  syncSplit();
}
function syncSplit(){
  shell.classList.toggle('vip-split',split);
  promo.hidden=!split;
  const toggle=menu.querySelector('[data-split-toggle]');
  if(toggle){
    toggle.setAttribute('aria-pressed',String(split));
    toggle.querySelector('.split-label').textContent=split?t('Full view','Pantalla completa'):t('Split view','Pantalla dividida');
    toggle.setAttribute('aria-label',toggle.querySelector('.split-label').textContent);
  }
  clearTimeout(promoTimer);
  if(!split){promo.replaceChildren();promoSignature='';return;}
  const signature=JSON.stringify([c.mode,c.slides,c.flags.booking,c.qr,c.links,lang]);
  if(signature!==promoSignature||!promo.childElementCount){promoSignature=signature;promoIndex=0;promoPaused=false;paintPromo();}
  armPromo();
}
function armPromo(){
  clearTimeout(promoTimer);
  if(split&&!promoPaused&&!document.hidden&&!matchMedia('(prefers-reduced-motion: reduce)').matches)
    promoTimer=setTimeout(()=>advancePromo(1),11000);
}
function advancePromo(step){
  promoIndex+=step;paintPromo();armPromo();
}
function paintPromo(){
  promo.replaceChildren();
  promo.setAttribute('aria-label',t('Passenger information','Información del pasajero'));
  const own=c.mode==='pimentel';
  const pictures=Array.isArray(c.slides)?c.slides.filter(x=>typeof x==='string'&&/^[a-zA-Z0-9_.-]+\.(?:webp|jpg|png)$/.test(x)):[];
  const entries=pictures.length?pictures:[own?'suburban.webp':'seaport.webp'];
  promoIndex=(promoIndex%entries.length+entries.length)%entries.length;
  const file=entries[promoIndex];
  const caption=captionByFile[file]??(own?['Private transportation','Transporte privado']:['Explore New England','Explora Nueva Inglaterra']);
  const header=el('div','',promo,'promo-header');
  if(own)photo(asset('logo.png'),'Pimentel Transportation LLC',header);
  const name=el('strong',own?'Pimentel Transportation LLC':t('VIP Passenger Lounge','Sala VIP de pasajeros'),header);
  el('small',own?t('Private chauffeur service','Servicio de chofer privado'):'Boston · New England',header);
  el('h2',own?t('Your next journey starts here','Tu próximo viaje empieza aquí'):t('Make yourself comfortable.','Ponte cómodo.'),promo,'promo-headline');
  const figure=el('figure','',promo,'promo-photo');
  photo(asset(lang==='es'?spanishFilms.get(file)??file:file),t(...caption),figure);
  el('figcaption',t(...caption),figure);
  const bottom=el('div','',promo,'promo-contact');
  if(own&&c.flags.booking&&c.qr.booking){
    const q=bookingLink('',bottom);q.className='promo-qr';
    q.setAttribute('aria-label',t('Book a Ride','Reserva un viaje'));
    photo(qrSrc('booking'),t('Book a Ride','Reserva un viaje'),q);
    const copy=el('div','',bottom,'promo-copy');
    el('strong',t('Scan to book','Escanea para reservar'),copy);
    el('span','617-518-8281',copy);
    el('small',t('Logan Airport','Aeropuerto Logan')+' · '+t('Hourly chauffeur','Chofer por horas'),copy);
  }else if(own){
    const copy=el('div','',bottom,'promo-copy');
    el('strong',t('Thank you for riding with us','Gracias por viajar con nosotros'),copy);
    el('span','617-518-8281',copy);
  }else{
    // A neutral/partner screen must never gain Pimentel booking or contact details.
    // A separately configured review destination can be shown; preserve the existing dock.
    if(c.qr.reviews&&c.links?.reviews&&c.links.reviews!==fallback.links.reviews){
      const q=button('',()=>open('reviews'),bottom,'promo-qr');q.setAttribute('aria-label',t('Google reviews','Reseñas de Google'));
      photo(qrSrc('reviews'),t('Google reviews','Reseñas de Google'),q);
    }
    el('strong',t('Thank you for riding with us','Gracias por viajar con nosotros'),bottom,'promo-copy');
  }
  const controls=el('div','',promo,'promo-controls');
  button('‹',()=>advancePromo(-1),controls).setAttribute('aria-label',t('Previous','Anterior'));
  el('span',(promoIndex+1)+' / '+entries.length,controls);
  button(promoPaused?t('Play slideshow','Reproducir carrusel'):t('Pause slideshow','Pausar carrusel'),()=>{promoPaused=!promoPaused;paintPromo();armPromo();},controls).setAttribute('aria-label',promoPaused?t('Play slideshow','Reproducir carrusel'):t('Pause slideshow','Pausar carrusel'));
  button('›',()=>advancePromo(1),controls).setAttribute('aria-label',t('Next','Siguiente'));
}

const brandedSuburban=()=>id==='vehicle-1'&&c.mode==='pimentel';
const partnerBoston=()=>['vehicle-1','vehicle-2'].includes(id)&&c.mode==='partner';
const wideVip=()=>brandedSuburban()||partnerBoston();
const isBackup=id==='ipad-backup';
const bottomMenu=()=>isBackup||wideVip();
const hasDriverContact=()=>isBackup||wideVip();
let boston=null,block=0,paused=false,manual=false;
if(id==='vehicle-1'||id==='vehicle-2')import('./boston-carousel.mjs').then(data=>{boston=data;}).catch(()=>{});
const usesBoston=()=>Boolean(boston)&&(brandedSuburban()||partnerBoston());
const carousel=()=>{
  if(!usesBoston())return c.slides;
  if(partnerBoston())return manual?boston.partnerBostonSets[block].map(x=>x.file):boston.partnerBostonBlocks(c.slides)[block];
  return manual?boston.bostonSets[block].map(x=>x.file):boston.campaignBlocks(c.slides)[block];
};
const reduced=()=>(brandedSuburban()||partnerBoston())&&matchMedia('(prefers-reduced-motion: reduce)').matches;
const captionByFile={
  'seaport.webp':['Boston Seaport','Distrito del Puerto de Boston'],
  'logan.webp':['Boston Logan International Airport','Aeropuerto Internacional Boston Logan'],
  'new-hampshire.webp':['New Hampshire','Nuevo Hampshire'],
  'rhode-island.webp':['Newport, Rhode Island','Newport, Rhode Island'],
  'faneuil-hall.webp':['Faneuil Hall, Boston','Faneuil Hall, Boston'],
  'suburban.webp':['Pimentel Suburban','Suburban de Pimentel'],
  'suburban1-fleet-detail.webp':['Pimentel fleet','Flota de Pimentel'],
  'suburban1-escalade-exterior.webp':['Cadillac Escalade','Cadillac Escalade'],
  'skyline.webp':['Boston Skyline','Panorama de Boston'],
  'back-bay.webp':['Back Bay, Boston','Back Bay, Boston'],
  'suburban1-fenway-park.webp':['Fenway Park','Fenway Park'],
  'suburban1-td-garden.webp':['TD Garden','TD Garden'],
  'old-state-house.webp':['Old State House','Antigua Casa del Estado'],
  'uss-constitution.webp':['USS Constitution','USS Constitution'],
  'suburban1-fleet-night.webp':['Pimentel fleet at night','Flota de Pimentel de noche'],
  'suburban1-comfort-ride.webp':['Pimentel Comfort','Pimentel Comfort'],
  'pimentel-hotel-ad.webp':['Hotel transfers','Traslados a hoteles'],
  'pimentel-waterfront-ad.webp':['Reserve with Pimentel','Reserva con Pimentel'],
  'suburban1-meet-cesar.webp':['Meet César','Conoce a César'],
  'suburban1-logan-cesar.webp':['To and from Logan Airport','Hacia y desde el aeropuerto Logan'],
  'suburban1-executive-cesar.webp':['Executive transportation','Transporte ejecutivo'],
  'suburban1-hourly-cesar.webp':['Hourly chauffeur','Chofer por horas']
};
const t=(en,es)=>translate(lang,en,es);
const label=k=>t(labels[k][1],labels[k][2]);
const asset=file=>'/passenger-assets/'+file;
const qrSrc=key=>preview?(c.previewCodes?.[key]??base+(key==='reviews'?'review':'booking')+'-qr.png'):vip+'qr-'+key+'.png';
const el=(tag,text,parent=main,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;parent.append(n);return n;};
const button=(txt,fn,parent=main,cls)=>{const n=el('button',txt,parent,cls);n.type='button';n.addEventListener('click',fn);return n};
const bookingLink=(txt,parent)=>preview?button(txt,()=>open('booking'),parent):link(txt,bookingUrl,parent);
const photo=(src,alt,parent=main)=>{const n=el('img','',parent);n.src=src;n.alt=alt;return n};
const link=(txt,url,parent=main)=>{const n=el('a',txt,parent);n.href=url;n.rel='noopener noreferrer';n.target='_blank';return n};
const headline=(title,detail)=>{el('h1',title);if(detail)el('p',detail)};
function visible(k){return !labels[k]||['home','language'].includes(k)||Boolean(c.flags[k]);}
function protectedActivity(){return gameActive || youtubeDock || (player && !player.paused && !player.ended);}
function restartIdle(){
  clearTimeout(idleTimer);
  if(route==='home'||protectedActivity())return;
  idleTimer=setTimeout(()=>{if(!protectedActivity())open('home');}, c.idleSeconds*1000);
}
function homeView(){
  main.replaceChildren();main.className='home';
  const inSlides=slide>=0;
  const cover=brandedSuburban()?'suburban1-vip-final-cover.jpg':c.mode==='pimentel'?'suburban.webp':'seaport.webp';
  const current=inSlides?carousel()[slide]:isBackup?'vip-backup-boston-sunset.webp':cover;
  const townSlide=inSlides&&usesBoston();
  shell.classList.toggle('suburban-vip-wide',bottomMenu());
  shell.classList.toggle('suburban-vip-slide',townSlide&&brandedSuburban());
  shell.classList.toggle('partner-vip-tour',townSlide&&partnerBoston());
  if(townSlide){showWidePhoto(current);return;}
  const frame=button('',()=>{if(inSlides)showHome();else open(visible('explore')?'explore':'home')},main,'hero');
  frame.setAttribute('aria-label',inSlides?t('Return to Home','Volver a Inicio'):t('Explore passenger entertainment','Explora el entretenimiento'));
  if(!inSlides&&brandedSuburban()){
    frame.classList.add('suburban-vip-cover');
    photo(asset(cover),'Pimentel Transportation LLC',frame);
    return;
  }
  if(!inSlides&&partnerBoston()){
    frame.classList.add('suburban-vip-cover','partner-vip-cover');
    const welcomeCopy=el('div','',frame,'partner-welcome');
    el('span',t('VIP Passenger Lounge','Sala VIP de pasajeros'),welcomeCopy,'eyebrow');
    el('h1',c.welcome[lang]??welcome[lang],welcomeCopy);
    el('small','Boston, Massachusetts',frame,'home-location');
    return;
  }
  if(!inSlides&&isBackup)frame.classList.add('backup-vip-welcome');
  if(current)photo(asset(lang==='es'?spanishFilms.get(current)??current:current),'',frame);
  if(!inSlides){
    el('span',c.mode==='pimentel'?'Pimentel VIP Entertainment':t('VIP Passenger Lounge','Sala VIP de pasajeros'),frame,'eyebrow');
    el('h1',c.welcome[lang]??welcome[lang],frame);
    el('span',t('Make yourself comfortable.','Ponte cómodo.'),frame,'hint');
  }else{
    if(lang!=='en'&&lang!=='es'){
      const copy={
        'suburban1-meet-cesar.webp':['Meet César','Conoce a César'],
        'suburban1-logan-cesar.webp':['To and from Logan Airport','Hacia y desde el aeropuerto Logan'],
        'suburban1-hourly-cesar.webp':['Hourly chauffeur','Chofer por horas'],
        'suburban1-executive-cesar.webp':['Executive transportation','Transporte ejecutivo']
      }[current];
      if(copy)el('strong',t(...copy),frame,'localized-slide-title');
    }
    el('span',t('Tap to return to Home','Toca para volver al inicio'),frame,'hint');
  }
}
function armSlide(){
  clearTimeout(cycleTimer);
  if(!paused&&!document.hidden)cycleTimer=setTimeout(nextSlide,usesBoston()?9500:7000);
}
function showHome(){
  clearTimeout(cycleTimer);slide=-1;manual=false;paused=false;homeView();
  if(carousel().length&&!reduced())cycleTimer=setTimeout(nextSlide,60000);
}
function nextSlide(){
  if(route!=='home'||document.hidden)return;
  if(++slide>=carousel().length){
    if(usesBoston()&&!manual)block=1-block;
    return showHome();
  }
  homeView();armSlide();
}
function showWidePhoto(file){
  const current=boston.bostonSlides.find(x=>x.file===file);
  const next=carousel()[slide+1];if(next){const preload=new Image();preload.src=asset(next);}
  const title=current?t(current.en,current.es):t(...(captionByFile[file]??(partnerBoston()?['Explore New England','Explora Nueva Inglaterra']:['Pimentel Transportation LLC','Pimentel Transportation LLC'])));
  const frame=button('',()=>showHome(),main,'boston-photo');
  frame.setAttribute('aria-label',t('Return to Home','Volver a Inicio'));
  const display=photo(asset(lang==='es'?spanishFilms.get(file)??file:file),'',frame);
  display.addEventListener('load',()=>{
    if(!frame.isConnected)return;
    photo(display.src,'',frame).className='boston-backdrop';
  },{once:true});
  if(brandedSuburban())photo(asset('logo.png'),'Pimentel Transportation LLC',frame).className='boston-mark';
  const caption=el('span','',frame,'boston-caption');
  if(current)el('small',lang==='es'?current.place:current.place.replace('Río Charles','Charles River').replace('Centro de Boston','Downtown Boston'),caption);
  el('strong',title,caption);
  if(current)el('span',t(current.detail,current.detailEs),caption);
  const controls=el('div','',main,'boston-controls');
  const move=(offset)=>{
    slide=(slide+offset+carousel().length)%carousel().length;
    homeView();armSlide();main.querySelector('.boston-controls button[data-step="'+offset+'"]')?.focus({preventScroll:true});
  };
  const prev=button(t('Previous','Anterior'),()=>move(-1),controls);prev.dataset.step='-1';
  if(partnerBoston())el('span',(block+1)+' / 2 · '+(slide+1)+' / '+carousel().length,controls);
  const ahead=button(t('Next','Siguiente'),()=>move(1),controls);ahead.dataset.step='1';
  const playback=button(paused?t('Play slideshow','Reproducir carrusel'):t('Pause slideshow','Pausar carrusel'),()=>{
    paused=!paused;armSlide();playback.textContent=paused?t('Play slideshow','Reproducir carrusel'):t('Pause slideshow','Pausar carrusel');
  },controls);
}
function openBoston(which){
  open('home');clearTimeout(cycleTimer);
  block=which;manual=true;paused=reduced();slide=0;homeView();armSlide();
  main.focus({preventScroll:true});
}
function paintMenu(){
  document.documentElement.lang=lang;
  menu.parentElement.setAttribute('aria-label',t('Main menu','Menú principal'));
  status();
  document.title=c.mode==='pimentel'?'Pimentel VIP Entertainment':t('VIP Entertainment','Entretenimiento VIP');
  menu.replaceChildren();brand.replaceChildren();dock.replaceChildren();
  if(c.mode==='pimentel')photo(asset('logo.png'),'Pimentel Transportation LLC',brand);
  else el('strong',lang==='en'?'VIP • LOUNGE':t('VIP Passenger Lounge','Sala VIP de pasajeros'),brand);
  for(const k of Object.keys(labels)){
    if(!visible(k))continue;
    const b=k==='booking'?bookingLink('',menu):button('',()=>open(k),menu);el('span',labels[k][0],b,'icon').setAttribute('aria-hidden','true');el('span',label(k),b);
    b.setAttribute('aria-label',label(k));if(route===k)b.setAttribute('aria-current','page');
  }
  if(c.flags.splitScreen){
    const b=button('',()=>setSplit(!split),menu);
    b.dataset.splitToggle='1';el('span','▥',b,'icon').setAttribute('aria-hidden','true');el('span','',b,'split-label');
  }
  syncSplit();
  if(hasDriverContact()||c.qr.reviews||(c.qr.booking&&visible('booking')))el('span',t('Thank you for riding with us','Gracias por viajar con nosotros'),dock,'dock-copy');
  if(c.qr.booking&&visible('booking'))qrDock(t('Book a ride','Reservar'),qrSrc('booking'),'booking');
  if(c.qr.reviews)qrDock(t('Google reviews','Reseñas de Google'),qrSrc('reviews'),'reviews');
  if(hasDriverContact())paintDriverContact();
}
function qrDock(txt,src,k){
  const b=k==='booking'?bookingLink('',dock):button('',()=>open(k),dock);
  b.className='qr-control';photo(src,'',b);el('span',txt,b);
}
function paintDriverContact(){
  const label=t('Driver Information','Información del conductor');
  const dialog=el('dialog','',dock,'driver-contact-dialog');
  el('h2',label,dialog).id='driver-contact-title';
  dialog.setAttribute('aria-labelledby','driver-contact-title');
  photo(driverContactQr,label,dialog);
  el('p',t('Scan with your phone','Escanea con tu teléfono'),dialog);
  const close=button(t('Close','Cerrar'),()=>dialog.close(),dialog);
  close.autofocus=true;
  const trigger=button('',()=>{if(!dialog.open)dialog.showModal();},dock,'qr-control driver-contact-control');
  if(isBackup)trigger.classList.add('driver-contact-soft');
  trigger.setAttribute('aria-haspopup','dialog');
  photo(driverContactQr,'',trigger);
  el('span',label,trigger);
}
function open(k){
  if(!visible(k))k='home';
  if(split&&youtubeDock)closeYouTubeDock();
  clearTimeout(cycleTimer);clearTimeout(idleTimer);
  if(player){player.pause();player.removeAttribute('src');player.load();player=null;}
  cleanup();cleanup=()=>{};gameActive=false;route=k;main.replaceChildren();main.className='';main.scrollTop=0;
  shell.classList.remove('suburban-vip-slide','partner-vip-tour');shell.classList.toggle('suburban-vip-wide',bottomMenu());paintMenu();
  if(youtubeDock)labelYouTubeDock();
  ({
   home:showHome,
   music:()=>media(false),
   videos:()=>media(true),
   games:()=>{headline(label(k));cleanup=mountGames(main,{lang,allowed:c.games,onActive:active=>{gameActive=active;restartIdle();}})},
   explore:explore,
   services:services,
   booking:()=>qrPage(label(k),qrSrc('booking'),bookingUrl),
   reviews:()=>qrPage(t('Review us on Google','Déjanos una reseña en Google'),qrSrc('reviews'),c.links?.reviews),
   tips:()=>tips(),
   rating:rating,
   language:language
  })[k]();
  if(k!=='home')main.focus({preventScroll:true});
  restartIdle();
}
function qrPage(title,src,url){
  headline(title,t('Scan this code with your phone.','Escanea el código con tu teléfono.'));
  photo(src,title,main).className='qr-large';
  if(!preview){link(t('Open link','Abrir enlace'),url);if(route==='booking')el('p','WhatsApp / SMS: 617-785-5657');}
}
function tips(selected){
  main.replaceChildren();
  main.classList.toggle('suburban-tips',brandedSuburban());
  main.classList.toggle('suburban-tips-single',brandedSuburban()&&Boolean(selected));
  headline(label('tips'),t('Scan this code with your phone. Tipping is optional.','Escanea el código con tu teléfono. La propina es opcional.'));
  const grid=el('div','',main,selected?'row':'cards');
  for(const [key,title] of [['venmo','Venmo'],['zelle','Zelle'],['cash-app','Cash App']]){
    if(selected&&key!==selected)continue;
    const b=button('',()=>tips(selected?null:key),grid,'tip-card '+key+(selected?' selected':''));
    photo(asset(key+'.png'),title+' QR',b);el('span',title,b);
  }
  if(selected)button(t('Back to all codes','Ver todos los códigos'),()=>tips());
}
function rating(){
  headline(label('rating'),t('How was your ride?','¿Cómo estuvo tu viaje?'));
  const row=el('div','',main,'row'), result=el('p');result.setAttribute('role','status');
  for(let n=1;n<=5;n++){
    const b=button(n+' ★',async()=>{
      if(preview){result.textContent=t('Preview only. No rating was sent.','Solo vista previa. No se envió una calificación.');return;}
      if(row.dataset.busy==='1'||row.dataset.saved==='1')return;
      if(!navigator.onLine){result.textContent=t('Connect to send your rating.','Conéctate para enviar la calificación.');return;}
      row.dataset.busy='1';for(const ch of row.children)ch.disabled=true;
      if(!submission)submission={submissionId:crypto.randomUUID(),score:n};
      try{
        const res=await fetch(base+'rating',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(submission)});
        if(!res.ok)throw Error();
        row.dataset.saved='1';submission=null;result.textContent=t('Thank you for your feedback.','Gracias por tu opinión.');
      }catch{result.textContent=t('Couldn’t send it. Tap again to retry.','No se pudo enviar. Toca de nuevo para reintentar.');for(const ch of row.children)ch.disabled=false;}
      finally{row.dataset.busy='0'}
    },row);
    b.setAttribute('aria-label',n+t(' stars',' estrellas'));
  }
}
function language(){
  headline(t('Choose a language','Elige un idioma'));
  const choices=el('div','',main,'cards language-choices');
  for(const [v,txt] of languages){
    const option=button(txt,()=>{lang=v;open('home')},choices,v===lang?'gold':'');
    option.lang=v;option.setAttribute('aria-pressed',String(v===lang));
  }
}
function explore(chosen){
  main.replaceChildren();
  if(chosen){
    const {title,photo:file,detail,url}=localizeTour(chosen,lang);
    headline(title,detail);
    if(file)photo(asset(file),title).className='tour-photo';
    const actions=el('div','',main,'row');button(t('All destinations','Todos los destinos'),()=>explore(),actions);
    if(!preview)link(t('Official visitor information','Información turística oficial'),url,actions);
    return;
  }
  headline(label('explore'),t('Pick a stop to discover more.','Elige un lugar para conocer más.'));
  if(usesBoston()){
    const picks=el('div','',main,'row boston-picks');
    button(t('Boston Carousel 1','Carrusel de Boston 1'),()=>openBoston(0),picks);
    button(t('Boston Carousel 2','Carrusel de Boston 2'),()=>openBoston(1),picks);
  }
  const cards=el('div','',main,'cards');
  for(const item of tour){const {title,photo:file}=localizeTour(item,lang);const b=button('',()=>explore(item),cards);if(file)photo(asset(file),'',b);el('strong',title,b);}
  link(t('Photo credits','Créditos de fotografías'),'/passenger-photo-credits');
}
const serviceOptions=[
    ['Logan Airport','Aeropuerto Logan','Pickups and drop-offs at BOS.','Recogidas y traslados a BOS.'],
    ['Executive transportation','Transporte ejecutivo','Corporate rides and private transfers.','Viajes corporativos y traslados privados.'],
    ['Hourly chauffeur','Chofer por horas','Flexible service for meetings and special events.','Servicio flexible para reuniones y eventos especiales.']
];
const fleetOptions=[
  ['suburban','Chevrolet Suburban','Executive SUV','SUV ejecutiva','luxury'],
  ['escalade','Cadillac Escalade','Premium SUV','SUV premium','cadillac'],
  ['mercedes','Mercedes-Benz','Luxury Sedan','Sedán de lujo','sedan'],
  ['highlander','Toyota Highlander','Comfort','Comfort','comfort']
];
function services(){
  headline(label('services'),t('Private transportation in Boston and across New England.','Transporte privado en Boston y por Nueva Inglaterra.'));
  if(brandedSuburban()){fleetServices();return;}
  const list=el('div','',main,'cards');
  for(const [en,es,d1,d2] of serviceOptions){
    const card=el('article','',list,'callout');el('h2',t(en,es),card);el('p',t(d1,d2),card);
  }
  if(visible('booking'))bookingLink(label('booking'),main).className='gold booking-link';
}
function fleetServices(){
  main.classList.add('suburban-fleet');
  let service=0,vehicle=null;
  const servicesTitle=el('h2',t('Choose a service','Elige un servicio'),main,'fleet-heading');
  servicesTitle.id='fleet-services-title';
  const serviceList=el('div','',main,'fleet-services');
  serviceList.setAttribute('role','group');serviceList.setAttribute('aria-labelledby',servicesTitle.id);
  const serviceButtons=serviceOptions.map(([en,es],i)=>button(t(en,es),()=>{service=i;sync();},serviceList));
  const vehicleTitle=el('h2',t('Choose a vehicle','Elige un vehículo'),main,'fleet-heading');
  vehicleTitle.id='fleet-vehicles-title';
  const vehicles=el('div','',main,'fleet-vehicles');
  vehicles.setAttribute('role','group');vehicles.setAttribute('aria-labelledby',vehicleTitle.id);
  const direct=visible('booking')&&!preview;
  const vehicleButtons=fleetOptions.map(([image,name,category,categoryEs,tier],i)=>{
    const select=()=>{vehicle=i;sync();};
    const target=new URL(bookingUrl);
    target.searchParams.set('fleetTier',tier);
    const b=direct?link('',target.href,vehicles):button('',select,vehicles);
    b.className='fleet-vehicle';
    if(direct){b.title=t('Open the booking website with this vehicle selected','Abrir la web de reservas con este vehículo seleccionado');b.addEventListener('click',select);}

    photo(asset('vip-fleet-'+image+'.webp'),'',b);
    const caption=el('span','',b,'fleet-vehicle-name');
    el('strong',name,caption);el('small',t(category,categoryEs),caption);
    return b;
  });
  const footer=el('div','',main,'fleet-footer');
  const status=el('div','',footer,'fleet-status');status.setAttribute('role','status');
  const selection=el('strong','',status);const description=el('small','',status);
  let whatsapp;
  if(visible('booking')){
    const actions=el('div','',footer,'fleet-actions');
    bookingLink(t('Book on website','Reserva en la web'),actions).className='booking-link';
    if(!preview){whatsapp=link(t('Ask on WhatsApp','Consulta por WhatsApp'),'https://wa.me/16177855657',actions);whatsapp.className='gold booking-link';whatsapp.hidden=true;}
  }
  function sync(){
    serviceButtons.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===service)));
    vehicleButtons.forEach((b,i)=>b.setAttribute(direct?'aria-current':'aria-pressed',String(i===vehicle)));
    const [en,es,d1,d2]=serviceOptions[service],serviceName=t(en,es),fleet=fleetOptions[vehicle];
    selection.textContent=fleet?serviceName+' · '+fleet[1]:serviceName;
    description.textContent=fleet?t('Vehicle subject to availability.','Vehículo sujeto a disponibilidad.'):t(d1,d2);
    if(whatsapp&&fleet){
      const draft=t('Hello, I’d like a quote for this service and vehicle:','Hola, quisiera una cotización para este servicio y vehículo:');
      whatsapp.href='https://wa.me/16177855657?text='+encodeURIComponent(draft+' '+serviceName+' · '+fleet[1]+' ('+t(fleet[2],fleet[3])+').');
      whatsapp.hidden=false;
    }
  }
  sync();
}
function youtubeVideoId(value){
  const idPattern=/^[A-Za-z0-9_-]{11}$/;
  const raw=value.trim();
  if(idPattern.test(raw))return raw;
  try{
    const url=new URL(raw),parts=url.pathname.split('/').filter(Boolean);
    if(url.protocol!=='https:'||url.username||url.password||url.port)return null;
    let id;
    if(url.hostname==='youtu.be'&&parts.length===1)id=parts[0];
    if(['youtube.com','www.youtube.com','m.youtube.com'].includes(url.hostname)){
      if(url.pathname==='/watch')id=url.searchParams.get('v');
      else if(parts.length===2&&['shorts','live','embed'].includes(parts[0]))id=parts[1];
    }
    return idPattern.test(id??'')?id:null;
  }catch{return null;}
}
function youtubeTrial(){
  const panel=el('details','',main,'youtube-trial');
  el('summary',t('YouTube inside VIP (trial)','YouTube dentro de VIP (prueba)'),panel);
  el('p',t('Test playback without opening another app. Internet required.','Prueba la reproducción sin abrir otra app. Requiere internet.'),panel);
  const choose=el('div','',panel,'row');
  button(t('Load test video','Cargar video de prueba'),()=>load('M7lc1UVf-VE'),choose,'gold');
  const field=el('input','',choose);
  field.type='url';field.autocomplete='off';field.spellcheck=false;field.maxLength=256;
  field.placeholder='https://www.youtube.com/watch?v=…';
  field.setAttribute('aria-label',t('YouTube video link','Enlace del video de YouTube'));
  const use=button(t('Load link','Cargar enlace'),()=>{
    const id=youtubeVideoId(field.value);
    if(id)load(id);
    else status.textContent=t('Paste a YouTube video link, not a song or artist name.','Pega un enlace de YouTube, no el nombre de una canción o artista.');
  },choose);
  field.addEventListener('keydown',e=>{if(e.key==='Enter')use.click();});
  const status=el('p','',panel,'youtube-trial-status');status.setAttribute('role','status');
  function load(id){
    if(!navigator.onLine){status.textContent=t('Internet required.','Requiere conexión a internet.');return;}
    showYouTubeDock(id);
    status.textContent=t('Tap Play in the player.', 'Toca Reproducir dentro del reproductor.');
    youtubeDock.querySelector('iframe').focus({preventScroll:true});
  }
}
function labelYouTubeDock(){
  youtubeDock.querySelector('iframe').title=t('YouTube video player','Reproductor de YouTube');
  const stop=youtubeDock.querySelector('button');
  const text=t('Close player','Cerrar reproductor');
  stop.setAttribute('aria-label',text);stop.title=text;
}
function closeYouTubeDock(){
  if(!youtubeDock)return;
  youtubeDock.remove();youtubeDock=null;
  shell.classList.remove('youtube-docked');
  const note=main.querySelector('.youtube-trial-status');if(note)note.textContent='';
  restartIdle();
}
function showYouTubeDock(id){
  // Keep this iframe out of main: navigation redraws main and would unload the player.
  closeYouTubeDock();player?.pause();
  youtubeDock=el('section','',dock.parentElement,'youtube-view');
  dock.before(youtubeDock);
  youtubeDock.setAttribute('aria-label','YouTube');
  button('×',()=>{closeYouTubeDock();main.focus({preventScroll:true});},youtubeDock);
  const iframe=el('iframe','',youtubeDock,'youtube-trial-player');
  iframe.referrerPolicy='strict-origin-when-cross-origin';
  iframe.allow='encrypted-media; fullscreen';
  iframe.allowFullscreen=true;
  const embed=new URL('https://www.youtube-nocookie.com/embed/'+id);
  embed.search=new URLSearchParams({playsinline:'1',origin:location.origin,widget_referrer:location.origin});
  shell.classList.add('youtube-docked');
  labelYouTubeDock();
  iframe.src=embed.href;
  restartIdle();
}
function media(video){
  headline(label(route),video?t('Choose what to play. Sound starts only when you press Play.','Elige qué reproducir. El sonido empieza solo al tocar Reproducir.'):null);
  if(!video&&c.flags.youtube){
    const shortcut=el('div','',main,'youtube-shortcut');
    const text=t('Open YouTube','Abrir YouTube');
    const note=el('small',preview?t('Preview only.','Solo vista previa.'):t('Internet required.','Requiere conexión a internet.'),shortcut);
    note.hidden=!preview&&online;
    if(preview || !online){
      const inactive=button('YouTube ↗',()=>{},shortcut,'gold');inactive.disabled=true;inactive.setAttribute('aria-label',text);
    }else{
      const y=link('YouTube ↗',youtube,shortcut);y.className='gold youtube-link';y.setAttribute('aria-label',text);
      y.addEventListener('click',event=>{if(!navigator.onLine){event.preventDefault();note.hidden=false;return;}closeYouTubeDock();player?.pause();});
    }
    shortcut.append(note);
    if((brandedSuburban()||c.flags.splitScreen)&&!preview)youtubeTrial();
  }
  const list=video?c.videos:c.music;
  if(!list.length){el('p',t('No content available right now.','No hay contenido disponible ahora.'));return;}
  if(sourceIndex>=list.length)sourceIndex=0;
  const title=el('h2');
  const picker=el('div','',main,'row');
  if(!video){picker.classList.add('music-genres');picker.after(title);}
  const playStatus=el('p');playStatus.setAttribute('role','status');if(!video)playStatus.classList.add('music-status');
  player=el(video?'video':'audio','',main,video?'film':'');
  player.preload='none';player.controls=true;if(video){player.playsInline=true;player.poster=asset('logan.webp');}
  const infoPanel=video?main:el('details','',main,'music-info');
  if(!video)el('summary',t('Music info','Información de música'),infoPanel);
  const options=el('div','',infoPanel,'row');
  const deviceVolume=/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
  let vol=null;
  if(!deviceVolume){
    const volumeLabel=el('label',t('Volume','Volumen'),options);
    vol=el('input','',volumeLabel);vol.type='range';vol.min='0';vol.max='1';vol.step='0.05';vol.value='1';vol.addEventListener('input',()=>{player.volume=Number(vol.value)});
  }
  const mute=button(t('Mute','Silenciar'),()=>{player.muted=!player.muted;mute.textContent=player.muted?t('Unmute','Activar sonido'):t('Mute','Silenciar')},options);
  if(video||deviceVolume)el('p',t('On iPad, use the device volume buttons.','En el iPad, usa los botones de volumen del equipo.'),infoPanel);
  const credit=el('small','',infoPanel);
  const setTrack=(n)=>{
    sourceIndex=(n+list.length)%list.length;
    const key=list[sourceIndex],info=video?catalog[films[key][2]]:catalog[key];
    player.pause();playStatus.textContent='';
    for(const [i,b] of [...picker.children].entries())b.setAttribute('aria-pressed',String(i===sourceIndex));
    title.textContent=video?t(films[key][0],films[key][1]):info[0];
    const ownerClip=video&&key==='logan-film'&&brandedSuburban();
    if(video){
      player.classList.toggle('vip-owner-clip',ownerClip);
      player.poster=ownerClip?vip+'media/suburban-cesar-poster.webp':asset(films[key][3]);
    }
    player.src=vip+'media/'+(ownerClip?'suburban-cesar-clip':key)+(video?'.mp4':'.mp3');
    credit.replaceChildren();
    if(ownerClip){credit.textContent=t('Original video audio','Audio original del video');return;}
    link(info[0]+' — Kevin MacLeod (incompetech.com)','https://incompetech.com/music/royalty-free/index.html?Search=Search&isrc='+info[3],credit);
    credit.append(' · ');link('CC BY 4.0','https://creativecommons.org/licenses/by/4.0/',credit);
    credit.append(video?t(' · Edited soundtrack excerpt.',' · Extracto editado de la música.'):t(' · Re-encoded for playback.',' · Archivo convertido para reproducción.'));
    if(video&&key==='new-england-film'){credit.append(' · ');link(t('Photo credits','Créditos de fotografías'),'/passenger-photo-credits',credit);}
  }
  for(const [j,key] of list.entries())button(video?t(films[key][0],films[key][1]):t(catalog[key][1],catalog[key][2]),()=>setTrack(j),picker);
  if(list.length>1){button(t('Previous','Anterior'),()=>setTrack(sourceIndex-1),options);button(t('Next','Siguiente'),()=>setTrack(sourceIndex+1),options);}
  player.addEventListener('play',()=>{closeYouTubeDock();restartIdle();});
  player.addEventListener('pause',restartIdle);
  player.addEventListener('ended',restartIdle);
  player.addEventListener('error',()=>{playStatus.textContent=t('Playback unavailable. Check the connection and try again.','Reproducción no disponible. Comprueba la conexión e inténtalo otra vez.');restartIdle();});
  setTrack(sourceIndex);
}
const status=()=>{network.textContent=online?'':t('Offline · local features','Sin conexión · funciones locales')};
function adopt(state){
  const signature=JSON.stringify(state);
  if(signature===stateSignature)return;
  const modeChanged=c.mode!==state.mode;
  if(youtubeDock&&(modeChanged||!state.flags?.youtube||!state.flags?.music||(!state.flags?.splitScreen&&!brandedSuburban())))closeYouTubeDock();
  if(protectedActivity()&&!modeChanged&&state.flags?.[route]!==false&&c.flags.splitScreen===state.flags?.splitScreen){pending=state;return}
  if(modeChanged)block=0;
  const first=!stateSignature;
  c=state;stateSignature=signature;pending=null;
  split=Boolean(c.flags.splitScreen&&(first?savedSplit():split));
  open(visible(route)?route:'home');
}
async function refresh(){
  try{
    if(preview)return;
    const res=await fetch(vip+'state',{cache:'no-store'});
    if(!res.ok)throw Error();
    const state=await res.json();
    online=navigator.onLine&&res.headers.get('X-VIP-Offline')!=='1';
    status();adopt(state);
  }catch{online=false;status();}
}
if(preview){
  document.querySelector('link[rel=manifest]')?.remove();
  window.addEventListener('message',event=>{
    if(event.origin!==location.origin||event.source!==parent||event.data?.type!=='vip-preview')return;
    adopt(event.data.config);
  });
  parent.postMessage({type:'vip-preview-ready'},location.origin);
}
document.addEventListener('visibilitychange',()=>{
  if(!brandedSuburban()||route!=='home')return;
  clearTimeout(cycleTimer);
  if(!document.hidden){
    if(slide>=0)armSlide();else showHome();
  }
});
open('home');
if(!preview){
  refresh();
  const pulse=()=>{if(navigator.standalone||matchMedia('(display-mode: standalone)').matches)fetch(vip+'presence',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"installed":true}'}).catch(()=>{})};
  pulse();
  setInterval(()=>{if(!document.hidden){refresh();pulse();}},30000);
  if('serviceWorker'in navigator)navigator.serviceWorker.register(vip+'sw.js',{scope:vip}).catch(()=>{});
  addEventListener('online',()=>{refresh();pulse();});
  addEventListener('offline',()=>{online=false;status();});
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){clearTimeout(cycleTimer);clearTimeout(promoTimer);closeYouTubeDock();}
  else {if(route==='home')showHome();armPromo();if(!preview)refresh();}
});
for(const evt of ['pointerdown','keydown'])document.addEventListener(evt,()=>{
  if(pending&&!protectedActivity())setTimeout(()=>{if(pending&&!protectedActivity())adopt(pending);},0);
  restartIdle();
},{passive:true});
