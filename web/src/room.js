import { alertText, describeDelay, formatTime, parseTime, ukMinutes, untilStop, zoneShift } from '../../shared/time.js';
import { h, openDialog, toast } from './dom.js';
import { openLinkDialog } from './link.js';
import { openScanner } from './scanner.js';

let showPassed = false;
let currentRoom = null;

export function roomScreen({ room, role, online, act, onEdit, onLeave }) {
  const { stops, next } = room;
  const shift = zoneShift(room.clockOffset);
  const show = (minutes) => formatTime(minutes + shift);
  const guard = role === 'guard';
  const other = guard ? 'driver' : 'guard';
  const computer = guard ? room.desktop : room.cab;
  const upcoming = stops[next];
  const delay = (upcoming ?? stops.at(-1)).delay;
  // A delay that only starts further down the line
  const laterStop = stops.slice(next).find((s) => s.delay !== delay);

  const row = (s, i) => {
    const passed = i < next;
    const until = i === next ? h('small.until', {}, untilStop(s, gameMinutes(room))) : null;
    return h(`li.stop${i === next ? '.next' : ''}${passed ? '.passed' : ''}`, {},
      h('button', { onclick: () => stationDialog({ room, index: i, guard, act }) },
        h('span.times', {},
          s.delay && !passed ? h('span.new', {}, until, show(s.time + s.delay)) : null,
          h(`span${s.delay && !passed ? '.old' : ''}`, {}, s.delay ? null : until, show(s.time)),
        ),
        h('span.dot', { 'aria-hidden': 'true' }),
        h('span.name', {}, h('span', {}, s.name, s.platform ? ' ' : null, s.platform ? h('span.platform', { 'aria-label': `Platform ${s.platform}` }, `P${s.platform}`) : null), i === next ? h('small', {}, 'Next station') : null, i === stops.length - 1 ? h('small', {}, 'Terminates here') : null),
      ),
    );
  };

  const lastSent = guard && room.alerts.filter((a) => a.from === 'guard').at(-1);

  return h(`div.room.${role}`, {},
    h('header.room-bar', {},
      h('button.code', { onclick: () => share(room.code), 'aria-label': `Room code ${room.code}. Share` }, h('small', {}, 'Room'), room.code),
      h('div.service', {}, h('strong', {}, room.service), h('span', {}, `to ${stops.at(-1).name}`)),
      h('button.quiet.clock', { onclick: () => clockDialog(room, act), title: 'Change the game time' }, ...clockParts(room)),
      h(`p.delay${delay || laterStop ? '.late' : ''}`, {}, delay || !laterStop ? describeDelay(delay) : `${describeDelay(laterStop.delay)} from ${laterStop.name}`),
      h('div.bar-actions', {}, h('button.quiet', { onclick: () => computerDialog(room, act, guard) }, computer.linked ? computerLabel(computer) : 'Link PC'), h('button.quiet', { onclick: onEdit }, 'Edit'), h('button.quiet', { onclick: onLeave }, 'Leave')),
    ),
    !online ? h('p.banner.bad', { role: 'status' }, 'Connection lost. Reconnecting') :
      !room.online[other] ? h('p.banner', { role: 'status' }, guard ? 'The driver is not connected. Alerts will wait for them.' : `Waiting for the guard. Share room code ${room.code}.`) : null,
    h('div.line-tools', {},
      h('label.auto-next', {},
        h('input', { type: 'checkbox', checked: room.autoNext, onchange: (e) => act({ type: 'autoNext', on: e.target.checked }) || (e.target.checked = room.autoNext) }),
        'Skip to next station by time'),
      room.followingCab ? h('span.following', {}, 'Following the driver’s screen') : null,
      next > 0 ? h('button.quiet.passed-toggle', { onclick: (e) => { showPassed = !showPassed; e.target.closest('.room').querySelector('.line').classList.toggle('show-passed', showPassed); e.target.textContent = passedLabel(next); } }, passedLabel(next)) : null,
    ),
    h(`ol.line${showPassed ? '.show-passed' : ''}`, {}, ...stops.map(row), upcoming ? null : h('li.done', {}, 'All stations called at')),
    guard ? h('footer.guard-bar', {},
      lastSent ? h('p.last-sent', {}, h('span', {}, alertText(lastSent, shift)), h(`b${lastSent.seen ? '.seen' : ''}`, {}, lastSent.seen ? 'Seen by driver' : 'Not seen yet')) : null,
      h('div.guard-actions', {},
        upcoming ? h('button.primary.depart', { onclick: () => act({ type: 'depart', stop: next }) }, `${show(upcoming.time + delay)} ${upcoming.name} - Depart`) : null,
        h('button', { onclick: () => messageDialog(act) }, 'Message driver'),
        h('button', { onclick: () => openScanner(() => currentRoom, act) }, 'Check tickets'),
      ),
    ) : null,
  );
}

const computerLabel = (d) => (!d.online ? 'PC offline' : d.auto ? 'PC: auto' : 'PC linked');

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
    if (until && stop) until.textContent = untilStop(stop, gameMinutes(currentRoom));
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
  const refresh = () => {
    const delay = (currentRoom ?? room).stops[index]?.delay ?? 0;
    heading.replaceChildren(h(`span${delay ? '.new' : ''}`, {}, formatTime(stop.time + delay + zoneShift((currentRoom ?? room).clockOffset))), h('span.dialog-delay', {}, describeDelay(delay)));
  };
  refresh();
  window.addEventListener('room-state', refresh);
  openDialog((close) => {
    const custom = h('input', { type: 'number', step: 1, min: -60, max: 720, inputMode: 'numeric', placeholder: 'Minutes', 'aria-label': 'Custom delay in minutes', required: true });
    const add = (minutes) => act({ type: 'delay', minutes, stop: index });
    return [
      h('h2', {}, stop.name),
      stop.platform ? h('p', {}, `Platform ${stop.platform}`) : null,
      heading,
      h('h3', {}, index < room.stops.length - 1 ? 'Add delay from here on' : 'Add delay'),
      h('div.delay-grid', {}, ...[-5, -1, 1, 5].map((n) => h('button', { type: 'button', onclick: () => add(n) }, `${n > 0 ? '+' : '−'}${Math.abs(n)}`))),
      h('form.custom', { onsubmit: (e) => { e.preventDefault(); add(Math.round(custom.valueAsNumber)); custom.value = ''; } }, custom, h('button', {}, 'Add custom')),
      h('div.stack', {},
        h('button.quiet', { type: 'button', onclick: () => act({ type: 'delay', minutes: 0, reset: true, stop: index }) }, 'Reset to on time from here'),
        guard ? h('button.primary', { type: 'button', onclick: () => { act({ type: 'depart', stop: index }); close(); } }, 'Send “Depart” to driver') : null,
        h('button', { type: 'button', onclick: () => { act({ type: 'next', stop: index }); close(); } }, 'Set as next station'),
        h('button.quiet', { type: 'button', onclick: close }, 'Close'),
      ),
    ];
  }, 'sheet').addEventListener('close', () => window.removeEventListener('room-state', refresh));
}

function messageDialog(act) {
  openDialog((close) => {
    const text = h('textarea', { rows: 3, maxLength: 200, placeholder: 'Type a message', 'aria-label': 'Message to driver', required: true });
    const send = (value) => {
      if (value.trim() && act({ type: 'message', text: value })) {
        toast('Sent to driver');
        close();
      }
    };
    return h('form', { onsubmit: (e) => { e.preventDefault(); send(text.value); } },
      h('h2', {}, 'Message driver'),
      h('div.presets', {}, ...['Ready to depart', 'Hold at the platform', 'Doors closing', 'Please call me in chat'].map((m) => h('button', { type: 'button', onclick: () => send(m) }, m))),
      text,
      h('div.actions', {}, h('button.primary', {}, 'Send'), h('button.quiet', { type: 'button', onclick: close }, 'Cancel')),
    );
  }, 'sheet');
}

async function share(code) {
  const url = location.protocol === 'https:' && location.hostname !== 'localhost' ? `${location.origin}/?room=${code}` : undefined;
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
