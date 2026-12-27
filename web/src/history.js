import { showDate } from '../../shared/time.js';
import { h, openDialog } from './dom.js';
import { drawMarks } from './marks.js';

const STATUS = { valid: 'Valid', invalid: 'Invalid', check: 'Check' };
const DETAILS = { type: 'Type', from: 'From', to: 'To', date: 'Date', until: 'Valid until', class: 'Class', discount: 'Discount', card: 'Fourthcard', cardUntil: 'Card expiry', passengers: 'Passengers', number: 'Number' };
const DATES = ['date', 'until', 'cardUntil'];
const KEPT = 200; // tickets with pictures
const WIDEST = 1000;

/** What of a ticket is kept, besides its type and stations. */
export const detailsOf = (fields) => Object.fromEntries(Object.keys(DETAILS).filter((k) => fields[k]).map((k) => [k, fields[k]]).concat(fields.noCard ? [['noCard', true]] : [], typeof fields.inFirst === 'boolean' ? [['inFirst', fields.inFirst]] : []));

// Pictures are too big for where the rest of the shift is kept.
let opened = null;
const database = () => (opened ??= new Promise((resolve, reject) => {
  const req = indexedDB.open('brguard', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('scans');
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => { opened = null; reject(req.error); };
}));
async function pictures(mode, use) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('scans', mode);
    const req = use(tx.objectStore('scans'));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

function compress({ canvas, boxes }, wrong) {
  const k = Math.min(1, WIDEST / Math.max(canvas.width, canvas.height));
  const small = document.createElement('canvas');
  small.width = Math.round(canvas.width * k);
  small.height = Math.round(canvas.height * k);
  const c = small.getContext('2d');
  c.drawImage(canvas, 0, 0, small.width, small.height);
  // As in the live scan. Phones show the picture at about 400 pixels; a little finer, as it is smaller there.
  drawMarks(c, boxes, { k, x: 0, y: 0 }, wrong, Math.max(small.width, small.height) / 540);
  return new Promise((resolve) => small.toBlob(resolve, 'image/jpeg', 0.72));
}

let saving = Promise.resolve();
/** Keeps the pictures of a ticket. shots: [{ canvas, boxes }]; wrong: the fields at fault. Later ones replace earlier ones. */
export function savePictures(id, shots, wrong = []) {
  const blobs = Promise.all(shots.map((s) => compress(s, wrong)));
  saving = saving.then(async () => {
    const list = (await blobs).filter(Boolean);
    if (!list.length) return;
    const keys = await pictures('readonly', (s) => s.getAllKeys());
    const old = keys.filter((k) => k !== id).slice(0, -(KEPT - 1));
    await pictures('readwrite', (s) => {
      for (const k of old) s.delete(k);
      s.put(list, id);
    });
  }).catch((err) => console.warn('No picture kept:', err)); // private browsing, or no space: the details are still there
  return saving;
}
export function clearPictures() {
  saving = saving.then(() => pictures('readwrite', (s) => { s.clear(); })).catch(() => {});
}

const clock = (at) => new Date(at).toTimeString().slice(0, 5);
const day = (at) => (new Date(at).toDateString() === new Date().toDateString() ? 'Today' : new Date(at).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }));
const route = (t) => (t.from || t.to ? `${t.from ?? '?'} to ${t.to ?? '?'}` : null);

function openScan(t, urls) {
  const details = { ...t.details, type: t.type, from: t.from, to: t.to };
  const facts = Object.entries(DETAILS).filter(([k]) => details[k]).map(([k, label]) => [label, DATES.includes(k) ? showDate(details[k]) : String(details[k])]);
  if (details.noCard) facts.push(['Fourthcard', 'None shown']);
  if (typeof details.inFirst === 'boolean') facts.push(['Sitting in first class', details.inFirst ? 'Yes' : 'No']);
  openDialog((close) => [
    h('h2', {}, `${STATUS[t.status]} ticket`),
    h('p.hint', {}, `${day(t.at)}, ${clock(t.at)}`),
    urls.length ? h('div.shots', {}, ...urls.map((src, i) => h('img', { src, alt: i ? 'The fourthcard as the camera saw it' : 'The ticket as the camera saw it' })))
      : h('p.hint', {}, t.source === 'phone' ? 'The picture of this scan is no longer kept.' : 'Checked by the linked computer, so there is no camera picture.'),
    t.reasons.length ? h(`p.why.${t.status}`, {}, t.reasons.join('. ')) : null,
    h('dl.details', {}, ...facts.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v)))),
    h('button.quiet', { onclick: close }, 'Close'),
  ], 'sheet');
}

/** Every ticket checked in this shift, newest first. */
export function openHistory(tickets) {
  const urls = new Map();
  const item = (t) => {
    const thumb = h('span.thumb');
    pictures('readonly', (s) => s.get(t.at)).then((blobs) => {
      if (!blobs || !dialog.isConnected) return;
      urls.set(t.at, blobs.map((b) => URL.createObjectURL(b)));
      const img = h('img', { alt: '' });
      img.loading = 'lazy';
      img.src = urls.get(t.at)[0];
      thumb.replaceChildren(img);
    }).catch(() => {});
    return h('li', {}, h('button.scan', { onclick: () => openScan(t, urls.get(t.at) ?? []) },
      thumb,
      h('span.scan-text', {},
        h('span', {}, h(`strong.${t.status}`, {}, STATUS[t.status]), ' ', h('time', {}, clock(t.at))),
        h('span', {}, [t.type, route(t)].filter(Boolean).join(', ') || 'Ticket'),
        t.status === 'valid' || !t.reasons.length ? null : h('small', {}, t.reasons.join('. ')))));
  };
  const list = h('ol.history');
  const more = h('button', { onclick: () => add() }, 'Show more');
  let shown = 0;
  let last = null;
  const add = () => {
    for (const t of tickets.slice(shown, shown + 50)) {
      if (day(t.at) !== last) list.append(h('li.day', {}, last = day(t.at)));
      list.append(item(t));
    }
    shown += 50;
    more.hidden = shown >= tickets.length;
  };
  const dialog = openDialog((close) => [
    h('h2', {}, 'Scan history'),
    h('p.hint', {}, tickets.length ? `Kept on this device only, with pictures of the last ${KEPT} tickets, until you start a new shift.` : 'Tickets you check with the camera or your linked computer appear here.'),
    tickets.length ? list : null, more,
    h('button.quiet', { onclick: close }, 'Close'),
  ], 'sheet');
  dialog.addEventListener('close', () => { for (const u of [...urls.values()].flat()) URL.revokeObjectURL(u); });
  add();
}
