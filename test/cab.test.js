import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { addTimes, CabTracker, cabDelay, parseCab } from '../shared/cab.js';
import { SignalKeys } from '../shared/signal.js';

const words = JSON.parse(readFileSync(new URL('./fixtures/cab.json', import.meta.url)));
const stops = [{ name: 'Leaton', time: 1070 }, { name: 'Kenwood Palace', time: 1081 }, { name: 'Belmond Green', time: 1090 }];

test('reads the driver’s panel', () => {
  const { box, times, anchor, distance, passing, parts, ...cab } = parseCab(words, stops);
  assert.deepEqual(cab, { station: 'Kenwood Palace', unknown: null, missing: null, platforms: { 'Kenwood Palace': '2' }, standing: false, ends: false, there: true, arrival: 1081, departure: 1082, expected: 1082, clock: 1082 });
  assert.ok(box.x0 > 90 && box.x1 < 910 && box.y0 > 290 && box.y1 < 670);
  assert.equal(parseCab(words, [stops[0]]).unknown, 'Kenwood Palace');
  assert.equal(parseCab([], stops), null);
  const noClock = parseCab(words.filter((w) => !/^18:02:/.test(w.text)), stops);
  assert.deepEqual([noClock.station, noClock.clock, noClock.expected], ['Kenwood Palace', null, 1082]);
});

test('finds the panel anywhere on the screen, not the clock in the top bar', () => {
  const screen = JSON.parse(readFileSync(new URL('./fixtures/cab-left.json', import.meta.url)));
  const line = [{ name: 'Hawley', time: 1290 }, { name: 'Fleetwood', time: 1293 }];
  const { box, times, anchor, distance, passing, parts, ...cab } = parseCab(screen, line);
  assert.deepEqual(cab, { station: 'Fleetwood', unknown: null, missing: null, platforms: { Fleetwood: '1' }, standing: false, ends: false, there: false, arrival: null, departure: 1293, expected: null, clock: 1291 });
  assert.ok(box.x0 > 340 && box.x1 < 680 && box.y0 > 960 && box.y1 < 1125, JSON.stringify(box));
  assert.ok(times.x0 < 592 && times.x1 > 658 && times.y0 < 1003 && times.y1 > 1105, JSON.stringify(times));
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

test('standing at a station: "Depart" is about this one, not the one below it', () => {
  const word = (text, x0, y0, x1, y1) => ({ text, conf: 90, x0, y0, x1, y1 });
  const line = [{ name: 'Fleetwood', time: 1239 }, { name: 'Rowton', time: 1295 }];
  const then = [word('Then', 363, 1046, 392, 1058), word('stop', 396, 1046, 420, 1058), word('at', 424, 1046, 438, 1058), word('Rowton', 363, 1064, 412, 1076), word('-', 416, 1070, 420, 1072), word('P1', 424, 1064, 437, 1076), word('21:34', 625, 1064, 658, 1076)];
  const rest = [word('Fleetwood', 363, 1002, 463, 1016), word('21:33', 615, 1002, 658, 1016), word('Platform', 363, 1022, 425, 1034), word('1', 430, 1022, 435, 1034), ...then, word('21:35:20', 593, 1090, 658, 1104)];
  const top = word('Depart', 363, 985, 410, 997);
  line[0].time = 1289; // misread from the timetable
  const { station, standing, arrival, departure, clock, platforms } = parseCab([top, ...rest], line);
  assert.deepEqual({ station, standing, arrival, departure, clock, platforms }, { station: 'Fleetwood', standing: true, arrival: null, departure: 1293, clock: 1295, platforms: { Fleetwood: '1', Rowton: '1' } });
  assert.equal(parseCab(rest, line), null, 'without its heading it is not taken for the next station');
  const pass = parseCab([word('Pass', 363, 985, 395, 997), ...rest], line);
  assert.deepEqual([pass.station, pass.passing, pass.standing, pass.departure], ['Fleetwood', true, false, 1293]);
  assert.equal(parseCab([word('Pass', 363, 985, 395, 997), ...rest], [line[1]]).station, 'Rowton', 'not on the timetable: the stop after it');
  const t = new CabTracker();
  const seen = [1, 2, 3].map(() => t.add(parseCab([top, ...rest], line), line)).at(-1);
  assert.deepEqual([seen.station, seen.departure, seen.delay], ['Fleetwood', 1293, 2]);
  const far = new CabTracker();
  assert.equal([1, 2, 3].map(() => far.add({ ...parseCab([top, ...rest], line), departure: 600 }, line)).at(-1).departure, null, 'hours away is a misreading');
});

const depart = JSON.parse(readFileSync(new URL('./fixtures/cab-depart.json', import.meta.url)));

test('reads the panel of a train standing at Mereford', () => {
  const { box, times, anchor, distance, passing, parts, ...cab } = parseCab(depart, [{ name: 'Mereford', time: 1326 }, { name: 'Langstead', time: 1330 }]);
  assert.deepEqual(cab, { station: 'Mereford', unknown: null, missing: null, platforms: { Mereford: '1', Langstead: '1' }, standing: true, ends: false, there: false, arrival: null, departure: 1328, expected: null, clock: 1327 });
});

test('other text on the screen with the same words is not the panel', () => {
  const word = (text, x0, y0, x1, y1) => ({ text, conf: 90, x0, y0, x1, y1 });
  const app = [word('Depart', 1500, 300, 1547, 312), word('Nothing', 1500, 318, 1555, 330), word('happens', 1560, 318, 1615, 330), word('Stop', 1500, 500, 1531, 512), word('at', 1535, 500, 1552, 512), word('clicked', 1500, 518, 1550, 530)];
  const cab = parseCab([...app, ...depart], [{ name: 'Mereford', time: 1328 }]);
  assert.deepEqual([cab.station, cab.standing, cab.departure], ['Mereford', true, 1328]);
});

test('a known station that the timetable lacks is offered after three readings', () => {
  const line = [{ name: 'Fairholt', time: 1325 }, { name: 'Langstead', time: 1330 }];
  const cab = parseCab(depart, line, ['Mereford', 'Beckford']);
  assert.deepEqual([cab.station, cab.unknown, cab.missing], [null, 'Mereford', { name: 'Mereford', time: 1328, arrival: null, platform: '1', pass: false }]);
  assert.equal(parseCab(depart, line).missing, null, 'an unknown name is never added');
  const t = new CabTracker();
  assert.deepEqual([cab, cab, null, cab, cab, cab].map((c) => t.missing(c)?.name), [undefined, undefined, undefined, 'Mereford', 'Mereford', 'Mereford']);
  const read = (time) => t.missing({ ...cab, unknown: 'Rowton', missing: { ...cab.missing, name: 'Rowton', time } })?.time;
  assert.deepEqual([1329, 1328, 1328, 1328, 1329].map(read), [undefined, undefined, undefined, 1328, undefined], 'one misread time is outvoted');
  assert.equal(parseCab(depart, [{ name: 'Thornfield Main Line', time: 1300 }], ['Thornfield Mainline', 'Mereford']).missing.name, 'Mereford');
});

const terminate = JSON.parse(readFileSync(new URL('./fixtures/cab-terminate.json', import.meta.url)));

test('reads "Terminate at" for the last station', () => {
  const line = [{ name: 'Belmond Green', time: 1395 }, { name: 'Leaton', time: 1400 }];
  const { box, times, anchor, distance, passing, parts, ...cab } = parseCab(terminate, line);
  assert.deepEqual(cab, { station: 'Leaton', unknown: null, missing: null, platforms: { Leaton: '6' }, standing: false, ends: true, there: true, arrival: null, departure: 1401, expected: null, clock: 1401 });
  const t = new CabTracker();
  const late = { ...cab, clock: 1406 };
  assert.deepEqual([1, 2, 3].map(() => t.add(late, line)).at(-1), { station: 'Leaton', delay: 0, standing: false, there: true, platforms: { Leaton: '6' }, arrival: null, departure: 1401, clock: 1406 }, 'waiting at the end is no delay');
  const expected = new CabTracker();
  assert.equal([1, 2].map(() => expected.add({ ...cab, clock: 1395, expected: 1404 }, line)).at(-1).delay, 3);
  assert.deepEqual(parseCab(terminate, [line[0]], ['Leaton']).missing, { name: 'Leaton', time: 1401, arrival: null, platform: '6', pass: false });
});

test('reads "Then terminate at" below the next stop or departure', () => {
  const word = (text, x0, y0, x1, y1) => ({ text, conf: 90, x0, y0, x1, y1 });
  const panel = (...top) => [...top, word('Rowton', 363, 1002, 443, 1016), word('21:33', 615, 1002, 658, 1016), word('Platform', 363, 1022, 425, 1034), word('1', 430, 1022, 435, 1034),
    word('Then', 363, 1046, 392, 1058), word('terminate', 396, 1046, 456, 1058), word('at', 460, 1046, 474, 1058), word('Fleetwood', 363, 1064, 432, 1076), word('-', 436, 1070, 440, 1072), word('P4', 444, 1064, 457, 1076), word('21:36', 625, 1064, 658, 1076), word('21:32:20', 593, 1090, 658, 1104)];
  const line = [{ name: 'Rowton', time: 1293 }, { name: 'Fleetwood', time: 1296 }];
  for (const [top, standing] of [[[word('Depart', 363, 985, 410, 997)], true], [[word('Stop', 363, 985, 392, 997), word('at', 396, 985, 410, 997)], false]]) {
    const cab = parseCab(panel(...top), line);
    assert.deepEqual([cab.station, cab.standing, cab.ends, cab.platforms], ['Rowton', standing, false, { Rowton: '1', Fleetwood: '4' }]);
    assert.deepEqual(parseCab(panel(...top), [line[0]], ['Fleetwood']).missing, { name: 'Fleetwood', time: 1296, arrival: null, platform: '4', pass: false });
  }
  assert.equal(parseCab(panel(), line), null, 'without its heading the next station is not known');
});

test('a late arrival stays late when "Expt." goes away at the platform', () => {
  const line = [{ name: 'Belmond Green', time: 1395 }, { name: 'Leaton', time: 1401 }];
  const { box, times, anchor, distance, passing, parts, ...cab } = parseCab(terminate, line);
  const t = new CabTracker();
  const on = { ...cab, there: false, expected: 1403, clock: 1400 };
  assert.equal([1, 2].map(() => t.add(on, line)).at(-1).delay, 2);
  assert.equal([1, 2, 3, 4, 5, 6].map(() => t.add({ ...cab, clock: 1403 }, line)).at(-1).delay, 2);
});

test('delay from the panel', () => {
  assert.equal(cabDelay({ expected: 1082, clock: 1078 }, 1081), 1);
  assert.equal(cabDelay({ expected: 1342, clock: 1336 }, 1342, 1341), 1, '"Expt." is about the arrival');
  assert.equal(cabDelay({ expected: 1342, clock: 1336, standing: true }, 1342, 1341), 0);
  assert.equal(cabDelay({ expected: null, clock: 1078 }, 1081), 0);
  assert.equal(cabDelay({ expected: null, clock: 1085 }, 1081), 4);
  assert.equal(cabDelay({ expected: null, clock: 1085 }, 1081, null, true), 0);
  assert.equal(cabDelay({ expected: 2, clock: 1439 }, 1439), 3);
});

const expt = JSON.parse(readFileSync(new URL('./fixtures/cab-expected.json', import.meta.url)));

test('a red "Expt." sets the delay, even when a look misses it', () => {
  const line = [{ name: 'Leaton', time: 1342 }, { name: 'Rowton', time: 1350 }];
  const first = parseCab(expt.words, line);
  assert.equal(first.arrival, null, 'the wide look misses it');
  const cab = addTimes(first, expt.words, expt.closer, line);
  assert.deepEqual([cab.arrival, cab.expected, cab.departure, cab.clock, cab.platforms.Leaton], [1341, 1342, 1342, 1336, '7']);
  const t = new CabTracker();
  const none = { ...cab, expected: null };
  assert.deepEqual([cab, cab, none, none, cab, none, none, none, none, none].map((c) => t.add(c, line)?.delay), [undefined, 1, 1, 1, 1, 1, 1, undefined, undefined, 0]);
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
  const { delay, departure } = t.add(cab, stops);
  assert.deepEqual([delay, departure], [1, 1082]);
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

test('the delay at a station the train passes', () => {
  const word = (text, x0, y0, x1, y1) => ({ text, conf: 90, x0, y0, x1, y1 });
  const line = [{ name: 'Fortis Green', time: 1333 }, { name: 'Henley Park', time: 1334, pass: true }, { name: 'Leaton', time: 1340 }];
  const panel = (expected, clock, then = ['stop', 'at']) => [word('Pass', 363, 985, 395, 997), word('Henley', 363, 1002, 420, 1016), word('Park', 425, 1002, 463, 1016), word('22:14', 615, 1002, 658, 1016), word('Platform', 363, 1022, 425, 1034), word('2', 430, 1022, 435, 1034),
    ...(expected ? [word('Expt.', 580, 1022, 612, 1034), word(expected, 616, 1022, 658, 1034)] : []),
    word('Then', 363, 1046, 392, 1058), ...then.map((t, i) => word(t, 396 + i * 28, 1046, 420 + i * 28, 1058)), word('Leaton', 363, 1064, 412, 1076), word('22:20', 625, 1064, 658, 1076), word(clock, 593, 1090, 658, 1104)];
  const read = (...args) => { const t = new CabTracker(); const cab = parseCab(panel(...args), line); return [1, 2, 3].map(() => t.add(cab, line)).at(-1); };
  const late = read('22:16', '22:12:10');
  assert.deepEqual([late.station, late.delay, late.departure, late.platforms['Henley Park']], ['Henley Park', 2, 1334, '2']);
  assert.equal(read(null, '22:12:10').delay, 0);
  assert.equal(read(null, '22:17:10').delay, 3, 'its time is over and it is not passed yet');
  assert.equal(read('22:16', '22:12:10', ['pass']).delay, 2, 'another one to pass after it');
  assert.deepEqual(parseCab(panel('22:16', '22:12:10'), [line[0], line[2]], ['Henley Park']).missing, { name: 'Henley Park', time: 1334, arrival: null, platform: '2', pass: true });
});

test('"Terminate at" with "Expt." and its fraction of a minute', () => {
  const word = (text, x0, y0, x1, y1) => ({ text, conf: 90, x0, y0, x1, y1 });
  const line = [{ name: 'Rowton', time: 905 }, { name: 'Leaton', time: 916 }];
  const panel = (time, expected) => [word('Terminate', 363, 985, 432, 995), word('at', 436, 985, 450, 995), word('Leaton', 363, 1002, 420, 1016), ...time, word('Platform', 363, 1022, 425, 1034), word('6', 430, 1022, 435, 1034),
    ...expected, word('in', 363, 1090, 374, 1102), word('1.07', 378, 1090, 404, 1102), word('miles', 408, 1090, 440, 1102), word('15:15:04', 593, 1090, 658, 1104)];
  const at = [word('15:16', 615, 1002, 658, 1016)];
  const half = [word('15:16', 595, 1002, 638, 1016), word('%', 643, 1002, 658, 1016)];
  const expt = (...rest) => [word('Expt.', 560, 1022, 592, 1034), ...rest.map((t, i) => word(t, 596 + i * 45, 1022, 636 + i * 24, 1034))];
  const read = (...looks) => { const t = new CabTracker(); return looks.map(([a, b]) => t.add(parseCab(panel(a, b), line), line)).at(-1)?.delay; };
  const always = (...look) => read(look, look, look);
  assert.equal(always(at, expt('15:17', '¥%')), 2, '15:17 ¾');
  assert.equal(always(at, expt('15:1734')), 2);
  assert.equal(always(at, expt('15:17')), 1);
  assert.equal(always(at, expt('15:16', '%')), 1, 'less than a minute is not on time');
  assert.equal(always(half, expt('15:17')), 1);
  assert.equal(always(half, expt('15:17', '%')), 1);
  assert.equal(always(at, []), 0);
  const [seen, lost] = [[at, expt('15:17', '%')], [at, expt('15:17')]];
  assert.equal(read(seen, seen, lost, lost), 2, 'missed for a moment');
  assert.equal(read(seen, seen, lost, lost, lost, lost), 1);
});
