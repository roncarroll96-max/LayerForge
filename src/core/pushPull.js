// Push/Pull: moves one flat or round face of an object in or out, and the rest of it stays where it
// is. What changes is the shape's own size, thickness or points, so it can still be edited as before.
// (Of an imported model, its triangles: see meshPull.js.)
//
// Worked out in the shape's own coordinates: around its middle, before its spin and tilt.
import { appState } from './appState.js';
import { changeDoc } from './document.js';
import {
  fullTurn, matMulVec, tiltOf, formOf, formScale, isCutter, isClosed, revolveOf, sweepOf, lineReach, localOutline, localPieces, hasPieces,
  pointInPolygon, distanceToPolyline, pathPatchFromLocalNodes, regionFromWorldPieces, solidHit, solidSpan,
} from './geometry.js';
import { localContours } from './pathNodes.js';
import { isLocked, isShown, layerById } from './layers.js';
import { meshFace, moveFace, onMoving, prepareMesh, rangeOf } from './meshPull.js';
import { getMesh } from './meshStore.js';
import { meshShapeFromTriangles } from '../io/meshShapes.js';
import { capture } from './together.js';
import { middleOf } from './transform3d.js';

const MIN = 0.2; // mm: nothing gets thinner than this
const round = (v) => Math.round(v * 1000) / 1000;
const turnBack = (R, v) => [0, 1, 2].map((c) => R[0][c] * v[0] + R[1][c] * v[1] + R[2][c] * v[2]);

// The face at a point of the finished model, normal pointing out of the material (both in design
// coordinates): { id, name, cutter, kind, label, size, per } or { why } or null when nothing is there.
// size: what the panel can show and set (null: only "move by"); per: how much it grows per mm.
export function faceAt(point, normal) {
  const list = appState.doc.shapes.filter((s) => isShown(s) && !isLocked(s));
  const near = (s) => { const [lo, hi] = solidSpan(s); return point[2] > lo - 0.1 && point[2] < hi + 0.1 && solidHit(s, [point[0], point[1]], 0.15); };
  // What is selected comes first, then what is higher in the stack.
  const order = [...list].reverse().sort((a, b) => appState.selection.includes(b.id) - appState.selection.includes(a.id));
  let why = null;
  for (const s of order) {
    if (!near(s)) continue;
    const cutter = isCutter(s);
    const found = s.type === 'mesh' ? modelFace(s, point, normal)
      : ownFace(s, point, cutter ? normal.map((v) => -v) : normal);
    if (found && !found.why) return describe({ id: s.id, cutter, ...found }, s);
    if (found?.why && !cutter) why ??= found.why;
  }
  return why ? { why } : list.some(near) ? { why: 'This face can\'t be pushed or pulled: slopes, balls and rounded edges have no size of their own' } : null;
}

// An imported model's triangles in mm around its middle, before its spin. The last few are kept.
const ready = new Map();
const scaleOf = (s) => { const { w, h, d } = s.params.natural; return [s.width / w, s.height / h, s.thickness / d]; };
function meshOf(s) {
  const key = [s.params.meshId, s.width, s.height, s.thickness].join('|');
  let m = ready.get(key);
  if (!m) {
    const mesh = getMesh(s.params.meshId), k = scaleOf(s);
    if (!mesh) return null;
    m = prepareMesh(Float64Array.from(mesh.positions, (v, i) => v * k[i % 3] - (i % 3 === 2 ? s.thickness / 2 : 0)), mesh.triangles);
    if (ready.size >= 4) ready.delete(ready.keys().next().value);
    ready.set(key, m);
  }
  return m;
}
function modelFace(s, point, normal) {
  const m = meshOf(s), R = fullTurn(s), mid = middleOf(s);
  const face = m && meshFace(m, turnBack(R, point.map((v, i) => v - mid[i])), turnBack(R, normal));
  return !face || face.why ? face : { kind: 'mesh', mesh: m, face, point, normal, outOnly: !face.stretch };
}

function ownFace(s, point, normal) {
  if (revolveOf(s)) return { why: 'Revolved shapes take their form from their profile: change that instead' };
  const R = fullTurn(s), mid = middleOf(s);
  const p = turnBack(R, point.map((v, i) => v - mid[i])), n = turnBack(R, normal);
  const t = s.thickness, tol = 0.03, form = formOf(s), sw = sweepOf(s);

  if (Math.abs(n[2]) > 0.9999) {
    const up = n[2] > 0;
    if (Math.abs(p[2] - (up ? t : -t) / 2) > tol) return null;
    const f = form ? formScale(form, up ? 1 : 0) : 1;
    if (f < 1e-3) return null;
    const at = [p[0] / f, p[1] / f], reach = (sw ? sw.width / 2 : lineReach(s)) + 0.1;
    const inside = !sw && isClosed(s) && (hasPieces(s) ? localPieces(s).some((pc) => pointInPolygon(at, pc.outer)) : pointInPolygon(at, localOutline(s)));
    if (!inside && !solidHit({ ...s, tilt: undefined, form: undefined, x: 0, y: 0, rotation: 0 }, at, reach)) return null;
    return { kind: up ? 'top' : 'bottom' };
  }
  if (Math.abs(n[2]) > 1e-3) return null;
  if (sw) {
    // A tube: its wall gets thicker, outwards or inwards.
    if (s.type !== 'ellipse' || sw.profile !== 'square' || Math.abs(s.width - s.height) > 1e-3) return { why: 'Swept shapes have no flat sides: change the bar\'s width instead' };
    const r = Math.hypot(p[0], p[1]), out = p[0] * n[0] + p[1] * n[1] > 0;
    return Math.abs(r - (s.width + (out ? sw.width : -sw.width)) / 2) < 0.1 + s.width * 0.005 ? { kind: out ? 'wallOut' : 'wallIn' } : null;
  }
  if (form) return null;
  if (!isClosed(s)) return { why: 'Lines have no sides to pull: change their width instead' };
  const reach = lineReach(s);
  if (s.type === 'rect') {
    const k = Math.abs(n[0]) > 0.9999 ? 0 : Math.abs(n[1]) > 0.9999 ? 1 : -1;
    if (k < 0) return { why: 'Rounded corners can\'t be pulled: use a flat side' };
    const sign = Math.sign(n[k]), half = (k ? s.height : s.width) / 2;
    return Math.abs(p[k] * sign - half - reach) < tol ? { kind: k ? 'depth' : 'width', sign } : null;
  }
  if (s.type === 'ellipse' || s.type === 'polygon' || s.type === 'star') {
    if (distanceToPolyline([p[0], p[1]], localOutline(s), true) > reach + 0.1 + s.width * 0.005) return null;
    const h = p[0] * n[0] + p[1] * n[1] - reach;
    return h > 0.05 ? { kind: 'grow', from: s.type === 'ellipse' && Math.abs(s.width - s.height) < 1e-3 ? s.width / 2 : h } : null;
  }
  if (s.type === 'text') return { why: 'Letters can\'t be pulled sideways: convert the text to a shape first' };
  let curved = false;
  for (const [c, nodes] of contoursOf(s).entries()) {
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i], b = nodes[(i + 1) % nodes.length];
      const d = [b.p[0] - a.p[0], b.p[1] - a.p[1]], len = Math.hypot(...d);
      if (len < 1e-6) continue;
      if (a.o || b.i) { curved = true; continue; }
      const off = (p[0] - a.p[0]) * n[0] + (p[1] - a.p[1]) * n[1] - reach;
      const along = ((p[0] - a.p[0]) * d[0] + (p[1] - a.p[1]) * d[1]) / len;
      if (Math.abs((d[0] * n[0] + d[1] * n[1]) / len) > 1e-3 || Math.abs(off) > tol || along < -tol - reach || along > len + tol + reach) continue;
      if (len < 1) { curved = true; continue; }
      return { kind: 'edge', contour: c, index: i, normal: [n[0], n[1]] };
    }
  }
  return curved ? { why: 'Curved sides can\'t be pulled: use a flat side, or edit the points in 2D' } : null;
}

const LABELS = { top: 'Thickness', bottom: 'Thickness', width: 'Width', depth: 'Depth', grow: 'Diameter', wallOut: 'Wall width', wallIn: 'Wall width', mesh: 'Length' };
function describe(face, s) {
  const size = { top: s.thickness, bottom: s.thickness, width: s.width, depth: s.height, wallOut: s.sweep?.width, wallIn: s.sweep?.width, mesh: face.face?.length }[face.kind]
    ?? (face.kind === 'grow' && s.type === 'ellipse' && Math.abs(s.width - s.height) < 1e-3 ? s.width : null);
  return {
    ...face, name: s.name, label: size === null ? null : LABELS[face.kind], size, per: (face.kind === 'grow' ? 2 : 1) * (face.cutter ? -1 : 1),
    start: { ...s }, base: layerById(s.layerId)?.base || 0,
    before: capture(),
    lifts: new Map(appState.doc.shapes.map((o) => [o.id, o.lift || 0])),
  };
}

// The same face again after a change, to go on from there.
export function sameFace(face) {
  const s = appState.doc.shapes.find((o) => o.id === face.id);
  if (!s) return null;
  if (face.kind === 'mesh') {
    const found = s.type === 'mesh' ? modelFace(s, face.point, face.normal) : null;
    return found && !found.why ? describe({ id: s.id, cutter: false, ...found }, s) : null;
  }
  const { start: _s, base: _b, before: _f, lifts: _o, name: _n, label: _l, size: _z, per: _p, ...keep } = face;
  const from = face.kind === 'grow' ? { from: (face.from * s.width) / face.start.width } : {};
  return describe({ ...keep, ...from }, s);
}

// The middle of a flat side, halfway up (design coordinates), or null for other faces.
export function sideMiddle(face) {
  const s = face.start;
  let at = null;
  if (face.kind === 'width' || face.kind === 'depth') at = face.kind === 'width' ? [(face.sign * s.width) / 2, 0] : [0, (face.sign * s.height) / 2];
  if (face.kind === 'edge') {
    const nodes = contoursOf(s)[face.contour], a = nodes[face.index].p, b = nodes[(face.index + 1) % nodes.length].p;
    at = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  }
  if (!at) return null;
  const mid = middleOf(s);
  return matMulVec(fullTurn(s), [...at, 0]).map((v, i) => v + mid[i]);
}

// Moves the face `by` mm out of the material (less than 0: into it), from where it was when the
// face was found, so a drag can call this over and over. Returns how far it really went. ask: true only
// asks how far that would be (moving a face of a big imported model takes a moment).
export function pushPull(face, by, { ask = false } = {}) {
  const s0 = face.start;
  // A cutter's face looks the other way: pulling it out makes the hole smaller.
  let d = face.cutter ? -by : by;
  const patch = {}, shift = [0, 0, 0];
  let index = face.index, pulled = null;
  if (face.kind === 'mesh') {
    const R = fullTurn(s0), mid = middleOf(s0), { mesh: m, face: f } = face, [least, most] = rangeOf(m, f), nz = face.normal[2];
    d = Math.min(most, Math.max(least, d));
    if (d > 0 && nz < -1e-6 && !appState.doc.faceDown) {
      // Not through the plate.
      for (const t of f.moving) for (let k = 0; k < 3; k++) {
        const v = m.T[t * 3 + k] * 3, z = mid[2] + R[2][0] * m.P[v] + R[2][1] * m.P[v + 1] + R[2][2] * m.P[v + 2];
        d = Math.min(d, Math.max(0, z / -nz));
      }
    }
    if (ask || Math.abs(d) < 1e-6) return d;
    const k = scaleOf(s0), out = moveFace(m, f, d);
    const made = meshShapeFromTriangles(out.positions.map((v, i) => v / k[i % 3]), out.triangles, { name: s0.name, colorId: s0.colorId });
    if (!made) return 0;
    const at = [made.x * k[0], made.y * k[1], (made.z + made.thickness / 2) * k[2]];
    shift.splice(0, 3, ...at);
    Object.assign(patch, { width: made.width * k[0], height: made.height * k[1], thickness: made.thickness * k[2], params: { ...s0.params, ...made.params } });
    patch.ownThickness = patch.thickness;
    face.next = face.point.map((v, i) => v + face.normal[i] * d);
    // For the holes and text on it: those on this face go along, the rest stay (together.js).
    pulled = { by: f.n.map((v) => v * d), n: f.n, on: (q) => onMoving(m, f, q) };
  } else if (face.kind === 'top' || face.kind === 'bottom') {
    d = Math.max(d, MIN - s0.thickness);
    // Never through the plate. (Face-down, the underside is the one that is free.)
    if (face.kind === 'bottom' && !appState.doc.faceDown && !face.cutter && !tiltOf(s0)) d = Math.min(d, s0.z);
    patch.ownThickness = patch.thickness = round(s0.thickness + d);
    shift[2] = (face.kind === 'top' ? d : -d) / 2;
  } else if (face.kind === 'width' || face.kind === 'depth') {
    const key = face.kind === 'width' ? 'width' : 'height';
    d = Math.max(d, MIN - s0[key]);
    patch[key] = s0[key] + d;
    shift[face.kind === 'width' ? 0 : 1] = (face.sign * d) / 2;
  } else if (face.kind === 'grow') {
    const least = MIN / Math.min(s0.width, s0.height);
    d = Math.max(d, face.from * (least - 1));
    const f = (face.from + d) / face.from;
    patch.width = s0.width * f; patch.height = s0.height * f;
  } else if (face.kind === 'wallOut' || face.kind === 'wallIn') {
    d = Math.max(d, MIN - s0.sweep.width);
    // Inwards, a hole stays in the middle.
    if (face.kind === 'wallIn') d = Math.min(d, (s0.width - s0.sweep.width) / 2 - MIN);
    patch.sweep = { ...s0.sweep, width: round(s0.sweep.width + d) };
    patch.width = patch.height = s0.width + (face.kind === 'wallOut' ? d : -d);
  } else {
    const moved = moveEdge(s0, face, d);
    d = moved.d; index = moved.index;
    Object.assign(patch, moved.patch);
    shift[0] = moved.shift[0]; shift[1] = moved.shift[1];
  }

  const R = fullTurn(s0), mid = middleOf(s0), by3 = matMulVec(R, shift), to = mid.map((v, i) => v + by3[i]);
  changeDoc((doc) => {
    const s = doc.shapes.find((o) => o.id === face.id);
    if (!s) return;
    Object.assign(s, { x: s0.x, y: s0.y, z: s0.z, thickness: s0.thickness, width: s0.width, height: s0.height, params: s0.params }, patch);
    const now = middleOf(s);
    s.x = round(s.x + to[0] - now[0]); s.y = round(s.y + to[1] - now[1]);
    s.width = round(s.width); s.height = round(s.height);
    s.lift = round(s.z + to[2] - now[2] - face.base);
    if (pulled) s.pulled = pulled;
    if (!doc.faceDown || face.cutter) return;
    // Nothing can start below 0, so the whole design moves up instead: its top is on the plate.
    const up = Math.max(0, -(s.lift + face.base));
    for (const o of doc.shapes) o.lift = round((o === s ? s.lift : face.lifts.get(o.id) ?? o.lift ?? 0) + up);
  }, { before: face.before });
  if (face.kind !== 'mesh') face.next = index;
  return face.cutter ? -d : d;
}

// ---------- one straight side of a drawn outline ----------
// All outlines as nodes in mm around the shape's middle: { p, i, o } (see geometry.js: path).
function contoursOf(s) {
  if (s.type === 'path') return localContours(s);
  return localPieces(s).flatMap((pc) => [pc.outer, ...pc.holes]).map((r) => r.map((p) => ({ p, i: null, o: null })));
}

function moveEdge(s, face, by) {
  const contours = contoursOf(s), nodes = contours[face.contour], n = face.normal, count = nodes.length;
  const i = face.index, j = (i + 1) % count, a = nodes[i], b = nodes[j];
  const len = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]), dir = [(b.p[0] - a.p[0]) / len, (b.p[1] - a.p[1]) / len];
  // Each end slides along the side next to it, so that keeps its direction. Where that one runs on
  // in the same line, the corner stays and a new one is pulled out of it.
  const end = (node, next, straight) => {
    const u = [node.p[0] - next.p[0], node.p[1] - next.p[1]], l = Math.hypot(...u), up = l ? (u[0] * n[0] + u[1] * n[1]) / l : 0;
    if (!straight) return { step: n, room: Infinity, keep: false };
    if (Math.abs(up) < 0.2) return { step: n, room: Infinity, keep: true };
    return { step: [u[0] / l / up, u[1] / l / up], room: Math.max(0, l * Math.abs(up) - MIN), up: Math.sign(up), keep: false };
  };
  const before = nodes[(i + count - 1) % count], after = nodes[(j + 1) % count];
  const ea = end(a, before, !before.o && !a.i), eb = end(b, after, !after.i && !b.o);
  let lo = -Infinity, hi = Infinity;
  for (const e of [ea, eb]) { if (e.up > 0) lo = Math.max(lo, -e.room); if (e.up < 0) hi = Math.min(hi, e.room); }
  // The side itself mustn't shrink to nothing either.
  const grows = (eb.step[0] - ea.step[0]) * dir[0] + (eb.step[1] - ea.step[1]) * dir[1];
  const least = Math.max(0, len - MIN);
  if (grows > 1e-9) lo = Math.max(lo, -least / grows);
  if (grows < -1e-9) hi = Math.min(hi, least / -grows);
  const d = Math.min(hi, Math.max(lo, by));
  const at = (node, e) => {
    const m = [e.step[0] * d, e.step[1] * d], add = (p) => p && [p[0] + m[0], p[1] + m[1]];
    // A curve next to it keeps its bend at this end. (Handles are given as places, like the points.)
    return { ...node, p: add(node.p), i: add(node.i), o: add(node.o) };
  };
  const out = nodes.slice();
  let index = i;
  out[i] = at(a, ea); out[j] = at(b, eb);
  if (Math.abs(d) > 1e-6) {
    // From the back, so the places before it don't change.
    const extra = [];
    if (eb.keep) extra.push([j + 1, { p: b.p, i: null, o: null }]);
    if (ea.keep) extra.push([i, { p: a.p, i: null, o: null }]);
    for (const [k, node] of extra.sort((x, y) => y[0] - x[0])) { out.splice(k, 0, node); if (k <= i) index++; }
  }
  contours[face.contour] = out;
  const flat = { ...s, x: 0, y: 0, rotation: 0 };
  if (s.type === 'region') {
    let k = 0;
    const pieces = s.params.pieces.map((pc) => ({ outer: contours[k++].map((q) => q.p), holes: pc.holes.map(() => contours[k++].map((q) => q.p)) }));
    const r = regionFromWorldPieces(pieces);
    return { d, index, shift: [r.x, r.y], patch: { width: r.width, height: r.height, params: { ...s.params, ...r.params } } };
  }
  const r = pathPatchFromLocalNodes(flat, contours[0], 0, contours);
  const params = { ...s.params, nodes: r.nodes };
  if (r.more.length) params.more = r.more; else delete params.more;
  delete params.pts;
  return { d, index, shift: [r.x, r.y], patch: { width: r.width, height: r.height, params } };
}
