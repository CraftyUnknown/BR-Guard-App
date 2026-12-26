/** Dots across the paper of a 58 mm receipt printer. */
export const PAPER_DOTS = 384;
// Small printers have little memory, so a picture is sent in strips.
const STRIP = 128;

/** Turns RGBA pixels, PAPER_DOTS wide, into the bytes that print them (ESC/POS raster picture). */
export function printImage(rgba, height, { feed = 4 } = {}) {
  const across = PAPER_DOTS / 8;
  const out = [0x1b, 0x40]; // start from known settings
  for (let top = 0; top < height; top += STRIP) {
    const rows = Math.min(STRIP, height - top);
    out.push(0x1d, 0x76, 0x30, 0, across & 255, across >> 8, rows & 255, rows >> 8);
    for (let y = top; y < top + rows; y++) {
      for (let x = 0; x < across; x++) {
        let byte = 0;
        for (let bit = 0; bit < 8; bit++) {
          const i = (y * PAPER_DOTS + x * 8 + bit) * 4;
          const light = 0.3 * rgba[i] + 0.59 * rgba[i + 1] + 0.11 * rgba[i + 2];
          if (rgba[i + 3] > 127 && light < 140) byte |= 0x80 >> bit;
        }
        out.push(byte);
      }
    }
  }
  out.push(0x1b, 0x64, feed); // paper on, so that it can be torn off below the ticket
  return Uint8Array.from(out);
}
