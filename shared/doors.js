import { similarity, toSegments } from './text.js';

// The door button in the driver's bar: two white leaves, each with a window. What is behind the
// leaves shows through the windows: purple while the doors are open, grey while they are closed.
// Windows as shares of the icon: left and right, from top to bottom.
const WINDOWS = [[0.14, 0.31], [0.69, 0.86]];
const WINDOW_Y = [0.17, 0.58];
const LEAVES = [[0.03, 0.08], [0.38, 0.44], [0.56, 0.62], [0.92, 0.97]];

/** Finds the icon in RGBA pixels. Returns { open, box } or null. */
export function findDoors(px, width, height, area = { x0: 0, y0: 0, x1: width, y1: height }) {
  const { x0, y0, x1, y1 } = area;
  const w = x1 - x0;
  const h = y1 - y0;
  const white = (x, y) => {
    const i = (y * width + x) * 4;
    return Math.min(px[i], px[i + 1], px[i + 2]) > 200;
  };
  const seen = new Uint8Array(w * h);
  const smallest = Math.max(10, height * 0.012);
  const largest = height * 0.08;
  const parts = [];
  const stack = [];
  for (let start = 0; start < seen.length; start++) {
    if (seen[start]) continue;
    seen[start] = 1;
    if (!white(x0 + (start % w), y0 + Math.floor(start / w))) continue;
    const box = { x0: Infinity, y0: Infinity, x1: 0, y1: 0 };
    stack.push(start);
    while (stack.length) {
      const at = stack.pop();
      const x = at % w;
      const y = (at - x) / w;
      box.x0 = Math.min(box.x0, x);
      box.x1 = Math.max(box.x1, x + 1);
      box.y0 = Math.min(box.y0, y);
      box.y1 = Math.max(box.y1, y + 1);
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const n = ny * w + nx;
        if (seen[n]) continue;
        seen[n] = 1;
        if (white(x0 + nx, y0 + ny)) stack.push(n);
      }
    }
    const tall = box.y1 - box.y0;
    const wide = box.x1 - box.x0;
    if (tall < smallest || tall > largest || wide > tall * 1.2 || wide < tall * 0.35) continue;
    parts.push({ x0: box.x0 + x0, y0: box.y0 + y0, x1: box.x1 + x0, y1: box.y1 + y0 });
  }
  for (const a of parts) {
    const size = a.y1 - a.y0;
    // Small icons can have their two leaves run into one.
    const b = a.x1 - a.x0 > size * 0.8 ? a : parts.find((p) => p.x0 >= a.x1 && p.x0 - a.x1 < size * 0.15 && Math.abs(p.y0 - a.y0) <= 2 && Math.abs(p.y1 - a.y1) <= 2);
    if (!b) continue;
    const box = { x0: a.x0, y0: a.y0, x1: b.x1, y1: a.y1 };
    const wide = box.x1 - box.x0;
    if (Math.abs(wide / size - 1) > 0.15) continue;
    const share = ([from, to], [top, bottom], count) => {
      let hits = 0;
      let all = 0;
      for (let y = Math.round(box.y0 + top * size); y < box.y0 + bottom * size; y++) {
        for (let x = Math.round(box.x0 + from * wide); x < box.x0 + to * wide; x++) {
          all++;
          if (count(x, y)) hits++;
        }
      }
      return all ? hits / all : 0;
    };
    if (WINDOWS.some((x) => share(x, WINDOW_Y, white) > 0.1)) continue;
    if (LEAVES.some((x) => share(x, WINDOW_Y, white) < 0.75) || share([0.1, 0.4], [0.72, 0.92], white) < 0.9 || share([0.6, 0.9], [0.72, 0.92], white) < 0.9) continue;
    const purple = (x, y) => {
      const i = (y * width + x) * 4;
      return px[i + 2] > 180 && px[i + 2] - Math.max(px[i], px[i + 1]) > 55;
    };
    return { open: WINDOWS.every((x) => share(x, WINDOW_Y, purple) > 0.6), box };
  }
  return null;
}

/** The notice at the top of the screen that shows while the doors are open. */
export const doorNotice = (words) => toSegments(words).some((s) => ['Doors open', 'Close doors'].some((text) => similarity(s.text, text) > 0.8 || similarity(s.text.split(' ').slice(-2).join(' '), text) > 0.8));

/** Combines both signs: true for open, false for closed, null while it is not known. */
export class DoorTracker {
  constructor() {
    this.open = null;
    this.gone = 0;
  }

  icon(open) {
    this.gone = 0;
    return (this.open = open);
  }

  /** Without the icon, the doors are open for as long as a notice shows. */
  notice(visible) {
    if (visible) return this.icon(true);
    if (++this.gone >= 3 && this.open) this.open = false;
    return this.open;
  }
}
