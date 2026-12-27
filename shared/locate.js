/**
 * Finds ticket cards by colour. The game dims everything behind an open ticket, so cards are
 * the only large bright blocks. Takes milliseconds, where searching by reading takes a second.
 * Returns { kind: 'card' | 'smartcard', bright, x0, y0, x1, y1 } in picture coordinates.
 */
export function locateCards(rgba, width, height) {
  const step = Math.max(1, width / 480);
  const w = Math.floor(width / step);
  const h = Math.floor(height / step);
  const at = (x, y) => (Math.floor(y * step) * width + Math.floor(x * step)) * 4;

  // How bright "bright" is depends on the camera's exposure.
  const histogram = new Uint32Array(256);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) histogram[Math.max(rgba[at(x, y)], rgba[at(x, y) + 1], rgba[at(x, y) + 2])]++;
  let top = 255;
  for (let seen = 0; top > 0 && (seen += histogram[top]) < w * h * 0.01; ) top--;
  const cut = Math.max(80, top * 0.74);

  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = at(x, y);
      const [r, g, b] = [rgba[i], rgba[i + 1], rgba[i + 2]];
      const acceptGreen = g - r > 40 && g - b > 40;
      if (Math.max(r, g, b) > cut && !acceptGreen) mask[y * w + x] = 1;
    }
  }

  const found = [];
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] !== 1) continue;
    const queue = [start];
    mask[start] = 2;
    let [x0, x1, y0, y1, n, light, blue, vivid] = [w, 0, h, 0, 0, 0, 0, 0];
    while (queue.length) {
      const p = queue.pop();
      const x = p % w;
      const y = (p - x) / w;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      n++;
      const i = at(x, y);
      light += (0.3 * rgba[i] + 0.59 * rgba[i + 1] + 0.11 * rgba[i + 2]) / Math.max(rgba[i], rgba[i + 1], rgba[i + 2]);
      if (rgba[i + 2] - rgba[i] > 90) blue++;
      if (Math.min(rgba[i], rgba[i + 1], rgba[i + 2]) < Math.max(rgba[i], rgba[i + 1], rgba[i + 2]) * 0.5) vivid++;
      for (const [q, ok] of [[p - 1, x > 0], [p + 1, x < w - 1], [p - w, y > 0], [p + w, y < h - 1]]) {
        if (ok && mask[q] === 1) {
          mask[q] = 2;
          queue.push(q);
        }
      }
    }
    const [bw, bh] = [x1 - x0 + 1, y1 - y0 + 1];
    if (bw < w * 0.05) continue;
    const box = { x0: x0 * step, y0: y0 * step, x1: (x1 + 1) * step, y1: (y1 + 1) * step };
    // White lettering on a dark-toned card (blue, brown) needs the other channel pass. So it does on the orange
    // Young Adult card, almost as light as its letters; but not on the pale yellow Youth Saver, whose letters are dark.
    const card = { kind: 'card', bright: light / n > (vivid > n * 0.55 ? 0.89 : 0.78), ...box };
    if (bw / bh > 4) {
      // The smartcard shows as its blue SMARTCARD strip, or with bits of the photo above it.
      if (blue > n * 0.5) found.push({ ...card, kind: 'smartcard' });
    } else if (n > bw * bh * 0.55 && bh > h * 0.07 && bw < w * 0.9 && bw / bh > 0.4) found.push(card);
  }
  return found.sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0)).slice(0, 5);
}
