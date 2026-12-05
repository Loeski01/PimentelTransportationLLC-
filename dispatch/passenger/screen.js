'use strict';

const byId = id => document.getElementById(id);
const dialog = byId('activity');
const content = byId('activity-content');
const originalStrings = Array.from(document.querySelectorAll('[data-es]'), element => [element, element.textContent]);
const vehicle = location.pathname.split('/').filter(Boolean).find(part => /^vehicle-\d+$/.test(part));
const bookingUrl = new URL('https://loeski01.github.io/PimentelTransportationLLC-/');
bookingUrl.searchParams.set('vehicle', vehicle);
bookingUrl.searchParams.set('sharedScreen', '1');
bookingUrl.hash = 'reserva';
let spanish = false;
let activity = '';
let bookingTimer;
let current = { mode: 'partner', tips: false };
const text = (en, es) => spanish ? es : en;
const photos = ['suburban.webp', 'escalade.webp', 'pimentel-waterfront-ad.webp'];
const suburbanCarousel = () => vehicle === 'vehicle-1' && current.mode === 'pimentel';
let photo = 0;
const landscapeSlides = [
  { file: 'faneuil-hall.webp', title: ['Historic Faneuil Hall', 'Faneuil Hall histórico'], credit: 'Bestbudbrian · CC BY-SA 4.0' },
  { file: 'beacon-hill-art.webp', title: ['Beacon Hill at sunset', 'Beacon Hill al atardecer'], credit: ['AI illustration', 'Ilustración con IA'] },
  { file: 'old-state-house.webp', title: ['Old State House · Downtown Boston', 'Old State House · Centro de Boston'], credit: 'Bethany Wagner · CC BY-SA 4.0' },
  { file: 'seaport.webp', title: ['Fan Pier · Seaport', 'Fan Pier · Seaport'], credit: 'Beyond My Ken · CC BY-SA 4.0' },
  { file: 'uss-constitution.webp', title: ['USS Constitution · Boston Harbor', 'USS Constitution · Puerto de Boston'], credit: 'James Devine · U.S. Navy' },
  { file: 'public-garden-art.webp', title: ['Spring at Boston Public Garden', 'Primavera en el Jardín Público de Boston'], credit: ['AI illustration', 'Ilustración con IA'] },
  { file: 'back-bay.webp', title: ['Commonwealth Avenue · Back Bay', 'Commonwealth Avenue · Back Bay'], credit: 'Ajay Suresh · CC BY 2.0' },
  { file: 'skyline.webp', title: ['Boston skyline · Charles River', 'Panorama de Boston · Río Charles'], credit: 'Chris Rycroft · CC BY 2.0' }
];
const serviceSlides = [
  {
    file: 'pimentel-waterfront-ad.webp',
    title: 'Reserve your next ride',
    detail: 'Executive transportation across MA, NH and RI'
  },
  { file: 'suburban.webp', title: ['Executive SUV service', 'Servicio en SUV ejecutiva'] },
  { file: 'airport.webp', title: ['Boston Logan Airport transfers', 'Traslados al aeropuerto Boston Logan'] },
  {
    file: 'pimentel-hotel-ad.webp',
    title: 'Executive chauffeur service',
    detail: 'Airport transfers · Corporate travel · Private events'
  },
  { file: 'pimentel-waterfront-ad.webp', title: ['Corporate transportation', 'Transporte corporativo'] },
  { file: 'escalade.webp', title: ['Private event transportation', 'Transporte para eventos privados'] },
  { file: 'suburban.webp', title: ['Hourly chauffeur service', 'Chofer privado por horas'] },
  { file: 'suburban.webp', title: ['Private round-trip rides', 'Traslados privados de ida y vuelta'] }
];
const brandedSlides = landscapeSlides.flatMap((scene, index) => serviceSlides[index] ? [scene, serviceSlides[index]] : [scene]);
const persistentSlides = brandedSlides.filter(slide => slide.file !== 'escalade-interior.webp');
// Exclusive to the Suburban 1 screen in Pimentel mode. All photos are served by this app.
const localCarousel = [
  { file: 'suburban1-suburban-boston.webp' },
  { file: 'suburban1-fleet-night.webp' },
  { file: 'suburban1-fenway-park.webp' },
  { file: 'suburban1-boston-library.webp' },
  { file: 'suburban1-fleet-ad.webp' },
  { file: 'suburban1-td-garden.webp' },
  { file: 'suburban1-escalade-exterior.webp' },
  { file: 'suburban1-trinity-evening.webp' },
  { file: 'suburban1-airport-ad.webp' },
  { file: 'suburban1-prudential.webp' },
  { file: 'suburban1-trinity-day.webp' },
];
const slideSrc = slide => '/passenger-assets/' + slide.file;
const idleShow = byId('idle-show');
let idlePhoto = byId('idle-photo');
const idleActions = byId('idle-actions');
const mirroredActions = ['book','rate','tip','games'].map(id => [byId(id),byId('idle-'+id+'-button')]);
for (const [original, mirror] of mirroredActions) {
  mirror.onclick = () => { wakeScreen(); original.click(); };
}
function placeActions(fullscreen) {
  idleActions.hidden = !fullscreen;
  if (fullscreen) for (const [original, mirror] of mirroredActions) mirror.hidden = original.hidden;
}
const dismissIdle = byId('idle-dismiss');
let inactivityTimer;
let slideTimer;
let slideIndex = 0;

function renderSlide() {
  const slides = current.mode === 'pimentel' ? persistentSlides : landscapeSlides;
  const slide = slides[slideIndex];
  idlePhoto.src = slideSrc(slide);
  const promotion = typeof slide.title === 'string';
  byId('idle-caption').textContent = promotion ? slide.title : text(...slide.title);
  byId('idle-return').textContent = promotion ? 'Tap to return to the menu' : text('Tap to return to the menu', 'Toca para volver al menú');
  byId('idle-booking-caption').textContent = promotion ? 'Scan to book' : text('Scan to book', 'Escanea para reservar');
  const detail = byId('idle-promotion');
  detail.hidden = !slide.detail;
  detail.textContent = slide.detail ?? '';
  byId('idle-credit').textContent = Array.isArray(slide.credit) ? text(...slide.credit) : slide.credit ?? '';
  slideIndex = (slideIndex + 1) % slides.length;
}

function startSlides() {
  clearInterval(slideTimer);
  stopLocalCarousel();
  slideIndex = 0;
  byId('idle-booking').hidden = byId('idle-brand').hidden = current.mode !== 'pimentel';
  idleShow.classList.toggle('suburban-fullscreen', suburbanCarousel());
  placeActions(suburbanCarousel());
  const image = document.createElement('img');
  image.id = 'idle-photo';
  image.alt = '';
  idlePhoto.replaceWith(image);
  idlePhoto = image;
  if (suburbanCarousel()) {
    byId('idle-caption').textContent = '';
    byId('idle-credit').textContent = '';
    byId('idle-promotion').hidden = true;
    byId('idle-return').textContent = text('Tap to return to the menu', 'Toca para volver al menú');
    byId('idle-booking-caption').textContent = text('Scan to book', 'Escanea para reservar');
    startLocalCarousel();
    return;
  }
  image.addEventListener('error', () => {
    if (!idleShow.hidden && !suburbanCarousel() && idlePhoto === image) wakeScreen();
  });
  renderSlide();
  slideTimer = setInterval(renderSlide, 8000);
}

function countInactivity() {
  clearTimeout(inactivityTimer);
  if (dialog.open || !idleShow.hidden) return;
  inactivityTimer = setTimeout(() => {
    if (dialog.open) return;
    idleShow.hidden = false;
    byId('passenger-home').inert = true;
    startSlides();
    dismissIdle.focus({ preventScroll: true });
  }, suburbanCarousel() ? 60000 : 45000);
}

function wakeScreen() {
  clearInterval(slideTimer);
  stopLocalCarousel();
  idleShow.hidden = true;
  placeActions(false);
  byId('passenger-home').inert = false;
  byId('language').focus({ preventScroll: true });
  countInactivity();
}

dismissIdle.onclick = wakeScreen;
document.addEventListener('pointerdown', countInactivity);
document.addEventListener('keydown', event => {
  if (!idleShow.hidden && event.key === 'Escape') wakeScreen();
  else countInactivity();
});


function add(tag, value, parent = content) {
  const element = document.createElement(tag);
  element.textContent = value;
  parent.append(element);
  return element;
}

function button(label, handler, parent) {
  const element = add('button', label, parent);
  element.onclick = handler;
  return element;
}

function show(name, title) {
  if (!idleShow.hidden) wakeScreen();
  activity = name;
  byId('activity-title').textContent = title;
  content.replaceChildren();
  if (!dialog.open) dialog.showModal();
  countInactivity();
}

function close() {
  activity = '';
  clearTimeout(bookingTimer);
  dialog.close();
  content.replaceChildren();
  countInactivity();
}

function translate() {
  document.documentElement.lang = spanish ? 'es' : 'en';
  for (const [element, english] of originalStrings) element.textContent = text(english, element.dataset.es);
  byId('language').textContent = text('Español', 'English');
  if (current.mode === 'pimentel') byId('identity').textContent = 'Pimentel Transportation LLC';
}
byId('language').onclick = () => { spanish = !spanish; translate(); };
byId('close').onclick = close;
dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });

function render(state) {
  const branded = state.mode === 'pimentel';
  const modeChanged = current.mode !== state.mode;
  if ((activity === 'book' && !branded) || (activity === 'tip' && !state.tips)) close();
  current = state;
  document.body.classList.toggle('branded', branded);
  document.body.classList.toggle('suburban-one', vehicle === 'vehicle-1');
  for (const id of ['logo', 'book', 'booking-code', 'fleet']) byId(id).hidden = !branded;
  if (branded && !byId('fleet').hasAttribute('src')) byId('fleet').src = '/passenger-assets/' + photos[photo];
  byId('tip').hidden = !state.tips;
  translate();
  if (!idleShow.hidden) placeActions(suburbanCarousel());
  if (modeChanged && suburbanCarousel()) {
    if (!idleShow.hidden) wakeScreen();
    photo = 0;
    byId('fleet').src = '/passenger-assets/suburban.webp';
    countInactivity();
  } else if (modeChanged) {
    stopLocalCarousel();
    if (!idleShow.hidden) startSlides();
    else countInactivity();
  }
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function sync() {
  try {
    const response = await fetchWithTimeout('state', { cache: 'no-store' }, 4000);
    if (!response.ok) throw Error('Screen state unavailable');
    render(await response.json());
  } catch {
    // Retain the last successful state during transient network failures.
  } finally {
    setTimeout(sync, 4000);
  }
}

byId('book').onclick = () => {
  if (current.mode !== 'pimentel') return;
  show('book', text('Book a Ride', 'Reserva un viaje'));
  const frame = add('iframe', '');
  frame.title = byId('activity-title').textContent;
  frame.src = bookingUrl.href;
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');
  bookingTimer = setTimeout(close, 10 * 60 * 1000);
};
window.addEventListener('message', event => {
  if (event.origin !== bookingUrl.origin || activity !== 'book' ||
      event.source !== content.querySelector('iframe')?.contentWindow || event.data !== 'pimentel-booking-received') return;
  clearTimeout(bookingTimer);
  bookingTimer = setTimeout(close, 15000);
});

function showTipOptions(focusedProvider) {
  if (!current.tips) return;
  show('tip', text('Leave a Tip', 'Deja una propina'));
  add('p', text('Choose a payment app. Tipping is optional.', 'Elige una app de pago. La propina es opcional.'));
  const grid = add('div', '', content);
  grid.className = 'payment-grid';
  for (const [provider, file] of [['Venmo', 'venmo'], ['Zelle', 'zelle'], ['Cash App', 'cash-app']]) {
    const card = button(provider, () => showTipCode(provider, file), grid);
    card.classList.add('payment-option', file);
    const image = add('img', '', card);
    image.src = '/passenger-assets/' + file + '.png';
    image.alt = '';
    if (provider === focusedProvider) card.focus();
  }
}

function showTipCode(provider, file) {
  show('tip', provider);
  const detail = add('div', '', content);
  detail.classList.add('payment-detail', file);
  add('p', text('Scan this QR code with your phone.', 'Escanea este código QR con tu celular.'), detail);
  const image = add('img', '', detail);
  image.src = '/passenger-assets/' + file + '.png';
  image.alt = 'QR · ' + provider;
  button(text('Back to payment options', 'Volver a las opciones de propina'),
    () => showTipOptions(provider), detail).focus({ preventScroll: true });
}

byId('tip').onclick = () => showTipOptions();

byId('rate').onclick = () => {
  show('rate', text('Rate Your Driver', 'Valora a tu conductor'));
  const choices = add('div', '');
  choices.className = 'answers';
  const status = add('p', '');
  status.setAttribute('role', 'status');
  const submissionId = crypto.randomUUID();
  let selectedScore;
  for (let score = 1; score <= 5; score++) {
    button(score + ' ★', async () => {
      selectedScore ??= score;
      for (const choice of choices.children) choice.disabled = true;
      try {
        const response = await fetchWithTimeout('rating', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ score: selectedScore, submissionId })
        }, 7000);
        if (!response.ok) throw Error('Unable to send');
        status.textContent = text('Thank you for your feedback.', 'Gracias por tu valoración.');
      } catch {
        status.textContent = text('Unable to send. Tap your rating again to retry.', 'No se pudo enviar. Toca tu valoración para reintentar.');
        choices.children[selectedScore - 1].disabled = false;
      }
    }, choices);
  }
};

const boston = [
  [['Which river separates Boston from Cambridge?', '¿Qué río separa Boston de Cambridge?'], [['Charles','Charles'],['Hudson','Hudson'],['Mystic','Mystic']], 0],
  [['Where do the Red Sox play?', '¿Dónde juegan los Red Sox?'], [['TD Garden','TD Garden'],['Fenway Park','Fenway Park'],['Gillette Stadium','Gillette Stadium']], 1],
  [['What is Boston Logan’s airport code?', '¿Cuál es el código del aeropuerto Boston Logan?'], [['PVD','PVD'],['LGA','LGA'],['BOS','BOS']], 2],
  [['What color marks much of the Freedom Trail?', '¿Qué color marca gran parte del Freedom Trail?'], [['Red','Rojo'],['Blue','Azul'],['Green','Verde']], 0]
];
const general = [
  [['What is the largest ocean?', '¿Cuál es el océano más grande?'], [['Atlantic','Atlántico'],['Pacific','Pacífico'],['Indian','Índico']], 1],
  [['Which planet is known as the Red Planet?', '¿Cuál es el planeta rojo?'], [['Mars','Marte'],['Venus','Venus'],['Mercury','Mercurio']], 0],
  [['How many sides does a hexagon have?', '¿Cuántos lados tiene un hexágono?'], [['Five','Cinco'],['Seven','Siete'],['Six','Seis']], 2],
  [['Which instrument typically has 88 keys?', '¿Qué instrumento suele tener 88 teclas?'], [['Trumpet','Trompeta'],['Piano','Piano'],['Violin','Violín']], 1]
];
const localized = pair => text(...pair);
const gamesTitle = () => text('Games', 'Juegos');
function trivia(bank, title) {
  let points = 0;
  function question(index) {
    show('games', title);
    if (index === bank.length) {
      add('p', text('Score: ', 'Puntuación: ') + points + ' / ' + bank.length);
      button(text('Play again', 'Jugar de nuevo'), () => trivia(bank, title));
      button(gamesTitle(), games);
      return;
    }
    const [prompt, answers, correct] = bank[index];
    add('p', localized(prompt));
    const options = add('div', '');
    options.className = 'answers';
    const status = add('p', '');
    status.setAttribute('role', 'status');
    for (const [answerId, answer] of answers.entries()) {
      button(localized(answer), () => {
        for (const option of options.children) option.disabled = true;
        if (answerId === correct) points++;
        status.textContent = answerId === correct ? text('Correct!', '¡Correcto!') :
          text('Answer: ', 'Respuesta: ') + localized(answers[correct]);
        button(text('Continue', 'Continuar'), () => question(index + 1)).focus();
      }, options);
    }
  }
  question(0);
}

function memory() {
  show('games', text('Memory Match', 'Juego de memoria'));
  const symbols = ['★', '▲', '●', '■', '♥', '☀'];
  const cards = [...symbols, ...symbols];
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  const grid = add('div', '');
  grid.className = 'cards';
  const status = add('p', '');
  status.setAttribute('role', 'status');
  let first, waiting = false, pairs = 0;
  for (const [index, symbol] of cards.entries()) {
    const card = button('?', () => {
      if (waiting || first === card) return;
      card.textContent = symbol;
      if (!first) { first = card; return; }
      const other = first;
      first = null;
      if (other.textContent === symbol) {
        card.disabled = other.disabled = true;
        if (++pairs === symbols.length) status.textContent = text('All pairs matched!', '¡Encontraste todos los pares!');
      } else {
        waiting = true;
        setTimeout(() => {
          card.textContent = other.textContent = '?';
          waiting = false;
        }, 750);
      }
    }, grid);
    card.setAttribute('aria-label', text('Card ', 'Carta ') + (index + 1));
  }
  button(text('Play again', 'Jugar de nuevo'), memory);
  button(gamesTitle(), games);
}

function games() {
  show('games', gamesTitle());
  const bostonTitle = text('Boston Trivia', 'Trivia de Boston');
  const generalTitle = text('General Trivia', 'Trivia general');
  button(bostonTitle, () => trivia(boston, bostonTitle));
  button(generalTitle, () => trivia(general, generalTitle));
  button(text('Memory Match', 'Juego de memoria'), memory);
}

byId('games').onclick = games;
setInterval(() => {
  if (current.mode !== 'pimentel' || !idleShow.hidden || suburbanCarousel()) return;
  photo = (photo + 1) % photos.length;
  byId('fleet').src = '/passenger-assets/' + photos[photo];
}, 8500);
let localIndex = -1;
let carouselBusy = false;
let carouselTimer;
let carouselGeneration = 0;
function stopLocalCarousel() {
  clearInterval(carouselTimer);
  carouselGeneration++;
  carouselBusy = false;
}
function startLocalCarousel() {
  stopLocalCarousel();
  localIndex = -1;
  rotateLocal();
  carouselTimer = setInterval(rotateLocal, 15000);
}
function rotateLocal() {
  if (!suburbanCarousel() || idleShow.hidden || carouselBusy) return;
  carouselBusy = true;
  const generation = carouselGeneration;
  let attempts = 0;
  const advance = () => {
    if (!suburbanCarousel() || idleShow.hidden || ++attempts > localCarousel.length) { carouselBusy = false; return; }
    localIndex = (localIndex + 1) % localCarousel.length;
    const next = new Image();
    let done = false;
    const finish = ok => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      if (generation !== carouselGeneration) return;
      if (ok && suburbanCarousel() && !idleShow.hidden) {
        idlePhoto.classList.toggle('uncropped-slide',
          next.naturalHeight > next.naturalWidth || /(?:suburban-boston|fleet-ad|airport-ad)\.webp$/.test(next.src));
        idlePhoto.src = next.src;
        carouselBusy = false;
      } else advance();
    };
    const timeout = setTimeout(() => finish(false), 2500);
    next.onload = () => finish(true);
    next.onerror = () => finish(false);
    next.src = slideSrc(localCarousel[localIndex]);
  };
  advance();
}
if (document.querySelector('link[rel=manifest]') && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js?v=20261205mint', { updateViaCache: 'none' }).catch(() => {});
countInactivity();
sync();
