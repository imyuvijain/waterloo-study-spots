// Request handling for waterloo-halls-locks (entry point: index.js): shared "this room is locked"
// reports for campus.yuvijain.com.
//
//   GET    /reports          -> { "MC 2065": { "at": <epoch ms> }, ... }   (active reports only)
//   POST   /reports {room}   -> records a report now; returns the updated map
//   DELETE /reports/<room>   -> clears a room's report; returns the updated map
//
// All reports live in one KV key (a small JSON map). Entries older than 7 days are pruned on every
// read and write, and the key itself expires 7 days after the last write.

export const ROOM_ID = /^[A-Z0-9]{1,6} [A-Z0-9]{1,6}$/;
export const TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const REPEAT_MS = 60 * 1000; // repeat reports of one room within this window are ignored
const MAX_BODY = 256; // bytes
const MAX_ROOMS = 1000;
const KEY = 'reports';
const SITE_ORIGIN = 'https://campus.yuvijain.com';
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

export function allowedOrigin(origin) {
  return !!origin && (origin === SITE_ORIGIN || LOCAL_ORIGIN.test(origin));
}

/** Only valid, unexpired entries, in the API shape. */
export function prune(raw, now) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [room, entry] of Object.entries(raw)) {
    const at = entry?.at;
    if (ROOM_ID.test(room) && Number.isFinite(at) && now - at < TTL_MS) out[room] = { at };
  }
  return out;
}

async function load(env, now) {
  return prune(await env.LOCKS.get(KEY, 'json'), now);
}

async function save(env, map) {
  await env.LOCKS.put(KEY, JSON.stringify(map), { expirationTtl: TTL_MS / 1000 });
}

function corsHeaders(origin) {
  if (!allowedOrigin(origin)) return { Vary: 'Origin' };
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function reply(body, status, cors) {
  return new Response(body == null ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors },
  });
}

async function readRoom(request) {
  if (Number(request.headers.get('Content-Length') || 0) > MAX_BODY) return { status: 413 };
  const text = await request.text();
  if (text.length > MAX_BODY) return { status: 413 };
  let room;
  try { room = JSON.parse(text)?.room; } catch { return { status: 400 }; }
  return typeof room === 'string' && ROOM_ID.test(room) ? { room } : { status: 400 };
}

export async function handle(request, env, now = Date.now()) {
  const { pathname } = new URL(request.url);
  const origin = request.headers.get('Origin');
  const cors = corsHeaders(origin);
  const err = (status, error) => reply({ error }, status, cors);
  const method = request.method;

  if (pathname !== '/reports' && !pathname.startsWith('/reports/')) return err(404, 'not found');
  if (method === 'OPTIONS') return allowedOrigin(origin) ? reply(null, 204, cors) : err(403, 'origin not allowed');

  if (pathname === '/reports' && method === 'GET') return reply(await load(env, now), 200, cors);

  // Writes only from the site itself (browsers always send Origin on these requests).
  if (method === 'POST' || method === 'DELETE') {
    if (!allowedOrigin(origin)) return err(403, 'origin not allowed');
  }

  if (pathname === '/reports' && method === 'POST') {
    const { room, status } = await readRoom(request);
    if (!room) return err(status, status === 413 ? 'body too large' : 'expected {"room": "MC 2065"}');
    const map = await load(env, now);
    if (map[room] && now - map[room].at < REPEAT_MS) return reply(map, 200, cors); // just reported
    if (!map[room] && Object.keys(map).length >= MAX_ROOMS) return err(429, 'too many reports');
    map[room] = { at: now };
    await save(env, map);
    return reply(map, 200, cors);
  }

  if (pathname.startsWith('/reports/') && method === 'DELETE') {
    let room;
    try { room = decodeURIComponent(pathname.slice('/reports/'.length)); } catch { room = ''; }
    if (!ROOM_ID.test(room)) return err(400, 'bad room id');
    const map = await load(env, now);
    if (map[room]) {
      delete map[room];
      await save(env, map);
    }
    return reply(map, 200, cors);
  }

  return err(405, 'method not allowed');
}
