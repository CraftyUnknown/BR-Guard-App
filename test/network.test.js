import assert from 'node:assert/strict';
import test from 'node:test';
import { BRANCHES, STATIONS, findStation, isStation, route, trainPosition } from '../shared/network.js';
import { addTicket, followRoom, newShift, summary } from '../shared/shift.js';
import { shiftFor, untilStop } from '../shared/time.js';

const at = (hhmmss) => Date.parse(`2026-12-26T${hhmmss}Z`);
const stop = (name, time, delay = 0) => ({ name, time, delay });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1, `${a} is not ${b}`);

test('every station can be reached and is found by its written name', () => {
  assert.equal(STATIONS.length, 68);
  for (const s of STATIONS) {
    assert.equal(findStation(s), s);
    assert.ok(route('Leaton', s, 'Regional'), s);
  }
  assert.equal(findStation('ST PORTHEN'), 'St Porthen Ferry Road');
  assert.equal(findStation('Freston Junctlon'), 'Freston Junction');
  assert.equal(findStation('Norrington'), 'Norrington');
  assert.equal(findStation('Somewhere Else'), null);
});

test('tracks run straight or at 45 degrees, as on the poster', () => {
  for (const [line, points] of BRANCHES) {
    const p = points.map((q) => (isStation(q) ? q.slice(1) : q));
    for (let i = 1; i < p.length; i++) {
      const [dx, dy] = [Math.abs(p[i][0] - p[i - 1][0]), Math.abs(p[i][1] - p[i - 1][1])];
      assert.ok(Math.min(dx, dy, Math.abs(dx - dy)) <= 3, `${line} ${points[i - 1]} to ${points[i]}`);
    }
  }
});

test('a train moves between stations by the clock and its delay', () => {
  // 16:52 Leaton, 17:02 Belmond Green; half a minute of standing before departure
  const train = { service: 'Intercity', next: 1, stops: [stop('Leaton', 1012), stop('Belmond Green', 1022)] };
  const half = trainPosition(train, at('16:56:45'));
  assert.deepEqual([half.from, half.to], ['Leaton', 'Belmond Green']);
  near(half.x, (893 + 784) / 2);
  near(half.angle, -135);
  assert.equal(trainPosition(train, at('17:01:40')).at, 'Belmond Green');
  assert.equal(trainPosition(train, at('17:30:00')).at, 'Belmond Green', 'waits there until the room moves on');
  // Ten minutes late from the next station on: slower, so not half way yet
  const late = trainPosition({ ...train, stops: [train.stops[0], stop('Belmond Green', 1022, 10)] }, at('16:56:45'));
  assert.ok(late.x > half.x);
  // The game's clock is five minutes ahead
  assert.ok(trainPosition({ ...train, clockOffset: 5 }, at('16:51:45')).x === half.x);
});

test('trains standing, terminated, off the map or past midnight', () => {
  const stops = [stop('Cuffley', 1435), stop('Nowhere Special', 1438), stop('Norrington', 5)];
  assert.equal(trainPosition({ service: 'Regional', next: 0, stops }, at('23:50:00')).at, 'Cuffley');
  const between = trainPosition({ service: 'Regional', next: 1, stops }, at('00:00:00'));
  assert.deepEqual([between.from, between.to], ['Cuffley', 'Norrington']);
  near(between.y, 292);
  assert.equal(trainPosition({ service: 'Regional', next: 3, stops }).at, 'Norrington');
  assert.equal(trainPosition({ service: 'Regional', next: 0, stops: [stop('Abcdef', 1), stop('Ghijkl', 2)] }), null);
});

test('one ticket counts once, however often it is judged', () => {
  const shift = newShift(0);
  const from = 'Leaton';
  addTicket(shift, { status: 'invalid', wrong: ['date'], reasons: ['Wrong date'], from }, { now: 1000 });
  addTicket(shift, { status: 'invalid', wrong: ['date'], reasons: ['Wrong date'], from, to: 'Cuffley', type: 'Single' }, { now: 2000, same: true });
  addTicket(shift, { status: 'invalid', wrong: ['date'], from, to: 'Cuffley', type: 'Single' }, { now: 6000, source: 'computer' });
  assert.equal(shift.tickets.length, 1);
  const photos = addTicket(newShift(0), { status: 'invalid', from }, { now: 1000, fresh: true });
  assert.equal(addTicket(photos, { status: 'check', from }, { now: 2000, fresh: true }).tickets.length, 2, 'each photo is a ticket of its own');
  addTicket(shift, { status: 'valid', from, to: 'Cuffley', type: 'Single' }, { now: 30_000 });
  addTicket(shift, { status: 'valid', from, to: 'Norrington', type: 'Single' }, { now: 31_000 });
  const s = summary(shift);
  assert.deepEqual([s.tickets, s.valid, s.invalid, s.reasons], [3, 2, 1, [['date', 1]]]);
});

test('stations and trains are counted, also across a queued timetable', () => {
  const shift = newShift(0);
  const stops = [stop('A', 1), stop('B', 2, 4), stop('C', 3)];
  const room = { code: 'ABCDE', version: 1, next: 0, stops, queue: [1], terminated: false };
  followRoom(shift, null, room);
  followRoom(shift, room, { ...room, next: 2 });
  assert.deepEqual([summary(shift).stations, summary(shift).onTime, summary(shift).delay], [2, 50, 2]);
  followRoom(shift, { ...room, next: 2 }, { ...room, next: 1 });
  assert.equal(summary(shift).stations, 1, 'going back takes the station off again');
  followRoom(shift, { ...room, next: 1 }, { ...room, version: 2, queue: [] });
  assert.deepEqual([summary(shift).stations, summary(shift).trains], [3, 1]);
  followRoom(shift, { ...room, version: 2, queue: [] }, { ...room, version: 3, queue: [] });
  assert.equal(summary(shift).trains, 1, 'an edited timetable is not a finished train');
});

test('seconds in the last minute, and times elsewhere', () => {
  assert.equal(untilStop(stop('A', 1012), 1011, 18), 'in 42 s');
  assert.equal(untilStop(stop('A', 1012), 1011), 'in 1 min');
  assert.equal(untilStop(stop('A', 1012), 1012, 18), 'now');
  assert.equal(shiftFor('Europe/Vienna', 0, at('16:00:00')), 60);
});
