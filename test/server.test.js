import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import WebSocket from 'ws';
import { createServer } from '../server/index.js';

const timetable = {
  service: 'Intercity',
  stops: [{ name: 'Cuffley', time: 1001 }, { name: 'Freston Junction', time: 1016 }, { name: 'Leaton', time: 1020 }],
  next: 1,
};
let app;
let url;
before(async () => {
  app = createServer();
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
        await new Promise((r) => (wake = r));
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
  let s = (await driver.until((m) => m.room?.delay === 6)).room;
  assert.deepEqual(s.alerts.map((a) => a.text), ['Approx. 6 min late - 17:02 Freston Junction']);
  guard.act({ type: 'depart', stop: 1 });
  s = (await driver.until((m) => m.room?.next === 2)).room;
  assert.equal(s.alerts.at(-1).text, '17:02 Freston Junction - Depart');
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
  driver.act({ type: 'link', code });
  assert.equal((await driver.until((m) => m.t === 'error')).code, 'invalid');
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
