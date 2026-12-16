'use strict';
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const base = join(__dirname, '../passenger');
const source = readFileSync(join(base, 'screen.js'), 'utf8');
function screen(vehicle, mode, tips = true, globals = {}) {
  let now = 0, serial = 0;
  const events = [], elements = new Map(), timers = new Map(), listeners = {};
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      hidden: true, dataset: {}, children: [], append(child) { this.children.push(child); }, classList: { add() {}, remove() {}, toggle() {} },
      addEventListener() {}, replaceChildren() { this.children = []; }, showModal() { this.open = true; }, close() { this.open = false; },
      getAttribute(name) { return name === 'src' ? this._src : null; },
      get src() { return this._src; }, set src(value) { this._src = value; if (id === 'fleet') events.push(value); }
    });
    return elements.get(id);
  };
  let focused;
  const createElement = tag => {
    const classes = new Set();
    return { tag, hidden: false, dataset: {}, attributes: {}, children: [],
      append(child) { this.children.push(child); },
      setAttribute(name, value) { this.attributes[name] = value; },
      focus() { focused = this; },
      classList: { toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); }, contains(name) { return classes.has(name); } }
    };
  };
  const document = { createElement, createElementNS: (_namespace, tag) => createElement(tag), getElementById: element, querySelectorAll: () => [], querySelector: () => element('main'), addEventListener: (x,f) => listeners[x]=f,
    body: element('body'), documentElement: {}, hidden: false };
  const ctx = vm.createContext({
    document, location: { pathname: '/passenger/' + vehicle + '/' },
    window: { addEventListener() {} }, navigator: {}, URL, AbortSignal, fetch: () => new Promise(() => {}),
    Date: { now: () => now }, setTimeout: (fn, ms) => { timers.set(++serial, { fn, at: now + ms }); return serial; },
    clearTimeout: id => timers.delete(id), ...globals
  });
  vm.runInContext(source, ctx);
  const run = code => vm.runInContext(code, ctx);
  run('render(' + JSON.stringify({ mode, tips }) + ')');
  return { element, events, run, document, listeners, focused: () => focused, tick(ms) {
    const end = now + ms;
    while (true) {
      const next = [...timers.entries()].sort((a,b) => a[1].at-b[1].at)[0];
      if (!next || next[1].at > end) break;
      now = next[1].at; timers.delete(next[0]); next[1].fn();
    }
    now = end;
  }};
}
test('Vehicle 2 and backup iPad alternate exactly five commercial and five tourism photos; partner gets precisely the tourism subset', () => {
  for (const vehicle of ['vehicle-2', 'ipad-backup']) {
    const branded = screen(vehicle,'pimentel'), partner = screen(vehicle,'partner');
    for (const [s, count] of [[branded,10],[partner,5]]) {
      s.tick(59999); assert.equal(s.element('fleet').hidden,true);
      s.tick(1); assert.equal(s.element('fleet').hidden,false);
      s.tick(8500 * (count - 1)); assert.equal(new Set(s.events).size,count);
      s.tick(8500); assert.equal(s.element('fleet').hidden,true);
      s.tick(59999); assert.equal(s.element('fleet').hidden,true);
      s.tick(1); assert.equal(s.events[count],s.events[0]);
    }
    assert.deepEqual(branded.events.slice(0,10).filter((_,i)=>i%2===1),partner.events.slice(0,5));
    assert.equal(branded.element('booking-code').hidden,false);
    assert.equal(partner.element('booking-code').hidden,true);
    assert.equal(partner.element('tip').hidden,false);
  }
});
test('playing and backgrounding freeze the slideshow; returning resumes the remaining time', () => {
  const s = screen('vehicle-2','pimentel');
  s.tick(62000);
  s.run('show("games","Games")');
  s.tick(180000); assert.equal(s.events.length,1);
  s.run('close()');
  s.tick(6499); assert.equal(s.events.length,1);
  s.tick(1); assert.equal(s.events.length,2);
  s.document.hidden = true; s.listeners.visibilitychange();
  s.tick(85000); assert.equal(s.events.length,2);
  s.document.hidden = false; s.listeners.visibilitychange();
  s.tick(8500); assert.equal(s.events.length,3);
});
test('a live mode change clears the commercial slide and respects the new per-screen tips flag', () => {
  const s = screen('vehicle-1','pimentel');
  s.tick(60000);
  s.run('render({mode:"partner",tips:false})');
  assert.equal(s.element('fleet').hidden,true);
  for (const id of ['logo','book','booking-code','tip']) assert.equal(s.element(id).hidden,true);
  s.tick(60000); assert.match(s.events.at(-1),/back-bay/);
});
test('the three regional images are real local WebP assets', () => {
  for (const name of ['logan','new-hampshire','rhode-island']) {
    const data = readFileSync(join(base,'slides',name+'.webp'));
    assert.equal(data.toString('ascii',8,12),'WEBP');
  }
});

test('the branded cover gets a full minute after its artwork loads, not after opening the shell', async () => {
  let finishLoading;
  class Image {
    decode() { return new Promise(resolve => { finishLoading = resolve; }); }
  }
  const branded = screen('vehicle-1', 'pimentel', true, { Image });
  branded.tick(3000);
  assert.equal(branded.element('fleet').hidden, true);
  finishLoading();
  await new Promise(resolve => setImmediate(resolve));
  branded.tick(59999);
  assert.equal(branded.element('fleet').hidden, true);
  branded.tick(1);
  assert.equal(branded.element('fleet').hidden, false);
});

test('both screens return home on a photo tap and restart a full minute before the next lap', () => {
  for (const mode of ['pimentel', 'partner']) {
    const s = screen('vehicle-1', mode);
    const home = s.element('carousel-home');
    assert.equal(home.hidden, true);
    s.tick(62_000);
    assert.equal(home.hidden, false);
    s.run('show("games","Games")');
    home.onclick();
    assert.equal(s.element('fleet').hidden, false);
    s.run('close()');
    home.onclick();
    assert.equal(home.hidden, true);
    assert.equal(s.element('fleet').hidden, true);
    assert.equal(s.element('booking-code').hidden, mode === 'partner');
    assert.equal(s.element('tip').hidden, false);
    s.tick(59_999);
    assert.equal(s.element('fleet').hidden, true);
    s.tick(1);
    assert.equal(home.hidden, false);
    assert.equal(s.events.at(-1), s.events[0]);
  }
});

test('branded Suburban shows 12 + 13 unique images, with exactly 60 and 45 seconds of cover', () => {
  const s = screen('vehicle-1', 'pimentel');
  s.tick(59_999);
  assert.equal(s.element('fleet').hidden, true);
  s.tick(1);
  assert.match(s.events[0], /meet-cesar/);
  s.tick(5_000 * 11);
  assert.equal(s.events.length, 12);
  assert.equal(s.element('fleet').hidden, false);
  s.tick(5_000);
  assert.equal(s.element('fleet').hidden, true);
  s.tick(44_999);
  assert.equal(s.events.length, 12);
  assert.equal(s.element('fleet').hidden, true);
  s.tick(1);
  assert.match(s.events[12], /hourly-cesar/);
  s.tick(5_000 * 12);
  assert.equal(new Set(s.events).size, 25);
  assert.equal(s.element('book').hidden, false);
  assert.equal(s.element('booking-code').hidden, false);
  s.tick(5_000);
  assert.equal(s.element('fleet').hidden, true);
  s.tick(59_999);
  assert.equal(s.events.length, 25);
  s.tick(1);
  assert.equal(s.events[25], s.events[0]);
  const routerSource = readFileSync(join(base, 'router.js'), 'utf8');
  for (const url of s.events.slice(0, 25)) {
    const file = url.split('/').pop();
    assert.ok(routerSource.includes("'" + file + "'"), file + ' is routed explicitly');
    const actual = file === 'airport.webp' ? join(base, '../../assets/airport-transfer.webp') :
      file === 'executive.webp' ? join(base, '../../assets/executive-chauffeur.webp') : join(base, 'slides', file);
    assert.equal(readFileSync(actual).toString('ascii', 8, 12), 'WEBP', file);
  }
});

test('partner on Suburban keeps its original five attractions and timings; no branded portraits', () => {
  const s = screen('vehicle-1', 'partner');
  s.tick(60_000 + 8_500 * 4);
  assert.deepEqual(s.events.map(f => f.split('/').pop()), [
    'back-bay.webp', 'logan.webp', 'new-hampshire.webp', 'seaport.webp', 'rhode-island.webp'
  ]);
  assert.equal(s.element('book').hidden, true);
  assert.equal(s.element('booking-code').hidden, true);
  s.tick(8_500);
  assert.equal(s.element('fleet').hidden, true);
  s.tick(60_000);
  assert.equal(s.events.at(-1), s.events[0]);
});

test('branded Suburban pauses during games and tapping in the second block resets a full minute', () => {
  const s = screen('vehicle-1', 'pimentel');
  s.tick(165_000);
  assert.equal(s.events.length, 13);
  s.tick(1_000);
  s.run('show("games","Games")');
  s.tick(100_000);
  assert.equal(s.events.length, 13);
  s.run('close()');
  s.tick(3_999);
  assert.equal(s.events.length, 13);
  s.tick(1);
  assert.equal(s.events.length, 14);
  s.element('carousel-home').onclick();
  s.tick(59_999);
  assert.equal(s.element('fleet').hidden, true);
  s.tick(1);
  assert.equal(s.events.at(-1), s.events[0]);
});

test('Suburban advertisements default to English; language toggle changes the same slide in place', () => {
  const s = screen('vehicle-1','pimentel');
  s.tick(60_000);
  const image = s.element('fleet');
  const btn = s.element('language');
  assert.match(image.src,/meet-cesar[.]webp$/);
  assert.match(image.alt,/Meet César/);
  s.tick(1000);
  btn.onclick();
  assert.match(image.src,/meet-cesar-es[.]webp$/);
  assert.equal(image.alt,'Conoce a César Pimentel, tu chofer');
  btn.onclick();
  assert.match(image.src,/meet-cesar[.]webp$/);
  assert.match(image.alt,/Meet César/);
  s.tick(3999);
  assert.match(image.src,/meet-cesar[.]webp$/);
  s.tick(1);
  assert.match(image.src,/back-bay[.]webp$/);
  const router = readFileSync(join(base, 'router.js'), 'utf8');
  for (const name of ['meet','logan','hourly','executive']) {
    const f = 'suburban1-' + name + '-cesar-es.webp';
    assert.ok(router.includes("'" + f + "'"));
    assert.equal(readFileSync(join(base,'slides',f)).toString('ascii',8,12),'WEBP');
  }
});

test('tapping any tip QR isolates the original code and Back restores the three options', () => {
  for (const [id,mode] of [['vehicle-1','pimentel'], ['ipad-backup','partner']]) {
    const s = screen(id, mode);
    const spanish = mode === 'partner';
    if (spanish) s.element('language').onclick();
    s.element('tip').onclick();
    const [, grid, back] = s.element('activity-content').children;
    assert.equal(back.hidden, true);
    assert.equal(back.textContent, spanish ? 'Volver a todos los códigos' : 'Back to all codes');
    assert.deepEqual(grid.children.map(card => card.dataset.provider), ['venmo','zelle','cash-app']);
    for (const card of grid.children) {
      assert.equal(card.tag, 'button');
      assert.equal(card.children[0].children[0].src, '/passenger-assets/' + card.dataset.provider + '.png');
      card.onclick();
      assert.equal(back.hidden, false);
      assert.equal(s.focused(), back);
      assert.equal(grid.classList.contains('payment-grid-expanded'), true);
      assert.deepEqual(grid.children.filter(option => !option.hidden), [card]);
      assert.equal(card.attributes['aria-expanded'], 'true');
      back.onclick();
      assert.equal(s.focused(), card);
      assert.equal(grid.children.every(option => !option.hidden && option.attributes['aria-expanded'] === 'false'), true);
    }
    grid.children[1].onclick();
    s.element('close').onclick();
    assert.equal(s.element('activity').open, false);
    s.element('tip').onclick();
    assert.equal(s.element('activity-content').children[1].children.every(card => !card.hidden), true);
    s.run('render({mode: ' + JSON.stringify(mode) + ', tips: false})');
    assert.equal(s.element('activity').open, false);
    assert.equal(s.element('tip').hidden, true);
  }
});

test('game menu offers four illustrated cards in the chosen language and pauses the carousel', () => {
  for (const [vehicle, mode, spanish] of [['ipad-backup','pimentel',false], ['vehicle-1','partner',true]]) {
    const s = screen(vehicle, mode);
    if (spanish) s.element('language').onclick();
    s.tick(3000);
    s.element('games').onclick();
    assert.equal(s.element('activity').dataset.game, 'menu');
    assert.equal(s.element('activity-title').textContent, spanish ? 'Elige un juego' : 'Pick a game');
    const [, picker, credits] = s.element('activity-content').children;
    assert.deepEqual(picker.children.map(card => card.dataset.theme), ['boston','trivia','memory','star']);
    assert.equal(picker.children.every(card => card.children[0].children[0].tag === 'svg'), true);
    assert.equal(credits.textContent, spanish ? 'Créditos de fotos' : 'Photo credits');
    s.tick(180000);
    assert.equal(s.events.length, 0);
    picker.children[0].onclick();
    assert.equal(s.element('activity').dataset.game, 'trivia');
    assert.match(s.element('activity-content').children[0].textContent, /1 \/ 4/);
    s.element('close').onclick();
    assert.equal(s.element('activity').dataset.game, undefined);
    s.tick(56999);
    assert.equal(s.events.length, 0);
    s.tick(1);
    assert.equal(s.events.length, 1);
  }
});

test('partner VIP gets every new Boston photo once, with configured scenic extras kept last', async () => {
  const {pathToFileURL}=require('node:url');
  const {bostonSlides,partnerBostonSets,partnerBostonBlocks}=await import(pathToFileURL(join(base,'vip/boston-carousel.mjs')));
  const all=partnerBostonSets.flat();
  assert.deepEqual(partnerBostonSets.map(group=>group.length),[8,9]);
  assert.deepEqual(new Set(all.map(photo=>photo.file)),new Set(bostonSlides.map(photo=>photo.file)));
  assert.equal(all.length,new Set(all.map(photo=>photo.file)).size);
  const extras=['logan.webp','skyline.webp',all[0].file,'new-hampshire.webp','logan.webp'];
  const actual=partnerBostonBlocks(extras).flat();
  assert.equal(new Set(actual).size,19);
  assert.deepEqual(actual.slice(-2),['logan.webp','new-hampshire.webp']);
});
