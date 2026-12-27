import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TicketTracker, validateTicket } from '../shared/ticket.js';
import { alertText, formatTime, isOver, parseTime, ukMinutes, untilStop, zoneShift } from '../shared/time.js';
import { mergeStops } from '../shared/timetable.js';

const stops = ['A Town', 'B Town', 'C Town', 'D Town'].map((name) => ({ name }));
const ctx = { stops, next: 2, today: '2026-12-26' };
const good = { kind: 'paper', type: 'Off-Peak Single', tariff: 'offpeak', trip: 'single', from: 'A Town', to: 'D Town', date: '2026-12-26', discount: null };
const check = (change, more = {}) => validateTicket({ ...good, ...change }, { ...ctx, ...more });

test('good ticket', () => assert.equal(check({}).status, 'valid'));
for (const [name, change, more, reason] of [
  ['station not on this train', { to: 'Fleetwood' }, {}, /not on this train/],
  ['destination already passed', { to: 'B Town' }, {}, /already been passed/],
  ['boarding ahead of the train', { from: 'D Town', to: 'D Town' }, {}, /still ahead/],
  ['wrong direction', { from: 'C Town', to: 'C Town' }, {}, /Wrong direction/],
  ['old single', { date: '2026-12-25' }, {}, /not today/],
  ['future ticket', { date: '2026-12-27', dated: true }, {}, /Not valid until/],
  ['tariff not allowed now', {}, { tariffs: { offpeak: false } }, /not valid at this time/],
  ['return limit exceeded', { trip: 'return', until: '2027-01-26' }, { returnsUntil: '2027-01-25' }, /limit/],
  ['expired return', { trip: 'return', until: '2026-12-20' }, {}, /Expired/],
  ['wrong fourthcard', { discount: 'Network', card: 'Young Adult', cardUntil: '2027-01-01' }, {}, /needs a Network/],
  ['fourthcard expired yesterday', { discount: 'Network', card: 'Network', cardUntil: '2026-12-25' }, {}, /Fourthcard expired/],
]) test(`invalid: ${name}`, () => {
  const v = check(change, more);
  assert.equal(v.status, 'invalid');
  assert.match(v.reasons.join(), reason);
});
test('fourthcard good on its last day', () => assert.equal(check({ discount: 'Network', card: 'Network', cardUntil: '2026-12-26' }).status, 'valid'));
test('never valid while something is unread', () => {
  for (const key of ['tariff', 'from', 'to', 'date', 'discount']) assert.equal(check({ [key]: undefined }).status, 'reading', key);
  assert.equal(check({ discount: 'Network' }).status, 'check');
  assert.equal(check({ discount: 'Network', card: 'Network' }).status, 'reading');
});

test('tracker ignores one misread, switches on a real change, clears when empty', () => {
  const t = new TicketTracker();
  t.add(good);
  t.add({ ...good, to: 'Misread' });
  assert.equal(t.add(good).to, 'D Town');
  t.add({ ...good, to: 'C Town' });
  assert.equal(t.add({ ...good, to: 'C Town' }).to, 'C Town');
  t.add({});
  assert.deepEqual(t.add({}), {});
});

test('times', () => {
  assert.equal(parseTime('16:56'), 1016);
  assert.equal(parseTime('25:00'), null);
  assert.equal(formatTime(1439 + 5), '00:04');
});

test('second timetable photo merges, across midnight too', () => {
  const a = [{ name: 'Alderly', time: 1430 }, { name: 'Bramford', time: null }];
  const b = [{ name: 'Bramford', time: 1436 }, { name: 'Bramforth', time: 5 }];
  assert.deepEqual(mergeStops(a, b).map((s) => s.name), ['Alderly', 'Bramford', 'Bramforth']);
});

test('a station skipped only by the clock is left for a person to judge', () => {
  assert.equal(check({ to: 'B Town' }, { skipped: true }).status, 'check');
  assert.equal(check({ to: 'B Town' }, { next: 3, skipped: true }).status, 'invalid');
});

test('departure minutes, midnight and a clock that is far off', () => {
  assert.ok(!isOver({ time: 1016, delay: 0 }, 1016));
  assert.ok(isOver({ time: 1016, delay: 0 }, 1017));
  assert.ok(isOver({ time: 1438, delay: 3 }, 2));
  assert.ok(!isOver({ time: 5, delay: 0 }, 1435));
  assert.ok(!isOver({ time: 600, delay: 0 }, 1000));
  assert.equal(ukMinutes(Date.parse('2026-07-01T12:00:00Z')), 13 * 60);
});

test('game times become device times', () => {
  const zone = process.env.TZ;
  const noon = new Date('2026-12-26T12:00:00Z');
  for (const [tz, shift] of [['Europe/London', 0], ['Europe/Vienna', 60], ['America/New_York', -300], ['Asia/Kolkata', 330], ['Pacific/Auckland', -660]]) {
    process.env.TZ = tz;
    assert.equal(zoneShift(0, noon), shift, tz);
  }
  process.env.TZ = 'Europe/Vienna';
  assert.equal(zoneShift(60, noon), 0, 'game clock already matches the device');
  assert.equal(zoneShift(0, new Date('2026-12-26T23:30:00Z')), 60, 'across midnight');
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
  assert.equal(alertText({ text: '{time} Leaton - Depart', time: 1430 }, 60), '00:50 Leaton - Depart');
  assert.equal(alertText({ text: 'Say {time}', time: null }, 60), 'Say {time}');
});

test('time left until a stop', () => {
  assert.equal(untilStop({ time: 600, delay: 2 }, 598), 'in 4 min');
  assert.equal(untilStop({ time: 600 }, 600), 'now');
  assert.equal(untilStop({ time: 600 }, 603), '3 min ago');
  assert.equal(untilStop({ time: 5 }, 1435), 'in 10 min');
  assert.equal(untilStop({ time: 675 }, 600), 'in 1 h 15 min');
});
