import { mergePasses } from './ocr-image.js';
import { findDate, FOURTHCARDS, parseTicket } from './ticket.js';
import { bestMatch, letters, similarity, toSegments } from './text.js';
import { addDays } from './time.js';

const BOTH = ['grey', 'min'];
const clamp = ({ x0, y0, x1, y1 }, { width, height }) => ({
  x0: Math.max(0, Math.floor(x0)), y0: Math.max(0, Math.floor(y0)), x1: Math.min(width, Math.ceil(x1)), y1: Math.min(height, Math.ceil(y1)),
});

/** The area around recognised ticket fields, grown over neighbouring text on the same cards. */
export function cardRegion(words, boxes, width, height) {
  const seeds = boxes.filter((b) => b.key !== 'smartcard' || boxes.length === 1);
  if (!seeds.length) return null;
  const r = {
    x0: Math.min(...seeds.map((b) => b.x0)),
    y0: Math.min(...seeds.map((b) => b.y0)),
    x1: Math.max(...seeds.map((b) => b.x1)),
    y1: Math.max(...seeds.map((b) => b.y1)),
  };
  const h = seeds.reduce((sum, b) => sum + (b.y1 - b.y0), 0) / seeds.length;
  for (let changed = true; changed; ) {
    changed = false;
    for (const w of words) {
      const near = w.x1 > r.x0 - h * 8 && w.x0 < r.x1 + h * 8 && w.y1 > r.y0 - h * 4 && w.y0 < r.y1 + h * 4;
      const inside = w.x0 >= r.x0 && w.x1 <= r.x1 && w.y0 >= r.y0 && w.y1 <= r.y1;
      if (!near || inside || w.y1 - w.y0 > h * 4) continue;
      Object.assign(r, { x0: Math.min(r.x0, w.x0), y0: Math.min(r.y0, w.y0), x1: Math.max(r.x1, w.x1), y1: Math.max(r.y1, w.y1) });
      changed = true;
    }
  }
  const pad = h * 3;
  return {
    x0: Math.max(0, Math.floor(r.x0 - pad * 2)),
    y0: Math.max(0, Math.floor(r.y0 - pad)),
    x1: Math.min(width, Math.ceil(r.x1 + pad * 2)),
    y1: Math.min(height, Math.ceil(r.y1 + pad)),
  };
}

/** Takes one more, tighter look at the card or details panel when a single small line was missed. */
async function fillGaps(result, look, stops, frame) {
  const { fields, boxes } = result;
  const areas = [];
  const title = boxes.find((b) => b.key === 'card');
  if (title && !fields.cardUntil) {
    const w = title.x1 - title.x0;
    areas.push([['cardUntil'], { x0: title.x0 - w * 0.4, y0: title.y0 - w * 0.1, x1: title.x1 + w * 0.4, y1: title.y1 + w * 1.1 }]);
  }
  if (fields.kind && fields.discount === undefined) {
    const own = boxes.filter((b) => ['type', 'from', 'to', 'date'].includes(b.key));
    if (own.length >= 3) {
      const x0 = Math.min(...own.map((b) => b.x0));
      const y0 = Math.min(...own.map((b) => b.y0));
      const x1 = Math.max(...own.map((b) => b.x1));
      const y1 = Math.max(...own.map((b) => b.y1));
      const h = own[0].y1 - own[0].y0;
      areas.push([['discount', 'class'], { x0: x0 - h * 9, y0: y0 - h * 3, x1: x1 + h * 3, y1: y1 + h * 8 }]);
    }
  }
  for (const [keys, r] of areas) {
    const rect = clamp(r, frame);
    const more = parseTicket(await look(rect, Math.min(1400, Math.max(700, (rect.x1 - rect.x0) * 2.4))), stops, frame.colourOf);
    for (const key of keys) {
      if (fields[key] !== undefined || more.fields[key] === undefined) continue;
      fields[key] = more.fields[key];
      boxes.push(...more.boxes.filter((b) => b.key === key));
    }
  }
  return result;
}

/** The info panel hangs under the Accept button, along the right edge, down to the bottom. */
function panelArea({ x0, y0, x1, y1 }, frame) {
  const h = y1 - y0;
  return clamp({ x0: x0 - h * 0.2, y0: y1 + h * 1.5, x1: x1 + h * 0.4, y1: frame.height }, frame);
}

/**
 * A single wrong digit makes a good ticket invalid. So a date that speaks against the ticket is read
 * again from close by in other ways; what most of them say counts, and with no majority it is left open.
 */
async function confirmDates({ fields, boxes }, frame, today) {
  const day = boxes.find((b) => b.key === 'date');
  if (day && fields.kind === 'paper' && !fields.dated && fields.date !== today) {
    // The small words above it say whether this is the day of travel or the last day.
    // Tilted, its box is too high; the length of the date tells the size of its letters better.
    const h = Math.min(day.y1 - day.y0, (day.x1 - day.x0) * 0.13);
    const middle = (day.y0 + day.y1) / 2;
    const rect = clamp({ x0: day.x0 - h, y0: middle - h * 2.8, x1: day.x1 + h, y1: middle - h * 0.5 }, frame);
    const looks = await Promise.all([[25, 'grey'], [40, 'grey'], [40, 'min'], [80, 'min']].map(([k, pass]) => frame.ocr(rect, Math.round(((rect.x1 - rect.x0) * k) / h), pass)));
    // Nothing else stands there, so a part of the words is enough.
    const seen = (...wanted) => looks.filter((words) => words.some((w) => wanted.some((t) => similarity(w.text.toLowerCase(), t) >= 0.6))).length;
    if (seen('date', 'travel')) fields.dated = true;
    else if (!fields.until && seen('valid', 'until', 'expires')) {
      fields.until = fields.date;
      delete fields.date;
      day.key = 'until';
    }
  }
  const against = {
    date: (d) => d !== today,
    until: (d) => d < today || d > addDays(today, 30),
    cardUntil: (d) => d < today,
  };
  for (const [key, bad] of Object.entries(against)) {
    const at = boxes.find((b) => b.key === key);
    if (!at || !fields[key] || !bad(fields[key])) continue;
    const h = at.y1 - at.y0;
    const rect = clamp({ x0: at.x0 - h, y0: at.y0 - h * 0.6, x1: at.x1 + h, y1: at.y1 + h * 0.6 }, frame);
    const size = Math.max(300, Math.round(((rect.x1 - rect.x0) * 34) / h)); // letters 34 dots high
    const again = await Promise.all([['grey', size], ['min', size * 1.3], ['light', size]].map(([pass, target]) => frame.ocr(rect, Math.round(target), pass)));
    const votes = new Map([[fields[key], 1]]);
    for (const words of again) {
      const iso = findDate([...words].sort((a, b) => a.x0 - b.x0).map((w) => w.text).join(' '))?.iso;
      if (iso) votes.set(iso, (votes.get(iso) ?? 0) + 1);
    }
    const [first, second] = [...votes].sort((a, b) => b[1] - a[1]);
    if (first[1] > (second?.[1] ?? 0)) fields[key] = first[0];
    else {
      delete fields[key];
      boxes.splice(boxes.indexOf(at), 1);
    }
  }
}

/**
 * "No fourthcard needed" is only true if nothing is written there. If something is, it is read from
 * close by, and left open if that fails, because such a ticket must not pass for one without.
 */
async function confirmBlank(result, frame) {
  const { fields, boxes, blank } = result;
  if (fields.discount !== null || !blank || !frame.inkWidth) return;
  const light = fields.kind === 'smartcard';
  if (frame.inkWidth(blank, light) < blank.h * 2.5) return; // empty, or a dash
  const rect = clamp(blank, frame);
  const size = Math.max(300, Math.round(((rect.x1 - rect.x0) * 32) / blank.h));
  const looks = await Promise.all((light ? [['white', size]] : [['grey', size], ['min', size * 1.3]]).map(([pass, target]) => frame.ocr(rect, Math.round(target), pass)));
  const texts = looks.map((words) => [...words].sort((a, b) => a.x0 - b.x0).map((w) => w.text).join(' ')).filter((t) => letters(t).length > 3);
  const name = texts.map((t) => bestMatch(t, FOURTHCARDS, 0.6)).find(Boolean);
  if (name) {
    fields.discount = name;
    boxes.push({ key: 'discount', x0: rect.x0, y0: rect.y0, x1: rect.x1, y1: rect.y1, conf: 80 });
  } else if (!light || texts.length) delete fields.discount;
}

const DETAILS = ['type', 'from', 'to', 'date', 'class', 'discount'];
const complete = ({ fields }) => fields.kind === 'smartcard' && DETAILS.every((k) => fields[k] !== undefined);

/**
 * Where a scanned smartcard's Ticket Details open: over the card, or below it to the right.
 * They may cover part of its blue strip, so the strip's height tells the size of the card as well.
 */
function detailsArea({ x0, y0, x1, y1 }, frame) {
  const w = Math.max(x1 - x0, (y1 - y0) * 9);
  // From close up the strip is cut off or half covered, and then its width says nothing.
  if (x0 < frame.width * 0.02 || x1 > frame.width * 0.98) return clamp({ x0: 0, y0: y0 - w * 0.6, x1: frame.width, y1: frame.height }, frame);
  return clamp({ x0, y0: y0 - w * 0.6, x1: x0 + w * 2.05, y1: y1 + w * 1.05 }, frame);
}

/** The Ticket Details themselves. Their heading alone tells where they are and how large. */
function detailsRegion(words, boxes, frame) {
  const title = toSegments(words).find((t) => similarity(t.text, 'Ticket Details') >= 0.8);
  if (!title) return cardRegion(words, boxes, frame.width, frame.height);
  const w = title.x1 - title.x0;
  return clamp({ x0: title.x0 - w * 1.2, y0: title.y0 - w * 0.25, x1: title.x1 + w * 1.2, y1: title.y1 + w * 1.4 }, frame);
}

const PARTS = ['Ticket', 'Details', 'From', 'Travel', 'Type', 'Class', 'Fourthcard'];
const opened = (words) => PARTS.filter((p) => words.some((w) => w.text === p)).length >= 2;

/**
 * The Ticket Details of a smartcard: white letters on a see-through panel, so there is no card to
 * find by colour. Looks for them in area, then once more from close by if something is missing.
 * words: what was already read there.
 */
async function readDetails(frame, stops, area, words = null) {
  const wide = area.x1 - area.x0;
  words ??= await frame.ocr(area, Math.min(1400, Math.max(900, wide)), 'white');
  let result = parseTicket(words, stops, frame.colourOf);
  if (result.fields.kind !== 'smartcard' && !opened(words)) return null;
  const region = detailsRegion(words, result.boxes, frame);
  if (region && !complete(result)) {
    const size = region.x1 - region.x0;
    const closer = await frame.ocr(region, Math.min(1300, Math.max(900, size * 1.6)), 'white');
    result = parseTicket(mergePasses([closer, words]), stops, frame.colourOf);
  }
  if (result.fields.kind !== 'smartcard') return null;
  result.fields.smartcardSeen = true;
  return { ...result, region: region && { ...region, details: true } };
}

async function readPanel(frame) {
  if (!frame.accept) return [];
  const area = panelArea(frame.accept, frame);
  return area.y1 - area.y0 > 20 ? frame.ocr(area, 750, 'grey') : [];
}

/** Quick way: cards found by colour, each read once, all at the same time. */
async function readCards(frame, stops, withPanel) {
  const cards = frame.cards();
  if (!cards.length) return null;
  const jobs = cards.map((c) => {
    const w = c.x1 - c.x0;
    if (c.kind === 'smartcard') {
      return frame.ocr(detailsArea(c, frame), 1200, 'white');
    }
    const wide = w > (c.y1 - c.y0) * 1.2;
    const pad = w * (wide ? 0.1 : 0.02); // the header of a wide ticket is missed when cut too close
    return frame.ocr(clamp({ x0: c.x0 - pad, y0: c.y0 - pad, x1: c.x1 + pad, y1: c.y1 + pad }, frame), wide ? 900 : 850, c.bright ? 'grey' : 'min');
  });
  if (withPanel) jobs.push(readPanel(frame));
  const looks = await Promise.all(jobs);
  const words = looks.flat();
  const result = parseTicket(words, stops, frame.colourOf);
  const { fields } = result;
  const smartcard = cards.find((c) => c.kind === 'smartcard');
  if (smartcard) {
    result.words = words;
    result.opened = opened(looks[cards.indexOf(smartcard)]);
    // Its colour already gives it away, whether or not the lettering was read.
    fields.smartcardSeen = true;
    if (!fields.kind && !result.boxes.some((b) => b.key === 'smartcard')) {
      const { x0, y0, x1, y1 } = smartcard;
      result.boxes.push({ key: 'smartcard', x0, y0, x1, y1, conf: 100 });
    }
  }
  return fields.type || fields.from || fields.card || fields.smartcardSeen ? result : null;
}

/**
 * Reads one frame. The frame offers:
 *   cards()                       bright cards found by colour (see locate.js)
 *   accept                        the Accept button's box, or null
 *   ocr(rect, targetWidth, pass)  resolves to words in frame coordinates
 *   passes                        the passes worth making when searching (default both)
 * Options: withPanel also reads the info panel; search allows the slow look over the whole
 * picture when no card was found; region is where that search found a ticket last time.
 * details also looks for the popup of a scanned smartcard when no card was found by colour.
 * today: the day in the game; dates that speak against a ticket are then read twice.
 * In the result, `sure` means every field was read with high confidence.
 */
export async function readFrame(frame, stops, { withPanel = true, search = true, details = true, region = null, today = null } = {}) {
  const look = async (rect, target, passes = frame.passes ?? BOTH) => mergePasses(await Promise.all(passes.map((p) => frame.ocr(rect, target, p))));
  const finish = async (result, area = null) => {
    await fillGaps(result, result.fields.kind === 'smartcard' ? (rect, target) => look(rect, target, ['white']) : (rect, target) => look(rect, target, BOTH), stops, frame);
    await confirmBlank(result, frame);
    if (today) await confirmDates(result, frame, today);
    return { ...result, region: area, sure: result.boxes.length > 0 && result.boxes.every((b) => b.conf >= 80) };
  };

  const quick = await readCards(frame, stops, withPanel);
  // A smartcard that is not scanned yet has no details to look for.
  const half = !!quick?.words && !complete(quick) && (quick.fields.kind === 'smartcard' || quick.opened);
  if (quick && !half) return finish(quick);
  if (half || region?.details || (details && !region)) {
    const popup = await readDetails(frame, stops, region?.details ? region : { x0: 0, y0: 0, x1: frame.width, y1: frame.height }, half ? quick.words : null);
    if (popup) {
      const panel = quick ?? { panel: withPanel ? parseTicket(await readPanel(frame), stops, frame.colourOf).panel : {} };
      if (search && popup.fields.discount && !quick) {
        // Its fourthcard may lie beside it.
        const beside = parseTicket(await look({ x0: 0, y0: 0, x1: frame.width, y1: frame.height }, Math.min(frame.width, 2200)), stops, frame.colourOf);
        for (const key of ['card', 'cardUntil']) if (beside.fields[key]) popup.fields[key] = beside.fields[key];
        popup.boxes.push(...beside.boxes.filter((b) => ['card', 'cardUntil'].includes(b.key)));
      }
      return finish({ ...popup, panel: panel.panel }, popup.region);
    }
    if (region?.details) region = null; // it has gone
  }
  if (quick) return finish(quick);
  if (!region && !search) return { fields: {}, boxes: [], panel: {}, region: null, sure: false };

  const { width, height } = frame;
  let words = [];
  if (!region) {
    words = await look({ x0: 0, y0: 0, x1: width, y1: height }, Math.min(width, 2200));
    const first = parseTicket(words, stops, frame.colourOf);
    region = cardRegion(words, first.boxes, width, height);
    if (!region || region.x1 - region.x0 > width * 0.75) return finish(first);
  }
  const zoomed = await look(region, Math.min(2200, Math.round((region.x1 - region.x0) * 2.2)));
  const outside = words.filter((w) => w.x1 < region.x0 || w.x0 > region.x1 || w.y1 < region.y0 || w.y0 > region.y1);
  const result = parseTicket([...zoomed, ...outside], stops, frame.colourOf);
  return finish(result, cardRegion(zoomed, result.boxes, width, height));
}
