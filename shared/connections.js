import { findStation } from './network.js';

const apart = (a, b) => ((((a - b + 720) % 1440) + 1440) % 1440) - 720;
const nameOf = (s) => findStation(s.name) ?? s.name;

/** From how many minutes before the arrival the connections are shown, and how long passengers would wait for one. */
const AHEAD = 5;
const WAIT = 60;

/** The station a train is about to call at, by its name on the map; or null. room: { stops, next, clockOffset }, clock: UK minutes. */
export function approaching({ stops, next, clockOffset = 0 }, clock) {
  const s = stops[next];
  const station = s && !s.pass ? findStation(s.name) : null;
  if (!station || s.time === null) return null;
  return apart((s.arrival ?? s.time) + (s.delay ?? 0) - clockOffset, clock) <= AHEAD ? station : null;
}

/**
 * Trains to change into at the next station, soonest first. trains: the rows of its departure board.
 * Left out are this very train, those that leave before passengers could change, those that end there,
 * and those that call only where this train does too. Each gets wait, and via: the first few of its stations that this train does not serve.
 */
export function connections(room, trains, clock) {
  const { stops, next, clockOffset = 0 } = room;
  const s = stops[next];
  if (!s) return [];
  const served = new Set(stops.filter((x) => !x.pass).map(nameOf));
  const due = (s.arrival ?? s.time) + (s.delay ?? 0) - clockOffset;
  const from = apart(due, clock) > 0 ? due : clock;
  const own = (t) => t.time - t.clockOffset === s.time - clockOffset && t.service === room.service && t.from === stops[0].name && t.to === (stops.slice(next + 1).findLast((x) => !x.pass)?.name ?? null);
  return trains
    .filter((t) => t.to && !own(t))
    .map((t) => ({ ...t, wait: Math.floor(apart(t.time + t.delay - t.clockOffset, from)), via: t.calling.slice(0, -1).filter((c) => !served.has(nameOf(c))).map((c) => c.name).slice(0, 3) }))
    .filter((t) => t.wait >= 1 && t.wait <= WAIT && t.calling.some((c) => !served.has(nameOf(c))))
    .sort((a, b) => a.wait - b.wait);
}
