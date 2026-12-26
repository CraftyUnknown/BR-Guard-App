import QRCode from 'qrcode';
import { PAPER_DOTS, printImage } from '../../shared/escpos.js';
import { lastDay } from '../../shared/sold.js';
import { showDate } from '../../shared/time.js';

const FONT = '"Overpass Variable", Arial, sans-serif';
const EDGE = 8;

/** The ticket as it is printed: one dot per pixel, 384 across. */
export async function drawTicket({ ticket, url }) {
  await document.fonts.load(`700 40px ${FONT}`).catch(() => {});
  const canvas = document.createElement('canvas');
  canvas.width = PAPER_DOTS;
  canvas.height = 1400;
  const c = canvas.getContext('2d', { willReadFrequently: true });
  c.fillStyle = '#fff';
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.fillStyle = '#000';
  c.textBaseline = 'top';
  let y = 6;

  /** Writes text as large as fits on one line, or on two if it would get too small. */
  const text = (value, size, { weight = 600, align = 'left', least = size * 0.7 } = {}) => {
    const set = (px) => (c.font = `${weight} ${px}px ${FONT}`);
    const fits = (t) => c.measureText(t).width <= PAPER_DOTS - EDGE * 2;
    let px = size;
    for (set(px); !fits(value) && px > least; set(--px));
    let lines = [value];
    if (!fits(value)) {
      set((px = size));
      lines = [''];
      for (const word of value.split(' ')) {
        const longer = `${lines.at(-1)} ${word}`.trim();
        if (fits(longer) || !lines.at(-1)) lines[lines.length - 1] = longer;
        else lines.push(word);
      }
    }
    c.textAlign = align;
    for (const line of lines) {
      c.fillText(line, align === 'center' ? PAPER_DOTS / 2 : EDGE, y);
      y += Math.round(px * 1.12);
    }
  };
  const row = (label, value) => {
    c.textAlign = 'left';
    c.font = `500 24px ${FONT}`;
    c.fillText(label, EDGE, y + 2);
    c.textAlign = 'right';
    c.font = `750 26px ${FONT}`;
    c.fillText(value, PAPER_DOTS - EDGE, y);
    y += 36;
  };
  const rule = () => {
    y += 8;
    for (let x = EDGE; x < PAPER_DOTS - EDGE; x += 12) c.fillRect(x, y, 7, 3);
    y += 16;
  };

  // White on black, like the heading of a real ticket
  c.fillRect(0, 0, PAPER_DOTS, 62);
  c.fillStyle = '#fff';
  y = 14;
  text('BR Guard train ticket', 34, { weight: 800, align: 'center' });
  c.fillStyle = '#000';
  y = 78;
  text(ticket.from, 44, { weight: 800 });
  text(ticket.type === 'Return' ? 'to, and back from' : 'to', 24, { weight: 500 });
  text(ticket.to, 44, { weight: 800 });
  rule();
  row('Ticket', `${ticket.type}, ${ticket.class}`);
  row('Passengers', String(ticket.passengers));
  row(ticket.type === 'Return' ? 'Outward' : 'Valid on', showDate(ticket.date));
  if (ticket.type === 'Return') row('Return until', showDate(lastDay(ticket)));
  rule();

  const { modules } = QRCode.create(url, { errorCorrectionLevel: 'M' });
  // Whole dots per square keep the edges sharp; the paper around it is the quiet zone.
  const dots = Math.max(2, Math.floor((PAPER_DOTS - 24) / (modules.size + 4)));
  const left = Math.floor((PAPER_DOTS - modules.size * dots) / 2);
  y += dots * 2;
  for (let r = 0; r < modules.size; r++) for (let k = 0; k < modules.size; k++) if (modules.get(r, k)) c.fillRect(left + k * dots, y + r * dots, dots, dots);
  y += modules.size * dots + dots * 4;

  text(`No. ${ticket.id}`, 26, { weight: 750, align: 'center' });
  const sold = new Date(ticket.sold).toLocaleString('en-GB', { timeZone: 'Europe/London', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  text(`Sold ${sold} UK time`, 22, { weight: 500, align: 'center' });
  text('For the Roblox game only. Not valid for travel.', 19, { weight: 500, align: 'center', least: 15 });
  y += 8;

  const done = document.createElement('canvas');
  done.width = PAPER_DOTS;
  done.height = y;
  done.getContext('2d', { willReadFrequently: true }).drawImage(canvas, 0, 0);
  return done;
}

export const receiptBytes = (canvas) => printImage(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data, canvas.height);
