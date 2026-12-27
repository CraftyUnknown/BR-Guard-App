import '@fontsource/montserrat/latin-600.css';
import { alike } from '../../shared/digits.js';

// Soft pictures of the game make "AV350" read as "AVIE0". The two letters are read well and the
// typeface is known, so the digits are found by drawing them and comparing.

const K = 3; // dots per unit, whatever the size of the screen
const FACE = `600 ${14 * K}px Montserrat`;
const [W, H] = [84 * K, 26 * K];
const [LEFT, BASE] = [8 * K, H / 2 + 5 * K];
let ready = null;

const picture = () => Object.assign(document.createElement('canvas'), { width: W, height: H }).getContext('2d', { willReadFrequently: true });
const greyOf = (c) => {
  const { data } = c.getImageData(0, 0, W, H);
  return Float32Array.from({ length: W * H }, (_, p) => Math.min(data[p * 4], data[p * 4 + 1], data[p * 4 + 2]));
};

const glyphs = new Map();
function glyph(char) {
  if (!glyphs.has(char)) {
    const d = picture();
    d.fillRect(0, 0, W, H);
    d.fillStyle = '#fff';
    d.font = FACE;
    d.filter = 'blur(1.5px)'; // as soft as the small letters on the screen
    d.fillText(char, LEFT, BASE);
    glyphs.set(char, { grey: greyOf(d), width: d.measureText(char).width });
  }
  return glyphs.get(char);
}

const pairs = new Map();
/** How much closer two characters stand than their widths say, as in "AV". */
function kerning(pair) {
  if (!pairs.has(pair)) {
    const d = picture();
    d.font = FACE;
    pairs.set(pair, d.measureText(pair).width - glyph(pair[0]).width - glyph(pair[1]).width);
  }
  return pairs.get(pair);
}

/** A name put together from its characters, each of which is drawn only once. */
function compose(text) {
  const grey = new Float32Array(W * H);
  let at = 0;
  for (const [i, char] of [...text].entries()) {
    const g = glyph(char);
    if (i) at += kerning(text[i - 1] + char);
    const shift = Math.round(at);
    for (let x = LEFT - K; x < Math.min(W - shift, LEFT + g.width + K); x++) {
      for (let y = 0; y < H; y++) grey[y * W + x + shift] = Math.max(grey[y * W + x + shift], g.grey[y * W + x]);
    }
    at += g.width;
  }
  return { grey, width: at };
}

const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
const DIGITS = [...'0123456789'];

/** at: the middle of the name { x, y }; unit as in driveAreas; letters: the two it begins with, if they were read. Returns the name, or null if unsure. */
export async function readSignalName(canvas, at, unit, letters = null) {
  await (ready ??= document.fonts.load(FACE, 'AV0123456789'));
  const c = picture();
  c.imageSmoothingQuality = 'high';
  c.drawImage(canvas, at.x - 42 * unit, at.y - 13 * unit, 84 * unit, 26 * unit, 0, 0, W, H);
  const seen = greyOf(c);
  const drawn = new Map();
  const drawing = (text) => {
    if (!drawn.has(text)) drawn.set(text, compose(text));
    return drawn.get(text);
  };
  const compare = (text, dx, dy, beside = 0) => {
    const { grey, width } = drawing(text);
    return alike(grey, seen, W, { x0: LEFT - K, y0: Math.round(BASE - 11 * K), x1: Math.min(W, Math.round(LEFT + width + beside)), y1: Math.round(BASE + K) }, dx, dy);
  };
  const add = (list, chars, keep) => list.flatMap((one) => chars.map((n) => ({ ...one, text: one.text + n, s: compare(one.text + n, one.dx, one.dy) })))
    .sort((a, b) => b.s - a.s).slice(0, keep);
  /** Where a beginning fits best around the place it should be at. */
  const settle = (text, dx, dy, reach) => {
    let best = { s: -1 };
    for (let x = dx - reach; x <= dx + reach; x++) for (let y = Math.max(-7, dy - reach); y <= Math.min(7, dy + reach); y++) {
      const s = compare(text, x, y);
      if (s > best.s) best = { text, s, dx: x, dy: y };
    }
    return best;
  };
  const found = [];
  for (const count of [1, 2, 3, 4]) {
    // The name is centred, so its length tells where it begins.
    const from = (start) => Math.round((W - drawing(start + '0'.repeat(count)).width) / 2) - LEFT;
    let best;
    if (letters) best = [settle(letters, from(letters), 0, 9)];
    else {
      const first = LETTERS.map((a) => settle(a, from(`${a}N`), 0, 6)).sort((a, b) => b.s - a.s).slice(0, 8);
      best = add(first, LETTERS, 8).map(({ text, dx, dy }) => settle(text, dx, dy, 2));
    }
    for (let i = 0; i < count; i++) best = add(best, DIGITS, letters ? 4 : 10);
    // With what stands beside it, so that a digit too few shows.
    for (const { text, dx, dy } of best) found.push({ text, s: Math.max(...[-1, 0, 1].map((ex) => compare(text, dx + ex, dy, 10 * K))) });
  }
  found.sort((a, b) => b.s - a.s);
  const [first, second] = found.filter((f, i) => found.findIndex((g) => g.text === f.text) === i);
  return first.s > (letters ? 0.8 : 0.84) && first.s - second.s > 0.01 ? first.text : null;
}
