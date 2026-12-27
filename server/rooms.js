import { randomBytes, randomInt } from 'node:crypto';
import { findStation } from '../shared/network.js';
import { SERVICE_TYPES } from '../shared/timetable.js';
import { departWarnings } from '../shared/depart.js';
import { lastCall, nextCall } from '../shared/calls.js';
import { ASPECTS } from '../shared/drive.js';
import { board, newTrip, report, TICKETS } from './trips.js';
import { arrivalBefore, describeDelay, isOver, ukMinutes } from '../shared/time.js';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROLES = ['guard', 'driver'];
/** Each of them can link one computer: the guard's checks tickets, the driver's reads the cab screen. */
export const COMPUTER_OF = { guard: 'desktop', driver: 'cab' };
const COMPUTERS = Object.values(COMPUTER_OF);
/** Who an alert is meant for. */
const OTHER = { guard: 'driver', driver: 'guard' };
export const REPLIES = ['Ready', 'Wait', 'Problem'];
const MAX_PASSENGERS = 100;
const MAX_DISPATCHERS = 10;
const MAX_QUEUE = 10;
const MAX_STOPS = 60;
/** Seconds before departure at which the guard is told. */
const SOON = 30;
const CAB_FRESH = 60_000;
/** Speed and signal are out of date much sooner. */
const DRIVE_FRESH = 8000;
const MAX_TICKETS = 300;
/** Guards often signal twice; the second one must not depart the following station. */
const SIGNAL_GAP = 30_000;
const ROOM_TTL = 12 * 3600_000;
const MAX_ROOMS = 5000;

export class RoomError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export const cleanText = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const invalid = (message) => new RoomError('invalid', message);

const PLATFORM = /^\d{1,2}[A-Z]?$/;

export function cleanTimetable({ service, stops, next }) {
  if (!SERVICE_TYPES.includes(service)) throw invalid('Choose a service type.');
  if (!Array.isArray(stops) || stops.length < 2 || stops.length > MAX_STOPS) throw invalid(`A timetable needs between 2 and ${MAX_STOPS} stations.`);
  const cleaned = stops.map((s) => {
    const name = cleanText(s?.name, 40);
    if (!name) throw invalid('Every station needs a name.');
    if (!Number.isInteger(s.time) || s.time < 0 || s.time > 1439) throw invalid(`${name} needs a departure time.`);
    return { name, time: s.time, delay: 0, platform: PLATFORM.test(s.platform ?? '') ? s.platform : null, arrival: arrivalBefore(s.arrival, s.time), pass: s.pass === true, ...(s.byHand === true && { byHand: true }) };
  });
  // A train ends where it stops.
  cleaned.at(-1).pass = false;
  if (cleaned.filter((s) => !s.pass).length < 2) throw invalid('The train has to stop at two stations or more.');
  const index = Number.isInteger(next) && next >= 0 && next < cleaned.length ? next : 0;
  return { service, stops: cleaned, next: nextCall(cleaned, index) };
}

export class Rooms {
  constructor(now = Date.now) {
    this.now = now;
    this.rooms = new Map();
    /** Called with (room, alert) whenever one is raised, and (room, version) when a queued timetable starts. */
    this.onAlert = null;
    this.onSwitch = null;
    /** Called with (room, report) when a train has reached its last station. */
    this.onFinish = null;
  }

  create(role, timetable) {
    if (!ROLES.includes(role)) throw invalid('Choose guard or driver.');
    const clean = cleanTimetable(timetable ?? {});
    const listed = timetable.listed === true;
    if (this.rooms.size >= MAX_ROOMS) throw new RoomError('busy', 'The server is full. Try again later.');
    let code;
    do code = Array.from({ length: 5 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');
    while (this.rooms.has(code));
    const room = { code, ...clean, listed, trip: newTrip(this.now(), clean.next), report: null, autoNext: true, clockOffset: 0, skipped: false, skippedFrom: null, held: null, computerAuto: {}, cab: { at: 0, station: null, delay: null }, alerts: [], nextAlertId: 1, tokens: {}, version: 1, queue: [], push: {}, online: {}, passengers: new Set(), dispatchers: new Set(), touched: this.now() };
    this.rooms.set(code, room);
    return { room, token: this.#seat(room, role) };
  }

  /** A role is held by one person; it can be taken over only while they are disconnected. */
  join(code, role, token) {
    if (![...ROLES, ...COMPUTERS, 'passenger'].includes(role)) throw invalid('Choose guard, driver or passenger.');
    const room = this.rooms.get(cleanText(code, 10).toUpperCase());
    if (!room) throw new RoomError('no_room', 'No room has that code. Check it and try again.');
    if (role === 'passenger') {
      // Passengers only watch, so any number may join and they need no token.
      if (room.passengers.size >= MAX_PASSENGERS) throw new RoomError('taken', 'This train is full.');
      return { room };
    }
    room.touched = this.now();
    if (token && room.tokens[role] === token) return { room, token };
    if (COMPUTERS.includes(role)) throw new RoomError('unlinked', 'This computer is no longer linked. Scan the code again.');
    if (room.online[role]) throw new RoomError('taken', `Someone is already the ${role} in this room.`);
    return { room, token: this.#seat(room, role) };
  }

  /** A dispatcher follows a train by its room code, like a passenger, but may write to its crew. */
  watch(code, desk) {
    const room = this.rooms.get(cleanText(code, 10).toUpperCase());
    if (!room) return null;
    if (room.dispatchers.size >= MAX_DISPATCHERS && !room.dispatchers.has(desk)) throw new RoomError('taken', `Too many dispatchers follow room ${room.code}.`);
    room.dispatchers.add(desk);
    return room;
  }

  dispatch(room, value) {
    const text = cleanText(value, 200);
    if (!text) throw invalid('Write a message first.');
    room.touched = this.now();
    for (const to of ROLES) this.#alert(room, 'dispatcher', 'message', text, { to });
  }

  /** The dispatcher has read what the crew wrote. */
  seenByDispatcher(room) {
    for (const a of room.alerts) if (a.to === 'dispatcher') a.seen = true;
  }

  /** Links a computer to the room; replaces the one linked before. */
  linkComputer(room, computer) {
    room.touched = this.now();
    delete room.computerAuto[computer];
    return this.#seat(room, computer);
  }

  unlinkComputer(room, computer) {
    delete room.tokens[computer];
    delete room.computerAuto[computer];
  }

  /** Adds a station that the driver's screen shows but the timetable lacks. Returns false if it does not fit. */
  addFromCab(room, { name: read, time, arrival, platform, pass }) {
    const name = cleanText(read, 40);
    const { stops } = room;
    if (!name || !Number.isInteger(time) || time < 0 || time > 1439) throw invalid('That station could not be read.');
    if (room.next >= stops.length || stops.length >= MAX_STOPS || stops.some((s) => s.name === name)) return false;
    const after = (t) => ((((t - time + 720) % 1440) + 1440) % 1440) - 720;
    const later = stops.findIndex((s) => after(s.time) > 0);
    const index = later < 0 ? stops.length : later;
    // An hour from anything else, it belongs to another train.
    if (Math.min(...stops.map((s) => Math.abs(after(s.time)))) > 60) return false;
    if (pass === true && index === stops.length) return false;
    stops.splice(index, 0, { name, time, delay: stops[Math.max(0, index - 1)].delay, platform: PLATFORM.test(platform ?? '') ? platform : null, arrival: arrivalBefore(arrival, time), pass: pass === true });
    room.touched = this.now();
    if (index < room.next) room.next++;
    if (room.skipped && index < room.skippedFrom) room.skippedFrom++;
    if (room.trip) for (const part of [room.trip, ...Object.values(room.trip.crew)]) if (index < part.from) part.from++;
    room.next = nextCall(stops, room.next);
    if (room.held !== null && room.held >= index) room.held++;
    for (const a of room.alerts) if (a.stop !== null && a.stop >= index) a.stop++;
    this.#alert(room, 'driver', 'message', `{time} ${name} added from the driver’s screen`, { time: time + stops[index].delay });
    return true;
  }

  /**
   * What the driver's screen shows. Only changes against the last report count, so anything
   * a person sets in between is not overwritten by the same report arriving again.
   */
  syncCab(room, { station, delay, standing = false, there, platforms, arrival, departure, clock }) {
    const index = room.stops.findIndex((s) => s.name === station);
    if (index < 0 || !Number.isInteger(delay) || delay < 0 || delay > 720) throw invalid('That station is not on the timetable.');
    room.touched = room.cab.at = this.now();
    if (Number.isInteger(clock) && clock >= 0 && clock < 1440) {
      const offset = ((clock - ukMinutes(this.now()) + 720 + 1440) % 1440) - 720;
      if (Math.abs(offset - room.clockOffset) > 1) room.clockOffset = offset;
    }
    for (const s of room.stops) {
      const p = platforms?.[s.name];
      if (!PLATFORM.test(p ?? '') || p === s.platform) continue;
      if (s.platform) {
        // The first one is what people were told; back on it, nothing has changed after all.
        s.platformWas ??= s.platform;
        if (s.platformWas === p) delete s.platformWas;
        this.#alert(room, 'driver', 'message', `Platform change: {time} ${s.name} now platform ${p}`, { time: s.time + s.delay });
      }
      s.platform = p;
    }
    const stop = room.stops[index];
    // A time that someone has corrected by hand stays.
    if (!stop.byHand && Number.isInteger(departure) && departure >= 0 && departure < 1440 && departure !== stop.time) {
      stop.time = departure;
      stop.arrival = arrivalBefore(stop.arrival, departure);
    }
    stop.arrival = arrivalBefore(arrival, stop.time) ?? stop.arrival;
    const moved = room.cab.station !== station;
    if (moved && room.next !== nextCall(room.stops, index)) this.#moveTo(room, index);
    // Right station confirmed by the driver's screen: no longer a guess by the clock.
    if (moved) room.skipped = false;
    // Leaving on time does not undo a late arrival: the list of passed stations keeps both.
    if (standing === true && !moved && !room.cab.standing) stop.arrived = stop.delay;
    if (moved || room.cab.delay !== delay) {
      const change = delay - room.stops[index].delay;
      if (change) {
        for (const s of room.stops.slice(index)) s.delay = Math.max(-60, Math.min(720, s.delay + change));
        this.#alert(room, 'driver', 'delay', `${describeDelay(delay)} - {time} ${station}`, { stop: index, time: room.stops[index].time + delay });
      }
    }
    Object.assign(room.cab, { station, delay, standing: standing === true, underway: there === false && standing !== true });
  }

  /** Whether the train's doors are open, as the driver's screen shows it; null if it does not. */
  setDoors(room, open) {
    room.touched = this.now();
    room.doors = { open: typeof open === 'boolean' ? open : null, at: this.now() };
  }

  /** Speed, limit, signal and braking hint as read from the driver's screen. Returns what the driver is told; null if nothing is legible. */
  setDrive(room, value) {
    room.touched = this.now();
    if (!value || typeof value !== 'object') return (room.drive = null);
    const number = (v, max) => (typeof v === 'number' && v >= 0 && v <= max ? v : null);
    const { signal, brake } = value;
    const distance = number(signal?.distance, 100);
    const drive = {
      speed: number(value.speed, 200), limit: number(value.limit, 200), distance: number(value.distance, 100), over: value.over === true,
      signal: !signal || typeof signal !== 'object' || (distance === null && signal.distance !== null) || (!cleanText(signal.name, 8) && !(signal.aspect in ASPECTS)) ? null : { name: cleanText(signal.name, 8) || null, distance, aspect: signal.aspect in ASPECTS ? signal.aspect : null },
      brake: brake && [1, 2].includes(brake.level) ? { for: cleanText(brake.for, 40), level: brake.level } : null,
    };
    room.drive = { ...drive, at: this.now() };
    return drive;
  }

  /** The guard pressed the signal key in the game. Returns what to tell them, or null for a repeat. */
  signal(room) {
    if (this.now() - (room.departed ?? 0) < SIGNAL_GAP) return null;
    let index = room.next;
    if (room.skipped && index > 0) {
      // The clock moved on by itself. The train is at whichever departure is closer to now.
      const clock = ukMinutes(this.now()) + room.clockOffset;
      const away = (s) => Math.abs(((((clock - s.time - s.delay + 720) % 1440) + 1440) % 1440) - 720);
      if (index === room.stops.length || away(room.stops[lastCall(room.stops, index)] ?? room.stops[index]) <= away(room.stops[index])) index = Math.max(0, lastCall(room.stops, index));
    }
    const s = room.stops[index];
    if (!s || index === room.stops.length - 1) return 'Signal heard, but this is the last station';
    // The game has already sent the signal, so this can only point out what is wrong.
    const why = departWarnings({ ...room, ...this.#fromCab(room) }, index, ukMinutes(this.now()) + room.clockOffset, Math.floor(this.now() / 1000) % 60);
    this.act(room, 'guard', { type: 'depart', stop: index });
    return `Driver told to depart ${s.name}${why.length ? `. Careful: ${why.join(' ')}` : ''}`;
  }

  #seat(room, role) {
    room.tokens[role] = randomBytes(18).toString('base64url');
    delete room.push[role]; // whoever had this place before gets no more notifications
    return room.tokens[role];
  }

  act(room, role, action) {
    if (role === 'passenger') throw new RoomError('forbidden', 'Passengers can only watch.');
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
        const first = stop();
        // A delay picked up at one station carries on to every later one, never to earlier ones.
        const later = room.stops.slice(action.stop);
        const before = later.map((s) => s.delay);
        for (const s of later) s.delay = action.reset ? 0 : Math.max(-60, Math.min(720, s.delay + action.minutes));
        if (later.every((s, i) => s.delay === before[i])) return;
        this.#backTo(room, action.stop);
        const at = `{time} ${first.name}`;
        this.#alert(room, role, 'delay', action.stop > room.next ? `${describeDelay(first.delay)} from ${at}` : `${describeDelay(first.delay)} - ${at}`, { stop: action.stop, time: first.time + first.delay });
        return;
      }
      case 'depart': {
        guardOnly();
        const s = stop();
        this.#alert(room, role, 'depart', `{time} ${s.name} - Depart`, { time: s.time + s.delay });
        this.#moveTo(room, action.stop + 1);
        room.departed = this.now();
        return;
      }
      case 'message': {
        guardOnly();
        const text = cleanText(action.text, 200);
        if (!text) throw invalid('Write a message first.');
        if (room.trip) room.trip.messages++;
        this.#alert(room, role, 'message', text);
        return;
      }
      case 'report': {
        // From guard or driver to whoever dispatches the train, now or later.
        const text = cleanText(action.text, 200);
        if (!text) throw invalid('Write a message first.');
        this.#alert(room, role, 'message', text, { to: 'dispatcher' });
        return;
      }
      case 'reply':
        if (role !== 'driver') throw new RoomError('forbidden', 'Only the driver can do that.');
        if (!REPLIES.includes(action.text)) throw invalid('Unknown reply.');
        // Only the latest answer counts.
        room.alerts = room.alerts.filter((a) => a.kind !== 'reply');
        this.#alert(room, role, 'reply', action.text);
        return;
      case 'queue':
        if (room.next >= room.stops.length) return this.act(room, role, { ...action, type: 'timetable' });
        if (room.queue.length >= MAX_QUEUE) throw invalid(`At most ${MAX_QUEUE} timetables can wait.`);
        room.queue.push({ id: room.nextAlertId++, ...cleanTimetable(action) });
        return;
      case 'unqueue':
        room.queue = room.queue.filter((q) => q.id !== action.id);
        return;
      case 'next':
        stop();
        this.#moveTo(room, action.stop);
        // Picked by hand: stay here until someone moves on, even if its time is over.
        room.held = room.next;
        return;
      case 'autoNext':
        room.autoNext = action.on === true;
        room.held = null;
        return;
      case 'listed':
        room.listed = action.on === true;
        return;
      case 'firstArea':
        // The guard is checking in first class, for the phone and the linked computer.
        guardOnly();
        room.firstArea = action.on === true;
        return;
      case 'checked': {
        // Tickets are judged on the guard's phone; only the result counts for the trip report.
        guardOnly();
        if (!TICKETS.includes(action.status) || !Number.isInteger(action.id)) throw invalid('Unknown ticket.');
        const { tickets } = room.trip ?? {};
        if (tickets && (action.id in tickets || Object.keys(tickets).length < MAX_TICKETS)) tickets[action.id] = action.status;
        return;
      }
      case 'clock': {
        if (!Number.isInteger(action.time) || action.time < 0 || action.time > 1439) throw invalid('Enter the time as 16:52.');
        room.clockOffset = ((action.time - ukMinutes(this.now()) + 720 + 1440) % 1440) - 720;
        return;
      }
      case 'timetable':
        this.#replaceTimetable(room, cleanTimetable(action));
        this.#alert(room, role, 'timetable', 'Timetable updated - Departure {time}', { time: room.stops[room.next].time + room.stops[room.next].delay });
        return;
      case 'terminate':
        if (room.next >= room.stops.length) return;
        this.#moveTo(room, room.stops.length);
        this.#finish(room);
        this.#startQueued(room);
        return;
      case 'ack': {
        const alert = room.alerts.find((a) => a.id === action.id && a.to === role);
        if (alert) alert.seen = true;
        return;
      }
      default:
        throw invalid('Unknown action.');
    }
  }

  #moveTo(room, index) {
    room.next = nextCall(room.stops, index);
    room.skipped = false;
    room.held = null;
  }

  /** With a new delay, a station from index on that only the clock had passed may still lie ahead: it is the next one again. */
  #backTo(room, index) {
    if (!room.skipped || !Number.isInteger(room.skippedFrom)) return;
    const clock = ukMinutes(this.now()) + room.clockOffset;
    const ahead = (s) => (((s.time + s.delay - clock + 720) % 1440) + 1440) % 1440 >= 720; // its minute is not over
    const back = room.stops.findIndex((s, i) => i >= Math.max(index, room.skippedFrom) && i < room.next && !s.pass && ahead(s));
    if (back < 0) return;
    if (room.next >= room.stops.length) room.report = null; // not at the end after all
    room.next = back;
    room.skipped = back > room.skippedFrom;
  }

  /** Writes the trip report. A trip counts once, also if the train turns out to run on after it. */
  #finish(room) {
    if (room.next < room.stops.length || !room.trip || (room.trip.done && room.report)) return;
    const rep = report(room, this.now());
    if (rep) {
      room.report = rep;
      if (!room.trip.done) this.onFinish?.(room, rep);
    }
    room.trip.done = true;
  }

  /** Someone sits down as guard or driver, signed in (user) or not. */
  seated(room, role, user) {
    if (!ROLES.includes(role)) return;
    if (user) (room.users ??= {})[role] = { id: user.id, name: user.name };
    else if (room.users) delete room.users[role];
    if (room.trip) board(room.trip, role, room.users?.[role] ?? null, room.next);
  }

  /** After the last station the room goes straight on to the next train, if one is waiting. */
  #startQueued(room) {
    if (room.next < room.stops.length || !room.queue.length) return;
    this.#replaceTimetable(room, room.queue.shift());
    this.onSwitch?.(room);
  }

  /** Keeps the delays already set when names, times or stops are corrected. */
  #replaceTimetable(room, clean) {
    room.version++;
    if (room.next >= room.stops.length) {
      // The last train has terminated, so this is a new one: only unread messages carry over.
      Object.assign(room, { service: clean.service, stops: clean.stops, alerts: room.alerts.filter((a) => !a.seen && a.kind === 'message'), departed: 0, firstArea: false });
      Object.assign(room.cab, { station: null, delay: null, standing: false });
      this.#moveTo(room, clean.next);
      room.trip = newTrip(this.now(), room.next);
      for (const role of ROLES) if (room.users?.[role]) board(room.trip, role, room.users[role], room.next);
      return;
    }
    let delay = 0;
    for (const s of clean.stops) {
      // A corrected name is still the same station.
      const old = room.stops.find((o) => o.name === s.name) ?? room.stops.find((o) => o.time === s.time && !clean.stops.some((c) => c.name === o.name));
      s.platform ??= old?.platform ?? null;
      if (old?.platformWas && old.platform === s.platform) s.platformWas = old.platformWas;
      delay = old?.delay ?? delay;
      s.delay = delay;
      if (Number.isInteger(old?.arrived)) s.arrived = old.arrived;
    }
    const from = clean.stops.findIndex((s) => s.name === room.stops[room.skippedFrom]?.name);
    const same = room.stops[room.next]?.name === clean.stops[clean.next].name;
    Object.assign(room, { service: clean.service, stops: clean.stops });
    if (same) Object.assign(room, { next: clean.next, skippedFrom: from < 0 ? clean.next : from });
    else this.#moveTo(room, clean.next);
  }

  #cabFresh(room) {
    return !!room.online.cab && this.now() - room.cab.at < CAB_FRESH;
  }

  /** Moves on from stations whose minute is over. Returns the rooms that changed. */
  tick() {
    const changed = new Set();
    for (const room of this.rooms.values()) {
      // The driver's computer went silent: nobody may go on seeing an old signal or old doors.
      if (room.drive && this.now() - room.drive.at >= DRIVE_FRESH) {
        room.drive = null;
        changed.add(room);
      }
      if (room.doors && this.now() - room.doors.at >= CAB_FRESH) {
        room.doors = null;
        changed.add(room);
      }
      if (!room.autoNext || room.held === room.next || (!room.online.guard && !room.online.driver && !room.passengers.size && !room.dispatchers.size)) continue;
      const last = room.stops.length - 1;
      // The driver's own screen knows better than the clock. It does not show the end, but whether the train is still on its way there.
      if (this.#cabFresh(room) && (room.next !== last || (room.cab.underway && room.cab.station === room.stops[last].name))) continue;
      const clock = ukMinutes(this.now()) + room.clockOffset;
      const start = room.next;
      // Past the last station the train has terminated.
      while (room.next <= last && isOver(room.stops[room.next], clock)) room.next = nextCall(room.stops, room.next + 1);
      if (room.next === start) continue;
      if (!room.skipped) room.skippedFrom = start;
      room.skipped = true;
      this.#finish(room);
      this.#startQueued(room);
      changed.add(room);
    }
    return [...changed];
  }

  /** Rooms whose next departure is half a minute away. Each departure is returned once. */
  soon() {
    const due = [];
    const second = Math.floor(this.now() / 1000) % 60;
    const minute = ukMinutes(this.now());
    for (const room of this.rooms.values()) {
      const s = room.stops[room.next];
      if (!s || room.next === room.stops.length - 1) continue;
      const ahead = ((((s.time + s.delay - minute - room.clockOffset + 720) % 1440) + 1440) % 1440) - 720;
      const left = ahead * 60 - second;
      const key = `${room.version}:${room.next}:${s.time + s.delay}`;
      if (left <= 0 || left > SOON || room.told === key) continue;
      room.told = key;
      due.push({ room, stop: s, left });
    }
    return due;
  }

  #alert(room, from, kind, text, { stop = null, time = null, to = OTHER[from] } = {}) {
    // Tapping +1 three times should leave one popup with the latest delay, not three.
    if (kind === 'delay') room.alerts = room.alerts.filter((a) => a.seen || a.kind !== 'delay' || a.from !== from || a.stop !== stop);
    const alert = { id: room.nextAlertId++, from, to, kind, text, stop, time, at: this.now(), seen: false };
    room.alerts.push(alert);
    room.alerts = room.alerts.slice(-30);
    this.onAlert?.(room, alert);
  }

  /** What the driver's screen shows right now. */
  #fromCab(room) {
    const on = room.online.cab && room.computerAuto.cab !== false;
    const { signal, at } = room.drive ?? {};
    return {
      doors: on && room.doors && this.now() - room.doors.at < CAB_FRESH ? room.doors.open : null,
      signal: on && signal && this.now() - at < DRIVE_FRESH ? signal : null,
    };
  }

  /** Trains that call at a station within two hours, for its departure board. No codes: a board is public. */
  board(station) {
    const rows = [];
    for (const room of this.rooms.values()) {
      if (!room.listed || room.next >= room.stops.length || !(room.online.guard || room.online.driver)) continue;
      const clock = ukMinutes(this.now()) + room.clockOffset;
      const index = room.stops.findIndex((s, i) => i >= room.next && !s.pass && findStation(s.name) === station);
      const s = room.stops[index];
      const left = s && ((((s.time + s.delay - clock + 720) % 1440) + 1440) % 1440) - 720;
      if (!s || left > 120) continue;
      const later = room.stops.slice(index + 1).filter((x) => !x.pass);
      rows.push({
        left, time: s.time, arrival: s.arrival, delay: s.delay, platform: s.platform, platformWas: s.platformWas ?? null, service: room.service, clockOffset: room.clockOffset,
        to: later.at(-1)?.name ?? null, from: room.stops[0].name, calling: later.map((x) => ({ name: x.name, time: x.time + x.delay })),
        here: index === room.next && room.cab.station === s.name && room.cab.standing === true && this.#cabFresh(room), next: index === room.next,
      });
    }
    return rows.sort((a, b) => a.left - b.left).slice(0, 12);
  }

  /** Passengers do not get the messages between guard and driver. */
  view(room, role) {
    const { code, service, stops, next, autoNext, clockOffset, skipped, skippedFrom = null, version, queue } = room;
    const alerts = role === 'passenger' ? [] : role === 'dispatcher' ? room.alerts.filter((a) => a.from === 'dispatcher' || a.to === 'dispatcher' || a.kind === 'reply') : room.alerts;
    return {
      code, service, stops, next, alerts, autoNext, clockOffset, skipped, skippedFrom: skipped ? skippedFrom : null, version, queue,
      terminated: next >= stops.length,
      online: { guard: !!room.online.guard, driver: !!room.online.driver, dispatcher: room.dispatchers.size > 0 },
      ...Object.fromEntries(COMPUTERS.map((c) => [c, { linked: !!room.tokens[c], online: !!room.online[c], auto: !!room.computerAuto[c] }])),
      followingCab: this.#cabFresh(room), listed: room.listed === true, firstArea: room.firstArea === true,
      ...(ROLES.includes(role ?? 'guard') && { report: room.report ?? null }),
      ...this.#fromCab(room),
    };
  }

  /** Forgets rooms nobody used for a long time and returns them. */
  sweep() {
    const gone = [];
    for (const [code, room] of this.rooms) {
      if (room.online.guard || room.online.driver || this.now() - room.touched <= ROOM_TTL) continue;
      this.rooms.delete(code);
      gone.push(room);
    }
    return gone;
  }

  toJSON() {
    return [...this.rooms.values()].map(({ online, passengers, dispatchers, drive, ...room }) => room);
  }

  load(list) {
    for (const { delay = 0, ...room } of list) {
      // Rooms saved by an older version had one delay for the whole train.
      const stops = room.stops.map((s) => ({ platform: null, delay, ...s }));
      const alerts = (room.alerts ?? []).map((a) => ({ to: OTHER[a.from], at: 0, ...a }));
      this.rooms.set(room.code, { autoNext: true, clockOffset: 0, skipped: false, held: null, version: 1, queue: [], push: {}, computerAuto: {}, cab: { at: 0, station: null, delay: null }, ...room, stops, alerts, online: {}, passengers: new Set(), dispatchers: new Set() });
    }
  }
}
