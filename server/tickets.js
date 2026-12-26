import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { findStation } from '../shared/network.js';
import { CLASSES, MAX_PASSENGERS, TICKET_TYPES, judgeSold, lastDay, travelDay } from '../shared/sold.js';

const MAX_USED = 50_000;
const b64 = (data) => Buffer.from(data).toString('base64url');
const cleanName = (v) => {
  const name = String(v ?? '').replace(/[\s|]+/g, ' ').trim().slice(0, 40);
  return findStation(name) ?? name;
};

/** Sells and checks tickets. Each carries a signature, so it needs no list of sold tickets. */
export class Tickets {
  /** secret signs the tickets; without one it is made up and kept in file. */
  constructor({ file = null, secret = process.env.TICKET_SECRET, now = Date.now } = {}) {
    this.file = file;
    this.now = now;
    this.used = new Map(); // ticket number -> { until, uses: [{ at, train, back }] }
    let saved = {};
    if (file && existsSync(file)) {
      try {
        saved = JSON.parse(readFileSync(file, 'utf8'));
        this.used = new Map(saved.used);
      } catch (err) {
        console.error('Could not read the sold tickets:', err.message);
      }
    }
    this.own = !secret;
    this.secret = secret || saved.secret || randomBytes(32).toString('base64url');
    /** Tells tickets signed with another secret, such as one lost at a restart, from forged ones. */
    this.keyId = createHash('sha256').update(`id:${this.secret}`).digest('base64url').slice(0, 4);
    this.changed = this.own && !saved.secret;
  }

  save() {
    if (!this.file || !this.changed) return;
    mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileSync(`${this.file}.tmp`, JSON.stringify({ secret: this.own ? this.secret : undefined, used: [...this.used] }), { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
    this.changed = false;
  }

  #sign(body) {
    return b64(createHmac('sha256', this.secret).update(body).digest().subarray(0, 12));
  }

  /** Returns { ticket, code }, or null when something is missing or wrong. */
  sell({ from, to, type, class: seat, passengers } = {}) {
    const ticket = {
      id: randomBytes(5).toString('hex').toUpperCase(), sold: Math.floor(this.now() / 60_000) * 60_000, date: travelDay(this.now()),
      from: cleanName(from), to: cleanName(to), type, class: seat, passengers,
    };
    if (!ticket.from || !ticket.to || ticket.from === ticket.to || !TICKET_TYPES.includes(type) || !CLASSES.includes(seat)) return null;
    if (!Number.isInteger(passengers) || passengers < 1 || passengers > MAX_PASSENGERS) return null;
    // Kept short: the fewer characters, the larger the squares of the printed code.
    const body = b64([ticket.id, (ticket.sold / 60_000).toString(36), ticket.date, TICKET_TYPES.indexOf(type), CLASSES.indexOf(seat), passengers, ticket.from, ticket.to].join('|'));
    return { ticket, code: `${body}.${this.keyId}${this.#sign(body)}` };
  }

  /** { ticket } when genuine, otherwise { error: 'forged' | 'unknown' }. */
  read(code) {
    const [, body, seal] = /^([\w-]{20,400})\.([\w-]{20})$/.exec(String(code)) ?? [];
    if (!body) return { error: 'forged' };
    if (!seal.startsWith(this.keyId)) return { error: 'unknown' };
    if (!timingSafeEqual(Buffer.from(seal.slice(4)), Buffer.from(this.#sign(body)))) return { error: 'forged' };
    const [id, sold, date, type, seat, passengers, from, to] = Buffer.from(body, 'base64url').toString().split('|');
    return { ticket: { id, sold: parseInt(sold, 36) * 60_000, date, from, to, type: TICKET_TYPES[type], class: CLASSES[seat], passengers: +passengers } };
  }

  /** For anyone who scans a ticket with their own phone: what it is, and whether it was checked. */
  look(code) {
    const { ticket, error } = this.read(code);
    if (error) return { error };
    return { ticket, expired: lastDay(ticket) < travelDay(this.now()), uses: (this.used.get(ticket.id)?.uses ?? []).map(({ at, back }) => ({ at, back })) };
  }

  /** The guard's check on a train. A ticket that is good is marked as used there. */
  check(code, room) {
    const { ticket, error } = this.read(code);
    if (error === 'unknown') return { status: 'check', reasons: ['Sold by another server or before this one was reset, so it cannot be verified'], wrong: [] };
    if (error) return { status: 'invalid', reasons: ['Not a genuine ticket'], wrong: ['ticket'] };
    const { back, ...result } = judgeSold(ticket, room, travelDay(this.now()));
    const train = `${room.code}:${room.version}`;
    const known = this.used.get(ticket.id) ?? { until: lastDay(ticket), uses: [] };
    const before = known.uses.filter((u) => u.back === back);
    const here = before.find((u) => u.train === train);
    const other = before.findLast((u) => u.train !== train);
    if (result.status === 'valid' && other) result.status = 'check';
    if (result.status !== 'invalid' && !here) {
      known.uses.push({ at: this.now(), train, back });
      this.used.delete(ticket.id);
      this.used.set(ticket.id, known);
      if (this.used.size > MAX_USED) this.used.delete(this.used.keys().next().value);
      this.changed = true;
    }
    // Times are sent as they are: each device writes them in its own time zone.
    return { ...result, ticket, back, usedHere: here?.at ?? null, usedElsewhere: other?.at ?? null };
  }

  sweep() {
    const today = travelDay(this.now());
    for (const [id, { until }] of this.used) {
      if (until >= today) continue;
      this.used.delete(id);
      this.changed = true;
    }
  }
}
