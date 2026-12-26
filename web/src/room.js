import { describeDelay, formatTime } from '../../shared/time.js';
import { h, openDialog, toast } from './dom.js';
import { openLinkDialog } from './link.js';
import { openScanner } from './scanner.js';

let showPassed = false;

export function roomScreen({ room, role, online, act, onEdit, onLeave }) {
  const { stops, next, delay } = room;
  const guard = role === 'guard';
  const other = guard ? 'driver' : 'guard';
  const upcoming = stops[next];

  const row = (s, i) => {
    const passed = i < next;
    return h(`li.stop${i === next ? '.next' : ''}${passed ? '.passed' : ''}`, {},
      h('button', { onclick: () => stationDialog({ room, index: i, guard, act }) },
        h('span.times', {},
          delay && !passed ? h('span.new', {}, formatTime(s.time + delay)) : null,
          h(`span${delay && !passed ? '.old' : ''}`, {}, formatTime(s.time)),
        ),
        h('span.dot', { 'aria-hidden': 'true' }),
        h('span.name', {}, s.name, i === next ? h('small', {}, 'Next station') : null, i === stops.length - 1 ? h('small', {}, 'Terminates here') : null),
      ),
    );
  };

  const lastSent = guard && room.alerts.filter((a) => a.from === 'guard').at(-1);

  return h(`div.room.${role}`, {},
    h('header.room-bar', {},
      h('button.code', { onclick: () => share(room.code), 'aria-label': `Room code ${room.code}. Share` }, h('small', {}, 'Room'), room.code),
      h('div.service', {}, h('strong', {}, room.service), h('span', {}, `to ${stops.at(-1).name}`)),
      h(`p.delay${delay ? '.late' : ''}`, {}, describeDelay(delay)),
      h('div.bar-actions', {}, guard ? h('button.quiet', { onclick: () => computerDialog(room, act) }, room.desktop.linked ? computerLabel(room.desktop) : 'Link PC') : null, h('button.quiet', { onclick: onEdit }, 'Edit'), h('button.quiet', { onclick: onLeave }, 'Leave')),
    ),
    !online ? h('p.banner.bad', { role: 'status' }, 'Connection lost. Reconnecting') :
      !room.online[other] ? h('p.banner', { role: 'status' }, guard ? 'The driver is not connected. Alerts will wait for them.' : `Waiting for the guard. Share room code ${room.code}.`) : null,
    next > 0 ? h('button.quiet.passed-toggle', { onclick: (e) => { showPassed = !showPassed; e.target.closest('.room').querySelector('.line').classList.toggle('show-passed', showPassed); e.target.textContent = passedLabel(next); } }, passedLabel(next)) : null,
    h(`ol.line${showPassed ? '.show-passed' : ''}`, {}, ...stops.map(row), upcoming ? null : h('li.done', {}, 'All stations called at')),
    guard ? h('footer.guard-bar', {},
      lastSent ? h('p.last-sent', {}, h('span', {}, lastSent.text), h(`b${lastSent.seen ? '.seen' : ''}`, {}, lastSent.seen ? 'Seen by driver' : 'Not seen yet')) : null,
      h('div.guard-actions', {},
        upcoming ? h('button.primary.depart', { onclick: () => act({ type: 'depart', stop: next }) }, `${formatTime(upcoming.time + delay)} ${upcoming.name} - Depart`) : null,
        h('button', { onclick: () => messageDialog(act) }, 'Message driver'),
        h('button', { onclick: () => openScanner(() => currentRoom, act) }, 'Check tickets'),
      ),
    ) : null,
  );
}

const computerLabel = (d) => (!d.online ? 'PC offline' : d.auto ? 'PC: auto' : 'PC linked');

function computerDialog(room, act) {
  if (!room.desktop.linked) return openLinkDialog(act);
  openDialog((close) => [
    h('h2', {}, computerLabel(room.desktop)),
    h('p', {}, !room.desktop.online ? 'It will reconnect when BR Guard Desktop is open.' : room.desktop.auto ? 'It is clicking tickets for you. Press F8 on the computer to stop.' : 'Automatic clicking is off. You can switch it on in BR Guard Desktop.'),
    h('div.stack', {}, h('button', { onclick: () => { act({ type: 'unlink' }); close(); } }, 'Unlink computer'), h('button.quiet', { onclick: close }, 'Close')),
  ], 'sheet');
}

const passedLabel = (n) => (showPassed ? 'Hide passed stations' : `Show ${n} passed station${n > 1 ? 's' : ''}`);

// The scanner stays open while the room changes, so it reads the latest state from here.
let currentRoom = null;
export const setCurrentRoom = (room) => (currentRoom = room);

function stationDialog({ index, room, guard, act }) {
  const stop = room.stops[index];
  const heading = h('p.dialog-time');
  const refresh = () => {
    const delay = currentRoom?.delay ?? 0;
    heading.replaceChildren(h(`span${delay ? '.new' : ''}`, {}, formatTime(stop.time + delay)), h('span.dialog-delay', {}, describeDelay(delay)));
  };
  refresh();
  window.addEventListener('room-state', refresh);
  openDialog((close) => {
    const custom = h('input', { type: 'number', step: 1, min: -60, max: 720, inputMode: 'numeric', placeholder: 'Minutes', 'aria-label': 'Custom delay in minutes', required: true });
    const add = (minutes) => act({ type: 'delay', minutes, stop: index });
    return [
      h('h2', {}, stop.name),
      heading,
      h('h3', {}, 'Add delay'),
      h('div.delay-grid', {}, ...[-5, -1, 1, 5].map((n) => h('button', { type: 'button', onclick: () => add(n) }, `${n > 0 ? '+' : '−'}${Math.abs(n)}`))),
      h('form.custom', { onsubmit: (e) => { e.preventDefault(); add(Math.round(custom.valueAsNumber)); custom.value = ''; } }, custom, h('button', {}, 'Add custom')),
      h('div.stack', {},
        h('button.quiet', { type: 'button', onclick: () => act({ type: 'delay', minutes: 0, reset: true, stop: index }) }, 'Reset to on time'),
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
