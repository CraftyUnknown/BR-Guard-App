// The numbers beside the driver's panel are small and in one known typeface, so they are compared
// with the same numbers drawn in it. That tells 110 from 10, which reading letters does not.

/** How strongly each pixel belongs to white or red text, 0..1. */
export function inkOf(rgba, colour) {
  const ink = new Float32Array(rgba.length / 4);
  for (let i = 0, p = 0; p < ink.length; i += 4, p++) {
    const [r, g, b] = [rgba[i], rgba[i + 1], rgba[i + 2]];
    ink[p] = Math.min(1, Math.max(0, colour === 'red' ? (r - Math.max(g, b) - 14) / 40 : (Math.min(r, g, b) - 150) / 80));
  }
  return ink;
}

/** The box around the ink, without specks and lines at the edge of the picture; or null. */
export function inkBox(ink, width, height) {
  const seen = new Uint8Array(ink.length);
  const parts = [];
  for (let start = 0; start < ink.length; start++) {
    if (seen[start] || ink[start] < 0.5) continue;
    const box = { x0: width, y0: height, x1: 0, y1: 0, n: 0 };
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const at = stack.pop();
      const x = at % width;
      const y = (at - x) / width;
      box.n++;
      box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x + 1);
      box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y + 1);
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        const n = ny * width + nx;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height || seen[n] || ink[n] < 0.5) continue;
        seen[n] = 1;
        stack.push(n);
      }
    }
    parts.push(box);
  }
  const whole = parts.filter((p) => p.x0 > 0 && p.y0 > 0 && p.x1 < width && p.y1 < height);
  const tall = Math.max(0, ...whole.map((p) => p.y1 - p.y0));
  // Digits are all as tall as each other.
  const digits = whole.filter((p) => p.y1 - p.y0 > tall * 0.8);
  if (tall < 6 || digits.length > 3) return null;
  const box = { x0: Math.min(...digits.map((p) => p.x0)), y0: Math.min(...digits.map((p) => p.y0)), x1: Math.max(...digits.map((p) => p.x1)), y1: Math.max(...digits.map((p) => p.y1)) };
  // A digit cut off by the edge right beside the others: "76" must not be read as 7.
  const cut = parts.some((p) => !whole.includes(p) && p.y0 < box.y1 && p.y1 > box.y0 && p.y1 - p.y0 > tall * 0.4 && Math.max(p.x0 - box.x1, box.x0 - p.x1) < tall * 0.4);
  return cut ? null : box;
}

export const GRID = { w: 60, h: 24 };
/** The ink in a box, stretched to the same grid for every number. */
export function sample(ink, width, box) {
  const out = new Float32Array(GRID.w * GRID.h);
  const [w, h] = [box.x1 - box.x0, box.y1 - box.y0];
  for (let gy = 0; gy < GRID.h; gy++) {
    for (let gx = 0; gx < GRID.w; gx++) {
      const x = Math.max(box.x0, Math.min(box.x1 - 1, box.x0 + ((gx + 0.5) * w) / GRID.w - 0.5));
      const y = Math.max(box.y0, Math.min(box.y1 - 1, box.y0 + ((gy + 0.5) * h) / GRID.h - 0.5));
      const [ix, iy] = [Math.floor(x), Math.floor(y)];
      const [fx, fy] = [x - ix, y - iy];
      const at = (px, py) => ink[Math.min(box.y1 - 1, py) * width + Math.min(box.x1 - 1, px)];
      out[gy * GRID.w + gx] = (at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx) * (1 - fy) + (at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx) * fy;
    }
  }
  return out;
}

const likeness = (a, b) => {
  let [ma, mb] = [0, 0];
  for (let i = 0; i < a.length; i++) { ma += a[i]; mb += b[i]; }
  ma /= a.length; mb /= b.length;
  let [ab, aa, bb] = [0, 0, 0];
  for (let i = 0; i < a.length; i++) { ab += (a[i] - ma) * (b[i] - mb); aa += (a[i] - ma) ** 2; bb += (b[i] - mb) ** 2; }
  return ab / Math.sqrt(aa * bb || 1);
};

/** The number whose drawing is clearly most alike, or null. templates: [{ n, ratio, grid }] */
export function matchNumber(ink, width, height, templates) {
  const box = inkBox(ink, width, height);
  if (!box) return null;
  const ratio = (box.x1 - box.x0) / (box.y1 - box.y0);
  const grid = sample(ink, width, box);
  const ranked = templates
    .filter((t) => Math.abs(t.ratio - ratio) < Math.max(0.2, ratio * 0.14))
    .map((t) => ({ n: t.n, score: likeness(grid, t.grid) - Math.abs(t.ratio / ratio - 1) * 0.5 }))
    .sort((a, b) => b.score - a.score);
  const [first, second] = ranked;
  return first && first.score > 0.62 && first.score - (second?.score ?? 0) > 0.04 ? { n: first.n, score: first.score, second } : null;
}

/** How alike a box of one grey picture and the place moved by dx, dy in another are, -1..1. Beyond the edge it is dark. */
export function alike(a, b, width, { x0, y0, x1, y1 }, dx = 0, dy = 0) {
  let [n, sa, sb, ab, aa, bb] = [0, 0, 0, 0, 0, 0];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++, n++) {
      const u = a[y * width + x];
      const v = x + dx < 0 || x + dx >= width ? 0 : b[(y + dy) * width + x + dx] ?? 0;
      sa += u; sb += v; ab += u * v; aa += u * u; bb += v * v;
    }
  }
  return (ab - (sa * sb) / n) / Math.sqrt((aa - (sa * sa) / n) * (bb - (sb * sb) / n) || 1);
}
