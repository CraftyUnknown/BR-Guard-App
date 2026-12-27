import { isBehind } from '../../shared/calls.js';
import { departWarnings } from '../../shared/depart.js';
import { alertText, describeDelay, describePast, formatTime, parseTime, ukMinutes, untilStop, zoneShift } from '../../shared/time.js';
import { REPLIES } from './alerts.js';
import { connectionsBox, watchConnections } from './connections.js';
import { h, openDialog, store, toast } from './dom.js';
import { signalView } from './drive.js';
import { openLinkDialog } from './link.js';
import { serverAddress } from './net.js';
import { showRoomCode } from './qr.js';
import { openReport } from './report.js';
import { openTrainScreen } from './stationboard.js';
import { openScanner } from './scanner.js';
import { openSell } from './sell.js';
import { openScans, openShift, recordTicket } from './shift.js';

let showPassed = false;
let currentRoom = null;

export function roomScreen({ room, role, online, act, onEdit, onNewTimetable, onQueue, onSettings, onLeave, notice, drive }) {
  const { stops, next } = room;
  const shift = zoneShift(room.clockOffset);
  const show = (minutes) => formatTime(minutes + shift);
  const guard = role === 'guard';
  const passenger = role === 'passenger';
  const other = guard ? 'driver' : 'guard';
  const upcoming = stops[next];
  const delay = (upcoming ?? stops.at(-1)).delay;
  // A delay that only starts further down the line
  const laterStop = stops.slice(next).find((s) => s.delay !== delay);

  // The first station in the list when those behind the train are hidden
  const behind = stops.filter((s, i) => isBehind(stops, next, i, gameMinutes(room))).length;
  const first = Math.min(behind, stops.length - 1);

  const row = (s, i) => {
    const passed = isBehind(stops, next, i, gameMinutes(room));
    const until = i === next ? h('small.until', {}, untilStop(s, gameMinutes(room), new Date().getSeconds())) : null;
    return h(`li.stop${i === next ? '.next' : ''}${passed ? '.passed' : ''}${i === stops.length - 1 ? '.last' : ''}${s.pass ? '.passing' : ''}${i === first ? '.first' : ''}`, {},
      h(passenger ? 'div.row' : 'button.row', { onclick: passenger ? null : () => stationDialog({ room, index: i, guard, act }) },
        h('span.times', {},
          s.delay ? h('span.new', {}, until, show(s.time + s.delay)) : null,
          h(`span${s.delay ? '.old' : ''}`, {}, s.delay ? null : until, show(s.time)),
        ),
        h('span.dot', { 'aria-hidden': 'true' }),
        h('span.name', {}, h('span', {}, s.name, s.platform ? ' ' : null, s.platformWas ? h('s.platform.was', { 'aria-label': `Changed from platform ${s.platformWas}` }, `P${s.platformWas}`) : null, s.platformWas ? ' ' : null, s.platform ? h(`span.platform${s.platformWas ? '.changed' : ''}`, { 'aria-label': `Platform ${s.platform}` }, `P${s.platform}`) : null), Number.isInteger(s.arrival) ? h('small.arrives', {}, `${passed ? 'Arrived' : 'Arrives'} ${show(s.arrival + (passed ? s.arrived ?? s.delay : s.delay))}`) : null, passed && describePast(s) && !s.pass ? h('small.went', {}, describePast(s)) : null, s.pass ? h('small', {}, 'Passes without stopping') : null, i === next ? h('small', {}, 'Next station') : null, i === stops.length - 1 ? h('small', {}, 'Terminates here') : null),
      ),
      guard && i === next ? connectionsBox(room) : null,
    );
  };

  const lastSent = room.alerts.findLast((a) => (guard && a.from === 'guard') || a.kind === 'reply' || (a.from === role && a.to === 'dispatcher'));
  const toDispatcher = lastSent?.to === 'dispatcher';
  const askDispatcher = () => messageDialog(act, { to: 'dispatcher', watching: room.online.dispatcher });
  const lastLine = !lastSent ? null : h('p.last-sent', {},
    h('span', {}, lastSent.kind === 'reply' ? `${guard ? 'Driver' : 'You'}: ${lastSent.text}` : toDispatcher ? `To dispatcher: ${lastSent.text}` : alertText(lastSent, shift)),
    lastSent.kind === 'reply' && guard ? h(`b${lastSent.text === 'Ready' ? '.seen' : ''}`, {}, new Date(lastSent.at).toTimeString().slice(0, 5)) :
      h(`b${lastSent.seen ? '.seen' : ''}`, {}, lastSent.seen ? `Seen by ${toDispatcher ? 'dispatcher' : other}` : 'Not seen yet'));

  // The trains that follow this one
  const waiting = h('li.waiting', {},
    room.queue.length ? h('h3', {}, room.queue.length === 1 ? 'Next train' : 'Next trains') : null,
    ...room.queue.map((q) => h('div', {},
      h('span', {}, h('strong', {}, `${show(q.stops[q.next].time)} ${q.service}`), ` ${q.stops[q.next].name} to ${q.stops.at(-1).name}`),
      passenger ? null : h('button.quiet', { onclick: () => act({ type: 'unqueue', id: q.id }), 'aria-label': `Remove the ${q.service} to ${q.stops.at(-1).name}` }, '✕'))),
    passenger || !upcoming ? null : h('button.quiet', { onclick: onQueue }, room.queue.length ? 'Add another timetable' : 'Add the next train’s timetable'));

  return h(`div.room.${role}`, {},
    h('header.room-bar', {},
      h('button.code', { onclick: () => showRoomCode(room.code, share), 'aria-label': `Room code ${room.code}. Show QR code` }, h('small', {}, 'Room'), room.code),
      h('div.service', {}, h('strong', {}, room.service), h('span', {}, `to ${stops.at(-1).name}`)),
      passenger ? h('div.clock', {}, ...clockParts(room)) : h('button.quiet.clock', { onclick: () => clockDialog(room, act), title: 'Change the game time' }, ...clockParts(room)),
      h(`p.delay${delay || laterStop ? '.late' : ''}`, {}, delay || !laterStop ? describeDelay(delay) : `${describeDelay(laterStop.delay)} from ${laterStop.name}`),
      h('div.bar-actions', {}, h('button.quiet', { onclick: () => menu({ room, role, act, onSettings, onQueue }) }, 'Menu'), passenger ? null : h('button.quiet', { onclick: onEdit }, 'Edit'), h('button.quiet', { onclick: onLeave }, 'Leave')),
    ),
    !online ? h('p.banner.bad', { role: 'status' }, 'Connection lost. Reconnecting') :
      passenger ? (!room.online.guard && !room.online.driver ? h('p.banner', { role: 'status' }, 'Guard and driver are not connected.') : null) :
      !room.online[other] ? h('p.banner', { role: 'status' }, guard ? 'The driver is not connected. Alerts will wait for them.' : `Waiting for the guard. Share room code ${room.code}.`) : null,
    notice,
    drive,
    h('div.line-tools', {},
      typeof room.doors === 'boolean' ? h(`p.doors${room.doors ? '.open' : ''}`, { role: 'status' }, h('i', { 'aria-hidden': 'true' }, h('b'), h('b')), room.doors ? 'Doors open' : 'Doors closed') : null,
      guard ? signalView(room.signal) : null,
      passenger ? null : h('label.auto-next', {},
        h('input', { type: 'checkbox', checked: room.autoNext, onchange: (e) => act({ type: 'autoNext', on: e.target.checked }) || (e.target.checked = room.autoNext) }),
        'Skip to next station by time'),
      room.online.dispatcher && !passenger ? h('span.following', {}, 'Dispatcher watching') : null,
      room.followingCab ? h('span.following', {}, 'Following the driver’s screen') : null,
      behind > 0 ? h('button.quiet.passed-toggle', { onclick: (e) => { showPassed = !showPassed; e.target.closest('.room').querySelector('.line').classList.toggle('show-passed', showPassed); e.target.textContent = passedLabel(behind); } }, passedLabel(behind)) : null,
    ),
    h(`ol.line${showPassed ? '.show-passed' : ''}`, {}, ...stops.map(row), upcoming ? null : h('li.done', {}, h('p', {}, 'Train terminated'), passenger ? h('p.hint', {}, 'Waiting for the next timetable.') : h('button.primary', { onclick: onNewTimetable }, 'Scan new timetable'), room.report && !passenger ? h('button', { onclick: () => openReport(room.report) }, 'Trip report') : null), waiting),
    role === 'driver' ? h('footer.guard-bar', {},
      lastLine,
      h('div.replies', { role: 'group', 'aria-label': 'Tell the guard' }, ...REPLIES.map((text) => h(`button${lastSent?.kind === 'reply' && lastSent.text === text ? '.chosen' : ''}`, { onclick: () => act({ type: 'reply', text }) && toast(`Guard told: ${text}`) }, text))),
      h('button', { onclick: askDispatcher }, 'Message dispatcher'),
    ) : null,
    guard ? h('footer.guard-bar', {},
      lastLine,
      h('div.guard-actions', {},
        next === stops.length - 1 ? h('button.primary.depart', { onclick: () => act({ type: 'terminate' }) }, `${upcoming.name} - Train terminated`) :
        upcoming ? h('button.primary.depart', { onclick: () => depart(room, next, act) }, `${show(upcoming.time + delay)} ${upcoming.name} - Depart`) : null,
        h('button', { onclick: () => messageDialog(act) }, 'Message driver'),
        h('button', { onclick: askDispatcher }, 'Message dispatcher'),
        h('button', { onclick: () => openScanner(() => currentRoom, act, recordTicket) }, 'Check tickets'),
        h('button', { onclick: () => openSell(currentRoom, act) }, 'Sell ticket'),
      ),
    ) : null,
  );
}

/** Tells the driver to depart, after a look at what speaks against it. */
function depart(room, index, act) {
  const why = departWarnings(room, index, gameMinutes(room), new Date().getSeconds());
  const go = () => act({ type: 'depart', stop: index });
  if (!why.length) return go();
  openDialog((close) => [
    h('h2', {}, 'Not ready to depart?'),
    h('div.warning', {}, ...why.map((w) => h('p', {}, w))),
    h('div.stack', {},
      h('button.primary', { onclick: close }, 'Wait'),
      h('button', { onclick: () => { close(); go(); } }, 'Depart anyway')),
  ], 'sheet');
}

let ended = null; // the open popup
let dismissed = false;

/** Asks the driver, or the guard while there is no driver, for the next train's timetable. */
export function askForTimetable({ room, role, onNewTimetable }) {
  const wanted = !!room?.terminated && (role === 'driver' || (role === 'guard' && !room.online.driver));
  if (!room?.terminated) dismissed = false;
  if (!wanted) {
    ended?.close();
    return;
  }
  // The guard's flashing alerts go first; this follows once they are seen.
  if (ended || dismissed || document.querySelector('.alert')) return;
  ended = openDialog((close) => [
    h('h2', {}, 'Train terminated'),
    h('p', {}, 'Scan the timetable of your next train. It is then updated for everyone in the room.'),
    h('div.stack', {},
      h('button.primary', { onclick: () => { close(); onNewTimetable(); } }, 'Scan new timetable'),
      room.report ? h('button', { onclick: () => openReport(room.report) }, 'Trip report') : null,
      h('button.quiet', { onclick: close }, 'Not now')),
  ], 'sheet');
  ended.addEventListener('close', () => {
    ended = null;
    dismissed = !document.querySelector('.alert');
  });
}

const computerLabel = (d) => (!d.online ? 'PC offline' : d.auto ? 'PC: auto' : 'PC linked');

function menu({ room, role, act, onSettings, onQueue }) {
  const guard = role === 'guard';
  const crew = role !== 'passenger';
  const computer = guard ? room.desktop : room.cab;
  openDialog((close) => {
    const item = (title, text, open) => h('button', { onclick: () => { close(); open(); } }, h('strong', {}, title), h('span', {}, text));
    return [
      h('h2', {}, 'Menu'),
      h('div.menu', {},
        crew ? item('Your shift', guard ? 'Statistics and tickets sold' : 'Trains, stations and punctuality', () => openShift(guard)) : null,
        guard ? item('Scan history', 'Checked tickets with pictures and details', openScans) : null,
        crew && !room.terminated ? item('Next timetable', room.queue.length ? `${room.queue.length} waiting. Add another` : 'Scan it now; it starts when this train terminates', onQueue) : null,
        item('Passenger information', 'The screen inside the train', () => openTrainScreen(() => currentRoom)),
        crew && room.report ? item('Trip report', `${room.report.from} to ${room.report.to}`, () => openReport(room.report)) : null,
        crew ? h('label.option.menu-option', {}, h('input', { type: 'checkbox', checked: room.listed, onchange: (e) => { act({ type: 'listed', on: e.target.checked }) ? store.set('listed', e.target.checked) : (e.target.checked = room.listed); } }), h('strong', {}, 'Show on departure boards'), h('span', {}, 'Times and platforms, for anyone')) : null,
        item('Room code', 'Show the QR code or share a link', () => showRoomCode(room.code, share)),
        crew ? item(computer.linked ? computerLabel(computer) : 'Link PC', guard ? 'Checks tickets and signals the driver' : 'Reads your game screen, shows an overlay', () => computerDialog(room, act, guard)) : null,
        item('Settings', crew ? 'Notifications, read aloud and countdown' : 'Read aloud', onSettings)),
      h('button.quiet', { onclick: close }, 'Close'),
    ];
  }, 'sheet');
}

function computerDialog(room, act, guard) {
  const computer = guard ? room.desktop : room.cab;
  if (!computer.linked) return openLinkDialog(act, guard);
  const what = guard
    ? computer.auto ? 'It is clicking tickets for you. Press F8 on the computer to stop.' : 'Automatic clicking is off. You can switch it on in BR Guard Desktop.'
    : computer.auto ? 'It reads the next station, delay and platform from your game screen.' : 'Reading your game screen is off. You can switch it on in BR Guard Desktop.';
  openDialog((close) => [
    h('h2', {}, computerLabel(computer)),
    h('p', {}, computer.online ? what : 'It will reconnect when BR Guard Desktop is open.'),
    h('div.stack', {}, h('button', { onclick: () => { act({ type: 'unlink' }); close(); } }, 'Unlink computer'), h('button.quiet', { onclick: close }, 'Close')),
  ], 'sheet');
}

const gameMinutes = (room) => ukMinutes() + room.clockOffset;
const gameTime = (room) => formatTime(gameMinutes(room));
/** This device's time with seconds, and the game's below it when they differ. */
const clockParts = (room) => {
  const shift = zoneShift(room.clockOffset);
  const seconds = String(new Date().getSeconds()).padStart(2, '0');
  return [h('strong', {}, `${formatTime(gameMinutes(room) + shift)}:${seconds}`), ...(shift ? [h('small', {}, `Game ${gameTime(room)}`)] : [])];
};
(function tick() {
  const clock = document.querySelector('.clock');
  if (clock && currentRoom) {
    clock.replaceChildren(...clockParts(currentRoom));
    const until = document.querySelector('.until');
    const stop = currentRoom.stops[currentRoom.next];
    if (document.querySelector('.room.guard')) watchConnections(currentRoom);
    // A station that is only passed moves to the passed ones as soon as its minute is over.
    const shown = [...document.querySelectorAll('.line .stop')];
    if (shown.length === currentRoom.stops.length && shown.some((el, i) => !el.classList.contains('passed') && isBehind(currentRoom.stops, currentRoom.next, i, gameMinutes(currentRoom)))) dispatchEvent(new Event('room-redraw'));
    if (until && stop) until.textContent = untilStop(stop, gameMinutes(currentRoom), new Date().getSeconds());
  }
  // Just after each full second, so that none is skipped
  setTimeout(tick, 1005 - (Date.now() % 1000));
})();

/** Stations are skipped by the game's clock, so it has to match. */
function clockDialog(room, act) {
  openDialog((close) => {
    const input = h('input', { value: gameTime(room), inputMode: 'numeric', maxLength: 5, 'aria-label': 'Time in the game' });
    return h('form', { onsubmit: (e) => {
      e.preventDefault();
      const time = parseTime(input.value.replace(/^(\d{1,2})(\d{2})$/, '$1:$2'));
      if (time === null) toast('Enter the time as 16:52.', 'bad');
      else if (act({ type: 'clock', time })) close();
    } },
      h('h2', {}, 'Game time'),
      h('p.hint', {}, 'Times are shown in your own time zone, worked out from the game’s clock, which normally runs on UK time. If the clock at the top of the game shows something else, enter that here.'),
      input,
      h('div.actions', {}, h('button.primary', {}, 'Save'), h('button.quiet', { type: 'button', onclick: close }, 'Cancel')),
    );
  }, 'sheet');
}

const passedLabel = (n) => (showPassed ? 'Hide passed stations' : `Show ${n} passed station${n > 1 ? 's' : ''}`);

// The scanner stays open while the room changes, so it reads the latest state from here.
export const setCurrentRoom = (room) => (currentRoom = room);

function stationDialog({ index, room, guard, act }) {
  const stop = room.stops[index];
  const heading = h('p.dialog-time');
  const arrives = h('p');
  const refresh = () => {
    const delay = (currentRoom ?? room).stops[index]?.delay ?? 0;
    heading.replaceChildren(h(`span${delay ? '.new' : ''}`, {}, formatTime(stop.time + delay + zoneShift((currentRoom ?? room).clockOffset))), h('span.dialog-delay', {}, describeDelay(delay)));
    const { arrival } = (currentRoom ?? room).stops[index] ?? stop;
    arrives.textContent = Number.isInteger(arrival) ? `Arrives ${formatTime(arrival + delay + zoneShift((currentRoom ?? room).clockOffset))}` : '';
  };
  refresh();
  window.addEventListener('room-state', refresh);
  openDialog((close) => {
    const custom = h('input', { type: 'number', step: 1, min: -60, max: 720, inputMode: 'numeric', placeholder: 'Minutes', 'aria-label': 'Custom delay in minutes', required: true });
    const add = (minutes) => act({ type: 'delay', minutes, stop: index });
    return [
      h('h2', {}, stop.name),
      stop.pass ? h('p', {}, 'The train passes this station without stopping.') : null,
      stop.platform ? h('p', {}, `Platform ${stop.platform}`) : null,
      arrives,
      heading,
      h('h3', {}, index < room.stops.length - 1 ? 'Add delay from here on' : 'Add delay'),
      h('div.delay-grid', {}, ...[-5, -1, 1, 5].map((n) => h('button', { type: 'button', onclick: () => add(n) }, `${n > 0 ? '+' : '−'}${Math.abs(n)}`))),
      h('form.custom', { onsubmit: (e) => { e.preventDefault(); add(Math.round(custom.valueAsNumber)); custom.value = ''; } }, custom, h('button', {}, 'Add custom')),
      h('div.stack', {},
        h('button.quiet', { type: 'button', onclick: () => act({ type: 'delay', minutes: 0, reset: true, stop: index }) }, 'Reset to on time from here'),
        index === room.stops.length - 1 ? h('button.primary', { type: 'button', onclick: () => { act({ type: 'terminate' }); close(); } }, 'Train has terminated') :
        guard && !stop.pass ? h('button.primary', { type: 'button', onclick: () => { close(); depart(currentRoom ?? room, index, act); } }, 'Send “Depart” to driver') : null,
        stop.pass ? null : h('button', { type: 'button', onclick: () => { act({ type: 'next', stop: index }); close(); } }, 'Set as next station'),
        h('button.quiet', { type: 'button', onclick: close }, 'Close'),
      ),
    ];
  }, 'sheet').addEventListener('close', () => window.removeEventListener('room-state', refresh));
}

const PRESETS = {
  driver: ['Ready to depart', 'Hold at the platform', 'Doors closing', 'Please call me in chat'],
  dispatcher: ['Signal is red', 'Held at the station', 'Problem with the train', 'Line is blocked', 'Request a new platform'],
};

function messageDialog(act, { to = 'driver', watching = true } = {}) {
  openDialog((close) => {
    const text = h('textarea', { rows: 3, maxLength: 200, placeholder: 'Type a message', 'aria-label': `Message to ${to}`, required: true });
    const send = (value) => {
      if (value.trim() && act({ type: to === 'driver' ? 'message' : 'report', text: value })) {
        toast(watching ? `Sent to ${to}` : 'Saved until a dispatcher follows this train');
        close();
      }
    };
    return h('form', { onsubmit: (e) => { e.preventDefault(); send(text.value); } },
      h('h2', {}, `Message ${to}`),
      watching ? null : h('p.hint', {}, 'No dispatcher is following this train at the moment. Your message waits until one does.'),
      h('div.presets', {}, ...PRESETS[to].map((m) => h('button', { type: 'button', onclick: () => send(m) }, m))),
      text,
      h('div.actions', {}, h('button.primary', {}, 'Send'), h('button.quiet', { type: 'button', onclick: close }, 'Cancel')),
    );
  }, 'sheet');
}

async function share(code) {
  const url = /^https:/.test(serverAddress()) ? `${serverAddress()}/?room=${code}` : undefined;
  try {
    if (navigator.share) await navigator.share({ title: 'BR Guard', text: `Join my train in BR Guard. Room code: ${code}`, url });
    else {
      await navigator.clipboard.writeText(url ?? code);
      toast('Copied. Send it to your partner.');
    }
  } catch (err) {
    if (err?.name !== 'AbortError') toast(`Room code: ${code}`);
  }
}
