import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseClick } from '../shared/auto.js';
import { locateCards } from '../shared/locate.js';
import { findAcceptButton, findRejectButton, sameSpots } from '../shared/ocr-image.js';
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

test('finds cards by colour in bright and dim pictures, and nothing else', () => {
  const [w, h] = [1400, 640];
  for (const light of [1, 0.75]) {
    const px = new Uint8ClampedArray(w * h * 4).fill(40);
    const fill = (rgb, x0, y0, x1, y1) => {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px.set([...rgb.map((v) => v * light), 255], (y * w + x) * 4);
    };
    fill([110, 125, 110], 900, 300, 1100, 500); // dimmed headrest
    fill([95, 175, 98], 1090, 160, 1296, 208); // Accept Ticket
    assert.deepEqual(locateCards(px, w, h), []);
    fill([65, 152, 205], 500, 260, 685, 490);
    fill([225, 230, 205], 220, 290, 480, 440);
    const found = locateCards(px, w, h);
    assert.deepEqual(found.map((c) => [c.kind, c.bright, Math.round(c.x0 / 10)]), [['card', false, 50], ['card', true, 22]]);
  }
});

test('finds the red "Reject Ticket" button at the bottom, pale or not', () => {
  const [w, h] = [1920, 1080];
  for (const red of [[255, 151, 153], [230, 50, 60]]) {
    const px = new Uint8ClampedArray(w * h * 4).fill(60);
    const fill = (rgb, x0, y0, x1, y1) => {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px.set([...rgb, 255], (y * w + x) * 4);
    };
    fill(red, 900, 100, 1110, 156);
    fill([255, 255, 255], 950, 118, 1080, 130);
    assert.equal(findRejectButton(px, w, h), null, 'not at the top');
    fill(red, 960, 960, 1170, 1014);
    assert.equal(findRejectButton(px, w, h), null, 'without words');
    for (let x = 1010; x < 1140; x += 12) fill([255, 255, 255], x, 978, x + 5, 996);
    const { x0, y0, x1, y1 } = findRejectButton(px, w, h);
    assert.ok(Math.abs((x0 + x1) / 2 - 1065) < 4 && Math.abs((y0 + y1) / 2 - 987) < 4);
  }
});
