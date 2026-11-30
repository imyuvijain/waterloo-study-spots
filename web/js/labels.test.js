import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeLabels } from './labels.js';

const box = (x, y, w = 40, h = 16) => ({ x, y, w, h });

test('placeLabels keeps labels that do not overlap', () => {
  const show = placeLabels([
    { id: 'A', priority: 1, box: box(0, 0) },
    { id: 'B', priority: 1, box: box(100, 0) },
  ]);
  assert.deepEqual([...show].sort(), ['A', 'B']);
});

test('placeLabels hides the lower-priority label of an overlapping pair', () => {
  const show = placeLabels([
    { id: 'C2', priority: 5, box: box(10, 4) },
    { id: 'MC', priority: 28, box: box(0, 0) },
  ]);
  assert.deepEqual([...show], ['MC']);
});

test('placeLabels lets a hidden label free up space for a later one', () => {
  // B overlaps A (kept), C overlaps only B: since B is hidden, C stays.
  const show = placeLabels([
    { id: 'A', priority: 3, box: box(0, 0) },
    { id: 'B', priority: 2, box: box(30, 0) },
    { id: 'C', priority: 1, box: box(60, 0) },
  ]);
  assert.deepEqual([...show].sort(), ['A', 'C']);
});

test('placeLabels breaks priority ties by id and respects the gap', () => {
  const items = [
    { id: 'B', priority: 1, box: box(0, 0) },
    { id: 'A', priority: 1, box: box(41, 0) },
  ];
  assert.deepEqual([...placeLabels(items, 2)], ['A']);
  assert.deepEqual([...placeLabels(items, 0)].sort(), ['A', 'B']);
});
