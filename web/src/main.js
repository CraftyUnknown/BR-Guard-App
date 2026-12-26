import '@fontsource-variable/overpass';
import './style.css';
import { ticketCode } from '../../shared/sold.js';
import { alertText, formatTime, zoneShift } from '../../shared/time.js';
import { chime, isPopup, showAlerts, unlockSound } from './alerts.js';
import { openDesk } from './desk.js';
import { h, store, toast } from './dom.js';
import { downloadSection } from './downloads.js';
import { Connection, isApp, serverAddress } from './net.js';
import { allowNotifications, canNotify, canSpeak, keepRunning, notifyHere, registerPush, speak } from './notify.js';
import { scanRoom } from './qr.js';
import { askForTimetable, roomScreen, setCurrentRoom } from './room.js';
import { serverButton } from './server.js';
import { openSettings, setSetting, settings } from './settings.js';
import { showScannedTicket } from './sell.js';
import { setupScreen } from './setup.js';
import { recordProgress, recordTicket } from './shift.js';

const app = document.getElementById('app');
let screen = 'home';
let role = store.get('role') ?? 'guard';
let room = null;
let online = false;
let pending = null;
let wakeLock = null;
// Set when the phone's own camera app opened the computer's code as a web link.
let linkOnJoin = new URLSearchParams(location.search).get('link');

let desk = null;
const crew = () => role === 'guard' || role === 'driver';

const show = (el) => app.replaceChildren(el);

const connection = new Connection({
  joined(seat) {
    online = true;
    pending = null;
    role = seat.role;
    store.set('seat', seat);
    if (screen !== 'edit') screen = 'room';
    keepAwake();
    connection.send({ t: 'hidden', on: document.hidden });
    if (crew() && settings().notify) registerPush(act);
  },
  state(next) {
    const before = room;
    room = next;
    online = true;
    setCurrentRoom(room);
    const mine = role === 'guard' ? 'desktop' : 'cab';
    if (before && !before[mine].linked && room[mine].linked) toast('Computer linked');
    if (linkOnJoin && role !== 'passenger') {
      act({ type: 'link', code: linkOnJoin });
      linkOnJoin = null;
    }
    if (screen === 'room') drawRoom();
    window.dispatchEvent(new Event('room-state'));
    const shift = zoneShift(room.clockOffset);
    const upcoming = room.stops[room.next];
    if (crew()) {
      recordProgress(before, room);
      keepRunning(`Room ${room.code} as ${role}`, upcoming ? `Next: ${formatTime(upcoming.time + upcoming.delay + shift)} ${upcoming.name}` : 'Train terminated');
    }
    tellChanges(before, shift);
    if (crew()) handleAlerts();
    if (screen === 'room') askForTimetable({ room, role, onNewTimetable: newTimetable });
  },
  other(msg) {
    if (msg.t === 'desktop-result') toast(`Computer: ${msg.text}`);
    if (msg.t === 'ticket') recordTicket(msg.ticket, { source: 'computer' });
    if (msg.t === 'sold') dispatchEvent(new CustomEvent('ticket-sold', { detail: { ticket: msg.ticket, code: msg.code } }));
    if (msg.t === 'checked') dispatchEvent(new CustomEvent('ticket-checked', { detail: msg }));
    if (msg.t === 'soon' && settings().countdown) {
      const text = `Departure in ${msg.left} seconds: ${msg.name}`;
      chime('soon');
      toast(text, 'info', 6000);
      speak(text);
      notifyHere('Departure soon', text, 'soon');
    }
  },
  offline() {
    online = false;
    if (screen === 'room' && room) drawRoom();
  },
  error({ code, message }) {
    toast(message, 'bad');
    dispatchEvent(new Event('server-error'));
    if (['no_room', 'taken', 'replaced', 'unreachable', 'address'].includes(code) || pending) {
      const wasCreating = pending === 'create';
      pending = null;
      if (code === 'no_room') store.set('seat', null);
      connection.close();
      if (!wasCreating) home();
      else document.querySelector('.setup')?.classList.remove('sending');
    }
  },
});

/** Announces a new timetable, station or delay, on screen and aloud. */
function tellChanges(before, shift) {
  const s = room.stops[room.next];
  const time = s && formatTime(s.time + s.delay + shift);
  const renewed = before && before.version !== room.version && s;
  if (renewed) {
    const text = `Timetable updated - Departure ${time}`;
    // The driver gets the guard's own change as a popup.
    if (!room.alerts.some((a) => a.kind === 'timetable' && isPopup(a, role))) {
      toast(text, 'info', 10_000);
      if (crew()) notifyHere('Next train', text, 'timetable');
    }
    speak(text);
  }
  if (renewed || !before || before.next !== room.next) {
    if (s) speak(`Next station: ${s.name}${s.platform ? `, platform ${s.platform}` : ''}, at ${time}. ${s.delay ? `${Math.abs(s.delay)} minutes ${s.delay > 0 ? 'late' : 'early'}` : ''}`);
    else speak('Train terminated');
  } else if (s && before.stops[before.next].delay !== s.delay) speak(s.delay ? `${Math.abs(s.delay)} minutes ${s.delay > 0 ? 'late' : 'early'}. ${s.name} at ${time}` : 'On time');
}

const handled = new Set(); // alerts already announced here
/** Popups, toasts and notifications for what others sent to this role. */
function handleAlerts() {
  if (!room || !crew()) return;
  const shift = zoneShift(room.clockOffset);
  for (const a of room.alerts.filter((x) => x.to === role && !x.seen)) {
    const text = alertText(a, shift);
    const from = a.from === 'dispatcher' ? 'Dispatcher' : a.from === 'guard' ? 'Guard' : 'Driver';
    const key = `${room.code}:${a.id}`;
    if (!handled.has(key)) {
      handled.add(key);
      notifyHere(from, text, a.kind === 'delay' ? 'delay' : `alert-${a.id}`);
      // Delays and timetables are read out when the room itself changes.
      if (!['delay', 'timetable'].includes(a.kind)) speak(`${from}: ${text}`);
    }
    // Popups wait for a tap. The rest is shown once someone is looking.
    if (isPopup(a, role) || document.hidden || handled.has(`${key}:shown`)) continue;
    handled.add(`${key}:shown`);
    if (a.kind !== 'timetable') toast(`${from}: ${text}`, a.text === 'Problem' ? 'bad' : 'info', a.kind === 'reply' ? 8000 : 4000);
    if (a.kind === 'reply') chime(a.text === 'Problem' ? 'alert' : 'reply');
    act({ type: 'ack', id: a.id });
  }
  showAlerts(room.alerts, role, (id) => act({ type: 'ack', id }), { shift, reply: (text) => act({ type: 'reply', text }) });
}
document.addEventListener('visibilitychange', () => {
  if (!room) return;
  connection.send({ t: 'hidden', on: document.hidden });
  if (!document.hidden) handleAlerts();
});

async function setNotify(on) {
  const allowed = on && (await allowNotifications());
  setSetting('notify', allowed);
  await registerPush(act);
  if (room) connection.handlers.state(room);
  return settings().notify;
}

function settingsDialog() {
  openSettings({
    role, canNotify,
    changes: {
      notify: setNotify,
      countdown: () => { if (settings().notify) registerPush(act); },
      speak: (on) => {
        if (on && !canSpeak) toast('This browser cannot read aloud.', 'bad');
        if (on) speak('Read aloud is on');
        return on && canSpeak;
      },
    },
  });
}

/** Asked once per device, where the question makes sense: in a room. */
function notifyNotice() {
  if (!crew() || !canNotify || settings().notify !== null) return null;
  return h('div.banner.ask', {}, h('span', {}, 'Get alerts while the app is in the background?'),
    h('button.primary', { onclick: () => setNotify(true) }, 'Turn on'),
    h('button.quiet', { onclick: () => { setSetting('notify', false); drawRoom(); } }, 'No'));
}

function act(action) {
  const sent = connection.act(action);
  if (!sent) toast('Not connected. Try again in a moment.', 'bad');
  return sent;
}

addEventListener('room-redraw', () => screen === 'room' && room && drawRoom());

function drawRoom() {
  // Keep the list where the reader left it when an update arrives.
  const top = app.querySelector('.line')?.scrollTop ?? 0;
  const moved = Number(app.querySelector('.room')?.dataset.next) !== room.next;
  const el = roomScreen({ room, role, online, act, onEdit: edit, onNewTimetable: newTimetable, onQueue: queueTimetable, onSettings: settingsDialog, onLeave: leave, notice: notifyNotice() });
  el.dataset.next = room.next;
  show(el);
  el.querySelector('.line').scrollTop = moved ? 0 : top;
}

function queueTimetable() {
  screen = 'edit';
  const back = () => {
    screen = 'room';
    drawRoom();
  };
  show(setupScreen({ heading: 'Next timetable', submitLabel: 'Save for later', initial: { service: room.service, stops: [], next: 0 }, onCancel: back, onSubmit(t) {
    if (!act({ type: 'queue', ...t })) return;
    toast('Saved. It starts when this train terminates.', 'info', 6000);
    back();
  } }));
}

function newTimetable() {
  screen = 'edit';
  const back = () => {
    screen = 'room';
    drawRoom();
  };
  show(setupScreen({ heading: 'New timetable', submitLabel: 'Update for everyone', initial: { service: room.service, stops: [], next: 0 }, onCancel: back, onSubmit: (t) => act({ type: 'timetable', ...t }) && back() }));
}

function edit() {
  screen = 'edit';
  const back = () => {
    screen = 'room';
    drawRoom();
  };
  show(setupScreen({ heading: 'Edit timetable', submitLabel: 'Save timetable', initial: room, onCancel: back, onSubmit: (t) => act({ type: 'timetable', ...t }) && back() }));
}

function leave() {
  if (crew()) connection.act({ type: 'push', sub: null });
  connection.close();
  home();
}

function create() {
  screen = 'setup';
  show(setupScreen({
    heading: 'New room',
    submitLabel: `Create room as ${role}`,
    onCancel: home,
    onSubmit(timetable) {
      unlockSound();
      pending = 'create';
      document.querySelector('.setup').classList.add('sending');
      connection.open({ t: 'create', role, timetable });
    },
  }));
}

function join(code, as, token) {
  unlockSound();
  pending = 'join';
  connection.open({ t: 'join', code, role: as, token });
}

function dispatch(add) {
  unlockSound();
  screen = 'desk';
  desk = openDesk({ add, onLeave: home });
  show(desk.el);
}

function home() {
  screen = 'home';
  desk?.close();
  desk = null;
  keepRunning(null);
  room = null;
  setCurrentRoom(null);
  askForTimetable({ room: null });
  showAlerts([]);
  wakeLock?.release?.().catch(() => {});
  wakeLock = null;
  const seat = store.get('seat');
  const code = h('input.code-input', {
    value: new URLSearchParams(location.search).get('room')?.toUpperCase().slice(0, 5) ?? '',
    placeholder: 'Room code', maxLength: 5, autocapitalize: 'characters', autocomplete: 'off', spellcheck: false, 'aria-label': 'Room code', required: true,
  });
  // What can be started depends on the role: only a crew opens a room, a dispatcher has a desk.
  const createButton = h('button.primary.wide', { onclick: create }, 'Create a room');
  const deskButton = h('button.primary.wide', { onclick: () => dispatch(/^[A-Z2-9]{5}$/i.test(code.value.trim()) ? code.value.trim().toUpperCase() : null) }, 'Open the dispatcher’s desk');
  const scanButton = h('button.wide', { onclick: () => scanRoom((c) => { code.value = c; join(c, role); }) }, 'Scan room code');
  const joinForm = h('form.join', { onsubmit: (e) => { e.preventDefault(); const c = code.value.trim().toUpperCase(); const known = seat?.code === c && seat.role === role ? seat.token : undefined; join(c, role, known); } }, code, h('button', {}, 'Join room'));
  const offer = () => {
    joinForm.hidden = scanButton.hidden = role === 'dispatcher';
    deskButton.hidden = role !== 'dispatcher';
    createButton.hidden = !crew();
  };
  offer();
  const pick = (value, title, text) =>
    h('label.role', {}, h('input', { type: 'radio', name: 'role', value, checked: role === value, onchange: () => { role = value; store.set('role', value); offer(); } }), h('strong', {}, title), h('span', {}, text));

  show(h('div.home', {},
    h('header', {}, h('h1', {}, 'BR Guard'), h('p', {}, 'Guard and driver, on the same timetable. A companion for British Railway on Roblox.')),
    serverButton(),
    linkOnJoin ? h('p.banner.card', { role: 'status' }, 'Join or create your room to link your computer.') : null,
    h('fieldset.roles', {}, h('legend', {}, 'You are the'),
      pick('guard', 'Guard', 'Send departures, set delays and check tickets'),
      pick('driver', 'Train driver', 'See the timetable and get the guard’s alerts'),
      pick('passenger', 'Passenger', 'Follow the train. You cannot change anything'),
      pick('dispatcher', 'Dispatcher', 'See several trains on the map and message their crews')),
    h('div.start', {},
      joinForm, scanButton, deskButton,
      createButton,
      seat ? h('button.quiet', { onclick: () => join(seat.code, seat.role, seat.token) }, `Return to room ${seat.code} as ${seat.role}`) : null),
    isApp ? null : downloadSection(),
  ));
}

async function keepAwake() {
  try {
    if (screen === 'room' && !document.hidden) wakeLock = await navigator.wakeLock?.request('screen');
  } catch {
    /* not supported or low battery */
  }
}
document.addEventListener('visibilitychange', keepAwake);
home();
// Someone scanned a sold ticket with their phone's camera.
const scanned = ticketCode(location.search);
if (scanned) {
  history.replaceState(null, '', location.pathname);
  showScannedTicket(scanned);
}
// A fresh app without an address can do nothing else first.
if (!serverAddress()) document.querySelector('.server-button').click();
