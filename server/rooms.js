import { randomBytes, randomInt } from 'node:crypto';
import { SERVICE_TYPES } from '../shared/timetable.js';
import { describeDelay, formatTime } from '../shared/time.js';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROLES = ['guard', 'driver'];
const ROOM_TTL = 12 * 3600_000;
const MAX_ROOMS = 5000;

export class RoomError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const cleanText = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const invalid = (message) => new RoomError('invalid', message);

function cleanTimetable({ service, stops, next }) {
  if (!SERVICE_TYPES.includes(service)) throw invalid('Choose a service type.');
  if (!Array.isArray(stops) || stops.length < 2 || stops.length > 60) throw invalid('A timetable needs between 2 and 60 stations.');
  const cleaned = stops.map((s) => {
    const name = cleanText(s?.name, 40);
    if (!name) throw invalid('Every station needs a name.');
    if (!Number.isInteger(s.time) || s.time < 0 || s.time > 1439) throw invalid(`${name} needs a departure time.`);
    return { name, time: s.time };
  });
  const index = Number.isInteger(next) && next >= 0 && next < cleaned.length ? next : 0;
  return { service, stops: cleaned, next: index };
}

export class Rooms {
  constructor(now = Date.now) {
    this.now = now;
    this.rooms = new Map();
  }

  create(role, timetable) {
    if (!ROLES.includes(role)) throw invalid('Choose guard or driver.');
    const clean = cleanTimetable(timetable ?? {});
    if (this.rooms.size >= MAX_ROOMS) throw new RoomError('busy', 'The server is full. Try again later.');
    let code;
    do code = Array.from({ length: 5 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');
    while (this.rooms.has(code));
    const room = { code, ...clean, delay: 0, alerts: [], nextAlertId: 1, tokens: {}, online: {}, touched: this.now() };
    this.rooms.set(code, room);
    return { room, token: this.#seat(room, role) };
  }

  /** A role is held by one person; it can be taken over only while they are disconnected. */
  join(code, role, token) {
    if (!ROLES.includes(role) && role !== 'desktop') throw invalid('Choose guard or driver.');
    const room = this.rooms.get(cleanText(code, 10).toUpperCase());
    if (!room) throw new RoomError('no_room', 'No room has that code. Check it and try again.');
    room.touched = this.now();
    if (token && room.tokens[role] === token) return { room, token };
    if (role === 'desktop') throw new RoomError('unlinked', 'This computer is no longer linked. Scan the code again.');
    if (room.online[role]) throw new RoomError('taken', `Someone is already the ${role} in this room.`);
    return { room, token: this.#seat(room, role) };
  }

  /** Links a computer to the room; replaces any computer linked before. */
  linkDesktop(room) {
    room.touched = this.now();
    room.desktopAuto = false;
    return this.#seat(room, 'desktop');
  }

  unlinkDesktop(room) {
    delete room.tokens.desktop;
    room.desktopAuto = false;
  }

  #seat(room, role) {
    room.tokens[role] = randomBytes(18).toString('base64url');
    return room.tokens[role];
  }

  act(room, role, action) {
    room.touched = this.now();
    if (!ROLES.includes(role)) throw new RoomError('forbidden', 'A linked computer cannot change the room.');
    const guardOnly = () => {
      if (role !== 'guard') throw new RoomError('forbidden', 'Only the guard can do that.');
    };
    const stop = () => {
      const s = room.stops[action.stop];
      if (!Number.isInteger(action.stop) || !s) throw invalid('That station is not on the timetable.');
      return s;
    };
    switch (action?.type) {
      case 'delay': {
        if (!Number.isInteger(action.minutes)) throw invalid('Enter whole minutes.');
        const delay = action.reset ? 0 : Math.max(-60, Math.min(720, room.delay + action.minutes));
        if (delay === room.delay) return;
        room.delay = delay;
        const name = Number.isInteger(action.stop) ? room.stops[action.stop]?.name : null;
        const at = name ? ` - ${formatTime(room.stops[action.stop].time + delay)} ${name}` : '';
        this.#alert(room, role, 'delay', `${describeDelay(delay)}${at}`);
        return;
      }
      case 'depart': {
        guardOnly();
        const s = stop();
        this.#alert(room, role, 'depart', `${formatTime(s.time + room.delay)} ${s.name} - Depart`);
        room.next = action.stop + 1;
        return;
      }
      case 'message': {
        guardOnly();
        const text = cleanText(action.text, 200);
        if (!text) throw invalid('Write a message first.');
        this.#alert(room, role, 'message', text);
        return;
      }
      case 'next':
        stop();
        room.next = action.stop;
        return;
      case 'timetable':
        Object.assign(room, cleanTimetable(action));
        this.#alert(room, role, 'timetable', 'Timetable updated');
        return;
      case 'ack': {
        const alert = room.alerts.find((a) => a.id === action.id && a.from !== role);
        if (alert) alert.seen = true;
        return;
      }
      default:
        throw invalid('Unknown action.');
    }
  }

  #alert(room, from, kind, text) {
    // Tapping +1 three times should leave one popup with the latest delay, not three.
    if (kind === 'delay') room.alerts = room.alerts.filter((a) => a.seen || a.kind !== 'delay' || a.from !== from);
    room.alerts.push({ id: room.nextAlertId++, from, kind, text, seen: false });
    room.alerts = room.alerts.slice(-30);
  }

  view(room) {
    const { code, service, stops, next, delay, alerts } = room;
    return {
      code, service, stops, next, delay, alerts,
      online: { guard: !!room.online.guard, driver: !!room.online.driver },
      desktop: { linked: !!room.tokens.desktop, online: !!room.online.desktop, auto: !!room.desktopAuto },
    };
  }

  sweep() {
    for (const [code, room] of this.rooms) {
      if (!room.online.guard && !room.online.driver && this.now() - room.touched > ROOM_TTL) this.rooms.delete(code);
    }
  }

  toJSON() {
    return [...this.rooms.values()].map(({ online, ...room }) => room);
  }

  load(list) {
    for (const room of list) this.rooms.set(room.code, { ...room, online: {} });
  }
}
