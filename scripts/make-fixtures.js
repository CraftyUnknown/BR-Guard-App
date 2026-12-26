// Regenerates test/fixtures/*.json: OCR words read from game screenshots.
// Usage: node scripts/make-fixtures.js <folder with img1.png ... img6.png>   (needs `npm i --no-save sharp`)
import { writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { createWorker } from 'tesseract.js';
import { channelPass, textColour, wordsFrom } from '../shared/ocr-image.js';
import { readFrame } from '../shared/scan.js';

const dir = process.argv[2];
const worker = await createWorker('eng', 1, { langPath: 'node_modules/@tesseract.js-data/eng/4.0.0_best_int', cacheMethod: 'none' });
await worker.setParameters({ tessedit_pageseg_mode: '11' });
const stops = ['Cuffley', 'Norrington', 'Freston Junction', 'Leaton', 'Belmond Green', 'Avonhill Silverton'].map((name) => ({ name }));

for (let i = 1; i <= 6; i++) {
  const { data, info } = await sharp(`${dir}/img${i}.png`).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const reads = [];
  const colours = [];
  const frame = {
    width: info.width,
    height: info.height,
    colourOf(box) {
      const colour = textColour(data, info.width, box);
      if (colour) colours.push([box, colour]);
      return colour;
    },
    async ocr(rect, target, pass) {
      const w = rect.x1 - rect.x0;
      const crop = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
        .extract({ left: rect.x0, top: rect.y0, width: w, height: rect.y1 - rect.y0 })
        .png()
        .toBuffer();
      const sized = await sharp(crop).resize({ width: target }).raw().toBuffer({ resolveWithObject: true });
      const png = await sharp(Buffer.from(channelPass(sized.data, pass)), { raw: { width: sized.info.width, height: sized.info.height, channels: 1 } }).png().toBuffer();
      const k = w / target;
      const words = wordsFrom((await worker.recognize(png, {}, { blocks: true })).data).map((o) => ({
        ...o,
        x0: Math.round(o.x0 * k + rect.x0), x1: Math.round(o.x1 * k + rect.x0),
        y0: Math.round(o.y0 * k + rect.y0), y1: Math.round(o.y1 * k + rect.y0),
      }));
      reads.push({ look: rect.x1 - rect.x0 === info.width ? 'full' : 'zoom', pass, words });
      return words;
    },
  };
  if (i === 1) {
    const full = { x0: 0, y0: 0, x1: info.width, y1: info.height };
    await Promise.all(['grey', 'min'].map((p) => frame.ocr(full, 2200, p)));
  } else await readFrame(frame, stops);
  writeFileSync(`test/fixtures/screen${i}.json`, JSON.stringify({ width: info.width, height: info.height, reads, colours }));
}
await worker.terminate();
