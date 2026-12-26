import { mergePasses } from './ocr-image.js';
import { parseTicket } from './ticket.js';

const PASSES = ['grey', 'min'];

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
async function fillGaps(result, look, stops, { width, height, colourOf }) {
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
    const rect = { x0: Math.max(0, Math.floor(r.x0)), y0: Math.max(0, Math.floor(r.y0)), x1: Math.min(width, Math.ceil(r.x1)), y1: Math.min(height, Math.ceil(r.y1)) };
    const more = parseTicket(await look(rect, Math.min(1400, Math.max(700, (rect.x1 - rect.x0) * 2.4))), stops, colourOf);
    for (const key of keys) {
      if (fields[key] !== undefined || more.fields[key] === undefined) continue;
      fields[key] = more.fields[key];
      boxes.push(...more.boxes.filter((b) => b.key === key));
    }
  }
  return result;
}

/**
 * Reads one frame. `frame.ocr(rect, targetWidth, pass)` resolves to words in frame coordinates.
 * The first look finds the cards; a second, enlarged look reads their small print.
 * Passing the previous frame's region skips the first look, which keeps the live view quick.
 */
export async function readFrame(frame, stops, region = null) {
  const { width, height } = frame;
  const look = async (rect, target) => mergePasses(await Promise.all(PASSES.map((p) => frame.ocr(rect, target, p))));
  let words = [];
  if (!region) {
    words = await look({ x0: 0, y0: 0, x1: width, y1: height }, Math.min(width, 2200));
    const first = parseTicket(words, stops, frame.colourOf);
    region = cardRegion(words, first.boxes, width, height);
    if (!region || region.x1 - region.x0 > width * 0.75) return { ...(await fillGaps(first, look, stops, frame)), region: null };
  }
  const zoomed = await look(region, Math.min(2200, Math.round((region.x1 - region.x0) * 2.2)));
  const outside = words.filter((w) => w.x1 < region.x0 || w.x0 > region.x1 || w.y1 < region.y0 || w.y0 > region.y1);
  const result = await fillGaps(parseTicket([...zoomed, ...outside], stops, frame.colourOf), look, stops, frame);
  return { ...result, region: cardRegion(zoomed, result.boxes, width, height) };
}
