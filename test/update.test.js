import assert from 'node:assert/strict';
import test from 'node:test';
import { updateFor } from '../shared/update.js';

test('which updates an Android app takes', () => {
  const app = { version: 50, shell: 'abc', broken: 0 };
  const latest = { version: 51, shell: 'abc', sha256: 'a'.repeat(64) };
  assert.equal(updateFor(app, latest), 'pages');
  assert.equal(updateFor(app, { ...latest, shell: 'def' }), 'apk', 'the Android part changed');
  assert.equal(updateFor(app, { ...latest, version: 50 }), 'none');
  assert.equal(updateFor(app, { ...latest, version: 9 }), 'none', 'never backwards');
  assert.equal(updateFor({ ...app, broken: 51 }, latest), 'none', 'it did not start before');
  assert.equal(updateFor({ ...app, version: 1 }, latest), 'none', 'a home-made build');
  assert.equal(updateFor(app, { ...latest, sha256: 'x' }), 'none');
  assert.equal(updateFor(app, null), 'none');
});
