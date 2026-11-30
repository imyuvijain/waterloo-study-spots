import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, weekdayOf, shortDay, weekdayName, dayOptions, whenPhrase } from './days.js';

test('addDays crosses month and year ends', () => {
  assert.equal(addDays('2026-11-30', 1), '2026-12-01');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2026-11-29', 0), '2026-11-29');
});

test('weekdayOf uses 1 = Mon .. 7 = Sun', () => {
  assert.equal(weekdayOf('2026-11-29'), 7); // Sunday
  assert.equal(weekdayOf('2026-11-30'), 1);
  assert.equal(weekdayOf('2026-12-05'), 6);
});

test('shortDay and weekdayName', () => {
  assert.equal(shortDay('2026-12-02'), 'Wed 2 Dec');
  assert.equal(shortDay('2027-01-10'), 'Sun 10 Jan');
  assert.equal(weekdayName('2026-12-05'), 'Saturday');
});

test('dayOptions: seven days starting today, with Today and Tomorrow', () => {
  const opts = dayOptions(new Date('2026-11-29T21:00:00-05:00'));
  assert.equal(opts.length, 7);
  assert.deepEqual(opts.map((o) => o.label),
    ['Today', 'Tomorrow', 'Tue 1 Dec', 'Wed 2 Dec', 'Thu 3 Dec', 'Fri 4 Dec', 'Sat 5 Dec']);
  assert.equal(opts[0].value, '2026-11-29');
  assert.equal(opts[6].value, '2026-12-05');
  assert.deepEqual(opts.map((o) => o.weekday), [7, 1, 2, 3, 4, 5, 6]);
});

test('dayOptions: "today" is the Toronto day, not the UTC day', () => {
  // 23:30 in Toronto is already the next day in UTC.
  const opts = dayOptions(new Date('2026-11-29T23:30:00-05:00'), 2);
  assert.deepEqual(opts.map((o) => o.value), ['2026-11-29', '2026-11-30']);
  // 00:15 in Toronto is still the previous day in Vancouver, but the list follows Toronto.
  assert.equal(dayOptions(new Date('2026-11-30T00:15:00-05:00'), 1)[0].value, '2026-11-30');
});

test('dayOptions: a daylight-saving change does not skip or repeat a day', () => {
  const opts = dayOptions(new Date('2026-10-31T12:00:00-04:00'));
  assert.deepEqual(opts.map((o) => o.value),
    ['2026-10-31', '2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06']);
});

test('whenPhrase names the day only when it is not today', () => {
  const todayStr = '2026-11-29';
  assert.equal(whenPhrase({ live: true, dateStr: todayStr, minutes: 600, todayStr }), 'now');
  assert.equal(whenPhrase({ live: false, dateStr: todayStr, minutes: 600, todayStr }), 'at 10:00');
  assert.equal(whenPhrase({ live: false, dateStr: '2026-11-30', minutes: 660, todayStr }), 'tomorrow at 11:00');
  assert.equal(whenPhrase({ live: false, dateStr: '2026-12-02', minutes: 545, todayStr }), 'on Wed 2 Dec at 09:05');
});
