const base='/admin/passenger-vip';
const by=id=>document.getElementById(id);
const select=by('screen'),form=by('form'),status=by('status'),frame=by('frame');
const actions=by('actions'), publish=by('publish'), restore=by('restore'), prev=by('preview');
let catalog,data,active,previewPending,epoch=0;
const languageNames={en:'Inglés',es:'Español','pt-BR':'Portugués (Brasil)',fr:'Francés',it:'Italiano','zh-Hans':'Chino simplificado'};
const names={splitScreen:'Modo de pantalla dividida',music:'Música',youtube:'Acceso externo a YouTube',videos:'Videos',games:'Juegos',explore:'Turismo',services:'Servicios',booking:'Reservas',tips:'Propinas',rating:'Calificación de viaje',reviews:'Reseñas Google',latin:'Latina',jazz:'Jazz',instrumental:'Instrumental',pop:'Pop',relax:'Relajante','logan-film':'Viaja con estilo','new-england-film':'Vistas de Nueva Inglaterra',boston:'Trivia Boston',general:'Trivia general',memory:'Memoria',star:'Estrella',puzzle:'Rompecabezas',tic:'Tres en raya',riddles:'Adivinanzas'};
const el=(tag,txt,parent)=>{const node=document.createElement(tag);if(txt)node.textContent=txt;parent.append(node);return node};
async function api(path,method='GET',body){
 const r=await fetch(base+path,{method,cache:'no-store',...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
 if(!r.ok)throw Error(r.status);return r.json();
}
function lock(v){for(const b of [publish,restore,prev,select])b.disabled=v; if(!v)restore.disabled=!data?.canRestore}
function field(title){const fs=el('fieldset','',form);el('legend',title,fs);return fs}
function check(title,group,key,on,parent){
 const label=el('label','',parent),n=el('input','',label);n.type='checkbox';n.name=group+'.'+key;n.checked=on;el('span',title,label);
}
function render(){
 form.replaceChildren();const s=data.settings;
 const w=field('Modo, bienvenida y tiempo de inactividad');
 const mode=el('select','',el('label','Modo VIP · la app anterior no cambia',w));mode.name='mode';
 for(const [value,label] of [['pimentel','Pimentel'],['partner','Otra compañía'],['inherit','Usar el modo de la pantalla anterior']]){const option=el('option',label,mode);option.value=value;option.selected=s.mode===value;}
 for(const lang of catalog.meta.welcomeLanguages){
   const l=el('label',languageNames[lang],w);const n=el('input','',l);n.name='welcome.'+lang;n.required=true;n.maxLength=64;n.value=s.welcome[lang];
 }
 const timeout=el('input','',el('label','Volver al inicio tras (segundos)',w));timeout.type='number';timeout.min='60';timeout.max='1800';timeout.required=true;timeout.name='idle';timeout.value=s.idleSeconds;
 const f=field('Funciones');for(const key of catalog.meta.flags)check(names[key], 'flags',key,s.flags[key],f);
 const c=field('Carrusel: cinco fotos de la empresa intercaladas con cinco turísticas');
 for(const [i,current] of s.slides.entries()){
   const type=i%2?'scenic':'commercial';
   const l=el('label',(i+1)+' · '+(i%2?'Turística':'Comercial'),c),n=el('select','',l);n.name='slide.'+i;
   for(const value of catalog.meta[type]){const op=el('option',value,n);op.value=value;op.selected=value===current}
 }
 for(const group of ['music','videos','games']){
   const g=field(names[group]);for(const key of catalog.meta[group])check(names[key],group,key,s[group].includes(key),g);
 }
 const qr=field('Códigos QR · reservas y propinas conservan sus destinos');for(const key of ['booking','reviews'])check(names[key],'qr',key,s.qr[key],qr);
 const review=el('input','',el('label','Enlace oficial de reseñas (g.page)',qr));review.type='url';review.name='reviewsLink';review.required=true;review.value=s.links.reviews;
 const connection=data.lastSeen?'Última señal registrada en modo instalado: '+new Date(data.lastSeen).toLocaleString():'Sin señal reciente de la app instalada.';
 status.textContent='Modo: '+(data.mode==='partner'?'Otra compañía':'Pimentel')+'. '+connection+' Revisión '+data.revision+'.';
 by('external').href='/passenger/'+active+'/vip/';
 form.hidden=actions.hidden=false;restore.disabled=!data.canRestore;
}
function formData(){
 if(!form.reportValidity())return null;
 const n=form.elements, get=k=>n.namedItem(k);
 const cfg={mode:get('mode').value,flags:{},welcome:Object.fromEntries(catalog.meta.welcomeLanguages.map(lang=>[lang,get('welcome.'+lang).value.trim()])),slides:[],idleSeconds:Number(get('idle').value),music:[],videos:[],games:[],links:{booking:'reserva',reviews:get('reviewsLink').value.trim()},qr:{}};
 for(const key of catalog.meta.flags)cfg.flags[key]=get('flags.'+key).checked;
 for(let i=0;i<10;i++)cfg.slides.push(get('slide.'+i).value);
 if(new Set(cfg.slides).size!==10||Object.values(cfg.welcome).some(value=>!value)){status.textContent='Elige diez fotos diferentes y completa todos los mensajes de bienvenida.';return null;}
 for(const group of ['music','videos','games'])cfg[group]=catalog.meta[group].filter(key=>get(group+'.'+key).checked);
 for(const key of ['booking','reviews'])cfg.qr[key]=get('qr.'+key).checked;
 return cfg;
}
async function load(){
 const t=++epoch;frame.hidden=true;frame.removeAttribute('src');previewPending=null;lock(true);
 try{const v=select.value;const d=await api('/'+v+'/settings');if(t!==epoch)return;data=d;active=v;render();}
 catch{status.textContent='No se pudo abrir la configuración. Inicia sesión como administrador y vuelve a intentar.';form.hidden=actions.hidden=true;}
 finally{if(t===epoch)lock(false);}
}
select.addEventListener('change',load);
prev.onclick=async()=>{
 const cfg=formData();if(!cfg)return;
 lock(true);
 try{
  previewPending=await api('/'+active+'/preview','POST',{settings:cfg});
  frame.hidden=false;frame.src='/passenger/'+active+'/vip/preview/';
  status.textContent='Vista previa. No se guardó ningún cambio.';
 }catch{status.textContent='No se pudo generar la vista previa. Revisa el enlace de reseñas.';}
 finally{lock(false);}
};
window.addEventListener('message',e=>{if(e.origin===location.origin&&e.source===frame.contentWindow&&e.data?.type==='vip-preview-ready'&&previewPending)frame.contentWindow.postMessage({type:'vip-preview',config:previewPending},location.origin);});
form.addEventListener('submit',e=>e.preventDefault());
publish.onclick=async()=>{
 const settings=formData();if(!settings)return;
 if(!confirm('¿Publicar estos cambios solo en '+catalog.vehicles[active]+'?'))return;
 lock(true);try{await api('/'+active+'/settings','PUT',{settings,revision:data.revision});await load();status.textContent='Cambios publicados para '+catalog.vehicles[active]+'. '+status.textContent;}
 catch(e){status.textContent=e.message==='409'?'Otra sesión modificó la configuración. Vuelve a seleccionar la pantalla para cargarla.':'No se guardó. Revisa los campos y vuelve a intentar.';lock(false)}
};
restore.onclick=async()=>{
 if(!confirm('¿Restaurar la revisión anterior de '+catalog.vehicles[active]+'?'))return;
 lock(true);try{await api('/'+active+'/restore','POST',{revision:data.revision});await load();status.textContent='Restaurado. '+status.textContent;}
 catch{status.textContent='No se restauró. Actualiza la pantalla y vuelve a intentar.';lock(false)}
};
try{catalog=await api('/catalog');for(const [id,title] of Object.entries(catalog.vehicles)){const o=el('option',title,select);o.value=id}await load();}
catch{status.textContent='Inicia sesión como administrador para continuar.';}
