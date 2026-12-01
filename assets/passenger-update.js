'use strict';

(() => {
  if (navigator.standalone !== true && !matchMedia('(display-mode: standalone)').matches) return;
  const form = document.getElementById('unifiedForm');
  if (!form) return;
  const loadedVersion = Date.parse(document.lastModified);
  if (!Number.isFinite(loadedVersion)) return;

  const page = new URL(location.pathname, location.origin);
  let checking = false;
  let bookingStarted = false;
  for (const event of ['input', 'change', 'submit']) {
    form.addEventListener(event, () => { bookingStarted = true; }, true);
  }

  function hasBookingDraft() {
    return bookingStarted || form.contains(document.activeElement) ||
      Array.from(form.elements).some(field => {
        if (field.matches('input[type="radio"], input[type="checkbox"]')) {
          return field.checked !== field.defaultChecked;
        }
        if (field.matches('input, textarea')) return field.value !== field.defaultValue;
        if (field.matches('select')) {
          const options = Array.from(field.options);
          const initial = options.find(option => option.defaultSelected) || options[0];
          return initial && field.value !== initial.value;
        }
        return false;
      });
  }

  async function checkForUpdate() {
    if (checking || document.visibilityState !== 'visible' || !navigator.onLine || hasBookingDraft()) return;
    checking = true;
    try {
      const response = await fetch(page, { method: 'HEAD', cache: 'no-store' });
      const lastModified = response.headers.get('Last-Modified');
      const publishedVersion = Date.parse(lastModified || '');
      if (!response.ok || !(publishedVersion > loadedVersion) ||
          document.visibilityState !== 'visible' || hasBookingDraft()) return;

      const next = new URL(location.href);
      const version = String(publishedVersion);
      if (next.searchParams.get('app-version') === version) return;
      next.searchParams.set('app-version', version);
      location.replace(next.href);
    } catch {
      // A network failure leaves the current page usable.
    } finally {
      checking = false;
    }
  }

  window.addEventListener('pageshow', checkForUpdate);
  window.addEventListener('online', checkForUpdate);
  document.addEventListener('visibilitychange', checkForUpdate);
})();
