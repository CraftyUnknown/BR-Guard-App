import { bestMatch, letters, similarity, toSegments } from './text.js';
import { arrivalBefore, parseTime } from './time.js';

export const SERVICE_TYPES = ['Regional', 'Semifast', 'Commuter', 'Intercity', 'Shuttle'];

const TIME = /(?<![\d:])(\d{1,2}[:.]\d{2})(?![\d:]|[.]\d)/;
const NOT_A_STATION = /^(terminate|schedule|cancel|sit)$|train$/i;

const cleanName = (text) =>
  text
    .replace(TIME, ' ')
    .replace(/[^A-Za-z'&\- ]/g, ' ')
    .split(/\s+/)
    // The dots of the route line are read as stray one or two letter "words" before the name.
    .filter((w, i) => w && !(i === 0 && w.length <= 2 && !/^st$/i.test(w)))
    .join(' ')
    .replace(/^[-' ]+|[-' ]+$/g, '')
    .replace(/^[a-z](?=[A-Z])/, '');

// What the driver's timetable writes below each station: "Stop - P1", "Departed on time", "Passed 1¼ E"
const STATUS = /^\W{0,2}(stop(?!\s+at\b)|stopped|depart|departed|pass|passed|terminate|terminated)\b/i;
// The dash is thin and sometimes lost.
const PLATFORM = /(?:[-–—]|\b(?:[Ss]top|[Pp]ass|[Dd]epart|[Tt]erminate))\s*P\s?([0-9OIl|]{1,2}[A-Z]?)(?![A-Za-z0-9])/;
const middle = (list) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)];

/**
 * Reads the timetable on the driver's screen, where every station has a line below it saying what
 * the train does there. Returns stops like parseTimetable, or null when it is another picture.
 */
function parseDriverTimetable(segments, knownStations) {
  const lines = segments.flatMap((s) => {
    const kind = STATUS.exec(s.text)?.[1].toLowerCase();
    return kind ? [{ ...s, kind }] : [];
  });
  if (lines.filter((l) => !l.kind.startsWith('terminate')).length < 2) return null;
  const h = middle(lines.map((l) => l.h));
  const x = middle(lines.map((l) => l.x0));
  const status = lines.filter((l) => Math.abs(l.x0 - x) < h * 1.5);

  const rows = status.map((l) => {
    const above = (from, to) => (s) => l.cy - s.cy > h * from && l.cy - s.cy < h * to;
    const nearest = (list) => list.sort((a, b) => b.cy - a.cy)[0];
    const time = nearest(
      segments
        .filter((s) => s.x0 > x + h * 6 && above(-0.3, 1.8)(s))
        .map((s) => ({ ...s, time: parseTime(TIME.exec(s.text)?.[1]) }))
        .filter((s) => s.time !== null),
    );
    const name = nearest(
      segments
        .filter((s) => !STATUS.test(s.text) && s.x0 < x + h * 3 && s.x1 > x && above(0.6, 2.2)(s))
        .map((s) => ({ ...s, name: cleanName(s.text) }))
        .filter((s) => letters(s.name).length >= 3),
    );
    const platform = PLATFORM.exec(l.text)?.[1].replace(/[Il|]/g, '1').replace(/O/g, '0') ?? null;
    return { kind: l.kind, name: name ? (bestMatch(name.name, knownStations, 0.8) ?? name.name) : null, time: time?.time ?? null, platform, box: name ?? time ?? l, timeX: time?.x1, y: l.cy };
  });
  const read = rows.filter((r) => r.name && r.time !== null);
  if (read.length < 2) return null;

  // A station whose lower line was not legible still has its name and its time in their columns.
  const gap = middle(status.map((l, i) => l.cy - rows[i].box.cy));
  const right = middle(read.map((r) => r.timeX));
  const left = middle(read.map((r) => r.box.x0));
  for (const s of segments) {
    const at = parseTime(TIME.exec(s.text)?.[1]);
    if (at === null || Math.abs(s.x1 - right) > h * 3 || rows.some((r) => r.time === at && Math.abs(r.y - s.cy) < h * 2)) continue;
    const name = segments
      .filter((n) => !STATUS.test(n.text) && Math.abs(n.x0 - left) < h * 1.5 && Math.abs(n.cy - s.cy) < h * 1.1)
      .map((n) => ({ ...n, name: cleanName(n.text) }))
      .find((n) => letters(n.name).length >= 3 && !rows.some((r) => Math.abs(r.box.cy - n.cy) < h * 0.7));
    if (name) rows.push({ kind: 'unknown', name: bestMatch(name.name, knownStations, 0.8) ?? name.name, time: at, platform: null, box: name, y: name.cy + gap });
  }
  rows.sort((a, b) => a.y - b.y);

  const stops = [];
  for (const row of rows) {
    // A longer stop has one line for the arrival and one for the departure. The arrival's name is
    // crossed out and may be unreadable.
    const arrival = stops.at(-1);
    if (arrival && (/^stop/.test(arrival.kind) || (arrival.kind === 'unknown' && arrival.name === row.name)) && /^depart/.test(row.kind) && (!arrival.name || !row.name || similarity(arrival.name, row.name) > 0.6)) {
      stops[stops.length - 1] = { ...row, name: row.name ?? arrival.name, time: row.time ?? arrival.time, arrival: arrivalBefore(arrival.time, row.time), platform: row.platform ?? arrival.platform };
    } else stops.push(row);
  }
  return stops
    .filter((s) => s.name || s.time !== null)
    .map(({ kind, name, time, arrival = null, platform, box }) => ({
      name: name ?? '',
      time,
      arrival,
      platform,
      pass: kind.startsWith('pass'),
      left: kind === 'departed' || kind === 'passed',
      box: { x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1 },
    }));
}

/**
 * Reads the in-game Schedule panel or the timetable on the driver's screen. Returns stops top to
 * bottom as { name, time, box }, where time is minutes or null when it could not be read. From the
 * driver's screen they also have a platform and an arrival time (or null) and `left`, true once
 * the train has departed, and `pass`, true where it does not stop.
 */
export function parseTimetable(words, knownStations = []) {
  const segments = toSegments(words);
  const driver = parseDriverTimetable(segments, knownStations);
  if (driver) return driver;
  const times = [];
  const names = [];
  for (const s of segments) {
    const m = TIME.exec(s.text);
    const time = m ? parseTime(m[1]) : null;
    const name = cleanName(s.text);
    const isName = letters(name).length >= 3 && !NOT_A_STATION.test(name);
    if (time !== null) times.push({ ...s, time, own: isName ? name : null });
    else if (isName) names.push({ ...s, name });
  }

  const rows = [];
  const used = new Set();
  for (const t of times) {
    if (t.own) {
      rows.push({ name: t.own, time: t.time, box: t, nameX: null });
      continue;
    }
    // The final stop sits slightly above its time because "Terminate" is written below it.
    const candidates = names
      .filter((n) => !used.has(n) && n.x1 <= t.x0 + t.h && t.x0 - n.x1 < t.h * 22)
      .filter((n) => Math.abs(n.cy - t.cy) < t.h * 1.1)
      .sort((a, b) => Math.abs(a.cy - t.cy) - Math.abs(b.cy - t.cy));
    if (!candidates.length) continue;
    used.add(candidates[0]);
    rows.push({ name: candidates[0].name, time: t.time, box: candidates[0], nameX: candidates[0].x0, timeX: t.x1 });
  }

  // Keep the column most rows agree on: this drops stray matches elsewhere on the screen.
  const paired = rows.filter((r) => r.nameX !== null);
  if (paired.length >= 2) {
    const near = (a, b) => Math.abs(a.timeX - b.timeX) < b.box.h * 1.5;
    const anchor = paired.map((r) => [paired.filter((o) => near(o, r)).length, r]).sort((a, b) => b[0] - a[0])[0][1];
    const column = paired.filter((r) => near(r, anchor));
    const x = column.map((r) => r.nameX).sort((a, b) => a - b)[Math.floor(column.length / 2)];
    const h = anchor.box.h;
    const top = Math.min(...column.map((r) => r.box.y0));
    const bottom = Math.max(...column.map((r) => r.box.y1));
    const spacing = column.length > 1 ? (bottom - top) / (column.length - 1) : h * 3;
    // Station names whose time was missed still belong in the list, with the time left blank.
    const orphans = names
      .filter((n) => !used.has(n) && Math.abs(n.x0 - x) < h * 0.8)
      .filter((n) => n.cy > top - spacing * 1.3 && n.cy < bottom + spacing * 1.3)
      .filter((n) => column.every((r) => Math.abs(r.box.cy - n.cy) > spacing * 0.5))
      .map((n) => ({ name: n.name, time: null, box: n }));
    rows.length = 0;
    rows.push(...column, ...orphans);
  }

  return rows
    .sort((a, b) => a.box.y0 - b.box.y0)
    .map(({ name, time, box }) => ({
      name: bestMatch(name, knownStations, 0.8) ?? name,
      time,
      box: { x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1 },
    }));
}

/** Fills gaps in one reading of a picture from another reading of the same picture. */
export function fillGaps(rows, others) {
  return rows.map((row) => {
    const same = others.find((o) => (row.time === null ? o.name === row.name : o.time === row.time));
    if (!same) return row;
    // Part of a crossed-out name is often lost, so the longer of two matching readings is better.
    const longer = letters(same.name).startsWith(letters(row.name)) && same.name.length > row.name.length;
    return { ...row, name: longer ? same.name : row.name, time: row.time ?? same.time, arrival: row.arrival ?? same.arrival, platform: row.platform ?? same.platform, ...('pass' in row && { pass: row.pass || same.pass === true, left: row.left || same.left === true }) };
  });
}

/** Adds stops from a further photo (long schedules scroll) without duplicating known ones. */
export function mergeStops(current, extra) {
  const merged = current.map((s) => ({ ...s }));
  for (const stop of extra) {
    // Similar names only count as the same stop when their times do not disagree.
    const sameTime = merged.filter((s) => s.time === null || stop.time === null || s.time === stop.time);
    const name = bestMatch(stop.name, sameTime.map((s) => s.name), 0.8);
    const existing = merged.find((s) => s.name === stop.name) ?? sameTime.find((s) => s.name === name);
    if (!existing) merged.push({ ...stop });
    else {
      existing.time ??= stop.time;
      if (stop.platform) existing.platform = stop.platform;
      if (Number.isInteger(stop.arrival)) existing.arrival = stop.arrival;
    }
  }
  if (merged.some((s) => s.time === null)) return merged;
  // Sort by time, treating a gap of more than half a day as running past midnight.
  const first = current.length ? current[0].time : (merged[0]?.time ?? 0);
  const key = (t) => ((t - first + 720 + 1440) % 1440) - 720;
  return merged.sort((a, b) => key(a.time) - key(b.time));
}
