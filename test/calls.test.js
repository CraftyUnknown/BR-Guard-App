import assert from 'node:assert/strict';
import test from 'node:test';
import { Rooms } from '../server/rooms.js';
import { afterEditing, callsOnly, isBehind, lastCall, nextCall } from '../shared/calls.js';
import { describePast } from '../shared/time.js';
import { trainPosition } from '../shared/network.js';
import { followRoom, newShift } from '../shared/shift.js';
import { judgeSold } from '../shared/sold.js';
import { validateTicket } from '../shared/ticket.js';

const at = (hhmm) => Date.parse(`2026-12-26T${hhmm}:20Z`);
const stops = [['Fortis Green', 1333], ['Henley Park', 1334, true], ['Leaton', 1340], ['Bawtry Road', 1341, true], ['Belmond Green', 1344]].map(([name, time, pass = false]) => ({ name, time, pass }));
const timetable = { service: 'Commuter', next: 0, stops };
const open = (time) => {
  const clock = { now: at(time) };
  const rooms = new Rooms(() => clock.now);
  const { room } = rooms.create('guard', structuredClone(timetable));
  room.online.guard = {};
  return { rooms, room, clock };
};

test('the next station is always one where the train stops', () => {
  const { rooms, room, clock } = open('22:13');
  rooms.act(room, 'guard', { type: 'depart', stop: 0 });
  assert.equal(room.next, 2);
  rooms.act(room, 'guard', { type: 'next', stop: 1 });
  assert.equal(room.next, 2);
  rooms.act(room, 'guard', { type: 'next', stop: 0 });
  room.held = null;
  clock.now = at('22:14');
  rooms.tick();
  assert.deepEqual([room.next, room.skipped], [2, true], 'moved on by the clock');
  room.autoNext = false;
  assert.match(rooms.signal(room), /depart Fortis Green/);
});

test('a train needs two stops and ends at one', () => {
  const rooms = new Rooms();
  const make = (list) => rooms.create('guard', { ...timetable, stops: list }).room.stops.map((s) => s.pass);
  assert.deepEqual(make([stops[0], stops[1]]), [false, false]);
  assert.throws(() => make([stops[1], stops[1], stops[2]]), /two stations/);
});

test('passed stations fall behind by the clock while under way', () => {
  assert.deepEqual([nextCall(stops, 1), nextCall(stops, 5), lastCall(stops, 2), lastCall(stops, 0)], [2, 5, 0, -1]);
  assert.deepEqual([1334, 1335].map((clock) => isBehind(stops, 2, 1, clock)), [false, true]);
  assert.equal(isBehind(stops, 4, 1, 1334), true, 'the stop after it was left already');
  assert.deepEqual(callsOnly(stops, 4), { stops: [stops[0], stops[2], stops[4]], next: 2 });
});

test('the map goes by the passed station', () => {
  const room = { ...timetable, stops: stops.map((s) => ({ ...s, delay: 0 })), next: 2 };
  assert.equal(trainPosition(room, at('22:14')).to, 'Henley Park');
  assert.deepEqual([trainPosition(room, at('22:17')).from, trainPosition(room, at('22:17')).to], ['Henley Park', 'Leaton']);
});

test('tickets to a passed station are not good on this train', () => {
  const sold = { date: '2026-12-26', from: 'Fortis Green', to: 'Henley Park', type: 'Single' };
  assert.match(judgeSold(sold, { stops, next: 0 }, '2026-12-26').reasons[0], /does not stop at Henley Park/);
  assert.equal(judgeSold({ ...sold, to: 'Leaton' }, { stops, next: 2 }, '2026-12-26').status, 'valid');
  const game = { kind: 'eticket', type: 'Off-Peak Single', tariff: 'offpeak', trip: 'single', from: 'Fortis Green', to: 'Henley Park', date: '2026-12-26', discount: null };
  assert.match(validateTicket(game, { stops, next: 0, today: '2026-12-26' }).reasons[0], /passes Henley Park without stopping/);
});

test('only stops count in the shift', () => {
  const shift = newShift();
  const before = { code: 'A', version: 1, next: 0, stops: stops.map((s) => ({ ...s, delay: 0 })) };
  followRoom(shift, before, { ...before, next: 4 });
  assert.equal(Object.keys(shift.stops).length, 2);
});

test('the driver’s screen adds a missing station where its time belongs', () => {
  const { rooms, room } = open('22:13');
  const add = (name, time, more) => rooms.addFromCab(room, { name, time, platform: '1', ...more });
  room.stops[0].delay = 2;
  rooms.act(room, 'guard', { type: 'next', stop: 2 });
  assert.equal(add('Beckford', 1330, { arrival: 1329 }), true);
  assert.deepEqual([room.stops[0].name, room.stops[0].arrival, room.next, room.held], ['Beckford', 1329, 3, 3]);
  assert.equal(add('Rowton', 1342, { pass: true }), true);
  assert.deepEqual(room.stops.map((s) => s.name), ['Beckford', 'Fortis Green', 'Henley Park', 'Leaton', 'Bawtry Road', 'Rowton', 'Belmond Green']);
  assert.equal(room.stops[room.next].name, 'Leaton');
  assert.equal(add('Rowton', 1342), false, 'already there');
  assert.equal(add('Hawley', 600), false, 'hours away');
  assert.equal(add('Hawley', 1350, { pass: true }), false, 'a train does not end at a station it passes');
  assert.throws(() => add('Hawley', null), /could not be read/);
  rooms.syncCab(room, { station: 'Leaton', delay: 0, platforms: {}, departure: 1339 });
  assert.deepEqual([room.stops[3].time, room.next], [1339, 3]);
});

test('an added station does not count others twice', () => {
  const shift = newShift();
  const state = (list, next) => ({ code: 'A', version: 1, next, stops: list.map((s) => ({ ...s, delay: 0 })) });
  followRoom(shift, state(stops, 0), state(stops, 2));
  followRoom(shift, state(stops, 2), state([{ name: 'Beckford', time: 1330 }, ...stops], 3));
  assert.deepEqual(Object.keys(shift.stops), ['A:1:Fortis Green', 'A:1:Beckford']);
});

test('a delay at a station the train passes counts from there on', () => {
  const { rooms, room } = open('22:13');
  const report = (station, delay) => rooms.syncCab(room, { station, delay, platforms: {} });
  report('Fortis Green', 0);
  report('Henley Park', 2);
  assert.deepEqual(room.stops.map((s) => s.delay), room.stops.map((s, i) => (i < room.stops.findIndex((x) => x.name === 'Henley Park') ? 0 : 2)));
  assert.equal(room.stops[room.next].name, 'Leaton', 'the next station is still one where it stops');
  report('Leaton', 2);
  assert.equal(room.stops[room.next].name, 'Leaton');
});

test('the clock does not end the trip while the driver’s screen shows the train on its way', () => {
  const { rooms, room, clock } = open('22:13');
  room.online.cab = {};
  const last = room.stops.length - 1;
  const report = (more) => rooms.syncCab(room, { station: room.stops[last].name, delay: 1, platforms: {}, ...more });
  const over = room.stops[last].time + 3;
  clock.now = at(`${Math.floor(over / 60)}:${String(over % 60).padStart(2, '0')}`);
  report({ there: false });
  rooms.tick();
  assert.deepEqual([room.next, room.stops[last].delay], [last, 1]);
  report({ there: true });
  rooms.tick();
  assert.equal(room.next, last + 1, 'at the platform');
});

test('passed stations keep their delay', () => {
  const { rooms, room } = open('22:13');
  const report = (station, delay, standing) => rooms.syncCab(room, { station, delay, standing, platforms: {} });
  const went = (name) => { const s = room.stops.find((x) => x.name === name); return [s.arrived ?? s.delay, s.delay, describePast(s)]; };
  report('Fortis Green', 2, false);
  report('Fortis Green', 0, true); // "Expt." is gone, the departure is still to come
  report('Fortis Green', 1, true);
  report('Leaton', 0, false);
  assert.deepEqual(went('Fortis Green'), [2, 1, 'Arrived 2 min late, left 1 min late']);
  report('Leaton', 3, false);
  report('Leaton', 0, true);
  report('Belmond Green', 0, false);
  assert.deepEqual(went('Leaton'), [3, 0, 'Arrived 3 min late, left on time']);
  assert.deepEqual(went('Fortis Green'), [2, 1, 'Arrived 2 min late, left 1 min late']);
  // Correcting the name of a passed station keeps it too.
  const list = room.stops.map(({ name, time, pass }) => ({ name: name === 'Leaton' ? 'Leaton West' : name, time, pass }));
  rooms.act(room, 'guard', { type: 'timetable', service: room.service, stops: list, next: room.next });
  assert.deepEqual(went('Leaton West').slice(0, 2), [3, 0]);
  assert.equal(describePast({ delay: 0 }), '');
  assert.equal(describePast({ delay: 5 }), '5 min late');
});

test('a time corrected by hand is not overwritten from the driver’s screen', () => {
  const { rooms, room } = open('22:10');
  const report = (more) => rooms.syncCab(room, { station: 'Leaton', delay: 0, platforms: {}, departure: 1339, ...more });
  report();
  assert.equal(room.stops[2].time, 1339);
  const edited = room.stops.map((s) => (s.name === 'Leaton' ? { ...s, time: 1342, byHand: true } : s));
  rooms.act(room, 'guard', { type: 'timetable', service: 'Commuter', next: 2, stops: edited });
  report();
  report({ delay: 1 });
  assert.deepEqual([room.stops[2].time, room.stops[2].delay], [1342, 1]);
  // Saved once more without touching it
  rooms.act(room, 'guard', { type: 'timetable', service: 'Commuter', next: 2, stops: structuredClone(room.stops) });
  report({ delay: 1 });
  assert.equal(room.stops[2].time, 1342);
  rooms.syncCab(room, { station: 'Belmond Green', delay: 1, platforms: {}, departure: 1345 });
  assert.equal(room.stops[4].time, 1345, 'others still follow the screen');
});

test('saving an edited timetable does not take the train back to when the form was opened', () => {
  const list = (...times) => ['A', 'B', 'C'].map((name, i) => ({ name, time: times[i], arrival: null, platform: '1', pass: false }));
  const opened = { next: 0, stops: list(10, 20, 30) };
  const now = { next: 1, stops: list(10, 21, 30).map((s) => (s.name === 'C' ? { ...s, platform: '4' } : s)) };
  const form = { service: 'Local', next: 0, stops: list(10, 20, 35) };
  form.stops[2].byHand = true;
  const saved = afterEditing(opened, now, form);
  assert.deepEqual([saved.next, saved.stops.map((s) => s.time), saved.stops[2].platform], [1, [10, 21, 35], '4']);
  assert.deepEqual([afterEditing(opened, now, { ...form, nextPicked: true }).next, 'nextPicked' in saved], [0, false]);
  assert.equal(afterEditing(opened, now, { ...form, stops: form.stops.slice(2) }).next, 0, 'the next station was removed');
});
