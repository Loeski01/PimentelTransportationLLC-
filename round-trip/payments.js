'use strict';

const { createHash } = require('node:crypto');
const KIND = 'pimentel_round_trip_v1';

function validTip({ tipPercent = 0, tipCents = 0 }) {
  return [0, 10, 15, 20].includes(tipPercent) && Number.isSafeInteger(tipCents) &&
    tipCents >= 0 && tipCents <= 100000 && !(tipPercent && tipCents);
}

function tipFor(fare, { tipPercent = 0, tipCents = 0 }) {
  return tipPercent ? Math.round(fare * tipPercent / 100) : tipCents;
}

async function createCheckout(stripe, booking, homepage, attempt) {
  const { reference: ignored, ...details } = booking;
  const fingerprint = createHash('sha256').update(JSON.stringify(details)).digest('hex');
  const metadata = Object.fromEntries(Object.entries(details)
    .filter(([, value]) => value != null).map(([key, value]) => [key, String(value)]));
  const line = (name, amount) => ({
    quantity: 1, price_data: { currency: 'usd', unit_amount: amount, product_data: { name } }
  });
  const line_items = [line('Round-trip transportation', booking.fareCents)];
  if (booking.tipCents) line_items.push(line('Optional driver gratuity', booking.tipCents));
  return stripe.checkout.sessions.create({
    mode: 'payment',
    payment_method_types: ['card'],
    customer_email: booking.email,
    line_items,
    metadata: { ...metadata, kind: KIND },
    success_url: homepage + '?roundTripPayment={CHECKOUT_SESSION_ID}#cotizar',
    cancel_url: homepage + '?tripType=round_trip&roundTripCheckout=cancelled#cotizar'
  }, { idempotencyKey: 'round-trip:' + attempt + ':' + fingerprint });
}

async function fulfill(session, forward) {
  const metadata = session.metadata || {};
  if (metadata.kind !== KIND || session.payment_status !== 'paid') return null;
  const { from, to, date, time, returnDate, returnTime, tier, name, phone, email, passengers, sourceVehicle } = metadata;
  const fareCents = Number(metadata.fareCents);
  const extrasCents = Number(metadata.extrasCents);
  const tipCents = Number(metadata.tipCents);
  if (session.mode !== 'payment' || session.currency !== 'usd' ||
      !/^cs_(test|live)_[a-zA-Z0-9]+$/.test(session.id || '') ||
      ![fareCents, extrasCents, tipCents].every(value => Number.isSafeInteger(value) && value >= 0) ||
      session.amount_total !== fareCents + tipCents) {
    throw new Error('Invalid paid round-trip Checkout session');
  }
  const reference = 'PT-' + createHash('sha256').update(session.id).digest('hex').slice(0, 32).toUpperCase();
  await forward({ reference, from, to, date, time, returnDate, returnTime, tier, name, phone, email,
    passengers, sourceVehicle, fareCents, extrasCents, tipCents, paymentPreference: 'now', paymentSession: session.id });
  return reference;
}

module.exports = { validTip, tipFor, createCheckout, fulfill };
