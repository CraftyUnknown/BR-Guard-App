import { STATIONS, findStation } from '../../shared/network.js';
import { isBehind } from '../../shared/calls.js';
import { describeDelay, formatTime, ukMinutes, zoneShift } from '../../shared/time.js';
import { api } from './api.js';
import { h, openDialog, store, toast } from './dom.js';

const EVERY = 10_000;
const time = () => new Date().toTimeString().slice(0, 8);
const wide = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.().catch(() => toast('Full screen is not available here.', 'bad'));
const platform = (now, was) => [was ? h('s', { 'aria-label': `Changed from platform ${was}` }, was) : null, now ? h('span', {}, now) : h('span', { 'aria-label': 'not known' }, '–')];

/** The departure board of a station, for anyone. Returns { el, close }. */
export function openStationBoard({ station = null, onLeave }) {
  let current = findStation(station ?? store.get('board') ?? '') ?? null;
  let timer;
  let answer = null;
  let trouble = null;
  let closed = false;
  const clock = h('strong.led-clock', {}, time());
  const rows = h('div.led', { role: 'region', 'aria-live': 'polite', 'aria-label': 'Departures' });
  const pick = h('input', { value: current ?? '', list: 'board-stations', placeholder: 'Station', maxLength: 40, autocomplete: 'off', 'aria-label': 'Station', onfocus: (e) => e.target.select() });
  const choose = (e) => {
    e?.preventDefault();
    const name = findStation(pick.value);
    if (!name) return toast('Choose a station from the list.', 'bad');
    current = name;
    pick.value = name;
    pick.blur();
    store.set('board', name);
    answer = null;
    draw();
    load();
  };
  pick.addEventListener('change', () => findStation(pick.value) && choose());

  async function load() {
    clearTimeout(timer);
    if (!current || closed) return;
    const asked = current;
    try {
      const got = await api('board', { station: asked });
      if (asked !== current || closed) return;
      answer = got;
      trouble = null;
    } catch (err) {
      if (asked !== current || closed) return;
      trouble = err.message;
    }
    draw();
    clearTimeout(timer);
    timer = setTimeout(load, EVERY);
  }

  const expected = (t) => (t.here ? 'At platform' : t.delay ? formatTime(t.time + t.delay - t.clockOffset + zoneShift()) : 'On time');
  function draw() {
    if (!current) return rows.replaceChildren(h('p.led-note', {}, 'Choose a station to see its trains.'));
    if (!answer) return rows.replaceChildren(h('p.led-note', {}, trouble ?? 'Loading trains'));
    const shift = zoneShift();
    const [first] = answer.trains;
    rows.replaceChildren(...[
      trouble ? h('p.led-note', {}, `${trouble} Last known trains:`) : null,
      answer.trains.length ? h('table', {},
        h('thead', {}, h('tr', {}, ...['Time', 'Destination', 'Plat', 'Expected'].map((x) => h('th', { scope: 'col' }, x)))),
        h('tbody', {}, ...answer.trains.map((t) => h('tr', {},
          h('td', {}, formatTime(t.time - t.clockOffset + shift)),
          h('td', {}, t.to ?? 'Terminates here', h('small', {}, t.to ? t.service : `${t.service} from ${t.from}`)),
          h('td.plat', {}, ...platform(t.platform, t.platformWas).filter(Boolean)),
          h(`td${t.delay > 0 && !t.here ? '.late' : ''}`, {}, expected(t)))))) : h('p.led-note', {}, 'No trains in the next two hours. Trains appear here once their crew shows them on departure boards.'),
      first?.calling.length ? h('p.calling', {}, h('b', {}, `${formatTime(first.time - first.clockOffset + shift)} calling at: `), first.calling.map((c) => `${c.name} (${formatTime(c.time - first.clockOffset + shift)})`).join(', ')) : null,
    ].filter(Boolean));
  }

  const el = h('div.depboard', {},
    h('header', {}, h('button.quiet', { onclick: onLeave }, 'Back'),
      h('form', { onsubmit: choose }, h('h1', {}, 'Departures from'), pick, h('datalist', { id: 'board-stations' }, ...STATIONS.map((s) => h('option', { value: s })))),
      clock, h('button.quiet.full', { onclick: wide }, 'Full screen')),
    rows);
  draw();
  load();
  const ticking = setInterval(() => (clock.textContent = time()), 1000);
  return { el, close() { closed = true; clearTimeout(timer); clearInterval(ticking); if (document.fullscreenElement) document.exitFullscreen(); } };
}

/** What the screens inside this train show. getRoom always returns the latest state. */
export function openTrainScreen(getRoom) {
  const box = h('div.train-screen');
  const draw = () => {
    const room = getRoom();
    if (!room) return dialog?.close();
    const shift = zoneShift(room.clockOffset);
    const next = room.stops[room.next];
    const end = room.stops.at(-1);
    const show = (s) => formatTime(s.time + s.delay + shift);
    const later = room.stops.filter((s, i) => i > room.next && !s.pass && !isBehind(room.stops, room.next, i, ukMinutes() + room.clockOffset));
    box.replaceChildren(
      h('header', {}, h('p', {}, `${room.service} service to`), h('h1', {}, end.name), h('strong.led-clock', {}, time())),
      ...(next ? [
        h('section', {}, h('p', {}, next.pass ? 'Passing' : 'Next station'),
          h('h2', {}, next.name),
          h('p.when', {}, h('b', {}, show(next)), next.platform ? h('span', {}, 'Platform ', ...platform(next.platform, next.platformWas).filter(Boolean)) : null, h(`span${next.delay > 0 ? '.late' : ''}`, {}, describeDelay(next.delay))),
          room.doors === true ? h('p.doors-note', {}, 'The doors are open. Mind the gap.') : null),
        later.length ? h('section', {}, h('p', {}, 'Then calling at'), h('ol', {}, ...later.map((s) => h('li', {}, h('b', {}, show(s)), s.name)))) : h('section', {}, h('p.when', {}, 'This train terminates at the next station. Please take all your belongings with you.')),
      ] : [h('section', {}, h('h2', {}, 'This train terminates here'), h('p.when', {}, 'Please take all your belongings with you.'))]));
  };
  const dialog = openDialog((close) => [box, h('div.train-tools', {}, h('button', { onclick: wide }, 'Full screen'), h('button', { onclick: close }, 'Close'))], 'train-info');
  draw();
  const ticking = setInterval(draw, 1000);
  dialog.addEventListener('close', () => { clearInterval(ticking); if (document.fullscreenElement) document.exitFullscreen(); });
}
