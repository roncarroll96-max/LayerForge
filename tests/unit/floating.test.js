// The floating parts rule by itself, on plain slabs. With real shapes: tests/app/floating.spec.js.
import { expect, test } from 'vitest';
import { findFloating, meshSlabs } from '../../src/cad/floating.js';
import { createIds, createMemo } from '../../src/cad/buildCache.js';
import { piecesArea } from '../../src/core/shapeOps.js';

const square = (x, size) => ({ outer: [[x - size / 2, -size / 2], [x + size / 2, -size / 2], [x + size / 2, size / 2], [x - size / 2, size / 2]], holes: [] });
function solid(s, z0, z1, ...pieces) {
  const xs = pieces.flatMap((p) => p.outer.map((q) => q[0])), ys = pieces.flatMap((p) => p.outer.map((q) => q[1]));
  const box = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
  return { s, z0, z1, box, whole: pieces.length === 1, slabs: () => [{ z0, z1, pieces }] };
}
function floating(solids, cutters = []) {
  const { memo } = createMemo();
  return findFloating(solids, cutters, { memo, listId: createIds() }).map(({ s, all }) => (all ? s : `part of ${s}`));
}

test('held from below, or not', () => {
  const plate = solid('plate', 0, 2, square(0, 40));
  expect(floating([plate, solid('on', 2, 4, square(0, 10))])).toEqual([]);
  expect(floating([plate, solid('gap', 2.5, 4, square(0, 10))])).toEqual(['gap']);
  expect(floating([plate, solid('off', 2, 4, square(50, 10))])).toEqual(['off']);
  expect(floating([plate, solid('some', 2, 4, square(0, 10), square(50, 10))])).toEqual(['part of some']);
});

test('held through others, whatever their order', () => {
  const stack = [solid('hung', 6, 8, square(30, 4)), solid('beam', 8, 10, square(15, 40)), solid('post', 0, 8, square(0, 4))];
  expect(floating(stack)).toEqual([]);
  expect(floating(stack.slice(0, 2).concat(solid('far', 0, 8, square(-40, 4))))).toEqual(['hung', 'beam']);
});

test('a cutter can take the support away', () => {
  const parts = [solid('base', 0, 2, square(0, 20)), solid('top', 2, 4, square(0, 6))];
  expect(floating(parts, [solid('hole', -1, 2, square(0, 4))])).toEqual([]);
  expect(floating(parts, [solid('hole', -1, 2, square(0, 10))])).toEqual(['top']);
});

test('nothing at all', () => expect(floating([])).toEqual([]));

test('cross-sections of a mesh', () => {
  // A square pyramid, 10 mm wide and 10 mm high.
  const positions = new Float32Array([-5, -5, 0, 5, -5, 0, 5, 5, 0, -5, 5, 0, 0, 0, 10]);
  const triangles = new Uint32Array([0, 2, 1, 0, 3, 2, 0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4]);
  const slabs = meshSlabs({ positions, triangles }, 0, 10, 5)(0, 10);
  expect(slabs.map((s) => Math.round(piecesArea(s.pieces)))).toEqual([81, 49, 25, 9, 1]);
});
