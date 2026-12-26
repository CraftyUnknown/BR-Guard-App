import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseClick } from '../shared/auto.js';
import { findAcceptButton, sameSpots } from '../shared/ocr-image.js';
import { validateTicket } from '../shared/ticket.js';

const all = { accept: true, reject: true, smartcard: true };
const accept = { x0: 900, y0: 0, x1: 1000, y1: 20 };
const read = (over = {}) => ({ fields: { kind: 'paper' }, boxes: [{ key: 'date', x0: 1 }, { key: 'to', x0: 2 }], accept, ...over });

test('accepts valid, rejects on the wrong field', () => {
  assert.deepEqual(chooseClick(read(), { status: 'valid' }, all).box, accept);
  const c = chooseClick(read(), { status: 'invalid', wrong: ['to'], reasons: ['x'] }, all);
  assert.equal(c.action, 'reject');
  assert.equal(c.box.x0, 2);
});

test('does nothing when switched off, unsure, or no ticket is open', () => {
  const off = { accept: false, reject: false, smartcard: false };
  for (const v of [{ status: 'valid' }, { status: 'invalid', wrong: ['to'], reasons: ['x'] }]) assert.equal(chooseClick(read(), v, off), null);
  assert.equal(chooseClick(read({ accept: null }), { status: 'valid' }, all), null);
  for (const status of ['check', 'reading']) assert.equal(chooseClick(read(), { status }, all), null);
  assert.equal(chooseClick(read(), { status: 'invalid', wrong: ['from'], reasons: ['x'] }, all), null);
});

test('a nearly right station name is left for a person, not rejected', () => {
  const v = validateTicket(
    { kind: 'paper', type: 'Anytime Single', tariff: 'anytime', trip: 'single', from: 'Cuffley', to: 'Belmcnl Grean', date: '2026-12-26', discount: null },
    { stops: [{ name: 'Cuffley' }, { name: 'Belmond Green' }], next: 1, today: '2026-12-26' },
  );
  assert.equal(v.status, 'check');
});

test('finds the green button but not green text or bars', () => {
  const [w, h] = [1400, 640];
  const px = new Uint8ClampedArray(w * h * 4);
  const fill = (x0, y0, x1, y1) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px.set([95, 175, 98, 255], (y * w + x) * 4);
  };
  fill(100, 100, 300, 108); // seat reservation bar
  assert.equal(findAcceptButton(px, w, h), null);
  fill(1090, 160, 1296, 208);
  assert.deepEqual(findAcceptButton(px, w, h), { x0: 1090, y0: 160, x1: 1296, y1: 208 });
});

test('notices when the ticket changed before the click', () => {
  const shot = () => ({ width: 40, height: 20, pixels: new Uint8ClampedArray(40 * 20 * 4) });
  const [a, b] = [shot(), shot()];
  const spot = [{ x0: 5, y0: 5, x1: 20, y1: 12 }];
  assert.ok(sameSpots(a, b, spot));
  for (let x = 8; x < 12; x++) b.pixels.set([255, 255, 255, 255], (8 * 40 + x) * 4);
  assert.ok(!sameSpots(a, b, spot));
  assert.ok(!sameSpots(a, b, []));
});
