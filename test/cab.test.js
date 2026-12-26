import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { CabTracker, cabDelay, parseCab, timeIn } from '../shared/cab.js';
import { SignalKeys } from '../shared/signal.js';

const words = JSON.parse(readFileSync(new URL('./fixtures/cab.json', import.meta.url)));
const stops = [{ name: 'Leaton', time: 1070 }, { name: 'Kenwood Palace', time: 1081 }, { name: 'Belmond Green', time: 1090 }];

test('reads the driver’s panel', () => {
  const { box, spot, ...cab } = parseCab(words, stops);
  assert.deepEqual(cab, { station: 'Kenwood Palace', unknown: null, platforms: { 'Kenwood Palace': '2' }, arrival: 1081, expected: 1082, clock: 1082 });
  assert.ok(box.x0 > 90 && box.x1 < 910 && box.y0 > 290 && box.y1 < 670);
  assert.equal(parseCab(words, [stops[0]]).unknown, 'Kenwood Palace');
  assert.equal(parseCab([], stops), null);
  const noClock = parseCab(words.filter((w) => !/^18:02:/.test(w.text)), stops);
  assert.deepEqual([noClock.station, noClock.clock, noClock.expected], ['Kenwood Palace', null, 1082]);
});

test('finds the panel anywhere on the screen, not the clock in the top bar', () => {
  const screen = JSON.parse(readFileSync(new URL('./fixtures/cab-left.json', import.meta.url)));
  const line = [{ name: 'Hawley', time: 1290 }, { name: 'Fleetwood', time: 1293 }];
  const { box, spot, ...cab } = parseCab(screen, line);
  assert.deepEqual(cab, { station: 'Fleetwood', unknown: null, platforms: { Fleetwood: '1' }, arrival: null, expected: null, clock: 1291 });
  assert.ok(box.x0 > 340 && box.x1 < 680 && box.y0 > 960 && box.y1 < 1125, JSON.stringify(box));
  assert.ok(spot.x0 < 592 && spot.x1 > 635 && spot.y0 < 1003 && spot.y1 > 1017 && spot.y1 < 1040, JSON.stringify(spot));
  assert.equal(timeIn([{ text: '21:32', conf: 93, x0: 592, y0: 1003, x1: 635, y1: 1017 }, { text: '2', conf: 45, x0: 642, y0: 1003, x1: 658, y1: 1017 }]), 1292);
  const topBar = { text: '21:47:20', conf: 90, x0: 327, y0: 18, x1: 386, y1: 36 };
  assert.equal(parseCab([topBar, ...screen], line).clock, 1291);
});

test('half-read panel is enough to find it, and its area covers the clock', () => {
  const word = (text, x0, y0, x1, y1) => ({ text, conf: 90, x0, y0, x1, y1 });
  const part = [word('Stop', 363, 1072, 394, 1084), word('at', 398, 1072, 415, 1084), word('Fleetwood', 363, 1090, 463, 1104), word('Platform', 363, 1109, 425, 1121), word('1', 430, 1109, 435, 1121)];
  const { station, clock, box } = parseCab(part, [{ name: 'Fleetwood', time: 1293 }]);
  assert.deepEqual([station, clock], ['Fleetwood', null]);
  assert.ok(box.x1 >= 640 && box.y1 >= 1190);
  assert.equal(parseCab([word('Depart', 363, 1072, 415, 1084), word('Somewhere', 363, 1090, 463, 1104)], []), null);
});

test('delay from the panel', () => {
  assert.equal(cabDelay({ expected: 1082, clock: 1078 }, 1081), 1);
  assert.equal(cabDelay({ expected: null, clock: 1078 }, 1081), 0);
  assert.equal(cabDelay({ expected: null, clock: 1085 }, 1081), 4);
  assert.equal(cabDelay({ expected: null, clock: 1085 }, 1081, true), 0);
  assert.equal(cabDelay({ expected: 2, clock: 1439 }, 1439), 3);
});

test('the arrival counts once it was read twice and fits the departure', () => {
  const line = [{ name: 'Fleetwood', time: 1293 }];
  const cab = { station: 'Fleetwood', platforms: {}, arrival: 1292, expected: null, clock: 1291 };
  const read = (list) => { const t = new CabTracker(); return list.map((arrival) => t.add({ ...cab, arrival }, line)?.arrival); };
  assert.deepEqual(read([1292, 1292, 1292]), [undefined, undefined, 1292]);
  assert.deepEqual(read([1292, 1292, 1252]), [undefined, undefined, null]);
  assert.deepEqual(read([692, 692, 692]), [undefined, undefined, null], 'ten hours early is a misreading');
});

test('needs repeated readings', () => {
  const t = new CabTracker();
  const cab = parseCab(words, stops);
  assert.equal(t.add(cab, stops), null);
  assert.equal(t.add(cab, stops).delay, 1);
  assert.equal(t.add(null, stops), null);
  assert.equal(t.add(cab, stops), null);
});

test('a clock that was misread once is not passed on', () => {
  const t = new CabTracker();
  const cab = parseCab(words, stops);
  t.add(cab, stops);
  assert.equal(t.add(cab, stops).clock, 1082);
  assert.equal(t.add({ ...cab, clock: 122 }, stops).clock, null);
  assert.equal(t.add({ ...cab, clock: 1082 }, stops).clock, null);
  assert.equal(t.add({ ...cab, clock: 1082 }, stops).clock, 1082);
});

test('only a real press of Z or Y in the game is a signal', () => {
  const keys = new SignalKeys(() => 0);
  const game = { inGame: true };
  assert.ok(keys.press('signal', game));
  assert.ok(!keys.press('signal', game), 'held');
  keys.release('signal');
  assert.ok(!keys.press('signal', { inGame: false }));
  assert.ok(!keys.press('signal', { inGame: true, modified: true }));
  keys.release('signal');
  keys.press('chat', game);
  assert.ok(!keys.press('signal', game), 'typing in chat');
  keys.release('signal');
  keys.press('end', game);
  assert.ok(keys.press('signal', game));
});
