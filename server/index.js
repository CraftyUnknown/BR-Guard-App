import { randomBytes } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Downloads } from './downloads.js';
import { PROTOCOL } from '../shared/protocol.js';
import { COMPUTER_OF, RoomError, Rooms } from './rooms.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm',
};

export function createServer({ dataFile = null, now = Date.now, downloads = new Downloads({ token: process.env.GITHUB_TOKEN }) } = {}) {
  const rooms = new Rooms(now);
  const pairing = new Map(); // code shown as a QR on a computer -> its socket
  if (dataFile && existsSync(dataFile)) {
    try {
      rooms.load(JSON.parse(readFileSync(dataFile, 'utf8')));
    } catch (err) {
      console.error('Could not restore rooms:', err.message);
    }
  }
  const save = () => {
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
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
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
  };
  const leave = (ws) => {
    const { room, role } = ws.seat ?? {};
    ws.seat = null;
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
    } else if (role === 'guard' && action?.type === 'scan') {
      if (computer && ['valid', 'invalid'].includes(action.status)) send(computer, { t: 'scan', status: action.status });
    } else if (!mine && action?.type === 'auto') {
      room.computerAuto[role] = action.on === true;
      broadcast(room);
    } else if (role === 'desktop' && action?.type === 'result') {
      if (room.online.guard) send(room.online.guard, { t: 'desktop-result', text: String(action.text ?? '').slice(0, 160) });
    } else if (role === 'desktop' && action?.type === 'signal') {
      const text = rooms.signal(room);
      if (text) for (const ws of [room.online.guard, room.online.desktop]) if (ws) send(ws, { t: 'desktop-result', text });
      broadcast(room);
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
          return seat(ws, room, msg.role, token);
        }
        if (msg?.t === 'desktop') return offerPairing(ws);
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
    setInterval(() => rooms.tick().forEach(broadcast), 1000),
    setInterval(() => {
      rooms.sweep();
      try {
        save();
      } catch (err) {
        console.error('Could not save rooms:', err.message);
      }
    }, 15_000),
  ];
  server.on('close', () => timers.forEach(clearInterval));
  return { server, wss, rooms, save };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 8080);
  const app = createServer({ dataFile: process.env.DATA_FILE ?? path.join(ROOT, '..', 'data', 'rooms.json') });
  app.server.listen(port, () => console.log(`BR Guard server on http://localhost:${port}`));
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      app.save();
      process.exit(0);
    });
  }
}
