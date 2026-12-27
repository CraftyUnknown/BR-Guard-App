import '@fontsource-variable/overpass';
import QRCode from 'qrcode';
import { chooseClick, DECLINE, isOutdated, noTicket, sameTicket, waitFor, withPhone } from '../../shared/auto.js';
import { doorNotice, DoorTracker, findDoors } from '../../shared/doors.js';
import { CabTracker, parseCab, addTimes } from '../../shared/cab.js';
import { findAcceptButton, findKickButton, findRejectButton, sameSpots } from '../../shared/ocr-image.js';
import { readFrame } from '../../shared/scan.js';
import { validateTicket } from '../../shared/ticket.js';
import { DriveTracker, driveAreas, findLamps, parseDistance, parseNamedSignal, parseSignal, signalAspect, signalCorner, signalLetters, signalPlace, signalStep } from '../../shared/drive.js';
import { DEPOTS, STATIONS } from '../../shared/network.js';
import { readTariffs, tariffsNow } from '../../shared/tariffs.js';
import { describeDelay, formatTime, gameToday, zoneShift } from '../../shared/time.js';
import { chime, unlockSound } from '../../web/src/alerts.js';
import { driveView } from '../../web/src/drive.js';
import { h, store, toast } from '../../web/src/dom.js';
import { Connection, normaliseServer, serverAddress } from '../../web/src/net.js';
import { frameFrom, warmUp } from '../../web/src/ocr.js';
import '../../web/src/style.css';
import './desktop.css';
import { readNumber } from './digits.js';
import { readSignalName } from './signalname.js';

const app = document.getElementById('app');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Clicking is always off after a start; only the harmless choices are remembered.
const config = { accept: false, reject: false, smartcard: false, when: 'watch', follow: true, add: true, drive: true, braking: 'normal', brakeSound: true, danger: true, signal: true, overlay: false, corner: 'top', screen: '', ...store.get('desktop') };
Object.assign(config, { accept: false, reject: false, smartcard: false });

let room = null;
let role = 'desktop'; // 'desktop' beside the guard, 'cab' beside the driver
let online = false;
let screens = [];
let verdict = { status: 'reading', reasons: ['No ticket checked yet'] };
const log = [];
const panel = { tariffs: {}, doubts: {}, seenAt: 0, today: null, readAt: 0 };

const anyAuto = () => config.accept || config.reject || config.smartcard;
const remember = () => store.set('desktop', { when: config.when, follow: config.follow, add: config.add, drive: config.drive, braking: config.braking, brakeSound: config.brakeSound, danger: config.danger, signal: config.signal, overlay: config.overlay, corner: config.corner, screen: config.screen });

const connection = new Connection({
  joined(seat) {
    online = true;
    role = seat.role;
    store.set('desktop-seat', seat);
    announce();
  },
  state(next) {
    room = next;
    online = true;
    draw();
  },
  offline() {
    online = false;
    room ? draw() : null;
  },
  error({ code, message }) {
    toast(message, 'bad');
    if (code === 'unlinked' || code === 'no_room') {
      store.set('desktop-seat', null);
      stopClicking();
      room = null;
      pair();
    } else if (['unreachable', 'address', 'replaced'].includes(code)) {
      room = null;
      drawPairing(null);
    }
  },
  other(msg) {
    if (msg.t === 'pair') drawPairing(msg.code);
    if (msg.t === 'desktop-result') note(msg.text);
    if (msg.t === 'decide') decided(msg);
    if (msg.t === 'waiting') waiting = { ...msg, at: Date.now() };
    if (msg.t === 'scan') told = { ...msg, at: Date.now() };
    // Only the guard can tell that there is no fourthcard or who sits in first class, so that always counts.
    if (msg.t === 'scan' && (config.when === 'phone' || msg.card === 'none' || typeof msg.first === 'boolean')) check(told);
  },
});

function announce() {
  // Keys are only listened to while linked to the guard and switched on.
  window.desktop.listen(!!store.get('desktop-seat') && role === 'desktop' && config.signal).catch((err) => {
    console.error(err);
    toast('The signal key cannot be read on this computer.', 'bad');
  });
  window.desktop.arm(anyAuto());
  connection.act({ type: 'auto', on: role === 'cab' ? config.follow : anyAuto() });
}

/** Shows the next station above the game, if switched on. */
function showOverlay() {
  window.desktop.overlay(room && config.overlay ? { room, role, online, drive: freshDrive(), corner: config.corner, screen: config.screen } : null).catch(console.error);
  const now = freshDrive();
  const red = room && role === 'cab' && config.danger && now?.signal?.aspect === 'red';
  window.desktop.danger(red ? { drive: now, screen: config.screen } : null).catch(console.error);
}

function stopClicking() {
  Object.assign(config, { accept: false, reject: false, smartcard: false });
  announce();
}

/** A newer version of this app, above everything else in the window. */
const updateBox = h('div.update', { role: 'status', hidden: true });
document.getElementById('app').before(updateBox);
function showUpdate(update) {
  if (!update) return;
  updateBox.hidden = false;
  const ready = update.state === 'ready';
  updateBox.replaceChildren(
    h('span', {}, ready ? `Version ${update.version} is installed when you close this app.` : `Version ${update.version} is available. This edition cannot update itself.`),
    h('button', { onclick: () => window.desktop.installUpdate() }, ready ? 'Restart now' : 'Open download page'));
}
window.desktop.onUpdate(showUpdate);
window.desktop.update().then(showUpdate);

window.desktop.onSignal(() => role === 'desktop' && config.signal && connection.act({ type: 'signal' }));

window.desktop.onStop(() => {
  stopClicking();
  toast('Automatic clicking stopped');
  if (room) draw();
});

function pair() {
  if (!serverAddress()) return drawPairing(null);
  const seat = store.get('desktop-seat');
  connection.open(seat ? { t: 'join', ...seat } : { t: 'desktop' });
}

async function drawPairing(code) {
  showOverlay();
  const input = h('input', { value: serverAddress(), placeholder: 'https://your-server.example', spellcheck: false, 'aria-label': 'Server address' });
  const link = code && `${serverAddress()}/?link=${code}`;
  const svg = link && (await QRCode.toString(link, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' }));
  const qr = svg && h('img.qr', { src: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`, alt: 'Code that links this computer' });
  app.replaceChildren(
    h('div.home', {},
      h('header', {}, h('h1', {}, 'BR Guard Desktop')),
      qr
        ? h('section.pairing', {}, h('h2', {}, 'Link your phone'), h('p.hint', {}, 'In your room, as guard or driver, tap “Link PC” and scan this code.'), qr, h('p', {}, 'Or type ', h('strong.pair-code', {}, code)))
        : h('p.status.bad', {}, serverAddress() ? 'Not connected to the server.' : 'Set the server address to begin.'),
      h('details.server', { open: !qr }, h('summary', {}, 'Server address'),
        h('form', { onsubmit: (e) => {
          e.preventDefault();
          try {
            store.set('server', normaliseServer(input.value) || null);
            pair();
          } catch {
            toast('That is not a valid address.', 'bad');
          }
        } }, input, h('button', {}, 'Connect')),
        h('p.hint', {}, 'The address of the BR Guard website you use on your phone.')),
    ),
  );
}

function draw() {
  showOverlay();
  const next = room.stops[room.next];
  const option = (key, title, text) =>
    h('label.option', {},
      h('input', { type: 'checkbox', checked: config[key], onchange: (e) => { config[key] = e.target.checked; remember(); announce(); draw(); } }),
      h('strong', {}, title), h('span', {}, text));
  const trigger = (value, text) =>
    h('label.option', {}, h('input', { type: 'radio', name: 'trigger', checked: config.when === value, onchange: () => { config.when = value; remember(); draw(); } }), h('strong', {}, text));

  const screenPicker = () =>
    screens.length > 1 ? h('select', { 'aria-label': 'Screen the game is on', onchange: (e) => { config.screen = e.target.value; remember(); showOverlay(); } }, ...screens.map((s) => h('option', { value: s.id, selected: s.id === config.screen }, s.label))) : null;

  const overlayPart = () => h('section', {}, h('h2', {}, 'Overlay'),
    option('overlay', 'Show the next station above the game', 'Time, delay and new alerts in a small box. Clicks go through to the game. Run Roblox in a window or its normal full screen.'),
    config.overlay ? h('select', { 'aria-label': 'Place of the overlay', onchange: (e) => { config.corner = e.target.value; remember(); draw(); } },
      ...[['top', 'Top centre'], ['top-left', 'Top left'], ['top-right', 'Top right'], ['bottom-left', 'Bottom left']].map(([v, t]) => h('option', { value: v, selected: v === config.corner }, t))) : null);

  const guardParts = () => [
    h(`section.result.${verdict.status}`, { role: 'status' }, h('strong', {}, { valid: 'Valid', invalid: 'Invalid', check: 'Check', reading: 'Waiting' }[verdict.status]), h('p', {}, verdict.reasons.join('. ')),
      holding ? h('p', {}, { card: 'Waiting for the fourthcard. Scan it with the phone, or tap “No Fourthcard” there.', class: 'Waiting for the answer about first class on the phone.', phone: 'Waiting for the phone to check the fourthcard.' }[holding]) : null,
      room.firstArea ? h('p', {}, 'Checking in first class, as set on the phone. Other tickets are declined.') : null,
      verdict.needsCard ? h('button', { onclick: () => check({ status: 'invalid', card: 'none' }, true) }, 'No Fourthcard') : null,
      verdict.needsClass ? h('div.actions', {}, h('button', { onclick: () => check({ status: 'valid', first: true }, true) }, 'In first class'), h('button', { onclick: () => check({ status: 'invalid', first: false }, true) }, 'Not in first class')) : null,
      asked?.open ? h('div.actions', {}, asked.ask.accept ? h('button', { onclick: () => decided({ id: asked.id, accept: true }) }, 'Accept ticket') : null, ...asked.ask.reasons.map((key) => h('button', { onclick: () => decided({ id: asked.id, reason: key }) }, `Decline: ${DECLINE[key]}`))) : null),
    h('section', {}, h('h2', {}, 'Signal to driver'),
      option('signal', 'Send “Depart” when I press Z or Y', 'Only while Roblox is in front, and not while you type in its chat. No other keys are recorded.')),
    overlayPart(),
    h('section', {}, h('h2', {}, 'Click for me'),
      option('accept', 'Accept valid tickets', 'Presses “Accept Ticket”'),
      option('reject', 'Reject invalid tickets', 'Clicks the item that is wrong, then “Reject Ticket”. Passengers without any ticket are sent off the train'),
      option('smartcard', 'Scan smartcards', 'Clicks the card so its details open'),
      h('p.warning', {}, 'Automatic clicking may break Roblox’s or the game’s rules and could cost you your account. Press F8 to stop at any time. Doubtful tickets are always left to you.')),
    h('section', {}, h('h2', {}, 'When to check'),
      trigger('watch', 'Every ticket, by watching this screen'),
      trigger('phone', 'Only when the phone has checked a ticket'),
      screenPicker(),
      h('button', { onclick: () => check(null, true) }, 'Check this screen now')),
    h('section', {}, h('h2', {}, 'Recent'), log.length ? h('ol.log', {}, ...log.map((l) => h('li', {}, h('time', {}, l.at), l.text))) : h('p.hint', {}, 'Nothing yet')),
  ];
  const cabParts = () => [
    h(`section.result.${config.follow && cabNote.ok ? 'valid' : 'reading'}`, { role: 'status' }, h('strong', {}, !config.follow ? 'Off' : cabNote.ok ? 'Following' : 'Looking'), h('p', {}, config.follow ? cabNote.text : 'The room is not updated from this screen')),
    h('section', {}, h('h2', {}, 'Driver’s screen'),
      option('follow', 'Update the room from this screen', 'Reads the station, times, delay and platform from the “Stop at”, “Depart” or “Terminate at” panel, and whether the doors are open from their button. Nothing is clicked.'),
      option('add', 'Add missing stations to the timetable', 'When the panel shows a station that this room’s timetable lacks, it is added with its time and platform.'),
      screenPicker()),
    h('section', {}, h('h2', {}, 'Speed, signal and braking'),
      option('drive', 'Read speed, limit and signals', 'From the speedometer beside the panel and the signal at the bottom right of the game. Shown here, on the driver’s phone and in the overlay.'),
      config.drive ? [
        h('div.drive-box', {}, driveView(freshDrive()) ?? h('p.hint', {}, 'Nothing read yet. The panel with the next station must be visible.')),
        h('label', {}, 'Hint “Brake”', h('select', { onchange: (e) => { config.braking = e.target.value; remember(); } },
          ...[['early', 'Early, for gentle braking'], ['normal', 'Normal'], ['late', 'Late, for hard braking']].map(([v, t]) => h('option', { value: v, selected: v === config.braking }, t)))),
        option('danger', 'Flashing warning for a red signal', 'Large at the top of the game, with the distance counting down: “Signal FT214 - Danger (0.40 mi.)”.'),
        option('brakeSound', 'Sound with the braking hint', 'A short tone on this computer.'),
        h('p.hint', {}, 'The hint is an estimate from speed and distance. It does not know your train’s brakes, gradients or signals it cannot see.'),
      ] : null),
    overlayPart(),
  ];

  app.replaceChildren(
    h('div.desk', {},
      h('header', {},
        h('div', {}, h('strong', {}, `Linked to room ${room.code} as ${role === 'cab' ? 'driver' : 'guard'}`),
          h('span', {}, next ? `Next: ${formatTime(next.time + next.delay + zoneShift(room.clockOffset))} ${next.name}${next.platform ? `, platform ${next.platform}` : ''}. ${describeDelay(next.delay)}` : 'Train terminated')),
        h('button.quiet', { onclick: () => { connection.close(); store.set('desktop-seat', null); stopClicking(); room = null; pair(); } }, 'Unlink')),
      online ? null : h('p.banner.bad', {}, 'Connection lost. Reconnecting'),
      ...(role === 'cab' ? cabParts() : guardParts())),
  );
}

function note(text) {
  log.unshift({ at: new Date().toTimeString().slice(0, 5), text });
  log.length = Math.min(log.length, 12);
  if (room) draw();
}

function record(text) {
  note(text);
  connection.act({ type: 'result', text });
}

/** Takes a picture of the game's screen. */
async function capture() {
  const { width, height, bgra, mask } = await window.desktop.capture(config.screen);
  const rgba = new Uint8ClampedArray(bgra.length);
  for (let i = 0; i < bgra.length; i += 4) {
    rgba[i] = bgra[i + 2];
    rgba[i + 1] = bgra[i + 1];
    rgba[i + 2] = bgra[i];
    rgba[i + 3] = 255;
  }
  if (mask) {
    const [x0, x1] = [mask.x, mask.x + mask.w].map((v) => Math.max(0, Math.min(width, Math.round(v))));
    const [y0, y1] = [mask.y, mask.y + mask.h].map((v) => Math.max(0, Math.min(height, Math.round(v))));
    const black = new Uint32Array(rgba.buffer);
    const none = new Uint32Array(new Uint8Array([0, 0, 0, 255]).buffer)[0];
    for (let y = y0; y < y1; y++) black.fill(none, y * width + x0, y * width + x1);
  }
  let canvas = null;
  return {
    pixels: rgba,
    width,
    height,
    // Only needed for reading; looking for a button is quicker without.
    get canvas() {
      if (canvas) return canvas;
      canvas = h('canvas', { width, height });
      canvas.getContext('2d', { willReadFrequently: true }).putImageData(new ImageData(rgba, width, height), 0, 0);
      return canvas;
    },
  };
}

/** A picture with an open ticket on it, or null. */
async function snap(shot = null) {
  shot ??= await capture();
  const accept = findAcceptButton(shot.pixels, shot.width, shot.height);
  return accept && Object.assign(shot, { accept });
}

async function look(phone, picture) {
  const shot = await snap(picture);
  if (!shot) return null;
  const withPanel = Date.now() - panel.seenAt > 15_000;
  const read = { ...(await readFrame(frameFrom(shot.canvas), room.stops, { withPanel, today: gameToday(panel) })), accept: shot.accept };
  if (Object.keys(read.panel.tariffs ?? {}).length) panel.seenAt = readTariffs(panel.tariffs, read.panel.tariffs, panel.doubts, room.clockOffset) ? 0 : Date.now();
  if (read.panel.today) Object.assign(panel, { today: read.panel.today, readAt: Date.now() });
  if (!isOutdated(phone, closed) && sameTicket(phone, read.fields)) read.fields = withPhone(read.fields, phone ?? {});
  const result = validateTicket(read.fields, { stops: room.stops, next: room.next, skipped: room.skipped, skippedFrom: room.skippedFrom, today: gameToday(panel), tariffs: tariffsNow(panel.tariffs, room.clockOffset), firstArea: room.firstArea === true });
  return { shot, read, result, id: JSON.stringify([read.fields, result.status]) };
}

const middle = (box, shot) => [(box.x0 + box.x1) / 2 / shot.width, (box.y0 + box.y1) / 2 / shot.height];
const seeThrough = (read) => read.fields.kind === 'smartcard';

/**
 * Clicks a box of the ticket and watches the game. When nothing happens, it has missed the click and
 * gets another, as long as it still shows the very same ticket. reacted(shot) tells that it took it.
 * Returns { ok, why, taken }.
 */
async function clickUntil({ shot, read }, box, action, reacted) {
  for (let again = 0; again < 3; again++) {
    const res = await window.desktop.click(config.screen, ...middle(box, shot), again);
    if (!res.ok) return res;
    for (const end = Date.now() + 1100; Date.now() < end;) {
      await wait(60);
      if (reacted(await capture())) return { ok: true, taken: true };
    }
    if (!config[action] || !room) return { ok: true, taken: false };
    const now = await snap();
    if (!now) return { ok: true, taken: true };
    // Something else is open by now, or this one has changed: not to be clicked unread.
    if (!sameSpots(shot, now, read.boxes, seeThrough(read))) return { ok: true, taken: true };
  }
  return { ok: true, taken: false };
}

const rejectButton = (shot) => findRejectButton(shot.pixels, shot.width, shot.height);

/** After the wrong item was clicked: presses "Reject Ticket" at the bottom. True once the button is gone. */
async function pressReject() {
  let pressed = 0;
  let at = 0;
  for (const end = Date.now() + 5000; Date.now() < end; await wait(60)) {
    if (!config.reject || !room) return false;
    const shot = await capture();
    const button = rejectButton(shot);
    if (!button) {
      if (pressed) return true;
      continue;
    }
    // It may not take the first click while it is still fading in.
    if (Date.now() - at < 700) continue;
    if (pressed >= 4) return false;
    const res = await window.desktop.click(config.screen, ...middle(button, shot), pressed);
    if (!res.ok) return false;
    pressed++;
    at = Date.now();
  }
  return false;
}

/** Clicks what was decided and sees it through. now: the latest picture, with that very ticket on it. */
async function answer(first, { action, box, text }, now) {
  const res = action === 'smartcard'
    ? await window.desktop.click(config.screen, ...middle(box, now))
    : await clickUntil(first, box, action, action === 'accept' ? (shot) => !findAcceptButton(shot.pixels, shot.width, shot.height) : rejectButton);
  done.at = Date.now();
  const sentOff = action === 'smartcard' || (res.ok && res.taken && (action === 'accept' || await pressReject()));
  if (sentOff && res.ok && action !== 'smartcard') {
    // Answered, so the next passenger may have the very same ticket.
    if (!(await snap())) [done, counted, told, closed] = [{ id: null, at: 0, tries: 0 }, null, null, Date.now()];
  }
  record(!res.ok ? `Not clicked: ${res.why}` : sentOff ? text : action === 'accept' ? 'The game did not take the click. Press “Accept Ticket” yourself' : `${text}. Press “Reject Ticket” yourself`);
  return res;
}

/** The game says that the passenger has no ticket: sends them off the train. True if this was such a screen. */
async function kickOff(shot) {
  const button = config.reject && findKickButton(shot.pixels, shot.width, shot.height);
  if (!button) return false;
  const [w, h] = [button.x1 - button.x0, button.y1 - button.y0];
  // The button alone is not enough: what is written above it has to be read as well.
  const area = { x0: Math.max(0, button.x0 - w * 0.6), y0: button.y0 - h * 0.9, x1: Math.min(shot.width, button.x1 + w * 0.1), y1: Math.min(shot.height, button.y1 + h * 0.1) };
  if (!noTicket(await frameFrom(shot.canvas).ocr(area, 1000, 'white'))) return false;
  for (let again = 0; again < 3; again++) {
    if (!config.reject || !room) return true;
    const res = await window.desktop.click(config.screen, ...middle(button, shot), again);
    if (!res.ok) {
      record(`Not clicked: ${res.why}`);
      await wait(3000);
      return true;
    }
    for (const end = Date.now() + 1100; Date.now() < end;) {
      await wait(60);
      const now = await capture();
      if (findKickButton(now.pixels, now.width, now.height)) continue;
      record('No ticket: passenger sent off the train');
      return true;
    }
  }
  record('No ticket. Press “Kick Passenger off Train” yourself');
  await wait(5000);
  return true;
}

let asked = null; // the ticket left to the guard: { id, key, first, open }
let questions = Date.now() % 1e9;
let unsure = null;

/** Lets the guard decide about a ticket, on the phone or here. False if there is nothing this computer may click for it. */
function askGuard(first, key, why) {
  // An older server does not pass questions on.
  if (typeof room.firstArea !== 'boolean' || !(config.accept || config.reject)) return false;
  const reasons = config.reject ? Object.keys(DECLINE).filter((k) => first.read.boxes.some((b) => b.key === k)) : [];
  if (!config.accept && !reasons.length) return false;
  const { type, from, to } = first.read.fields;
  const likely = first.result.wrong?.find((k) => reasons.includes(k)) ?? null;
  const ask = { id: ++questions, why, type, from, to, accept: config.accept, reasons, likely };
  asked = { id: ask.id, key, first, ask, open: true };
  connection.act({ type: 'ask', ask });
  note(`Left for you: ${why}`);
  return true;
}

function closeQuestion() {
  if (asked?.open) connection.act({ type: 'ask', ask: null });
  asked = null;
  unsure = null;
}

/** The guard's decision about the ticket it was asked about. */
async function decided({ id, accept, reason }) {
  if (!asked?.open || asked.id !== id) return;
  const { first } = asked;
  const box = accept ? first.read.accept : first.read.boxes.find((b) => b.key === reason);
  if (!box) return;
  asked.open = false;
  connection.act({ type: 'ask', ask: null });
  for (const end = Date.now() + 8000; busy && Date.now() < end;) await wait(50);
  if (busy || !room) return;
  busy = true;
  try {
    const now = await snap();
    if (!now || !sameSpots(first.shot, now, first.read.boxes, seeThrough(first.read))) return record('Not clicked: that ticket is no longer open');
    await answer(first, { action: accept ? 'accept' : 'reject', box, text: accept ? 'Accepted ticket, as you decided' : `Rejected for ${DECLINE[reason].toLowerCase()}, as you decided` }, now);
  } catch (err) {
    console.error(err);
    record('Not clicked: something went wrong. Decide in the game');
  } finally {
    busy = false;
    if (room) draw();
  }
}

let busy = false;
let done = { id: null, at: 0, tries: 0 };
let counted = null;
let told = null; // what the phone said about the ticket on the screen: its answer, the fourthcard, or whether in first class
let waiting = null; // the phone's scanner is open, and what it still asks for
let closed = 0; // when a ticket was last closed on this screen
let shown = { key: null, since: 0 }; // the ticket on the screen
let holding = null;
let gone = 0;

/** One full check: read, decide, make sure nothing changed, then click. phone: { status, card } as checked there. */
async function check(phone = null, manual = false, tries = 20) {
  if (!room || role !== 'desktop') return;
  // Said on this computer itself
  if (phone && !phone.at) phone = told = { ...phone, at: Date.now() };
  if (busy) {
    // The guard's answer must not get lost behind a look that is still going on.
    if (phone && tries > 0) setTimeout(() => check(phone, manual, tries - 1), 250);
    return;
  }
  busy = true;
  const wanted = { ...config };
  try {
    const picture = await capture();
    const first = await look(told, picture);
    if (!first) {
      if (await kickOff(picture)) return;
      // The next passenger may well have the same ticket.
      if (++gone >= 2) {
        done = { id: null, at: 0, tries: 0 };
        counted = null;
        closed = Date.now();
        shown = { key: null, since: 0 };
        holding = null;
        closeQuestion();
        told = null;
      }
      if (manual || phone) {
        verdict = { status: 'reading', reasons: ['No open ticket found on this screen'] };
        draw();
      }
      return;
    }
    gone = 0;
    // What the guard said holds for that one ticket only.
    const key = JSON.stringify(['type', 'from', 'to', 'date'].map((k) => first.read.fields[k]));
    if (shown.key !== key) shown = { key, since: Date.now() };
    if (told && ((told.key && told.key !== key) || isOutdated(told, closed) || !sameTicket(told, first.read.fields))) {
      told = null;
      return;
    }
    if (told && first.read.fields.from && first.read.fields.to) told.key = key;
    if (JSON.stringify(verdict) !== JSON.stringify(first.result)) {
      verdict = first.result;
      draw();
    }
    // Once per ticket, for the statistics on the guard's phone.
    if (first.result.status !== 'reading' && counted !== first.id) {
      counted = first.id;
      const { type, from, to } = first.read.fields;
      connection.act({ type: 'ticket', ticket: { ...first.result, type, from, to } });
    }
    const phoneStatus = told?.status;
    if (asked && asked.key !== key && first.result.status !== 'reading') closeQuestion(); // another ticket
    if (phoneStatus && ['valid', 'invalid'].includes(first.result.status) && first.result.status !== phoneStatus) {
      const why = `The phone says ${phoneStatus}, the screen reads ${first.result.status}${first.result.reasons.length ? `: ${first.result.reasons[0]}` : ''}`;
      if (asked?.key !== key && !askGuard(first, key, why)) {
        asked = { key };
        record(`${why}. Left for you`);
      }
      return draw();
    }
    if (phoneStatus && phoneStatus === first.result.status) closeQuestion(); // they agree after all
    // Once it is left to the guard, the computer does not answer it by itself any more.
    if (asked?.key === key) return;
    // The phone is still asking for the fourthcard or about first class: that comes first.
    const wants = waitFor(waiting, { fields: first.read.fields, result: first.result, since: shown.since, closed, answered: !!phoneStatus });
    if (holding !== wants) {
      holding = wants;
      draw();
    }
    if (wants) {
      // It found nothing wrong with the ticket itself, so this may be misread.
      if (wants !== 'phone' && first.result.status === 'invalid' && !first.result.wrong.every((k) => ['card', 'cardUntil', 'discount', 'class'].includes(k))) askGuard(first, key, `The phone found nothing wrong so far, the screen reads: ${first.result.reasons[0]}`);
      return;
    }
    // Doubtful, and no fourthcard or question about first class would settle it: two looks in a row have to say so.
    if (first.result.status === 'check' && first.read.fields.kind && !first.result.needsCard && !first.result.needsClass) {
      if (unsure !== first.id) unsure = first.id;
      else askGuard(first, key, first.result.reasons.join('. '));
      return draw();
    }
    unsure = null;
    const click = chooseClick(first.read, first.result, config);
    if (!click) return;
    const same = done.id === first.id && Date.now() - done.at < 15_000;
    if (same && (done.tries >= 2 || Date.now() - done.at < 3000)) return;
    // Settings changed while reading: this check no longer counts.
    if (wanted.when !== config.when || !config[click.action] || !wanted[click.action]) return;
    // Reading takes a moment. Make sure the very same ticket is still there before clicking.
    const now = await snap();
    if (!now || !sameSpots(first.shot, now, first.read.boxes, seeThrough(first.read))) return;
    done = { id: first.id, at: Date.now(), tries: same ? done.tries + 1 : 1 };
    const res = await answer(first, click, now);
    draw();
    // A scanned smartcard opens its details: carry straight on and judge them.
    if (res.ok && click.action === 'smartcard') setTimeout(() => check(), 900);
  } catch (err) {
    console.error(err);
    verdict = { status: 'reading', reasons: [err.message.replace(/^Error invoking.*?Error: /, '')] };
    draw();
  } finally {
    busy = false;
  }
}

const LOOKING = { ok: false, text: 'Looking for the panel with the next station on the game screen' };
let cabNote = LOOKING;
let searched = 0;
let searches = 0;
let cabArea = null;
let looks = 0;
let misses = 0;
let sent = { key: null, at: 0 };
const cabTracker = new CabTracker();
const added = new Set();
const doorTracker = new DoorTracker();
const driveTracker = new DriveTracker();
let anchor = null; // where the panel is, which the speedometer stands beside
let signalAt = null; // where the signal's name was found last
let signalMissed = 0;
let signalSpot = null; // the same, but kept as long as lamps are lit there
let signalLook = 0;
const CLOSE = [['grey', 6], ['grey', 2.5], ['light', 6], ['min', 2.5]];
let closeWay = null; // which of these read the last signal
let closeLook = 0;
let nextStop = null; // the station the train is to stop at, while under way
let drive = null;
let driveSent = { key: null, at: 0 };
let driveLooks = 0;
const freshDrive = () => (config.drive && drive && Date.now() - drive.at < 6000 ? drive : null);

/** Reads speed, limit, signal and distance. Quick enough to be done about every second. */
async function followDrive() {
  if (!anchor) return;
  const { canvas, pixels, width, height } = await capture();
  const frame = frameFrom(canvas);
  const areas = driveAreas(anchor, width, height);
  const { unit } = areas;
  const times = [2.5, 3][driveLooks++ % 2];
  const read = (rect, pass) => frame.ocr(rect, ((rect.x1 - rect.x0) * times) / unit, pass);
  const signal = async () => {
    const nameAt = (at) => ({ x0: Math.max(0, Math.round(at.x - 56 * unit)), y0: Math.max(0, Math.round(at.y - 20 * unit)), x1: Math.min(width, Math.round(at.x + 56 * unit)), y1: Math.min(height, Math.round(at.y + 42 * unit)) });
    // Where the name was read as "AVIE0", its digits are found by their shape.
    const spell = async (words, at) => {
      const start = at && signalLetters(words, at);
      const name = start && await readSignalName(canvas, start, unit, start.letters);
      return name ? { name, distance: at.distance, x: at.x, y: start.top, h: at.h } : null;
    };
    // Not even the letters: the distance still tells where the name is. The size is not known exactly, so it varies.
    const shape = async (at) => {
      const name = at && await readSignalName(canvas, { x: at.x, y: at.y + at.h / 2 }, unit * [1, 0.95, 1.05][driveLooks % 3]);
      return name ? { name, ...at } : null;
    };
    const closer = async (at) => {
      const words = await read(nameAt(at), 'grey');
      return parseSignal(words) ?? await spell(words, at) ?? shape(at);
    };
    // No distance anywhere: a signal that shows only its name, below its lamps.
    const named = async (words) => {
      const at = parseNamedSignal(words, (place) => signalAspect(pixels, width, { ...place, unit }), signalAt);
      if (!at || at.name) return at;
      const name = await readSignalName(canvas, { x: at.x, y: at.y + at.h / 2 }, unit, at.letters);
      return name ? { name, distance: null, x: at.x, y: at.y, h: at.h } : null;
    };
    // Dim letters are only legible from close up: below the lit lamps, which are easy to see.
    const belowLamps = async () => {
      for (const lamp of findLamps(pixels, width, height, anchor, unit).slice(0, 2)) {
        const area = { x0: Math.max(0, Math.round(lamp.x - 34 * unit)), y0: Math.round(lamp.y + 3 * unit), x1: Math.min(width, Math.round(lamp.x + 56 * unit)), y1: Math.min(height, Math.round(lamp.y + 98 * unit)) };
        if (area.y1 - area.y0 < 12) continue;
        // The way that worked last, and the others in turn
        const ways = [...new Set([closeWay, closeLook++ % CLOSE.length, closeLook++ % CLOSE.length])].filter((i) => i !== null).slice(0, 2);
        const looks = await Promise.all(ways.map((i) => frame.ocr(area, ((area.x1 - area.x0) * CLOSE[i][1]) / unit, CLOSE[i][0])));
        for (const [n, words] of looks.entries()) {
          const name = parseSignal(words) ?? await spell(words, signalPlace(words)) ?? await named(words);
          if (!name) continue;
          closeWay = ways[n];
          return name;
        }
      }
      return null;
    };
    let found = null;
    let place = null; // a signal whose name was not legible
    const around = signalAt !== null;
    if (around) {
      const area = nameAt(signalAt);
      const words = await read(area, 'grey');
      found = parseSignal(words, signalAt);
      if (!found) {
        // One way of reading often gets the name and the other the distance.
        const more = await read(area, 'light');
        const at = place = signalPlace(words) ?? signalPlace(more);
        found = parseSignal(more, signalAt) ?? await spell([...words, ...more], at) ?? await shape(at) ?? await named(words) ?? await named(more);
      }
    } else {
      const places = [signalCorner(unit, width, height, width, height), signalStep(anchor, unit, width, height, signalLook++), signalStep(anchor, unit, width, height, signalLook++)];
      for (const part of places) {
        if (found) break;
        // Full screen reads best in grey, a small window in light.
        const words = await read(part, part === places[0] ? 'grey' : 'light');
        const at = signalPlace(words);
        place ??= at;
        found = parseSignal(words) ?? (at ? await spell(words, at) ?? await closer(at) : await named(words));
      }
    }
    found ??= await belowLamps();
    if (!found) {
      signalMissed = around ? signalMissed + 1 : 0;
      if (signalMissed > 3) signalAt = null;
      // Lit lamps show that it is there. Only its name is missing.
      for (const at of [place, signalSpot]) {
        const aspect = at && signalAspect(pixels, width, { ...at, unit, alone: true });
        if (!aspect) continue;
        signalSpot = at;
        return { name: null, distance: at === place ? at.distance : null, aspect };
      }
      signalSpot = null;
      return null;
    }
    // One letter before the number is mostly a second one overlooked.
    if (/^[A-Z]\d/.test(found.name)) found = await shape({ ...found, name: undefined }) ?? found;
    signalMissed = 0;
    signalAt = signalSpot = found;
    return { name: found.name, distance: found.distance, aspect: signalAspect(pixels, width, { ...found, unit }) };
  };
  const [speed, limit, distance, next] = await Promise.all([
    areas.speed && readNumber(canvas, areas.speed, 'white'), areas.limit && readNumber(canvas, areas.limit, 'red'),
    areas.distance ? read(areas.distance, driveLooks % 4 < 2 ? 'light' : 'grey').then((words) => parseDistance(words.map((w) => w.text).join(' '))) : null, signal(),
  ]);
  if (!room || role !== 'cab' || !config.drive) return;
  const was = drive;
  const now = Date.now();
  drive = { ...driveTracker.add({ speed: speed?.n ?? null, limit: limit?.n ?? null, distance, signal: next }, { stop: nextStop, timing: config.braking }), at: now };
  if (drive.speed === null && drive.signal === null) drive = null;
  if (config.brakeSound && drive?.brake && drive.brake.level > (was?.brake?.level ?? 0)) chime('soon');
  const red = (d) => d?.signal?.aspect === 'red' && (d.signal.name ?? 'ahead');
  // Named after a moment, it is still the same one.
  if (config.danger && config.brakeSound && red(drive) && red(drive) !== red(was) && (!red(was) || ![red(drive), red(was)].includes('ahead'))) chime('alert');
  const { at, ...told } = drive ?? {};
  const key = JSON.stringify(told);
  if ((key !== driveSent.key || now - driveSent.at > 3000) && (drive || driveSent.key !== '{}') && connection.act({ type: 'drive', drive: drive && told })) driveSent = { key, at: now };
  const box = document.querySelector('.drive-box');
  const view = driveView(freshDrive());
  if (box && view) box.replaceChildren(view);
  showOverlay();
}
let doorBox = null;
let notices = 0;
let doors = { open: null, at: 0 };

/** Tells the room whether the train's doors are open: from the button in the driver's bar, else from the notice above. */
async function followDoors({ pixels, width, height }, frame) {
  let found = null;
  if (doorBox) {
    const near = doorBox.y1 - doorBox.y0;
    found = findDoors(pixels, width, height, { x0: Math.max(0, doorBox.x0 - near), y0: Math.max(0, doorBox.y0 - near), x1: Math.min(width, doorBox.x1 + near), y1: Math.min(height, doorBox.y1 + near) });
  }
  found ??= findDoors(pixels, width, height);
  doorBox = found?.box ?? null;
  const open = found ? doorTracker.icon(found.open)
    : doorTracker.notice(doorNotice(await frame.ocr({ x0: Math.floor(width * 0.3), y0: 0, x1: Math.ceil(width * 0.7), y1: Math.ceil(height * 0.25) }, [1000, 1200, 800][notices++ % 3], 'light')));
  if (!room || role !== 'cab' || (open === doors.open && Date.now() - doors.at < 20_000)) return;
  if (connection.act({ type: 'doors', open })) doors = { open, at: Date.now() };
}

/** Reads the driver's panel: once found, only that part of the screen is looked at. */
async function followCab() {
  try {
    const shot = await capture();
    const { canvas, width, height } = shot;
    const frame = frameFrom(canvas);
    await followDoors(shot, frame);
    if (!room) return;
    const known = [...STATIONS, ...DEPOTS];
    const look = async (rect, target) => {
      const words = await frame.ocr(rect, target, 'light');
      if (rect.x1 - rect.x0 === width) signalAt = parseSignal(words) ?? signalAt;
      const found = parseCab(words, room.stops, known);
      if (!found) return null;
      const { h: line, ...at } = found.times;
      const times = { x0: at.x0, y0: Math.max(0, at.y0), x1: Math.min(width, at.x1), y1: Math.min(height, at.y1) };
      if (times.x1 <= times.x0 || times.y1 <= times.y0) return found;
      return addTimes(found, words, await frame.ocr(times, ((times.x1 - times.x0) * 40) / line, 'light'), room.stops, known);
    };
    let cab = null;
    // The panel grows with the screen; its letters are read best at the size of a 1300 px high one.
    const scale = 1300 / height;
    // What is hard to read at one size often works at another, so they take turns.
    for (let i = 0; cabArea && !cab && i < 3; i++) cab = await look(cabArea, (cabArea.x1 - cabArea.x0) * scale * [1.6, 2, 1.3][looks++ % 3]);
    // It can be anywhere. Reading the whole screen is slow, so that is not done all the time.
    if (!cab && Date.now() - searched > 3000) {
      cab = await look({ x0: 0, y0: 0, x1: width, y1: height }, width * scale * (searches++ % 2 ? 1.3 : 1));
      searched = Date.now();
    }
    if (!room || role !== 'cab') return;
    const { x0, y0, x1, y1, h: line } = cab?.box ?? {};
    if (cab) cabArea = {
      x0: Math.max(0, Math.floor(x0 - line * 3)), y0: Math.max(0, Math.floor(y0 - line * 2)),
      x1: Math.min(width, Math.ceil(x1 + line * 3)), y1: Math.min(height, Math.ceil(y1 + line * 2)),
    };
    if (cab?.anchor) anchor = cab.anchor;
    // Only a stop needs braking for: not a station the train passes, nor the one it stands at.
    if (cab) nextStop = cab.standing || cab.there || cab.passing ? null : cab.station ?? cab.unknown;
    const before = cabNote.text;
    misses = cab ? 0 : misses + 1;
    // A single look without it means little.
    if (!cab) cabNote = cabNote.ok && misses < 3 ? cabNote : LOOKING;
    else if (!cab.station) cabNote = { ok: false, text: `“${cab.unknown}” is not on this room’s timetable` };
    const missing = cabTracker.missing(cab);
    // Each one once: a station taken off by hand stays off.
    const key = missing && `${room.code}:${missing.name}:${missing.time}`;
    if (missing && config.add && room.next < room.stops.length && !added.has(key) && connection.act({ type: 'add', ...missing })) added.add(key);
    const reading = cabTracker.add(cab, room.stops);
    if (reading) {
      const platform = reading.platforms[reading.station];
      cabNote = { ok: true, text: `${cab.standing ? 'Standing at ' : cab.ends ? 'Terminates at ' : cab.passing && room.stops.find((s) => s.name === reading.station)?.pass ? 'Passes ' : ''}${reading.station}${platform ? `, platform ${platform}` : ''}. ${cab.standing ? `Departs ${formatTime(reading.departure ?? room.stops.find((s) => s.name === reading.station).time)}. ` : ''}${describeDelay(reading.delay)}` };
      const key = JSON.stringify([reading.station, reading.delay, reading.there, reading.platforms, reading.arrival, reading.departure]);
      if ((key !== sent.key || Date.now() - sent.at > 20_000) && connection.act({ type: 'cab', ...reading })) sent = { key, at: Date.now() };
    }
    if (before !== cabNote.text) draw();
  } catch (err) {
    console.error(err);
    cabNote = { ok: false, text: err.message.replace(/^Error invoking.*?Error: /, '') };
    draw();
  }
}

(async function watchDrive() {
  for (;;) {
    if (room && online && role === 'cab' && config.follow && config.drive) await followDrive().catch(console.error);
    await wait(700);
  }
})();
addEventListener('pointerdown', unlockSound);
unlockSound();

(async function watch() {
  for (;;) {
    const cab = role === 'cab';
    if (room && online && cab && config.follow) await followCab();
    else if (room && online && !cab && config.when === 'watch') await check();
    await wait(cab ? 1000 : 60);
  }
})();

screens = await window.desktop.screens();
if (!screens.some((s) => s.id === config.screen)) config.screen = screens[0].id;
warmUp();
pair();
