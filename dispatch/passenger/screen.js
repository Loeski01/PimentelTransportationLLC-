'use strict';

const byId = id => document.getElementById(id);
const dialog = byId('activity');
const content = byId('activity-content');
const originalStrings = Array.from(document.querySelectorAll('[data-es]'), element => [element, element.textContent]);
const vehicle = location.pathname.split('/')[2];
const bookingUrl = new URL('https://loeski01.github.io/PimentelTransportationLLC-/');
bookingUrl.searchParams.set('vehicle', vehicle);
bookingUrl.searchParams.set('sharedScreen', '1');
bookingUrl.hash = 'reserva';
let spanish = false;
let activity = '';
let bookingTimer;
let current = { mode: 'partner', tips: false };
const text = (en, es) => spanish ? es : en;
const tourismPhotos = [
  ['back-bay.webp', 'Back Bay, Boston'], ['logan.webp', 'Boston Logan International Airport'],
  ['new-hampshire.webp', 'Mount Washington, New Hampshire'], ['seaport.webp', 'Boston Seaport'],
  ['rhode-island.webp', 'Cliff Walk, Newport, Rhode Island']
];
const companyPhotos = [
  ['suburban.webp', 'Pimentel Suburban'], ['airport.webp', 'Airport transfer'],
  ['executive.webp', 'Executive chauffeur service'], ['suburban1-escalade-exterior.webp', 'Cadillac Escalade'],
  ['pimentel-hotel-ad.webp', 'Pimentel hotel transfer']
];
const brandedPhotos = companyPhotos.flatMap((item, index) => [item, tourismPhotos[index]]);
// The two-block campaign is only for Suburban 1 in the branded mode.
const suburbanBrandBlocks = [
  [
    ['suburban1-meet-cesar.webp', 'Meet César Pimentel, your chauffeur', 'suburban1-meet-cesar-es.webp', 'Conoce a César Pimentel, tu chofer'],
    ['back-bay.webp', 'Back Bay, Boston'],
    ['suburban1-fleet-detail.webp', 'Pimentel fleet vehicle'],
    ['old-state-house.webp', 'Old State House'],
    ['suburban1-logan-cesar.webp', 'To and from Boston Logan Airport with César Pimentel', 'suburban1-logan-cesar-es.webp', 'Hacia y desde el aeropuerto Logan con César Pimentel'],
    ['logan.webp', 'Boston Logan International Airport'],
    ['suburban1-executive-cesar.webp', 'Executive transportation with César Pimentel', 'suburban1-executive-cesar-es.webp', 'Transporte ejecutivo con César Pimentel'],
    ['faneuil-hall.webp', 'Faneuil Hall'],
    ['suburban1-escalade-exterior.webp', 'Cadillac Escalade'],
    ['seaport.webp', 'Boston Seaport'],
    ['pimentel-hotel-ad.webp', 'Hotel transfers by Pimentel'],
    ['uss-constitution.webp', 'USS Constitution']
  ],
  [
    ['suburban1-hourly-cesar.webp', 'Private rides by the hour with César Pimentel', 'suburban1-hourly-cesar-es.webp', 'Chofer privado por horas con César Pimentel'],
    ['suburban1-boston-library.webp', 'Boston Public Library'],
    ['suburban1-comfort-ride.webp', 'Comfort vehicle example'],
    ['suburban1-fenway-park.webp', 'Fenway Park'],
    ['suburban.webp', 'Pimentel Suburban'],
    ['suburban1-trinity-day.webp', 'Trinity Church, Copley Square'],
    ['suburban1-fleet-night.webp', 'Pimentel executive fleet at night'],
    ['suburban1-td-garden.webp', 'TD Garden'],
    ['airport.webp', 'Private airport transfers'],
    ['skyline.webp', 'Boston Back Bay skyline'],
    ['executive.webp', 'Executive chauffeur service'],
    ['new-hampshire.webp', 'Mount Washington, New Hampshire'],
    ['pimentel-waterfront-ad.webp', 'Reserve your next ride with Pimentel']
  ]
];
const suburbanCampaign = () => vehicle === 'vehicle-1' && current.mode === 'pimentel';
const homeDuration = 60_000;
const suburbanSecondHomeDuration = 45_000;
const suburbanSlideDuration = 5_000;
const slideDuration = 8_500;
const fleet = byId('fleet');
const carouselHome = byId('carousel-home');
const preview = location.pathname.endsWith('/preview');
let photo = -1;
let activeSlide;
let campaignBlock = 0;
let carouselTimer;
let deadline;
let remaining = homeDuration;
let waitingForCover = false;
let coverLoadSequence = 0;

function prepareBrandedCover() {
  if (typeof Image !== 'function' || typeof Image.prototype.decode !== 'function') return;
  waitingForCover = true;
  const sequence = ++coverLoadSequence;
  const artwork = new Image();
  artwork.src = '/passenger-assets/pimentel-welcome-cover.jpg';
  const settle = () => {
    if (sequence !== coverLoadSequence) return;
    waitingForCover = false;
    resumeCarousel();
  };
  const fallback = setTimeout(settle, 5000);
  artwork.decode().catch(() => {}).then(() => {
    clearTimeout(fallback);
    settle();
  });
}

function pauseCarousel() {
  if (carouselTimer === undefined) return;
  clearTimeout(carouselTimer);
  carouselTimer = undefined;
  remaining = Math.max(0, deadline - Date.now());
}

function resumeCarousel() {
  if (activity || document.hidden || carouselTimer !== undefined ||
      (current.mode === 'pimentel' && waitingForCover)) return;
  deadline = Date.now() + remaining;
  carouselTimer = setTimeout(() => {
    carouselTimer = undefined;
    advanceCarousel();
  }, remaining);
}

function resetCarousel(nextBlock = 0) {
  pauseCarousel();
  photo = -1;
  activeSlide = undefined;
  campaignBlock = nextBlock;
  fleet.hidden = true;
  carouselHome.hidden = true;
  document.body.classList.remove('slideshow');
  remaining = campaignBlock === 1 ? suburbanSecondHomeDuration : homeDuration;
}

function advanceCarousel() {
  if (activity || document.hidden) return;
  const withCampaign = suburbanCampaign();
  const photos = withCampaign ? suburbanBrandBlocks[campaignBlock] :
    current.mode === 'pimentel' ? brandedPhotos : tourismPhotos;
  if (++photo >= photos.length) resetCarousel(withCampaign ? 1 - campaignBlock : 0);
  else {
    activeSlide = photos[photo];
    renderSlideLanguage();
    fleet.hidden = false;
    carouselHome.hidden = false;
    document.body.classList.add('slideshow');
    remaining = withCampaign ? suburbanSlideDuration : slideDuration;
  }
  resumeCarousel();
}
function renderSlideLanguage() {
  if (!activeSlide) return;
  const [file, caption, fileEs, captionEs] = activeSlide;
  const src = '/passenger-assets/' + (spanish && fileEs ? fileEs : file);
  if (fleet.getAttribute('src') !== src) fleet.src = src;
  fleet.alt = spanish && captionEs ? captionEs : caption;
}
function returnToWelcome() {
  if (photo < 0 || activity) return;
  resetCarousel();
  resumeCarousel();
}
carouselHome.onclick = returnToWelcome;
document.querySelector('main')?.addEventListener('click', event => {
  if (!event.target.closest('button, a, #codes')) returnToWelcome();
});
fleet.addEventListener('error', () => {
  if (fleet.hidden || activity || document.hidden) return;
  pauseCarousel();
  advanceCarousel();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pauseCarousel();
  else resumeCarousel();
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
  activity = name;
  pauseCarousel();
  dialog.dataset.activity = name;
  delete dialog.dataset.game;
  byId('activity-title').textContent = title;
  content.replaceChildren();
  if (!dialog.open) dialog.showModal();
}

function close() {
  activity = '';
  delete dialog.dataset.activity;
  delete dialog.dataset.game;
  clearTimeout(bookingTimer);
  dialog.close();
  content.replaceChildren();
  resumeCarousel();
}

function translate() {
  document.documentElement.lang = spanish ? 'es' : 'en';
  for (const [element, english] of originalStrings) element.textContent = text(english, element.dataset.es);
  byId('language').textContent = text('Español', 'English');
  renderSlideLanguage();
  if (current.mode === 'pimentel') byId('identity').textContent = 'Pimentel Transportation LLC';
}
byId('language').onclick = () => { spanish = !spanish; translate(); };
byId('close').onclick = close;
dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });

function render(state) {
  const branded = state.mode === 'pimentel';
  if ((activity === 'book' && !branded) || (activity === 'tip' && !state.tips)) close();
  if (current.mode !== state.mode) {
    resetCarousel();
    if (branded) prepareBrandedCover();
  }
  current = state;
  document.body.classList.toggle('branded', branded);
  for (const id of ['logo', 'book', 'booking-code', 'cover-mast', 'cover-vehicle', 'cover-footer', 'cover-book-now']) byId(id).hidden = !branded;
  byId('tip').hidden = !state.tips;
  translate();
  resumeCarousel();
}

async function sync() {
  try {
    const response = await fetch('state', { cache: 'no-store', signal: AbortSignal.timeout(4000) });
    if (!response.ok) throw Error('Screen state unavailable');
    render(await response.json());
  } catch {
    // A transient connection failure must not reset this screen's last saved mode.
    resumeCarousel();
  } finally {
    setTimeout(sync, 4000);
  }
}

byId('cover-book-now').onclick = () => byId('book').click();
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

byId('tip').onclick = () => {
  if (!current.tips) return;
  show('tip', text('Leave a Tip', 'Deja una propina'));
  const prompt = add('p', '');
  const grid = add('div', '');
  grid.className = 'payment-grid';
  const cards = [];
  let expanded;
  const select = selected => {
    const previous = expanded;
    expanded = selected;
    grid.classList.toggle('payment-grid-expanded', Boolean(selected));
    prompt.textContent = selected
      ? text('Scan this code with your phone. Tipping is optional.', 'Escanea este código con tu teléfono. La propina es opcional.')
      : text('Tap a code to enlarge it. Tipping is optional.', 'Toca un código para ampliarlo. La propina es opcional.');
    back.hidden = !selected;
    for (const card of cards) {
      card.hidden = Boolean(selected && card !== selected);
      card.setAttribute('aria-expanded', String(card === selected));
    }
    if (selected) back.focus();
    else previous?.focus();
  };
  for (const [provider, file] of [['Venmo','venmo'], ['Zelle','zelle'], ['Cash App','cash-app']]) {
    const card = button('', () => select(expanded === card ? undefined : card), grid);
    card.type = 'button';
    card.className = 'payment-card';
    card.dataset.provider = file;
    const code = add('span', '', card);
    code.className = 'payment-code';
    const image = add('img', '', code);
    image.src = '/passenger-assets/' + file + '.png';
    image.alt = '';
    add('span', provider, card).className = 'payment-label';
    cards.push(card);
  }
  const back = button(text('Back to all codes', 'Volver a todos los códigos'), () => select());
  back.type = 'button';
  back.className = 'payment-back';
  select();
};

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
        if (preview) {
          status.textContent = text('Preview only. No rating was sent.', 'Solo vista previa. No se envió una valoración.');
          return;
        }
        const response = await fetch('rating', {
          method: 'POST', signal: AbortSignal.timeout(7000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ score: selectedScore, submissionId })
        });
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
const gamesTitle = () => text('Back to games', 'Volver a juegos');
function gameScreen(stage, title) {
  show('games', title);
  dialog.dataset.game = stage;
}

function gameProgress(value) {
  add('p', value).className = 'game-progress';
}

function gameResult(value, parent = content) {
  const result = add('p', value, parent);
  result.className = 'game-result';
  result.setAttribute('role', 'status');
  return result;
}

function gameActions() {
  const actions = add('div', '');
  actions.className = 'game-actions';
  return actions;
}

function celebrate(result) {
  result.classList.add('game-celebration');
}
function trivia(bank, title) {
  let points = 0;
  function question(index) {
    gameScreen('trivia', title);
    if (index === bank.length) {
      const result = gameResult(text('Score: ', 'Puntuación: ') + points + ' / ' + bank.length);
      if (points === bank.length) celebrate(result);
      const actions = gameActions();
      button(text('Play again', 'Jugar de nuevo'), () => trivia(bank, title), actions);
      button(gamesTitle(), games, actions);
      return;
    }
    const [prompt, answers, correct] = bank[index];
    gameProgress(text('Question ', 'Pregunta ') + (index + 1) + ' / ' + bank.length);
    add('p', localized(prompt)).className = 'game-prompt';
    const options = add('div', '');
    options.className = 'answers';
    const status = gameResult('');
    const actions = gameActions();
    button(gamesTitle(), games, actions);
    for (const [answerId, answer] of answers.entries()) {
      button(localized(answer), () => {
        for (const option of options.children) option.disabled = true;
        options.children[correct].classList.add('game-right');
        if (answerId === correct) {
          points++;
          celebrate(status);
        } else options.children[answerId].classList.add('game-try');
        status.textContent = answerId === correct ? text('Correct!', '¡Correcto!') :
          text('Answer: ', 'Respuesta: ') + localized(answers[correct]);
        button(text('Continue', 'Continuar'), () => question(index + 1), actions).focus();
      }, options);
    }
  }
  question(0);
}

function memory() {
  gameScreen('memory', text('Memory Match', 'Juego de memoria'));
  gameProgress(text('Find six matching pairs', 'Encuentra los seis pares'));
  const symbols = ['★', '▲', '●', '■', '♥', '☀'];
  const cards = [...symbols, ...symbols];
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  const grid = add('div', '');
  grid.className = 'cards';
  const status = gameResult(text('Pairs: ', 'Pares: ') + '0 / ' + symbols.length);
  let first, waiting = false, pairs = 0;
  for (const [index, symbol] of cards.entries()) {
    const card = button('?', () => {
      if (waiting || first === card) return;
      card.textContent = symbol;
      card.classList.add('memory-open');
      card.setAttribute('aria-label', text('Card ', 'Carta ') + (index + 1) + ' · ' + symbol);
      if (!first) { first = card; return; }
      const other = first;
      first = null;
      if (other.textContent === symbol) {
        card.disabled = other.disabled = true;
        card.classList.add('memory-matched');
        other.classList.add('memory-matched');
        pairs++;
        status.textContent = pairs === symbols.length ? text('All pairs matched!', '¡Encontraste todos los pares!') :
          text('Pairs: ', 'Pares: ') + pairs + ' / ' + symbols.length;
        if (pairs === symbols.length) celebrate(status);
      } else {
        waiting = true;
        setTimeout(() => {
          for (const turned of [card, other]) {
            turned.textContent = '?';
            turned.classList.remove('memory-open');
            turned.setAttribute('aria-label', turned.dataset.closedLabel);
          }
          waiting = false;
        }, 750);
      }
    }, grid);
    card.dataset.closedLabel = text('Card ', 'Carta ') + (index + 1);
    card.setAttribute('aria-label', card.dataset.closedLabel);
  }
  const actions = gameActions();
  button(text('Play again', 'Jugar de nuevo'), memory, actions);
  button(gamesTitle(), games, actions);
}

function photoCredits() {
  show('credits', text('Photo credits', 'Créditos de fotos'));
  add('p', text('The tourism photos were resized and may be cropped to fit.',
    'Las fotos turísticas se ajustaron de tamaño y pueden recortarse para adaptarse a la pantalla.'));
  const list = add('ul', '');
  list.className = 'photo-credits-list';
  const rows = [
    ['Back Bay', 'Ajay Suresh', "Boston_-_Back_Bay%27s_Commonwealth_Avenue_(48718573608).jpg", 'by/2.0'],
    ['Boston Seaport', 'Beyond My Ken', '2017_Fan_Pier_and_Seaport_District_from_Central_Wharf.jpg', 'by-sa/4.0'],
    ['Boston Logan · Terminal E', 'TCY', 'Terminal_E,_Boston_Logan_Airport.jpg', 'by-sa/4.0'],
    ['Mount Washington', 'wwoods', 'Mt._Washington_from_Bretton_Woods.JPG', 'by-sa/2.5'],
    ['Newport · Cliff Walk', 'Melissa McMasters', 'Cliff_Walk,_Newport,_RI.jpg', 'by/2.0']
  ];
  for (const [title, creator, file, license] of rows) {
    const row = add('li', '', list);
    const source = add('a', title, row);
    source.href = 'https://commons.wikimedia.org/wiki/File:' + file;
    source.target = '_blank';
    source.rel = 'noopener noreferrer';
    row.append(' · ' + creator + ' · ');
    const terms = add('a', 'CC ' + license.replace('/', ' ').toUpperCase(), row);
    terms.href = 'https://creativecommons.org/licenses/' + license + '/';
    terms.target = '_blank';
    terms.rel = 'noopener noreferrer';
  }
  if (suburbanCampaign()) {
    const fullCredits = add('a', text('Full photo credits', 'Créditos completos de las fotos'));
    fullCredits.href = '/passenger-photo-credits';
    fullCredits.target = '_blank';
    fullCredits.rel = 'noopener noreferrer';
  }
  button(text('Back to games', 'Volver a juegos'), games);
}

function starHunt() {
  let round = 0;
  let target = -1;
  function next() {
    gameScreen('star', text('Find the Star', 'Encuentra la estrella'));
    if (round === 8) {
      celebrate(gameResult(text('You found all 8 stars!', '¡Encontraste las 8 estrellas!')));
      const actions = gameActions();
      button(text('Play again', 'Jugar de nuevo'), starHunt, actions);
      button(gamesTitle(), games, actions);
      return;
    }
    gameProgress(text('Tap the gold star · ', 'Toca la estrella dorada · ') + (round + 1) + ' / 8');
    const board = add('div', '');
    board.className = 'star-board';
    target = (target + 1 + Math.floor(Math.random() * 8)) % 9;
    for (let index = 0; index < 9; index++) {
      const isStar = index === target;
      const tile = button(isStar ? '★' : '◆', () => {
        if (!isStar) return;
        round++;
        next();
        content.querySelector('button')?.focus();
      }, board);
      if (isStar) tile.className = 'star-target';
      tile.setAttribute('aria-label', isStar ? text('Gold star', 'Estrella dorada') : text('Diamond ', 'Rombo ') + (index + 1));
    }
    button(gamesTitle(), games, gameActions());
  }
  next();
}

const gameIcons = {
  boston: 'M2 21h20M4 21V11h4v10m0 0V7h4v14m0 0V3h4v18m0 0v-9h4v9',
  trivia: 'M8 8a4 4 0 1 1 6.7 3c-1.6 1.2-2.7 1.7-2.7 4m0 4h.01',
  memory: 'M9 7h9a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Zm-4 9V4a1 1 0 0 1 1-1h9m-4 11h5m-2.5-2.5v5',
  star: 'm12 2.5 2.9 6 6.6.9-4.8 4.7 1.1 6.6-5.8-3.1-5.8 3.1 1.1-6.6L2.5 9.4l6.6-.9Z'
};
function gameCard(picker, theme, title, subtitle, play) {
  const card = button('', play, picker);
  card.className = 'game-card';
  card.dataset.theme = theme;
  const badge = add('span', '', card);
  badge.className = 'game-icon';
  badge.setAttribute('aria-hidden', 'true');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', gameIcons[theme]);
  svg.append(path);
  badge.append(svg);
  const label = add('span', '', card);
  label.className = 'game-card-copy';
  add('strong', title, label);
  add('small', subtitle, label);
  const arrow = add('span', '›', card);
  arrow.className = 'game-card-arrow';
  arrow.setAttribute('aria-hidden', 'true');
}

function games() {
  gameScreen('menu', text('Pick a game', 'Elige un juego'));
  add('p', text('A little fun between stops.', 'Un poco de diversión durante el viaje.')).className = 'game-welcome';
  const bostonTitle = text('Boston Trivia', 'Trivia de Boston');
  const generalTitle = text('General Trivia', 'Trivia general');
  const picker = add('div', '');
  picker.className = 'game-picker';
  gameCard(picker, 'boston', bostonTitle, text('How well do you know Boston?', '¿Qué tanto conoces Boston?'), () => trivia(boston, bostonTitle));
  gameCard(picker, 'trivia', generalTitle, text('Four quick questions', 'Cuatro preguntas rápidas'), () => trivia(general, generalTitle));
  gameCard(picker, 'memory', text('Memory Match', 'Juego de memoria'), text('Flip and match the cards', 'Voltea y encuentra los pares'), memory);
  gameCard(picker, 'star', text('Find the Star', 'Encuentra la estrella'), text('Catch all eight stars', 'Encuentra las ocho estrellas'), starHunt);
  button(text('Photo credits', 'Créditos de fotos'), photoCredits).className = 'photo-credits-control';
}

byId('games').onclick = games;
if (!preview && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
sync();
