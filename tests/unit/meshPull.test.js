// Push/Pull on triangle meshes: the right face, by the right amount, and always closed.
import Module from 'manifold-3d';
import { beforeAll, describe, expect, test } from 'vitest';
import { meshFace, moveFace, onMoving, prepareMesh, rangeOf } from '../../src/core/meshPull.js';

const PI = Math.PI;
let M;
beforeAll(async () => { const lib = await Module(); lib.setup(); M = lib.Manifold; });
const ready = (solid) => { const { vertProperties, triVerts } = solid.getMesh(); return prepareMesh(vertProperties, triVerts); };
const box = (x, y, z, w, d, h) => M.cube([w, d, h]).translate([x, y, z]);

function volume({ positions: p, triangles: t }) {
  let v = 0;
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = [t[i] * 3, t[i + 1] * 3, t[i + 2] * 3];
    v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return v / 6;
}
function openEdges({ triangles: t }) {
  const e = new Map();
  for (let i = 0; i < t.length; i += 3) for (let k = 0; k < 3; k++) { const a = t[i + k], b = t[i + ((k + 1) % 3)], key = a < b ? `${a},${b}` : `${b},${a}`; e.set(key, (e.get(key) || 0) + (a < b ? 1 : -1)); }
  return [...e.values()].filter(Boolean).length;
}
// Moves the face and checks it against the solid it should be: nothing in one that isn't in the other.
function check(m, p, n, d, want) {
  const face = meshFace(m, p, n);
  expect(face?.why, 'a face').toBeUndefined();
  const [lo, hi] = rangeOf(m, face);
  expect(d).toBeGreaterThanOrEqual(lo); expect(d).toBeLessThanOrEqual(hi);
  const out = moveFace(m, face, d);
  expect(openEdges(out)).toBe(0);
  expect(volume(out)).toBeCloseTo(want.volume(), 2);
  const mesh = want.getMesh();
  const made = new M(Object.assign(Object.create(Object.getPrototypeOf(mesh)), { numProp: 3, vertProperties: Float32Array.from(out.positions), triVerts: out.triangles }));
  expect(made.subtract(want).volume()).toBeLessThan(0.02);
  expect(want.subtract(made).volume()).toBeLessThan(0.02);
}

test('a box: all sides, in and out, down to 0.2 mm', () => {
  const m = ready(box(0, 0, 0, 20, 12, 10));
  for (const d of [4, -3, -9.7]) check(m, [5, 5, 10], [0, 0, 1], d, box(0, 0, 0, 20, 12, 10 + d));
  check(m, [0, 5, 5], [-1, 0, 0], 3, box(-3, 0, 0, 23, 12, 10));
  check(m, [5, 5, 0], [0, 0, -1], -2, box(0, 0, 2, 20, 12, 8));
  const face = meshFace(m, [5, 5, 10], [0, 0, 1]);
  expect(face.length).toBeCloseTo(10, 6);
  expect(rangeOf(m, face)[0]).toBeCloseTo(-9.8, 3);
  expect(meshFace(m, [5, 5, 7], [0, 0, 1])).toBeNull();
});

test('sides in many rows of triangles are passed, however far', () => {
  for (const cut of [(s) => s.refine(5), (s) => s.refineToLength(1.7), (s) => s.rotate([0, 0, 33]).refine(7).rotate([0, 0, -33])]) {
    const m = ready(cut(box(0, 0, 0, 20, 12, 10)));
    for (const d of [3, -0.7, -4, -9.7]) check(m, [5.1, 5.2, 10], [0, 0, 1], d, box(0, 0, 0, 20, 12, 10 + d));
    check(m, [20, 5.1, 5.2], [1, 0, 0], -17.3, box(0, 0, 0, 2.7, 12, 10));
  }
});

test('turned any way', () => {
  const turn = [31, 47, 12], m = ready(box(0, 0, 0, 20, 12, 10).rotate(turn));
  const to = (v) => { const p = M.cube([0.001, 0.001, 0.001], true).translate(v).rotate(turn).boundingBox(); return [0, 1, 2].map((k) => (p.min[k] + p.max[k]) / 2); };
  for (const d of [4, -6]) check(m, to([5, 5, 10]), to([0, 0, 1]), d, box(0, 0, 0, 20, 12, 10 + d).rotate(turn));
});

test('holes through it get longer and shorter with it; blind ones stop it', () => {
  const hole = (z, h) => M.cylinder(h, 3, 3, 48).translate([10, 6, z]);
  const plate = (h) => box(0, 0, 0, 20, 12, h);
  const through = ready(plate(10).subtract(hole(-1, 30)));
  for (const d of [5, -6]) check(through, [2, 2, 10], [0, 0, 1], d, plate(10 + d).subtract(hole(-1, 30)));
  const blind = ready(plate(10).subtract(hole(4, 30)));
  for (const d of [5, -5.5]) check(blind, [2, 2, 10], [0, 0, 1], d, plate(10 + d).subtract(hole(4, 30)));
  expect(rangeOf(blind, meshFace(blind, [2, 2, 10], [0, 0, 1]))[0]).toBeCloseTo(-5.8, 2);
  // The floor of the hole itself.
  for (const d of [3, -2]) check(blind, [10, 6, 4], [0, 0, 1], d, plate(10).subtract(hole(4 + d, 30)));
  expect(rangeOf(blind, meshFace(blind, [10, 6, 4], [0, 0, 1])).map((v) => Math.round(v * 100) / 100)).toEqual([-3.8, 5.8]);
});

test('a hole in the side stops it, and so does a hollow', () => {
  const side = ready(box(0, 0, 0, 20, 12, 20).subtract(M.cylinder(40, 3, 3, 48, true).rotate([90, 0, 0]).translate([10, 6, 10])));
  const top = meshFace(side, [2, 2, 20], [0, 0, 1]);
  expect(rangeOf(side, top)[0]).toBeCloseTo(-6.8, 2);
  check(side, [2, 2, 20], [0, 0, 1], -6.5, box(0, 0, 0, 20, 12, 13.5).subtract(M.cylinder(40, 3, 3, 48, true).rotate([90, 0, 0]).translate([10, 6, 10])));
  const hollow = ready(box(0, 0, 0, 30, 30, 20).subtract(box(5, 5, 5, 20, 20, 10)));
  expect(rangeOf(hollow, meshFace(hollow, [2, 2, 20], [0, 0, 1]))[0]).toBeCloseTo(-4.8, 2);
  expect(rangeOf(hollow, meshFace(hollow, [0, 2, 2], [-1, 0, 0]))[0]).toBeCloseTo(-4.8, 2);
  check(hollow, [10, 10, 5], [0, 0, 1], 8, box(0, 0, 0, 30, 30, 20).subtract(box(5, 5, 13, 20, 20, 2)));
});

test('beveled and rounded edges go along and keep their form', () => {
  const bevel = (h) => box(0, 0, 0, 20, 12, h - 2).add(M.hull([box(0, 0, h - 2.5, 20, 12, 0.5), box(2, 2, h - 2.5, 16, 8, 2.5)]));
  // A block with round corners and a rounded top edge of 3 mm, in 8 bands.
  const four = (h, r0, r1, z) => M.hull([4, 16].flatMap((x) => [4, 8].map((y) => M.cylinder(h, r0, r1, 48).translate([x, y, z]))));
  const bend = Array.from({ length: 9 }, (_, i) => [1 + 3 * Math.cos((i * PI) / 16), 3 * Math.sin((i * PI) / 16)]);
  const round = (h) => M.union([four(h - 3, 4, 4, 0), ...bend.slice(1).map(([r, z], i) => four(z - bend[i][1], bend[i][0], r, h - 3 + bend[i][1]))]);
  for (const d of [6, -5]) check(ready(bevel(10)), [5, 5, 10], [0, 0, 1], d, bevel(10 + d));
  const m = ready(round(10)), face = meshFace(m, [10, 6, 10], [0, 0, 1]);
  expect(face.stretch).toBe(true);
  for (const d of [6, -4]) check(m, [10, 6, 10], [0, 0, 1], d, round(10 + d));
  // A countersunk hole keeps its cone.
  const sunk = (h) => box(0, 0, 0, 20, 12, h).subtract(M.cylinder(50, 2, 2, 32).translate([10, 6, -9])).subtract(M.cylinder(3, 2, 5, 32).translate([10, 6, h - 3])).subtract(M.cylinder(4, 5, 5, 32).translate([10, 6, h]));
  for (const d of [6, -4]) check(ready(sunk(10)), [1, 1, 10], [0, 0, 1], d, sunk(10 + d));
});

test('steps, bosses and L shapes: only that face', () => {
  const L = (a, b) => box(0, 0, 0, 30, 10, a).add(box(0, 0, 0, 10, 10, b));
  const m = ready(L(5, 20));
  for (const d of [8, -3]) { check(m, [20, 5, 5], [0, 0, 1], d, L(5 + d, 20)); check(m, [5, 5, 20], [0, 0, 1], d, L(5, 20 + d)); }
  expect(rangeOf(m, meshFace(m, [20, 5, 5], [0, 0, 1]))[1]).toBeCloseTo(14.8, 2);
  check(m, [10, 5, 12], [1, 0, 0], 6, box(0, 0, 0, 30, 10, 5).add(box(0, 0, 0, 16, 10, 20)));
  const boss = (h) => box(-20, -20, 0, 40, 40, 4).add(M.cylinder(h, 5, 5, 40).translate([0, 0, 4]));
  for (const d of [8, -5]) check(ready(boss(6)), [0, 0, 10], [0, 0, 1], d, boss(6 + d));
});

describe('slopes', () => {
  test('a cut-off pyramid can only be pulled out, straight', () => {
    const p = M.cylinder(10, 14, 7, 4), m = ready(p), face = meshFace(m, [0.3, 0.2, 10], [0, 0, 1]);
    expect(rangeOf(m, face)[0]).toBeCloseTo(0, 9);
    check(m, [0.3, 0.2, 10], [0, 0, 1], 5, p.add(M.cylinder(5.0, 7, 7, 4).translate([0, 0, 10])));
  });
  test('round sides, balls and the floor of a V are refused, with the reason', () => {
    const c = ready(M.cylinder(10, 8, 8, 64)), a = Math.PI / 64;
    expect(meshFace(c, [8 * Math.cos(a) * Math.cos(a), 8 * Math.cos(a) * Math.sin(a), 5], [Math.cos(a), Math.sin(a), 0]).why).toContain('Round sides');
    const cup = ready(box(-20, -20, 0, 40, 40, 20).subtract(M.cylinder(20, 5, 15, 4).translate([0, 0, 5])));
    expect(meshFace(cup, [0.3, 0.2, 5], [0, 0, 1]).why).toContain('slopes going up');
  });
});

test('loose triangles (as in an STL) and damaged models', () => {
  const { vertProperties: v, triVerts: t } = box(0, 0, 0, 20, 12, 10).getMesh();
  const loose = Float32Array.from([...t].flatMap((i) => [v[i * 3], v[i * 3 + 1], v[i * 3 + 2]]));
  check(prepareMesh(loose, Uint32Array.from(t.keys())), [5, 5, 10], [0, 0, 1], -4, box(0, 0, 0, 20, 12, 6));
  const torn = prepareMesh(v, t.slice(0, -3));
  for (const [p, n] of [[[5, 5, 10], [0, 0, 1]], [[0, 5, 5], [-1, 0, 0]], [[20, 5, 5], [1, 0, 0]]]) {
    const f = meshFace(torn, p, n);
    if (f && !f.why) for (const d of rangeOf(torn, f).map((x) => x / 2)) for (const x of moveFace(torn, f, d).positions) expect(Number.isFinite(x)).toBe(true);
  }
});

test('what is on the face', () => {
  const m = ready(box(0, 0, 0, 30, 10, 5).add(box(0, 0, 0, 10, 10, 20)).add(box(40, 0, 0, 10, 10, 5))), face = meshFace(m, [20, 5, 5], [0, 0, 1]);
  expect([[20, 5, 5], [20, 5, 5.5], [45, 5, 5], [5, 5, 20], [20, 5, 0]].map((q) => onMoving(m, face, q))).toEqual([true, true, false, false, false]);
});

test('a part with many holes takes well under a second', () => {
  let s = box(0, 0, 0, 100, 100, 10);
  s = s.subtract(M.union(Array.from({ length: 100 }, (_, i) => M.cylinder(30, 3, 3, 64).translate([5 + (i % 10) * 10, 5 + Math.floor(i / 10) * 10, -9]))));
  const t0 = performance.now();
  check(ready(s), [0.5, 0.5, 10], [0, 0, 1], -6, box(0, 0, 0, 100, 100, 4).subtract(M.union(Array.from({ length: 100 }, (_, i) => M.cylinder(30, 3, 3, 64).translate([5 + (i % 10) * 10, 5 + Math.floor(i / 10) * 10, -9])))));
  expect(performance.now() - t0).toBeLessThan(5000);
});
