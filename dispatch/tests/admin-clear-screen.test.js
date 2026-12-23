'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const vm=require('node:vm');

const panel=fs.readFileSync(path.join(__dirname,'..','private-panel.html'),'utf8');
const inline=Array.from(panel.matchAll(/<script\b[^>]*>([^]*?)<\/script>/gi),m=>m[1]).join('\n');
const date='2026-12-08T15:00:00Z';
const notice=(id,event_type)=>({id,event_type,trip_id:12,created_at:date,driver_name:'Synthetic driver',passenger_surname:'Synthetic passenger'});
const trip=(id,status)=>({id,status,passenger_surname:'Synthetic',pickup_address:'Example A',destination_address:'Example B'});
function createElement(){
  return {
    textContent:'',children:[],style:{},dataset:{},
    get childElementCount(){return this.children.length;},
    append(...children){this.children.push(...children);},
    replaceChildren(...children){this.children=children;},
    addEventListener(){},setAttribute(){},getAttribute(){},scrollIntoView(){},
  };
}
function browser({state,storage=new Map()}){
  const elements=new Map();
  const byId=id=>{if(!elements.has(id))elements.set(id,createElement());return elements.get(id)};
  const requests=[];
  const context=vm.createContext({
    document:{getElementById:byId,createElement,createTextNode:textContent=>({textContent}),addEventListener(){},visibilityState:'visible'},
    window:{addEventListener(){}},location:{hash:''},setInterval(){},
    localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)},
    archivePassengerRatings:async()=>{requests.push(['/admin/ratings/archive','POST']);if(state.ratingError)throw Error('Failed ratings');return state.ratingCount||0;},
    fetch:async(url,{method})=>{
      requests.push([url,method]);
      if(url==='/admin/ratings/archive'&&state.ratingError)return {ok:false,status:503};
      const routes={
        '/auth/session':{authenticated:false},
        '/dispatch/admin/trips':state.trips,
        '/dispatch/driver/trips':state.trips,
        '/dispatch/admin/drivers':[],
        '/dispatch/admin/notifications':state.notices,
        '/dispatch/admin/arrival-sms':[],
        '/dispatch/website-promotion':{enabled:false},
        '/admin/screens':[],
        '/admin/ratings':[],
        '/admin/ratings/history':{ratings:[],nextCursor:null},
        '/admin/ratings/archive':{archived:state.ratingCount||0},
      };
      assert.ok(url in routes,'unexpected path '+url);
      return {ok:true,status:200,json:async()=>routes[url]};
    }
  });
  vm.runInContext(inline,context);
  return {byId,storage,requests};
}
const contents=element=>[element.textContent,...element.children.flatMap(contents)].join(' ');
const buttonWith=(element,label)=>element.children.find(e=>e.textContent===label);

test('Limpiar pantalla archives the exact shown notices even when no trip is completed',async()=>{
  assert.match(panel,/<summary>Ver avisos archivados<\/summary>/);
  const state={notices:[notice('11','on_my_way'),notice('-12','driver_accepted')],trips:[trip(12,'assigned')],ratingCount:2};
  const {byId,requests,storage}=browser({state});
  await byId('refreshAdmin').onclick();
  assert.match(contents(byId('adminNotifications')),/En camino/);
  assert.match(contents(byId('adminNotifications')),/Conductor aceptó/);

  await byId('deleteCompleted').onclick();
  assert.match(contents(byId('adminNotifications')),/Sin avisos de despacho/);
  assert.match(contents(byId('archivedAdminNotificationsList')),/En camino/);
  assert.match(contents(byId('archivedAdminNotificationsList')),/Conductor aceptó/);
  assert.match(contents(byId('trips')),/Viaje #12/);
  assert.ok(requests.some(([url,method])=>url==='/admin/ratings/archive'&&method==='POST'));
  assert.doesNotMatch(JSON.stringify([...storage]),/Synthetic driver|Synthetic passenger/);
  assert.ok(requests.filter(([,method])=>method!=='GET').every(([url])=>url==='/admin/ratings/archive'));

  // An event for the same trip after clearing still shows, even on refresh/reload.
  state.notices.push(notice('13','arrived_at_pickup'));
  await byId('refreshAdmin').onclick();
  assert.match(contents(byId('adminNotifications')),/Llegué/);
  assert.doesNotMatch(contents(byId('adminNotifications')),/En camino|Conductor aceptó/);
  const reloaded=browser({state,storage});
  await reloaded.byId('refreshAdmin').onclick();
  assert.match(contents(reloaded.byId('adminNotifications')),/Llegué/);
  assert.doesNotMatch(contents(reloaded.byId('adminNotifications')),/En camino/);
  assert.match(contents(reloaded.byId('archivedAdminNotificationsList')),/En camino/);
});

test('a canceled trip is individually archivable and restorable without hiding other trips',async()=>{
  const state={trips:[trip(13,'cancelled'),trip(14,'cancelled'),trip(15,'started'),trip(16,'completed')],notices:[]};
  const {byId,requests,storage}=browser({state});
  await byId('refreshAdmin').onclick();
  await byId('deleteCompleted').onclick();
  assert.match(contents(byId('trips')),/Viaje #13/);
  assert.doesNotMatch(contents(byId('trips')),/Viaje #16/);
  const cancelledCard=byId('trips').children.find(e=>e.textContent.startsWith('Viaje #13 '));
  await buttonWith(cancelledCard,'Archivar viaje').onclick();
  assert.doesNotMatch(contents(byId('trips')),/Viaje #13/);
  assert.match(contents(byId('trips')),/Viaje #14/);
  assert.match(contents(byId('trips')),/Viaje #15/);
  const reloaded=browser({state,storage});
  await reloaded.byId('refreshAdmin').onclick();
  const archived= reloaded.byId('history').children.find(e=>e.textContent.startsWith('Viaje #13 '));
  assert.match(archived.textContent,/Cancelado/);
  reloaded.byId('showHistory').onclick();
  await buttonWith(archived,'Mostrar en pantalla').onclick();
  assert.match(contents(reloaded.byId('trips')),/Viaje #13/);
  assert.ok(requests.filter(([,method])=>method!=='GET').every(([url])=>url==='/admin/ratings/archive'));
});

test('a ratings archive outage does not restore already archived dispatch notices',async()=>{
  const state={trips:[trip(12,'started')],notices:[notice('11','on_my_way')],ratingError:true};
  const {byId}=browser({state});
  await byId('refreshAdmin').onclick();
  await byId('deleteCompleted').onclick();
  assert.match(contents(byId('adminNotifications')),/Sin avisos de despacho/);
  assert.match(contents(byId('archivedAdminNotificationsList')),/En camino/);
  assert.match(contents(byId('msg')),/No se pudieron archivar las calificaciones/);
});

test('each role archives only the chosen no-show and can restore it without server writes',async()=>{
 const state={trips:[{...trip(41,'no_show'),passenger_surname:'AlphaFixture'},{...trip(42,'no_show'),passenger_surname:'BravoFixture'},{...trip(43,'assigned'),passenger_surname:'CharlieFixture'}],notices:[]};
 const {byId,requests}=browser({state});
 for(const [refresh,list,hist,historyButton] of [['refreshAdmin','trips','history','showHistory'],['refreshDriver','myTrips','driverTripHistory','showDriverTripHistory']]){
  await byId(refresh).onclick();
  const card=byId(list).children.find(e=>contents(e).includes('AlphaFixture'));
  assert.ok(card);
  await buttonWith(card,'Archivar viaje').onclick();
  assert.doesNotMatch(contents(byId(list)),/AlphaFixture/);
  assert.match(contents(byId(list)),/BravoFixture/);
  assert.match(contents(byId(list)),/CharlieFixture/);
  byId(historyButton).onclick();
  const row=byId(hist).children.find(e=>e.textContent.includes('#41'));
  assert.ok(row);
  await buttonWith(row,'Mostrar en pantalla').onclick();
  assert.match(contents(byId(list)),/AlphaFixture/);
 }
 assert.ok(requests.every(([,method])=>method==='GET'));
});
