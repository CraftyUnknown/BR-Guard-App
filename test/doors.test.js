import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DoorTracker, doorNotice, findDoors } from '../shared/doors.js';
import { Rooms } from '../server/rooms.js';

const pictures = JSON.parse(readFileSync(new URL('./fixtures/doors.json', import.meta.url)));
/** Puts a picture on a screen of the size it was taken from. */
const screen = ({ width, height, rgb }, h = 1440) => {
  const w = 640;
  const px = new Uint8ClampedArray(w * h * 4).fill(90);
  const from = Buffer.from(rgb, 'base64');
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 3; c++) px[((y + 100) * w + x + 50) * 4 + c] = from[(y * width + x) * 3 + c];
  return [px, w, h];
};

test('the door button tells open from closed', () => {
  assert.equal(findDoors(...screen(pictures.open)).open, true);
  assert.equal(findDoors(...screen(pictures.closed)).open, false);
  const { open, box } = findDoors(...screen(pictures.small, 1125));
  assert.equal(open, false);
  assert.equal(findDoors(...screen(pictures.small, 1125), box).open, false, 'found again in its own area');
});

test('in a dark cab the purple is darker and unlit buttons are grey', () => {
  assert.equal(findDoors(...screen(pictures.darkOpen, 1080)).open, true);
  assert.equal(findDoors(...screen(pictures.darkClosed, 1080)).open, false);
  assert.equal(findDoors(...screen(pictures.darkOthers, 1080)), null);
});

test('other buttons, purple or not, are not the doors', () => {
  assert.equal(findDoors(...screen(pictures.others, 1125)), null);
});

test('the notices count while the button is not visible', () => {
  const line = (text) => text.split(' ').map((t, i) => ({ text: t, conf: 95, x0: i * 60, y0: 10, x1: i * 60 + 52, y1: 26 }));
  assert.deepEqual(['Doors open', 'Close doors', 'T Close doors', 'loading complete', 'Max speed 90 mph'].map((t) => doorNotice(line(t))), [true, true, true, false, false]);
  const t = new DoorTracker();
  assert.equal(t.notice(false), null, 'nothing seen yet');
  assert.deepEqual([true, false, false, false].map((v) => t.notice(v)), [true, true, true, false]);
  assert.equal(t.icon(true), true);
  assert.deepEqual([false, false, false].map((v) => t.notice(v)), [true, true, null], 'the icon is hidden, which does not mean closed');
});

test('a room shows the doors only while the driver’s computer reports them', () => {
  const clock = { now: Date.parse('2026-12-26T12:00:00Z') };
  const rooms = new Rooms(() => clock.now);
  const { room } = rooms.create('driver', { service: 'Commuter', next: 0, stops: [{ name: 'Leaton', time: 730 }, { name: 'Rowton', time: 740 }] });
  const doors = () => rooms.view(room, 'guard').doors;
  assert.equal(doors(), null);
  room.online.cab = {};
  rooms.setDoors(room, true);
  assert.equal(doors(), true);
  rooms.setDoors(room, 'yes');
  assert.equal(doors(), null);
  rooms.setDoors(room, false);
  assert.equal(doors(), false);
  clock.now += 61_000;
  assert.equal(doors(), null, 'too old');
  rooms.setDoors(room, false);
  room.online.cab = null;
  assert.equal(doors(), null);
});

test('an old signal is taken away once the driver’s computer goes silent', () => {
  const clock = { now: Date.parse('2026-12-26T12:00:00Z') };
  const rooms = new Rooms(() => clock.now);
  const { room } = rooms.create('driver', { service: 'Commuter', next: 0, stops: [{ name: 'Leaton', time: 730 }, { name: 'Rowton', time: 740 }] });
  room.autoNext = false;
  room.online.cab = {};
  const report = () => rooms.setDrive(room, { signal: { name: 'AV350', distance: 0.25, aspect: 'green' } });
  report();
  assert.equal(rooms.view(room, 'guard').signal.aspect, 'green');
  clock.now += 5000;
  assert.deepEqual(rooms.tick(), []);
  clock.now += 4000;
  assert.deepEqual(rooms.tick(), [room], 'everyone is told');
  assert.equal(rooms.view(room, 'guard').signal, null);
  assert.deepEqual(rooms.tick(), [], 'once');
  report();
  assert.equal(rooms.view(room, 'guard').signal.name, 'AV350');
});
