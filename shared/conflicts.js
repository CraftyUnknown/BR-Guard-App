import { findStation } from './network.js';

const apart = (a, b) => ((((a - b + 720) % 1440) + 1440) % 1440) - 720;
/** Minutes a train stands at a platform if its timetable has no arrival time, and the gap to keep between two. */
const STAND = 1;
const GAP = 1;

/**
 * Trains that need the same platform at the same time. trains: [{ id, stops, next, clockOffset }].
 * Returns [{ station, platform, a, b, from }], soonest first; from is in the game's minutes.
 */
export function findConflicts(trains, clock = null) {
  const visits = trains.flatMap(({ id, stops, next = 0, clockOffset = 0 }) =>
    stops.flatMap((s, i) => {
      const station = !s.pass && i >= next && s.platform ? findStation(s.name) ?? s.name : null;
      if (!station || s.time === null) return [];
      const delay = s.delay ?? 0;
      const stand = Number.isInteger(s.arrival) ? apart(s.time, s.arrival) : STAND;
      return [{ id, station, platform: s.platform, leaves: s.time + delay - clockOffset, comes: s.time + delay - stand - clockOffset }];
    }));
  const found = [];
  for (const [i, a] of visits.entries()) {
    for (const b of visits.slice(i + 1)) {
      if (a.id === b.id || a.station !== b.station || a.platform !== b.platform) continue;
      if (apart(a.comes, b.leaves) >= GAP || apart(b.comes, a.leaves) >= GAP) continue;
      const from = apart(a.comes, b.comes) > 0 ? a.comes : b.comes;
      found.push({ station: a.station, platform: a.platform, a: a.id, b: b.id, from: ((from % 1440) + 1440) % 1440 });
    }
  }
  const now = clock ?? found[0]?.from ?? 0;
  return found.sort((a, b) => apart(a.from, now) - apart(b.from, now));
}
