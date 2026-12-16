'use strict';

const BOSTON_NEIGHBORHOODS = [
  'west roxbury', 'east boston', 'south boston', 'jamaica plain', 'south end',
  'roxbury', 'dorchester', 'mattapan', 'charlestown', 'hyde park', 'roslindale',
  'brighton', 'allston', 'back bay', 'beacon hill', 'fenway', 'mission hill'
];
const BOSTON_PLACES = new Set(['boston', ...BOSTON_NEIGHBORHOODS]);
const BOSTON_LOCALITY_SUFFIX = new RegExp(
  '(?:,\\s*|\\s+)(' + BOSTON_NEIGHBORHOODS.join('|') +
  ')(?:[ ,]+Boston)?[ ,]+(?:MA|Massachusetts)(?=$|[ ,])' +
  '((?:[ ,]+\\d{5}(?:-\\d{4})?)?(?:[ ,]+(?:USA|US|United States))?)$', 'i'
);

// Only retry a numbered street explicitly addressed to Massachusetts.
function alternateBostonStreet(address) {
  if (!/^\s*\d+[a-z]?\s+\S/i.test(address)) return null;
  const match = BOSTON_LOCALITY_SUFFIX.exec(address.trim());
  if (!match) return null;
  const street = address.trim().slice(0, match.index).trim();
  if (!/^\d+[a-z]?\s+\S/i.test(street)) return null;
  return street + ', Boston, MA' + match[2];
}

// The Census address match verifies 8 Boston St, Boston, MA 02127.
const BOSTON_STREET_CORRECTION = '8 Boston St, South Boston, MA 02127';
function knownBostonStreetZipConflict(address) {
  return /^8\s+boston\s+st(?:reet)?\.?[ ,]+(?:south\s+)?boston[ ,]+(?:ma|massachusetts)[ ,]+011(?:25)?(?:[ ,]+(?:usa|us|united states))?$/i.test(address.trim());
}
function repairSuggestedAddress(properties) {
  const city = String(properties.city || '').trim().toLowerCase();
  const state = String(properties.state || '').trim().toLowerCase();
  const postcode = String(properties.postcode || '').trim();
  if (!['ma','massachusetts'].includes(state) || !BOSTON_PLACES.has(city) || !/^011\d{2}$/.test(postcode)) return properties;
  if (postcode === '01125' && ['boston','south boston'].includes(city) &&
      String(properties.housenumber) === '8' && /^boston\s+st(?:reet)?\.?$/i.test(String(properties.street || '').trim()))
    return {...properties,city:'South Boston',state:'MA',postcode:'02127'};
  // Do not copy a Springfield-area ZIP into a Boston suggestion. Never guess another ZIP.
  return {...properties,postcode:''};
}

if (typeof module === 'object' && module.exports) {
  module.exports = {alternateBostonStreet, matchesRequestedAddress, BOSTON_PLACES, knownBostonStreetZipConflict, BOSTON_STREET_CORRECTION, repairSuggestedAddress, formatAddress};
}
if (typeof document !== 'undefined') {
  for (const id of ['origen', 'destino', 'from', 'to']) {
    const input = document.getElementById(id);
    if (input) addAddressSuggestions(input);
  }
}

function addAddressSuggestions(input) {
  const container = document.createElement('div');
  const panel = document.createElement('div');
  const choices = document.createElement('div');
  const attribution = document.createElement('a');
  container.className = 'address-field';
  panel.className = 'address-suggestions';
  panel.hidden = true;
  choices.setAttribute('role', 'group');
  choices.setAttribute('aria-label', document.documentElement.lang === 'es' ? 'Sugerencias de direcciones' : 'Address suggestions');
  attribution.href = 'https://www.openstreetmap.org/copyright';
  attribution.target = '_blank';
  attribution.rel = 'noopener noreferrer';
  attribution.textContent = '© OpenStreetMap contributors';
  input.before(container);
  container.append(input, panel);
  panel.append(choices, attribution);
  input.autocomplete = 'off';

  let timer;
  let request;
  let selectedAddress;

  function close() {
    clearTimeout(timer);
    request?.abort();
    panel.hidden = true;
    choices.replaceChildren();
  }

  input.addEventListener('input', event => {
    close();
    const query = input.value.trim();
    if (event.isComposing || query.length < 4 || query === selectedAddress) return;
    timer = setTimeout(() => search(query), 500);
  });
  input.addEventListener('compositionend', () => input.dispatchEvent(new Event('input', { bubbles: true })));
  container.addEventListener('focusout', event => {
    if (!container.contains(event.relatedTarget)) close();
  });
  container.addEventListener('keydown', event => {
    if (panel.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      input.focus();
      close();
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const buttons = [...choices.children];
      const index = buttons.indexOf(document.activeElement);
      const next = event.key === 'ArrowDown' ? buttons[index + 1] : buttons[index - 1] || input;
      if (next) {
        event.preventDefault();
        next.focus();
      }
    }
  });

  async function search(query) {
    request = new AbortController();
    const { signal } = request;
    async function fetchAddresses(lookup) {
      const params = new URLSearchParams({
        q: lookup, countrycode: 'US', limit: '6', lat: '42.36', lon: '-71.06', zoom: '8'
      });
      const response = await fetch('https://photon.komoot.io/api/?' + params, { signal });
      if (!response.ok) return [];
      const { features } = await response.json();
      return (Array.isArray(features) ? features : [])
        .map(({ properties }) => repairSuggestedAddress(properties || {}))
        .filter(properties => matchesRequestedAddress(lookup, properties))
        .map(properties => formatAddress(properties));
    }
    if (knownBostonStreetZipConflict(query)) {
      addChoice(BOSTON_STREET_CORRECTION, BOSTON_STREET_CORRECTION);
      attribution.hidden = true;
      panel.hidden = false;
      return;
    }
    const current = () => !signal.aborted && input.value.trim() === query && document.activeElement === input;
    try {
      let results = await fetchAddresses(query);
      const alternate = alternateBostonStreet(query);
      if (!results.length && alternate && current()) results = await fetchAddresses(alternate);
      if (!current()) return;
      const addresses = new Set(results);
      for (const address of addresses) {
        if (!address || address.length > 200) continue;
        addChoice(address, address);
      }
      if (!choices.childElementCount && alternate) {
        // The suggestion provider may not index a valid house. Keep the typed
        // address for the separate, server-verified fare lookup.
        const spanish = document.documentElement.lang === 'es';
        addChoice(spanish ? 'Usar la dirección escrita' : 'Use address as entered', query);
        attribution.hidden = true;
      } else {
        attribution.hidden = false;
      }
      panel.hidden = !choices.childElementCount;
    } catch {
      if (current() && alternateBostonStreet(query)) {
        const spanish = document.documentElement.lang === 'es';
        addChoice(spanish ? 'Usar la dirección escrita' : 'Use address as entered', query);
        attribution.hidden = true;
        panel.hidden = false;
      }
    }
  }

  function addChoice(label, address) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('pointerdown', event => event.preventDefault());
    button.addEventListener('click', () => {
      selectedAddress = input.value = address;
      input.focus();
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    choices.append(button);
  }
}

function formatAddress({ name, housenumber, street, city, town, village, locality, state, postcode, type }) {
  const streetAddress = [housenumber, street].filter(Boolean).join(' ');
  const label = streetAddress || name;
  const place = String(city || town || village || locality || '').split(';')[0].trim();
  return [...new Set([label, streetAddress, place, state, postcode]
    .filter(Boolean))].join(', ');
}

// Avoid offering a different town or street when the customer supplied a full address.
function matchesRequestedAddress(query, properties) {
  const normalize = value => String(value || '').toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(street|st\.?|avenue|ave\.?|road|rd\.?|drive|dr\.?)\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim();
  const input = normalize(query);
  const number = query.trim().match(/^\d+[a-z]?\b/i)?.[0];
  if (number && String(properties.housenumber || '').toLowerCase() !== number.toLowerCase()) return false;
  const street = normalize(properties.street);
  if (number && (!street || !input.includes(street))) return false;
  const places = String(properties.city || properties.town || properties.village || properties.locality || '').split(';').map(normalize).filter(Boolean);
  const state = normalize(properties.state);
  const zip = query.match(/(?:^|[ ,])(\d{5})(?:-\d{4})?(?:[ ,]+(?:USA|US|United States))?\s*$/i)?.[1];
  if (zip && String(properties.postcode || '').slice(0, 5) !== zip) return false;
  const bostonLocality = /(?:^|[ ,])Boston(?:[ ,]+(?:MA|Massachusetts))?(?:[ ,]+\d{5}(?:-\d{4})?)?(?:[ ,]+(?:USA|US|United States))?\s*$/i.test(query);
  if (alternateBostonStreet(query) || bostonLocality) {
    if (!places.length || !places.every(place => BOSTON_PLACES.has(place)) || !['ma', 'massachusetts'].includes(state)) return false;
  }
  return true;
}
