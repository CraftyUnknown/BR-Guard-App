import '@fontsource/montserrat/latin-700.css';
import { GRID, inkBox, inkOf, matchNumber, sample } from '../../shared/digits.js';

const FONT = '700 72px Montserrat';
const LIMITS = Array.from({ length: 28 }, (_, i) => (i + 1) * 5);
const SPEEDS = Array.from({ length: 151 }, (_, i) => i);
const drawings = new Map();
let ready = null;

const picture = (w, h) => {
  const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
  return [canvas, canvas.getContext('2d', { willReadFrequently: true })];
};

function drawing(n) {
  if (!drawings.has(n)) {
    const [, c] = picture(220, 100);
    c.fillRect(0, 0, 220, 100);
    c.fillStyle = '#fff';
    c.font = FONT;
    c.filter = 'blur(2px)'; // as soft as the small figures on the screen
    c.fillText(String(n), 10, 76);
    const ink = inkOf(c.getImageData(0, 0, 220, 100).data, 'white');
    const box = inkBox(ink, 220, 100);
    drawings.set(n, { n, ratio: (box.x1 - box.x0) / (box.y1 - box.y0), grid: sample(ink, 220, box) });
  }
  return drawings.get(n);
}

/** Reads the speed (white) or the speed limit (red) in a part of the picture; null if unsure. */
export async function readNumber(canvas, area, colour) {
  await (ready ??= document.fonts.load(FONT, '0123456789'));
  const [w, h] = [area.x1 - area.x0, area.y1 - area.y0];
  const k = 4;
  const [, c] = picture(w * k, h * k);
  c.imageSmoothingQuality = 'high';
  c.drawImage(canvas, area.x0, area.y0, w, h, 0, 0, w * k, h * k);
  const ink = inkOf(c.getImageData(0, 0, w * k, h * k).data, colour);
  return matchNumber(ink, w * k, h * k, (colour === 'red' ? LIMITS : SPEEDS).map(drawing));
}
