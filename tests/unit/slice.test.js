import { expect, test } from 'vitest';
import { edgeAt } from '../../src/view3d/edges.js';
import { slice } from '../../src/view3d/slice.js';

// Upright prisms, wound outwards, as loose triangles.
function prism(ring, z0, z1) {
  const v = [], n = ring.length, at = (i, z) => [...ring[(i + n) % n], z];
  for (let i = 0; i < n; i++) v.push(at(i, z0), at(i + 1, z0), at(i + 1, z1), at(i, z0), at(i + 1, z1), at(i, z1));
  for (let i = 1; i + 1 < n; i++) v.push(at(0, z1), at(i, z1), at(i + 1, z1), at(0, z0), at(i + 1, z0), at(i, z0));
  return v;
}
const cut = (corners, axis, at) => slice(new Float32Array(corners.flat()), Uint32Array.from(corners.keys()), axis, at);
const box = (w, d) => [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
const lengths = (e) => e.segments.map((_, i) => Math.round(edgeAt(e, i).length * 100) / 100).sort((a, b) => a - b);

test('a box, cut each way', () => {
  const b = prism(box(20, 10), 0, 4);
  expect(new Set(lengths(cut(b, 1, 1)))).toEqual(new Set([4, 20]));
  expect(new Set(lengths(cut(b, 0, 1)))).toEqual(new Set([4, 10]));
  expect(new Set(lengths(cut(b, 2, 1)))).toEqual(new Set([10, 20]));
  expect(cut(b, 1, 1).corners).toHaveLength(4);
  expect(cut(b, 1, 6).segments).toHaveLength(0);
});

test('slabs on top of each other are one outline, also with a step', () => {
  const same = cut([...prism(box(20, 10), 0, 2), ...prism(box(20, 10), 2, 4)], 1, 1);
  expect(same.corners).toHaveLength(4);
  expect(new Set(lengths(same))).toEqual(new Set([4, 20]));
  const step = cut([...prism(box(20, 10), 0, 2), ...prism(box(12, 6), 2, 4)], 1, 1);
  expect(new Set(lengths(step))).toEqual(new Set([2, 4, 12, 20]));
  expect(step.corners).toHaveLength(8);
});

test('a cylinder cut level is a circle', () => {
  const ring = Array.from({ length: 64 }, (_, i) => [5 * Math.cos((i * Math.PI) / 32), 5 * Math.sin((i * Math.PI) / 32)]);
  const e = cut(prism(ring, 0, 10), 2, 3);
  const c = edgeAt(e, 0);
  expect(c.kind).toBe('circle');
  expect(c.radius).toBeCloseTo(5, 2);
});
