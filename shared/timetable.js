import { bestMatch, letters, toSegments } from './text.js';
import { parseTime } from './time.js';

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

/**
 * Reads the in-game Schedule panel. Returns stops top to bottom as
 * { name, time, box }, where time is minutes or null when it could not be read.
 */
export function parseTimetable(words, knownStations = []) {
  const segments = toSegments(words);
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

/** Adds stops from a further photo (long schedules scroll) without duplicating known ones. */
export function mergeStops(current, extra) {
  const merged = current.map((s) => ({ ...s }));
  for (const stop of extra) {
    // Similar names only count as the same stop when their times do not disagree.
    const sameTime = merged.filter((s) => s.time === null || stop.time === null || s.time === stop.time);
    const name = bestMatch(stop.name, sameTime.map((s) => s.name), 0.8);
    const existing = merged.find((s) => s.name === stop.name) ?? sameTime.find((s) => s.name === name);
    if (!existing) merged.push({ ...stop });
    else if (existing.time === null) existing.time = stop.time;
  }
  if (merged.some((s) => s.time === null)) return merged;
  // Sort by time, treating a gap of more than half a day as running past midnight.
  const first = current.length ? current[0].time : (merged[0]?.time ?? 0);
  const key = (t) => ((t - first + 720 + 1440) % 1440) - 720;
  return merged.sort((a, b) => key(a.time) - key(b.time));
}
