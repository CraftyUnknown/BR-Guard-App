import assert from 'node:assert/strict';
import test from 'node:test';
import { STATIONS } from '../shared/network.js';
import { searchNames } from '../shared/search.js';

test('searching stations', () => {
  const names = ['West Hawley', 'Hawley', "St Mary's Park", 'Marywell', 'Leaton'];
  assert.deepEqual(searchNames(names, ' haw'), ['Hawley', 'West Hawley']);
  assert.deepEqual(searchNames(names, 'st marys'), ["St Mary's Park"]);
  assert.deepEqual(searchNames(names, 'park mary'), ["St Mary's Park"]);
  assert.deepEqual(searchNames(names, 'mary'), ['Marywell', "St Mary's Park"]);
  assert.deepEqual(searchNames(names, 'xyz'), []);
  assert.deepEqual(searchNames(names, ''), names);
  for (const s of STATIONS) assert.equal(searchNames(STATIONS, s)[0], s);
});
