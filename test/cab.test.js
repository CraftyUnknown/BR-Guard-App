import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { CabTracker, cabDelay, parseCab } from '../shared/cab.js';
import { SignalKeys } from '../shared/signal.js';

const words = JSON.parse(readFileSync(new URL('./fixtures/cab.json', import.meta.url)));
const stops = [{ name: 'Leaton', time: 1070 }, { name: 'Kenwood Palace', time: 1081 }, { name: 'Belmond Green', time: 1090 }];

test('reads the driver’s panel', () => {
  const { box, ...cab } = parseCab(words, stops);
  assert.deepEqual(cab, { station: 'Kenwood Palace', unknown: null, platforms: { 'Kenwood Palace': '2' }, expected: 1082, clock: 1082 });
  assert.ok(box.x0 > 90 && box.x1 < 910 && box.y0 > 290 && box.y1 < 670);
  assert.equal(parseCab(words, [stops[0]]).unknown, 'Kenwood Palace');
  assert.equal(parseCab([], stops), null);
  const noClock = parseCab(words.filter((w) => !/^18:02:/.test(w.text)), stops);
  assert.deepEqual([noClock.station, noClock.clock, noClock.expected], ['Kenwood Palace', null, 1082]);
});

test('delay from the panel', () => {
  assert.equal(cabDelay({ expected: 1082, clock: 1078 }, 1081), 1);
  assert.equal(cabDelay({ expected: null, clock: 1078 }, 1081), 0);
  assert.equal(cabDelay({ expected: null, clock: 1085 }, 1081), 4);
  assert.equal(cabDelay({ expected: null, clock: 1085 }, 1081, true), 0);
  assert.equal(cabDelay({ expected: 2, clock: 1439 }, 1439), 3);
});

test('needs repeated readings', () => {
  const t = new CabTracker();
  const cab = parseCab(words, stops);
  assert.equal(t.add(cab, stops), null);
  assert.equal(t.add(cab, stops).delay, 1);
  assert.equal(t.add(null, stops), null);
  assert.equal(t.add(cab, stops), null);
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
