import { DEPOTS, findStation, route, STATIONS } from './network.js';
import { distance, letters, similarity } from './text.js';

const OFFICIAL = [...STATIONS, ...DEPOTS];

/** Official names, and names people confirmed that are not just an official one misspelt. */
export const knownNames = (confirmed = []) => [...OFFICIAL, ...new Set(confirmed.filter((n) => !OFFICIAL.includes(n) && !OFFICIAL.some((o) => similarity(n, o) >= 0.75)))];

/** What readers mix up becomes the same letter. */
const fold = (text) =>
  String(text).toLowerCase().replace(/[1|!]/g, 'l').replace(/0/g, 'o').replace(/5/g, 's').replace(/8/g, 'b').replace(/[^a-z]/g, '')
    .replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/cl/g, 'd').replace(/[ij]/g, 'l').replace(/c/g, 'e');

/** 0..1: how well what was read fits a station, also when it was cut off or has something stuck to it. */
export function likeness(read, station) {
  const [x, y] = [fold(read), fold(station)];
  if (!x || !y) return 0;
  const plain = Math.max(similarity(read, station), 0.98 - distance(x, y) / Math.max(x.length, y.length));
  if (x.length >= 5 && (y.startsWith(x) || y.endsWith(x))) return Math.max(plain, 0.55 + (0.4 * x.length) / y.length);
  if (y.length >= 5 && x.includes(y)) return Math.max(plain, 0.55 + (0.4 * y.length) / x.length);
  return plain;
}

/**
 * Checks the names of a scanned timetable against the known stations. A clear match is filled in;
 * `read` then holds what the picture seemed to say. Otherwise `suggestions` holds up to three
 * likely stations. Between two known stations, those on the way there are more likely.
 */
export function fillStations(stops, known = OFFICIAL) {
  const sure = (name) => known.find((n) => letters(n) === letters(name)) ?? null;
  const names = stops.map((s) => sure(s.name));
  return stops.map((stop, i) => {
    if (names[i]) return { ...stop, name: names[i] };
    const before = findStation(names.slice(0, i).findLast(Boolean) ?? '');
    const after = findStation(names.slice(i + 1).find(Boolean) ?? '');
    const between = new Set(before && after ? (route(before, after)?.stations ?? []) : []);
    const ranked = known
      .filter((n) => !names.includes(n))
      .map((n) => ({ n, score: likeness(stop.name, n) + (between.has(n) ? 0.12 : 0) }))
      .filter((c) => c.score >= 0.4 || (!stop.name && between.has(c.n)))
      .sort((a, b) => b.score - a.score);
    const [best, second] = ranked;
    const suggestions = ranked.slice(0, 3).map((c) => c.n);
    // Only one station lies between its neighbours, so it can only be that one.
    if (!stop.name && ranked.length === 1 && names[i - 1] && names[i + 1]) return { ...stop, name: best.n, read: '', suggestions: [] };
    if (stop.name && best && best.score >= 0.6 && best.score - (second?.score ?? 0) >= 0.1) {
      return { ...stop, name: best.n, read: stop.name, suggestions: suggestions.slice(1) };
    }
    return { ...stop, suggestions };
  });
}
