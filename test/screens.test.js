// Replays OCR output captured from real game screenshots (see scripts/make-fixtures.js).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { mergePasses } from '../shared/ocr-image.js';
import { readFrame } from '../shared/scan.js';
import { validateTicket } from '../shared/ticket.js';
import { formatTime } from '../shared/time.js';
import { parseTimetable } from '../shared/timetable.js';

const STATIONS = ['Cuffley', 'Norrington', 'Freston Junction', 'Leaton', 'Belmond Green', 'Avonhill Silverton'];
const stops = STATIONS.map((name) => ({ name }));
const load = (n) => JSON.parse(readFileSync(new URL(`./fixtures/screen${n}.json`, import.meta.url)));

async function scan(n) {
  const { width, height, reads, colours } = load(n);
  const result = await readFrame(
    {
      width,
      height,
      colourOf: (b) => colours.find(([c]) => c.x0 === b.x0 && c.y0 === b.y0)?.[1] ?? null,
      ocr: async (rect, _target, pass) =>
        reads.find((r) => r.pass === pass && r.look === (rect.x1 - rect.x0 === width ? 'full' : 'zoom'))?.words ?? [],
    },
    stops,
  );
  if (process.env.SHOW) console.log(n, result.fields, result.panel, result.region);
  if (n !== 4) assert.equal(result.panel.today, '2026-12-26'); // OCR misses this line on screen 4
  assert.equal(result.panel.returnsUntil, '2027-01-25');
  assert.deepEqual(result.panel.tariffs, { anytime: true, offpeak: true, superoffpeak: true });
  return { ...result, verdict: validateTicket(result.fields, { stops, next: 2, today: '2026-12-26', ...result.panel }) };
}

test('schedule panel: every station and time', () => {
  const words = mergePasses(load(1).reads.map((r) => r.words));
  const rows = parseTimetable(words, STATIONS).map((s) => `${formatTime(s.time)} ${s.name}`);
  assert.deepEqual(rows, ['16:41 Cuffley', '16:47 Norrington', '16:56 Freston Junction', '17:00 Leaton', '17:10 Belmond Green', '17:19 Avonhill Silverton']);
});

test('e-ticket is valid', async () => {
  const { fields, verdict } = await scan(2);
  assert.deepEqual([fields.from, fields.to, fields.type, fields.date, fields.until], ['Cuffley', 'Avonhill Silverton', 'Super Off-Peak Return', '2026-12-26', '2027-01-25']);
  assert.deepEqual(verdict, { status: 'valid', reasons: [] });
});

test('paper ticket with matching fourthcard is valid', async () => {
  const { fields, verdict } = await scan(3);
  assert.deepEqual([fields.from, fields.to, fields.type, fields.card, fields.cardUntil, fields.discount], ['Norrington', 'Avonhill Silverton', 'Off-Peak Single', 'Network', '2027-03-13', 'Network']);
  assert.deepEqual(verdict, { status: 'valid', reasons: [] });
});

test('expired fourthcard is invalid', async () => {
  const { verdict } = await scan(4);
  assert.deepEqual(verdict, { status: 'invalid', reasons: ['Fourthcard expired 02 Dec 2026'], wrong: ['cardUntil'] });
});

test('unscanned smartcard asks to be tapped', async () => {
  const { fields, verdict } = await scan(5);
  assert.equal(fields.card, 'Youth Saver');
  assert.equal(verdict.status, 'check');
});

test('scanned smartcard is valid', async () => {
  const { fields, verdict } = await scan(6);
  assert.deepEqual([fields.kind, fields.from, fields.to, fields.discount], ['smartcard', 'Cuffley', 'Belmond Green', 'Youth Saver']);
  assert.deepEqual(verdict, { status: 'valid', reasons: [] });
});
