import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approaching, connections } from '../shared/connections.js';

const stop = (name, time, more) => ({ name, time, delay: 0, pass: false, platform: null, ...more });
const room = { service: 'Regional', next: 1, clockOffset: 0, stops: [stop('Norrington', 900), stop('Leaton', 910, { arrival: 908 }), stop('Hawley', 920)] };
const train = (time, to, calling, more) => ({ time, delay: 0, clockOffset: 0, service: 'Express', from: 'Rowton', to, platform: '2', calling: calling.map((name) => ({ name, time })), ...more });

test('connections are shown from five minutes before the arrival', () => {
  assert.equal(approaching(room, 902), null);
  assert.equal(approaching(room, 903), 'Leaton');
  assert.equal(approaching(room, 912), 'Leaton', 'also while the train stands there late');
  assert.equal(approaching({ ...room, clockOffset: 60 }, 843), 'Leaton', 'by the clock of the game');
  assert.equal(approaching({ ...room, stops: room.stops.map((s) => ({ ...s, delay: 4 })) }, 903), null);
  assert.equal(approaching({ ...room, stops: room.stops.map((s) => ({ ...s, pass: true })) }, 905), null);
  assert.equal(approaching({ ...room, next: 3 }, 920), null);
});

test('only trains that passengers can and would change into', () => {
  const to = (list, clock = 905, r = room) => connections(r, list, clock).map((t) => [t.to, t.wait]);
  assert.deepEqual(to([
    train(925, 'Avonhill', ['Bawtry', 'Avonhill']),
    train(912, 'Rowton', ['Hawley', 'Rowton']),
    train(908, 'Bawtry', ['Bawtry']), // leaves as this one arrives
    train(900, 'Marblethorpe', ['Marblethorpe'], { delay: 15 }),
    train(915, null, []), // ends there
    train(914, 'Hawley', ['Hawley']), // where this train goes as well
    train(916, 'Norrington', ['Norrington']),
    train(990, 'Bawtry', ['Bawtry']), // too long a wait
  ]), [['Rowton', 4], ['Marblethorpe', 7], ['Avonhill', 17]]);
  assert.deepEqual(to([train(910, 'Hawley', ['Hawley'], { service: 'Regional', from: 'Norrington' })]), [], 'its own row on the board');
  assert.deepEqual(to([train(912, 'Rowton', ['Rowton'])], 912), [], 'gone while this train stood there');
  assert.deepEqual(to([train(972, 'Rowton', ['Rowton'], { clockOffset: 60 })]), [['Rowton', 4]], 'a room with another clock');
  const end = { ...room, next: 2 };
  assert.deepEqual(to([train(5, 'Rowton', ['Rowton'])], 1438, { ...end, stops: [...room.stops.slice(0, 2), stop('Hawley', 1439)] }), [['Rowton', 6]], 'over midnight, at the last station');
  assert.deepEqual(connections(room, [train(912, 'Rowton', ['Hawley', 'Bawtry', 'Rowton'])], 905)[0].via, ['Bawtry']);
});
