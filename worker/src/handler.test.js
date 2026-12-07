import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, prune, allowedOrigin, TTL_MS, REPEAT_MS } from './handler.js';

const NOW = Date.parse('2026-12-07T20:40:00Z');
const SITE = 'https://campus.yuvijain.com';

function fakeEnv(initial) {
  const store = new Map(initial ? [['reports', JSON.stringify(initial)]] : []);
  const puts = [];
  return {
    store, puts,
    LOCKS: {
      async get(key, type) { const v = store.get(key); return v == null ? null : type === 'json' ? JSON.parse(v) : v; },
      async put(key, value, opts) { puts.push(opts); store.set(key, value); },
    },
  };
}

const req = (method, path, { origin = SITE, body, headers = {} } = {}) => new Request(`https://w.example${path}`, {
  method, body, headers: { ...(origin ? { Origin: origin } : {}), ...headers },
});

test('allowedOrigin', () => {
  for (const o of [SITE, 'http://localhost:8000', 'http://127.0.0.1:8787', 'http://localhost']) assert.ok(allowedOrigin(o), o);
  for (const o of [null, '', 'https://evil.com', 'http://campus.yuvijain.com', 'https://campus.yuvijain.com.evil.com', 'https://localhost:8000']) {
    assert.ok(!allowedOrigin(o), String(o));
  }
});

test('prune drops expired and malformed entries', () => {
  assert.deepEqual(prune({ 'MC 2065': { at: NOW }, 'AL 105': { at: NOW - TTL_MS }, bad: { at: NOW }, 'E7 4053': { at: 'x' } }, NOW),
    { 'MC 2065': { at: NOW } });
  assert.deepEqual(prune(null, NOW), {});
  assert.deepEqual(prune([1], NOW), {});
});

test('GET returns active reports with CORS for the site', async () => {
  const env = fakeEnv({ 'MC 2065': { at: NOW - 1000 }, 'AL 105': { at: NOW - TTL_MS - 1 } });
  const res = await handle(req('GET', '/reports'), env, NOW);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), SITE);
  assert.deepEqual(await res.json(), { 'MC 2065': { at: NOW - 1000 } });
});

test('GET from another origin works but gets no CORS header', async () => {
  const res = await handle(req('GET', '/reports', { origin: 'https://evil.com' }), fakeEnv(), NOW);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
});

test('POST records a report, with a 7 day key TTL', async () => {
  const env = fakeEnv();
  const res = await handle(req('POST', '/reports', { body: '{"room":"MC 2065"}' }), env, NOW);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { 'MC 2065': { at: NOW } });
  assert.deepEqual(env.puts, [{ expirationTtl: TTL_MS / 1000 }]);
});

test('repeat POST within 60 s is ignored; later ones refresh the time', async () => {
  const env = fakeEnv({ 'MC 2065': { at: NOW } });
  await handle(req('POST', '/reports', { body: '{"room":"MC 2065"}' }), env, NOW + REPEAT_MS - 1);
  assert.equal(env.puts.length, 0);
  const res = await handle(req('POST', '/reports', { body: '{"room":"MC 2065"}' }), env, NOW + REPEAT_MS);
  assert.deepEqual(await res.json(), { 'MC 2065': { at: NOW + REPEAT_MS } });
});

test('POST rejects bad input', async () => {
  const env = fakeEnv();
  for (const body of ['nope', '{}', '{"room":"mc 2065"}', '{"room":"MC-2065"}', '{"room":42}', 'null']) {
    const res = await handle(req('POST', '/reports', { body }), env, NOW);
    assert.equal(res.status, 400, body);
  }
  const big = await handle(req('POST', '/reports', { body: JSON.stringify({ room: 'MC 2065', pad: 'x'.repeat(300) }) }), env, NOW);
  assert.equal(big.status, 413);
  assert.equal(env.puts.length, 0);
});

test('writes need an allowed Origin', async () => {
  const env = fakeEnv({ 'MC 2065': { at: NOW } });
  for (const origin of [null, 'https://evil.com']) {
    assert.equal((await handle(req('POST', '/reports', { origin, body: '{"room":"AL 105"}' }), env, NOW)).status, 403);
    assert.equal((await handle(req('DELETE', '/reports/MC%202065', { origin }), env, NOW)).status, 403);
  }
  assert.equal(env.puts.length, 0);
});

test('DELETE clears a report; clearing a missing one writes nothing', async () => {
  const env = fakeEnv({ 'MC 2065': { at: NOW }, 'AL 105': { at: NOW } });
  const res = await handle(req('DELETE', '/reports/MC%202065'), env, NOW);
  assert.deepEqual(await res.json(), { 'AL 105': { at: NOW } });
  await handle(req('DELETE', '/reports/MC%202065'), env, NOW);
  assert.equal(env.puts.length, 1);
  assert.equal((await handle(req('DELETE', '/reports/%E0%A4%A'), env, NOW)).status, 400);
  assert.equal((await handle(req('DELETE', '/reports/x'), env, NOW)).status, 400);
});

test('preflight, unknown paths and methods', async () => {
  const pre = await handle(req('OPTIONS', '/reports', { origin: 'http://localhost:8000' }), fakeEnv(), NOW);
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('Access-Control-Allow-Origin'), 'http://localhost:8000');
  assert.match(pre.headers.get('Access-Control-Allow-Methods'), /DELETE/);
  assert.equal((await handle(req('OPTIONS', '/reports', { origin: 'https://evil.com' }), fakeEnv(), NOW)).status, 403);
  assert.equal((await handle(req('GET', '/'), fakeEnv(), NOW)).status, 404);
  assert.equal((await handle(req('PUT', '/reports'), fakeEnv(), NOW)).status, 405);
});
