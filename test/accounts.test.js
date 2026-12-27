import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import WebSocket from 'ws';
import { createServer } from '../server/index.js';
import { databaseStore, fileStore, memoryStore } from '../server/store.js';

let clock = Date.parse('2026-12-26T16:50:00Z');
let app;
let base;
const store = memoryStore();
before(async () => {
  app = createServer({ now: () => clock, store, push: { publicKey: 'KEY', notify: async () => true } });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://localhost:${app.server.address().port}`;
});
after(() => {
  app.wss.clients.forEach((c) => c.terminate());
  app.server.close();
});

let visitor = 0;
const call = async (name, body = {}, token = null, ip = `10.0.0.${++visitor % 250}`) => {
  const res = await fetch(`${base}/api/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) });
  return { status: res.status, ...(await res.json()) };
};
const person = async (name, more) => (await call('register', { name, password: 'correct horse', listed: true, ...more })).token;
const stops = [{ name: 'Leaton', time: 1010, platform: '3' }, { name: 'Belmond Green', time: 1014, platform: '1' }, { name: 'Fleetwood', time: 1020, platform: '2' }];
const timetable = { service: 'Regional', stops, next: 0 };

test('registering, signing in and out, recovering', async () => {
  assert.match((await call('register', { name: 'a b', password: 'correct horse' })).message, /3 to 20/);
  assert.match((await call('register', { name: 'anna', password: 'short' })).message, /8 characters/);
  const made = await call('register', { name: 'Anna', password: 'correct horse' });
  assert.equal(made.status, 200);
  assert.deepEqual([made.me.name, made.me.listed, made.me.lasting], ['Anna', false, false]);
  assert.equal((await call('register', { name: 'ANNA', password: 'correct horse' })).status, 409);
  const kept = JSON.stringify(store.all('user:'));
  for (const secret of ['correct horse', made.token, made.recovery]) assert.ok(!kept.includes(secret), 'secrets are only kept as hashes');
  assert.ok(!JSON.stringify(made.me).includes('hash'));

  assert.equal((await call('me', {}, made.token)).me.name, 'Anna');
  assert.equal((await call('me')).status, 401);
  assert.equal((await call('me', {}, `${made.token}x`)).status, 401);
  assert.equal((await call('login', { name: 'anna', password: 'wrong wrong' })).status, 401);
  assert.equal((await call('login', { name: 'nobody', password: 'correct horse' })).message, (await call('login', { name: 'anna', password: 'nope nope' })).message);
  const again = await call('login', { name: 'anna', password: 'correct horse' });
  await call('logout', {}, again.token);
  assert.equal((await call('me', {}, again.token)).status, 401);
  assert.equal((await call('me', {}, made.token)).status, 200);

  assert.equal((await call('recover', { name: 'Anna', recovery: 'AAAA-BBBB-CCCC-DDDD', password: 'another horse' })).status, 401);
  const back = await call('recover', { name: 'Anna', recovery: made.recovery.toLowerCase().replaceAll('-', ' '), password: 'another horse' });
  assert.equal(back.status, 200);
  assert.notEqual(back.recovery, made.recovery);
  assert.equal((await call('me', {}, made.token)).status, 401, 'other devices are signed out');
  assert.equal((await call('login', { name: 'Anna', password: 'another horse' })).status, 200);
});

test('passwords cannot be tried in bulk', async () => {
  await person('Target');
  const tries = await Promise.all(Array.from({ length: 14 }, () => call('login', { name: 'target', password: 'guess guess' })));
  assert.deepEqual([tries.filter((t) => t.status === 401).length, tries.filter((t) => t.status === 429).length], [10, 4]);
  assert.equal((await call('login', { name: 'Target', password: 'correct horse' })).status, 429);
  clock += 11 * 60_000;
  assert.equal((await call('login', { name: 'Target', password: 'correct horse' })).status, 200);
  clock -= 11 * 60_000;
  const many = [];
  for (let i = 0; i < 9; i++) many.push((await call('register', { name: `flood${i}`, password: 'correct horse' }, null, '99.9.9.9')).status);
  assert.equal(many.at(-1), 429);
});

test('bad requests are refused', async () => {
  assert.equal((await fetch(`${base}/api/me`)).status, 405);
  assert.equal((await call('constructor')).status, 404);
  assert.equal((await fetch(`${base}/api/login`, { method: 'POST', body: '[1' })).status, 400);
  assert.equal((await fetch(`${base}/api/login`, { method: 'POST', body: 'x'.repeat(60_000) }).then((r) => r.status, () => 400)), 400);
  const pre = await fetch(`${base}/api/me`, { method: 'OPTIONS' });
  assert.deepEqual([pre.status, pre.headers.get('access-control-allow-headers')], [204, 'authorization, content-type']);
});

async function seat(message) {
  const ws = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  const got = [];
  ws.on('message', (m) => got.push(JSON.parse(m)));
  await new Promise((r) => ws.on('open', r));
  const until = async (fn) => {
    for (let i = 0; i < 200; i++) {
      const m = got.findLast(fn);
      if (m) return m;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`never arrived: ${fn} in ${JSON.stringify(got.at(-1))}`);
  };
  ws.send(JSON.stringify(message));
  const joined = await until((m) => m.t === 'joined' || m.t === 'error');
  return { ws, until, joined, got, act: (action) => ws.send(JSON.stringify({ t: 'act', action })) };
}

test('friends, trips and the leaderboard', async () => {
  const [ben, cleo] = [await person('Ben'), await person('Cleo', { listed: false })];
  assert.equal((await call('befriend', { name: 'nobody' }, ben)).status, 404);
  assert.equal((await call('befriend', { name: 'cleo' }, ben)).asked, 'Cleo');
  assert.deepEqual((await call('friends', {}, ben)).friends, []);
  assert.deepEqual((await call('friends', {}, cleo)).requests, ['Ben']);
  assert.equal((await call('befriend', { name: 'Ben' }, cleo)).became, 'Ben');

  const guard = await seat({ t: 'create', role: 'guard', timetable, account: ben });
  const { code } = guard.joined;
  const driver = await seat({ t: 'join', code, role: 'driver', account: cleo });
  assert.deepEqual((await call('friends', {}, cleo)).friends[0].train, { code, role: 'guard', service: 'Regional', to: 'Fleetwood', next: 'Leaton' });
  await call('settings', { share: false }, ben);
  assert.equal((await call('friends', {}, cleo)).friends[0].train, null, 'not shared');

  guard.act({ type: 'delay', minutes: 2, stop: 1 });
  guard.act({ type: 'checked', id: 1, status: 'check' });
  guard.act({ type: 'checked', id: 1, status: 'valid' });
  guard.act({ type: 'checked', id: 2, status: 'invalid' });
  driver.act({ type: 'checked', id: 3, status: 'valid' });
  assert.equal((await driver.until((m) => m.t === 'error')).code, 'forbidden');
  clock += 12 * 60_000;
  guard.act({ type: 'terminate' });
  const { report } = (await guard.until((m) => m.room?.terminated && m.room.report)).room;
  assert.deepEqual([report.from, report.to, report.crew, report.tickets, report.counts], ['Leaton', 'Fleetwood', { guard: 'Ben', driver: 'Cleo' }, { valid: 1, invalid: 1, check: 0 }, true]);
  assert.deepEqual(report.stops.map((s) => s.delay), [0, 2, 2]);

  const { me } = await call('me', {}, ben);
  assert.deepEqual([me.total.trips, me.total.guard, me.total.stations, me.total.onTime, me.total.punctual, me.total.average, me.total.checked, me.total.invalid], [1, 1, 3, 1, 33, 1.3, 2, 1]);
  assert.equal(me.trips[0].role, 'guard');
  assert.equal((await call('me', {}, cleo)).me.week.checked, 0);

  const all = await call('leaderboard', { period: 'week', by: 'trips' });
  assert.deepEqual(all.rows.map((r) => r.name), ['Ben'], 'Cleo is not listed');
  const own = await call('leaderboard', { period: 'all', by: 'stations' }, cleo);
  assert.deepEqual(own.rows.map((r) => [r.name, r.value, r.hidden]), [['Ben', 3, false], ['Cleo', 3, true]]);
  assert.equal((await call('leaderboard', { period: 'all', by: 'punctual' })).rows.length, 0, 'too few stations');
  assert.equal((await call('leaderboard', { period: 'all', by: 'trips', friends: true }, ben)).rows.length, 2);
  assert.equal((await call('leaderboard', { by: 'constructor' })).status, 400);

  // Ending a train that never ran brings nothing, and neither does ending one twice.
  guard.act({ type: 'next', stop: 0 });
  guard.act({ type: 'terminate' });
  guard.act({ type: 'timetable', ...timetable });
  guard.act({ type: 'terminate' });
  await guard.until((m) => m.room?.version === 2 && m.room.terminated && m.room.report?.counts === false);
  assert.equal((await call('me', {}, ben)).me.total.trips, 1);

  assert.equal((await call('remove', { password: 'wrong wrong' }, cleo)).status, 401);
  assert.equal((await call('remove', { password: 'correct horse' }, cleo)).status, 200);
  assert.deepEqual((await call('friends', {}, ben)).friends, []);
  assert.equal((await call('me', {}, cleo)).status, 401);
  clock -= 12 * 60_000;
});

test('departure boards show listed trains only, without their code', async () => {
  const one = await seat({ t: 'create', role: 'guard', timetable: { ...timetable, listed: true } });
  await seat({ t: 'create', role: 'guard', timetable });
  let board = await call('board', { station: 'belmond green' });
  assert.equal(board.station, 'Belmond Green');
  assert.equal(board.trains.length, 1);
  const { to, platform, calling, left } = board.trains[0];
  assert.deepEqual([to, platform, calling, left], ['Fleetwood', '1', [{ name: 'Fleetwood', time: 1020 }], 4]);
  assert.ok(!JSON.stringify(board).includes(one.joined.code));
  assert.equal((await call('board', { station: 'Fleetwood' })).trains[0].to, null, 'terminates here');
  assert.equal((await call('board', { station: 'Nowhere Central' })).status, 404);
  one.act({ type: 'listed', on: false });
  await one.until((m) => m.room?.listed === false);
  board = await call('board', { station: 'Belmond Green' });
  assert.equal(board.trains.length, 0);
});

test('shift planner: crew take places and open the train together', async () => {
  const [dana, eli] = [await person('Dana'), await person('Eli')];
  assert.equal((await call('plan-create', { title: 'x', date: '2026-02-31x' }, dana)).status, 400);
  const { plan: made } = await call('plan-create', { title: 'Evening shift', date: '2026-12-27' }, dana);
  const { code } = made;
  await call('plan-train', { code, timetable }, dana);
  let { plan } = await call('plan-train', { code, timetable: { ...timetable, service: 'Commuter' } }, dana);
  assert.equal(plan.trains.length, 2);
  assert.deepEqual([plan.conflicts.length, plan.conflicts[0].platform], [3, '3'], 'both need the same platforms at the same time');
  const { id } = plan.trains[0];
  assert.equal((await call('plan-train', { code, timetable }, eli)).status, 403);
  await call('plan-seat', { code, id, role: 'guard', take: true }, dana);
  assert.equal((await call('plan-seat', { code, id, role: 'guard', take: true }, eli)).status, 409);
  assert.equal((await call('plan-seat', { code, id, role: 'guard', take: false }, eli)).status, 403);
  assert.equal((await call('plan-open', { code, id, role: 'driver' }, eli)).status, 403);
  await call('plan-seat', { code, id, role: 'driver', take: true }, eli);
  assert.equal((await call('plans', {}, eli)).plans[0].seats, 1);

  const first = await call('plan-open', { code, id, role: 'guard' }, dana);
  const guard = await seat({ t: 'join', ...first, account: dana });
  const second = await call('plan-open', { code, id, role: 'driver' }, eli);
  assert.deepEqual([second.code, second.token], [first.code, undefined]);
  await seat({ t: 'join', ...second, account: eli });
  assert.equal((await call('plan', { code })).plan.trains.find((t) => t.id === id).state, 'running');
  guard.act({ type: 'terminate' });
  await guard.until((m) => m.room?.terminated);
  assert.equal((await call('plan', { code: code.toLowerCase() })).plan.trains.find((t) => t.id === id).state, 'done');
  assert.equal((await call('plan-delete', { code }, eli)).status, 403);
  assert.equal((await call('plan-delete', { code }, dana)).status, 200);
  assert.equal((await call('plan', { code })).status, 404);
});

test('accounts survive a restart in a file', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'brguard-'));
  const file = path.join(dir, 'accounts.json');
  const one = fileStore(file);
  one.put('user:1', { id: '1' });
  one.put('user:2', { id: '2' });
  one.delete('user:2');
  await one.flush();
  assert.deepEqual(fileStore(file).all('user:'), [{ id: '1' }]);
  rmSync(dir, { recursive: true });
});

test('accounts survive a restart in a database', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL is not set' }, async () => {
  const url = process.env.TEST_DATABASE_URL;
  const one = await databaseStore(url);
  one.put('user:1', { id: '1', text: 'ä"\\' });
  one.put('user:2', { id: '2' });
  await one.flush();
  one.delete('user:2');
  await one.close();
  const two = await databaseStore(url);
  assert.equal(two.lasting, true);
  assert.deepEqual([two.get('user:1'), two.get('user:2')], [{ id: '1', text: 'ä"\\' }, undefined]);
  two.delete('user:1');
  await two.close();
  await assert.rejects(databaseStore('postgres://nobody@127.0.0.1:1/none', { tries: 1 }));
});
