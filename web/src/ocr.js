import { registerPlugin } from '@capacitor/core';
import { locateCards } from '../../shared/locate.js';
import { channelPass, findAcceptButton, inkWidth, isStruckOut, lightText, mergePasses, textColour, wordsFrom } from '../../shared/ocr-image.js';
import { fillGaps, mergeStops, parseTimetable } from '../../shared/timetable.js';
import { isApp } from './net.js';

// In the Android app, ML Kit does the reading; in a browser, Tesseract does.
const NativeOcr = registerPlugin('Ocr');
let pool = null;

/** Several readers, so the cards on a ticket are read at the same time. */
function getPool() {
  pool ??= (async () => {
    const { createWorker, createScheduler } = await import('tesseract.js');
    const base = new URL('./ocr', document.baseURI).href;
    const scheduler = createScheduler();
    const size = Math.max(2, Math.min(4, (navigator.hardwareConcurrency ?? 4) - 1));
    const add = async () => {
      const w = await createWorker('eng', 1, { workerPath: `${base}/worker.min.js`, corePath: base, langPath: base, workerBlobURL: false });
      await w.setParameters({ tessedit_pageseg_mode: '11' });
      scheduler.addWorker(w);
    };
    await add();
    // The first reader is enough to start; the rest join as they get ready.
    for (let i = 1; i < size; i++) add().catch(() => {});
    return scheduler;
  })();
  pool.catch(() => (pool = null));
  return pool;
}

/** Starts loading the reader early so the first scan does not wait for it. */
export const warmUp = () => (isApp ? Promise.resolve() : getPool().catch(() => {}));

export function frameFrom(canvas) {
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let pixels = null;
  const rgba = () => (pixels ??= ctx.getImageData(0, 0, width, height).data);
  let accept;
  return {
    width,
    height,
    passes: isApp ? ['grey'] : ['grey', 'min'], // ML Kit copes with coloured cards by itself
    cards: () => locateCards(rgba(), width, height),
    get accept() {
      return (accept ??= { box: findAcceptButton(rgba(), width, height) }).box;
    },
    struck: (box) => isStruckOut(rgba(), width, box),
    inkWidth: (rect, light) => inkWidth(rgba(), width, rect, light),
    colourOf: (box) => textColour(rgba(), width, box),
    async ocr(rect, target, pass) {
      const w = rect.x1 - rect.x0;
      const out = document.createElement('canvas');
      out.width = Math.max(1, Math.round(target));
      out.height = Math.max(1, Math.round(((rect.y1 - rect.y0) * target) / w));
      const c = out.getContext('2d', { willReadFrequently: true });
      c.imageSmoothingQuality = 'high';
      c.drawImage(canvas, rect.x0, rect.y0, w, rect.y1 - rect.y0, 0, 0, out.width, out.height);
      let words;
      if (isApp) {
        if (pass === 'min') {
          // White letters on an orange card are hard to tell from it, unless only the darkest colour channel is left.
          const image = c.getImageData(0, 0, out.width, out.height);
          const grey = channelPass(image.data, pass);
          for (let i = 0, p = 0; p < grey.length; i += 4, p++) image.data[i] = image.data[i + 1] = image.data[i + 2] = grey[p];
          c.putImageData(image, 0, 0);
        }
        ({ words } = await NativeOcr.recognize({ image: out.toDataURL('image/jpeg', 0.9).split(',')[1] }));
      } else {
        const image = c.getImageData(0, 0, out.width, out.height);
        const grey = pass === 'light' || pass === 'white' ? lightText(image.data, out.width, out.height, { white: pass === 'white' }) : channelPass(image.data, pass);
        for (let i = 0, p = 0; p < grey.length; i += 4, p++) image.data[i] = image.data[i + 1] = image.data[i + 2] = grey[p];
        c.putImageData(image, 0, 0);
        words = wordsFrom((await (await getPool()).addJob('recognize', out, {}, { blocks: true, text: false })).data);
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

/** Reads a photo or screenshot of the Schedule panel or of the driver's timetable. */
export async function readTimetable(file, known) {
  const frame = frameFrom(await canvasFromFile(file));
  const look = async (rect, target, passList = frame.passes) => {
    const passes = await Promise.all(passList.map((p) => frame.ocr(rect, target, p)));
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
    if (rect.x1 - rect.x0 < frame.width * 0.7 || 'left' in rows[0]) {
      // The driver's timetable is see-through, so what is behind it has to be filtered out.
      const seeThrough = !isApp && 'left' in rows[0];
      const closer = await look(rect, Math.min(1800, (rect.x1 - rect.x0) * 2), seeThrough ? [...frame.passes, 'light'] : frame.passes);
      const score = (list) => list.length + list.filter((r) => r.time !== null).length + list.filter((r) => r.platform).length;
      if (seeThrough || 'left' in rows[0]) rows = score(closer) >= score(rows) ? fillGaps(closer, rows) : fillGaps(rows, closer);
      else rows = score(closer) > score(rows) ? closer : mergeStops(rows, closer.filter((c) => rows.some((r) => r.time === null && r.name === c.name)));
    }
  }
  return rows.map(({ name, time, arrival = null, platform = null, pass = false, left, box }) => ({ name, time, arrival, platform, pass, called: left ?? frame.struck(box) }));
}
