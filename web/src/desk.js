import { findConflicts } from '../../shared/conflicts.js';
import { ASPECTS } from '../../shared/drive.js';
import { describeDelay, formatTime, ukMinutes, untilStop, zoneShift } from '../../shared/time.js';
import { chime } from './alerts.js';
import { h, openDialog, store, toast } from './dom.js';
import { createMap } from './map.js';
import { Connection } from './net.js';
import { scanRoom } from './qr.js';

const from = (a) => (a.from === 'guard' ? 'Guard' : 'Driver');
const clockTime = (at) => new Date(at).toTimeString().slice(0, 5);
const PRESETS = ['Hold at the next station', 'Continue at normal speed', 'Expect a delay', 'Line ahead is clear', 'Report your position'];

/** The dispatcher's desk: several trains on the network map. Returns { el, close }. */
export function openDesk({ add = null, onLeave }) {
  const codes = new Set(store.get('desk') ?? []);
  if (add) codes.add(add);
  const trains = new Map();
  const cards = new Map();
  const replies = new Map();
  const announced = new Set(); // messages from crews that were already shown
  const warned = new Set(); // conflicts that were already announced
  let open = null;
  let online = false;

  const map = createMap({ onSelect: (code) => choose(code) });
  const banner = h('p.banner', { role: 'status' }, 'Connecting');
  const clock = h('div.clock');
  const list = h('ol.trains');
  const code = h('input.code-input', { placeholder: 'Room code', maxLength: 5, autocapitalize: 'characters', autocomplete: 'off', spellcheck: false, 'aria-label': 'Room code of a train', required: true });
  const all = h('button', { onclick: () => write([...trains.keys()]) }, 'Message all');

  const remember = () => store.set('desk', codes.size ? [...codes] : null);
  const connection = new Connection({
    joined() {},
    state() {},
    offline() {
      online = false;
      draw();
    },
    error({ code: why, message }) {
      toast(message, 'bad');
      if (['unreachable', 'address'].includes(why)) onLeave();
    },
    other(msg) {
      if (msg.t === 'board') {
        online = true;
        connection.steady();
        for (const c of msg.missing) {
          codes.delete(c);
          toast(`Room ${c} does not exist any more.`, 'bad');
        }
        remember();
      } else if (msg.t === 'train') {
        if (!codes.has(msg.room.code)) return; // removed a moment ago
        const reply = msg.room.alerts.findLast((a) => a.kind === 'reply');
        const known = replies.get(msg.room.code);
        if (reply && known !== undefined && reply.id !== known) {
          toast(`${numberOf(msg.room.code)}: Driver says ${reply.text}`);
          chime('reply');
        }
        replies.set(msg.room.code, reply?.id ?? null);
        trains.set(msg.room.code, msg.room);
        const fresh = unread(msg.room).filter((a) => !announced.has(`${msg.room.code}:${a.id}`));
        for (const a of fresh) announced.add(`${msg.room.code}:${a.id}`);
        if (fresh.length) chime('alert');
      } else if (msg.t === 'gone') remove(msg.code);
      else if (msg.t === 'sent') toast(msg.trains === 1 ? 'Sent to guard and driver' : `Sent to ${msg.trains} trains`);
      draw();
    },
  });

  const unread = (room) => room.alerts.filter((a) => a.to === 'dispatcher' && !a.seen);
  const seen = (c) => connection.send({ t: 'seen', codes: [c] }) || toast('Not connected. Try again in a moment.', 'bad');
  // A train keeps its number for as long as it is on the desk.
  const numberOf = (c) => [...codes].indexOf(c) + 1;
  const watch = (c) => {
    if (codes.has(c)) return toast(`Room ${c} is already on your desk.`);
    codes.add(c);
    connection.first.codes = [...codes];
    if (!connection.send({ t: 'watch', codes: [c] })) toast('Not connected. The train is added once you are back online.', 'bad');
  };
  const remove = (c) => {
    connection.send({ t: 'unwatch', codes: [c] });
    codes.delete(c);
    trains.delete(c);
    replies.delete(c);
    connection.first.codes = [...codes];
    remember();
    draw();
  };
  function choose(c) {
    open = c;
    map.focus(c);
    draw();
    cards.get(c)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function write(to) {
    openDialog((close) => {
      const text = h('textarea', { rows: 3, maxLength: 200, placeholder: 'Type a message', 'aria-label': 'Message to the crew', required: true });
      const send = (value) => {
        if (!value.trim()) return;
        if (connection.send({ t: 'dispatch', codes: to, text: value })) {
          for (const c of to) if (trains.has(c) && unread(trains.get(c)).length && to.length === 1) seen(c);
          close();
        }
        else toast('Not connected. Try again in a moment.', 'bad');
      };
      return h('form', { onsubmit: (e) => { e.preventDefault(); send(text.value); } },
        h('h2', {}, to.length === 1 ? `Message train ${numberOf(to[0])}` : `Message ${to.length} trains`),
        h('p.hint', {}, 'Guard and driver both get it as a full-screen alert.'),
        h('div.presets', {}, ...PRESETS.map((m) => h('button', { type: 'button', onclick: () => send(m) }, m))),
        text,
        h('div.actions', {}, h('button.primary', {}, 'Send'), h('button.quiet', { type: 'button', onclick: close }, 'Cancel')));
    }, 'sheet');
  }

  /** What the crew of one train wrote and nobody has answered yet. */
  const inbox = (room) => h('li.from-crew', {},
    h(`b.number`, {}, String(numberOf(room.code))),
    h('div', {}, ...unread(room).map((a) => h('p', {}, h('strong', {}, `${from(a)}: `), a.text, h('small', {}, ` ${clockTime(a.at)}`)))),
    h('div.actions', {}, h('button.primary', { onclick: () => write([room.code]) }, 'Reply'), h('button', { onclick: () => seen(room.code) }, 'OK')));

  /** Two trains that need one platform at the same time, within the next hour. */
  const conflict = (c) => h('li.conflict', {},
    h('strong', {}, `${formatTime(c.from + zoneShift())} ${c.station}, platform ${c.platform}`),
    h('p', {}, `Trains ${numberOf(c.a)} and ${numberOf(c.b)} need it at the same time.`),
    h('div.actions', {}, h('button', { onclick: () => write([c.a]) }, `Message ${numberOf(c.a)}`), h('button', { onclick: () => write([c.b]) }, `Message ${numberOf(c.b)}`)));

  function card(room, at) {
    const shift = zoneShift(room.clockOffset);
    const next = room.stops[room.next];
    const delay = (next ?? room.stops.at(-1)).delay;
    const sent = room.alerts.filter((a) => a.from === 'dispatcher');
    const last = sent.at(-1);
    const seen = last && ['guard', 'driver'].filter((to) => sent.some((a) => a.to === to && a.text === last.text && a.at === last.at && a.seen));
    const reply = room.alerts.findLast((a) => a.kind === 'reply');
    const told = room.alerts.findLast((a) => a.to === 'dispatcher');
    const where = room.terminated ? 'Terminated' : !at ? 'Stations are not on the map' : at.at ? `At ${at.at}` : `Between ${at.from} and ${at.to}`;
    const second = Math.floor(Date.now() / 1000) % 60;
    return h(`li${open === room.code ? '.open' : ''}`, {},
      h('button.train-card', { onclick: () => choose(room.code), 'aria-expanded': String(open === room.code) },
        h(`b.number${delay > 0 ? '.late' : ''}`, {}, String(numberOf(room.code))),
        h('span', {}, h('strong', {}, `${room.service} to ${room.stops.at(-1).name}`), h('span', {}, where)),
        h(`span.card-delay${delay > 0 ? '.late' : ''}`, {}, delay ? `${delay > 0 ? '+' : '−'}${Math.abs(delay)} min` : 'On time')),
      open !== room.code ? null : h('div.train-more', {},
        next ? h('p', {}, `Next: ${formatTime(next.time + delay + shift)} ${next.name}${next.platform ? `, platform ${next.platform}` : ''}, ${untilStop(next, ukMinutes() + room.clockOffset, second)}`) : null,
        h('p', {}, `Room ${room.code}. `, room.online.guard && room.online.driver ? 'Guard and driver are connected.' : room.online.guard ? 'No driver connected.' : room.online.driver ? 'No guard connected.' : 'Nobody is connected.'),
        room.signal ? h('p', {}, `Signal ahead${room.signal.name ? ` ${room.signal.name}` : ''}: ${ASPECTS[room.signal.aspect] ?? 'not legible'}`) : null,
        reply ? h('p', {}, `Driver’s last reply: ${reply.text}, ${clockTime(reply.at)}`) : null,
        told ? h('p', {}, `${from(told)} wrote: “${told.text}”, ${clockTime(told.at)}`) : null,
        last ? h('p', {}, `“${last.text}” ${seen.length === 2 ? 'seen by both' : seen.length ? `seen by the ${seen[0]}` : 'not seen yet'}`) : null,
        h('div.actions', {}, h('button.primary', { onclick: () => write([room.code]) }, 'Message'), h('button.quiet', { onclick: () => remove(room.code) }, 'Remove'))));
  }

  function draw() {
    const shift = zoneShift();
    clock.replaceChildren(h('strong', {}, new Date().toTimeString().slice(0, 8)), ...(shift ? [h('small', {}, `Game ${formatTime(ukMinutes())}`)] : []));
    banner.hidden = online;
    banner.className = online ? 'banner' : 'banner bad';
    if (!online && trains.size) banner.textContent = 'Connection lost. Reconnecting';
    const rooms = [...codes].map((c) => trains.get(c)).filter(Boolean);
    const now = ukMinutes();
    const conflicts = findConflicts(rooms.map((r) => ({ ...r, id: r.code })), now).filter((c) => (c.from - now + 1440) % 1440 <= 60 || (now - c.from + 1440) % 1440 <= 15);
    for (const c of conflicts) {
      const key = [c.a, c.b].sort().join() + c.station + c.platform;
      if (!warned.has(key)) chime('alert');
      warned.add(key);
    }
    const clash = new Set(conflicts.flatMap((c) => [c.a, c.b]));
    const at = map.update(rooms.map((room) => ({ room, number: numberOf(room.code), clash: clash.has(room.code) })));
    all.hidden = rooms.length < 2;
    // Rebuilt every second, so the button in use must keep the focus and a press must not be lost.
    if (list.matches(':active')) return;
    const held = [...list.querySelectorAll('button')].indexOf(document.activeElement);
    cards.clear();
    for (const room of rooms) cards.set(room.code, card(room, at.get(room.code)));
    list.replaceChildren(...(rooms.length ? [...rooms.filter((room) => unread(room).length).map(inbox), ...conflicts.map(conflict), ...cards.values()] : [h('li.hint', {}, 'No trains yet. Ask a guard or driver for their room code, or scan it from their screen.')]));
    if (held >= 0) list.querySelectorAll('button')[held]?.focus({ preventScroll: true });
  }

  const el = h('div.desk-view', {},
    h('header.room-bar', {}, h('h1', {}, 'Dispatcher'), clock, h('div.bar-actions', {}, all, h('button.quiet', { onclick: onLeave }, 'Leave'))),
    banner,
    h('div.map-box', {}, map.el, h('div.map-tools', {},
      h('button', { onclick: () => map.zoom(1.5), 'aria-label': 'Zoom in' }, '+'), h('button', { onclick: () => map.zoom(1 / 1.5), 'aria-label': 'Zoom out' }, '−'), h('button', { onclick: () => map.fit(), 'aria-label': 'Show all trains' }, 'Fit'))),
    h('section.board', {},
      h('form.join', { onsubmit: (e) => { e.preventDefault(); watch(code.value.trim().toUpperCase()); code.value = ''; } }, code, h('div.actions', {}, h('button', {}, 'Add train'), h('button', { type: 'button', onclick: () => scanRoom(watch) }, 'Scan code'))),
      list));

  connection.open({ t: 'watch', codes: [...codes] });
  draw();
  let timer;
  (function tick() {
    timer = setTimeout(() => { draw(); tick(); }, 1005 - (Date.now() % 1000));
  })();
  return { el, close: () => { clearTimeout(timer); connection.close(); } };
}
