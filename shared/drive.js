import { distance as edits, toSegments } from './text.js';

// What the driver's screen shows besides the panel with the next station: the speed with the
// limit in red below it, and the next signal with its lamps, name and distance.

const MILES = { mi: 1, mile: 1, miles: 1, km: 0.621371, yd: 1 / 1760, yds: 1 / 1760, yard: 1 / 1760, yards: 1 / 1760, ft: 1 / 5280, feet: 1 / 5280, m: 1 / 1609.34 };

/** "in 1.05 miles" -> 1.05, or null. Without its point a number of miles is a misreading. */
export function parseDistance(text) {
  const m = /\bin\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*(miles?|mi|km|yards?|yds?|feet|ft|m)\b/i.exec(String(text));
  if (!m) return null;
  const unit = m[2].toLowerCase();
  if (['mi', 'mile', 'miles', 'km'].includes(unit) && !/[.,]/.test(m[1])) return null;
  return Number(m[1].replace(',', '.')) * MILES[unit];
}

/**
 * Where to look, worked out from the driver's panel: from the middle of its first line to that of
 * its clock are 107 units, whatever the size of the screen.
 */
export function driveAreas({ x, top, bottom }, width, height) {
  const unit = (bottom - top) / 107;
  const beside = (x0, y0, x1, y1) => {
    const a = { x0: Math.max(0, Math.round(x + x0 * unit)), y0: Math.max(0, Math.round(bottom + y0 * unit)), x1: Math.min(width, Math.round(x + x1 * unit)), y1: Math.min(height, Math.round(bottom + y1 * unit)) };
    return a.x1 - a.x0 > 8 && a.y1 - a.y0 > 4 ? a : null;
  };
  return { unit, speed: beside(-211, -29, -163, -5), limit: beside(-211, -7, -163, 15), distance: beside(-8, -12, 150, 12) };
}

/** The signal's name and distance at the bottom right of the game, which is the corner of the screen or of its window. */
export const signalCorner = (unit, right, bottom, width, height) => ({ x0: Math.max(0, Math.round(right - 112 * unit)), y0: Math.max(0, Math.round(bottom - 66 * unit)), x1: Math.min(width, Math.round(right)), y1: Math.min(height, Math.round(bottom)) });

/**
 * The same in a game that does not fill the screen: right of the panel, at the height of its clock,
 * wherever the window ends. That is wide, so each step looks at one part of it.
 */
export function signalStep({ x, bottom }, unit, width, height, step) {
  const first = Math.round(x + 130 * unit);
  const parts = Math.max(1, Math.ceil((width - first) / (80 * unit)));
  const x0 = Math.min(width - 20, Math.round(first + (step % parts) * 80 * unit));
  return { x0, y0: Math.max(0, Math.round(bottom - 46 * unit)), x1: Math.min(width, Math.round(x0 + 140 * unit)), y1: Math.min(height, Math.round(bottom + 22 * unit)) };
}

// Three letters or more before a single digit are digits misread as letters, if the third looks like one.
const NAME = /^(?:[A-Z]{1,2}\s?\d{1,4}|[A-Z]{2}[ACFHJKMNPRTUVWXY]\s?\d|[A-Z]{3,4}\s?\d{2,4})[A-Z]?\b/;

// The digit 0 looks like an O to the reader and 1 like an I: "LTO20", "LT02O", "MBI072".
const spelled = (text) => text.replace(/^([A-Z]{2})([OI])(?=[\dO]{1,3}$)/, (_, a, b) => a + (b === 'O' ? 0 : 1)).replace(/(?<=\d)O/g, '0');
// A thin 1 can look like a colon: "FT2:8".
const whole = (text) => text.replace(/(?<=[A-Z]\d{0,3})[:|!](?=\d)/g, '1');

/**
 * Some signals show no distance, just their name below the lamps. aspectAt(place) tells the lit lamps above
 * a place; without any, a word is not a signal's name. last: as in parseSignal, which may be dark for a moment.
 * Returns { name, distance: null, x, y, h }, with letters in place of name if only those two are certain, or null.
 */
export function parseNamedSignal(words, aspectAt, last = null) {
  const found = words.flatMap((w) => {
    const text = spelled(whole(w.text).replace(/[^A-Z\d]+$|^[^A-Z\d]+/g, ''));
    if (!/^[A-Z]{2}\w{1,5}$/.test(text)) return [];
    const at = { distance: null, x: (w.x0 + w.x1) / 2, y: w.y0, h: w.y1 - w.y0 };
    const known = last?.name === text && Math.abs(at.x - last.x) < at.h * 2 && Math.abs(at.y - last.y) < at.h * 2;
    if (!known && !aspectAt(at)) return [];
    // "LTO3]" lost a digit at its end, so only its letters are certain.
    const cut = /[\]\[|!]\W*$/.test(w.text);
    return [!cut && NAME.exec(text)?.[0] === text ? { name: text, ...at } : { letters: text.slice(0, 2), ...at }];
  });
  return found.find((f) => f.name) ?? found[0] ?? null;
}

const distances = (segs) => segs.flatMap((s) => {
  if (!/\d\s*(mi|yds?|ft|km|m)\W*$/i.test(s.text) || /miles/i.test(s.text)) return [];
  const distance = parseDistance(/\bin\b/i.test(s.text) ? s.text : `in ${s.text}`);
  return distance === null ? [] : [{ s, distance }];
});

/** Where the name should be when only the distance below it is legible; looking right there reads better. */
export function signalPlace(words) {
  const [found] = distances(toSegments(words));
  if (!found) return null;
  const { s, distance } = found;
  // Something crossing the panel makes a word look taller than it is, but rarely every one.
  const h = Math.min(s.h, ...words.filter((w) => w.x0 >= s.x0 && w.x1 <= s.x1 && w.y0 >= s.y0 && w.y1 <= s.y1).map((w) => w.y1 - w.y0));
  return { x: (s.x0 + s.x1) / 2, y: s.y0 - h * 1.7, h, distance };
}

/** The two letters a signal's name begins with and the middle of the name, where its number was not legible. place: from signalPlace. */
export function signalLetters(words, place) {
  const w = words.find(({ text, x0, y0, x1, y1 }) => /^[A-Z]{2}\w{1,5}$/.test(text) && Math.abs((x0 + x1) / 2 - place.x) < place.h * 2 && Math.abs((y0 + y1) / 2 - place.y - place.h / 2) < place.h * 1.5);
  return w ? { letters: w.text.slice(0, 2), x: (w.x0 + w.x1) / 2, y: (w.y0 + w.y1) / 2, top: w.y0 } : null;
}

/** Finds "in 0.40mi" with the signal's name above it. last: what was found before; if only the name is illegible now and the distance fits, it is still that signal. Returns { name, distance, x, y, h } or null. */
export function parseSignal(words, last = null) {
  const segs = toSegments(words);
  for (const { s, distance } of distances(segs)) {
    const x = (s.x0 + s.x1) / 2;
    const above = segs.find((a) => a !== s && a.cy < s.cy && s.cy - a.cy < s.h * 3 && Math.abs((a.x0 + a.x1) / 2 - x) < s.h * 2 && NAME.test(whole(a.text)));
    if (above) return { name: spelled(NAME.exec(whole(above.text))[0].replace(' ', '')), distance, x, y: above.y0, h: s.h };
    if (last?.name && Math.abs(x - last.x) < s.h * 2 && s.cy > last.y && s.cy - last.y < s.h * 4 && last.distance !== null && distance <= last.distance && last.distance - distance < 0.15) return { ...last, distance };
  }
  return null;
}

const colourOf = (r, g, b) => {
  if (r > 190 && g > 180 && b < Math.min(r, g) - 40) return 'yellow';
  if (g > 150 && g > r + 40 && g > b + 15) return 'green';
  if (r > 170 && r > g + 60 && r > b + 50) return 'red';
  return null;
};

/**
 * Round lit lamps right of the driver's panel (anchor: { x, bottom }), the lowest of each column, as
 * { x, y } with y at its lower edge. They stand out more than the letters below them, but could be something in the scenery.
 */
export function findLamps(px, width, height, { x, bottom }, unit) {
  const x0 = Math.max(0, Math.round(x + 130 * unit));
  const y0 = Math.max(0, Math.round(bottom - 125 * unit));
  const y1 = Math.min(height, Math.round(bottom - 18 * unit));
  const w = width - x0;
  const h = y1 - y0;
  if (w < 20 || h < 20) return [];
  const colours = new Array(w * h).fill(null);
  for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) {
    const i = ((y0 + row) * width + x0 + col) * 4;
    colours[row * w + col] = colourOf(px[i], px[i + 1], px[i + 2]);
  }
  const found = [];
  for (let start = 0; start < colours.length; start++) {
    const colour = colours[start];
    if (!colour) continue;
    const b = { x0: w, y0: h, x1: 0, y1: 0, n: 0 };
    const stack = [start];
    colours[start] = null;
    while (stack.length) {
      const at = stack.pop();
      const col = at % w;
      const row = (at - col) / w;
      b.n++;
      b.x0 = Math.min(b.x0, col); b.x1 = Math.max(b.x1, col + 1);
      b.y0 = Math.min(b.y0, row); b.y1 = Math.max(b.y1, row + 1);
      for (const next of [col > 0 && at - 1, col < w - 1 && at + 1, row > 0 && at - w, row < h - 1 && at + w]) {
        if (next === false || colours[next] !== colour) continue;
        colours[next] = null;
        stack.push(next);
      }
    }
    const [bw, bh] = [b.x1 - b.x0, b.y1 - b.y0];
    const round = Math.min(bw, bh) > 14 * unit && Math.max(bw, bh) < 28 * unit && Math.abs(bw - bh) < 5 * unit && b.n > bw * bh * 0.65 && b.n < bw * bh * 0.92;
    if (round) found.push({ x: x0 + (b.x0 + b.x1) / 2, y: y0 + b.y1 });
  }
  return found.filter((a) => !found.some((b) => b.y > a.y && Math.abs(a.x - b.x) < 5 * unit)).sort((a, b) => b.x - a.x);
}

/**
 * The lit lamps in the column above the signal's name: 'green', 'double', 'yellow', 'red' or null.
 * alone: nothing else says that there is a signal, so make sure these are lamps and not the scenery.
 */
export function signalAspect(px, width, { x, y, unit, alone = false }) {
  // Where two small lights stand beside them, the lamps are left of the middle. There it could be anything, so look closely.
  return lampsAt(px, width, { x, y, unit, alone }) ?? lampsAt(px, width, { x: x - 20.5 * unit, y, unit, alone: true });
}

function lampsAt(px, width, { x, y, unit, alone }) {
  const lit = [];
  let run = null;
  let odd = false;
  const end = () => {
    if (run && run.n >= 6 * unit) {
      const beside = [-17, 17].map((dx) => ((run.end - (run.n >> 1)) * width + Math.round(x + dx * unit)) * 4);
      if (alone && (run.n < 14 * unit || run.n > 32 * unit || beside.some((i) => colourOf(px[i], px[i + 1], px[i + 2])))) odd = true;
      lit.push(run.colour);
    }
    run = null;
  };
  for (let row = Math.max(0, Math.round(y - 112 * unit)); row < y - 5 * unit; row++) {
    const count = {};
    for (let dx = -5; dx <= 5; dx++) {
      const i = (row * width + Math.round(x + dx * unit)) * 4;
      const c = colourOf(px[i], px[i + 1], px[i + 2]);
      if (c) count[c] = (count[c] ?? 0) + 1;
    }
    const colour = Object.keys(count).find((c) => count[c] >= 7) ?? null;
    if (colour !== run?.colour) end();
    if (colour) run = { colour, n: (run?.n ?? 0) + 1, end: row };
  }
  end();
  if (odd || !lit.length || new Set(lit).size > 1) return null;
  if (lit[0] === 'yellow') return lit.length === 2 ? 'double' : lit.length === 1 ? 'yellow' : null;
  return lit.length === 1 ? lit[0] : null;
}

/** Digits of a number up to 200, or null. */
export function parseSpeed(words) {
  const found = words.map((w) => w.text.replace(/\W/g, '')).filter((t) => /^\d{1,3}$/.test(t));
  const n = found.length === 1 ? Number(found[0]) : NaN;
  return n <= 200 ? n : null;
}

const MPS = 0.44704;
/** How hard the train must brake to stand after that distance, in m/s². Two seconds pass before anyone reacts. */
export function braking(speed, miles) {
  const v = speed * MPS;
  return (v * v) / (2 * Math.max(1, miles * 1609.34 - v * 2));
}

/** When the hint comes: the braking it leaves room for, in m/s². */
export const BRAKING = { early: 0.35, normal: 0.5, late: 0.7 };

/** Steadies the readings of the driver's screen, and says when to brake. */
export class DriveTracker {
  constructor() {
    this.seen = {};
    this.values = { speed: null, limit: null, distance: null, signal: null };
    this.brake = null;
  }

  /** A value counts at once if it fits what is known, else when it is read twice. */
  #take(key, value, fits, same = (a, b) => a === b) {
    const before = this.seen[key];
    if (value === null) {
      this.seen[key] = { value: null, missed: (before?.missed ?? 0) + 1 };
      if (this.seen[key].missed >= 3) this.values[key] = null;
      return;
    }
    const again = before && before.value !== null && same(before.value, value);
    this.seen[key] = { value, missed: 0 };
    if (again || (this.values[key] !== null && fits(this.values[key]))) this.values[key] = value;
  }

  /**
   * reading: { speed, limit, distance, signal: { name, distance, aspect } } with null for what was
   * not legible. stop: the name of the station if the train stops there next.
   */
  add({ speed = null, limit = null, distance = null, signal = null }, { stop = null, timing = 'normal', now = Date.now() } = {}) {
    const passed = Math.min(10, (now - (this.at ?? now)) / 1000);
    this.at = now;
    const old = this.values.speed;
    this.#take('speed', speed, (was) => Math.abs(speed - was) <= 4 + passed * 6, (a, b) => Math.abs(a - b) <= 8);
    // Distances only shrink, about as fast as the train goes.
    const moved = (Math.max(old ?? 0, this.values.speed ?? 0, 10) / 3600) * passed;
    const nearer = (is) => (was) => is <= was + 0.02 && is >= was - moved * 1.6 - 0.03;
    this.#take('distance', distance, nearer(distance), (a, b) => b <= a + 0.02 && b >= a - moved * 1.6 - 0.03);
    this.#take('limit', limit, (was) => limit === was);
    // Lamps that were not legible once or twice are taken as unchanged.
    const lamps = this.values.signal;
    signal = this.#named(signal);
    // Without a legible name it is still the same signal for a while, unless its lamps changed or it is farther away.
    this.nameless = signal && !signal.name ? (this.nameless ?? 0) + 1 : 0;
    if (this.nameless && this.nameless <= 5 && lamps?.name && lamps.aspect === signal.aspect && (signal.distance === null || lamps.distance === null || signal.distance <= lamps.distance + 0.02)) signal = { ...signal, name: lamps.name };
    this.dark = signal && !signal.aspect ? (this.dark ?? 0) + 1 : 0;
    if (this.dark && this.dark <= 2 && lamps?.name === signal.name) signal = { ...signal, aspect: lamps.aspect };
    // Nor is a distance gone because it was not legible for a moment.
    this.far = signal && signal.distance === null ? (this.far ?? 0) + 1 : 0;
    if (this.far && this.far <= 3 && lamps?.name === signal.name) signal = { ...signal, distance: lamps.distance };
    this.#take('signal', signal, (was) => was.name === signal.name && was.aspect === signal.aspect && (was.distance === null || signal.distance === null || nearer(signal.distance)(was.distance)), (a, b) => a.name === b.name && a.aspect === b.aspect);
    return this.#judge(stop, BRAKING[timing] ?? BRAKING.normal);
  }

  /** Behind a see-through panel the name is read a little differently each time; the last looks at the same signal agree on one. */
  #named(signal) {
    if (this.values.signal === null && !signal) this.names = [];
    if (!signal) return signal;
    const farther = signal.distance !== null && Number.isFinite(this.reach) && signal.distance > this.reach + 0.05;
    this.reach = signal.distance ?? this.reach;
    if (farther) this.names = [];
    if (!signal.name) return signal;
    // "FT2" is "FT218" with its end lost, not another one.
    if (this.names?.length && this.called !== signal.name) {
      if (this.called.startsWith(signal.name)) return { ...signal, name: this.called };
      if (signal.name.startsWith(this.called)) this.names = [];
    }
    const last = this.names?.at(-1);
    const similar = !this.called || (edits(signal.name, this.called) <= 2 && Math.abs(signal.name.length - this.called.length) <= 1);
    if (!this.names?.length || !similar) this.names = [];
    this.names = [...this.names, signal.name].slice(-7);
    const count = (name) => this.names.filter((n) => n === name).length;
    // Twice in a row is sure; until then the one read most, and the first of several.
    this.called = last === signal.name ? signal.name : this.names.toSorted((a, b) => count(b) - count(a))[0];
    return { ...signal, name: this.called };
  }

  #judge(stop, limit) {
    const { speed, distance, signal, limit: allowed } = this.values;
    const targets = [];
    if (speed !== null && speed >= 8) {
      if (stop && distance !== null) targets.push({ for: stop, need: braking(speed, distance), distance });
      if (signal?.aspect === 'red' && signal.distance !== null) targets.push({ for: signal.name ? `signal ${signal.name}` : 'the red signal', need: braking(speed, signal.distance), distance: signal.distance, red: true });
    }
    const worst = targets.sort((a, b) => b.need - a.need)[0];
    // Once shown it stays until the train is clearly slow enough, instead of flickering.
    const level = !worst ? 0 : worst.need >= limit * 1.7 ? 2 : worst.need >= limit || (this.brake?.for === worst.for && worst.need >= limit * 0.6) ? 1 : 0;
    this.brake = level ? { for: worst.for, level } : null;
    return { speed, limit: allowed, distance, signal, over: speed !== null && allowed !== null && speed > allowed + 1, brake: this.brake };
  }
}

export const ASPECTS = { green: 'Green', double: 'Double yellow', yellow: 'Yellow', red: 'Red' };
/** "0.4 mi", or yards when close. */
export const showDistance = (miles) => (miles < 0.1 ? `${Math.round((miles * 1760) / 10) * 10} yd` : `${miles.toFixed(miles < 1 ? 2 : 1)} mi`);

/** "Signal FT214 - Danger (0.40 mi.)", or without its distance if the game shows none; counted down with the speed between two readings. */
export function dangerText({ signal, speed, at }, now = Date.now()) {
  const name = signal.name ? `Signal ${signal.name}` : 'Signal ahead';
  if (signal.distance === null) return `${name} - Danger`;
  const left = Math.max(0, signal.distance - ((speed ?? 0) / 3_600_000) * Math.max(0, now - at));
  return `${name} - Danger (${left.toFixed(2)} mi.)`;
}
