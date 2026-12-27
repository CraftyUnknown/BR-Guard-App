import { findStation } from '../shared/network.js';
import { RoomError } from './rooms.js';

const MAX_BODY = 48 * 1024;
const STATUS = { wrong: 401, signed_out: 401, forbidden: 403, unknown: 404, taken: 409, slow_down: 429, unavailable: 503 };
const HEADERS = { 'cache-control': 'no-store', 'access-control-allow-origin': '*', 'x-content-type-options': 'nosniff' };

/** Allows a number of calls per address and time. */
class Limit {
  constructor(max, per, now) {
    Object.assign(this, { max, per, now, seen: new Map() });
  }

  take(key) {
    const s = this.seen.get(key);
    const fresh = !s || this.now() - s.since > this.per;
    if (fresh && this.seen.size > 10_000) this.seen.clear();
    const next = fresh ? { since: this.now(), n: 1 } : { ...s, n: s.n + 1 };
    this.seen.set(key, next);
    if (next.n > this.max) throw new RoomError('slow_down', 'Too many tries. Wait a few minutes.');
  }
}

/** Everything that is not a live room: departure boards, accounts, friends, leaderboards and planned shifts. */
export function createApi({ rooms, accounts, plans, available = true, now = Date.now }) {
  const any = new Limit(240, 60_000, now);
  const entry = new Limit(30, 15 * 60_000, now);
  const register = new Limit(8, 60 * 60_000, now);
  // Addresses can be made up, so there is also a limit for everybody together.
  const registerAll = new Limit(200, 60 * 60_000, now);

  const open = {
    board: ({ station }) => {
      const name = findStation(String(station ?? ''));
      if (!name) throw new RoomError('unknown', 'That station is not on the map.');
      return { station: name, trains: rooms.board(name) };
    },
    register: (body, { ip }) => { register.take(ip); registerAll.take('all'); return accounts.register(body); },
    login: (body, { ip }) => { entry.take(ip); return accounts.login(body); },
    recover: (body, { ip }) => { entry.take(ip); return accounts.recover(body); },
    leaderboard: (body, { user }) => accounts.leaderboard(user, body),
    plan: ({ code }, { user }) => plans.view(user, plans.find(code)),
  };
  const signedIn = {
    me: (_, { user }) => ({ me: accounts.me(user) }),
    logout: (_, { user, token }) => accounts.logout(user, token),
    settings: (body, { user }) => accounts.settings(user, body),
    password: (body, { user }) => accounts.changePassword(user, body),
    remove: async (body, { user }) => {
      const answer = await accounts.remove(user, body);
      plans.forget(user.id);
      return answer;
    },
    friends: (_, { user }) => accounts.friends(user),
    befriend: (body, { user }) => accounts.befriend(user, body),
    unfriend: (body, { user }) => accounts.unfriend(user, body),
    plans: (_, { user }) => plans.list(user),
    'plan-create': (body, { user }) => plans.create(user, body),
    'plan-delete': (body, { user }) => plans.remove(user, body),
    'plan-train': (body, { user }) => plans.train(user, body),
    'plan-seat': (body, { user }) => plans.seat(user, body),
    'plan-open': (body, { user }) => plans.open(user, body),
  };

  const read = (req) => new Promise((resolve, reject) => {
    let size = 0;
    const parts = [];
    req.on('data', (part) => {
      size += part.length;
      if (size > MAX_BODY) {
        reject(new RoomError('invalid', 'That is too much at once.'));
        req.destroy();
      } else parts.push(part);
    });
    req.on('end', () => {
      try {
        const body = JSON.parse(Buffer.concat(parts).toString() || '{}');
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new SyntaxError('not an object');
        resolve(body);
      } catch {
        reject(new RoomError('invalid', 'That request could not be handled.'));
      }
    });
    req.on('error', reject);
  });

  /** Answers /api/<name>. Everything is a POST with JSON, so nothing private ends up in an address. */
  return async (req, res, name) => {
    const answer = (status, data) => res.headersSent || res.writeHead(status, { ...HEADERS, 'content-type': 'application/json' }).end(JSON.stringify(data));
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { ...HEADERS, 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'POST', 'access-control-max-age': '86400' }).end();
      return;
    }
    try {
      if (req.method !== 'POST') return answer(405, { code: 'invalid', message: 'Use POST.' });
      const run = Object.hasOwn(open, name) ? open[name] : Object.hasOwn(signedIn, name) ? signedIn[name] : null;
      if (!run) return answer(404, { code: 'unknown', message: 'The server does not know this. It may need an update.' });
      // Render and other hosts put the visitor's own address first.
      const ip = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || req.socket.remoteAddress;
      any.take(ip);
      const body = await read(req);
      if (!available && name !== 'board') throw new RoomError('unavailable', 'Accounts are not available right now. Rooms still work.');
      const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? null;
      const user = token ? accounts.who(token) : null;
      if (!user && !Object.hasOwn(open, name)) throw new RoomError('signed_out', 'Sign in first.');
      answer(200, await run(body, { user, token, ip }));
    } catch (err) {
      if (err instanceof RoomError) return answer(STATUS[err.code] ?? 400, { code: err.code, message: err.message });
      console.error(err);
      answer(500, { code: 'broken', message: 'That request could not be handled.' });
    }
  };
}
