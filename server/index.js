import { randomBytes } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Downloads } from './downloads.js';
import { DECLINE, cleanAsk, cleanCard, cleanTicket } from '../shared/auto.js';
import { PROTOCOL } from '../shared/protocol.js';
import { Accounts } from './accounts.js';
import { createApi } from './api.js';
import { Plans } from './plans.js';
import { databaseStore, fileStore, memoryStore } from './store.js';
import { credit } from './trips.js';
import { alertText, formatTime, shiftFor } from '../shared/time.js';
import { Push, cleanSubscription } from './push.js';
import { COMPUTER_OF, RoomError, Rooms } from './rooms.js';
import { Tickets } from './tickets.js';

/** For how long a phone had seen a ticket, in milliseconds. */
const age = ({ age: ms }) => (Number.isFinite(ms) && ms >= 0 ? ms : null);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm',
};

export function createServer({ dataFile = null, store = memoryStore(), available = true, now = Date.now, downloads = new Downloads({ token: process.env.GITHUB_TOKEN }), push = new Push({ file: dataFile && path.join(path.dirname(dataFile), 'push-keys.json') }), tickets = new Tickets({ file: dataFile && path.join(path.dirname(dataFile), 'tickets.json'), now }) } = {}) {
  const rooms = new Rooms(now);
  const accounts = new Accounts(store, now);
  const plans = new Plans(store, rooms, now);
  const api = createApi({ rooms, accounts, plans, available, now });
  const pairing = new Map(); // code shown as a QR on a computer -> its socket
  accounts.trainOf = (id) => {
    for (const room of rooms.rooms.values()) {
      const role = ['guard', 'driver'].find((r) => room.users?.[r]?.id === id && room.online[r]);
      if (role && room.next < room.stops.length) return { code: room.code, role, service: room.service, to: room.stops.at(-1).name, next: room.stops[room.next].name };
    }
    return null;
  };
  rooms.onFinish = (room, rep) => {
    if (!rep.counts) return;
    const paid = new Set();
    for (const [role, person] of Object.entries(room.trip.crew)) {
      // One person on both seats made one trip.
      if (paid.has(person.id)) continue;
      paid.add(person.id);
      const points = credit(room.trip, role, room.stops, rep);
      // Someone who joined at the very end has done nothing yet.
      if (points.stations >= 2) accounts.credit(person.id, points, { ...rep, role });
    }
  };
  // With a database, rooms are kept there too, because the disk may not last.
  if (store.get('rooms')) rooms.load(store.get('rooms'));
  else if (dataFile && existsSync(dataFile)) {
    try {
      rooms.load(JSON.parse(readFileSync(dataFile, 'utf8')));
    } catch (err) {
      console.error('Could not restore rooms:', err.message);
    }
  }
  let savedRooms = null;
  const save = () => {
    tickets.save();
    if (store.close) {
      const text = JSON.stringify(rooms);
      if (text !== savedRooms) store.put('rooms', JSON.parse(text));
      savedRooms = text;
      return;
    }
    if (!dataFile) return;
    mkdirSync(path.dirname(dataFile), { recursive: true });
    writeFileSync(`${dataFile}.tmp`, JSON.stringify(rooms));
    renameSync(`${dataFile}.tmp`, dataFile);
  };

  const server = http.createServer((req, res) => {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (pathname === '/healthz') {
      res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
      return;
    }
    const call = /^\/api\/([a-z-]+)$/.exec(pathname)?.[1];
    if (call) {
      api(req, res, call);
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }
    if (pathname === '/ticket') {
      const code = new URL(req.url, 'http://x').searchParams.get('code');
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*' }).end(JSON.stringify(tickets.look(code)));
      return;
    }
    if (pathname === '/push-key') {
      res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store', 'access-control-allow-origin': '*' }).end(push.publicKey);
      return;
    }
    const app = /^\/download\/(\w+)$/.exec(pathname)?.[1];
    if (app || pathname === '/downloads.json') {
      const answer = app
        ? downloads.link(app).then((url) => (url ? res.writeHead(302, { location: url, 'cache-control': 'no-store' }).end() : res.writeHead(404, { 'content-type': 'text/plain' }).end('This app has not been released yet.')))
        : downloads.list().then((list) => res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-cache' }).end(JSON.stringify(list)));
      answer.catch((err) => {
        console.error('Download failed:', err.message);
        res.writeHead(502, { 'content-type': 'text/plain' }).end('The download cannot be reached right now. Try again later.');
      });
      return;
    }
    const file = path.join(ROOT, pathname === '/' ? 'index.html' : pathname);
    if (!file.startsWith(ROOT + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
      return;
    }
    res.writeHead(200, {
      'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      'content-length': statSync(file).size,
      'cache-control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : pathname.startsWith('/ocr/') ? 'public, max-age=86400' : 'no-cache',
      'x-content-type-options': 'nosniff',
      'permissions-policy': 'camera=(self), screen-wake-lock=(self)',
    });
    if (req.method === 'HEAD') res.end();
    else createReadStream(file).pipe(res);
  });

  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 32 * 1024 });
  const send = (ws, data) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(data));
  const broadcast = (room) => {
    const state = rooms.view(room);
    for (const ws of Object.values(room.online)) if (ws) send(ws, { t: 'state', room: state });
    if (room.passengers.size) {
      const seen = rooms.view(room, 'passenger');
      for (const ws of room.passengers) send(ws, { t: 'state', room: seen });
    }
    if (room.dispatchers.size) {
      const seen = rooms.view(room, 'dispatcher');
      for (const ws of room.dispatchers) send(ws, { t: 'train', room: seen });
    }
  };

  /** Reaches guard or driver while their browser is in the background or closed. */
  const notify = (room, role, title, text, tag, wanted = () => true) => {
    const target = room.push[role];
    const ws = room.online[role];
    if (!target || (ws && !ws.hidden) || !wanted(target)) return;
    const body = text(shiftFor(target.zone, room.clockOffset, now()));
    push.notify(target.sub, { title, body, tag }).then((ok) => {
      if (!ok && room.push[role] === target) delete room.push[role];
    });
  };
  const FROM = { guard: 'Guard', driver: 'Driver', dispatcher: 'Dispatcher' };
  rooms.onAlert = (room, alert) => notify(room, alert.to, FROM[alert.from], (shift) => alertText(alert, shift), alert.kind === 'delay' ? 'delay' : `alert-${alert.id}`);
  rooms.onSwitch = (room) => {
    const s = room.stops[room.next];
    for (const role of ['guard', 'driver']) notify(room, role, 'Next train', (shift) => `Timetable updated - Departure ${formatTime(s.time + s.delay + shift)}`, 'timetable');
  };
  const countdown = ({ room, stop, left }) => {
    if (room.online.guard) send(room.online.guard, { t: 'soon', name: stop.name, left });
    notify(room, 'guard', `Departure in ${left} seconds`, (shift) => `${formatTime(stop.time + stop.delay + shift)} ${stop.name}`, 'soon', (target) => target.countdown);
  };
  const unwatch = (ws, room) => {
    ws.trains.delete(room);
    room.dispatchers.delete(ws);
    if (!room.dispatchers.size) broadcast(room);
  };
  /** A dispatcher's desk: one connection that follows several rooms. */
  const desk = (ws, msg) => {
    if (msg.t === 'watch') {
      const codes = Array.isArray(msg.codes) ? msg.codes.slice(0, 30) : [];
      // Each code costs as much as a join would, so that codes cannot be tried in bulk.
      ws.budget -= Math.max(0, codes.length - 1);
      if (!ws.trains) {
        leave(ws);
        ws.trains = new Set();
      }
      const missing = [];
      for (const code of codes) {
        const room = ws.trains.size < 30 ? rooms.watch(code, ws) : null;
        if (!room) missing.push(String(code).slice(0, 10));
        else ws.trains.add(room);
      }
      send(ws, { t: 'board', missing });
      ws.trains.forEach(broadcast);
      return;
    }
    if (!ws.trains) throw new RoomError('no_seat', 'Open the dispatcher’s desk first.');
    const chosen = [...ws.trains].filter((room) => msg.codes?.includes?.(room.code));
    if (msg.t === 'unwatch') chosen.forEach((room) => unwatch(ws, room));
    else if (msg.t === 'seen') {
      for (const room of chosen) {
        rooms.seenByDispatcher(room);
        broadcast(room);
      }
    }
    else {
      if (!chosen.length) throw new RoomError('invalid', 'Choose a train first.');
      for (const room of chosen) {
        rooms.dispatch(room, msg.text);
        broadcast(room);
      }
      send(ws, { t: 'sent', trains: chosen.length });
    }
  };
  const leave = (ws) => {
    const { room, role } = ws.seat ?? {};
    ws.seat = null;
    for (const train of ws.trains ?? []) unwatch(ws, train);
    room?.passengers.delete(ws);
    if (room && room.online[role] === ws) {
      room.online[role] = null;
      broadcast(room);
    }
  };

  const seat = (ws, room, role, token) => {
    leave(ws);
    if (role === 'passenger') {
      room.passengers.add(ws);
      ws.seat = { room, role };
      send(ws, { t: 'joined', code: room.code, role });
      return send(ws, { t: 'state', room: rooms.view(room, role) });
    }
    const old = room.online[role];
    room.online[role] = ws;
    ws.seat = { room, role };
    if (old && old !== ws) old.close(4000, 'replaced');
    send(ws, { t: 'joined', code: room.code, role, token });
    broadcast(room);
  };
  const offerPairing = (ws) => {
    pairing.delete(ws.pairCode);
    ws.pairCode = randomBytes(6).toString('hex').toUpperCase().slice(0, 10);
    pairing.set(ws.pairCode, ws);
    send(ws, { t: 'pair', code: ws.pairCode });
  };

  /** Messages between a phone and its linked computer. Returns true when handled. */
  const computerAction = ({ room, role }, action) => {
    if (role === 'passenger') return false;
    if (role === 'guard' && action?.type === 'sell') {
      const sale = tickets.sell(action.ticket);
      if (sale && room.trip) room.trip.sold++;
      if (!sale) throw new RoomError('invalid', 'That ticket is not complete. Choose two different stations.');
      send(room.online.guard, { t: 'sold', ...sale });
      return true;
    }
    if (role === 'guard' && action?.type === 'checkTicket') {
      const code = String(action.code ?? '').slice(0, 500);
      send(room.online.guard, { t: 'checked', code, result: tickets.check(code, room) });
      return true;
    }
    if (action?.type === 'push' && ['guard', 'driver'].includes(role)) {
      const sub = action.sub && cleanSubscription(action.sub);
      if (action.sub && !sub) throw new RoomError('push', 'Notifications do not work in this browser.');
      if (!sub) {
        delete room.push[role];
        return true;
      }
      let zone = String(action.zone);
      try {
        shiftFor(zone);
      } catch {
        zone = 'Europe/London';
      }
      room.push[role] = { sub, zone, countdown: action.countdown === true };
      return true;
    }
    const mine = COMPUTER_OF[role];
    const computer = room.online[mine];
    if (mine && action?.type === 'link') {
      const target = pairing.get(String(action.code ?? '').trim().toUpperCase());
      if (!target) throw new RoomError('no_pair', 'That computer code is not active. Scan the one on its screen now.');
      pairing.delete(target.pairCode);
      seat(target, room, mine, rooms.linkComputer(room, mine));
    } else if (mine && action?.type === 'unlink') {
      rooms.unlinkComputer(room, mine);
      if (computer) {
        room.online[mine] = null;
        computer.seat = null;
        send(computer, { t: 'error', code: 'unlinked', message: `The ${role} unlinked this computer.` });
      }
      broadcast(room);
    } else if (role === 'guard' && action?.type === 'scan' && action.status === 'waiting') {
      // The scanner is open; it may still be asking for something, and the computer must not be faster.
      if (computer) send(computer, { t: 'waiting', wants: ['card', 'class'].includes(action.wants) ? action.wants : null, ticket: cleanTicket(action.ticket), age: age(action) });
    } else if (role === 'guard' && action?.type === 'scan') {
      if (computer && ['valid', 'invalid'].includes(action.status)) send(computer, { t: 'scan', status: action.status, card: cleanCard(action.card), first: typeof action.first === 'boolean' ? action.first : null, ticket: cleanTicket(action.ticket), age: age(action) });
    } else if (!mine && action?.type === 'auto') {
      room.computerAuto[role] = action.on === true;
      broadcast(room);
    } else if (role === 'desktop' && action?.type === 'result') {
      if (room.online.guard) send(room.online.guard, { t: 'desktop-result', text: String(action.text ?? '').slice(0, 160) });
    } else if (role === 'desktop' && action?.type === 'ask') {
      // A ticket the computer leaves to the guard; without one, the last question no longer matters.
      if (room.online.guard) send(room.online.guard, { t: 'ask', ask: cleanAsk(action.ask) });
    } else if (role === 'guard' && action?.type === 'decide') {
      if (computer && Number.isInteger(action.id)) send(computer, { t: 'decide', id: action.id, accept: action.accept === true, reason: Object.hasOwn(DECLINE, action.reason) ? action.reason : null });
    } else if (role === 'desktop' && action?.type === 'ticket') {
      // Tickets judged by the computer count towards the guard's shift, which is kept on their phone.
      const { status, reasons, wrong, type, from, to } = action.ticket ?? {};
      const list = (v) => (Array.isArray(v) ? v.slice(0, 6).map((r) => String(r).slice(0, 160)) : []);
      const text = (v) => (v ? String(v).slice(0, 60) : null);
      if (room.online.guard && ['valid', 'invalid', 'check'].includes(status)) send(room.online.guard, { t: 'ticket', ticket: { status, reasons: list(reasons), wrong: list(wrong), type: text(type), from: text(from), to: text(to) } });
    } else if (role === 'desktop' && action?.type === 'signal') {
      const text = rooms.signal(room);
      if (text) for (const ws of [room.online.guard, room.online.desktop]) if (ws) send(ws, { t: 'desktop-result', text });
      broadcast(room);
    } else if (role === 'cab' && action?.type === 'doors') {
      rooms.setDoors(room, action.open);
      broadcast(room);
    } else if (role === 'cab' && action?.type === 'drive') {
      // About every second, so only the driver gets it at once; the rest is told when the signal changes.
      const was = room.drive?.signal;
      const drive = rooms.setDrive(room, action.drive);
      if (room.online.driver) send(room.online.driver, { t: 'drive', drive });
      if (was?.name !== drive?.signal?.name || was?.aspect !== drive?.signal?.aspect) broadcast(room);
    } else if (role === 'cab' && action?.type === 'add') {
      if (rooms.addFromCab(room, action)) broadcast(room);
    } else if (role === 'cab' && action?.type === 'cab') {
      rooms.syncCab(room, action);
      broadcast(room);
    } else return false;
    return true;
  };

  wss.on('connection', (ws) => {
    ws.alive = true;
    ws.budget = 40;
    ws.on('pong', () => (ws.alive = true));
    ws.on('error', () => {});
    ws.on('close', () => {
      pairing.delete(ws.pairCode);
      leave(ws);
    });
    ws.on('message', (raw) => {
      if (--ws.budget < 0) return send(ws, { t: 'error', code: 'slow_down', message: 'Too fast. Wait a moment.' });
      try {
        const msg = JSON.parse(raw);
        if (msg?.t === 'ping') return send(ws, { t: 'pong', protocol: PROTOCOL });
        if (msg?.t === 'create' || msg?.t === 'join') {
          const { room, token } = msg.t === 'create' ? rooms.create(msg.role, msg.timetable) : rooms.join(msg.code, msg.role, msg.token);
          // Whoever is signed in gets this train into their statistics.
          rooms.seated(room, msg.role, accounts.who(msg.account));
          return seat(ws, room, msg.role, token);
        }
        if (msg?.t === 'desktop') return offerPairing(ws);
        if (msg?.t === 'hidden') return void (ws.hidden = msg.on === true);
        if (['watch', 'unwatch', 'dispatch', 'seen'].includes(msg?.t)) return desk(ws, msg);
        if (msg?.t === 'act') {
          if (!ws.seat) throw new RoomError('no_seat', 'Join a room first.');
          if (computerAction(ws.seat, msg.action)) return;
          rooms.act(ws.seat.room, ws.seat.role, msg.action);
          return broadcast(ws.seat.room);
        }
      } catch (err) {
        if (err instanceof RoomError) return send(ws, { t: 'error', code: err.code, message: err.message });
        if (!(err instanceof SyntaxError)) console.error(err);
        send(ws, { t: 'error', code: 'invalid', message: 'That request could not be handled.' });
      }
    });
  });

  const timers = [
    setInterval(() => {
      for (const ws of wss.clients) {
        if (!ws.alive) ws.terminate();
        ws.alive = false;
        ws.ping();
      }
    }, 20_000),
    setInterval(() => wss.clients.forEach((ws) => (ws.budget = Math.min(40, ws.budget + 5))), 1000),
    setInterval(() => {
      rooms.tick().forEach(broadcast);
      rooms.soon().forEach(countdown);
    }, 1000),
    setInterval(() => {
      tickets.sweep();
      plans.sweep();
      for (const room of rooms.sweep()) {
        for (const ws of room.dispatchers) {
          ws.trains.delete(room);
          send(ws, { t: 'gone', code: room.code });
        }
      }
      try {
        save();
      } catch (err) {
        console.error('Could not save rooms:', err.message);
      }
    }, 15_000),
  ];
  server.on('close', () => timers.forEach(clearInterval));
  return { server, wss, rooms, accounts, plans, tickets, save };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 8080);
  const dataFile = process.env.DATA_FILE ?? path.join(ROOT, '..', 'data', 'rooms.json');
  let store;
  let available = true;
  try {
    // Without a database, accounts go into a file. On Render that file is lost with every restart.
    store = process.env.DATABASE_URL ? await databaseStore(process.env.DATABASE_URL) : fileStore(path.join(path.dirname(dataFile), 'accounts.json'), { lasting: !process.env.RENDER });
  } catch (err) {
    // Rooms still work. Nothing is written, so that no stored account is lost.
    console.error('Accounts cannot be loaded:', err.message);
    store = memoryStore();
    available = false;
  }
  const app = createServer({ dataFile, store, available });
  app.server.listen(port, () => console.log(`BR Guard server on http://localhost:${port}`));
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, async () => {
      try {
        app.save();
        await store.flush();
      } catch (err) {
        console.error('Could not save:', err.message);
      }
      process.exit(0);
    });
  }
}
