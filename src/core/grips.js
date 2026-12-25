// Grips: ridges or finger dents around a round object, so it is easy to turn (jar lids, knobs). They are
// part of its outline (geometry.js: gripOutline); its width stays the outside.
import { appState } from './appState.js';
import { gripOf, isCutter, revolveOf, solidSpan, sweepOf, threadOf } from './geometry.js';
import { isShown } from './layers.js';

export const GRIP_KINDS = { ridges: 'Ridges', dents: 'Finger dents' };
const WALL = 0.8; // mm: thinner than this breaks or leaks
const round = (v) => Math.round(v * 100) / 100;

export const canGrip = (s) => s.type === 'ellipse' && !revolveOf(s) && !sweepOf(s) && !threadOf(s);

// A grip that suits something this wide (mm).
export function gripFor(kind, across) {
  const around = Math.PI * across;
  return kind === 'dents'
    ? { kind, count: Math.min(12, Math.max(5, Math.round(around / 16))), depth: round(Math.min(2, across / 14)) }
    : { kind: 'ridges', count: Math.max(8, Math.round(around / 3)), depth: round(Math.min(0.8, across / 20)) };
}

// What is wrong with it, in words, or ''.
export function gripProblem({ count, depth }, across) {
  if (!Number.isInteger(count) || count < 3) return 'There must be at least 3 all around';
  if (!(depth > 0)) return 'The depth must be more than 0 mm';
  if ((Math.PI * across) / count < 1) return `Too many to print: at most ${Math.floor(Math.PI * across)} fit around this`;
  if (depth > across * 0.2) return `Too deep: at most ${round(across * 0.2)} mm here`;
  return '';
}

// How thin the grip leaves the wall around a round hole in the middle (mm), or null when that is fine.
export function thinWall(s) {
  const g = gripOf(s);
  if (!g || isCutter(s)) return null;
  const [lo, hi] = solidSpan(s);
  let least = Infinity;
  for (const c of appState.doc.shapes) {
    if (c.type !== 'ellipse' || !isCutter(c) || !isShown(c) || revolveOf(c) || sweepOf(c)) continue;
    const [z0, z1] = solidSpan(c), off = Math.hypot(c.x - s.x, c.y - s.y), r = Math.max(c.width, c.height) / 2 + (threadOf(c)?.room || 0);
    // Only holes that lie inside it: others go through the side on purpose.
    if (z1 > lo && z0 < hi && off + r < Math.min(s.width, s.height) / 2) least = Math.min(least, Math.min(s.width, s.height) / 2 - g.depth - off - r);
  }
  return least < WALL ? round(least) : null;
}
