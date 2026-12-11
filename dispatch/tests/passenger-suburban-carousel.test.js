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
      hidden: true, dataset: {}, classList: { add() {}, remove() {}, toggle() {} },
      addEventListener() {}, replaceChildren() {}, showModal() { this.open = true; }, close() { this.open = false; },
      get src() { return this._src; }, set src(value) { this._src = value; if (id === 'fleet') events.push(value); }
    });
    return elements.get(id);
  };
  const document = { getElementById: element, querySelectorAll: () => [], querySelector: () => element('main'), addEventListener: (x,f) => listeners[x]=f,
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
  return { element, events, run, document, listeners, tick(ms) {
    const end = now + ms;
    while (true) {
      const next = [...timers.entries()].sort((a,b) => a[1].at-b[1].at)[0];
      if (!next || next[1].at > end) break;
      now = next[1].at; timers.delete(next[0]); next[1].fn();
    }
    now = end;
  }};
}
test('Suburban and iPad alternate exactly five commercial and five tourism photos; partner gets precisely the tourism subset', () => {
  for (const vehicle of ['vehicle-1', 'vehicle-2', 'ipad-backup']) {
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
  const s = screen('vehicle-1','pimentel');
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
