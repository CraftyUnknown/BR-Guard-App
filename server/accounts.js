import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { RoomError } from './rooms.js';

const derive = promisify(scrypt);
const NAME = /^[A-Za-z0-9_]{3,20}$/;
const MAX_SESSIONS = 10;
const MAX_FRIENDS = 100;
const KEPT_TRIPS = 30;
const KEPT_WEEKS = 12;
/** Nobody leads the punctuality list after a single lucky station. */
const ENOUGH_STATIONS = 10;
const TRIES = 10;
const LOCKED = 10 * 60_000;

const fail = (code, message) => new RoomError(code, message);
const digest = (text) => createHash('sha256').update(text).digest('base64url');
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const FIELDS = ['trips', 'guard', 'driver', 'stations', 'onTime', 'delay', 'checked', 'invalid', 'sold'];
const add = (to = {}, points) => {
  for (const f of FIELDS) if (points[f]) to[f] = (to[f] ?? 0) + points[f];
  return to;
};
const facts = (s = {}) => ({
  ...Object.fromEntries(FIELDS.map((f) => [f, s[f] ?? 0])),
  punctual: s.stations ? Math.round(((s.onTime ?? 0) / s.stations) * 100) : null,
  average: s.stations ? Math.round(((s.delay ?? 0) / s.stations) * 10) / 10 : null,
});
/** The Monday of that week, as yyyy-mm-dd. */
export const weekOf = (at) => {
  const d = new Date(at);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};
export const BOARDS = ['trips', 'stations', 'punctual', 'checked'];

/** People with a name and a password. No e-mail address is asked for, so a recovery code replaces a lost password. */
export class Accounts {
  constructor(store, now = Date.now) {
    this.store = store;
    this.now = now;
    this.names = new Map(store.all('user:').map((u) => [u.name.toLowerCase(), u.id]));
    this.failed = new Map();
    /** Tells which train someone is on: (id) => { code, role, service, to, next } or null. */
    this.trainOf = () => null;
  }

  get(id) {
    return this.store.get(`user:${id}`);
  }

  byName(name) {
    return this.get(this.names.get(String(name ?? '').trim().toLowerCase()));
  }

  #save(user) {
    this.store.put(`user:${user.id}`, user);
  }

  async #hash(password, salt = randomBytes(16).toString('base64url')) {
    return { salt, hash: (await derive(password, salt, 32)).toString('base64url') };
  }

  #password(value) {
    const password = String(value ?? '');
    if (password.length < 8 || password.length > 100) throw fail('invalid', 'A password needs at least 8 characters.');
    return password;
  }

  /** Counts wrong passwords and codes for one name, so that they cannot be tried out in bulk. */
  async #guarded(name, check) {
    const key = String(name).toLowerCase();
    const f = this.failed.get(key);
    if (f && f.n >= TRIES && this.now() - f.at < LOCKED) throw fail('slow_down', 'Too many wrong tries. Wait ten minutes.');
    // Counted before checking, so that many at once do not slip through.
    this.failed.set(key, { n: f && this.now() - f.at < LOCKED ? f.n + 1 : 1, at: this.now() });
    if (this.failed.size > 5000) this.failed.delete(this.failed.keys().next().value);
    const ok = await check();
    if (ok) this.failed.delete(key);
    return ok;
  }

  #session(user) {
    const token = `${user.id}.${randomBytes(24).toString('base64url')}`;
    user.sessions = [digest(token), ...user.sessions].slice(0, MAX_SESSIONS);
    this.#save(user);
    return token;
  }

  /** The account a token belongs to, or null. */
  who(token) {
    const user = this.get(String(token ?? '').split('.')[0]);
    return user?.sessions.includes(digest(String(token))) ? user : null;
  }

  async register({ name, password, listed }) {
    const wanted = String(name ?? '').trim();
    if (!NAME.test(wanted)) throw fail('invalid', 'A name has 3 to 20 letters, digits or underscores.');
    const secret = await this.#hash(this.#password(password));
    if (this.names.has(wanted.toLowerCase())) throw fail('taken', 'That name is taken. Choose another one.');
    const recovery = this.#code();
    const user = { id: randomBytes(9).toString('base64url'), name: wanted, secret, recovery: digest(recovery), created: this.now(), sessions: [], friends: [], requests: [], listed: listed === true, share: true, total: {}, weeks: {}, trips: [] };
    this.names.set(wanted.toLowerCase(), user.id);
    return { token: this.#session(user), recovery, me: this.me(user) };
  }

  #code() {
    const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    return Array.from(randomBytes(16), (b, i) => (i && i % 4 === 0 ? '-' : '') + letters[b % 32]).join('');
  }

  async login({ name, password }) {
    const user = this.byName(name);
    const wrong = () => fail('wrong', 'Name or password is wrong.');
    const ok = await this.#guarded(name, async () => {
      // An unknown name takes just as long as a wrong password.
      const { hash } = await this.#hash(String(password ?? '').slice(0, 100), user?.secret.salt);
      return !!user && same(hash, user.secret.hash);
    });
    if (!ok) throw wrong();
    return { token: this.#session(user), me: this.me(user) };
  }

  async recover({ name, recovery, password }) {
    const user = this.byName(name);
    const next = this.#password(password);
    const given = digest(String(recovery ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/(.{4})(?=.)/g, '$1-'));
    if (!(await this.#guarded(`${name} recovery`, async () => !!user && same(given, user.recovery)))) throw fail('wrong', 'Name or recovery code is wrong.');
    user.secret = await this.#hash(next);
    user.sessions = [];
    const fresh = this.#code();
    user.recovery = digest(fresh);
    return { token: this.#session(user), recovery: fresh, me: this.me(user) };
  }

  async #confirm(user, password) {
    const ok = await this.#guarded(user.name, async () => same((await this.#hash(String(password ?? '').slice(0, 100), user.secret.salt)).hash, user.secret.hash));
    if (!ok) throw fail('wrong', 'The password is wrong.');
  }

  async changePassword(user, { old, password }) {
    const next = this.#password(password);
    await this.#confirm(user, old);
    user.secret = await this.#hash(next);
    user.sessions = [];
    return { token: this.#session(user) };
  }

  logout(user, token) {
    user.sessions = user.sessions.filter((s) => s !== digest(token));
    this.#save(user);
    return {};
  }

  async remove(user, { password }) {
    await this.#confirm(user, password);
    for (const u of this.store.all('user:')) {
      if (!u.friends.includes(user.id) && !u.requests.includes(user.id)) continue;
      u.friends = u.friends.filter((id) => id !== user.id);
      u.requests = u.requests.filter((id) => id !== user.id);
      this.#save(u);
    }
    this.names.delete(user.name.toLowerCase());
    this.store.delete(`user:${user.id}`);
    return {};
  }

  settings(user, { listed, share }) {
    if (typeof listed === 'boolean') user.listed = listed;
    if (typeof share === 'boolean') user.share = share;
    this.#save(user);
    return { me: this.me(user) };
  }

  me(user) {
    return { name: user.name, created: user.created, listed: user.listed, share: user.share, total: facts(user.total), week: facts(user.weeks[weekOf(this.now())]), trips: user.trips, requests: user.requests.length, lasting: this.store.lasting };
  }

  /** Points for a finished train. */
  credit(id, points, trip) {
    const user = this.get(id);
    if (!user) return;
    user.total = add(user.total, points);
    const week = weekOf(this.now());
    user.weeks[week] = add(user.weeks[week], points);
    for (const old of Object.keys(user.weeks).sort().slice(0, -KEPT_WEEKS)) delete user.weeks[old];
    user.trips = [trip, ...user.trips].slice(0, KEPT_TRIPS);
    this.#save(user);
  }

  friends(user) {
    const list = user.friends.map((id) => this.get(id)).filter(Boolean);
    return {
      friends: list.map((f) => ({ name: f.name, week: facts(f.weeks[weekOf(this.now())]), total: facts(f.total), train: f.share ? this.trainOf(f.id) : null })).sort((a, b) => !!b.train - !!a.train || a.name.localeCompare(b.name)),
      requests: user.requests.map((id) => this.get(id)?.name).filter(Boolean),
    };
  }

  befriend(user, { name }) {
    const other = this.byName(name);
    if (!other) throw fail('unknown', 'Nobody has that name.');
    if (other === user) throw fail('invalid', 'That is you.');
    if (user.friends.includes(other.id)) throw fail('invalid', `${other.name} is already your friend.`);
    if (user.friends.length >= MAX_FRIENDS || other.friends.length >= MAX_FRIENDS) throw fail('invalid', `At most ${MAX_FRIENDS} friends are possible.`);
    if (user.requests.includes(other.id)) {
      user.requests = user.requests.filter((id) => id !== other.id);
      user.friends.push(other.id);
      other.friends.push(user.id);
      this.#save(user);
      this.#save(other);
      return { ...this.friends(user), became: other.name };
    }
    if (!other.requests.includes(user.id)) {
      if (other.requests.length >= MAX_FRIENDS) throw fail('invalid', `${other.name} has too many open requests.`);
      other.requests.push(user.id);
      this.#save(other);
    }
    return { ...this.friends(user), asked: other.name };
  }

  /** Turns down a request or ends a friendship. */
  unfriend(user, { name }) {
    const other = this.byName(name);
    if (other) {
      user.requests = user.requests.filter((id) => id !== other.id);
      user.friends = user.friends.filter((id) => id !== other.id);
      other.friends = other.friends.filter((id) => id !== user.id);
      this.#save(user);
      this.#save(other);
    }
    return this.friends(user);
  }

  /** period: 'week' or 'all'. user is null for visitors, who see only those who agreed to be listed. */
  leaderboard(user, { period, by, friends }) {
    if (!BOARDS.includes(by)) throw fail('invalid', 'Unknown list.');
    const week = weekOf(this.now());
    const people = friends === true
      ? user ? [user, ...user.friends.map((id) => this.get(id)).filter(Boolean)] : []
      : this.store.all('user:').filter((u) => u.listed || u === user);
    const rows = people
      .map((u) => ({ u, s: facts(period === 'all' ? u.total : u.weeks[week]) }))
      .filter(({ s }) => (by === 'punctual' ? s.stations >= ENOUGH_STATIONS : s[by] > 0))
      .sort((a, b) => b.s[by] - a.s[by] || b.s.stations - a.s.stations || a.u.name.localeCompare(b.u.name))
      .map(({ u, s }, i) => ({ place: i + 1, name: u.name, value: s[by], trips: s.trips, me: u === user, hidden: !u.listed && friends !== true }));
    return { rows: rows.slice(0, 50), mine: rows.find((r) => r.me) ?? null, enough: ENOUGH_STATIONS };
  }
}
