// Which objects belong together because they touch: worked out from their boxes in 3D.
import { appState } from './appState.js';
import { isCutter, solidBBox, solidSpan } from './geometry.js';
import { isShown } from './layers.js';

// [x0, x1, y0, y1, z0, z1] or null.
export const boxOf = (s) => { const b = solidBBox([s]), [z0, z1] = solidSpan(s); return b && [b.minX, b.maxX, b.minY, b.maxY, z0, z1]; };
export const touch = (a, b) => [0, 2, 4].every((k) => a[k] <= b[k + 1] + 0.01 && b[k] <= a[k + 1] + 0.01);

// Of these [{ s, box }], the ones `start` picks and everything that touches them, and so on.
export function connected(all, start) {
  const found = new Set(all.filter(start));
  for (const o of found) for (const other of all) if (!found.has(other) && touch(o.box, other.box)) found.add(other);
  return all.filter((o) => found.has(o));
}

export const solidBoxes = (keep = () => true) => appState.doc.shapes.filter((s) => isShown(s) && !isCutter(s) && keep(s)).map((s) => ({ s, box: boxOf(s) })).filter((o) => o.box);
