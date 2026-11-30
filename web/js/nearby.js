/**
 * "Near you": distances from a location fix to buildings, walking times and the on-campus check.
 * Pure functions, no DOM or Leaflet, so they can be tested with node --test.
 *
 * Points are [lat, lng]. A building is {code, lat, lng, polygon?} where polygon is [[lng, lat], ...]
 * (the same order as rooms.json).
 */

export const WALK_M_PER_MIN = 80; // a relaxed walking pace
export const PATH_FACTOR = 1.3; // paths and doors are longer than the straight line
export const ON_CAMPUS_M = 1500; // nearest building closer than this: you're on (or right next to) campus
export const NEARBY_MAX_M = 1500; // don't list buildings farther away than this (about a 25 min walk)
export const NEARBY_LIMIT = 6;

const R = 6371008.8; // mean Earth radius, metres
const RAD = Math.PI / 180;

/** Great-circle distance in metres. */
export function metersBetween(a, b) {
  const dLat = (b[0] - a[0]) * RAD, dLng = (b[1] - a[1]) * RAD;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
}

// Flat x/y in metres around `origin`; plenty accurate over a campus.
function toLocal(origin, lat, lng) {
  return [(lng - origin[1]) * RAD * R * Math.cos(origin[0] * RAD), (lat - origin[0]) * RAD * R];
}

function segDist([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function inside([px, py], pts) {
  let hit = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/**
 * Metres from `point` to the building: to the nearest edge of its outline (0 when inside it), or to
 * its centre when it has no outline. NaN if the building has no coordinates.
 */
export function distanceToBuilding(point, b) {
  if (Array.isArray(b.polygon) && b.polygon.length >= 3) {
    const pts = b.polygon.map(([lng, lat]) => toLocal(point, lat, lng));
    const p = [0, 0];
    if (inside(p, pts)) return 0;
    let best = Infinity;
    for (let i = 0; i < pts.length; i++) best = Math.min(best, segDist(p, pts[i], pts[(i + 1) % pts.length]));
    return best;
  }
  if (b.lat == null || b.lng == null) return NaN;
  return metersBetween(point, [b.lat, b.lng]);
}

/** Walking minutes for a straight-line distance in metres. */
export function walkMinutes(m) {
  return (m * PATH_FACTOR) / WALK_M_PER_MIN;
}

/** "<1 min walk", "3 min walk". */
export function walkLabel(m) {
  const mins = walkMinutes(m);
  return mins < 1 ? '<1 min walk' : `${Math.round(mins)} min walk`;
}

/** Buildings by distance from `point`, nearest first (ties by code): [{code, m}]. */
export function rankByDistance(point, buildings) {
  return buildings
    .map((b) => ({ code: b.code, m: distanceToBuilding(point, b) }))
    .filter((x) => Number.isFinite(x.m))
    .sort((a, b) => a.m - b.m || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
}

/** True when the nearest building is within `maxM` metres. */
export function isOnCampus(point, buildings, maxM = ON_CAMPUS_M) {
  const first = rankByDistance(point, buildings)[0];
  return !!first && first.m <= maxM;
}

/**
 * The nearest buildings that `keep(code)` accepts (e.g. "has a room free for the chosen time"),
 * at most `limit` of them and none farther than `maxM`.
 */
export function nearestBuildings(point, buildings, { keep = () => true, limit = NEARBY_LIMIT, maxM = NEARBY_MAX_M } = {}) {
  const out = [];
  for (const x of rankByDistance(point, buildings)) {
    if (x.m > maxM || out.length >= limit) break;
    if (keep(x.code)) out.push(x);
  }
  return out;
}
