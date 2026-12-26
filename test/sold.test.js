import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Tickets } from '../server/tickets.js';
import { PAPER_DOTS, printImage } from '../shared/escpos.js';
import { judgeSold, ticketCode, travelDay } from '../shared/sold.js';

const stop = (name) => ({ name, time: 1000, delay: 0 });
const out = { code: 'AAAAA', version: 1, next: 1, skipped: false, stops: ['Cuffley', 'Norrington', 'Freston Junction', 'Leaton'].map(stop) };
const home = { ...out, code: 'BBBBB', stops: out.stops.toReversed() };
const order = { from: 'Norrington', to: 'Leaton', type: 'Single', class: 'Standard', passengers: 2 };
let now;
const shop = (options) => new Tickets({ secret: 'test secret', now: () => now, ...options });
test.beforeEach(() => (now = Date.parse('2026-12-26T16:52:00Z')));

test('a sold ticket reads back unchanged, and any change makes it false', () => {
  const t = shop();
  const { ticket, code } = t.sell({ ...order, from: 'norrington ' });
  assert.deepEqual([ticket.from, ticket.to, ticket.date, ticket.passengers], ['Norrington', 'Leaton', '2026-12-26', 2]);
  assert.deepEqual(t.read(code).ticket, ticket);
  assert.equal(ticketCode(`https://br.example/?ticket=${code}`), code);
  const [body, seal] = code.split('.');
  const richer = Buffer.from(Buffer.from(body, 'base64url').toString().replace('|2|', '|9|')).toString('base64url');
  assert.notEqual(richer, body);
  for (const bad of [`${richer}.${seal}`, `${body}.${seal.slice(0, 4)}${'A'.repeat(16)}`, 'x', '', null]) {
    assert.deepEqual([t.check(bad, out).status, t.look(bad).error], ['invalid', 'forged']);
  }
  assert.equal(shop({ secret: 'another server' }).check(code, out).status, 'check', 'another server cannot tell');
});

test('incomplete orders are refused', () => {
  for (const change of [{ to: 'Norrington' }, { from: '' }, { type: 'Season' }, { class: 'Third' }, { passengers: 0 }, { passengers: 10 }, { passengers: 1.5 }]) assert.equal(shop().sell({ ...order, ...change }), null, JSON.stringify(change));
  assert.equal(shop().sell(), null);
});

test('good on the train it is for, questioned on a second one', () => {
  const t = shop();
  const { code } = t.sell(order);
  const first = t.check(code, out);
  assert.deepEqual([first.status, first.usedHere, first.usedElsewhere], ['valid', null, null]);
  const seen = now;
  now += 60_000;
  assert.deepEqual([t.check(code, out).status, t.check(code, out).usedHere], ['valid', seen], 'checking again on the same train is fine');
  const other = t.check(code, { ...out, version: 2 });
  assert.deepEqual([other.status, other.usedElsewhere], ['check', seen]);
  assert.equal(t.look(code).uses.length, 2);
  assert.ok(!JSON.stringify(t.look(code)).includes('AAAAA'), 'the room code stays private');
});

test('stations, direction and date', () => {
  const judge = (change, room = {}, today = '2026-12-26') => judgeSold({ date: '2026-12-26', ...order, ...change }, { ...out, ...room }, today);
  assert.match(judge({ from: 'Leaton', to: 'Cuffley' }).reasons[0], /Wrong direction/);
  assert.match(judge({ from: 'Freston Junction' }).reasons[0], /still ahead/);
  assert.match(judge({ from: 'Cuffley', to: 'Norrington' }, { next: 2 }).reasons[0], /already been passed/);
  assert.equal(judge({ from: 'Cuffley', to: 'Norrington' }, { next: 2, skipped: true }).status, 'check');
  assert.deepEqual([judge({ to: 'Fairholt' }).status, judge({ to: 'Fairholt' }).reasons[0].includes('changing trains')], ['check', true]);
  assert.equal(judge({}, {}, '2026-12-27').status, 'invalid');
  assert.equal(judge({}, {}, '2026-12-25').status, 'invalid');
});

test('returns: out today, back within 30 days, each way once', () => {
  const t = shop();
  const { code } = t.sell({ ...order, type: 'Return' });
  assert.equal(t.check(code, out).status, 'valid');
  const back = t.check(code, { ...home, next: 1 });
  assert.deepEqual([back.status, back.back, back.usedElsewhere], ['valid', true, null]);
  now += 86_400_000;
  assert.equal(t.check(code, { ...out, code: 'CCCCC' }).status, 'invalid', 'not out again the next day');
  assert.equal(t.check(code, { ...home, next: 1, code: 'DDDDD' }).status, 'check', 'back was already used');
  now += 31 * 86_400_000;
  assert.match(t.check(code, home).reasons[0], /Expired/);
  t.sweep();
  assert.equal(t.used.size, 0);
});

test('a ticket sold before midnight is good on the train that runs past it', () => {
  now = Date.parse('2026-12-26T23:50:00Z');
  const t = shop();
  const { code } = t.sell(order);
  now = Date.parse('2026-12-27T00:30:00Z');
  assert.equal(t.check(code, out).status, 'valid');
  assert.equal(travelDay(Date.parse('2026-12-27T04:30:00Z')), '2026-12-27');
});

test('tickets and their use survive a restart', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'brguard-')), 'tickets.json');
  const a = shop({ file, secret: '' });
  const { code } = a.sell(order);
  a.check(code, out);
  a.save();
  const b = shop({ file, secret: '' });
  assert.equal(b.check(code, { ...out, code: 'EEEEE' }).usedElsewhere, now);
  const c = shop({ file });
  c.check(c.sell(order).code, out);
  c.save();
  assert.ok(!readFileSync(file, 'utf8').includes('test secret'), 'a secret from the settings is not written down');
});

test('a picture becomes printer strips with dark dots set', () => {
  const height = 130;
  const rgba = new Uint8ClampedArray(PAPER_DOTS * height * 4).fill(255);
  rgba.set([0, 0, 0, 255], 0); // top left
  rgba.set([0, 0, 0, 255], (129 * PAPER_DOTS + 383) * 4); // bottom right
  const bytes = printImage(rgba, height);
  assert.deepEqual([...bytes.slice(0, 11)], [0x1b, 0x40, 0x1d, 0x76, 0x30, 0, 48, 0, 128, 0, 0x80]);
  const second = 10 + 128 * 48;
  assert.deepEqual([...bytes.slice(second, second + 8)], [0x1d, 0x76, 0x30, 0, 48, 0, 2, 0]);
  assert.deepEqual([...bytes.slice(-4)], [0x01, 0x1b, 0x64, 4]);
  assert.equal(bytes.length, 2 + 8 * 2 + height * 48 + 3);
});
