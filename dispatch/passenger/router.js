'use strict';

const express = require('express');
const path = require('node:path');
const QRCode = require('qrcode');
const { rateLimit } = require('express-rate-limit');
const { vehicles, vehicleLabel } = require('../../booking/vehicle-source');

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

  router.get('/admin/screens', requireAdmin, async (req, res, next) => {
    try {
      const { rows } = await db.query('SELECT vehicle_id, mode, tips FROM passenger_screens');
      res.json(Object.entries(vehicles).map(([id, label]) => {
        const state = rows.find(row => row.vehicle_id === id);
        return { id, label, mode: state?.mode ?? 'partner', tips: state?.tips ?? false };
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
      await db.query(`INSERT INTO passenger_screens (vehicle_id, mode, tips) VALUES ($1, $2, $3)
        ON CONFLICT (vehicle_id) DO UPDATE SET mode = EXCLUDED.mode, tips = EXCLUDED.tips`, [vehicle, mode, tips]);
      res.json({ mode, tips });
    } catch (error) { next(error); }
  });

  router.get('/admin/ratings', requireAdmin, async (req, res, next) => {
    try {
      const { rows } = await db.query(`SELECT vehicle_id, score, created_at FROM passenger_ratings
        ORDER BY created_at DESC LIMIT 30`);
      res.json(rows.map(row => ({ label: vehicleLabel(row.vehicle_id), score: row.score, date: row.created_at })));
    } catch (error) { next(error); }
  });

  router.get('/passenger/:vehicle/state', async (req, res, next) => {
    const { vehicle } = req.params;
    if (!vehicleLabel(vehicle)) return res.sendStatus(404);
    try {
      const { rows } = await db.query('SELECT mode, tips FROM passenger_screens WHERE vehicle_id = $1', [vehicle]);
      res.json(rows[0] ?? { mode: 'partner', tips: false });
    } catch (error) { next(error); }
  });

  const ratingLimit = rateLimit({ windowMs: 60000, limit: 6, standardHeaders: 'draft-7', legacyHeaders: false });
  router.post('/passenger/:vehicle/rating', ratingLimit, async (req, res, next) => {
    const { vehicle } = req.params;
    const { score, submissionId } = req.body ?? {};
    if (!vehicleLabel(vehicle) || !Number.isInteger(score) || score < 1 || score > 5 ||
        typeof submissionId !== 'string' || !/^[a-f0-9-]{36}$/.test(submissionId)) {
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
      icons: [192, 512].map(size => ({ src: '/passenger-assets/icon-' + size + '.png', sizes: size + 'x' + size, type: 'image/png' }))
    });
  });

  router.get('/passenger/:vehicle/', (req, res) => {
    if (!vehicleLabel(req.params.vehicle)) return res.sendStatus(404);
    if (!req.path.endsWith('/')) return res.redirect(req.path + '/');
    res.set('Content-Security-Policy', "default-src 'self'; frame-src https://loeski01.github.io; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    res.sendFile(path.join(__dirname, 'screen.html'));
  });
  router.get('/passenger/:vehicle/:file', (req, res) => {
    if (!vehicleLabel(req.params.vehicle) || !['screen.js', 'screen.css', 'sw.js'].includes(req.params.file)) {
      return res.sendStatus(404);
    }
    res.sendFile(path.join(__dirname, req.params.file));
  });

  const recoveredPhotos = require('./slides/recovered-photos.json');
  const assets = {
    'logo.png': 'pimentel-approved-logo.png', 'icon-192.png': 'passenger-icon-192.png',
    'icon-512.png': 'passenger-icon-512.png',
    'mercedes.webp': 'luxury-sedan-mercedes.webp',
    'airport.webp': 'airport-transfer.webp',
    'executive.webp': 'executive-chauffeur.webp', 'escalade.webp': 'escalade-1.webp'
  };
  router.get('/passenger-assets/:file', (req, res) => {
    const { file } = req.params;
    if (['cash-app.png', 'venmo.png', 'zelle.png'].includes(file)) {
      return res.sendFile(path.join(__dirname, 'payments', file));
    }
    if (['back-bay.webp', 'seaport.webp', 'skyline.webp', 'suburban.webp'].includes(file) && Object.hasOwn(recoveredPhotos, file)) {
      return res.type('image/webp').send(Buffer.from(recoveredPhotos[file], 'base64'));
    }
    if (!Object.hasOwn(assets, file)) return res.sendStatus(404);
    res.sendFile(path.join(__dirname, '../../assets', assets[file]));
  });
  return router;
}

module.exports = { createPassengerRouter };
