import assert from 'node:assert/strict';
import test from 'node:test';
import { inkBox } from '../shared/digits.js';

const W = 40;
const H = 20;
const picture = (...bars) => {
  const ink = new Float32Array(W * H);
  for (const [x0, y0, x1, y1] of bars) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) ink[y * W + x] = 1;
  return inkBox(ink, W, H);
};

test('finds the digits of a number and nothing else', () => {
  assert.deepEqual(picture([10, 4, 15, 16], [17, 4, 22, 16]), { x0: 10, y0: 4, x1: 22, y1: 16 });
  assert.deepEqual(picture([10, 4, 15, 16], [17, 4, 22, 16], [30, 8, 32, 10]), { x0: 10, y0: 4, x1: 22, y1: 16 }, 'a speck');
  assert.deepEqual(picture([10, 4, 15, 16], [39, 0, 40, 20]), { x0: 10, y0: 4, x1: 15, y1: 16 }, 'the frame around it');
  assert.equal(picture([27, 4, 33, 16], [35, 4, 40, 16]), null, 'a second digit that is cut off');
  assert.equal(picture(), null);
});
