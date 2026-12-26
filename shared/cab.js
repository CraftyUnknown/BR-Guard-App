import { bestMatch, letters, similarity, toSegments } from './text.js';
import { arrivalBefore, parseTime } from './time.js';

const wrap = (m) => ((((m + 720) % 1440) + 1440) % 1440) - 720;
const time = (text) => parseTime(/(?<!\d)\d{1,2}:\d{2}(?!\d)/.exec(text)?.[0]);

/**
 * Reads the panel that tells the driver what comes next. It can be anywhere on the screen:
 *   Stop at / Kenwood Palace  18:01½ / Platform 2  Expt. 18:02
 *   Then depart / Kenwood Palace - P2  18:02
 *   At Platform  18:02:14
 * Returns null when the panel is not there. `station` is a name from `stops`, or null with
 * `unknown` holding what was read. `box` is where the panel is and `spot` where the arrival time is.
 */
export function parseCab(words, stops) {
  const names = stops.map((s) => s.name);
  const segs = toSegments(words);
  const heading = (s) => {
    if (/\d/.test(s.text)) return null;
    if (similarity(s.text, 'Stop at') > 0.8 || similarity(s.text, 'Then stop at') > 0.8) return 'stop';
    if (similarity(s.text, 'Depart') > 0.8 || similarity(s.text, 'Then depart') > 0.8) return 'depart';
    return null;
  };
  const blocks = [];
  for (const label of segs) {
    const kind = heading(label);
    if (!kind) continue;
    const under = segs
      .filter((s) => s.cy > label.cy + label.h * 0.5 && s.y0 - label.y1 < label.h * 1.5 && Math.abs(s.x0 - label.x0) < label.h * 2 && letters(s.text).length > 2)
      .sort((a, b) => a.y0 - b.y0)[0];
    if (!under) continue;
    const own = /^(.*?)(?:\s*[-–—]\s*P\s?(\d{1,2}[A-Z]?))?(?:\s+\d{1,2}:\d{2}.*)?$/.exec(under.text.trim());
    const platform =
      own[2] ??
      segs
        .filter((s) => s.cy > under.cy && s.y0 - under.y1 < under.h * 1.5 && Math.abs(s.x0 - label.x0) < label.h * 2)
        .map((s) => /^Platform\s+(\d{1,2}[A-Z]?)\b/i.exec(s.text)?.[1])
        .find(Boolean) ??
      null;
    blocks.push({ kind, label, under, raw: own[1].trim(), name: bestMatch(own[1], names, 0.75), platform });
  }
  const main = blocks.find((b) => b.kind === 'stop') ?? blocks[0];
  if (!main) return null;
  // The game shows its clock in the top bar as well, so only what is below the heading counts.
  const { label } = main;
  const below = segs.filter((s) => s.cy > label.cy && s.cy - label.cy < label.h * 14 && s.x0 > label.x0 - label.h * 2 && s.x0 - label.x0 < label.h * 40);
  const clockSeg = below.find((s) => /\d{1,2}:\d{2}:\d\s?\d/.test(s.text));
  const expected = below.map((s) => /Exp[a-z]*[.,:]?\s*(\d{1,2}:\d{2})/i.exec(s.text)?.[1]).find(Boolean);
  // "Depart" alone could be anything; the panel has its running clock, a platform or a second part too.
  if (!(clockSeg || expected || blocks.length > 1 || main.platform || (main.kind === 'stop' && main.name))) return null;

  // Next to the station: when the train arrives there. Its departure is in the part below.
  const arrives = main.kind !== 'stop' ? null : below
    .filter((s) => s !== clockSeg && !/Exp/i.test(s.text) && s.x1 > main.under.x1 - 1 && Math.abs(s.cy - main.under.cy) < Math.max(s.h, main.under.h) * 0.6)
    .map((s) => time(s.text)).find((t) => t !== null) ?? null;

  // The bold time with its ½ is hard to read together with the rest: this is where to look closer.
  const size = Math.min(label.h, main.under.h);
  const spot = main.kind !== 'stop' ? null : {
    x0: Math.floor(label.x0 + size * 14), y0: Math.floor(main.under.cy - size * 1.4),
    x1: Math.ceil(label.x0 + size * 24), y1: Math.ceil(main.under.cy + size * 1.2), h: size,
  };

  const platforms = {};
  for (const b of blocks) if (b.name && b.platform) platforms[b.name] = b.platform;
  const near = segs.filter((s) => s.y0 >= main.label.y0 - 2 && s.y1 <= (clockSeg?.y1 ?? main.label.y1 + main.label.h * 11) + 2 && s.x0 >= main.label.x0 - main.label.h * 2 && s.x1 <= (clockSeg ? clockSeg.x1 + label.h * 2 : label.x0 + label.h * 28));
  return {
    station: main.name,
    unknown: main.name ? null : main.raw,
    platforms,
    arrival: arrives,
    spot,
    expected: expected ? parseTime(expected) : null,
    clock: clockSeg ? time(/\d{1,2}:\d{2}/.exec(clockSeg.text)[0]) : null,
    box: {
      x0: Math.min(...near.map((s) => s.x0)), y0: Math.min(...near.map((s) => s.y0)),
      // Without the clock in its corner, the panel's usual size says how far it goes.
      x1: Math.max(...near.map((s) => s.x1), clockSeg ? 0 : label.x0 + label.h * 24),
      y1: Math.max(...near.map((s) => s.y1), clockSeg ? 0 : label.y0 + label.h * 10), h: main.label.h,
    },
  };
}

/** The time in the words of a closer look, or null. */
export const timeIn = (words) => toSegments(words).map((s) => time(s.text)).find((t) => t !== null) ?? null;

/**
 * Whole minutes late at departure: either the train is expected after its departure time, or
 * that time has gone by and it is still there. A late arrival that the stop makes up for is 0.
 */
export function cabDelay({ expected, clock }, departure, last = false) {
  const late = expected === null ? 0 : wrap(expected - departure);
  // Nothing departs from the last station, and hours past means a different day or service.
  const waited = last || clock === null ? 0 : wrap(clock - departure);
  return Math.max(0, late, waited > 180 ? 0 : waited);
}

/** Passes on a reading once it has been seen often enough to trust. */
export class CabTracker {
  constructor() {
    this.count = 0;
    this.key = null;
    this.clock = null;
    this.arrival = null;
  }

  /** Returns { station, delay, platforms, clock } or null while still unsure. */
  add(cab, stops) {
    // The clock moves the times of the whole room, so one misread digit must not get through.
    const previous = this.clock;
    this.clock = cab?.clock ?? null;
    const steady = previous !== null && this.clock !== null && [0, 1].includes(wrap(this.clock - previous));
    const arrival = cab ? `${cab.station}|${arrivalBefore(cab.arrival, stops.find((s) => s.name === cab.station)?.time)}` : null;
    const sameArrival = arrival === this.arrival;
    this.arrival = arrival;
    const stop = stops.find((s) => s.name === cab?.station);
    if (!stop) {
      this.count = 0;
      this.key = null;
      return null;
    }
    const delay = cabDelay(cab, stop.time, stop === stops.at(-1));
    const key = `${cab.station}|${delay}`;
    this.count = key === this.key ? this.count + 1 : 1;
    this.key = key;
    // The red "Expt." is easier to miss than to misread, so its absence needs more proof.
    if (this.count < (cab.expected === null ? 3 : 2)) return null;
    return { station: cab.station, delay, platforms: cab.platforms, arrival: sameArrival ? arrivalBefore(cab.arrival, stop.time) : null, clock: steady ? cab.clock : null };
  }
}
