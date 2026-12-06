'use strict';
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const source = readFileSync(join(__dirname,'../passenger/screen.js'),'utf8');
function screen(vehicle, broken = null) {
  const elements = new Map();
  const timers = new Map();
  const timeouts = new Map();
  let timerId = 0;
  const events = [];
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      hidden: ['idle-show','fleet','logo','book','booking-code'].includes(id),
      classList: {toggle(){}}, focus(){}, addEventListener(){}, hasAttribute(key){return this[key]!=null}, append(node){node.parentNode=this}, replaceWith(image){elements.set(image.id,image)},
      get src(){return this._src}, set src(v){this._src=v;if(id==='fleet')events.push(v)}
    });
    return elements.get(id);
  };
  const sandbox = vm.createContext({
    document:{getElementById:element, querySelectorAll:()=>[], querySelector:()=>null, createElement:()=>({replaceWith(image){elements.set(image.id,image)},classList:{toggle(){}}, addEventListener(){}, set src(v){this._src=v;events.push(v)},get src(){return this._src}}), addEventListener(){}, body:element('body'),documentElement:{}},
    location:{pathname:'/passenger/'+vehicle+'/'}, window:{addEventListener(){}}, navigator:{},
    URL, AbortController, fetch:()=>new Promise(()=>{}),
    Image:class {set src(v){this._src=v;if(v===broken)this.onerror();else this.onload()}get src(){return this._src}},
    setTimeout:(fn,ms)=>{timeouts.set(++timerId,{fn,ms});return timerId},clearTimeout:id=>timeouts.delete(id),
    setInterval:(fn,ms)=>{timers.set(++timerId,{fn,ms});return timerId},clearInterval:id=>timers.delete(id)
  });
  vm.runInContext(source,sandbox);
  const tick = ms => {
    const entry = [...timeouts].find(([, timer]) => timer.ms === ms);
    assert.ok(entry, 'Expected timeout of ' + ms + ' ms');
    const [id, timer] = entry;
    timeouts.delete(id);
    timer.fn();
  };
  return {element,events,timers,timeouts,tick,sandbox,render:(mode,tips=false)=>vm.runInContext('render('+JSON.stringify({mode,tips})+')',sandbox)};
}

test('Suburban 1 opens full-screen after 60 seconds and rotates all 11 images every 15 seconds, then returns home and repeats',()=>{
  const h=screen('vehicle-1');
  h.render('pimentel');
  const imgCount = vm.runInContext('localCarousel.length',h.sandbox);
  assert.equal(imgCount,11);
  assert.equal(h.element('idle-show').hidden,true);
  h.tick(60000);
  assert.equal(h.element('passenger-home').inert,true);
  for(let i=1;i<imgCount;i++){h.render('pimentel');h.tick(15000);}
  const seen=h.events.filter(v=>v.includes('/suburban1-'));
  assert.equal(new Set(seen).size,11);
  assert.match(seen[0],/suburban1-suburban-boston/);
  assert.ok(seen.some(v=>v.includes('fenway-park')) && seen.some(v=>v.includes('td-garden')));
  assert.ok(seen.every(v=>!v.includes('interior')&&/^\/passenger-assets\//.test(v)));
  for(const src of seen) {
    const b=readFileSync(join(__dirname,'../passenger/slides',src.split('/').pop()));
    assert.equal(b.toString('ascii',8,12),'WEBP');
  }
  for(const id of ['book','logo','booking-code'])assert.equal(h.element(id).hidden,false);
  assert.equal(h.element('idle-show').hidden,false);
  assert.equal(h.element('idle-booking').hidden,false);
  assert.equal(h.element('idle-actions').hidden,false);
  assert.equal(h.element('idle-book-button').hidden,false);
  h.tick(15000);
  assert.equal(h.element('idle-show').hidden,true);
  assert.equal(h.element('passenger-home').inert,false);
  assert.equal(h.element('idle-actions').hidden,true);
  assert.equal(h.element('booking-code').hidden,false);
  assert.equal(h.events.filter(v=>v.includes('/suburban1-')).length,11);
  assert.equal([...h.timeouts.values()].filter(t=>t.ms===60000).length,1);
  h.tick(60000);
  assert.equal(h.element('idle-show').hidden,false);
  assert.equal(h.element('idle-photo').src,seen[0]);

  let booked = false;
  h.element('book').click=()=>{booked=true;};
  h.element('idle-book-button').onclick();
  assert.equal(booked,true);
  assert.equal(h.element('idle-show').hidden,true);
  assert.equal(h.element('passenger-home').inert,false);
  assert.equal(h.element('idle-actions').hidden,true);
  h.render('partner');
  assert.ok(![...h.timeouts.values()].some(t=>t.ms===15000));
  assert.equal(h.element('book').hidden,true);
});
test('The second screen keeps its existing content and the first skips unavailable slides',()=>{
  const partner=screen('vehicle-2');
  partner.render('partner'); partner.render('pimentel');
  assert.ok(![...partner.timeouts.values()].some(t=>t.ms===15000));
  assert.ok(!partner.events.some(v=>v.includes('suburban1-')));
  const one=screen('vehicle-1','/passenger-assets/suburban1-suburban-boston.webp');
  one.render('pimentel');
  one.tick(60000);
  assert.match(one.element('idle-photo').src,/suburban1-fleet-night/);
  for(let i=0;i<10;i++)one.tick(15000);
  assert.equal(one.element('idle-show').hidden,true);
  assert.equal(one.events.filter(v=>v.includes('/suburban1-')).length,10);
  one.tick(60000);
  assert.match(one.element('idle-photo').src,/suburban1-fleet-night/);
});

test('Suburban 1 in partner mode keeps rating, tip and games above changing photos without exposing Pimentel booking',()=>{
  const h=screen('vehicle-1');
  h.render('partner',true);
  assert.equal(h.element('idle-show').hidden,true);
  h.tick(45000);
  for(const name of ['rate','tip','games'])assert.equal(h.element('idle-'+name+'-button').hidden,false);
  for(const id of ['idle-book-button','idle-booking','idle-brand'])assert.equal(h.element(id).hidden,true);
  assert.equal(h.element('idle-actions').hidden,false);
  assert.match(h.element('idle-photo').src,/faneuil-hall/);
  [...h.timers.values()].find(t=>t.ms===8000).fn();
  assert.match(h.element('idle-photo').src,/beacon-hill/);
  assert.equal(h.element('idle-actions').hidden,false);
  h.render('partner',false);
  assert.equal(h.element('idle-tip-button').hidden,true);
  assert.equal(h.element('idle-rate-button').hidden,false);
  let played = false;
  h.element('games').click=()=>{played=true;};
  h.element('idle-games-button').onclick();
  assert.equal(played,true);
  assert.equal(h.element('idle-show').hidden,true);
  assert.equal(h.element('idle-actions').hidden,true);

  const other=screen('vehicle-2');
  other.render('partner',true);
  other.tick(45000);
  assert.equal(other.element('idle-actions').hidden,true);
});
