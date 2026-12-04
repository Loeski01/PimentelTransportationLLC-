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
  let timerId = 0;
  const events = [];
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      hidden: ['idle-show','fleet','logo','book','booking-code'].includes(id),
      classList: {toggle(){}}, focus(){}, addEventListener(){}, hasAttribute(key){return this[key]!=null},
      get src(){return this._src}, set src(v){this._src=v;if(id==='fleet')events.push(v)}
    });
    return elements.get(id);
  };
  const sandbox = vm.createContext({
    document:{getElementById:element, querySelectorAll:()=>[], querySelector:()=>null, addEventListener(){}, body:element('body'),documentElement:{}},
    location:{pathname:'/passenger/'+vehicle+'/'}, window:{addEventListener(){}}, navigator:{},
    URL, AbortController, fetch:()=>new Promise(()=>{}),
    Image:class {set src(v){this._src=v;if(v===broken)this.onerror();else this.onload()}get src(){return this._src}},
    setTimeout:()=>++timerId,clearTimeout(){},
    setInterval:(fn,ms)=>{timers.set(++timerId,{fn,ms});return timerId},clearInterval:id=>timers.delete(id)
  });
  vm.runInContext(source,sandbox);
  return {element,events,timers,sandbox,render:mode=>vm.runInContext('render({mode:'+JSON.stringify(mode)+',tips:false})',sandbox)};
}

test('Suburban 1 cycles all 11 local images at 15 seconds without replacing the menu',()=>{
  const h=screen('vehicle-1');
  h.render('pimentel');
  const imgCount = vm.runInContext('localCarousel.length',h.sandbox);
  assert.equal(imgCount,11);
  const timer = [...h.timers.values()].find(t=>t.ms===15000);
  assert.ok(timer);
  for(let i=1;i<imgCount;i++){h.render('pimentel');timer.fn();}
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
  assert.equal(h.element('idle-show').hidden,true);
  h.render('partner');
  assert.ok(![...h.timers.values()].some(t=>t.ms===15000));
  assert.equal(h.element('book').hidden,true);
});
test('The second screen keeps its existing content and the first skips unavailable slides',()=>{
  const partner=screen('vehicle-2');
  partner.render('partner'); partner.render('pimentel');
  assert.ok(![...partner.timers.values()].some(t=>t.ms===15000));
  assert.ok(!partner.events.some(v=>v.includes('suburban1-')));
  const one=screen('vehicle-1','/passenger-assets/suburban1-suburban-boston.webp');
  one.render('pimentel');
  assert.match(one.element('fleet').src,/suburban1-fleet-night/);
});
