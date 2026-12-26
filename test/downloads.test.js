import assert from 'node:assert/strict';
import test from 'node:test';
import { Downloads } from '../server/downloads.js';
import { createServer } from '../server/index.js';

const asset = (name, id) => ({ name, url: `https://api.github.com/assets/${id}` });

test('hands out the released apps without giving away the token', async () => {
  const calls = [];
  const fetch = async (url, { headers }) => {
    calls.push(url);
    assert.equal(headers.authorization, 'Bearer secret');
    if (url.endsWith('/releases/latest')) return Response.json({ tag_name: 'v1.0.0', assets: [asset('BR-Guard.apk', 1), asset('other.txt', 2)] });
    return new Response(null, { status: 302, headers: { location: `${url}?signed` } });
  };
  const { server } = createServer({ downloads: new Downloads({ token: 'secret', fetch }) });
  await new Promise((r) => server.listen(0, r));
  const base = `http://localhost:${server.address().port}`;
  const get = (path) => globalThis.fetch(base + path, { redirect: 'manual' });
  try {
    assert.deepEqual(await (await get('/downloads.json')).json(), { version: 'v1.0.0', android: true, windows: false });
    const res = await get('/download/android');
    assert.deepEqual([res.status, res.headers.get('location')], [302, 'https://api.github.com/assets/1?signed']);
    assert.equal((await get('/download/windows')).status, 404);
    assert.equal((await get('/download/constructor')).status, 404);
    assert.equal(calls.filter((u) => u.endsWith('latest')).length, 1, 'the release is remembered');
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('no release, and GitHub out of reach', async (t) => {
  t.mock.method(console, 'error', () => {});
  const none = new Downloads({ fetch: async () => new Response(null, { status: 404 }) });
  assert.deepEqual(await none.list(), { version: null, android: false, windows: false });
  const down = new Downloads({ fetch: async () => { throw new Error('offline'); } });
  assert.equal(await down.link('android'), null);
});
