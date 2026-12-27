import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import WebSocket from 'ws';
import { PROTOCOL } from '../shared/protocol.js';
import { alertText } from '../shared/time.js';
import { Rooms } from '../server/rooms.js';
import { createServer } from '../server/index.js';

const timetable = {
  service: 'Intercity',
  stops: [{ name: 'Cuffley', time: 1001 }, { name: 'Freston Junction', time: 1016 }, { name: 'Leaton', time: 1020 }],
  next: 1,
};
let app;
// 16:52 in the UK; tests move it by hand
let clock = Date.parse('2026-12-26T16:52:00Z');
let url;
const pushed = [];
before(async () => {
  app = createServer({ now: () => clock, push: { publicKey: 'KEY', notify: async (sub, message) => { pushed.push({ sub, ...message }); return true; } } });
  await new Promise((r) => app.server.listen(0, r));
  url = `ws://localhost:${app.server.address().port}/ws`;
});
after(() => {
  app.wss.clients.forEach((c) => c.terminate());
  app.server.close();
});

async function client() {
  const ws = new WebSocket(url);
  const queue = [];
  let wake = () => {};
  ws.on('message', (m) => { queue.push(JSON.parse(m)); wake(); });
  await new Promise((r) => ws.on('open', r));
  return {
    ws,
    send: (m) => ws.send(JSON.stringify(m)),
    act: (action) => ws.send(JSON.stringify({ t: 'act', action })),
    async until(fn) {
      for (;;) {
        while (queue.length) { const m = queue.shift(); if (fn(m)) return m; }
        await new Promise((r, fail) => {
          const timer = setTimeout(() => fail(new Error(`never arrived: ${fn}`)), 4000);
          wake = () => { clearTimeout(timer); r(); };
        });
      }
    },
  };
}
async function pair() {
  const guard = await client();
  guard.send({ t: 'create', role: 'guard', timetable });
  const { code, token } = await guard.until((m) => m.t === 'joined');
  const driver = await client();
  driver.send({ t: 'join', role: 'driver', code: code.toLowerCase() });
  await driver.until((m) => m.t === 'state' && m.room.online.driver);
  await guard.until((m) => m.t === 'state' && m.room.online.driver);
  return { guard, driver, code, token };
}

test('departure and delay reach the driver', async () => {
  const { guard, driver } = await pair();
  guard.act({ type: 'delay', minutes: 5, stop: 1 });
  guard.act({ type: 'delay', minutes: 1, stop: 1 });
  let s = (await driver.until((m) => m.room?.stops[1].delay === 6)).room;
  assert.deepEqual(s.alerts.map((a) => alertText(a, 0)), ['Approx. 6 min late - 17:02 Freston Junction']);
  guard.act({ type: 'depart', stop: 1 });
  s = (await driver.until((m) => m.room?.next === 2)).room;
  assert.equal(alertText(s.alerts.at(-1), 0), '17:02 Freston Junction - Depart');
  driver.act({ type: 'ack', id: s.alerts.at(-1).id });
  s = (await guard.until((m) => m.room?.alerts.at(-1)?.seen)).room;
  assert.equal(s.alerts.at(-1).kind, 'depart');
});

test('one person per role, but the holder can reconnect and missed alerts wait', async () => {
  const { guard, driver, code, token } = await pair();
  const other = await client();
  other.send({ t: 'join', role: 'guard', code });
  assert.equal((await other.until((m) => m.t === 'error')).code, 'taken');
  driver.ws.close();
  await guard.until((m) => m.room && !m.room.online.driver);
  guard.act({ type: 'message', text: 'Hold at the signal' });
  other.send({ t: 'join', role: 'driver', code });
  const s = (await other.until((m) => m.t === 'state')).room;
  assert.equal(s.alerts.at(-1).text, 'Hold at the signal');
  guard.send({ t: 'join', role: 'guard', code, token });
  assert.equal((await guard.until((m) => m.t === 'joined')).token, token);
});

test('rejects bad input and driver-only limits', async () => {
  const { driver } = await pair();
  driver.act({ type: 'message', text: 'hi' });
  assert.equal((await driver.until((m) => m.t === 'error')).code, 'forbidden');
  driver.act({ type: 'next', stop: 99 });
  assert.equal((await driver.until((m) => m.t === 'error')).code, 'invalid');
  driver.ws.send('not json');
  assert.equal((await driver.until((m) => m.t === 'error')).code, 'invalid');
  driver.send({ t: 'join', role: 'guard', code: 'ZZZZZ' });
  assert.equal((await driver.until((m) => m.t === 'error')).code, 'no_room');
});

test('a computer links by its code, gets scans, and can be unlinked', async () => {
  const { guard, driver } = await pair();
  const pc = await client();
  pc.send({ t: 'desktop' });
  const { code } = await pc.until((m) => m.t === 'pair');
  guard.act({ type: 'link', code: 'WRONG' });
  assert.equal((await guard.until((m) => m.t === 'error')).code, 'no_pair');
  guard.act({ type: 'link', code });
  const seat = await pc.until((m) => m.t === 'joined');
  assert.equal(seat.role, 'desktop');
  pc.act({ type: 'auto', on: true });
  await guard.until((m) => m.room?.desktop.auto);
  guard.act({ type: 'scan', status: 'invalid' });
  assert.equal((await pc.until((m) => m.t === 'scan')).status, 'invalid');
  pc.act({ type: 'result', text: 'Rejected' });
  assert.equal((await guard.until((m) => m.t === 'desktop-result')).text, 'Rejected');
  pc.act({ type: 'delay', minutes: 5 });
  assert.equal((await pc.until((m) => m.t === 'error')).code, 'forbidden');
  guard.act({ type: 'unlink' });
  assert.equal((await pc.until((m) => m.t === 'error')).code, 'unlinked');
  pc.send({ t: 'join', role: 'desktop', code: seat.code, token: seat.token });
  assert.equal((await pc.until((m) => m.t === 'error')).code, 'unlinked');
});

test('a delay added at a later station leaves earlier ones alone', async () => {
  const { guard, driver } = await pair();
  guard.act({ type: 'delay', minutes: 5, stop: 2 });
  let s = (await driver.until((m) => m.room?.stops[2].delay === 5)).room;
  assert.deepEqual(s.stops.map((x) => x.delay), [0, 0, 5]);
  assert.equal(alertText(s.alerts.at(-1), 0), 'Approx. 5 min late from 17:05 Leaton');
  guard.act({ type: 'delay', minutes: 1, stop: 1 });
  s = (await driver.until((m) => m.room?.stops[1].delay === 1)).room;
  assert.deepEqual(s.stops.map((x) => x.delay), [0, 1, 6]);
  assert.equal(s.alerts.filter((a) => !a.seen).length, 2);
  guard.act({ type: 'timetable', ...timetable, stops: [timetable.stops[0], { name: 'Freston Junction', time: 1017 }, timetable.stops[2]] });
  s = (await driver.until((m) => m.room?.stops[1].time === 1017)).room;
  assert.deepEqual(s.stops.map((x) => x.delay), [0, 1, 6]);
  guard.act({ type: 'delay', minutes: 0, reset: true, stop: 2 });
  s = (await driver.until((m) => m.room?.stops[2].delay === 0)).room;
  assert.deepEqual(s.stops.map((x) => x.delay), [0, 1, 0]);
});

test('stations are skipped once their minute is over, unless switched off or held', async () => {
  const { guard, driver } = await pair();
  const at = (hhmm) => { clock = Date.parse(`2026-12-26T${hhmm}:30Z`); app.rooms.tick(); };
  const next = async () => { driver.send({ t: 'act', action: { type: 'ack', id: 0 } }); return (await driver.until((m) => m.t === 'state')).room; };
  at('16:56');
  assert.equal((await next()).next, 1, 'still there during its own minute');
  guard.act({ type: 'delay', minutes: 2, stop: 1 });
  await driver.until((m) => m.room?.stops[1].delay === 2);
  at('16:58');
  assert.equal((await next()).next, 1, 'waits for the delay');
  at('16:59');
  let s = await next();
  assert.deepEqual([s.next, s.skipped], [2, true]);
  at('17:30');
  s = await next();
  assert.deepEqual([s.next, s.terminated], [3, true], 'terminated after the last station');
  guard.act({ type: 'next', stop: 1 });
  await driver.until((m) => m.room?.next === 1);
  at('17:31');
  assert.equal((await next()).next, 1, 'a station picked by hand is held');
  guard.act({ type: 'autoNext', on: false });
  await driver.until((m) => m.room?.autoNext === false);
  at('17:32');
  assert.equal((await next()).next, 1, 'switched off');
  guard.act({ type: 'clock', time: 1010 });
  s = (await driver.until((m) => m.room?.clockOffset)).room;
  assert.equal(s.clockOffset, 1010 - 1052);
  clock = Date.parse('2026-12-26T16:52:00Z');
});

test('a new delay brings back a station that only the clock had passed', async () => {
  const { guard, driver } = await pair();
  const at = (hhmm) => { clock = Date.parse(`2026-12-26T${hhmm}:30Z`); app.rooms.tick(); };
  const delay = async (stop, minutes) => {
    guard.act({ type: 'delay', minutes, stop });
    driver.send({ t: 'act', action: { type: 'ack', id: 0 } });
    await new Promise((r) => setTimeout(r, 40));
    return [...app.rooms.rooms.values()].at(-1);
  };
  at('16:58');
  let room = await delay(1, 1);
  assert.deepEqual([room.next, room.skipped], [2, true], '16:57 is over as well');
  room = await delay(1, 1);
  assert.deepEqual([room.next, room.skipped], [1, false], '16:58 is not over yet');
  at('16:59');
  assert.equal(room.next, 2, 'the clock goes on from there');
  at('17:30');
  assert.equal(room.next, 3);
  room = await delay(1, 40);
  assert.deepEqual([room.next, room.stops[1].delay, room.report], [1, 42, null], 'also after the end');
  guard.act({ type: 'depart', stop: 1 });
  room = await delay(1, 5);
  assert.equal(room.next, 2, 'a station left by "Depart" stays behind');
  clock = Date.parse('2026-12-26T16:52:00Z');
});

test('the driver’s computer sets station, delay and platform', async () => {
  const { guard, driver } = await pair();
  const pc = await client();
  pc.send({ t: 'desktop' });
  driver.act({ type: 'link', code: (await pc.until((m) => m.t === 'pair')).code });
  assert.equal((await pc.until((m) => m.t === 'joined')).role, 'cab');
  const report = { type: 'cab', station: 'Leaton', delay: 2, platforms: { Leaton: '2', Elsewhere: '9' }, clock: 1012 };
  pc.act(report);
  let s = (await guard.until((m) => m.room?.next === 2)).room;
  assert.deepEqual([s.stops[2].delay, s.stops[2].platform, s.stops[1].delay, s.followingCab], [2, '2', 0, true]);
  assert.match(s.alerts.at(-1).text, /2 min late/);
  // A person corrects the room: the same report again must not undo that.
  guard.act({ type: 'next', stop: 1 });
  await guard.until((m) => m.room?.next === 1);
  pc.act(report);
  s = (await guard.until((m) => m.t === 'state')).room;
  assert.equal(s.next, 1);
  pc.act({ ...report, station: 'Nowhere' });
  assert.equal((await pc.until((m) => m.t === 'error')).code, 'invalid');
  pc.act({ type: 'signal' });
  assert.equal((await pc.until((m) => m.t === 'error')).code, 'forbidden');
});

test('the signal key departs the right station once', async () => {
  const { guard, driver } = await pair();
  const pc = await client();
  pc.send({ t: 'desktop' });
  guard.act({ type: 'link', code: (await pc.until((m) => m.t === 'pair')).code });
  await pc.until((m) => m.t === 'joined');
  const start = clock;
  clock = Date.parse('2026-12-26T16:57:10Z');
  app.rooms.tick();
  await driver.until((m) => m.room?.skipped && m.room.next === 2).catch(() => {});
  pc.act({ type: 'signal' });
  pc.act({ type: 'signal' });
  assert.match((await guard.until((m) => m.t === 'desktop-result')).text, /depart Freston Junction/);
  const s = (await driver.until((m) => m.room?.alerts.some((a) => a.kind === 'depart'))).room;
  assert.deepEqual([s.next, s.alerts.filter((a) => a.kind === 'depart').length], [2, 1]);
  clock += 60_000;
  pc.act({ type: 'signal' });
  assert.match((await guard.until((m) => m.t === 'desktop-result')).text, /last station/);
  clock = start;
});

test('a ping needs no room and tells the version', async () => {
  const c = await client();
  c.send({ t: 'ping' });
  assert.equal((await c.until((m) => m.t === 'pong')).protocol, PROTOCOL);
});

test('a room can run a shuttle service', async () => {
  const c = await client();
  c.send({ t: 'create', role: 'guard', timetable: { ...timetable, service: 'Shuttle' } });
  assert.equal((await c.until((m) => m.t === 'state')).room.service, 'Shuttle');
});

test('after the last station a new timetable starts afresh for everyone', async () => {
  const { guard, driver, code } = await pair();
  const watcher = await client();
  watcher.send({ t: 'join', role: 'passenger', code });
  await watcher.until((m) => m.t === 'state');
  guard.act({ type: 'delay', minutes: 5, stop: 0 });
  guard.act({ type: 'message', text: 'private' });
  guard.act({ type: 'terminate' });
  assert.ok((await driver.until((m) => m.room?.terminated)).room);
  // The way back calls at the same stations: their old delays must not return.
  driver.act({ type: 'timetable', service: 'Shuttle', next: 0, stops: [...timetable.stops].reverse().map((s, i) => ({ name: s.name, time: 1100 + i })) });
  const s = (await guard.until((m) => m.room?.service === 'Shuttle')).room;
  assert.deepEqual([s.next, s.terminated, s.version, s.stops.map((x) => x.delay)], [0, false, 2, [0, 0, 0]]);
  // A message nobody has read yet is not lost with the old train.
  assert.deepEqual(s.alerts.map((a) => alertText(a, 0)), ['private', 'Timetable updated - Departure 18:20']);
  const seen = (await watcher.until((m) => m.room?.service === 'Shuttle')).room;
  assert.deepEqual([seen.version, seen.alerts], [2, []]);
});

test('passengers watch without taking a seat or changing anything', async () => {
  const { guard, code } = await pair();
  const [a, b] = [await client(), await client()];
  for (const p of [a, b]) {
    p.send({ t: 'join', role: 'passenger', code });
    assert.equal((await p.until((m) => m.t === 'joined')).token, undefined);
    await p.until((m) => m.t === 'state');
  }
  for (const action of [{ type: 'delay', minutes: 5, stop: 0 }, { type: 'next', stop: 2 }, { type: 'timetable', ...timetable }, { type: 'terminate' }, { type: 'autoNext', on: false }, { type: 'clock', time: 5 }, { type: 'auto', on: true }, { type: 'link', code: 'X' }, { type: 'unlink' }, { type: 'signal' }, { type: 'cab' }, { type: 'sell', ticket: {} }, { type: 'checkTicket', code: 'x' }]) {
    a.act(action);
    assert.equal((await a.until((m) => m.t === 'error')).code, 'forbidden', action.type);
  }
  guard.act({ type: 'message', text: 'not for passengers' });
  assert.deepEqual((await b.until((m) => m.t === 'state')).room.alerts, []);
  a.send({ t: 'create', role: 'passenger', timetable });
  assert.equal((await a.until((m) => m.t === 'error')).code, 'invalid');
});

const later = { service: 'Shuttle', next: 0, stops: [{ name: 'Leaton', time: 1050 }, { name: 'Cuffley', time: 1070 }] };

test('queued timetables start by themselves when the train terminates', async () => {
  const { guard, driver } = await pair();
  guard.act({ type: 'queue', ...later });
  guard.act({ type: 'queue', ...later, service: 'Commuter' });
  let s = (await driver.until((m) => m.room?.queue.length === 2)).room;
  assert.deepEqual([s.service, s.version], [timetable.service, 1], 'the current train is untouched');
  driver.act({ type: 'terminate' });
  s = (await guard.until((m) => m.room?.service === 'Shuttle')).room;
  assert.deepEqual([s.terminated, s.next, s.version, s.queue.map((q) => q.service)], [false, 0, 2, ['Commuter']]);
  guard.act({ type: 'unqueue', id: s.queue[0].id });
  assert.equal((await driver.until((m) => m.room?.queue.length === 0)).room.service, 'Shuttle');
  guard.act({ type: 'terminate' });
  await guard.until((m) => m.room?.terminated);
  guard.act({ type: 'queue', ...later });
  assert.equal((await guard.until((m) => m.room?.version === 3)).room.terminated, false, 'nothing to wait for: starts at once');
});

test('the driver replies to the guard, and only the latest reply stays', async () => {
  const { guard, driver } = await pair();
  driver.act({ type: 'reply', text: 'Wait' });
  driver.act({ type: 'reply', text: 'Ready' });
  const s = (await guard.until((m) => m.room?.alerts.some((a) => a.text === 'Ready'))).room;
  assert.deepEqual(s.alerts.map((a) => [a.kind, a.to, a.text]), [['reply', 'guard', 'Ready']]);
  driver.act({ type: 'reply', text: 'anything else' });
  assert.equal((await driver.until((m) => m.t === 'error')).code, 'invalid');
  guard.act({ type: 'reply', text: 'Ready' });
  assert.equal((await guard.until((m) => m.t === 'error')).code, 'forbidden');
});

test('a dispatcher follows several trains and writes to their crews, nothing else', async () => {
  const [a, b, other] = [await pair(), await pair(), await pair()];
  const desk = await client();
  desk.send({ t: 'watch', codes: [a.code, b.code.toLowerCase(), 'ZZZZZ'] });
  assert.deepEqual((await desk.until((m) => m.t === 'board')).missing, ['ZZZZZ']);
  await desk.until((m) => m.t === 'train' && m.room.code === b.code);
  assert.ok((await a.guard.until((m) => m.room?.online.dispatcher)).room);

  desk.send({ t: 'dispatch', codes: [a.code, b.code, other.code], text: 'Hold' });
  assert.equal((await desk.until((m) => m.t === 'sent')).trains, 2, 'only trains on the desk');
  const told = [];
  for (const who of [a.driver, a.guard, b.guard, b.driver]) told.push((await who.until((m) => m.room?.alerts.some((x) => x.text === 'Hold' && x.from === 'dispatcher'))).room);
  const mine = told[0].alerts.find((x) => x.to === 'driver');
  a.guard.act({ type: 'ack', id: mine.id });
  a.driver.act({ type: 'ack', id: mine.id });
  const seen = (await desk.until((m) => m.room?.code === a.code && m.room.alerts.some((x) => x.seen))).room.alerts;
  assert.deepEqual(seen.map((x) => [x.to, x.seen]), [['guard', false], ['driver', true]], 'each side confirms for itself');

  a.guard.act({ type: 'message', text: 'crew only' });
  a.guard.act({ type: 'delay', minutes: 5, stop: 0 });
  const s = (await desk.until((m) => m.room?.code === a.code && m.room.stops[0].delay === 5)).room;
  assert.ok(!s.alerts.some((x) => x.text === 'crew only'), 'crew messages stay private');
  desk.act({ type: 'next', stop: 2 });
  assert.equal((await desk.until((m) => m.t === 'error')).code, 'no_seat');
  desk.send({ t: 'unwatch', codes: [a.code] });
  assert.equal((await a.guard.until((m) => m.room && !m.room.online.dispatcher)).room.online.dispatcher, false);
});

test('guard and driver write to the dispatcher, who confirms', async () => {
  const { guard, driver, code } = await pair();
  driver.act({ type: 'report', text: 'Signal is red' }); // nobody dispatches yet: it waits
  await guard.until((m) => m.room?.alerts.some((a) => a.to === 'dispatcher'));
  const desk = await client();
  desk.send({ t: 'watch', codes: [code] });
  const mine = (room) => room.alerts.filter((a) => a.to === 'dispatcher').map((a) => [a.from, a.text, a.seen]);
  assert.deepEqual(mine((await desk.until((m) => m.t === 'train')).room), [['driver', 'Signal is red', false]]);
  guard.act({ type: 'report', text: 'Held here' });
  await desk.until((m) => m.t === 'train' && mine(m.room).length === 2);
  desk.send({ t: 'seen', codes: [code] });
  assert.deepEqual(mine((await driver.until((m) => m.room && mine(m.room).length === 2 && mine(m.room).every((a) => a[2]))).room), [['driver', 'Signal is red', true], ['guard', 'Held here', true]]);
  guard.act({ type: 'report', text: '  ' });
  assert.equal((await guard.until((m) => m.t === 'error')).code, 'invalid');
  const watcher = await client();
  watcher.send({ t: 'join', code, role: 'passenger' });
  assert.deepEqual((await watcher.until((m) => m.room)).room.alerts, []);
  watcher.act({ type: 'report', text: 'hello' });
  assert.equal((await watcher.until((m) => m.t === 'error')).code, 'forbidden');
});

test('notifications go out in the reader’s time zone, only while nobody looks', async () => {
  const { guard, driver } = await pair();
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } };
  driver.act({ type: 'push', sub: { ...sub, endpoint: 'https://localhost/secret' }, zone: 'Europe/Vienna' });
  assert.equal((await driver.until((m) => m.t === 'error')).code, 'push');
  driver.act({ type: 'push', sub, zone: 'Europe/Vienna' });
  guard.act({ type: 'depart', stop: 0 });
  const s = (await driver.until((m) => m.room?.alerts.length === 1)).room;
  assert.ok(!JSON.stringify(s).includes('googleapis'), 'the address stays on the server');
  assert.equal(pushed.length, 0);
  driver.send({ t: 'hidden', on: true });
  driver.act({ type: 'ack', id: s.alerts[0].id });
  await guard.until((m) => m.room?.alerts[0]?.seen);
  guard.act({ type: 'delay', minutes: 5, stop: 1 });
  await driver.until((m) => m.room?.alerts.length === 2);
  driver.ws.close();
  await guard.until((m) => m.room && !m.room.online.driver);
  guard.act({ type: 'message', text: 'Hello' });
  await guard.until((m) => m.room?.alerts.length === 3);
  const time = timetable.stops[1].time + 5 + 60;
  assert.deepEqual(pushed.map((p) => [p.title, p.body]), [['Guard', `Approx. 5 min late - ${String(Math.floor(time / 60)).padStart(2, '0')}:${String(time % 60).padStart(2, '0')} ${timetable.stops[1].name}`], ['Guard', 'Hello']]);
});

test('the guard is told once, half a minute before departure', () => {
  let now = Date.parse('2026-12-26T16:51:29Z');
  const rooms = new Rooms(() => now);
  const { room } = rooms.create('guard', { ...later, stops: [{ name: 'Leaton', time: 1012 }, { name: 'Cuffley', time: 1013 }] });
  assert.equal(rooms.soon().length, 0);
  now += 1000;
  assert.deepEqual(rooms.soon().map((d) => [d.stop.name, d.left]), [['Leaton', 30]]);
  assert.equal(rooms.soon().length, 0);
  rooms.act(room, 'guard', { type: 'next', stop: 1 });
  now += 60_000;
  assert.equal(rooms.soon().length, 0, 'nothing departs from the last station');
});

test('only the guard sells and checks tickets; anyone may look one up', async () => {
  const { guard, driver } = await pair();
  const [from, to] = [timetable.stops[0].name, timetable.stops[2].name];
  guard.act({ type: 'sell', ticket: { from, to, type: 'Single', class: 'First', passengers: 1 } });
  const { ticket, code } = await guard.until((m) => m.t === 'sold');
  assert.deepEqual([ticket.from, ticket.to], [from, to]);
  guard.act({ type: 'checkTicket', code });
  assert.equal((await guard.until((m) => m.t === 'checked')).result.status, 'valid');
  guard.act({ type: 'sell', ticket: { from, to: from } });
  assert.equal((await guard.until((m) => m.t === 'error')).code, 'invalid');
  driver.act({ type: 'sell', ticket: { from, to, type: 'Single', class: 'First', passengers: 1 } });
  assert.equal((await driver.until((m) => m.t === 'error')).code, 'invalid');
  const seen = await (await fetch(`${url.replace('ws:', 'http:').replace('/ws', '')}/ticket?code=${code}`)).json();
  assert.deepEqual([seen.ticket.id, seen.uses.length], [ticket.id, 1]);
});

test('platforms from the picture are kept, anything else in their place is not', async () => {
  const { guard } = await pair();
  const stops = timetable.stops.map((s, i) => ({ ...s, platform: ['6', '<b>', undefined][i] ?? null }));
  guard.act({ type: 'timetable', ...timetable, stops });
  const { room } = await guard.until((m) => m.t === 'state' && m.room.stops[0].platform === '6');
  assert.equal(room.stops[1].platform, null);
});

test('arrival times: from the picture, from the driver’s screen, and removed by hand', async () => {
  const { guard, code } = await pair();
  const stops = timetable.stops.map((s, i) => ({ ...s, arrival: [s.time - 2, s.time + 5, null][i] ?? null }));
  guard.act({ type: 'timetable', ...timetable, stops });
  const first = timetable.stops[0].time - 2;
  const { room } = await guard.until((m) => m.t === 'state' && m.room.stops[0].arrival === first);
  assert.equal(room.stops[1].arrival, null, 'after the departure makes no sense');
  const live = app.rooms.rooms.get(code);
  const last = live.stops[2];
  app.rooms.syncCab(live, { station: last.name, delay: 0, platforms: {}, arrival: last.time - 1, clock: null });
  assert.equal(last.arrival, last.time - 1);
  app.rooms.syncCab(live, { station: last.name, delay: 0, platforms: {}, arrival: null, clock: null });
  assert.equal(last.arrival, last.time - 1, 'a missed reading keeps it');
  guard.act({ type: 'timetable', ...timetable, stops: stops.map((s) => ({ ...s, arrival: null })) });
  assert.equal((await guard.until((m) => m.t === 'state' && m.room.version > room.version)).room.stops[0].arrival, null);
});
