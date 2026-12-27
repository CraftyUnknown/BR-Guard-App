import { describeDelay, formatTime, zoneShift } from '../../shared/time.js';
import { h, openDialog, toast } from './dom.js';
import { sharePicture } from './files.js';

const C = { bg: '#0d1b2a', panel: '#15273a', rule: '#38526b', text: '#eef3f7', muted: '#a5b6c5', yellow: '#ffd21f', orange: '#ff9a3d', green: '#7fd6a1' };
const late = (n) => (n ? `${Math.abs(n)} min ${n > 0 ? 'late' : 'early'}` : 'On time');

/** A trip report as a picture, 1080 dots wide. */
async function draw(r) {
  await document.fonts.load('700 40px "Overpass Variable"');
  const W = 1080;
  const M = 64;
  const ROW = 58;
  const facts = [
    ['On time', `${r.stops.filter((s) => s.delay <= 0).length} of ${r.stops.length} stations`],
    ['Average delay', `${Math.round((r.stops.reduce((n, s) => n + s.delay, 0) / r.stops.length) * 10) / 10} min`],
    ['Tickets checked', String(r.tickets.valid + r.tickets.invalid + r.tickets.check)],
    ['Invalid', String(r.tickets.invalid)],
    ['Tickets sold', String(r.sold)],
    ['Messages', String(r.messages)],
  ];
  const top = 640;
  const canvas = h('canvas', { width: W, height: top + r.stops.length * ROW + 110, role: 'img', 'aria-label': describe(r) });
  const c = canvas.getContext('2d');
  const text = (t, x, y, size, colour = C.text, weight = 500, align = 'left', width = W) => {
    c.font = `${weight} ${size}px "Overpass Variable", Arial, sans-serif`;
    c.fillStyle = colour;
    c.textAlign = align;
    c.fillText(t, x, y, width);
  };
  c.fillStyle = C.bg;
  c.fillRect(0, 0, W, canvas.height);
  text('Trip report', M, 104, 38, C.yellow, 700);
  text(new Date(r.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }), W - M, 104, 34, C.muted, 500, 'right');
  text(`${r.from} to ${r.to}`, M, 184, 66, C.text, 800, 'left', W - 2 * M);
  const crew = [r.crew.guard && `Guard ${r.crew.guard}`, r.crew.driver && `Driver ${r.crew.driver}`].filter(Boolean).join('   ');
  text([r.service, crew].filter(Boolean).join('   '), M, 244, 36, C.muted, 500, 'left', W - 2 * M);
  facts.forEach(([label, value], i) => {
    const x = M + (i % 3) * ((W - 2 * M) / 3);
    const y = 344 + Math.floor(i / 3) * 128;
    text(value, x, y, i % 3 === 0 && i < 3 ? 38 : 50, C.text, 750, 'left', 300);
    text(label, x, y + 42, 30, C.muted);
  });
  const shift = zoneShift(r.clockOffset, new Date(r.at));
  const end = top + (r.stops.length - 1) * ROW;
  c.fillStyle = C.text;
  c.fillRect(M + 160, top - 12, 6, end - top);
  r.stops.forEach((s, i) => {
    const y = top + i * ROW;
    text(formatTime(s.time + s.delay + shift), M, y, 38, s.delay > 0 ? C.orange : C.text, 700);
    c.beginPath();
    c.arc(M + 163, y - 13, 12, 0, 7);
    c.fillStyle = C.text;
    c.fill();
    text(s.name + (s.platform ? `  P${s.platform}` : ''), M + 200, y, 38, C.text, 600, 'left', 470);
    text(late(s.delay), W - M, y, 32, s.delay > 0 ? C.orange : C.green, 600, 'right');
  });
  text('BR Guard, companion for British Railway on Roblox', M, canvas.height - 40, 26, C.muted);
  return canvas;
}
const describe = (r) => `${r.service} from ${r.from} to ${r.to}. ${r.stops.map((s) => `${s.name}: ${describeDelay(s.delay)}`).join('. ')}`;

export async function openReport(r) {
  const canvas = await draw(r);
  openDialog((close) => [
    h('h2', {}, 'Trip report'),
    h('div.report', {}, canvas),
    r.counts ? null : h('p.hint', {}, 'This trip was too short for its timetable, so it does not count for statistics.'),
    h('div.stack', {},
      h('button.primary', { onclick: async () => {
        try {
          const how = await sharePicture(canvas, `trip-${new Date(r.at).toISOString().slice(0, 10)}-${r.to.toLowerCase().replace(/[^a-z]+/g, '-')}.png`, `${r.from} to ${r.to}`);
          if (how === 'saved') toast('Picture saved to your downloads');
        } catch (err) {
          console.error(err);
          toast('The picture could not be shared.', 'bad');
        }
      } }, 'Share picture'),
      h('button.quiet', { onclick: close }, 'Close')),
  ], 'sheet');
}
