import { randomInt } from 'node:crypto';
import { findConflicts } from '../shared/conflicts.js';
import { ukToday } from '../shared/time.js';
import { cleanTimetable, cleanText, ROLES, RoomError } from './rooms.js';

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_PLANS = 20;
const MAX_TRAINS = 40;
const KEPT = 14 * 86_400_000;
const fail = (message, code = 'invalid') => new RoomError(code, message);

/** Shifts planned ahead: trains with their timetables, and who drives and guards each of them. */
export class Plans {
  constructor(store, rooms, now = Date.now) {
    Object.assign(this, { store, rooms, now });
  }

  find(code) {
    const plan = this.store.get(`plan:${cleanText(code, 10).toUpperCase()}`);
    if (!plan) throw fail('No shift has that code.', 'unknown');
    return plan;
  }

  #save(plan) {
    this.store.put(`plan:${plan.code}`, plan);
    return plan;
  }

  #own(user, plan) {
    if (plan.owner.id !== user.id) throw fail('Only the person who made this shift can change it.', 'forbidden');
  }

  #train(plan, id) {
    const train = plan.trains.find((t) => t.id === id);
    if (!train) throw fail('That train is not in the shift any more.', 'unknown');
    return train;
  }

  create(user, { title, date }) {
    const name = cleanText(title, 40);
    if (!name) throw fail('Give the shift a name.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') || Number.isNaN(Date.parse(date)) || Math.abs(Date.parse(date) - this.now()) > 366 * 86_400_000) throw fail('Choose a day within the next year.');
    if (this.store.all('plan:').filter((p) => p.owner.id === user.id).length >= MAX_PLANS) throw fail(`At most ${MAX_PLANS} shifts can be planned. Delete an old one first.`);
    let code;
    do code = Array.from({ length: 6 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
    while (this.store.get(`plan:${code}`));
    return this.view(user, this.#save({ code, title: name, date, owner: { id: user.id, name: user.name }, trains: [], nextId: 1 }));
  }

  list(user) {
    const mine = this.store.all('plan:').filter((p) => p.owner.id === user.id || p.trains.some((t) => ROLES.some((r) => t.crew[r]?.id === user.id)));
    return { plans: mine.sort((a, b) => a.date.localeCompare(b.date)).map((p) => ({ code: p.code, title: p.title, date: p.date, owner: p.owner.name, trains: p.trains.length, seats: p.trains.filter((t) => ROLES.some((r) => t.crew[r]?.id === user.id)).length })) };
  }

  remove(user, { code }) {
    const plan = this.find(code);
    this.#own(user, plan);
    this.store.delete(`plan:${plan.code}`);
    return this.list(user);
  }

  /** Adds a train, replaces the timetable of one that has not started, or takes it out (timetable: null). */
  train(user, { code, id, timetable }) {
    const plan = this.find(code);
    this.#own(user, plan);
    if (id === undefined) {
      if (plan.trains.length >= MAX_TRAINS) throw fail(`A shift has at most ${MAX_TRAINS} trains.`);
      plan.trains.push({ id: plan.nextId++, ...cleanTimetable(timetable ?? {}), crew: {}, room: null });
    } else {
      const train = this.#train(plan, id);
      if (timetable === null) plan.trains = plan.trains.filter((t) => t !== train);
      else if (train.room) throw fail('This train has already started.');
      else Object.assign(train, cleanTimetable(timetable ?? {}));
    }
    return this.view(user, this.#save(plan));
  }

  /** Takes a free place in the crew or gives it back. Whoever made the shift can free any place. */
  seat(user, { code, id, role, take }) {
    const plan = this.find(code);
    if (!ROLES.includes(role)) throw fail('Choose guard or driver.');
    const { crew } = this.#train(plan, id);
    const holder = crew[role];
    if (take === true) {
      if (holder && holder.id !== user.id) throw fail(`${holder.name} already has that place.`, 'taken');
      crew[role] = { id: user.id, name: user.name };
    } else if (holder) {
      if (holder.id !== user.id && plan.owner.id !== user.id) throw fail('Only they can give up their place.', 'forbidden');
      delete crew[role];
    }
    return this.view(user, this.#save(plan));
  }

  #state(train) {
    if (!train.room) return { state: 'planned' };
    const room = this.rooms.rooms.get(train.room.code);
    if (train.room.done || !room || room.version !== train.room.version || room.next >= room.stops.length) return { state: 'done' };
    const s = room.stops[room.next];
    return { state: 'running', next: s.name, delay: s.delay };
  }

  /** Opens the train's room, or leads to the one the partner opened. Returns what is needed to join it. */
  open(user, { code, id, role, listed }) {
    const plan = this.find(code);
    const train = this.#train(plan, id);
    if (!ROLES.includes(role) || train.crew[role]?.id !== user.id) throw fail('Take this place in the crew first.', 'forbidden');
    const { state } = this.#state(train);
    if (state === 'done') throw fail('This train has already finished.');
    if (state === 'running') return { code: train.room.code, role };
    const { room, token } = this.rooms.create(role, { service: train.service, stops: train.stops, next: train.next, listed });
    train.room = { code: room.code, version: room.version };
    this.#save(plan);
    return { code: room.code, role, token };
  }

  view(user, plan) {
    const name = (n) => { const t = plan.trains.find((x) => x.id === n); return `${t.service} to ${t.stops.at(-1).name}`; };
    return {
      plan: {
        code: plan.code, title: plan.title, date: plan.date, owner: plan.owner.name, mine: plan.owner.id === user?.id,
        trains: [...plan.trains].sort((a, b) => a.stops[0].time - b.stops[0].time).map((t) => ({
          id: t.id, service: t.service, stops: t.stops, next: t.next, ...this.#state(t),
          crew: Object.fromEntries(ROLES.map((r) => [r, t.crew[r] ? { name: t.crew[r].name, me: t.crew[r].id === user?.id } : null])),
        })),
        conflicts: findConflicts(plan.trains).map((c) => ({ ...c, a: name(c.a), b: name(c.b) })),
      },
    };
  }

  /** A renamed or deleted person must not hold places. */
  forget(id) {
    for (const plan of this.store.all('plan:')) {
      if (plan.owner.id === id) {
        this.store.delete(`plan:${plan.code}`);
        continue;
      }
      let changed = false;
      for (const t of plan.trains) for (const r of ROLES) if (t.crew[r]?.id === id) changed = delete t.crew[r];
      if (changed) this.#save(plan);
    }
  }

  sweep() {
    const oldest = ukToday(new Date(this.now() - KEPT));
    for (const plan of this.store.all('plan:')) if (plan.date < oldest) this.store.delete(`plan:${plan.code}`);
  }
}
