import { parseDistance } from './drive.js';
import { bestMatch, letters, similarity, toSegments } from './text.js';
import { findStation } from './network.js';
import { arrivalBefore, parseTime } from './time.js';

const CLOCK = /(?<!\d)(\d{1,2}):?\s?(\d\s?\d):\s?\d\s?\d/;
const wrap = (m) => ((((m + 720) % 1440) + 1440) % 1440) - 720;
// The colon is thin and sometimes lost.
const TIME = /(?<![\d:.])(\d{1,2}):\s?(\d{2})(?!\d)|(?<![\d:.])(\d{2})(\d{2})(?![\d:.])/;
const time = (text) => {
  const m = TIME.exec(text);
  return m && parseTime(`${m[1] ?? m[3]}:${m[2] ?? m[4]}`);
};

// Behind "Expt." a fraction can run into the time: "15:1734" is 15:17 ¾.
const EXPECTED = /(?<![\d:.])(\d{1,2}):?\s?(\d{2})/;
// The game counts in quarters of a minute. The reader sees "¾" as "%" or "¥%": that there is one is certain, not which.
const PART = /[%¥¼½¾/]|\d/;
const hasPart = (text, pattern) => {
  const m = pattern.exec(text);
  return !!m && PART.test(text.slice(m.index + m[0].length));
};

/**
 * Reads the panel that tells the driver what comes next. It can be anywhere on the screen:
 *   Stop at / Kenwood Palace  18:01½ / Platform 2  Expt. 18:02
 *   Then depart / Kenwood Palace - P2  18:02
 *   At Platform  18:02:14
 * While the train stands at a station, the departure moves to the top:
 *   Depart / Kenwood Palace  18:02 / Platform 2, then the next part ("Then stop at")
 * A station without a stop is at the top as well (`passing`), with its own time and "Expt.":
 *   Pass / Henley Park  22:14 / Platform 2  Expt. 22:16, then the next part
 * At the last station it says "Terminate at", or "Then terminate at" in the second part (`ends`).
 * `standing` tells the two apart. Returns null when the panel is not there. `station` is a name from `stops`, or null with
 * `unknown` holding what was read. `box` is where the panel is and `times` its column of times.
 * `missing` holds a station of `known` that the panel shows but `stops` lacks; its time is null if not legible.
 */
export function parseCab(words, stops, known = []) {
  const names = stops.map((s) => s.name);
  const listed = new Set(names.map(findStation));
  const others = known.filter((n) => !names.includes(n) && !listed.has(n));
  const segs = toSegments(words);
  const heading = (s) => {
    if (/\d/.test(s.text)) return null;
    if (similarity(s.text, 'Stop at') > 0.8 || similarity(s.text, 'Then stop at') > 0.8) return 'stop';
    if (similarity(s.text, 'Terminate at') > 0.8 || similarity(s.text, 'Then terminate at') > 0.8) return 'end';
    if (similarity(s.text, 'Depart') > 0.8 || similarity(s.text, 'Then depart') > 0.8) return 'depart';
    if (similarity(s.text, 'Pass') > 0.8 || similarity(s.text, 'Then pass') > 0.8) return 'pass';
    return null;
  };
  const all = [];
  for (const label of segs) {
    const found = heading(label);
    if (!found) continue;
    // The last station is a stop like others, only without a departure.
    const ends = found === 'end';
    const kind = ends ? 'stop' : found;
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
    all.push({ kind, ends, then: /^\W*th/i.test(label.text), label, under, raw: own[1].trim(), name: bestMatch(own[1], [...names, ...others], 0.75), platform });
  }
  // Other text on the screen, like this app's own window, can hold these words too.
  const sure = (b) => (b.name ? 2 : 0) + (b.platform ? 1 : 0);
  const anchor = all.toSorted((a, b) => sure(b) - sure(a))[0];
  const blocks = all.filter((b) => Math.abs(b.label.x0 - anchor.label.x0) < anchor.label.h * 2 && Math.abs(b.label.cy - anchor.label.cy) < anchor.label.h * 8);

  // The part at the top is about now. "Then stop at" is about the station after it: only right
  // where the train passes the one at the top, otherwise the top was not legible.
  const passes = blocks.find((b) => b.kind === 'pass' && !b.then);
  const after = passes && blocks.find((b) => b.kind === 'stop');
  const main = blocks.find((b) => b.kind === 'stop' && !b.then) ?? blocks.find((b) => b.kind === 'depart')
    ?? (passes && (names.includes(passes.name) || !after) ? passes : after);
  if (!main) return null;
  const standing = main.kind === 'depart' && !main.then;
  // The game shows its clock in the top bar as well, so only what is below the heading counts.
  // "Terminate at" has no letter that reaches below the line, so it seems smaller than the others.
  const label = main.ends ? { ...main.label, h: main.label.h * 1.3 } : main.label;
  const below = segs.filter((s) => s.cy > label.cy && s.cy - label.cy < label.h * 14 && s.x0 > label.x0 - label.h * 2 && s.x0 - label.x0 < label.h * 40);
  const clockSeg = below.find((s) => CLOCK.test(s.text));
  const [expected, expectedPart] = below.map((s) => /Exp[a-z]*[.,:]*\s*(\d.*)/i.exec(s.text)?.[1]).filter(Boolean).map((t) => {
    const m = EXPECTED.exec(t);
    return [m && parseTime(`${m[1]}:${m[2]}`), hasPart(t, EXPECTED)];
  }).find(([t]) => t !== null) ?? [null, false];
  // "Depart" alone could be anything; the panel has its running clock, a platform or a second part too.
  if (!(clockSeg || expected !== null || blocks.length > 1 || main.platform || (main.kind === 'stop' && names.includes(main.name)))) return null;

  // The part with a station that is passed can be above the heading.
  const textBeside = ({ under }) => segs
    .filter((s) => s !== clockSeg && s.x0 > label.x0 - label.h * 2 && s.x0 - label.x0 < label.h * 40 && !/Exp/i.test(s.text) && s.x1 > under.x1 - 1 && Math.abs(s.cy - under.cy) < Math.max(s.h, under.h) * 0.6)
    .map((s) => s.text).find((t) => time(t) !== null) ?? '';
  const timeBeside = (block) => time(textBeside(block));
  // On the way, the arrival is next to the station and its departure in the part below.
  // Timetables hold the arrival as the time of the last station.
  const arrives = main.kind === 'stop' && !main.ends ? timeBeside(main) : null;
  const departs = blocks.find((b) => b.kind === 'depart' && b.name === main.name && (main.name || b === main));

  // The thin and red figures are hard to read together with the rest: this is where to look closer.
  const size = main.ends ? label.h : Math.min(label.h, main.under.h);
  // With only the second part legible, the first one is above it.
  const top = label.y0 - (main.then ? size * 6 : 0);
  const times = {
    x0: Math.floor(label.x0 + size * 12), y0: Math.floor(top - size * 0.5),
    x1: Math.ceil(label.x0 + size * 24), y1: Math.ceil(label.y0 + size * 10), h: size,
  };

  const platforms = {};
  for (const b of blocks) if (b.name && b.platform) platforms[b.name] = b.platform;
  const near = segs.filter((s) => s.y0 >= main.label.y0 - 2 && s.y1 <= (clockSeg?.y1 ?? main.label.y1 + label.h * 11) + 2 && s.x0 >= main.label.x0 - label.h * 2 && s.x1 <= (clockSeg ? clockSeg.x1 + label.h * 2 : label.x0 + label.h * 28));
  const station = names.includes(main.name) ? main.name : null;
  const departure = main.ends || main === passes ? timeBeside(main) : departs ? timeBeside(departs) : null;
  const last = blocks.find((b) => b.ends);
  const lacks = [passes, main, last].find((b) => others.includes(b?.name));
  const when = lacks === main ? departure : lacks && timeBeside(lacks);
  return {
    station,
    unknown: station ? null : main.name ?? main.raw,
    missing: lacks ? { name: lacks.name, time: when, arrival: lacks === main ? arrives : null, platform: lacks.platform, pass: lacks === passes } : null,
    platforms,
    standing,
    ends: main.ends,
    // The distance below is then to the station that is passed
    passing: !!passes,
    // Stopped at the platform, while the heading is still about arriving
    there: main.kind === 'stop' && !main.then && below.some((s) => /^\W*at\s+platform\b/i.test(s.text)),
    arrival: arrives,
    departure,
    times,
    expected,
    // Whether there is a fraction of a minute behind "Expt." and behind the station's own time
    parts: { expected: expectedPart, time: hasPart(textBeside(main), TIME) },
    // The middles of the first and the last line on the left edge: the measure for everything around the panel
    anchor: clockSeg && !main.then ? { x: main.label.x0, top: main.label.cy, bottom: clockSeg.cy } : null,
    distance: below.map((s) => parseDistance(s.text)).find((d) => d !== null) ?? null,
    clock: clockSeg ? parseTime(CLOCK.exec(clockSeg.text).slice(1).join(':').replace(/\s/, '')) : null,
    box: {
      x0: Math.min(...near.map((s) => s.x0)), y0: Math.min(top, ...near.map((s) => s.y0)),
      // Without the clock in its corner, the panel's usual size says how far it goes.
      x1: Math.max(...near.map((s) => s.x1), clockSeg ? 0 : label.x0 + label.h * 24),
      y1: Math.max(...near.map((s) => s.y1), clockSeg ? 0 : label.y0 + label.h * 10), h: label.h,
    },
  };
}

/** Reads the panel again with the words of a closer look at `times`, to fill in what was not legible. */
export function addTimes(cab, words, closer, stops, known) {
  const { times } = cab;
  const inside = (w) => w.x1 > times.x0 && w.x0 < times.x1 && w.y1 > times.y0 && w.y0 < times.y1;
  const figures = (w) => /\d{2}|:|^Exp/i.test(w.text);
  const again = parseCab([...words.filter((w) => !inside(w) || !figures(w)), ...closer.filter(figures)], stops, known);
  if (!again || again.standing !== cab.standing || again.station !== cab.station || again.missing?.name !== cab.missing?.name) return cab;
  const best = { ...cab };
  for (const key of ['arrival', 'departure', 'expected', 'clock']) best[key] = again[key] ?? cab[key];
  best.parts = { expected: cab.parts.expected || again.parts.expected, time: cab.parts.time || again.parts.time };
  if (cab.missing) best.missing = { ...cab.missing, time: again.missing.time ?? cab.missing.time, arrival: again.missing.arrival ?? cab.missing.arrival };
  return best;
}

/**
 * Whole minutes late: on the way, the train is expected ("Expt.") after its arrival time; or its
 * departure time has gone by and it is still there. A half minute counts as a whole one, and
 * without a delay the game shows no "Expt.", so on the way there is at least one.
 */
export function cabDelay({ expected, clock, standing = false, parts = {} }, departure, arrival = null, last = false) {
  const whole = expected === null ? -1 : wrap(expected - (standing ? departure : arrival ?? departure));
  const late = whole < 0 ? 0 : Math.max(standing ? 0 : 1, Math.round(whole + (parts.expected ? 0.5 : 0) - (parts.time && !standing ? 0.5 : 0)));
  // Nothing departs from the last station, and hours past means a different day or service.
  const waited = last || clock === null ? 0 : wrap(clock - departure);
  return Math.max(0, late, waited > 180 ? 0 : waited);
}

/** Counts what was read for one station and names the value that is clearly ahead. */
class Votes {
  constructor(need) {
    this.need = need;
    this.name = null;
    this.counts = new Map();
  }

  add(name, value) {
    if (name !== this.name) this.counts.clear();
    this.name = name;
    if (value !== null) this.counts.set(value, (this.counts.get(value) ?? 0) + 1);
    const [first, second] = [...this.counts].sort((a, b) => b[1] - a[1]);
    return first && first[1] >= this.need && first[1] - (second?.[1] ?? 0) >= 2 ? first[0] : null;
  }
}

/** Passes on a reading once it has been seen often enough to trust. */
export class CabTracker {
  constructor() {
    this.count = 0;
    this.key = null;
    this.clock = null;
    this.arrival = null;
    this.departures = new Votes(2);
    this.lacks = new Votes(3);
    this.platform = null;
    this.expected = { station: null, standing: false, time: null, missed: 0 };
    this.parts = { station: null, expected: null, whole: 0, time: 0 };
    this.reported = { station: null, delay: 0 };
    this.tracks = new Map();
  }

  /** Platforms that were read twice in a row, so that one misread digit does not announce a change. */
  #platforms(read) {
    const sure = {};
    for (const [name, platform] of Object.entries(read)) {
      if (this.tracks.get(name) === platform) sure[name] = platform;
      this.tracks.set(name, platform);
    }
    return sure;
  }

  /** The small fractions are missed now and then: one stays for its minute until three looks lack it. */
  #parts({ station, expected, parts = {} }) {
    if (this.parts.station !== station) this.parts = { station, expected: null, whole: 0, time: 0 };
    const p = this.parts;
    if (parts.time) p.time++;
    if (expected !== null) {
      if (parts.expected) Object.assign(p, { expected, whole: 0 });
      else if (expected !== p.expected || ++p.whole >= 3) p.expected = null;
    }
    return { expected: p.expected !== null && p.expected === this.expected.time, time: p.time >= 2 };
  }

  /** Returns the station to add to the timetable once three readings agree on its time. */
  missing(cab) {
    if (!cab) return null;
    const { missing } = cab;
    if (missing?.name !== this.lacks.name) this.platform = null;
    this.platform = missing?.platform ?? this.platform;
    const time = this.lacks.add(missing?.name ?? null, missing?.time ?? null);
    return time === null ? null : { ...missing, time, platform: this.platform };
  }

  /** Returns { station, delay, standing, platforms, arrival, departure, clock } or null while still unsure. */
  add(cab, stops) {
    const platforms = this.#platforms(cab?.platforms ?? {});
    // The clock moves the times of the whole room, so one misread digit must not get through.
    const previous = this.clock;
    this.clock = cab?.clock ?? null;
    const steady = previous !== null && this.clock !== null && [0, 1].includes(wrap(this.clock - previous));
    const arrival = cab ? `${cab.station}|${arrivalBefore(cab.arrival, cab.departure ?? stops.find((s) => s.name === cab.station)?.time)}` : null;
    const sameArrival = arrival === this.arrival;
    this.arrival = arrival;
    const stop = stops.find((s) => s.name === cab?.station);
    if (!stop) {
      this.count = 0;
      this.key = null;
      return null;
    }
    // The panel is right about the departure when the timetable was misread; hours apart is a misreading.
    const near = Number.isInteger(cab.departure) && Math.abs(wrap(cab.departure - stop.time)) <= 30;
    const departure = this.departures.add(cab.station, near ? cab.departure : null);
    const time = departure ?? (near ? cab.departure : stop.time);
    // "Expt." is easier to miss than to misread, so it only counts as gone after three looks without it.
    const same = this.expected.station === cab.station && this.expected.standing === cab.standing;
    if (cab.expected !== null || !same || ++this.expected.missed >= 3) this.expected = { station: cab.station, standing: cab.standing, time: cab.expected, missed: 0 };
    const parts = this.#parts(cab);
    const arrives = arrivalBefore(stop.arrival, time) ?? arrivalBefore(cab.arrival, time);
    let delay = cabDelay({ ...cab, expected: this.expected.time, parts }, time, arrives, cab.ends || stop === stops.at(-1));
    // "Expt." goes away once the train has arrived, but it still arrived that late.
    if (cab.there && this.expected.time === null && this.reported.station === cab.station) delay = Math.max(delay, this.reported.delay);
    const key = `${cab.station}|${delay}`;
    this.count = key === this.key ? this.count + 1 : 1;
    this.key = key;
    if (this.count < (this.expected.time === null ? 3 : 2)) return null;
    this.reported = { station: cab.station, delay };
    return { station: cab.station, delay, standing: cab.standing, there: cab.there === true, platforms, arrival: sameArrival ? arrivalBefore(cab.arrival, time) : null, departure, clock: steady ? cab.clock : null };
  }
}
