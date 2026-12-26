// Self-hosts the OCR engine and its language data so nothing loads from a CDN.
import { cpSync, mkdirSync, rmSync } from 'node:fs';

const out = 'web/public/ocr';
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync('node_modules/tesseract.js/dist/worker.min.js', `${out}/worker.min.js`);
for (const v of ['relaxedsimd-lstm', 'simd-lstm', 'lstm']) {
  cpSync(`node_modules/tesseract.js-core/tesseract-core-${v}.wasm.js`, `${out}/tesseract-core-${v}.wasm.js`);
}
cpSync('node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', `${out}/eng.traineddata.gz`);
