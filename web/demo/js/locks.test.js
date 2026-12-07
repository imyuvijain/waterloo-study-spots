import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROOM_ID, LOCK_TTL_MS, cleanReports, withPending, sinkLocked, lockTime, lockedLine } from './locks.js';

const NOW = Date.parse('2026-12-07T20:40:00Z'); // Mon 3:40 PM in Toronto
const TZ = { timeZone: 'America/Toronto' };

test('ROOM_ID matches the ids in rooms.json', () => {
  for (const id of ['MC 2065', 'AL 105', 'E7 4053', 'B1 271A', 'DWE 1501']) assert.ok(ROOM_ID.test(id), id);
  for (const id of ['mc 2065', 'MC2065', 'MC-2065', ' MC 2065', 'MC 2065 ', 'ABCDEFG 1', 'MC 1/2', '']) {
    assert.ok(!ROOM_ID.test(id), id);
  }
});

test('cleanReports keeps valid active reports', () => {
  const m = cleanReports({ 'MC 2065': { at: NOW - 1000 }, 'AL 105': { at: NOW - LOCK_TTL_MS + 1 } }, NOW);
  assert.deepEqual([...m], [['MC 2065', NOW - 1000], ['AL 105', NOW - LOCK_TTL_MS + 1]]);
});

test('cleanReports drops expired, future, malformed and bad ids', () => {
  const m = cleanReports({
    'MC 2065': { at: NOW - LOCK_TTL_MS }, // exactly 7 days old
    'AL 105': { at: NOW + 60 * 60 * 1000 }, // an hour in the future
    'AL 113': { at: '123' },
    'AL 116': null,
    'al 116': { at: NOW },
    'E7 4053': { at: NOW + 1000 }, // small clock skew is fine
  }, NOW);
  assert.deepEqual([...m], [['E7 4053', NOW + 1000]]);
  for (const bad of [null, undefined, 'x', 42, [], [{ at: NOW }]]) assert.equal(cleanReports(bad, NOW).size, 0);
});

test('withPending overlays local reports and clears', () => {
  const server = new Map([['MC 2065', 1], ['AL 105', 2]]);
  const pending = new Map([['AL 105', { at: null }], ['E7 4053', { at: 3 }], ['MC 2065', { at: 9 }]]);
  assert.deepEqual([...withPending(server, pending)].sort(), [['E7 4053', 3], ['MC 2065', 9]]);
  assert.deepEqual([...server], [['MC 2065', 1], ['AL 105', 2]]); // input untouched
  assert.deepEqual([...withPending(server, new Map())], [...server]);
});

test('sinkLocked moves reported rooms to the end and keeps order otherwise', () => {
  const rows = ['a', 'b', 'c', 'd', 'e'];
  const locked = new Set(['b', 'd']);
  assert.deepEqual(sinkLocked(rows, (r) => locked.has(r)), ['a', 'c', 'e', 'b', 'd']);
  assert.deepEqual(sinkLocked(rows, () => false), rows);
  assert.deepEqual(sinkLocked([], () => true), []);
});

test('lockTime: 12-hour clock, AM/PM, short weekday', () => {
  assert.equal(lockTime(NOW, TZ), '3:40 PM Mon');
  assert.equal(lockTime(Date.parse('2026-12-05T14:05:00Z'), TZ), '9:05 AM Sat');
  assert.equal(lockTime(Date.parse('2026-12-08T05:00:00Z'), TZ), '12:00 AM Tue');
  assert.equal(lockTime(Date.parse('2026-12-08T17:00:00Z'), TZ), '12:00 PM Tue');
  // Daylight time: 3:40 PM is 19:40 UTC in summer
  assert.equal(lockTime(Date.parse('2026-07-06T19:40:00Z'), TZ), '3:40 PM Mon');
});

test('lockedLine wording', () => {
  assert.equal(lockedLine(NOW, TZ), 'Marked locked by a user at 3:40 PM Mon');
});
