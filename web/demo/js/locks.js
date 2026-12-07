// "Marked locked" reports: pure helpers, no DOM or network (see locks-api.js for the fetch side).
//
// Server shape (worker/ in this repo): { "MC 2065": { "at": <epoch ms> }, ... }
// In the page a report set is a Map of room id -> epoch ms of the latest report.

export const ROOM_ID = /^[A-Z0-9]{1,6} [A-Z0-9]{1,6}$/;
export const LOCK_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SKEW_MS = 5 * 60 * 1000; // tolerate a server clock a little ahead of ours

/** Active reports from a server response; anything malformed, expired or far in the future is dropped. */
export function cleanReports(raw, now) {
  const out = new Map();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, entry] of Object.entries(raw)) {
    const at = entry && typeof entry === 'object' ? entry.at : null;
    if (!ROOM_ID.test(id) || !Number.isFinite(at)) continue;
    if (now - at >= LOCK_TTL_MS || at - now > MAX_SKEW_MS) continue;
    out.set(id, at);
  }
  return out;
}

/**
 * Server reports with this tab's not-yet-confirmed changes on top.
 * pending: Map of room id -> { at } (reported locked at `at`) or { at: null } (marked open).
 */
export function withPending(server, pending) {
  const out = new Map(server);
  for (const [id, p] of pending) {
    if (p.at == null) out.delete(id);
    else out.set(id, p.at);
  }
  return out;
}

/** Rows with reported rooms moved to the end; order is otherwise kept (stable). */
export function sinkLocked(rows, isLocked) {
  const open = [], locked = [];
  for (const row of rows) (isLocked(row) ? locked : open).push(row);
  return open.concat(locked);
}

/** "3:40 PM Mon" in the viewer's time zone (or `timeZone`, for tests). */
export function lockTime(at, { timeZone, locale = 'en-US' } = {}) {
  const fmt = new Intl.DateTimeFormat(locale, {
    timeZone, hour: 'numeric', minute: '2-digit', hour12: true, weekday: 'short',
  });
  const p = {};
  for (const { type, value } of fmt.formatToParts(new Date(at))) p[type] = value;
  return `${p.hour}:${p.minute} ${String(p.dayPeriod).toUpperCase()} ${p.weekday}`;
}

/** "Marked locked by a user at 3:40 PM Mon" */
export function lockedLine(at, opts) {
  return `Marked locked by a user at ${lockTime(at, opts)}`;
}
