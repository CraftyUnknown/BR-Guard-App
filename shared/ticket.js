import { STATIONS } from './network.js';
import { callsOnly } from './calls.js';
import { HOURS_TEXT } from './tariffs.js';
import { bestMatch, distance, letters, similarity, toSegments } from './text.js';
import { MONTHS, addDays, isoDate, showDate } from './time.js';

export const TARIFFS = { anytime: 'Anytime', offpeak: 'Off-Peak', superoffpeak: 'Super Off-Peak' };
export const FOURTHCARDS = ['Network', 'Young Adult', 'Youth Saver'];

// Advance tickets are for one day and have no times of their own, so the info panel does not list them.
const KINDS = { ...TARIFFS, advance: 'Advance' };
const FIRST = /[1Il|]\s?[s5]t\W*$/i;

const TYPES = Object.keys(KINDS).flatMap((tariff) =>
  ['single', 'return', 'daysingle', 'dayreturn'].map((trip) => ({
    key: tariff + trip,
    tariff,
    trip: trip.endsWith('return') ? 'return' : 'single',
    label: `${KINDS[tariff]} ${trip.startsWith('day') ? 'Day ' : ''}${trip.endsWith('return') ? 'Return' : 'Single'}`,
  })),
);

const isLabel = (s, label, min = 0.8) => similarity(s.text, label) >= min;
// The word is sometimes stuck to the station: "FromMeryon"
const FROM = /^(?:[Ff][Rr][Oo][Mm]\b|From(?=[A-Z]))[\s:.\-]*/;
const TO = /^(?:[Tt][Oo]\b|To(?=[A-Z]))[\s:.\-]*/;
const PART = /\s+(outward)\W*$/i; // of a paper return, right of its type
const box = ({ x0, y0, x1, y1 }) => ({ x0, y0, x1, y1 });

export function findDate(text) {
  // One of the two slashes is easily lost: "2712/2026"
  let m = /(\d{2})\s?\/\s?(\d{2})\s?\/\s?(\d{4})/.exec(text) ?? /(?<!\d)(\d{2})(?:(\d{2})\s?\/|\s?\/\s?(\d{2}))\s?(\d{4})(?!\d)/.exec(text)?.filter((v) => v !== undefined);
  if (m) return { iso: isoDate(+m[3], +m[2], +m[1]), style: 'slash' };
  m = /(?<![\dA-Za-z])([\dOoIlL|]{2}(?=[\s\-.]*[A-Za-z]{3}[\s\-.]*\d)|\d{2})[\s\-.]*([A-Za-z0]{3})[\s\-.]*(2\s?[0Oo]\s?\d\s?\d|\d{4}|\d{2})(?!\d)/.exec(text);
  if (!m) return null;
  m[1] = m[1].replace(/[IlL|]/g, '1').replace(/O/gi, '0');
  m[3] = m[3].replace(/\s/g, '').replace(/O/gi, '0');
  const written = m[2].toUpperCase().replace(/0/g, 'O');
  let month = MONTHS.indexOf(written) + 1;
  if (!month && m[3].length === 4) {
    // "OEC" and "DFC" can only be December, but "JUM" could be June or July.
    const like = MONTHS.filter((name) => distance(name, written) === 1);
    if (like.length === 1) month = MONTHS.indexOf(like[0]) + 1;
  }
  if (!month) return null;
  const year = m[3].length === 2 ? 2000 + +m[3] : +m[3];
  return {
    iso: isoDate(year, month, +m[1]),
    // Fourthcards use two-digit years; an e-ticket writes its expiry in mixed case.
    style: m[3].length === 2 ? 'card' : m[2] === m[2].toUpperCase() ? 'travel' : 'until',
  };
}

/** What a date stands for, by the words above or left of it: 'until', 'travel', 'on' ("Valid on": that day only) or null if they were not read. beside: only those in its line. */
function dateLabel(segs, date, beside = false) {
  const means = (text) => {
    const t = letters(text);
    if (['validuntil', 'validto', 'validupto', 'expires', 'returnby'].some((l) => similarity(t, l) >= 0.75)) return 'until';
    if (similarity(t, 'validon') >= 0.75) return 'on';
    return ['dateoftravel', 'traveldate'].some((l) => similarity(t, l) >= 0.75) ? 'travel' : null;
  };
  const near = segs.filter((s) => s !== date && ((Math.abs(s.cy - date.cy) < date.h * 0.7 && s.x1 <= date.x0 + date.h && date.x0 - s.x1 < date.h * 12)
    || (!beside && s.cy < date.cy - date.h * 0.4 && date.y0 - s.y1 < date.h * 1.8 && s.x0 < date.x1 && s.x1 > date.x0)));
  return means(date.text.replace(/\d.*$/, '')) ?? near.map((s) => means(s.text)).find(Boolean) ?? null;
}

/** "Advance Single 1st" gives { ..., first: true }. */
function findType(text) {
  const first = FIRST.test(text);
  const t = letters(first ? text.replace(FIRST, '') : text);
  if (t.length < 9 || t.length > 26) return null;
  let best = null;
  for (const type of TYPES) {
    const score = similarity(t, type.key);
    if (score >= 0.86 && (!best || score > best.score)) best = { type, score };
  }
  return best && { ...best.type, first, label: `${best.type.label}${first ? ' 1st' : ''}` };
}

const inOrder = (code, name) => {
  let i = 0;
  const n = letters(name);
  if (n[0] !== code[0]?.toLowerCase()) return false;
  for (const c of n) if (c === code[i]?.toLowerCase()) i++;
  return i === code.length;
};

/**
 * The station meant by what is written on a ticket, or null. names: those of this train, which come first.
 * Of a long name one word may be missing: "Silverton", or "Iverton", can only be Avonhill Silverton.
 * code: its three letters, if they are on the ticket.
 */
export function stationNamed(text, names, code = null) {
  const all = [...new Set([...names, ...STATIONS])];
  const near = bestMatch(text, names, 0.72);
  const known = bestMatch(text, STATIONS, 0.8);
  // A station that is spelt just like this is that one, and no other of this train.
  if (near || known) return near && (!known || similarity(text, near) >= similarity(text, known)) ? near : known;
  const part = letters(text);
  if (part.length < 5) return null;
  const fits = all.filter((n) => {
    const l = letters(n);
    if (!/[ -]/.test(n) || l.length <= part.length + 2 || (code && !inOrder(code, n))) return false;
    return similarity(l.slice(-part.length), part) >= 0.8 || similarity(l.slice(0, part.length), part) >= 0.8;
  });
  return fits.length === 1 ? fits[0] : null;
}

/**
 * The rows of a smartcard's details stand at equal distances. So a value whose label was not legible,
 * for instance above the blue strip, is known by its row.
 */
function byRows(words, slope, { fields, boxes, set, names }) {
  const rows = ['from', 'to', 'date', 'type', 'class'];
  const labels = ['From', 'To', 'Travel', 'Type', 'Class', 'Fourthcard'];
  // As if the picture were held straight
  const u = (b) => (b.y0 + b.y1) / 2 - slope * ((b.x0 + b.x1) / 2);
  const v = (b) => b.x0 + slope * ((b.y0 + b.y1) / 2);
  const values = boxes.filter((b) => rows.includes(b.key));
  const at = values.map((b) => [rows.indexOf(b.key), u(b)]);
  for (const [i, label] of labels.entries()) {
    const seen = words.filter((w) => w.text.replace(/\W/g, '') === label);
    if (seen.length === 1) at.push([i, u(seen[0])]);
  }
  if (!values.length || new Set(at.map(([i]) => i)).size < 3) return;
  // The distance most of them agree on
  const pairs = at.flatMap(([i, y], n) => at.slice(n + 1).filter(([j]) => j !== i).map(([j, z]) => (z - y) / (j - i))).sort((a, b) => a - b);
  const step = pairs[pairs.length >> 1];
  const tops = at.map(([i, y]) => y - i * step).sort((a, b) => a - b);
  const top = tops[tops.length >> 1];
  if (!(step > 4) || at.filter(([i, y]) => Math.abs(y - i * step - top) < step * 0.3).length < 3) return;
  const lefts = values.map(v).sort((a, b) => a - b);
  const left = lefts[lefts.length >> 1];
  for (const [i, key] of rows.entries()) {
    if (fields[key] !== undefined) continue;
    const line = words.filter((w) => Math.abs(u(w) - top - i * step) < step * 0.35 && v(w) > left - step * 0.6 && v(w) < left + step * 14).sort((a, b) => a.x0 - b.x0);
    if (!line.length) continue;
    const text = line.map((w) => w.text).join(' ');
    const seg = { text, x0: line[0].x0, x1: line.at(-1).x1, y0: Math.min(...line.map((w) => w.y0)), y1: Math.max(...line.map((w) => w.y1)), conf: Math.min(...line.map((w) => w.conf ?? 100)) };
    if (key === 'from' || key === 'to') set(key, bestMatch(text, names, 0.72) ?? bestMatch(text, STATIONS, 0.8) ?? undefined, seg);
    else if (key === 'date') set(key, findDate(text)?.iso, seg);
    else if (key === 'class') set(key, ['Standard', 'First'].find((c) => similarity(text, c) > 0.75), seg);
    else {
      const type = v(line[0]) < left + step * 0.6 ? findType(text) : null; // begins with its first word
      if (!type) continue;
      set(key, type.label, seg);
      fields.tariff ??= type.tariff;
      fields.trip ??= type.trip;
    }
  }
}

/** How many pixels the lines of a smartcard's details fall per pixel to the right, by the left edge of its labels; 0 if unknown. */
function tiltOf(words) {
  const labels = ['From', 'To', 'Travel', 'Class', 'Fourthcard'].flatMap((l) => {
    const all = words.filter((w) => w.text.replace(/\W/g, '').toLowerCase() === l.toLowerCase());
    return all.length === 1 ? [all[0]] : [];
  }).sort((a, b) => a.y0 - b.y0);
  if (labels.length < 3) return 0;
  const slopes = [];
  for (const [i, a] of labels.entries()) for (const b of labels.slice(i + 1)) if (b.y0 - a.y0 > (a.y1 - a.y0) * 1.5) slopes.push((a.x0 - b.x0) / (b.y0 - a.y0));
  const slope = slopes.sort((a, b) => a - b)[slopes.length >> 1] ?? 0;
  return Math.abs(slope) < 0.3 ? slope : 0;
}

/**
 * Finds ticket, fourthcard and info-panel fields in OCR words.
 * colourOf(box) may return 'green' or 'red' so the panel's allowed tariffs can be told apart.
 */
export function parseTicket(words, stops = [], colourOf = () => null) {
  const segs = toSegments(words);
  const names = stops.map((s) => s.name);
  const fields = {};
  const boxes = [];
  const panel = {};
  let blank = null; // where a fourthcard would be named, if none was read there
  // A name that is on the timetable (give or take a letter) confirms itself, however unsure the reader was.
  const mark = (key, seg) => {
    const exact = (key === 'from' || key === 'to') && names.some((n) => similarity(seg.text.replace(FROM, '').replace(TO, ''), n) > 0.87);
    boxes.push({ key, ...box(seg), conf: exact ? 100 : seg.conf });
  };
  const set = (key, value, seg) => {
    if (fields[key] !== undefined || value === undefined) return;
    fields[key] = value;
    if (seg) mark(key, seg);
  };
  const station = (text) => stationNamed(text, names) ?? text.replace(/[^A-Za-z'&\- ]/g, '').trim();
  // Held at an angle, the lines rise or fall towards their values: the labels' left edge tells by how much.
  const slope = tiltOf(words);
  const level = (a, b) => Math.abs(b.cy - a.cy - slope * ((b.x0 + b.x1 - a.x0 - a.x1) / 2));
  const rightOf = (label) =>
    segs
      .filter((s) => s !== label && s.x0 >= label.x1 - label.h * 0.3 && level(label, s) < label.h * 0.7)
      .sort((a, b) => a.x0 - b.x0)
      .find((s) => s.x0 - label.x1 < label.h * 12);
  const below = (label, maxLines = 2) =>
    segs
      .filter((s) => s.cy > label.cy + label.h * 0.5 && s.y0 - label.y1 < label.h * maxLines)
      .filter((s) => (s.x0 < label.x1 && s.x1 > label.x0) || Math.abs(s.x1 - label.x1) < label.h * 2)
      .sort((a, b) => a.y0 - b.y0)[0];

  const details = segs.find((s) => isLabel(s, 'Ticket Details'));
  const travelRow = segs.find((s) => isLabel(s, 'Travel Date') || /^travel date/i.test(s.text));
  const codes = segs.map((s) => ({ s, m: /\b([A-Z]{3})[\s\-–—]*[-–—]\s*([A-Z]{3})$/.exec(s.text.trim()) })).find((c) => c.m);
  const typeLabel = segs.find((s) => isLabel(s, 'TICKET TYPE') && s.text === s.text.toUpperCase());
  const paper = segs.find((s) => similarity(s.text, 'Valid for one journey') > 0.75 || similarity(s.text, 'Refundable and exchangeable for a fee') > 0.75);

  if (details || travelRow) fields.kind = 'smartcard';
  else if (paper) fields.kind = 'paper';
  else if (codes || typeLabel) fields.kind = 'eticket';
  const smart = segs.find((s) => isLabel(s, 'SMARTCARD', 0.85));
  if (smart || segs.some((s) => similarity(s.text, 'Tap on a smartcard to scan it') > 0.8)) {
    fields.smartcardSeen = true;
    if (smart && !fields.kind) mark('smartcard', smart);
  }

  // Ticket type
  for (const s of segs) {
    const type = findType(s.text.replace(/^ticket type/i, '').replace(PART, ''));
    if (type) set('type', type.label, s);
    if (type && fields.tariff === undefined) Object.assign(fields, { tariff: type.tariff, trip: type.trip });
    // Its own box, so that just this part can be pointed at.
    if (type?.first) set('class', 'First', { ...s, ...words.find((w) => /^\W*[1Il|][s5]t\W*$/i.test(w.text) && w.x0 >= s.x0 - 1 && w.x1 <= s.x1 + 1 && w.y0 >= s.y0 - 1 && w.y1 <= s.y1 + 1), conf: s.conf });
  }

  // "Off-Peak" that begins further right than what is above it lost its "Super".
  const typeBox = boxes.find((b) => b.key === 'type');
  const start = typeLabel ?? (fields.kind === 'smartcard' && segs.filter((s) => /^\W*(From|To|Class|Travel Date)\W*$/i.test(s.text)).map(rightOf).find(Boolean));
  if (fields.tariff === 'offpeak' && typeBox && start) {
    const h = typeBox.y1 - typeBox.y0;
    const edge = start.x0 - slope * ((typeBox.y0 + typeBox.y1) / 2 - start.cy);
    if (typeBox.x0 - edge > h * 1.5 && typeBox.x0 - edge < h * 6) Object.assign(fields, { tariff: 'superoffpeak', type: `Super ${fields.type}` });
  }

  // The outward half of a paper return is for its day of travel only.
  if (fields.kind === 'paper' && segs.some((s) => similarity(s.text, 'Outward') > 0.8 || PART.test(s.text))) Object.assign(fields, { outward: true, dated: true });

  // From / To on paper tickets and scanned smartcards
  for (const [key, re] of [['from', FROM], ['to', TO]]) {
    for (const s of segs) {
      if (!re.test(s.text)) continue;
      const rest = s.text.replace(re, '');
      const value = letters(rest).length >= 3 ? s : rightOf(s);
      const text = value === s ? rest : value?.text;
      if (!text || letters(text).length < 3 || findDate(text)) continue;
      // Neither a known station nor clearly read: left open, instead of a name that is on no timetable.
      const known = stationNamed(text, names);
      if (fields.kind !== 'smartcard' || known || (value.conf >= 80 && !bestMatch(text, names, 0.5))) set(key, known ?? station(text), value);
    }
  }

  // E-ticket: station names in small capitals, each above its large three-letter code
  if (fields.kind === 'eticket') {
    const big = segs.filter((s) => /^[A-Z]{3}$/.test(s.text.trim()) && (!typeLabel || (s.cy < typeLabel.cy && s.h > typeLabel.h * 1.5)));
    const left = big.find((a) => big.some((b) => b.x0 > a.x1 && Math.abs(a.cy - b.cy) < a.h * 0.5));
    const right = left && big.find((b) => b.x0 > left.x1 && Math.abs(left.cy - b.cy) < left.h * 0.5);
    const above = (code, edge) =>
      code &&
      segs
        .filter((s) => s.cy < code.y0 && code.y0 - s.y1 < code.h * 1.5 && Math.abs(s[edge] - code[edge]) < code.h && letters(s.text).length > 3)
        .sort((a, b) => b.y0 - a.y0)[0];
    for (const [key, seg, code] of [
      ['from', above(left, 'x0'), left?.text.trim() ?? codes?.m[1]],
      ['to', above(right, 'x1'), right?.text.trim() ?? codes?.m[2]],
    ]) {
      const at = seg ?? (key === 'from' ? left : right) ?? codes?.s;
      // Long names are shortened: "AVONHILL" above AVH is Avonhill Silverton.
      const short = seg && code && letters(seg.text).length > 4 ? names.filter((n) => inOrder(code, n) && similarity(letters(n).slice(0, letters(seg.text).length), seg.text) >= 0.8) : [];
      const byName = seg && ((short.length === 1 && !bestMatch(seg.text, names, 0.72) ? short[0] : null) ?? stationNamed(seg.text, names, code));
      const byCode = code ? names.filter((n) => inOrder(code, n)) : [];
      if (byName) set(key, byName, at);
      else if (byCode.length === 1 && !seg) set(key, byCode[0], at);
      else if (seg || code) set(key, seg ? titleCase(seg.text) : code, at);
    }
  }

  // Dates
  const upTo = segs.find((s) => /valid up to/i.test(s.text) || similarity(s.text, 'Returns valid up to') > 0.75);
  const panelSeen = upTo || segs.some((s) => isLabel(s, 'Ticket Type Validity'));
  const printed = []; // travel dates by the look of them, whose label was not read
  const title = segs.find((s) => letters(s.text).length >= 14 && similarity(letters(s.text).slice(-10), 'fourthcard') >= 0.8);
  for (const s of segs) {
    const d = findDate(s.text);
    if (!d?.iso) continue;
    const label = dateLabel(segs, s, d.style === 'slash');
    const onCard = title && s.cy > title.cy && s.y0 - title.y1 < (title.x1 - title.x0) * 1.2 && s.x0 > title.x0 - title.h * 6 && s.x1 < title.x1 + title.h * 6;
    if (d.style === 'slash') {
      if (label === 'until' && !upTo) set('until', d.iso, s);
      else if (travelRow && level(travelRow, s) < s.h * 0.7 && s.x1 > travelRow.x0 && s.x0 - travelRow.x1 < s.h * 12) set('date', d.iso, s);
      else if (upTo && s.cy >= upTo.cy - upTo.h * 0.3 && s.y0 - upTo.y1 < s.h * 2) panel.returnsUntil ??= d.iso;
      else if (panelSeen) panel.today ??= d.iso;
    } else if (d.style === 'card' || onCard) {
      if (!fields.cardUntil) set('cardUntil', d.iso, s);
    } else if (label === 'until' || (!label && d.style === 'until' && fields.kind !== 'paper')) set('until', d.iso, s);
    else if (label) {
      set('date', d.iso, s);
      fields.dated = true;
      if (label === 'on') fields.oneDay = true;
    } else printed.push([d.iso, s]);
  }
  // Of two, the earlier is the day of travel.
  printed.sort(([a], [b]) => (a < b ? -1 : 1));
  for (const [iso, s] of printed) {
    if (!fields.date) set('date', iso, s);
    else if (iso > fields.date) set('until', iso, s);
  }

  // The date line is easily missed, but returns always run for 30 days from today.
  if (!panel.today && panel.returnsUntil) panel.today = addDays(panel.returnsUntil, -30);

  // Fourthcard itself ("YOUNG ADULT FOURTHCARD")
  for (const s of segs) {
    const l = letters(s.text);
    if (l.length < 14 || similarity(l.slice(-10), 'fourthcard') < 0.8) continue;
    const raw = l.slice(0, -10);
    set('card', FOURTHCARDS.find((c) => similarity(c, raw) >= 0.7) ?? titleCase(s.text.replace(/\s*four.*$/i, '')), s);
  }

  // Class and the discount the ticket was sold with
  const cls = segs.find((s) => ['Standard Class', 'First Class'].some((c) => similarity(c, s.text) > 0.8));
  if (cls) {
    set('class', /first/i.test(cls.text) ? 'First' : 'Standard', cls);
    const refund = segs.find((s) => similarity(s.text, 'Refundable and exchangeable for a fee') > 0.7);
    const known = segs.find((s) => s.cy > cls.cy && s.y0 - cls.y1 < cls.h * 2 && Math.abs(s.x0 - cls.x0) < cls.h * 1.5 && FOURTHCARDS.some((c) => similarity(c, s.text) >= 0.7));
    if (known) set('discount', bestMatch(known.text, FOURTHCARDS, 0.7), known);
    else if (refund) {
      const between = segs.find((s) => s.cy > cls.cy + cls.h * 0.5 && s.cy < refund.cy - refund.h * 0.4 && Math.abs(s.x0 - cls.x0) < cls.h * 1.5 && letters(s.text).length > 3);
      set('discount', between ? titleCase(between.text) : null, between);
      if (!between) blank = { x0: cls.x0 - cls.h * 0.5, x1: cls.x1 + (cls.x1 - cls.x0) * 0.3, y0: cls.y1 + cls.h * 0.25, y1: refund.y0 - cls.h * 0.2, h: cls.h };
    }
  }
  const classLabel = fields.kind === 'smartcard' && segs.find((s) => /^class\b/i.test(s.text));
  if (classLabel) {
    const value = /^class\W*$/i.test(classLabel.text) ? rightOf(classLabel) : classLabel;
    const name = ['Standard', 'First'].find((c) => similarity(value?.text.replace(/^class\W*/i, ''), c) > 0.75);
    if (name) set('class', name, value);
  }
  const cardLabel = segs.find((s) => /^\W*fourthcard\b/i.test(s.text) && letters(s.text).length < 24);
  if (cardLabel && (fields.kind === 'smartcard' || fields.kind === 'eticket')) {
    const inline = cardLabel.text.replace(/^\W*fourthcard\W*/i, '');
    const value = letters(inline).length > 2 ? cardLabel : fields.kind === 'smartcard' ? rightOf(cardLabel) : below(cardLabel);
    const text = value === cardLabel ? inline : value?.text;
    if (text && letters(text).length > 3) set('discount', bestMatch(text, FOURTHCARDS, 0.7) ?? titleCase(text), value);
    else {
      set('discount', null);
      const { x0, x1, y0, y1, h } = cardLabel;
      const w = x1 - x0;
      blank = fields.kind === 'smartcard' ? { x0: x1 + h * 0.5, x1: x1 + w * 1.7, y0: y0 - h * 0.1, y1: y1 + h * 0.1, h } : { x0: x0 - h * 0.5, x1: x0 + w * 1.4, y0: y1 + h * 0.3, y1: y1 + h * 1.8, h };
    }
  }

  if (fields.kind === 'smartcard') byRows(words, slope, { fields, boxes, set, names });

  // Tariffs the info panel lists as allowed right now
  for (const s of segs) {
    if (/[()]/.test(s.text)) continue;
    const l = letters(s.text);
    const tariff = Object.keys(TARIFFS).find((t) => l.length >= 7 && similarity(l, t) >= (t === 'anytime' ? 0.85 : 0.88));
    if (!tariff || !panelSeen) continue;
    const colour = colourOf(box(s));
    if (colour) (panel.tariffs ??= {})[tariff] = colour === 'green';
  }

  return { fields, boxes, panel, ...(fields.discount === null && blank?.y1 - blank?.y0 > 3 && { blank }) };
}

function titleCase(text) {
  return text
    .replace(/[^A-Za-z'&\- ]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/**
 * Decides whether a ticket is good on this train.
 * `wrong` lists the field keys at fault, in the order found.
 * status: 'valid' | 'invalid' | 'check' (a person must look) | 'reading' (not enough read yet)
 * needsCard names the fourthcard that is still to be shown, when all else about the ticket was read.
 * needsClass: all else is fine, and only the guard can tell whether the passenger sits in first class.
 * fields.dated: the words "Date of Travel" were read beside the date. Paper returns say "Valid until" there instead.
 * fields.outward: the outward half of a paper return.
 * fields.oneDay: "Valid on" stands above the date, so there is no other date to wait for.
 * fields.noCard: the guard says that the passenger has none. fields.inFirst: true or false, likewise.
 */
export function validateTicket(read, { stops: all = [], next: at = 0, skipped = false, today, returnsUntil, tariffs = {}, firstArea = false, skippedFrom = null }) {
  const fields = { ...read };
  // Checked in first class itself, so there is nothing to ask.
  if (firstArea && fields.class === 'First') fields.inFirst ??= true;
  // Advance tickets are for the one day on them, whatever it is called there.
  const advance = fields.tariff === 'advance';
  if (advance && fields.until) {
    fields.date ??= fields.until;
    delete fields.until;
  }
  const { stops, next } = callsOnly(all, at);
  const problems = [];
  const wrong = [];
  const problem = (field, text) => {
    problems.push(text);
    wrong.push(field);
  };
  const checks = [];
  const missing = [];

  if (!fields.kind && !fields.type && !fields.from && !fields.to) {
    if (fields.smartcardSeen) return { status: 'check', reasons: ['Tap the smartcard in the game to scan it'] };
    return { status: 'reading', reasons: [fields.card ? 'Scan the ticket first, then the fourthcard' : 'Point the camera at a ticket'] };
  }

  // First, because this is the line of the ticket to reject it by.
  if (fields.noCard && fields.discount) problem('discount', `No Fourthcard (ticket needs ${fields.discount})`);
  if (fields.class === 'First' && fields.inFirst === false) problem('class', 'First class ticket, but not sitting in first class');

  // E-tickets name their class only if it is first ("1st").
  if (firstArea && !fields.class && fields.kind === 'eticket') {
    if (fields.type) problem('type', 'Not a first class ticket');
  } else if (firstArea && !fields.class) missing.push('class');
  else if (firstArea && fields.class !== 'First') problem('class', `${fields.class} class ticket, not valid in first class`);

  if (!fields.tariff) missing.push('ticket type');
  else if (tariffs[fields.tariff] === false) problem('type', `${TARIFFS[fields.tariff]} tickets are not valid at this time (${HOURS_TEXT[fields.tariff] ?? 'see the info panel'})`);

  const index = (name) => stops.findIndex((s) => s.name === name);
  const from = index(fields.from);
  const to = index(fields.to);
  const names = stops.map((s) => s.name);
  const place = (key, label) => {
    const name = fields[key];
    if (!name) missing.push(label);
    else if (all.some((s) => s.pass && s.name === name)) problem(key, `This train passes ${name} without stopping`);
    else if (index(name) < 0) {
      // Close to a real stop but not certain: probably a misread, so a person should look.
      const close = bestMatch(name, names, 0.55);
      if (close) checks.push(`${label[0].toUpperCase()}${label.slice(1)} reads “${name}”. Is it ${close}?`);
      else if (!all.some((s) => s.name === name) && !STATIONS.includes(name)) checks.push(`${label[0].toUpperCase()}${label.slice(1)} reads “${name}”, which is no known station`);
      else problem(key, `${name} is not on this train's timetable`);
    }
  };
  place('from', 'origin');
  place('to', 'destination');
  if (from > next) problem('from', `Boarding at ${fields.from}, which is still ahead`);
  // The clock moved on by itself, so a late train may still be on its way to that station.
  const byClock = skipped && to >= 0 && to < next && (to === next - 1 || (Number.isInteger(skippedFrom) && all.findIndex((s) => s.name === fields.to) >= skippedFrom));
  if (byClock) checks.push(`${fields.to} should be behind you by the clock. Has the train left it?`);
  else if (to >= 0 && to < next) problem('to', `${fields.to} has already been passed`);
  if (from >= 0 && to >= 0 && from >= to) problem('to', 'Wrong direction for this train');

  // A later date on paper whose label was not legible could be either.
  if (fields.kind === 'paper' && !fields.dated && fields.date === fields.until) delete fields.date;
  const unclear = !advance && fields.kind === 'paper' && !fields.dated && !fields.until && fields.date > today;
  if (unclear) checks.push(`Is ${showDate(fields.date)} the day of travel, or until when it is valid?`);
  else if (!fields.date) {
    if (!fields.until || fields.kind === 'eticket') missing.push('travel date');
  }
  else if (fields.date > today) problem('date', `Not valid until ${showDate(fields.date)}`);
  else if (fields.date < today) {
    if (fields.trip === 'single' || advance) problem('date', `Dated ${showDate(fields.date)}, not today`);
    else if (fields.oneDay) problem('date', `Only valid on ${showDate(fields.date)}, not today`);
    else if (fields.outward) problem('date', `Outward part for ${showDate(fields.date)}, not today`);
    else if (fields.trip === 'return') {
      if (addDays(fields.date, 30) < today) problem('date', `Return expired (dated ${showDate(fields.date)})`);
      // With a date printed that it is valid until, that date decides.
      else if (!fields.until) checks.push(`Dated ${showDate(fields.date)}: only good as the return leg`);
    }
  }
  if (fields.until) {
    const limit = returnsUntil ?? addDays(today, 30);
    if (fields.until < today) problem('until', `Expired ${showDate(fields.until)}`);
    else if (fields.until > limit) problem('until', `Valid-until date is past the ${showDate(limit)} limit`);
  } else if (fields.kind === 'eticket' && fields.trip === 'return' && !advance && !fields.oneDay) missing.push('valid-until date');

  const card = !fields.noCard && fields.card;
  if (card && fields.cardUntil && fields.cardUntil < today) problem('cardUntil', `Fourthcard expired ${showDate(fields.cardUntil)}`);
  if (fields.discount && card && similarity(fields.discount, fields.card) < 0.7) {
    problem('card', `Ticket needs a ${fields.discount} Fourthcard, passenger has ${fields.card}`);
  } else if (fields.discount && !card && !fields.noCard) checks.unshift(`Needs a ${fields.discount} Fourthcard: none seen`);
  else if (fields.discount === undefined) missing.push('fourthcard line');
  if (card && !fields.cardUntil) missing.push('fourthcard expiry');

  if (problems.length) return { status: 'invalid', reasons: problems, wrong };
  if (missing.length) {
    if (fields.smartcardSeen && !fields.kind) return { status: 'check', reasons: ['Tap the smartcard in the game to scan it'] };
    return { status: 'reading', reasons: [`Still reading: ${missing.join(', ')}`] };
  }
  if (unclear) return { status: 'check', reasons: checks }; // another picture may tell, so not on to the fourthcard yet
  if (fields.discount && !card) return { status: 'check', reasons: checks, needsCard: fields.discount };
  if (fields.class === 'First' && fields.inFirst === undefined) return { status: 'check', reasons: ['First class ticket. Is the passenger sitting in first class?', ...checks], needsClass: true };
  if (checks.length) return { status: 'check', reasons: checks };
  return { status: 'valid', reasons: [] };
}

/**
 * Combines several camera frames of one ticket. Each field takes its most frequent recent
 * reading, and the ticket is forgotten when it leaves the picture or a new one replaces it.
 */
export class TicketTracker {
  constructor({ window = 6, emptyFrames = 2 } = {}) {
    Object.assign(this, { window, emptyFrames });
    this.reset();
  }

  reset() {
    this.frames = [];
    this.empty = 0;
    this.conflicts = [];
    this.fields = {};
  }

  /** sure: this frame alone is trustworthy, so a changed ticket is taken over at once. */
  add(fields, sure = false) {
    const useful = Object.keys(fields).length > 0;
    if (!useful) {
      if (++this.empty >= this.emptyFrames) this.reset();
      return this.fields;
    }
    this.empty = 0;
    const differs = ['type', 'from', 'to', 'date', 'card', 'cardUntil', 'until', 'kind'].some(
      (k) => fields[k] && this.fields[k] && fields[k] !== this.fields[k],
    );
    if (differs) {
      this.conflicts.push(fields);
      if (sure || this.conflicts.length >= 2) {
        // A sure reading, or two disagreeing frames in a row: a different ticket, not a misread.
        const fresh = sure ? [fields] : this.conflicts;
        this.reset();
        this.frames = fresh;
      }
    } else {
      this.conflicts = [];
      this.frames.push(fields);
    }
    this.frames = this.frames.slice(-this.window);
    this.fields = this.merge();
    return this.fields;
  }

  merge() {
    const out = {};
    for (const key of new Set(this.frames.flatMap(Object.keys))) {
      const votes = new Map();
      for (const f of this.frames) if (f[key] !== undefined) votes.set(f[key], (votes.get(f[key]) ?? 0) + 1);
      // A real value beats "none seen": blanks are easily produced by a missed line.
      const ranked = [...votes].sort((a, b) => (a[0] === null) - (b[0] === null) || b[1] - a[1]);
      out[key] = ranked[0][0];
    }
    return out;
  }
}
