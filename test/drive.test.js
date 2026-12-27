import assert from 'node:assert/strict';
import test from 'node:test';
import { Rooms } from '../server/rooms.js';
import { CabTracker } from '../shared/cab.js';
import { findConflicts } from '../shared/conflicts.js';
import { departWarnings } from '../shared/depart.js';
import { braking, DriveTracker, findLamps, parseDistance, parseNamedSignal, parseSignal, signalLetters, dangerText, showDistance, signalAspect, signalPlace } from '../shared/drive.js';
import { alertText } from '../shared/time.js';

const word = (text, x0, y0, x1, y1) => ({ text, conf: 90, x0, y0, x1, y1 });

test('distances', () => {
  assert.equal(parseDistance('in 1.05 miles'), 1.05);
  assert.equal(parseDistance('in 0.40mi'), 0.4);
  assert.equal(parseDistance('in 105 miles'), null, 'the point was not read');
  assert.equal(parseDistance('in 440 yards'), 0.25);
  assert.equal(parseDistance('At Platform'), null);
  assert.deepEqual([showDistance(0.4), showDistance(1.05), showDistance(0.05)], ['0.40 mi', '1.1 mi', '90 yd']);
});

test('the next signal, its name and lamps', () => {
  const signal = parseSignal([word('1.5', 1932, 160, 1950, 172), word('mi', 1954, 160, 1970, 172), word('FT214', 1923, 1079, 1966, 1090), word('in', 1911, 1098, 1920, 1109), word('0.40mi', 1924, 1098, 1979, 1109)]);
  assert.deepEqual([signal.name, signal.distance, Math.round(signal.x)], ['FT214', 0.4, 1945]);
  const nearer = [word('in', 1911, 1098, 1920, 1109), word('0.38mi', 1924, 1098, 1979, 1109)];
  assert.equal(parseSignal(nearer), null);
  const place = signalPlace(nearer);
  assert.ok(Math.abs(place.x - signal.x) < 3 && Math.abs(place.y - signal.y) < 3);
  assert.deepEqual(parseSignal(nearer, signal), { ...signal, distance: 0.38 }, 'only the name was not legible');
  assert.equal(parseSignal(nearer, { ...signal, distance: 0.02 }), null, 'that is the next signal');
  const [width, height] = [120, 130];
  const lamps = (...colours) => {
    const px = new Uint8ClampedArray(width * height * 4).fill(70);
    colours.forEach((c, i) => {
      for (let y = -9; y <= 9; y++) for (let x = -9; x <= 9; x++) if (c && x * x + y * y <= 81) px.set([...c, 255], ((15 + i * 24 + y) * width + 60 + x) * 4);
    });
    return signalAspect(px, width, { x: 60, y: 108, unit: 1 });
  };
  const [Y, G, R] = [[255, 255, 170], [120, 255, 170], [255, 90, 90]];
  assert.deepEqual([lamps(Y, null, Y, null), lamps(null, null, Y, null), lamps(null, G), lamps(null, null, null, R), lamps(), lamps(Y, G)], ['double', 'yellow', 'green', 'red', null, null]);
});

test('braking hint for the stop and for a red signal', () => {
  assert.ok(Math.abs(braking(76, 1.05) - 0.36) < 0.02);
  const drive = (speed, distance, more = {}, options = {}) => {
    const t = new DriveTracker();
    const reading = { speed, limit: 110, distance, ...more };
    t.add(reading, { now: 0, stop: 'Leaton', ...options });
    return t.add(reading, { now: 500, stop: 'Leaton', ...options });
  };
  assert.equal(drive(76, 1.05).brake, null);
  assert.deepEqual(drive(76, 0.7).brake, { for: 'Leaton', level: 1 });
  assert.deepEqual(drive(76, 0.4).brake, { for: 'Leaton', level: 2 });
  assert.deepEqual(drive(76, 1.05, {}, { timing: 'early' }).brake, { for: 'Leaton', level: 1 });
  assert.equal(drive(76, 0.4, {}, { stop: null }).brake, null, 'the train passes that station');
  assert.equal(drive(5, 0.001).brake, null, 'rolling in');
  assert.deepEqual(drive(60, 3, { signal: { name: 'FT1', distance: 0.3, aspect: 'red' } }).brake, { for: 'signal FT1', level: 1 });
  assert.equal(drive(60, 3, { signal: { name: 'FT1', distance: 0.3, aspect: 'yellow' } }).brake, null);
  assert.deepEqual([drive(100, 9, { limit: 90 }).over, drive(91, 9, { limit: 90 }).over], [true, false]);
});

test('single misreadings are ignored', () => {
  const t = new DriveTracker();
  const at = (now, reading) => t.add({ limit: 100, ...reading }, { now, stop: 'Leaton' });
  at(0, { speed: 80, distance: 2 });
  at(1000, { speed: 80, distance: 1.98 });
  assert.deepEqual([at(2000, { speed: 8, distance: 0.19 }).speed, at(3000, { speed: 81, distance: 1.93 }).distance], [80, 1.93]);
  assert.equal(at(4000, { speed: 81, distance: 1.91, limit: 10 }).limit, 100);
  assert.equal(at(5000, { speed: 81, distance: 1.89, limit: 60 }).limit, 100);
  assert.equal(at(6000, { speed: 81, distance: 1.87, limit: 60 }).limit, 60, 'twice the same is a new limit');
  at(7000, {});
  at(8000, {});
  assert.equal(at(9000, {}).speed, null, 'gone from the screen');
});

test('lamps that are illegible for a moment stay as they were', () => {
  const t = new DriveTracker();
  const at = (now, aspect) => t.add({ speed: 50, signal: { name: 'FT1', distance: 0.5, aspect } }, { now }).signal?.aspect;
  at(0, 'red');
  assert.deepEqual([at(100, 'red'), at(200, null), at(300, null), at(400, null), at(500, null)], ['red', 'red', 'red', 'red', null]);
  at(600, 'green');
  assert.equal(at(700, 'green'), 'green');
});

test('what the guard is warned of before departing', () => {
  const room = { stops: [{ time: 600, delay: 2 }, { time: 610, delay: 2 }], next: 0, doors: null, signal: null };
  assert.deepEqual(departWarnings(room, 0, 602), []);
  assert.deepEqual(departWarnings(room, 0, 601, 40), [], 'half a minute early is fine');
  assert.match(departWarnings(room, 0, 601)[0], /60 seconds/);
  assert.match(departWarnings(room, 0, 598)[0], /4 minutes/);
  assert.match(departWarnings({ ...room, doors: true }, 0, 602)[0], /doors/);
  assert.match(departWarnings({ ...room, signal: { name: 'FT1', aspect: 'red', distance: 0.02 } }, 0, 602)[0], /FT1/);
  assert.equal(departWarnings({ ...room, signal: { name: 'FT1', aspect: 'red', distance: 2 } }, 0, 602).length, 0);
  assert.match(departWarnings(room, 1, 612).at(-1), /not reached/);
});

test('the warning about a red signal counts down between two readings', () => {
  const drive = { signal: { name: 'FT214', distance: 0.4, aspect: 'red' }, speed: 72, at: 1000 };
  assert.equal(dangerText(drive, 1000), 'Signal FT214 - Danger (0.40 mi.)');
  assert.equal(dangerText(drive, 3500), 'Signal FT214 - Danger (0.35 mi.)');
  assert.equal(dangerText({ ...drive, speed: null }, 3500), 'Signal FT214 - Danger (0.40 mi.)');
  assert.equal(dangerText(drive, 90_000), 'Signal FT214 - Danger (0.00 mi.)');
});

test('two trains at one platform', () => {
  const train = (id, time, platform, more) => ({ id, stops: [{ name: 'Leaton', time, platform, ...more }, { name: 'Fleetwood', time: time + 10, platform: '9' + id }] });
  const pairs = (...t) => findConflicts(t).map((c) => [c.a, c.b, c.platform]);
  assert.deepEqual(pairs(train('A', 600, '2'), train('B', 600, '2')), [['A', 'B', '2']]);
  assert.deepEqual(pairs(train('A', 600, '2'), train('B', 600, '3')), []);
  assert.deepEqual(pairs(train('A', 600, '2'), train('B', 605, '2')), []);
  assert.deepEqual(pairs(train('A', 600, '2', { delay: 5 }), train('B', 605, '2')), [['A', 'B', '2']], 'because of the delay');
  assert.deepEqual(pairs(train('A', 600, '2'), train('B', 607, '2', { arrival: 599 })), [['A', 'B', '2']], 'it stands there for long');
  assert.deepEqual(pairs(train('A', 1439, '2'), train('B', 0, '2')), [['A', 'B', '2']], 'around midnight');
  assert.deepEqual(pairs(train('A', 600, '2', { pass: true }), train('B', 600, '2')), []);
});

test('a platform change is read twice, announced once and keeps the old number', () => {
  const line = [{ name: 'Leaton', time: 1000, platform: '3' }, { name: 'Fleetwood', time: 1010 }];
  const cab = (p) => ({ station: 'Leaton', platforms: { Leaton: p }, standing: false, ends: false, there: false, arrival: null, departure: 1000, expected: null, clock: 995 });
  const t = new CabTracker();
  const read = (p) => t.add(cab(p), line)?.platforms;
  read('3'); read('3');
  assert.deepEqual([read('3'), read('8'), read('3'), read('5'), read('5')], [{ Leaton: '3' }, {}, {}, {}, { Leaton: '5' }]);

  const rooms = new Rooms(() => Date.parse('2026-12-26T16:30:00Z'));
  const { room } = rooms.create('driver', { service: 'Regional', stops: line });
  const sync = (platforms) => rooms.syncCab(room, { station: 'Leaton', delay: 0, platforms });
  sync({ Leaton: '3', Fleetwood: '1' });
  assert.equal(room.alerts.length, 0, 'the first time a platform is known is no change');
  sync({ Leaton: '5' });
  sync({ Leaton: '5' });
  assert.deepEqual([room.stops[0].platform, room.stops[0].platformWas, room.alerts.length], ['5', '3', 1]);
  assert.equal(alertText(room.alerts[0], 0), 'Platform change: 16:40 Leaton now platform 5');
  sync({ Leaton: '3' });
  assert.deepEqual([room.stops[0].platform, room.stops[0].platformWas], ['3', undefined]);
});

test('a signal whose digits were read as letters is not taken by that name', () => {
  // As read from a soft picture of "AV350 in 0.25mi"
  const words = [word('AVIE0', 1920, 1076, 1966, 1087), word('in', 1911, 1095, 1920, 1106), word('0.25mi', 1924, 1095, 1979, 1106)];
  assert.equal(parseSignal(words), null);
  const { letters, x, top } = signalLetters(words, signalPlace(words));
  assert.deepEqual([letters, x, top], ['AV', 1943, 1076]);
  assert.equal(signalLetters([word('AVIE0', 1720, 1076, 1766, 1087)], signalPlace(words)), null, 'something else on the screen');
  const crossed = [word('in', 1911, 1095, 1920, 1106), word('0.25mi', 1924, 1095, 1979, 1119)];
  assert.ok(Math.abs(signalPlace(crossed).y - signalPlace(words).y) < 3, 'a line through the distance');
});

test('a signal without a distance is known by its name below lit lamps', () => {
  const words = [word('LTO20', 1922, 1078, 1964, 1088), word('AB12', 300, 400, 340, 410)];
  const lit = ({ x }) => (x > 1900 ? 'yellow' : null);
  const found = parseNamedSignal(words, lit);
  assert.deepEqual([found.name, found.distance, found.x], ['LT020', null, 1943]);
  assert.equal(parseNamedSignal(words, () => null), null, 'no lamps above it');
  assert.equal(parseNamedSignal(words, () => null, found).name, 'LT020', 'dark for a moment');
  assert.equal(parseNamedSignal([word('LTOZO', 1922, 1078, 1964, 1088)], lit).letters, 'LT');
  const t = new DriveTracker();
  const signal = { name: 'LT020', distance: null, aspect: 'red' };
  t.add({ speed: 50, signal }, { now: 0 });
  const drive = t.add({ speed: 50, signal }, { now: 1000 });
  assert.deepEqual([drive.signal, drive.brake], [signal, null], 'how hard to brake is not known without the distance');
  assert.equal(dangerText({ signal, speed: 50, at: 0 }, 5000), 'Signal LT020 - Danger');
  // A distance that is not legible once is kept.
  const far = new DriveTracker();
  for (const now of [0, 700]) far.add({ speed: 50, signal: { ...signal, distance: 0.5 } }, { now });
  assert.equal(far.add({ speed: 50, signal }, { now: 1400 }).signal.distance, 0.5);
});

test('a signal with lit lamps stays, even if its name is not legible', () => {
  const t = new DriveTracker();
  const add = (now, signal) => t.add({ speed: 60, signal }, { now }).signal;
  for (const now of [0, 700]) add(now, { name: 'FT218', distance: 0.02, aspect: 'yellow' });
  assert.equal(add(1400, { name: null, distance: 0.01, aspect: 'yellow' }).name, 'FT218', 'for a moment still the same');
  add(2100, { name: null, distance: 0.5, aspect: 'yellow' });
  assert.deepEqual(add(2800, { name: null, distance: 0.49, aspect: 'yellow' }), { name: null, distance: 0.49, aspect: 'yellow' }, 'farther away: the next one');
  add(3500, { name: null, distance: null, aspect: 'red' });
  assert.equal(add(4200, { name: null, distance: null, aspect: 'red' }).aspect, 'red');
  assert.equal(dangerText({ signal: { name: null, distance: null }, speed: 0, at: 0 }), 'Signal ahead - Danger');
});

test('names with three letters, and digits read as letters', () => {
  const read = (name) => parseSignal([word(name, 1923, 1079, 1966, 1090), word('in', 1911, 1098, 1920, 1109), word('0.40mi', 1924, 1098, 1979, 1109)])?.name;
  assert.deepEqual(['AVH3', 'MBI072', 'LTO20', 'FT2:8', 'AVE0'].map(read), ['AVH3', 'MB1072', 'LT020', 'FT218', undefined]);
});

test('scenery where a signal was is not taken for lamps', () => {
  const [width, height] = [120, 120];
  const draw = (paint) => {
    const px = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) px.set([...(paint(x, y) ?? [40, 40, 50]), 255], (y * width + x) * 4);
    return signalAspect(px, width, { x: 60, y: 108, unit: 1, alone: true });
  };
  assert.equal(draw((x, y) => (Math.hypot(x - 60, y - 40) < 10 ? [60, 220, 120] : null)), 'green');
  assert.equal(draw((x, y) => (y > 30 && y < 55 ? [60, 220, 120] : null)), null, 'a strip of grass');
  assert.equal(draw(() => [60, 220, 120]), null);
});

test('a name read differently each time is still one signal', () => {
  const t = new DriveTracker();
  const read = (names, from) => names.map((name, i) => t.add({ speed: 60, signal: { name, distance: from - i * 0.012, aspect: 'yellow' } }, { now: 1000 + (at += 700) }).signal?.name);
  let at = 0;
  assert.deepEqual(read(['FT218', 'FT213', 'F128', 'FT2', 'FT2', 'FT218'], 0.4).slice(1), ['FT218', 'FT218', 'FT218', 'FT218', 'FT218']);
  assert.deepEqual(read(['FT226', 'FT226'], 0.5).at(-1), 'FT226', 'the next one, with a similar name');
  assert.deepEqual(read(['AV350', 'AV350'], 0.4).at(-1), 'AV350');
});

test('lamps left of the name, with two small lights beside them', () => {
  const [width, height] = [120, 130];
  const at = { x: 60, y: 122, unit: 1 };
  const draw = (lamps, paint = () => null) => {
    const px = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) px.set([...(lamps.find(([cx, cy, r]) => Math.hypot(x - cx, y - cy) < r)?.[3] ?? paint(x, y) ?? [48, 48, 59]), 255], (y * width + x) * 4);
    return signalAspect(px, width, at);
  };
  const [red, yellow, green, white] = [[188, 84, 91], [255, 253, 170], [64, 224, 128], [250, 250, 250]];
  assert.equal(draw([[39, 82, 11, red]]), 'red');
  assert.equal(draw([[39, 82, 11, red], [67, 76, 7, white], [85, 96, 7, white]]), 'red', 'the small ones lit');
  assert.equal(draw([[39, 49, 11, yellow]]), 'yellow');
  assert.equal(draw([[39, 49, 11, green]]), 'green');
  assert.equal(draw([[60, 82, 10, red]]), 'red', 'in the middle as before');
  assert.equal(draw([], (x) => (x < 45 ? red : null)), null, 'something red behind it');
  assert.equal(draw([[67, 76, 7, white], [85, 96, 7, white]]), null);
});

test('finds round lit lamps right of the panel', () => {
  const [width, height] = [400, 170];
  const find = (...shapes) => {
    const px = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) px.set([...(shapes.find((s) => s.in(x, y))?.c ?? [40, 40, 50]), 255], (y * width + x) * 4);
    return findLamps(px, width, height, { x: 10, bottom: 150 }, 1);
  };
  const disc = (cx, cy, r, c) => ({ c, in: (x, y) => Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r });
  const [red, yellow] = [[193, 87, 109], [255, 253, 170]];
  assert.deepEqual(find(disc(340, 85, 11, red)), [{ x: 340, y: 96 }]);
  assert.deepEqual(find(disc(340, 40, 10, yellow), disc(340, 87, 10, yellow)), [{ x: 340, y: 97 }], 'the lower one');
  assert.deepEqual(find({ c: red, in: (x, y) => x > 330 && x < 352 && y > 70 && y < 92 }), [], 'a square button');
  assert.deepEqual(find(disc(340, 85, 28, yellow), disc(240, 85, 4, red), disc(80, 85, 11, red)), [], 'too large, too small, on the panel');
});

test('a name that lost its last digit to a bracket is not taken as it is', () => {
  const at = (text) => parseNamedSignal([word(text, 1925, 1079, 1959, 1088)], () => 'red');
  assert.deepEqual([at('LTO3]').name, at('LTO3]').letters, at('LTa31').letters, at('LTO31').name], [undefined, 'LT', 'LT', 'LT031']);
});
