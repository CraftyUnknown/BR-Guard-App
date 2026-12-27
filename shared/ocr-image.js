import { sideBySide } from './text.js';

/**
 * One grey value per pixel. 'grey' suits dark text on light cards; 'min' (darkest channel)
 * turns blue/orange fourthcards dark so their white text stands out.
 */
export function channelPass(rgba, mode) {
  const out = new Uint8ClampedArray(rgba.length / 4);
  for (let i = 0, p = 0; p < out.length; i += 4, p++) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    // 'red' keeps only red letters, such as the speed limit
    out[p] = mode === 'red' ? 255 - Math.max(0, r - Math.max(g, b) - 12) * 5 : mode === 'min' ? Math.min(r, g, b) : 0.3 * r + 0.59 * g + 0.11 * b;
  }
  return out;
}

/** Flattens a Tesseract result into words with boxes, dropping low-confidence noise. */
export function wordsFrom(data, minConfidence = 35) {
  const words = [];
  for (const block of data.blocks ?? [])
    for (const par of block.paragraphs)
      for (const line of par.lines)
        for (const w of line.words)
          if (w.confidence >= minConfidence) words.push({ text: w.text, conf: Math.round(w.confidence), ...w.bbox });
  return words;
}

/** Keeps the most confident reading where two passes read the same spot. */
export function mergePasses(passes) {
  const kept = [];
  for (const w of passes.flat().sort((a, b) => b.conf - a.conf)) {
    const area = (w.x1 - w.x0) * (w.y1 - w.y0);
    const clash = kept.some((k) => {
      const ix = Math.min(k.x1, w.x1) - Math.max(k.x0, w.x0);
      const iy = Math.min(k.y1, w.y1) - Math.max(k.y0, w.y0);
      return ix > 0 && iy > 0 && ix * iy > 0.3 * Math.min(area, (k.x1 - k.x0) * (k.y1 - k.y0)) && !sideBySide(k, w);
    });
    if (!clash) kept.push(w);
  }
  return kept;
}

/** 'green', 'red' or null, from the vivid pixels inside a box. */
export function textColour(rgba, width, { x0, y0, x1, y1 }) {
  let green = 0;
  let red = 0;
  for (let y = Math.max(0, Math.floor(y0)); y < y1; y++) {
    for (let x = Math.max(0, Math.floor(x0)); x < Math.min(width, x1); x++) {
      const i = (y * width + x) * 4;
      const [r, g, b] = [rgba[i], rgba[i + 1], rgba[i + 2]];
      if (g > 130 && g - r > 40 && g - b > 40) green++;
      else if (r > 130 && r - g > 40 && r - b > 40) red++;
    }
  }
  const enough = (x1 - x0) * (y1 - y0) * 0.05;
  if (Math.max(green, red) < enough) return null;
  return green > red ? 'green' : 'red';
}

/** True when a line runs through the text, as the game draws over stations already called at. */
export function isStruckOut(rgba, width, { x0, y0, x1, y1 }) {
  const lum = (x, y) => {
    const i = (y * width + x) * 4;
    return 0.3 * rgba[i] + 0.59 * rgba[i + 1] + 0.11 * rgba[i + 2];
  };
  const [l, r] = [Math.max(0, Math.round(x0)), Math.min(width, Math.round(x1))];
  let lo = 255;
  let hi = 0;
  for (let y = Math.round(y0); y < y1; y++) {
    for (let x = l; x < r; x++) {
      lo = Math.min(lo, lum(x, y));
      hi = Math.max(hi, lum(x, y));
    }
  }
  const cut = lo + (hi - lo) * 0.45;
  for (let y = Math.round(y0 + (y1 - y0) * 0.35); y < y0 + (y1 - y0) * 0.8; y++) {
    let run = 0;
    let longest = 0;
    for (let x = l; x < r; x++) longest = Math.max(longest, (run = lum(x, y) > cut ? run + 1 : 0));
    if (longest > (r - l) * 0.8) return true;
  }
  return false;
}

/** Finds the game's green "Accept Ticket" pill by colour and shape; text on it is hard to OCR. */
export const findAcceptButton = (rgba, width, height) => findButton(rgba, width, height, (r, g, b) => g > 130 && g - r > 45 && g - b > 45);

/** The red "Reject Ticket" button at the bottom, pale or not, with its white words; or null. */
export function findRejectButton(rgba, width, height, shapes = undefined) {
  const top = Math.floor(height / 2);
  const box = findButton(rgba.subarray(top * width * 4), width, height - top, (r, g, b) => r > 185 && r - g > 55 && r - b > 55 && Math.abs(g - b) < 35, shapes);
  if (!box) return null;
  let white = 0;
  let n = 0;
  for (let y = box.y0; y < Math.min(box.y1, height - top); y++) {
    for (let x = box.x0; x < Math.min(box.x1, width); x++, n++) {
      const i = ((y + top) * width + x) * 4;
      if (Math.min(rgba[i], rgba[i + 1], rgba[i + 2]) > 215) white++;
    }
  }
  return white > n * 0.04 && white < n * 0.45 ? { ...box, y0: box.y0 + top, y1: box.y1 + top } : null;
}

/** "Kick Passenger off Train", as red as "Reject Ticket" but wider; or null. What the game says above it has to be read as well. */
export function findKickButton(rgba, width, height) {
  return findRejectButton(rgba, width, height, [5.6, 8.5]);
}

/** The largest wide area in a colour. shapes: width to height, from and to. */
function findButton(rgba, width, height, isColour, shapes = [2.8, 6.5]) {
  const step = Math.max(1, Math.round(width / 700));
  const w = Math.floor(width / step);
  const h = Math.floor(height / step);
  const area = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * step * width + x * step) * 4;
      const [r, g, b] = [rgba[i], rgba[i + 1], rgba[i + 2]];
      if (isColour(r, g, b)) area[y * w + x] = 1;
    }
  }
  let best = null;
  for (let start = 0; start < area.length; start++) {
    if (area[start] !== 1) continue;
    const queue = [start];
    area[start] = 2;
    let [x0, x1, y0, y1, n] = [w, 0, h, 0, 0];
    while (queue.length) {
      const p = queue.pop();
      const x = p % w;
      const y = (p - x) / w;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      n++;
      for (const [q, ok] of [[p - 1, x > 0], [p + 1, x < w - 1], [p - w, y > 0], [p + w, y < h - 1]]) {
        if (ok && area[q] === 1) {
          area[q] = 2;
          queue.push(q);
        }
      }
    }
    const [bw, bh] = [x1 - x0 + 1, y1 - y0 + 1];
    const shape = bw / bh;
    if (bh < 8 || shape < shapes[0] || shape > shapes[1] || bw > w * 0.35 || n < bw * bh * 0.55) continue;
    if (!best || n > best.n) best = { n, x0: x0 * step, y0: y0 * step, x1: (x1 + 1) * step, y1: (y1 + 1) * step };
  }
  if (!best) return null;
  const { n, ...box } = best;
  return box;
}

/**
 * True when every box looks the same in both pictures. seeThrough: the scenery behind white letters
 * may move, as it does behind a smartcard's details, so only the letters are compared.
 */
export function sameSpots(a, b, boxes, seeThrough = false) {
  if (!boxes.length || a.width !== b.width || a.height !== b.height) return false;
  return boxes.every(({ x0, y0, x1, y1 }) => {
    let changed = 0;
    let n = 0;
    let letters = 0;
    let moved = 0;
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(a.height, y1); y++) {
      for (let x = Math.max(0, Math.floor(x0)); x < Math.min(a.width, x1); x++) {
        const i = (y * a.width + x) * 4;
        n++;
        if (Math.abs(a.pixels[i] - b.pixels[i]) + Math.abs(a.pixels[i + 1] - b.pixels[i + 1]) + Math.abs(a.pixels[i + 2] - b.pixels[i + 2]) > 90) changed++;
        if (seeThrough) {
          const p = Math.min(a.pixels[i], a.pixels[i + 1], a.pixels[i + 2]);
          const q = Math.min(b.pixels[i], b.pixels[i + 1], b.pixels[i + 2]);
          if (p > 225 || q > 225) letters++;
          if ((p > 225 && q < 170) || (q > 225 && p < 170)) moved++;
        }
      }
    }
    return n > 0 && (changed / n < 0.02 || (letters > n * 0.03 && moved / letters < 0.1));
  });
}

/**
 * For light text on a see-through panel: black where a pixel is brighter than its
 * surroundings, white elsewhere. The scene behind and around the panel then no longer matters.
 */
export function lightText(rgba, width, height, { radius = 14, white = false } = {}) {
  const lum = new Uint8Array(width * height);
  const sums = new Float64Array((width + 1) * (height + 1));
  for (let y = 0, p = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++, p++) {
      // The strongest channel, so that red letters count as light too. If all are white, the weakest
      // tells them better from anything coloured behind them, such as the blue strip of a smartcard.
      lum[p] = (white ? Math.min : Math.max)(rgba[p * 4], rgba[p * 4 + 1], rgba[p * 4 + 2]);
      row += lum[p];
      sums[(y + 1) * (width + 1) + x + 1] = sums[y * (width + 1) + x + 1] + row;
    }
  }
  // How bright white is in this picture. What stays well below it is no letter but shines through from behind.
  let top = 255;
  if (white) {
    const counts = new Uint32Array(256);
    for (const v of lum) counts[v]++;
    for (let n = 0; top > 0 && (n += counts[top]) < lum.length * 0.01; ) top--;
  }
  const out = new Uint8Array(width * height);
  for (let y = 0, p = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height, y + radius + 1);
    for (let x = 0; x < width; x++, p++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width, x + radius + 1);
      const w = width + 1;
      const mean = (sums[y1 * w + x1] - sums[y0 * w + x1] - sums[y1 * w + x0] + sums[y0 * w + x0]) / ((y1 - y0) * (x1 - x0));
      out[p] = Math.max(0, 255 - (white ? Math.max(0, (lum[p] - mean) / Math.max(40, top - mean) - 0.25) * 650 : Math.max(0, lum[p] - mean - 12) * 3));
    }
  }
  return out;
}

/**
 * How far writing reaches from left to right in an area, in pixels; 0 with none. Tells an empty line or a
 * dash from words that were not legible. light: white letters on dark, instead of dark ones on a card.
 */
export function inkWidth(rgba, width, { x0, y0, x1, y1 }, light = false) {
  const [left, top] = [Math.max(0, Math.floor(x0)), Math.max(0, Math.floor(y0))];
  const [right, bottom] = [Math.min(width, Math.ceil(x1)), Math.min(rgba.length / 4 / width, Math.ceil(y1))];
  const lum = (x, y) => { const i = (y * width + x) * 4; return light ? Math.min(rgba[i], rgba[i + 1], rgba[i + 2]) : (rgba[i] + rgba[i + 1] * 2 + rgba[i + 2]) / 4; };
  const all = [];
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) all.push(lum(x, y));
  if (!all.length) return 0;
  const paper = all.sort((a, b) => a - b)[Math.floor(all.length * 0.7)];
  const ink = light ? (v) => v > 200 : (v) => v < paper - 55;
  let [first, last] = [Infinity, -Infinity];
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) if (ink(lum(x, y))) [first, last] = [Math.min(first, x), Math.max(last, x)];
  return last < first ? 0 : last - first + 1;
}
