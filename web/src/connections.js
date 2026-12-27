import { approaching, connections } from '../../shared/connections.js';
import { formatTime, ukMinutes, zoneShift } from '../../shared/time.js';
import { api } from './api.js';
import { h } from './dom.js';
import { settings } from './settings.js';

const EVERY = 10_000;
const MOST = 4;
let known = null; // the last board: { station, trains }, trains null until there is one
let asked = { station: null, at: 0 };

/** Trains to change into, for below the next station in the guard's list; or null while it is still far away. */
export function connectionsBox(room) {
  const station = settings().connections ? approaching(room, ukMinutes()) : null;
  if (!station || known?.station !== station || !known.trains) return null;
  const found = connections(room, known.trains, ukMinutes());
  const time = (t, delay) => formatTime(t.time + delay - t.clockOffset + zoneShift());
  return h('div.connections', { role: 'region', 'aria-label': `Connections at ${station}` },
    h('h3', {}, found.length ? 'Change here for' : 'No connections listed'),
    found.length ? h('table', {}, h('tbody', {}, ...found.slice(0, MOST).map((t) => h('tr', {},
      h('td', {}, t.delay ? h('s', {}, time(t, 0)) : null, time(t, t.delay)),
      h('td', {}, t.to, h('small', {}, t.via.length ? `${t.service} via ${t.via.join(', ')}` : t.service)),
      h('td', {}, t.platform ? h('span', { 'aria-label': `Platform ${t.platform}` }, `P${t.platform}`) : null),
      h('td', {}, `${t.wait} min`))))) : null);
}

/** Keeps the board of the next station up to date. Called every second while the guard sees the list. */
export async function watchConnections(room) {
  const station = settings().connections ? approaching(room, ukMinutes()) : null;
  if (!station || (asked.station === station && Date.now() - asked.at < EVERY)) return;
  asked = { station, at: Date.now() };
  const before = JSON.stringify(known);
  try {
    const { trains } = await api('board', { station });
    if (asked.station !== station) return;
    known = { station, trains };
  } catch {
    // The last known trains stay; the next try follows soon.
    return;
  }
  if (JSON.stringify(known) !== before) dispatchEvent(new Event('room-redraw'));
}
