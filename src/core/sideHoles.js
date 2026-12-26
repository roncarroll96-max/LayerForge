// Holes in sides and slopes: the same cutters as holes.js makes, turned to go straight into a face.
import { addGroupOf } from './document.js';
import { appState } from './appState.js';
import { formOf, gripOf, formScale, fullTurn, hasLine, isCutter, matMulVec, revolveOf, solidHit, solidSpan, sweepOf, threadOf, turnAngles } from './geometry.js';
import { holeName, holeParts, holeProblem } from './holes.js';
import { isShown, layerById } from './layers.js';
import { connected, solidBoxes } from './touching.js';
import { middleOf } from './transform3d.js';
import { rootOf } from './together.js';

const round = (v) => Math.round(v * 1000) / 1000;
const PAST = 0.1; // mm a hole starts outside the face and ends past the far side, so no skin is left
const sub = (a, b) => a.map((v, i) => v - b[i]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
const back = (R, v) => [0, 1, 2].map((c) => R[0][c] * v[0] + R[1][c] * v[1] + R[2][c] * v[2]);

// Round sides are shown and exported as many small flats. Here is the true surface at a point near
// one: { point, normal, level } (design coordinates), or null for what isn't round. level: the same
// place halfway up the object. curve: { r (less than 0: hollow), axis } when it goes round in a circle
// with straight sides, so text can follow it.
export function roundSurface(point, normal) {
  for (const s of [...appState.doc.shapes].reverse()) {
    if (s.type !== 'ellipse' || !isShown(s) || hasLine(s) || revolveOf(s) || threadOf(s)) continue;
    const sw = sweepOf(s);
    if (sw && (sw.profile !== 'square' || Math.abs(s.width - s.height) > 1e-3)) continue;
    const R = fullTurn(s), mid = middleOf(s), p = back(R, sub(point, mid)), n = back(R, normal).map((v) => (isCutter(s) ? -v : v));
    const grip = gripOf(s)?.depth || 0, t = s.thickness, u = p[2] / t + 0.5, form = formOf(s);
    if (u < -0.01 || u > 1.01) continue;
    for (const side of sw ? [1, -1] : [1]) {
      const a = (s.width + (sw ? side * sw.width : 0)) / 2, b = (s.height + (sw ? side * sw.width : 0)) / 2;
      const f2 = (v) => (form ? formScale(form, v) ** 2 : 1);
      const rho = Math.hypot(p[0] / a, p[1] / b), f = Math.sqrt(f2(u));
      if (Math.abs(rho - f) * Math.min(a, b) > 0.3 + (rho < f ? grip : 0)) continue;
      const lo = Math.max(0, u - 1e-4), hi = Math.min(1, u + 1e-4);
      const g = unit([p[0] / (a * a), p[1] / (b * b), -(f2(hi) - f2(lo)) / (hi - lo) / 2 / t]).map((v) => v * side);
      if (dot(g, n) < (grip ? 0.3 : 0.96)) continue;
      // On a grip: from the bottom of its dents, where there is material all along.
      const k = rho > 0.01 ? (f - grip / Math.min(a, b)) / rho : 1;
      const place = (z, m) => matMulVec(R, [p[0] * m, p[1] * m, z]).map((v, i) => v + mid[i]);
      return {
        point: place(p[2], k), normal: matMulVec(R, g).map((v) => (isCutter(s) ? -v : v)),
        level: form ? null : place(0, k),
        grip,
        curve: !grip && Math.abs(s.width - s.height) < 1e-3 && (!form || form.kind === 'taper')
          ? { r: a * f * side * (isCutter(s) ? -1 : 1), axis: matMulVec(R, [0, 0, 1]) } : null,
      };
    }
  }
  return null;
}

// The objects a hole here would go through: the one just under the face and all that touch it.
// Returns { layerId, inside(point) } or null.
export function bodyAt(point, normal) {
  const under = point.map((v, i) => v - normal[i] * 0.1);
  const holds = (s, p, tol) => { const [lo, hi] = solidSpan(s); return p[2] > lo - tol && p[2] < hi + tol && solidHit(s, [p[0], p[1]], tol); };
  const body = connected(solidBoxes(), ({ s }) => holds(s, under, 0.05));
  if (!body.length) return null;
  const own = body.filter(({ s }) => holds(s, under, 0.05)).at(-1).s;
  return { layerId: own.layerId, host: rootOf(own).id, inside: (p) => body.some(({ s }) => holds(s, p, 0.1)) };
}

// The turn that points a hole's axis along the normal, with its own Y as far up as can be.
export function turnInto(n) {
  const flat = Math.hypot(n[0], n[1]);
  const u = flat < 1e-6 ? [1, 0, 0] : [-n[1] / flat, n[0] / flat, 0];
  const v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  return [0, 1, 2].map((k) => [u[k], v[k], n[k]]);
}

// The cutters of a hole (see holeParts) turned to go into a face: z is where each one's lowest point is.
export function turnedParts(kind, h, { point, normal, deep, over }) {
  const m = turnInto(normal), { spin, x, y } = turnAngles(m);
  return holeParts(kind, h, { x: 0, y: 0, z: 0, down: true, deep, over }).map(({ z, thickness, ...p }) => {
    const c = matMulVec(m, [0, 0, z + thickness / 2]).map((v, i) => v + point[i]);
    const s = { ...p, x: c[0], y: c[1], z: 0, thickness: round(thickness), rotation: spin, tilt: { x, y } };
    return { ...s, x: round(c[0]), y: round(c[1]), z: c[2] - middleOf(s)[2] };
  });
}

// Cuts it, as one undo step. room: mm of material behind the face at the middle; far: the most of it
// anywhere under the hole; over: how far the material around the middle stands above it.
export function placeSideHole(kind, size, h, { point, normal, room, far = room, over = 0, layerId, host }) {
  const problem = holeProblem(kind, h, room);
  if (problem) return { ok: false, text: problem };
  const through = h.depth === null || h.depth >= room - 1e-6;
  const deep = through ? far + PAST : h.depth;
  const own = layerById(layerId), L = own && !own.inlay ? own : appState.doc.layers[0];
  const name = holeName(kind, size);
  addGroupOf(name, turnedParts(kind, h, { point, normal, deep, over: over + PAST }).map((p) => ({
    ...p, z: undefined, ownThickness: p.thickness, layerId: L.id, lift: round(p.z - L.base), ...(host ? { on: host } : {}),
  })));
  return { ok: true, text: `${name} straight into the face: ${through ? 'all the way through' : `${round(deep)} mm deep`} · Ctrl+Z undoes it` };
}
