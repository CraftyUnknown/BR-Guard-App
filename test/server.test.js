import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import WebSocket from 'ws';
import { PROTOCOL } from '../shared/protocol.js';
import { alertText } from '../shared/time.js';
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
before(async () => {
  app = createServer({ now: () => clock });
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
  assert.deepEqual(s.alerts.map((a) => alertText(a, 0)), ['Timetable updated - Departure 18:20']);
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
  for (const action of [{ type: 'delay', minutes: 5, stop: 0 }, { type: 'next', stop: 2 }, { type: 'timetable', ...timetable }, { type: 'terminate' }, { type: 'autoNext', on: false }, { type: 'clock', time: 5 }, { type: 'auto', on: true }, { type: 'link', code: 'X' }, { type: 'unlink' }, { type: 'signal' }, { type: 'cab' }]) {
    a.act(action);
    assert.equal((await a.until((m) => m.t === 'error')).code, 'forbidden', action.type);
  }
  guard.act({ type: 'message', text: 'not for passengers' });
  assert.deepEqual((await b.until((m) => m.t === 'state')).room.alerts, []);
  a.send({ t: 'create', role: 'passenger', timetable });
  assert.equal((await a.until((m) => m.t === 'error')).code, 'invalid');
});
