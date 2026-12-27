import assert from 'node:assert/strict';
import test from 'node:test';
import { DEPOTS, STATIONS } from '../shared/network.js';
import { fillStations, knownNames } from '../shared/stations.js';

const fill = (...names) => fillStations(names.map((name, i) => ({ name, time: 1300 + i })));

test('misread names are filled in from the station list', () => {
  const read = ['Fairh0lt', 'Meref', 'Langstead |', 'Beckfcrd', 'F0rtis Creen', 'Leat0n', 'Belrnond Gre', 'Fleetw00d', 'Kerwood Pal', 'Avonhill Silv'];
  assert.deepEqual(fill(...read).map((s) => s.name), ['Fairholt', 'Mereford', 'Langstead', 'Beckford', 'Fortis Green', 'Leaton', 'Belmond Green', 'Fleetwood', 'Kenwood Palace', 'Avonhill Silverton']);
  assert.equal(fill('Meref')[0].read, 'Meref');
});

test('official names stay as they are', () => {
  for (const name of [...STATIONS, ...DEPOTS]) assert.deepEqual(fill(name), [{ name, time: 1300 }]);
  assert.equal(fill('kenwood palace')[0].name, 'Kenwood Palace');
});

test('one wrong or missing letter never leads to another station', () => {
  for (const name of STATIONS) {
    for (let i = 0; i < name.length; i++) {
      for (const read of [name.slice(0, i) + name.slice(i + 1), `${name.slice(0, i)}x${name.slice(i + 1)}`]) {
        const [s] = fill(read);
        assert.ok(s.name === name || s.name === read || STATIONS.includes(read), `${read} became ${s.name}`);
      }
    }
  }
});

test('unclear names are left alone, with suggestions', () => {
  const [, unclear] = fill('Fleetwood', 'Street', 'Leaton');
  assert.equal(unclear.name, 'Street');
  assert.ok(unclear.suggestions.length > 0 && unclear.suggestions.length <= 3);
  assert.deepEqual(fill('Qqqqqq')[0], { name: 'Qqqqqq', time: 1300, suggestions: [] });
});

test('a missing name gets the stations between its neighbours', () => {
  const [, gap] = fill('Mereford', '', 'Beckford');
  assert.deepEqual([gap.name, gap.read], ['Langstead', '']);
  const [, wide] = fill('Mereford', '', 'Leaton');
  assert.equal(wide.name, '', 'several are possible');
  assert.ok(wide.suggestions.includes('Beckford'));
});

test('a misspelling saved earlier does not become a station', () => {
  const known = knownNames(['Kenwod Palace', 'My Own Halt', 'Leaton']);
  assert.ok(known.includes('My Own Halt') && !known.includes('Kenwod Palace'));
  assert.equal(fillStations([{ name: 'My 0wn Halt', time: 1 }], known)[0].name, 'My Own Halt');
});

test('Elmtree House lies between Fortis Green and Northcote', () => {
  assert.deepEqual(fill('Fortis Green', 'Elmtree H0use', 'Northcote').map((s) => s.name), ['Fortis Green', 'Elmtree House', 'Northcote']);
  assert.equal(fill('Fortis Green', '', 'Northcote')[1].name, 'Elmtree House');
});
