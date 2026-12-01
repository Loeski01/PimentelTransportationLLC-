'use strict';

const fleetGalleries = document.querySelectorAll('#suburban-2027-gallery, #escalade-gallery, #comfort-gallery');
if (fleetGalleries.length && typeof HTMLDialogElement !== 'undefined' &&
    typeof HTMLDialogElement.prototype.showModal === 'function') {
  const dialog = document.createElement('dialog');
  dialog.className = 'fleet-photo-dialog';
  dialog.setAttribute('aria-label', 'Vehicle photos');
  dialog.innerHTML = '<form method="dialog"><button type="submit" autofocus></button></form>' +
    '<img alt=""><div class="fleet-photo-controls"><button type="button"></button>' +
    '<span aria-live="polite"></span><button type="button"></button></div>';
  document.body.append(dialog);

  const [close, previous, next] = dialog.querySelectorAll('button');
  const enlarged = dialog.querySelector('img');
  const counter = dialog.querySelector('span');
  let photos = [];
  let position = 0;
  let opener;

  function showPhoto() {
    const spanish = document.documentElement.lang === 'es';
    const photo = photos[position];
    const thumbnail = photo.querySelector('img');
    dialog.setAttribute('aria-label', spanish ? 'Fotos del vehículo' : 'Vehicle photos');
    close.textContent = spanish ? 'Cerrar' : 'Close';
    previous.textContent = spanish ? 'Anterior' : 'Previous';
    next.textContent = spanish ? 'Siguiente' : 'Next';
    enlarged.alt = thumbnail.alt;
    enlarged.src = photo.href;
    counter.textContent = `${position + 1} / ${photos.length}`;
    previous.disabled = position === 0;
    next.disabled = position === photos.length - 1;
  }

  function movePhoto(step) {
    const candidate = position + step;
    if (candidate < 0 || candidate >= photos.length) return;
    position = candidate;
    showPhoto();
  }

  previous.addEventListener('click', () => movePhoto(-1));
  next.addEventListener('click', () => movePhoto(1));
  dialog.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      movePhoto(event.key === 'ArrowLeft' ? -1 : 1);
    }
  });
  dialog.addEventListener('close', () => opener?.focus());

  for (const gallery of fleetGalleries) {
    const links = Array.from(gallery.querySelectorAll('figure > a'));
    gallery.classList.add('fleet-gallery-preview');
    for (const [index, link] of links.entries()) {
      link.setAttribute('aria-haspopup', 'dialog');
      link.addEventListener('click', event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        photos = links;
        position = index;
        opener = link;
        showPhoto();
        dialog.showModal();
      });
    }
  }
}
