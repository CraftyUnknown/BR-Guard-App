// Regenerates test/fixtures/*.json: OCR words read from game screenshots.
// Usage: node scripts/make-fixtures.js <folder with img1.png ... img6.png>   (needs `npm i --no-save sharp`)
import { existsSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { createWorker } from 'tesseract.js';
import { channelPass, findAcceptButton, lightText, textColour, wordsFrom } from '../shared/ocr-image.js';
import { locateCards } from '../shared/locate.js';
import { readFrame } from '../shared/scan.js';

const dir = process.argv[2];
const worker = await createWorker('eng', 1, { langPath: 'node_modules/@tesseract.js-data/eng/4.0.0_best_int', cacheMethod: 'none' });
await worker.setParameters({ tessedit_pageseg_mode: '11' });
const stops = ['Cuffley', 'Norrington', 'Freston Junction', 'Leaton', 'Belmond Green', 'Avonhill Silverton'].map((name) => ({ name }));

for (let i = 1; i <= 6; i++) {
  const { data, info } = await sharp(`${dir}/img${i}.png`).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const reads = [];
  const colours = [];
  const cards = locateCards(data, info.width, info.height);
  const accept = findAcceptButton(data, info.width, info.height);
  const frame = {
    accept,
    cards: () => cards,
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
      const png = await sharp(Buffer.from(pass === 'light' ? lightText(sized.data, sized.info.width, sized.info.height) : channelPass(sized.data, pass)), { raw: { width: sized.info.width, height: sized.info.height, channels: 1 } }).png().toBuffer();
      const k = w / target;
      const words = wordsFrom((await worker.recognize(png, {}, { blocks: true })).data).map((o) => ({
        ...o,
        x0: Math.round(o.x0 * k + rect.x0), x1: Math.round(o.x1 * k + rect.x0),
        y0: Math.round(o.y0 * k + rect.y0), y1: Math.round(o.y1 * k + rect.y0),
      }));
      reads.push({ rect: Object.values(rect).join(), pass, words });
      return words;
    },
  };
  if (i === 1) {
    const full = { x0: 0, y0: 0, x1: info.width, y1: info.height };
    await Promise.all(['grey', 'min'].map((p) => frame.ocr(full, 2200, p)));
  } else {
    await readFrame(frame, stops); // quick: cards found by colour
    await readFrame({ ...frame, cards: () => [] }, stops); // slow: whole picture searched
  }
  writeFileSync(`test/fixtures/screen${i}.json`, JSON.stringify({ width: info.width, height: info.height, cards, accept, reads, colours }));
}

// The driver's panel, from cab.jpg in the same folder
if (existsSync(`${dir}/cab.jpg`)) {
  const { data, info } = await sharp(`${dir}/cab.jpg`).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const png = await sharp(Buffer.from(lightText(data, info.width, info.height)), { raw: { width: info.width, height: info.height, channels: 1 } }).png().toBuffer();
  const words = wordsFrom((await worker.recognize(png, {}, { blocks: true })).data);
  writeFileSync('test/fixtures/cab.json', JSON.stringify(words));
}
await worker.terminate();
