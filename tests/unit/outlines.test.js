import { describe, expect, test } from 'vitest';
import { hitTest, worldOutline } from '../../src/core/geometry.js';
import { growPieces, intersectPieces, mergePieces, piecesArea, shapePieces, subtractPieces } from '../../src/core/shapeOps.js';
import { shape } from './helpers.js';

const square = (x, y, size) => {
  const r = size / 2;
  return [{ outer: [[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r]], holes: [] }];
};

describe('combining areas', () => {
  test('union, difference, overlap', () => {
    const a = square(0, 0, 10), b = square(5, 0, 10);
    expect(piecesArea(mergePieces(a, b))).toBeCloseTo(150);
    expect(piecesArea(subtractPieces(a, b))).toBeCloseTo(50);
    expect(piecesArea(intersectPieces(a, b))).toBeCloseTo(50);
  });

  test('cutting out the middle leaves a hole', () => {
    const [ring] = subtractPieces(square(0, 0, 10), square(0, 0, 4));
    expect(ring.holes).toHaveLength(1);
    expect(piecesArea([ring])).toBeCloseTo(84);
  });

  test('grow and shrink', () => {
    expect(piecesArea(growPieces(square(0, 0, 10), 1, 'sharp'))).toBeCloseTo(144);
    expect(piecesArea(growPieces(square(0, 0, 10), -1, 'sharp'))).toBeCloseTo(64);
    expect(growPieces(square(0, 0, 10), -6)).toEqual([]);
  });
});

describe('what a shape prints', () => {
  test('fill, line only, and a guide', () => {
    const line = { width: 1, colorId: null, align: 'inside', join: 'sharp' };
    expect(piecesArea(shapePieces(shape('a')))).toBeCloseTo(400);
    expect(piecesArea(shapePieces(shape('a', { noFill: true, stroke: line })))).toBeCloseTo(400 - 18 * 18);
    expect(shapePieces(shape('a', { noFill: true }))).toEqual([]);
  });
});

// Outlines are remembered between uses, so every kind of change has to reach them.
describe('a changed shape gets a new outline', () => {
  const box = (s) => { const xs = worldOutline(s).map((p) => p[0]), ys = worldOutline(s).map((p) => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map((v) => Math.round(v * 100) / 100); };
  test('moved, resized, turned', () => {
    const s = shape('a');
    expect(box(s)).toEqual([-10, -10, 10, 10]);
    s.x = 5; expect(box(s)).toEqual([-5, -10, 15, 10]);
    s.width = 10; expect(box(s)).toEqual([0, -10, 10, 10]);
    s.rotation = 90; expect(box(s)).toEqual([-5, -5, 15, 5]);
  });

  test('its settings changed in place', () => {
    const s = shape('p', { type: 'polygon', params: { sides: 5 } });
    expect(worldOutline(s)).toHaveLength(5);
    s.params.sides = 8;
    expect(worldOutline(s)).toHaveLength(8);
  });

  test('its drawn outline replaced', () => {
    const half = (x) => [{ outer: [[x, -0.5], [0.5, -0.5], [0.5, 0.5], [x, 0.5]], holes: [] }];
    const s = shape('r', { type: 'region', params: { pieces: half(-0.5) } });
    expect(box(s)).toEqual([-10, -10, 10, 10]);
    s.params = { pieces: half(0) };
    expect(box(s)).toEqual([0, -10, 10, 10]);
  });

  test('clicks follow it', () => {
    const s = shape('a');
    expect(hitTest(s, [9, 9], 0)).toBeTruthy();
    s.x = 50;
    expect(hitTest(s, [9, 9], 0)).toBeFalsy();
    expect(hitTest(s, [55, 0], 0)).toBeTruthy();
  });
});
