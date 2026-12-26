export const letters = (s) => String(s ?? '').toLowerCase().replace(/[^a-z]/g, '');

export function distance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[b.length];
}

/** 0..1 similarity on letters only, so OCR punctuation noise does not matter. */
export function similarity(a, b) {
  const x = letters(a);
  const y = letters(b);
  if (!x || !y) return 0;
  return 1 - distance(x, y) / Math.max(x.length, y.length);
}

export function bestMatch(text, options, min = 0.75) {
  let best = null;
  for (const option of options) {
    const score = similarity(text, option);
    if (score >= min && (!best || score > best.score)) best = { option, score };
  }
  return best?.option ?? null;
}

// Logos and lines are read as one or two odd characters; they say nothing about the text.
const confidence = (w) => (w.text.trim().length > 2 ? (w.conf ?? 100) : 100);

/**
 * Joins OCR words into runs of text on the same line. Label/value columns stay separate
 * because the gap between them is wide.
 */
export function toSegments(words) {
  const sorted = words
    .filter((w) => w.text.trim() && w.x1 > w.x0 && w.y1 > w.y0)
    .sort((a, b) => a.x0 - b.x0);
  const segments = [];
  for (const w of sorted) {
    const h = w.y1 - w.y0;
    const mid = (w.y0 + w.y1) / 2;
    let target = null;
    for (const s of segments) {
      const last = s.last;
      const lh = Math.max(last.y1 - last.y0, h);
      const gap = w.x0 - s.x1;
      const lastMid = (last.y0 + last.y1) / 2;
      if (Math.abs(lastMid - mid) < lh * 0.5 && gap < lh * 1.1 && gap > -lh * 0.5) {
        if (!target || s.x1 > target.x1) target = s;
      }
    }
    if (target) {
      target.text += ` ${w.text.trim()}`;
      target.x1 = Math.max(target.x1, w.x1);
      target.y0 = Math.min(target.y0, w.y0);
      target.y1 = Math.max(target.y1, w.y1);
      target.conf = Math.min(target.conf, confidence(w));
      target.last = w;
    } else {
      segments.push({ text: w.text.trim(), x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1, conf: confidence(w), last: w });
    }
  }
  return segments
    .map(({ last, ...s }) => ({ ...s, h: s.y1 - s.y0, cy: (s.y0 + s.y1) / 2 }))
    .sort((a, b) => a.y0 - b.y0);
}
