import '@fontsource-variable/overpass';
import './style.css';
import { alertText, zoneShift } from '../../shared/time.js';
import { showDriverAlerts, unlockSound } from './alerts.js';
import { h, store, toast } from './dom.js';
import { Connection, isApp, normaliseServer, serverAddress } from './net.js';
import { roomScreen, setCurrentRoom } from './room.js';
import { setupScreen } from './setup.js';

const app = document.getElementById('app');
let screen = 'home';
let role = store.get('role') ?? 'guard';
let room = null;
let online = false;
let pending = null;
let wakeLock = null;
// Set when the phone's own camera app opened the computer's code as a web link.
let linkOnJoin = new URLSearchParams(location.search).get('link');

const show = (el) => app.replaceChildren(el);

const connection = new Connection({
  joined(seat) {
    online = true;
    pending = null;
    role = seat.role;
    store.set('seat', seat);
    if (screen !== 'edit') screen = 'room';
    keepAwake();
  },
  state(next) {
    const before = room;
    room = next;
    online = true;
    setCurrentRoom(room);
    const mine = role === 'guard' ? 'desktop' : 'cab';
    if (before && !before[mine].linked && room[mine].linked) toast('Computer linked');
    if (linkOnJoin) {
      act({ type: 'link', code: linkOnJoin });
      linkOnJoin = null;
    }
    if (screen === 'room') drawRoom();
    window.dispatchEvent(new Event('room-state'));
    if (role === 'driver') showDriverAlerts(room.alerts, (id) => act({ type: 'ack', id }), zoneShift(room.clockOffset));
    else {
      for (const a of room.alerts) {
        if (a.from === 'driver' && !a.seen && !before?.alerts.some((b) => b.id === a.id)) {
          toast(`Driver: ${alertText(a, zoneShift(room.clockOffset))}`);
          act({ type: 'ack', id: a.id });
        }
      }
    }
  },
  other(msg) {
    if (msg.t === 'desktop-result') toast(`Computer: ${msg.text}`);
  },
  offline() {
    online = false;
    if (screen === 'room' && room) drawRoom();
  },
  error({ code, message }) {
    toast(message, 'bad');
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

function act(action) {
  const sent = connection.act(action);
  if (!sent) toast('Not connected. Try again in a moment.', 'bad');
  return sent;
}

function drawRoom() {
  // Keep the list where the reader left it when an update arrives.
  const top = app.querySelector('.line')?.scrollTop ?? 0;
  const moved = Number(app.querySelector('.room')?.dataset.next) !== room.next;
  const el = roomScreen({ room, role, online, act, onEdit: edit, onLeave: leave });
  el.dataset.next = room.next;
  show(el);
  el.querySelector('.line').scrollTop = moved ? 0 : top;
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

function home() {
  screen = 'home';
  room = null;
  setCurrentRoom(null);
  showDriverAlerts([]);
  wakeLock?.release?.().catch(() => {});
  wakeLock = null;
  const seat = store.get('seat');
  const needsServer = isApp && !serverAddress();
  const code = h('input.code-input', {
    value: new URLSearchParams(location.search).get('room')?.toUpperCase().slice(0, 5) ?? '',
    placeholder: 'Room code', maxLength: 5, autocapitalize: 'characters', autocomplete: 'off', spellcheck: false, 'aria-label': 'Room code', required: true,
  });
  const pick = (value, title, text) =>
    h('label.role', {}, h('input', { type: 'radio', name: 'role', value, checked: role === value, onchange: () => { role = value; store.set('role', value); } }), h('strong', {}, title), h('span', {}, text));

  show(h('div.home', {},
    h('header', {}, h('h1', {}, 'BR Guard'), h('p', {}, 'Guard and driver, on the same timetable. A companion for British Railway on Roblox.')),
    isApp ? serverForm(needsServer) : null,
    linkOnJoin ? h('p.banner.card', { role: 'status' }, 'Join or create your room to link your computer.') : null,
    h('fieldset.roles', {}, h('legend', {}, 'You are the'),
      pick('guard', 'Guard', 'Send departures, set delays and check tickets'),
      pick('driver', 'Train driver', 'See the timetable and get the guard’s alerts')),
    h('div.start', {},
      h('form.join', { onsubmit: (e) => { e.preventDefault(); const c = code.value.trim().toUpperCase(); const known = seat?.code === c && seat.role === role ? seat.token : undefined; join(c, role, known); } }, code, h('button', {}, 'Join room')),
      h('button.primary.wide', { onclick: create }, 'Create a room'),
      seat ? h('button.quiet', { onclick: () => join(seat.code, seat.role, seat.token) }, `Return to room ${seat.code} as ${seat.role}`) : null),
  ));
}

function serverForm(open) {
  const input = h('input', { value: serverAddress(), placeholder: 'https://your-server.example', inputMode: 'url', autocapitalize: 'off', spellcheck: false, 'aria-label': 'Server address' });
  return h('details.server', { open }, h('summary', {}, open ? 'Set the server address' : 'Server address'),
    h('form', { onsubmit: (e) => {
      e.preventDefault();
      try {
        store.set('server', normaliseServer(input.value) || null);
        toast('Server address saved');
        home();
      } catch {
        toast('That is not a valid address.', 'bad');
      }
    } }, input, h('button', {}, 'Save')),
    h('p.hint', {}, 'The address of the BR Guard website you and your partner use.'));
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
