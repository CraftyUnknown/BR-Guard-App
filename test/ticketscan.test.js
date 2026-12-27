import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseClick, cleanCard, withPhone } from '../shared/auto.js';
import { parseTicket, validateTicket } from '../shared/ticket.js';
import { TicketScan } from '../shared/ticketscan.js';

const stops = ['A Town', 'B Town', 'C Town', 'D Town'].map((name) => ({ name }));
const judge = (fields) => validateTicket(fields, { stops, next: 2, today: '2026-12-26' });
const plain = { kind: 'paper', type: 'Off-Peak Single', tariff: 'offpeak', trip: 'single', from: 'A Town', to: 'D Town', date: '2026-12-26', discount: null };
const ticket = { ...plain, discount: 'Network' };
const card = { card: 'Network', cardUntil: '2027-01-01' };
const start = (...first) => {
  const scan = new TicketScan(judge);
  first.forEach((f) => scan.add(f, true));
  return scan;
};

test('a ticket without a fourthcard is answered at once', () => {
  const scan = start();
  assert.equal(scan.add(plain, true).result.status, 'valid');
  assert.equal(scan.wantsCard, false);
  assert.equal(scan.noCard(), null);
});

test('first the ticket, then its fourthcard, with nothing in view in between', () => {
  const scan = start(ticket);
  assert.equal(scan.wantsCard, true);
  for (let i = 0; i < 5; i++) assert.equal(scan.add({}).result.needsCard, 'Network');
  assert.equal(scan.add({ card: 'Network' }).result.status, 'reading', 'its expiry is still missing');
  assert.equal(scan.add(card).firm, false, 'one unsure picture is not enough');
  const { result, firm, fields } = scan.add(card);
  assert.deepEqual([result.status, firm, fields.to, fields.card], ['valid', true, 'D Town', 'Network']);
});

test('wrong and expired fourthcards', () => {
  assert.deepEqual(start(ticket).add({ ...card, card: 'Young Adult' }, true).result.wrong, ['card']);
  assert.deepEqual(start(ticket).add({ ...card, cardUntil: '2026-12-01' }, true).result.wrong, ['cardUntil']);
});

test('ticket and fourthcard in one picture', () => assert.equal(start().add({ ...ticket, ...card }, true).result.status, 'valid'));

test('“No Fourthcard” declines the ticket, for that reason first', () => {
  const scan = start(ticket);
  const { result, fields } = scan.noCard();
  assert.deepEqual([result.status, result.wrong[0]], ['invalid', 'discount']);
  assert.match(result.reasons[0], /^No Fourthcard/);
  assert.equal(scan.wantsCard, false);
  assert.equal(scan.add(ticket, true).result.status, 'invalid', 'stays declined while in view');
  assert.deepEqual(judge({ ...fields, to: 'Elsewhere' }).wrong, ['discount', 'to']);
});

test('a wrong ticket is declined without asking for the card', () => {
  const scan = start();
  assert.deepEqual(scan.add({ ...ticket, date: '2026-12-25' }, true).result.wrong, ['date']);
  assert.equal(scan.wantsCard, false);
});

test('the next passenger starts anew', () => {
  const other = { ...ticket, from: 'B Town' };
  const waiting = start(ticket);
  waiting.add(other);
  assert.equal(waiting.ticket.from, 'A Town', 'maybe a misread');
  waiting.add(other, true);
  assert.equal(waiting.ticket.from, 'B Town');
  const done = start(ticket, card);
  assert.equal(done.settled.result.status, 'valid');
  assert.equal(done.add({ ...ticket, ...card, cardUntil: '2026-12-01' }, true).result.status, 'invalid', 'same ticket, another card');
  const gone = start(ticket, card);
  gone.add({});
  gone.add({});
  assert.equal(gone.ticket, null);
});

test('a fourthcard alone is no ticket', () => assert.deepEqual(judge({ ...card, cardUntil: '2026-12-01' }), { status: 'reading', reasons: ['Scan the ticket first, then the fourthcard'] }));

test('the computer clicks the fourthcard line of the ticket', () => {
  const read = { fields: ticket, boxes: [{ key: 'to', x0: 1 }, { key: 'discount', x0: 2 }], accept: { x0: 9 } };
  const on = { accept: true, reject: true };
  const click = (told) => chooseClick(read, judge(withPhone(ticket, { card: told })), on);
  assert.deepEqual([click('none').action, click('none').box.x0], ['reject', 2]);
  assert.equal(click({ name: 'Network', until: '2026-12-01' }).box.x0, 2);
  assert.equal(click({ name: 'Network', until: '2027-01-01' }).action, 'accept');
  assert.equal(click(null), null, 'nothing known about the card: left to the guard');
  assert.equal(chooseClick(read, judge(withPhone(ticket, { card: 'none' })), { accept: true, reject: false }), null, 'not switched on');
  assert.equal(judge(withPhone(plain, { card: 'none' })).status, 'valid', 'the screen shows a ticket without fourthcard');
});

test('what a phone may say about the card', () => {
  assert.equal(cleanCard('none'), 'none');
  assert.deepEqual(cleanCard({ name: 'Network', until: '2027-01-01', more: 1 }), { name: 'Network', until: '2027-01-01' });
  for (const bad of [null, undefined, 'x', {}, { name: 'Network' }, { name: 5, until: '2027-01-01' }, { name: 'Network', until: 'soon' }]) assert.equal(cleanCard(bad), null);
});

test('reads Advance tickets and first class', () => {
  const type = (text) => parseTicket(text.split(' ').map((t, i) => ({ text: t, x0: i * 60, x1: i * 60 + 55, y0: 0, y1: 12, conf: 95 })));
  const { fields, boxes } = type('Advance Single 1st');
  assert.deepEqual([fields.type, fields.tariff, fields.trip, fields.class], ['Advance Single 1st', 'advance', 'single', 'First']);
  assert.equal(boxes.find((b) => b.key === 'class').x0, 120, 'only the “1st” is marked');
  for (const [text, label, cls] of [['Advance Single', 'Advance Single'], ['Super Off-Peak Return Ist', 'Super Off-Peak Return 1st', 'First'], ['Anytime Day Return 1st', 'Anytime Day Return 1st', 'First'], ['Off-Peak Single', 'Off-Peak Single']]) {
    const got = type(text).fields;
    assert.deepEqual([got.type, got.class], [label, cls]);
  }
});

test('first class is asked last, and declined for if the passenger does not sit there', () => {
  const first = { ...ticket, type: 'Advance Single 1st', tariff: 'advance', class: 'First' };
  const scan = start(first);
  assert.deepEqual([scan.wantsCard, scan.wantsClass], [true, false]);
  assert.equal(scan.add(card).firm, false);
  assert.equal(scan.wantsClass, false, 'one unsure look at the card is not enough');
  scan.add(card);
  assert.deepEqual([scan.wantsCard, scan.wantsClass], [false, true]);
  scan.add({});
  scan.add({});
  assert.equal(scan.wantsClass, true, 'waits for the guard');
  assert.deepEqual(scan.inFirst(false).result.wrong, ['class']);
  assert.equal(scan.wantsClass, false);

  const plainFirst = start({ ...plain, class: 'First' });
  assert.equal(plainFirst.wantsClass, true);
  assert.equal(plainFirst.inFirst(true).result.status, 'valid');
  assert.equal(start({ ...plain, class: 'Standard' }).wantsClass, false);
  assert.equal(start({ ...plain, class: 'First', date: '2026-12-25' }).wantsClass, false, 'wrong anyway');
  const none = start(first);
  none.noCard();
  assert.equal(none.wantsClass, false);
});

test('the computer is told about first class', () => {
  const f = { ...plain, class: 'First' };
  const read = { fields: f, boxes: [{ key: 'class', x0: 3 }], accept: { x0: 9 } };
  const click = (first) => chooseClick(read, judge(withPhone(f, { first })), { accept: true, reject: true });
  assert.equal(click(null), null);
  assert.equal(click(true).action, 'accept');
  assert.equal(click(false).box.x0, 3);
});
