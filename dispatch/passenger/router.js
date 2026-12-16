'use strict';

const express = require('express');
const path = require('node:path');
const { readFileSync } = require('node:fs');
const QRCode = require('qrcode');
const { rateLimit } = require('express-rate-limit');
const { vehicles, vehicleLabel } = require('../../booking/vehicle-source');

const vipDefaults = require('./vip/config.json');
const website = 'https://loeski01.github.io/PimentelTransportationLLC-/';

function bookingLink(vehicle) {
  return website + '?vehicle=' + vehicle + '#reserva';
}

function createPassengerRouter({ db, requireAdmin }) {
  const router = express.Router();
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  function screenSettings(row) {
    const mode = row?.mode ?? 'partner';
    const tipsByMode = { pimentel: row?.tips ?? false, partner: row?.partner_tips ?? true };
    return { mode, tips: tipsByMode[mode], tipsByMode };
  }

  router.get('/admin/screens', requireAdmin, async (req, res, next) => {
    try {
      const { rows } = await db.query('SELECT vehicle_id, mode, tips, partner_tips FROM passenger_screens');
      res.json(Object.entries(vehicles).map(([id, label]) => {
        const state = rows.find(row => row.vehicle_id === id);
        return { id, label, ...screenSettings(state) };
      }));
    } catch (error) { next(error); }
  });

  router.put('/admin/screens/:vehicle', requireAdmin, async (req, res, next) => {
    const { vehicle } = req.params;
    const { mode, tips } = req.body ?? {};
    if (!vehicleLabel(vehicle) || !['pimentel', 'partner'].includes(mode) || typeof tips !== 'boolean') {
      return res.sendStatus(400);
    }
    try {
      await db.query(`WITH saved AS (INSERT INTO passenger_screens (vehicle_id, mode, tips, partner_tips)
        VALUES ($1, $2, CASE WHEN $2 = 'pimentel' THEN $3 ELSE FALSE END,
          CASE WHEN $2 = 'partner' THEN $3 ELSE TRUE END)
        ON CONFLICT (vehicle_id) DO UPDATE SET mode = EXCLUDED.mode,
          tips = CASE WHEN EXCLUDED.mode = 'pimentel' THEN EXCLUDED.tips ELSE passenger_screens.tips END,
          partner_tips = CASE WHEN EXCLUDED.mode = 'partner' THEN EXCLUDED.partner_tips ELSE passenger_screens.partner_tips END
        RETURNING vehicle_id)
        INSERT INTO passenger_vip_settings AS vip (vehicle_id, settings, revision)
        SELECT vehicle_id, $4::jsonb, 1 FROM saved
        ON CONFLICT (vehicle_id) DO UPDATE
        SET settings = jsonb_set(vip.settings, '{mode}', '"inherit"'::jsonb),
            revision = vip.revision + 1
        WHERE vip.settings->>'mode' IS DISTINCT FROM 'inherit'`,
      [vehicle, mode, tips, { ...vipDefaults, mode: 'inherit' }]);
      res.json({ mode, tips });
    } catch (error) { next(error); }
  });

  const ratingPageSize = 30;
  const ratingIdPattern = /^[a-f0-9-]{36}$/;
  const publicRatingFields = row => ({ label: vehicleLabel(row.vehicle_id), score: row.score, date: row.created_at });

  router.get('/admin/ratings', requireAdmin, async (_req, res, next) => {
    try {
      const { rows } = await db.query(`SELECT vehicle_id, score, created_at FROM passenger_ratings
        WHERE archived_at IS NULL ORDER BY created_at DESC, submission_id DESC LIMIT $1`, [ratingPageSize]);
      res.json(rows.map(publicRatingFields));
    } catch (error) { next(error); }
  });

  router.post('/admin/ratings/archive', requireAdmin, async (_req, res, next) => {
    try {
      const { rowCount } = await db.query(`UPDATE passenger_ratings
        SET archived_at = statement_timestamp() WHERE archived_at IS NULL`);
      res.json({ archived: rowCount });
    } catch (error) { next(error); }
  });

  router.get('/admin/ratings/history', requireAdmin, async (req, res, next) => {
    const before = req.query.before;
    if (before !== undefined && (typeof before !== 'string' || !ratingIdPattern.test(before))) {
      return res.sendStatus(400);
    }
    try {
      const { rows } = await db.query(`SELECT submission_id, vehicle_id, score, created_at, archived_at
        FROM passenger_ratings WHERE archived_at IS NOT NULL AND (
          $1::text IS NULL OR (archived_at, submission_id) < (
            SELECT archived_at, submission_id FROM passenger_ratings
            WHERE submission_id = $1 AND archived_at IS NOT NULL
          )
        ) ORDER BY archived_at DESC, submission_id DESC LIMIT $2`, [before ?? null, ratingPageSize + 1]);
      const page = rows.slice(0, ratingPageSize);
      res.json({
        ratings: page.map(row => ({ ...publicRatingFields(row), archivedAt: row.archived_at })),
        nextCursor: rows.length > ratingPageSize ? page.at(-1).submission_id : null
      });
    } catch (error) { next(error); }
  });

  router.get('/passenger/:vehicle/state', async (req, res, next) => {
    const { vehicle } = req.params;
    if (!vehicleLabel(vehicle)) return res.sendStatus(404);
    try {
      const { rows } = await db.query('SELECT mode, tips, partner_tips FROM passenger_screens WHERE vehicle_id = $1', [vehicle]);
      const { mode, tips } = screenSettings(rows[0]);
      res.json({ mode, tips });
    } catch (error) { next(error); }
  });

  const ratingLimit = rateLimit({ windowMs: 60000, limit: 6, standardHeaders: 'draft-7', legacyHeaders: false });
  router.post('/passenger/:vehicle/rating', ratingLimit, async (req, res, next) => {
    const { vehicle } = req.params;
    const { score, submissionId } = req.body ?? {};
    if (!vehicleLabel(vehicle) || !Number.isInteger(score) || score < 1 || score > 5 ||
        typeof submissionId !== 'string' || !ratingIdPattern.test(submissionId)) {
      return res.sendStatus(400);
    }
    try {
      await db.query(`INSERT INTO passenger_ratings (submission_id, vehicle_id, score) VALUES ($1, $2, $3)
        ON CONFLICT (submission_id) DO NOTHING`, [submissionId, vehicle, score]);
      res.sendStatus(204);
    } catch (error) { next(error); }
  });

  router.get('/passenger/:vehicle/review-qr.png', async (req, res, next) => {
    if (!vehicleLabel(req.params.vehicle)) return res.sendStatus(404);
    try {
      res.type('png').send(await QRCode.toBuffer('https://g.page/r/CX3wBE94TpFqEBI/review', { width: 360, margin: 4, errorCorrectionLevel: 'M' }));
    } catch (error) { next(error); }
  });

  router.get('/passenger/:vehicle/booking-qr.png', async (req, res, next) => {
    if (!vehicleLabel(req.params.vehicle)) return res.sendStatus(404);
    try {
      res.type('png').send(await QRCode.toBuffer(bookingLink(req.params.vehicle), { width: 360, errorCorrectionLevel: 'M' }));
    } catch (error) { next(error); }
  });

  router.get('/passenger/:vehicle/app.webmanifest', (req, res) => {
    const { vehicle } = req.params;
    if (!vehicleLabel(vehicle)) return res.sendStatus(404);
    const start = '/passenger/' + vehicle + '/';
    res.type('application/manifest+json').send({
      id: start, start_url: start, scope: start, display: 'standalone', orientation: 'landscape',
      name: 'Passenger Screen · ' + vehicleLabel(vehicle), short_name: 'Passenger Screen',
      background_color: '#121212', theme_color: '#121212',
      icons: [192, 512].map(size => ({ src: '/passenger-assets/passenger-green-' + size + '.png', sizes: size + 'x' + size, type: 'image/png' }))
    });
  });

  const policy = "default-src 'self'; frame-src https://loeski01.github.io; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
  const screenFile = path.join(__dirname, 'screen.html');
  const previewHtml = readFileSync(screenFile, 'utf8')
    .replace('<link rel="manifest" href="app.webmanifest">', '')
    .replace('<!-- Admin preview navigation -->', '<a class="admin-return" href="/panel#passengerScreens">Volver a administración</a>');

  router.get('/passenger/:vehicle/preview', requireAdmin, (req, res) => {
    if (!vehicleLabel(req.params.vehicle)) return res.sendStatus(404);
    if (req.path.endsWith('/')) return res.redirect(req.path.slice(0, -1));
    res.set('Content-Security-Policy', policy).type('html').send(previewHtml);
  });

  router.get('/passenger/:vehicle/', (req, res) => {
    if (!vehicleLabel(req.params.vehicle)) return res.sendStatus(404);
    if (!req.path.endsWith('/')) return res.redirect(req.path + '/');
    res.set('Content-Security-Policy', policy);
    res.sendFile(screenFile);
  });
  router.get('/passenger/:vehicle/:file', (req, res) => {
    if (!vehicleLabel(req.params.vehicle) || !['screen.js', 'screen.css', 'sw.js'].includes(req.params.file)) {
      return res.sendStatus(404);
    }
    res.sendFile(path.join(__dirname, req.params.file));
  });

  const slides = new Set(['back-bay.webp', 'seaport.webp', 'suburban.webp', 'pimentel-hotel-ad.webp',
    'logan.webp', 'new-hampshire.webp', 'rhode-island.webp', 'suburban1-escalade-exterior.webp',
    'old-state-house.webp', 'faneuil-hall.webp', 'uss-constitution.webp', 'skyline.webp',
    'suburban1-boston-library.webp', 'suburban1-fenway-park.webp', 'suburban1-trinity-day.webp',
    'suburban1-td-garden.webp', 'suburban1-logan-cesar.webp', 'suburban1-comfort-ride.webp',
    'suburban1-fleet-night.webp', 'suburban1-fleet-detail.webp', 'pimentel-waterfront-ad.webp',
    'suburban1-meet-cesar.webp', 'suburban1-hourly-cesar.webp', 'suburban1-executive-cesar.webp',
    'suburban1-meet-cesar-es.webp', 'suburban1-logan-cesar-es.webp',
    'suburban1-hourly-cesar-es.webp', 'suburban1-executive-cesar-es.webp']);
  router.get('/passenger-photo-credits', (_req, res) => {
    res.type('text/plain').sendFile(path.join(__dirname, 'slides/CREDITS.md'));
  });
  const assets = {
    'logo.png': 'pimentel-approved-logo.png', 'icon-192.png': 'passenger-icon-192.png',
    'icon-512.png': 'passenger-icon-512.png',
    'airport.webp': 'airport-transfer.webp',
    'executive.webp': 'executive-chauffeur.webp'
  };
  router.get('/passenger-assets/:file', (req, res) => {
    const { file } = req.params;
    if (['passenger-green-180.png', 'passenger-green-192.png', 'passenger-green-512.png'].includes(file)) {
      return res.sendFile(path.join(__dirname, 'icons', file));
    }
    if (['pimentel-welcome-cover.jpg', 'suburban1-vip-home.jpg', 'suburban1-vip-final-cover.jpg'].includes(file)) return res.sendFile(path.join(__dirname, 'slides', file));
    if (['cash-app.png', 'venmo.png', 'zelle.png'].includes(file)) {
      return res.sendFile(path.join(__dirname, 'payments', file));
    }
    if (/^vip-fleet-(?:suburban|escalade|mercedes|highlander)\.webp$/.test(file)) return res.sendFile(path.join(__dirname, 'slides', file));
    if (/^suburban1-vip-boston-(?:0[12]\.jpg|(?:0[3-9]|1[0-7])\.webp)$/.test(file)) return res.sendFile(path.join(__dirname, 'slides', file));
    if (['vip-boston-public-market.webp', 'vip-union-oyster-house.webp', 'vip-neptune-oyster.webp'].includes(file) || slides.has(file)) return res.sendFile(path.join(__dirname, 'slides', file));
    if (!Object.hasOwn(assets, file)) return res.sendStatus(404);
    res.sendFile(path.join(__dirname, '../../assets', assets[file]));
  });
  return router;
}

module.exports = { createPassengerRouter };
