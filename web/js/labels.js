/**
 * Greedy label placement for the map: walk the labels from highest to lowest priority and keep each
 * one only if its box doesn't overlap a label already kept. Hidden labels come back as you zoom in.
 *
 * @param {{id: string, priority: number, box: {x: number, y: number, w: number, h: number}}[]} items
 * @param {number} [gap] minimum space in pixels between two kept labels
 * @returns {Set<string>} ids of the labels to show
 */
export function placeLabels(items, gap = 2) {
  const sorted = items.slice().sort((a, b) => (b.priority - a.priority) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const kept = [];
  const show = new Set();
  for (const { id, box: b } of sorted) {
    const hit = kept.some((k) => b.x < k.x + k.w + gap && k.x < b.x + b.w + gap
      && b.y < k.y + k.h + gap && k.y < b.y + b.h + gap);
    if (hit) continue;
    kept.push(b);
    show.add(id);
  }
  return show;
}
