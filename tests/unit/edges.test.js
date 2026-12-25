import { describe, expect, test } from 'vitest';
import { edgeAt, findEdges } from '../../src/view3d/edges.js';

// An upright prism on this outline, as loose triangles (the way the 3D view gets its parts).
function prism(ring, z0, z1) {
  const v = [], n = ring.length;
  const at = (i, z) => [...ring[(i + n) % n], z];
  for (let i = 0; i < n; i++) v.push(at(i, z0), at(i + 1, z0), at(i + 1, z1), at(i, z0), at(i + 1, z1), at(i, z1));
  for (let i = 1; i + 1 < n; i++) v.push(at(0, z1), at(i, z1), at(i + 1, z1), at(0, z0), at(i + 1, z0), at(i, z0));
  return v;
}
const edgesOf = (corners) => findEdges(new Float32Array(corners.flat()), Uint32Array.from(corners.keys()));
const all = (edges) => edges.segments.map((_, i) => edgeAt(edges, i));
const box = [[0, 0], [20, 0], [20, 10], [0, 10]];
const arc = (cx, cy, r, from, to, n) => Array.from({ length: n + 1 }, (_, i) => { const a = ((from + ((to - from) * i) / n) * Math.PI) / 180; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });

test('a box has 12 edges and 8 corners; triangles across a face are not edges', () => {
  const e = edgesOf(prism(box, 0, 5));
  expect(e.segments).toHaveLength(12);
  expect(e.corners).toHaveLength(8);
  expect(all(e).map((x) => Math.round(x.length)).sort((a, b) => a - b)).toEqual([5, 5, 5, 5, 10, 10, 10, 10, 20, 20, 20, 20]);
  expect(new Set(all(e).map((x) => x.kind))).toEqual(new Set(['line']));
});

test('a box built in two slabs measures as one', () => {
  const e = edgesOf([...prism(box, 0, 2), ...prism(box, 2, 5)]);
  expect(e.corners).toHaveLength(8);
  expect(Math.max(...all(e).filter((x) => x.points[0][2] !== x.points[1][2]).map((x) => x.length))).toBeCloseTo(5);
});

describe('circles', () => {
  test.each([[24, 10], [120, 2.5], [256, 60]])('of %i points, radius %f', (n, r) => {
    const e = edgesOf(prism(arc(7, -3, r, 0, 360, n).slice(0, -1), 0, 4));
    expect(e.corners).toHaveLength(0);
    for (const x of all(e)) {
      expect(x.kind).toBe('circle');
      expect(x.radius).toBeCloseTo(r, 3);
      expect(x.center[0]).toBeCloseTo(7, 2);
      expect(x.center[1]).toBeCloseTo(-3, 2);
    }
  });

  test('a hexagon is six edges, not a circle', () => {
    expect(all(edgesOf(prism(arc(0, 0, 10, 0, 360, 6).slice(0, -1), 0, 4))).every((x) => x.kind === 'line' && Math.abs(x.length - (x.points[0][2] === x.points[1][2] ? 10 : 4)) < 1e-3)).toBe(true);
  });

  test('an oval is a curve with a length', () => {
    const e = edgesOf(prism(arc(0, 0, 10, 0, 360, 90).slice(0, -1).map(([x, y]) => [x * 2, y]), 0, 4));
    for (const x of all(e)) { expect(x.kind).toBe('curve'); expect(x.length).toBeCloseTo(96.9, 0); }
  });
});

test.each([6, 40])('a rounded rectangle has straight sides and corner radii (%i steps a corner)', (n) => {
  const ring = [...arc(17, 3, 3, -90, 0, n), ...arc(17, 7, 3, 0, 90, n), ...arc(3, 7, 3, 90, 180, n), ...arc(3, 3, 3, 180, 270, n)];
  const e = edgesOf(prism(ring, 0, 4));
  const found = all(e);
  const lines = found.filter((x) => x.kind === 'line'), arcs = found.filter((x) => x.kind === 'arc');
  expect(lines.map((x) => Math.round(x.length)).sort((a, b) => a - b)).toEqual([4, 4, 4, 4, 14, 14, 14, 14]);
  expect(lines.length + arcs.length).toBe(found.length);
  for (const x of arcs) { expect(x.radius).toBeCloseTo(3, 2); expect(x.length).toBeCloseTo((3 * Math.PI) / 2, 1); }
});
