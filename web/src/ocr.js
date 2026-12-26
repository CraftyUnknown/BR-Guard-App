import { registerPlugin } from '@capacitor/core';
import { channelPass, isStruckOut, mergePasses, textColour, wordsFrom } from '../../shared/ocr-image.js';
import { mergeStops, parseTimetable } from '../../shared/timetable.js';
import { isApp } from './net.js';

// In the Android app, ML Kit does the reading; in a browser, Tesseract does.
const NativeOcr = registerPlugin('Ocr');
let workers = null;

function getWorkers() {
  workers ??= (async () => {
    const { createWorker } = await import('tesseract.js');
    const base = new URL('./ocr', document.baseURI).href;
    const make = async () => {
      const w = await createWorker('eng', 1, { workerPath: `${base}/worker.min.js`, corePath: base, langPath: base, workerBlobURL: false });
      await w.setParameters({ tessedit_pageseg_mode: '11' });
      return w;
    };
    const [grey, min] = await Promise.all([make(), make()]);
    return { grey, min };
  })();
  workers.catch(() => (workers = null));
  return workers;
}

/** Starts loading the reader early so the first scan does not wait for it. */
export const warmUp = () => (isApp ? Promise.resolve() : getWorkers().catch(() => {}));

export function frameFrom(canvas) {
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let pixels = null;
  const rgba = () => (pixels ??= ctx.getImageData(0, 0, width, height).data);
  return {
    width,
    height,
    struck: (box) => isStruckOut(rgba(), width, box),
    colourOf: (box) => textColour(rgba(), width, box),
    async ocr(rect, target, pass) {
      if (isApp && pass === 'min') return [];
      const w = rect.x1 - rect.x0;
      const out = document.createElement('canvas');
      out.width = Math.max(1, Math.round(target));
      out.height = Math.max(1, Math.round(((rect.y1 - rect.y0) * target) / w));
      const c = out.getContext('2d', { willReadFrequently: true });
      c.imageSmoothingQuality = 'high';
      c.drawImage(canvas, rect.x0, rect.y0, w, rect.y1 - rect.y0, 0, 0, out.width, out.height);
      let words;
      if (isApp) {
        ({ words } = await NativeOcr.recognize({ image: out.toDataURL('image/jpeg', 0.9).split(',')[1] }));
      } else {
        const image = c.getImageData(0, 0, out.width, out.height);
        const grey = channelPass(image.data, pass);
        for (let i = 0, p = 0; p < grey.length; i += 4, p++) image.data[i] = image.data[i + 1] = image.data[i + 2] = grey[p];
        c.putImageData(image, 0, 0);
        const worker = (await getWorkers())[pass];
        words = wordsFrom((await worker.recognize(out, {}, { blocks: true, text: false })).data);
      }
      const k = w / out.width;
      return words.map((o) => ({ ...o, x0: o.x0 * k + rect.x0, x1: o.x1 * k + rect.x0, y0: o.y0 * k + rect.y0, y1: o.y1 * k + rect.y0 }));
    },
  };
}

export async function canvasFromFile(file, max = 2900) {
  const bitmap = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * k);
  canvas.height = Math.round(bitmap.height * k);
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas;
}

/** Reads a photo or screenshot of the Schedule panel. */
export async function readTimetable(file, known) {
  const frame = frameFrom(await canvasFromFile(file));
  const look = async (rect, target) => {
    const passes = await Promise.all(['grey', 'min'].map((p) => frame.ocr(rect, target, p)));
    return parseTimetable(mergePasses(passes), known);
  };
  let rows = await look({ x0: 0, y0: 0, x1: frame.width, y1: frame.height }, 2200);
  if (rows.length) {
    // Look again, closer, at the panel: catches rows that were too small the first time.
    const h = Math.max(...rows.map((r) => r.box.y1 - r.box.y0));
    const rect = {
      x0: Math.max(0, Math.floor(Math.min(...rows.map((r) => r.box.x0)) - h * 4)),
      y0: Math.max(0, Math.floor(rows[0].box.y0 - h * 5)),
      x1: Math.min(frame.width, Math.ceil(Math.max(...rows.map((r) => r.box.x1)) + h * 16)),
      y1: Math.min(frame.height, Math.ceil(rows.at(-1).box.y1 + h * 5)),
    };
    if (rect.x1 - rect.x0 < frame.width * 0.7) {
      const closer = await look(rect, Math.min(1800, (rect.x1 - rect.x0) * 2));
      const score = (list) => list.length + list.filter((r) => r.time !== null).length;
      rows = score(closer) > score(rows) ? closer : mergeStops(rows, closer.filter((c) => rows.some((r) => r.time === null && r.name === c.name)));
    }
  }
  return rows.map(({ name, time, box }) => ({ name, time, called: frame.struck(box) }));
}
