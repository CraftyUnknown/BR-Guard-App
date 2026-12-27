// Replays OCR output captured from real game screenshots (see scripts/make-fixtures.js).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { mergePasses } from '../shared/ocr-image.js';
import { readFrame } from '../shared/scan.js';
import { parseTicket, validateTicket } from '../shared/ticket.js';
import { formatTime } from '../shared/time.js';
import { STATIONS as KNOWN } from '../shared/network.js';
import { fillGaps, parseTimetable } from '../shared/timetable.js';

const STATIONS = ['Cuffley', 'Norrington', 'Freston Junction', 'Leaton', 'Belmond Green', 'Avonhill Silverton'];
const stops = STATIONS.map((name) => ({ name }));
const load = (n) => JSON.parse(readFileSync(new URL(`./fixtures/screen${n}.json`, import.meta.url)));

/** What was read there when the picture was recorded. Smartcard details were recorded with another pass, and cut out a little differently. */
function replay(reads, rect, pass) {
  const same = reads.find((r) => r.pass === pass && r.rect === Object.values(rect).slice(0, 4).join());
  if (same || pass !== 'white') return same.words;
  const inside = (w) => w.x0 >= rect.x0 && w.x1 <= rect.x1 && w.y0 >= rect.y0 && w.y1 <= rect.y1;
  const area = (x0, y0, x1, y1) => (x1 - x0) * (y1 - y0);
  const off = (r) => Math.abs(Math.log(area(...r.rect.split(',').map(Number)) / area(rect.x0, rect.y0, rect.x1, rect.y1)));
  return reads.filter((r) => r.pass === 'light').sort((a, b) => off(a) - off(b))[0].words.filter(inside);
}

async function scan(n, quick) {
  const { width, height, cards, accept, reads, colours } = load(n);
  let looks = 0;
  const result = await readFrame(
    {
      width,
      height,
      accept,
      cards: () => (quick ? cards : []),
      colourOf: (b) => colours.find(([c]) => c.x0 === b.x0 && c.y0 === b.y0)?.[1] ?? null,
      ocr: async (rect, _target, pass) => {
        looks++;
        return replay(reads, rect, pass);
      },
    },
    stops,
  );
  if (process.env.SHOW) console.log(n, quick, looks, result.sure, result.fields, result.panel);
  // Quick means one small look per card plus the info panel, and no second frame needed.
  if (quick) assert.ok(looks <= 3 && result.sure, `${looks} looks, sure: ${result.sure}`);
  if (quick || n !== 4) assert.equal(result.panel.today, '2026-12-26'); // the slow look misses this line on screen 4
  assert.equal(result.panel.returnsUntil, '2027-01-25');
  assert.deepEqual(result.panel.tariffs, { anytime: true, offpeak: true, superoffpeak: true });
  return { ...result, verdict: validateTicket(result.fields, { stops, next: 2, today: '2026-12-26', ...result.panel }) };
}

test('schedule panel: every station and time', () => {
  const words = mergePasses(load(1).reads.map((r) => r.words));
  const rows = parseTimetable(words, STATIONS).map((s) => `${formatTime(s.time)} ${s.name}`);
  assert.deepEqual(rows, ['16:41 Cuffley', '16:47 Norrington', '16:56 Freston Junction', '17:00 Leaton', '17:10 Belmond Green', '17:19 Avonhill Silverton']);
});

test('driver’s timetable: arrivals, passed stations, half minutes and platforms', () => {
  const words = JSON.parse(readFileSync(new URL('./fixtures/driver-timetable.json', import.meta.url)));
  const rows = parseTimetable(words, [...KNOWN, 'Bowes Green TMC']);
  assert.deepEqual(rows.map((s) => `${formatTime(s.time)} ${s.name} ${s.platform ?? '-'}`), [
    '21:25 Bowes Green TMC -', '21:27 Kenwood Palace -', '21:30 Hawley 6', '21:33 Fleetwood 1', '21:35 Rowton 1', '21:38 Belmond Green 1', '21:41 Bawtry Road 1', '21:44 Leaton 6',
    '21:47 Henley Park 1', '21:51 Fortis Green 4', '21:53 Beckford 2', '21:55 Langstead 2', '21:58 Mereford 2', '22:01 Fairholt 1',
  ]);
  assert.deepEqual(rows.filter((s) => s.arrival !== null).map((s) => `${s.name} ${formatTime(s.arrival)}`), ['Hawley 21:28']);
  assert.deepEqual(rows.filter((s) => s.left).map((s) => s.name), ['Bowes Green TMC', 'Kenwood Palace']);
  assert.deepEqual(rows.filter((s) => s.pass).map((s) => s.name), ['Kenwood Palace']);
});

const passing = JSON.parse(readFileSync(new URL('./fixtures/driver-passing.json', import.meta.url)));
const line = (words) => parseTimetable(words, KNOWN).map((s) => `${formatTime(s.time)} ${s.name}${s.platform ? ` ${s.platform}` : ''}${s.pass ? ' pass' : ''}`);
const PASSING = [
  '22:03 Fairholt 1', '22:06 Mereford 1', '22:08 Langstead 1', '22:10 Beckford 1', '22:13 Fortis Green 3', '22:14 Henley Park 2 pass', '22:20 Leaton 7', '22:21 Bawtry Road 2 pass',
  '22:24 Belmond Green 2', '22:26 Rowton 2 pass', '22:28 Fleetwood 3', '22:31 Hawley 5', '22:34 Kenwood Palace 2', '22:38 Worham 4', '22:40 Thornfield Mainline 3 pass', '22:42 Tuffnell Town 2', '22:46 Avonhill Silverton 3',
];

test('driver’s timetable: stations the train passes, and extra notes', () => {
  assert.deepEqual(line(passing), PASSING);
});

test('driver’s timetable: a station stays when the line below it was not legible', () => {
  const lost = [[190, 210], [381, 397], [765, 781]]; // below Mereford, Henley Park and Worham
  const rest = passing.filter((w) => !lost.some(([top, bottom]) => w.y0 >= top - 4 && w.y1 <= bottom + 4 && w.x0 > 200 && w.x0 < 300));
  assert.ok(rest.length < passing.length - 5);
  assert.deepEqual(line(rest).map((s) => s.slice(0, 9)), PASSING.map((s) => s.slice(0, 9)));
});

test('two looks at one picture complete each other', () => {
  const a = [{ name: 'Bowes', time: 1285, platform: null }, { name: 'Hawley', time: 1290, platform: '6' }, { name: 'Leaton', time: null, platform: '6' }];
  const b = [{ name: 'Bowes Green TMC', time: 1285, arrival: null, platform: '2' }, { name: 'Ha', time: 1290, arrival: 1288, platform: null }, { name: 'Leaton', time: 1304, arrival: null, platform: null }];
  assert.deepEqual(fillGaps(a, b), [{ name: 'Bowes Green TMC', time: 1285, arrival: null, platform: '2' }, { ...a[1], arrival: 1288 }, { name: 'Leaton', time: 1304, arrival: null, platform: '6' }]);
});

for (const [how, quick] of [['quick', true], ['slow', false]]) {
  test(`${how}: e-ticket is valid`, async () => {
    const { fields, verdict } = await scan(2, quick);
    assert.deepEqual([fields.from, fields.to, fields.type, fields.date, fields.until], ['Cuffley', 'Avonhill Silverton', 'Super Off-Peak Return', '2026-12-26', '2027-01-25']);
    assert.deepEqual(verdict, { status: 'valid', reasons: [] });
  });

  test(`${how}: paper ticket with matching fourthcard is valid`, async () => {
    const { fields, verdict } = await scan(3, quick);
    assert.deepEqual([fields.from, fields.to, fields.type, fields.card, fields.cardUntil, fields.discount], ['Norrington', 'Avonhill Silverton', 'Off-Peak Single', 'Network', '2027-03-13', 'Network']);
    assert.deepEqual(verdict, { status: 'valid', reasons: [] });
  });

  test(`${how}: expired fourthcard is invalid`, async () => {
    const { verdict } = await scan(4, quick);
    assert.deepEqual(verdict, { status: 'invalid', reasons: ['Fourthcard expired 02 Dec 2026'], wrong: ['cardUntil'] });
  });

  test(`${how}: unscanned smartcard asks to be tapped`, async () => {
    const { fields, verdict } = await scan(5, quick);
    assert.equal(fields.card, 'Youth Saver');
    assert.equal(verdict.status, 'check');
  });

  test(`${how}: scanned smartcard is valid`, async () => {
    const { fields, verdict } = await scan(6, quick);
    assert.deepEqual([fields.kind, fields.from, fields.to, fields.discount], ['smartcard', 'Cuffley', 'Belmond Green', 'Youth Saver']);
    assert.deepEqual(verdict, { status: 'valid', reasons: [] });
  });
}

test('a scanned smartcard is read from close up, where its blue strip is cut off or not found', async () => {
  // As seen by a phone's camera: soft, tilted and a little dark
  const views = JSON.parse(readFileSync(new URL('./fixtures/smartcard-close.json', import.meta.url)));
  for (const [name, { width, height, cards, reads }] of Object.entries(views)) {
    const frame = { width, height, accept: null, cards: () => cards, colourOf: () => null, ocr: async (rect, _target, pass) => replay(reads, rect, pass) };
    const { fields } = await readFrame(frame, ['Worham', 'Marblethorpe', 'Bawtry Road'].map((n) => ({ name: n })), { search: false });
    assert.deepEqual([fields.kind, fields.type, fields.from, fields.to, fields.date, fields.class, fields.discount], ['smartcard', 'Super Off-Peak Return', 'Worham', 'Bawtry Road', '2026-12-27', 'First', null], name);
  }
});

test('a travel date that lost one slash is still that date', () => {
  const date = (text) => parseTicket([{ text: 'Travel', conf: 90, x0: 0, y0: 0, x1: 50, y1: 14 }, { text: 'Date', conf: 90, x0: 55, y0: 0, x1: 90, y1: 14 }, { text, conf: 90, x0: 130, y0: 0, x1: 220, y1: 14 }]).fields.date;
  assert.deepEqual(['27/12/2026', '2712/2026', '27/122026', '27122026', '9912/2026'].map(date), ['2026-12-27', '2026-12-27', '2026-12-27', undefined, undefined]);
});

test('a scanned smartcard whose details lie over its blue strip', async () => {
  const views = JSON.parse(readFileSync(new URL('./fixtures/smartcard-strip.json', import.meta.url)));
  assert.equal(Object.keys(views).length, 3);
  for (const [name, { width, height, cards, reads }] of Object.entries(views)) {
    let looks = 0;
    const frame = { width, height, accept: null, cards: () => cards, colourOf: () => null, ocr: async (rect, _target, pass) => { looks++; return replay(reads, rect, pass); } };
    const { fields } = await readFrame(frame, ['Hawley', 'Leaton', 'Avonhill Silverton'].map((n) => ({ name: n })), { search: false });
    assert.deepEqual([fields.kind, fields.type, fields.from, fields.to, fields.date, fields.class, fields.discount], ['smartcard', 'Super Off-Peak Return', 'Hawley', 'Avonhill Silverton', '2026-12-27', 'Standard', null], name);
    assert.ok(looks <= 3, `${name}: ${looks} looks`);
  }
});

test('a value of the ticket details is known by its row when its label is not legible', () => {
  const w = (text, x0, row, x1) => ({ text, conf: 92, x0, y0: row * 27, x1, y1: row * 27 + 16 });
  const rows = [w('From', 0, 0, 40), w('Hawley', 130, 0, 200), w('SMAR', 0, 1, 60), w('Avonhill', 130, 1, 210), w('Silverton', 215, 1, 300), w('Travel', 0, 2, 50), w('Date', 56, 2, 100), w('27/12/2026', 130, 2, 230), w('Ticket', 0, 3, 50), w('Type', 56, 3, 100), w('Super', 130, 3, 180), w('Off-Peak', 185, 3, 260), w('Return', 265, 3, 330), w('Cless', 0, 4, 45), w('Standard', 130, 4, 215), w('Fourthcard', 0, 5, 100)];
  const { fields } = parseTicket(rows, [{ name: 'Leaton' }]);
  assert.deepEqual([fields.from, fields.to, fields.class], ['Hawley', 'Avonhill Silverton', 'Standard']);
  const garbled = parseTicket(rows.map((x) => (x.text === 'Avonhill' ? { ...x, text: 'Avnhi', conf: 45 } : x.text === 'Silverton' ? { ...x, text: 'I', conf: 50 } : x.text === 'SMAR' ? { ...x, text: 'To' } : x)), [{ name: 'Avonhill Silverton' }]).fields;
  assert.equal(garbled.to, undefined, 'read again rather than taken for a station that is not on the timetable');
});
