// Shared "locked" reports API (the Cloudflare Worker in worker/). Every call fails soft: it resolves to
// the server's report map, or null if the API is unset, unreachable or returns an error.

// Base URL of the deployed worker, no trailing slash. While it still holds the <placeholder>, no
// requests are made and the page behaves exactly like the live site.
export const LOCKS_API = 'https://waterloo-halls-locks.imyuvijain.workers.dev';

const TIMEOUT_MS = 6000;
const configured = () => /^https?:\/\/[^\s<>]+$/.test(LOCKS_API);

async function call(path, init = {}) {
  if (!configured()) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(LOCKS_API + path, { ...init, cache: 'no-store', signal: ctl.signal });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export const fetchReports = () => call('/reports');

export const sendReport = (room) => call('/reports', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ room }),
});

export const clearReport = (room) => call(`/reports/${encodeURIComponent(room)}`, { method: 'DELETE' });
