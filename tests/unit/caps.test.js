import { expect, test } from 'vitest';
import { capFaces } from '../../src/cad/caps.js';

const arc = (cx, cy, r, from) => Array.from({ length: 9 }, (_, i) => { const a = from + (i / 8) * Math.PI / 2; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
const rounded = (w, d, r) => [arc(w / 2 - r, d / 2 - r, r, 0), arc(r - w / 2, d / 2 - r, r, Math.PI / 2), arc(r - w / 2, r - d / 2, r, Math.PI), arc(w / 2 - r, r - d / 2, r, 1.5 * Math.PI)].flat();
const hole = (x, y, w, d) => [[x, y], [x, y + d], [x + w, y + d], [x + w, y]]; // clockwise
const area = (r) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;

for (const [name, outer, holes] of [
  ['round corners as wide as the wall', rounded(24, 24, 2), [hole(-10, -10, 20, 20)]],
  ['a row of rooms in line', [[-42, -27], [42, -27], [42, 27], [-42, 27]], [0, 1, 2].flatMap((c) => [0, 1].map((r) => hole(-40 + c * 27, -25 + r * 26, 25, 24)))],
  ['rooms and round corners in line', rounded(84, 54, 2), [0, 1, 2].flatMap((c) => [0, 1].map((r) => hole(-40 + c * 27, -25 + r * 26, 25, 24)))],
  ['points along a straight side', [[0, 0], [1, 0], [2, 0], [3, 0], [3, 3], [2, 3], [1, 3], [0, 3]], []],
  ['no holes', rounded(10, 6, 1), []],
]) {
  test(`${name}: every edge is shared or on the outline`, () => {
    const faces = capFaces(outer, holes), rings = [outer, ...holes], pts = rings.flat(), edges = new Map();
    const add = (a, b, n) => { const k = a < b ? `${a},${b}` : `${b},${a}`; edges.set(k, (edges.get(k) || 0) + (a < b ? n : -n)); };
    for (const [a, b, c] of faces) { add(a, b, 1); add(b, c, 1); add(c, a, 1); }
    let from = 0;
    for (const r of rings) { r.forEach((_, i) => add(from + i, from + ((i + 1) % r.length), -1)); from += r.length; }
    expect([...edges].filter(([, n]) => n)).toEqual([]);
    const total = faces.reduce((s, f) => s + area(f.map((i) => pts[i])), 0);
    expect(total).toBeCloseTo(rings.reduce((s, r) => s + area(r), 0), 6);
    for (const f of faces) expect(area(f.map((i) => pts[i]))).toBeGreaterThanOrEqual(-1e-9);
  });
}
