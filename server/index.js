import { randomBytes } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { RoomError, Rooms } from './rooms.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm',
};

export function createServer({ dataFile = null } = {}) {
  const rooms = new Rooms();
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
  };
  const leave = (ws) => {
    const { room, role } = ws.seat ?? {};
    ws.seat = null;
    if (room && room.online[role] === ws) {
      room.online[role] = null;
      broadcast(room);
    }
  };

  const seat = (ws, room, role, token) => {
    leave(ws);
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

  /** Messages between the guard's phone and the linked computer. Returns true when handled. */
  const desktopAction = ({ room, role }, action) => {
    const desktop = room.online.desktop;
    if (role === 'guard' && action?.type === 'link') {
      const target = pairing.get(String(action.code ?? '').trim().toUpperCase());
      if (!target) throw new RoomError('no_pair', 'That computer code is not active. Scan the one on its screen now.');
      pairing.delete(target.pairCode);
      seat(target, room, 'desktop', rooms.linkDesktop(room));
    } else if (role === 'guard' && action?.type === 'unlink') {
      rooms.unlinkDesktop(room);
      if (desktop) {
        room.online.desktop = null;
        desktop.seat = null;
        send(desktop, { t: 'error', code: 'unlinked', message: 'The guard unlinked this computer.' });
      }
      broadcast(room);
    } else if (role === 'guard' && action?.type === 'scan') {
      if (desktop && ['valid', 'invalid'].includes(action.status)) send(desktop, { t: 'scan', status: action.status });
    } else if (role === 'desktop' && action?.type === 'auto') {
      room.desktopAuto = action.on === true;
      broadcast(room);
    } else if (role === 'desktop' && action?.type === 'result') {
      if (room.online.guard) send(room.online.guard, { t: 'desktop-result', text: String(action.text ?? '').slice(0, 160) });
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
        if (msg?.t === 'ping') return send(ws, { t: 'pong' });
        if (msg?.t === 'create' || msg?.t === 'join') {
          const { room, token } = msg.t === 'create' ? rooms.create(msg.role, msg.timetable) : rooms.join(msg.code, msg.role, msg.token);
          return seat(ws, room, msg.role, token);
        }
        if (msg?.t === 'desktop') return offerPairing(ws);
        if (msg?.t === 'act') {
          if (!ws.seat) throw new RoomError('no_seat', 'Join a room first.');
          if (desktopAction(ws.seat, msg.action)) return;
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
