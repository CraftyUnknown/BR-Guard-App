import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseClick, cleanTicket, isOutdated, sameTicket, waitFor, cleanAsk, noTicket } from '../shared/auto.js';
import { locateCards } from '../shared/locate.js';
import { findAcceptButton, findKickButton, findRejectButton, inkWidth, sameSpots } from '../shared/ocr-image.js';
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

test('moving scenery behind a see-through panel does not make it another ticket', () => {
  const [width, height] = [60, 20];
  const picture = (letters, back) => {
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) pixels.set([...(letters(x, y) ? [255, 255, 255] : back), 255], (y * width + x) * 4);
    return { pixels, width, height };
  };
  const spot = [{ x0: 0, y0: 0, x1: width, y1: height }];
  const text = (x, y) => y > 5 && y < 15 && x % 8 < 3;
  const [a, b] = [picture(text, [30, 30, 40]), picture(text, [90, 110, 100])];
  assert.ok(!sameSpots(a, b, spot));
  assert.ok(sameSpots(a, b, spot, true));
  assert.ok(!sameSpots(a, picture((x, y) => text(x + 4, y), [30, 30, 40]), spot, true), 'other words');
  assert.ok(!sameSpots(a, picture(() => false, [30, 30, 40]), spot, true), 'gone');
});

test('a fourthcard seen by the phone counts only for the same ticket', () => {
  const ticket = cleanTicket({ type: 'Off-Peak Single', from: 'Leaton', to: 'Rowton', date: '2026-12-27', more: 1, until: 5 });
  assert.deepEqual(ticket, { type: 'Off-Peak Single', from: 'Leaton', to: 'Rowton', date: '2026-12-27' });
  const card = { name: 'Network', until: '2027-03-13' };
  const other = { ...ticket, to: 'Hawley' };
  assert.deepEqual([sameTicket({ card, ticket }, ticket), sameTicket({ card, ticket }, other), sameTicket({ card: 'none', ticket }, other), sameTicket({ card: 'none', ticket }, { from: 'Leaton' }), sameTicket({ card }, other), sameTicket(null, other)], [true, false, false, true, true, true]);
  assert.equal(cleanTicket('x'), null);
});

test('an orange card with white letters is read like a dark one, a pale yellow one is not', () => {
  const [w, h] = [600, 700];
  const look = (rgb) => {
    const px = new Uint8ClampedArray(w * h * 4).fill(40);
    for (let y = 100; y < 620; y++) for (let x = 80; x < 500; x++) px.set([...rgb, 255], (y * w + x) * 4);
    return locateCards(px, w, h).map((c) => c.bright);
  };
  assert.deepEqual(look([255, 209, 63]), [false], 'Young Adult');
  assert.deepEqual(look([255, 255, 120]), [true], 'Youth Saver');
  assert.deepEqual(look([255, 236, 150]), [true], 'paper in warm light');
});

test('a passenger without a ticket: the wide red button, and what the game says above it', () => {
  const [w, h] = [2000, 1220];
  const px = new Uint8ClampedArray(w * h * 4).fill(40);
  const fill = (rgb, x0, y0, x1, y1) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px.set([...rgb, 255], (y * w + x) * 4); };
  fill([255, 144, 144], 945, 1166, 1268, 1213);
  for (let x = 995; x < 1250; x += 20) fill([255, 255, 255], x, 1181, x + 8, 1199);
  assert.equal(findRejectButton(px, w, h), null);
  const { x0, y0, x1, y1 } = findKickButton(px, w, h);
  assert.ok(x0 < 960 && x1 > 1250 && y0 > 1150 && y1 <= 1220);
  const words = (...lines) => lines.flatMap((line, i) => line.split(' ').map((text, n) => ({ text, x0: n * 60, x1: n * 60 + 50, y0: i * 50 + (n % 2), y1: i * 50 + 16 })));
  assert.equal(noTicket(words('Passenger does not have a ticket - kick passenger off train', '! Kick Passenger off Train')), true);
  assert.equal(noTicket(words('Reject this ticket?', 'Kick Passenger off Train')), false);
  assert.equal(noTicket([]), false);
});

test('a question to the guard is passed on without anything else in it', () => {
  assert.equal(cleanAsk(null), null);
  assert.equal(cleanAsk({ why: 'x' }), null);
  assert.deepEqual(cleanAsk({ id: 3, why: 'Is it Norton?', type: 'Off-Peak Return', from: 'Leaton', to: 5, accept: 1, reasons: ['to', 'type', '__proto__', 'x'], likely: 'x', more: 1 }),
    { id: 3, why: 'Is it Norton?', type: 'Off-Peak Return', from: 'Leaton', to: null, accept: false, reasons: ['type', 'to'], likely: null });
});

test('the computer waits while the phone still asks for the fourthcard', () => {
  const ticket = { type: 'Off-Peak Single', from: 'Leaton', to: 'Rowton', date: '2026-12-27' };
  const seen = { fields: { ...ticket, discount: null }, result: { status: 'valid' }, since: 50_000, closed: 40_000, answered: false };
  const asking = { at: 59_000, age: 5000, wants: 'card', ticket };
  const wait = (waiting, more = {}) => waitFor(waiting, { ...seen, ...more }, 60_000);
  assert.equal(wait(asking), 'card', 'even if no fourthcard line was read here');
  assert.equal(wait({ ...asking, wants: 'class' }), 'class');
  assert.equal(wait(asking, { answered: true }), null);
  assert.equal(wait(null), null, 'no phone');
  assert.equal(wait({ ...asking, at: 55_000 }), null, 'the scanner was closed');
  assert.equal(wait({ ...asking, ticket: { ...ticket, to: 'Hawley' } }), null, 'about another ticket');
  assert.equal(wait({ ...asking, age: 30_000 }), null, 'about one that has been closed since');
  // The scanner is open, but has not got there yet
  const open = { at: 59_500, wants: null, ticket: null };
  assert.equal(wait(open), null, 'nothing to ask for');
  assert.equal(wait(open, { fields: { ...ticket, discount: 'Network' }, since: 58_000 }), 'phone');
  assert.equal(wait(open, { fields: { ...ticket, discount: 'Network' } }), null, 'not for ever');
});

test('word from the phone about the last passenger is not used for the next one', () => {
  assert.equal(isOutdated({ at: 10_000, age: 4000 }, 8000), true);
  assert.equal(isOutdated({ at: 10_000, age: 1500 }, 8000), false);
  assert.equal(isOutdated({ at: 10_000, age: null }, 8000), false, 'an older app does not say');
  assert.equal(isOutdated(null, 8000), false);
});

test('writing is told from an empty line and a dash', () => {
  const [w, h] = [200, 40];
  const px = new Uint8ClampedArray(w * h * 4).fill(235);
  const line = { x0: 10, y0: 5, x1: 190, y1: 35 };
  const fill = (x0, x1) => { for (let y = 15; y < 22; y++) for (let x = x0; x < x1; x++) px.set([90, 90, 90, 255], (y * w + x) * 4); };
  assert.equal(inkWidth(px, w, line), 0);
  fill(20, 30);
  assert.equal(inkWidth(px, w, line), 10);
  for (let x = 40; x < 100; x += 8) fill(x, x + 3);
  assert.equal(inkWidth(px, w, line), 79);
  assert.equal(inkWidth(px.map((v, i) => (i % 4 === 3 ? 255 : 255 - v)), w, line, true), 0, 'letters have to be white');
});
