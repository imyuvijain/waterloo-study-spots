import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  metersBetween, distanceToBuilding, walkMinutes, walkLabel, rankByDistance, isOnCampus, nearestBuildings,
  ON_CAMPUS_M, NEARBY_LIMIT,
} from './nearby.js';

// A square about 111 m tall around (43.4720, -80.5440), outline in [lng, lat] like rooms.json.
const SQ = {
  code: 'SQ', lat: 43.4725, lng: -80.5435,
  polygon: [[-80.5442, 43.4720], [-80.5428, 43.4720], [-80.5428, 43.4730], [-80.5442, 43.4730], [-80.5442, 43.4720]],
};
const pt = (code, lat, lng) => ({ code, lat, lng });

test('metersBetween: 0.001 deg of latitude is about 111 m', () => {
  assert.ok(Math.abs(metersBetween([43.472, -80.544], [43.473, -80.544]) - 111.2) < 0.5);
  assert.equal(metersBetween([43.472, -80.544], [43.472, -80.544]), 0);
});

test('distanceToBuilding is 0 inside the outline and measures to the nearest edge outside it', () => {
  assert.equal(distanceToBuilding([43.4725, -80.5435], SQ), 0);
  // 0.0005 deg south of the bottom edge: about 55.6 m, not the ~111 m to the centre.
  const d = distanceToBuilding([43.4715, -80.5435], SQ);
  assert.ok(Math.abs(d - 55.6) < 1, String(d));
});

test('distanceToBuilding falls back to the centre, and is NaN without coordinates', () => {
  const d = distanceToBuilding([43.4720, -80.5440], pt('P', 43.4730, -80.5440));
  assert.ok(Math.abs(d - 111.2) < 0.5);
  assert.ok(Number.isNaN(distanceToBuilding([43.47, -80.54], { code: 'X' })));
});

test('walkMinutes and walkLabel', () => {
  assert.equal(walkMinutes(80 / 1.3), 1);
  assert.equal(walkLabel(0), '<1 min walk');
  assert.equal(walkLabel(50), '<1 min walk');
  assert.equal(walkLabel(185), '3 min walk');
});

test('rankByDistance sorts nearest first, breaks ties by code and skips buildings without coordinates', () => {
  const here = [43.4720, -80.5440];
  const r = rankByDistance(here, [pt('FAR', 43.4800, -80.5440), pt('B', 43.4730, -80.5440), pt('A', 43.4730, -80.5440), { code: 'NONE' }]);
  assert.deepEqual(r.map((x) => x.code), ['A', 'B', 'FAR']);
});

test('isOnCampus uses the nearest building and the threshold', () => {
  const blds = [SQ, pt('FAR', 43.60, -80.54)];
  assert.equal(isOnCampus([43.4725, -80.5435], blds), true);
  assert.equal(isOnCampus([43.6532, -79.3832], blds), false); // downtown Toronto
  const edge = [43.4720 - (ON_CAMPUS_M - 20) / 111195, -80.5435];
  assert.equal(isOnCampus(edge, blds), true);
  assert.equal(isOnCampus(edge, blds, 1000), false);
  assert.equal(isOnCampus([43.47, -80.54], []), false);
});

test('nearestBuildings keeps only accepted buildings, within the radius, up to the limit', () => {
  const here = [43.4720, -80.5440];
  const blds = Array.from({ length: 10 }, (_, i) => pt(`B${i}`, 43.4720 + (i + 1) * 0.001, -80.5440));
  blds.push(pt('WAY', 43.50, -80.5440)); // about 3 km away
  const all = nearestBuildings(here, blds, { maxM: 5000 });
  assert.equal(all.length, NEARBY_LIMIT);
  assert.deepEqual(all.map((x) => x.code), ['B0', 'B1', 'B2', 'B3', 'B4', 'B5']);
  const odd = nearestBuildings(here, blds, { keep: (c) => Number(c.slice(1)) % 2 === 1, limit: 3 });
  assert.deepEqual(odd.map((x) => x.code), ['B1', 'B3', 'B5']);
  assert.deepEqual(nearestBuildings(here, blds, { keep: (c) => c === 'WAY' }), []);
  assert.deepEqual(nearestBuildings(here, blds, { keep: (c) => c === 'WAY', maxM: 5000 }).map((x) => x.code), ['WAY']);
});
