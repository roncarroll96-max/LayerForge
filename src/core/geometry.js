// Shape geometry in millimetres. World Y points up (like a printer bed); rotation is in degrees,
// counter-clockwise. Every shape is centred on (x, y) and its local outline exactly fills
// width × height before rotation, so typed sizes always match what you see.

import { localNodes, localContours, flattenNodes, normalizeNodes } from './pathNodes.js';

export const DEG = Math.PI / 180;

// Shapes whose outline is stored as pieces (outer ring + holes): boolean results, text, and
// imported meshes (their outline seen from above), and paths with more than one outline.
export const multiPath = (shape) => shape.type === 'path' && !!shape.params.more?.length;
export const hasPieces = (shape) => shape.type === 'region' || shape.type === 'text' || shape.type === 'mesh' || multiPath(shape);

export function isClosed(shape) {
  return shape.type !== 'path' || !!shape.params.closed;
}

// ---------- fill and line ----------
// A closed shape is filled unless shape.noFill is set. It can also have a line along its outline:
// shape.stroke = { width, colorId (null: the shape's own color), align: 'center' | 'inside' |
// 'outside', join: 'sharp' | 'round' }. Unfilled with a line, it prints as a thin wall; with
// neither it is a guide, drawn dashed and never built. Open lines are their own line
// (params.strokeWidth) and imported models are always solid, so both ignore these settings.
export const DEFAULT_LINE = Object.freeze({ width: 1, colorId: null, align: 'center', join: 'sharp' });
const styleable = (s) => isClosed(s) && s.type !== 'mesh';
export const isFilled = (s) => isClosed(s) && !(styleable(s) && s.noFill);
export const hasLine = (s) => styleable(s) && s.stroke?.width > 0;
export const isGuide = (s) => styleable(s) && !isFilled(s) && !hasLine(s);
export const lineColorId = (s) => (hasLine(s) && s.stroke.colorId) || s.colorId;

// How far the printed line reaches past the shape's outline (open lines: half their width).
export function lineReach(s) {
  if (!isClosed(s)) return s.params.hairline ? 0 : (s.params.strokeWidth || 1) / 2;
  if (!hasLine(s)) return 0;
  const { width, align } = s.stroke;
  return align === 'inside' ? 0 : align === 'outside' ? width : width / 2;
}

// The fill, line and shell settings of `from`, copied onto `to` (for commands that remake a shape).
export function copyStyle(from, to) {
  if (styleable(from) && from.noFill) to.noFill = true; else delete to.noFill;
  if (hasLine(from)) to.stroke = { ...from.stroke }; else delete to.stroke;
  if (shellOf(from)) to.shell = { ...from.shell }; else delete to.shell;
  if (edgeOf(from)) to.edge = { ...from.edge }; else delete to.edge;
  if (formOf(from)) to.form = { ...from.form }; else delete to.form;
  if (threadOf(from)) to.thread = { ...from.thread }; else delete to.thread;
  if (isCutter(from)) to.cut = true; else delete to.cut;
  return to;
}

// ---------- shell (3D) ----------
// shape.shell = { wall (mm), open: 'top' | 'bottom' | 'none' } hollows the shape out in 3D like a
// CAD shell: walls of that thickness around the outline, a floor and/or a ceiling of the same
// thickness, and the open face left off ('none' leaves a closed, hollow inside). Parts narrower
// than two walls stay solid. Closed flat shapes only (not imported models).
export const canShell = (s) => isClosed(s) && s.type !== 'mesh';
export const shellOf = (s) => (canShell(s) && s.shell?.wall > 0 ? s.shell : null);
export const SHELL_OPEN = ['top', 'bottom', 'none'];

// The floor and ceiling heights of a shelled shape of thickness t, or null when the walls would
// fill it completely (then it stays solid).
export function shellLayers(shell, t) {
  const floor = shell.open === 'bottom' ? 0 : shell.wall;
  const ceiling = shell.open === 'top' ? 0 : shell.wall;
  return floor + ceiling < t - 1e-4 ? { floor, ceiling } : null;
}

// ---------- edges: fillet / chamfer (3D) ----------
// shape.edge = { kind: 'fillet' | 'chamfer', size (mm), where: 'top' | 'bottom' | 'both' } rounds
// or bevels the shape's outline where it meets its top and/or bottom face. Closed flat shapes only.
export const EDGE_KINDS = ['fillet', 'chamfer'];
export const EDGE_WHERE = ['top', 'bottom', 'both'];
export const EDGE_WHERE_TEXT = { top: 'top edges', bottom: 'bottom edges', both: 'top and bottom edges' };
export const canEdge = (s) => isClosed(s) && s.type !== 'mesh';
export const edgeOf = (s) => (canEdge(s) && s.edge?.size > 0 && EDGE_KINDS.includes(s.edge.kind) ? s.edge : null);

// The size used on a shape of thickness t: never more than the thickness (half of it for both).
export const edgeSize = (edge, t) => Math.min(edge.size, edge.where === 'both' ? t / 2 : t);
export const edgeClamped = (edge, t) => edgeSize(edge, t) < edge.size - 1e-6;

// How far the outline is pulled in at height z (0 = the shape's bottom, t = its top).
export function edgeInset(edge, t, z) {
  const r = edgeSize(edge, t);
  const at = (d) => {
    if (d >= r) return 0;
    if (edge.kind === 'chamfer') return r - d;
    const k = r - d;
    return r - Math.sqrt(Math.max(0, r * r - k * k));
  };
  return Math.max(edge.where === 'bottom' ? 0 : at(t - z), edge.where === 'top' ? 0 : at(z));
}

// ---------- 3D forms: cones, pyramids, spheres, domes ----------
// shape.form = { kind: 'taper', top } shrinks the outline evenly towards its centre as it rises,
// to `top` times its size at the top: 0 makes a cone or pyramid with a point, more than 1 a
// funnel that widens upward (a countersink, as a cutter). kind 'sphere'
// rounds it both ways (a ball, from a circle as tall as it is wide); 'dome' only at the top.
export const FORM_KINDS = ['taper', 'sphere', 'dome'];
export const canForm = (s) => isClosed(s) && s.type !== 'mesh';
export const formOf = (s) => (canForm(s) && FORM_KINDS.includes(s.form?.kind) ? s.form : null);

// How big the outline is at height u (0 = bottom, 1 = top), as a share of its full size.
export function formScale(form, u) {
  u = Math.min(1, Math.max(0, u));
  if (form.kind === 'taper') {
    const top = Math.min(10, Math.max(0, Number.isFinite(form.top) ? form.top : 0));
    return 1 + (top - 1) * u;
  }
  if (form.kind === 'dome') return Math.sqrt(Math.max(0, 1 - u * u));
  const k = 2 * u - 1;
  return Math.sqrt(Math.max(0, 1 - k * k));
}

// ---------- cutters (negative parts) ----------
// shape.cut = true: the shape prints nothing and removes its own volume from every shape it
// overlaps, whatever their color (holes, pockets, recesses, countersinks with a cone).
export const canCut = (s) => isClosed(s) && s.type !== 'mesh';
export const isCutter = (s) => !!s.cut && canCut(s);

// ---------- revolve ----------
// shape.revolve = { axis: 'left' | 'center' | 'right', angle (degrees) }: the shape is a side
// view (its width is the radius, its height the height) spun around a vertical axis through its
// left edge, middle or right edge. The object stands where the axis is; its height is the
// shape's thickness, the profile stretched to fit.
export const REVOLVE_AXES = ['left', 'center', 'right'];
export const canRevolve = (s) => isClosed(s) && s.type !== 'mesh';
export const revolveOf = (s) => (canRevolve(s) && s.revolve && REVOLVE_AXES.includes(s.revolve.axis) ? s.revolve : null);

// What the 3D build needs: the axis in the design (world mm), the start angle, and the profile as
// pieces in (radius mm, height 0..1). Parts on both sides of the axis are folded onto one side.
export function revolveData(s) {
  const rv = revolveOf(s);
  if (!rv) return null;
  const w = s.width, h = Math.max(s.height, 1e-6);
  const ax = rv.axis === 'left' ? -w / 2 : rv.axis === 'right' ? w / 2 : 0;
  const pieces = localPieces(s).map((pc) => {
    const map = (ring) => ring.map(([x, y]) => [x - ax, (y + h / 2) / h]);
    return { outer: map(pc.outer), holes: pc.holes.map(map) };
  });
  const rmax = Math.max(0, ...pieces.flatMap((pc) => pc.outer.map(([r]) => Math.abs(r))));
  const angle = Math.min(360, Math.max(1, Number(rv.angle) || 360));
  return { center: toWorld(s, [ax, 0]), start: s.rotation || 0, angle, pieces, rmax };
}

// ---------- grips ----------
// params.grip = { kind: 'ridges' | 'dents', count, depth } on a circle or oval: its outline waves in by
// `depth` that many times around (see grips.js). Its size is the outside.
export const gripOf = (s) => (s.type === 'ellipse' && s.params.grip?.count >= 3 && s.params.grip.depth > 0 ? s.params.grip : null);
function gripOutline(w, h, { kind, count, depth }) {
  const each = Math.min(32, Math.max(8, Math.ceil((Math.PI * Math.max(w, h)) / count / 0.6))), n = count * each, pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, wave = (1 - Math.cos((i / each) * Math.PI * 2)) / 2;
    const d = depth * (kind === 'dents' ? wave ** 0.6 : wave); // (dents are wider than what is between them)
    pts.push([(w / 2 - d) * Math.cos(a), (h / 2 - d) * Math.sin(a)]);
  }
  return pts;
}

// ---------- threads ----------
// shape.thread = { style, pitch, room, lead } winds a screw thread around a plain circle (see
// threads.js). It takes the place of a form, shell or rounded edge.
export const canThread = (s) => s.type === 'ellipse' && Math.abs(s.width - s.height) < 1e-3 && !s.noFill && !hasLine(s) && !revolveOf(s) && !sweepOf(s) && !gripOf(s);
export const threadOf = (s) => (s.thread?.pitch > 0 && canThread(s) ? s.thread : null);

// ---------- text on a face ----------
// shape.onFace = { style, r, slope, turn }: letters that sit on a face of something (see faceText.js),
// bent around it when it is round.
//   style  'raised', 'cut' (a cutter) or 'flush' (its own color, level with the face)
//   r      radius of the face at the middle of the text (0: flat; less than 0: inside a hollow)
//   slope  degrees the face leans back from the axis it goes around (a cone)
//   turn   degrees from the text's up to that axis
const FACE_LEVEL = { raised: (t) => 0.2 - t / 2, cut: (t) => t / 2 - 0.3, flush: (t) => t / 2 };
export const faceTextOf = (s) => (s.onFace && (s.type === 'text' || s.type === 'region') && !s.noFill && !hasLine(s) ? s.onFace : null);
// The height of the face in the shape's own coordinates (0: its middle). Raised letters reach 0.2 mm into
// it, cutters stick 0.3 mm out.
export const faceLevel = (s) => FACE_LEVEL[s.onFace.style](s.thickness);

// Why text of this size can't go around the face, or ''.
export function faceTextProblem({ r, slope = 0 }, width, height) {
  if (!r) return '';
  if (width > Math.PI * 2 * Math.abs(r) * 0.98) return 'The text is too long to go around: make it smaller';
  return Math.abs(Math.sin(slope * DEG)) * Math.hypot(width, height) / 2 > Math.abs(r) * 0.8 ? 'The text is too big for this slope: make it smaller' : '';
}

// Bends a point of the flat letters (own coordinates, from the middle) around the face.
export function bendPoint({ r, slope = 0, turn = 0 }, level, [x, y, z]) {
  if (!r) return [x, y, z];
  const c = Math.cos(turn * DEG), n = Math.sin(turn * DEG), cs = Math.cos(slope * DEG), sn = Math.sin(slope * DEG);
  const across = x * c + y * n, along = y * c - x * n, h = z - level;
  const a = across / r, rho = r - along * sn + h * cs, up = along * cs + h * sn;
  const out = rho * Math.cos(a) - r, side = rho * Math.sin(a), rise = up * cs - out * sn;
  return [side * c - rise * n, side * n + rise * c, out * cs + up * sn + level];
}
// The place on the face next to a point (own coordinates): { x, y } on the flat letters, and the
// face's direction there.
export function unbendPoint({ r, slope = 0, turn = 0 }, level, [x, y, z]) {
  if (!r) return { x, y, normal: [0, 0, 1] };
  const c = Math.cos(turn * DEG), n = Math.sin(turn * DEG), cs = Math.cos(slope * DEG), sn = Math.sin(slope * DEG);
  const side = x * c + y * n, rise = y * c - x * n, h = z - level;
  const out = h * cs - rise * sn, up = h * sn + rise * cs, k = Math.sign(r);
  const a = Math.atan2(side * k, (out + r) * k), rho = k * Math.hypot(side, out + r);
  const across = a * r, along = up * cs - (rho - r) * sn;
  const nOut = Math.cos(a) * cs, nSide = Math.sin(a) * cs, nRise = sn * cs - nOut * sn;
  return { x: across * c - along * n, y: across * n + along * c, normal: [nSide * c - nRise * n, nSide * n + nRise * c, nOut * cs + sn * sn] };
}

// ---------- sweep ----------
// shape.sweep = { profile: 'round' | 'half' | 'square' | 'v', width }: a bar of that cross-section
// runs along the shape's outline (open lines too); its height is the shape's thickness.
export const SWEEP_PROFILES = ['round', 'half', 'square', 'v'];
export const canSweep = (s) => s.type !== 'mesh' && s.type !== 'text';
export const sweepOf = (s) => (canSweep(s) && s.sweep?.width > 0 && SWEEP_PROFILES.includes(s.sweep.profile) ? s.sweep : null);

// Half the bar's width at height u (0 = bottom, 1 = top), as a share of half its full width.
export function sweepHalf(profile, u) {
  u = Math.min(1, Math.max(0, u));
  if (profile === 'round') { const k = 2 * u - 1; return Math.sqrt(Math.max(0, 1 - k * k)); }
  if (profile === 'half') return Math.sqrt(Math.max(0, 1 - u * u));
  if (profile === 'v') return 1 - u;
  return 1;
}

// The path the bar follows (world mm): rings, and whether each is an open line.
export function sweepData(s) {
  const sw = sweepOf(s);
  if (!sw) return null;
  const closed = isClosed(s);
  const rings = closed ? worldRings(s) : [worldOutline(s)];
  return { rings, open: rings.map(() => !closed), width: sw.width, profile: sw.profile };
}

// ---------- tilt ----------
// shape.tilt = { x, y } (degrees): the shape is turned about its own X and Y axes (as drawn, before
// its spin), around the middle of the object, and then rests its lowest point on its base height
// (layer + lift). Its full turn is Rz(spin) · Ry(y) · Rx(x), so any 3D angle can be reached.
// Imported models tilt differently: the turn is baked into the model (transform3d.js).
export const canTilt = (s) => s.type !== 'mesh';
export function tiltOf(s) {
  const t = s.tilt;
  if (!t || !canTilt(s)) return null;
  const x = Number(t.x) || 0, y = Number(t.y) || 0;
  return Math.abs(x) > 1e-6 || Math.abs(y) > 1e-6 ? { x, y } : null;
}

export const matMul = (a, b) => a.map((row) => [0, 1, 2].map((c) => row[0] * b[0][c] + row[1] * b[1][c] + row[2] * b[2][c]));
export const rotX = (d) => { const c = Math.cos(d * DEG), n = Math.sin(d * DEG); return [[1, 0, 0], [0, c, -n], [0, n, c]]; };
export const rotY = (d) => { const c = Math.cos(d * DEG), n = Math.sin(d * DEG); return [[c, 0, n], [0, 1, 0], [-n, 0, c]]; };
export const rotZ = (d) => { const c = Math.cos(d * DEG), n = Math.sin(d * DEG); return [[c, -n, 0], [n, c, 0], [0, 0, 1]]; };

export const matMulVec = (m, v) => m.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);

// The shape's whole turn (spin and tilt) as one rotation.
export const fullTurn = (s) => matMul(rotZ(s.rotation || 0), matMul(rotY(tiltOf(s)?.y || 0), rotX(tiltOf(s)?.x || 0)));

// Back from a whole turn to { spin, x, y } (degrees), rounded.
export function turnAngles(R) {
  const r = (v) => Math.round(v * 1000) / 1000;
  const sy = -R[2][0];
  if (Math.abs(sy) > 1 - 1e-9) {
    // Straight up or down: the X tilt and the spin turn the same way, so it all goes into the spin.
    return { spin: r(Math.atan2(-R[0][1], R[1][1]) / DEG), x: 0, y: r(Math.sign(sy) * 90) };
  }
  return { spin: r(Math.atan2(R[1][0], R[0][0]) / DEG), x: r(Math.atan2(R[2][1], R[2][2]) / DEG), y: r(Math.asin(sy) / DEG) };
}

function convexHull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), q) <= 0) lower.pop(); lower.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

// Points around the object as it stands (untilted), in world mm: its outline at several heights
// (scaled for a form), pushed out by any line or bar width.
function standingPoints(s) {
  const t = s.thickness, z0 = s.z ?? 0;
  const form = formOf(s);
  const pad = solidReach(s);
  const us = form ? [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1] : [0, 1];
  const rings = standingRings(s);
  // Turned around the shape's own centre (a revolve's around its axis), which a spin keeps.
  const [cx, cy] = revolveData(s)?.center || [s.x, s.y];
  const pts = [];
  const face = faceTextOf(s);
  if (face?.r) {
    const c = Math.cos((s.rotation || 0) * DEG), n = Math.sin((s.rotation || 0) * DEG), level = faceLevel(s);
    for (const ring of localRings(s)) {
      for (const [px, py] of ring) {
        for (const pz of [-t / 2, t / 2]) {
          const [x, y, z] = bendPoint(face, level, [px, py, pz]);
          pts.push([s.x + x * c - y * n, s.y + x * n + y * c, z0 + t / 2 + z]);
        }
      }
    }
    if (pts.length) return { pts, center: [cx, cy, z0 + t / 2], rings };
  }
  for (const u of us) {
    const f = form ? formScale(form, u) : 1;
    const z = z0 + u * t;
    if (f < 1e-4) { pts.push([s.x, s.y, z]); continue; }
    for (const ring of rings) {
      for (const [x, y] of ring) {
        const px = form ? s.x + (x - s.x) * f : x, py = form ? s.y + (y - s.y) * f : y;
        if (pad > 0) pts.push([px - pad, py - pad, z], [px + pad, py - pad, z], [px + pad, py + pad, z], [px - pad, py + pad, z]);
        else pts.push([px, py, z]);
      }
    }
  }
  return { pts, center: [cx, cy, z0 + t / 2], rings };
}

// Where a tilted shape is in 3D: the turn m (rows) about `center`, then lifted by dz so its
// lowest point is at its base height. rings: its outline seen from above (convex), z0..z1 its
// height. The 3D build gets the same numbers (modelBuilder), so the two always agree.
export function tiltData(s) {
  const t = tiltOf(s) || (faceTextOf(s)?.r ? { x: 0, y: 0 } : null); // (bent letters stand like tilted ones)
  if (!t) return null;
  const r = s.rotation || 0;
  const m = matMul(rotZ(r), matMul(rotY(t.y), matMul(rotX(t.x), rotZ(-r))));
  const { pts, center, rings } = standingPoints(s);
  const turned = pts.map((p) => tiltPoint({ m, center, dz: 0 }, p));
  const zs = turned.map((p) => p[2]);
  const lo = Math.min(...zs), hi = Math.max(...zs);
  const z0 = s.z ?? 0;
  const dz = z0 - lo;
  const hull = convexHull(turned.map(([x, y]) => [x, y]));
  return { m, center, dz, z0, z1: z0 + (hi - lo), rings: [hull], standing: rings };
}

// A point of the untilted object, where the tilt puts it.
export function tiltPoint({ m, center: c, dz }, [x, y, z]) {
  const d = [x - c[0], y - c[1], z - c[2]];
  return [0, 1, 2].map((k) => c[k] + m[k][0] * d[0] + m[k][1] * d[1] + m[k][2] * d[2] + (k === 2 ? dz : 0));
}

// ---------- where a shape stands in 3D, seen from above ----------
// Most shapes stand on their own outline; a revolved one on a circle around its axis and a swept
// one on a band around its path. Used to pick and outline objects in the 3D view.
export function solidReach(s) {
  const sw = sweepOf(s);
  return sw ? sw.width / 2 : lineReach(s);
}

// Seen from above as it stands, before any tilt.
function standingRings(s) {
  const rd = revolveData(s);
  if (rd) {
    const pts = [];
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * Math.PI * 2;
      pts.push([rd.center[0] + rd.rmax * Math.cos(a), rd.center[1] + rd.rmax * Math.sin(a)]);
    }
    return [pts];
  }
  return worldRings(s);
}

export function solidRings(s) {
  const td = tiltData(s);
  return td ? td.rings : standingRings(s);
}

// Bottom and top of the object in 3D (a tilted one rests its lowest point on its base height).
export function solidSpan(s) {
  const td = tiltData(s);
  return td ? [td.z0, td.z1] : [s.z ?? 0, (s.z ?? 0) + s.thickness];
}

export function solidBBox(shapes) {
  const all = [];
  for (const s of shapes) {
    const pad = tiltOf(s) || faceTextOf(s) ? 0 : solidReach(s);
    for (const ring of solidRings(s)) for (const [x, y] of ring) all.push([x - pad, y - pad], [x + pad, y + pad]);
  }
  return all.length ? bboxOfPoints(all) : null;
}

export function solidHit(s, pt, tol) {
  const td = tiltData(s);
  if (td) return pointInPolygon(pt, td.rings[0]) || distanceToPolyline(pt, td.rings[0], true) <= tol;
  const rd = revolveData(s);
  if (rd) return Math.hypot(pt[0] - rd.center[0], pt[1] - rd.center[1]) <= rd.rmax + tol;
  const sd = sweepData(s);
  if (sd) return sd.rings.some((r, i) => distanceToPolyline(pt, r, !sd.open[i]) <= sd.width / 2 + tol);
  return hitTest(s, pt, tol);
}

// ---------- outlines ----------
// Outlines are asked for many times per frame (drawing, picking, guides), so each shape's are
// remembered until something they depend on changes. Point lists in params are replaced, never
// changed in place, so comparing them by identity is enough. Callers must not change the results.
const outlines = new WeakMap(); // shape -> { basis, at, ...what has been worked out }
const basisOf = ({ type, width, height, params: p }) => [
  type, width, height, p.pieces, p.nodes, p.more, p.pts, p.closed, p.cornerRadius, p.sides, p.points, p.innerRatio, p.grip,
];
const sameList = (a, b) => a.every((v, i) => v === b[i]);

function remembered(shape) {
  const basis = basisOf(shape);
  let c = outlines.get(shape);
  if (!c || !sameList(c.basis, basis)) outlines.set(shape, c = { basis });
  return c;
}

// The part that also depends on where the shape stands.
function rememberedWorld(shape) {
  const c = remembered(shape);
  const { x, y, rotation } = shape;
  if (!c.at || c.at.x !== x || c.at.y !== y || c.at.rotation !== rotation) c.at = { x, y, rotation };
  return c.at;
}

// An object to keep things made from the shape's local outline in (such as canvas paths): it is
// a new one whenever the outline changes.
export const outlineToken = remembered;

// Outline in local coordinates (centred, unrotated).
export const localOutline = (shape) => (remembered(shape).outline ??= makeLocalOutline(shape));
function makeLocalOutline(shape) {
  const { width: w, height: h, params: p } = shape;
  switch (shape.type) {
    case 'rect': return roundedRect(w, h, p.cornerRadius || 0);
    case 'ellipse': {
      if (gripOf(shape)) return gripOutline(w, h, p.grip);
      const pts = [];
      for (let i = 0; i < 96; i++) {
        const a = (i / 96) * Math.PI * 2;
        pts.push([(w / 2) * Math.cos(a), (h / 2) * Math.sin(a)]);
      }
      return pts;
    }
    case 'polygon': return fitToBox(regularPolygon(p.sides), w, h);
    case 'star': return fitToBox(starPoints(p.points, p.innerRatio), w, h);
    case 'path': return multiPath(shape) ? localRings(shape).flat() : flattenNodes(localNodes(shape), !!p.closed);
    case 'region':
    case 'text':
    case 'mesh': return localRings(shape).flat();
    default: return [];
  }
}

// A 'region' (result of booleans/offset) is made of pieces, each an outer ring plus holes,
// stored normalised to [-0.5, 0.5] like path points.
export const localPieces = (shape) => (remembered(shape).pieces ??= makeLocalPieces(shape));
function makeLocalPieces(shape) {
  const { width: w, height: h } = shape;
  const scale = (ring) => ring.map(([u, v]) => [u * w, v * h]);
  if (multiPath(shape)) return nestRings(localContours(shape).map((nodes) => flattenNodes(nodes, true)));
  if (hasPieces(shape)) {
    return (shape.params.pieces || []).map((pc) => ({ outer: scale(pc.outer), holes: (pc.holes || []).map(scale) }));
  }
  return [{ outer: localOutline(shape), holes: [] }];
}

// Even-odd pieces from loose outlines: a ring inside an odd number of others is a hole of the
// smallest ring around it.
export function nestRings(rings) {
  rings = rings.filter((r) => r.length >= 3);
  const area = (r) => Math.abs(r.reduce((a, p, k) => { const q = r[(k + 1) % r.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
  const areas = rings.map(area);
  const parents = rings.map((r, i) => rings.map((o, j) => j).filter((j) => j !== i && areas[j] > areas[i] && pointInPolygon(r[0], rings[j])));
  const pieces = new Map();
  rings.forEach((r, i) => { if (parents[i].length % 2 === 0) pieces.set(i, { outer: r, holes: [] }); });
  rings.forEach((r, i) => {
    if (parents[i].length % 2 === 0) return;
    const owner = parents[i].filter((j) => pieces.has(j) && parents[j].length === parents[i].length - 1)
      .sort((a, b) => areas[a] - areas[b])[0];
    if (owner != null) pieces.get(owner).holes.push(r);
  });
  return [...pieces.values()];
}

export function localRings(shape) {
  return localPieces(shape).flatMap((pc) => [pc.outer, ...pc.holes]);
}

// Closed rings in world coordinates (for open lines: the centre line, one ring).
export function worldRings(shape) {
  if (!hasPieces(shape)) return [worldOutline(shape)];
  return worldPieces(shape).flatMap((pc) => [pc.outer, ...pc.holes]);
}

export const worldPieces = (shape) => (rememberedWorld(shape).pieces ??= localPieces(shape).map((pc) => ({
  outer: pc.outer.map((p) => toWorld(shape, p)),
  holes: pc.holes.map((r) => r.map((p) => toWorld(shape, p))),
})));

export function toWorld(shape, [lx, ly]) {
  const a = shape.rotation * DEG, c = Math.cos(a), s = Math.sin(a);
  return [shape.x + lx * c - ly * s, shape.y + lx * s + ly * c];
}

export function toLocal(shape, [wx, wy]) {
  const a = -shape.rotation * DEG, c = Math.cos(a), s = Math.sin(a);
  const dx = wx - shape.x, dy = wy - shape.y;
  return [dx * c - dy * s, dx * s + dy * c];
}

export const worldOutline = (shape) => (rememberedWorld(shape).outline ??= localOutline(shape).map((p) => toWorld(shape, p)));

const worldBox = (shape) => (rememberedWorld(shape).box ??= bboxOfPoints(worldOutline(shape)));

export function bboxOfPoints(pts) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

// Axis-aligned world box around one or more shapes (lines include the part past the outline).
export function shapesBBox(shapes) {
  const out = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const s of shapes) {
    const b = worldBox(s);
    const pad = lineReach(s);
    out.minX = Math.min(out.minX, b.minX - pad); out.maxX = Math.max(out.maxX, b.maxX + pad);
    out.minY = Math.min(out.minY, b.minY - pad); out.maxY = Math.max(out.maxY, b.maxY + pad);
  }
  return out.minX <= out.maxX ? out : null;
}

export function hitTest(shape, pt, tolMm) {
  // Nowhere near it (further than any line it has reaches): no need to look closer.
  const b = worldBox(shape);
  const far = tolMm + (shape.stroke?.width || 0) + (shape.params.strokeWidth || 0);
  if (!(pt[0] >= b.minX - far && pt[0] <= b.maxX + far && pt[1] >= b.minY - far && pt[1] <= b.maxY + far)) return false;
  const pts = worldOutline(shape);
  if (pts.length < 2) return false;
  if (isClosed(shape) && (!isFilled(shape) || hasLine(shape))) {
    // Near the line (or the outline of a guide); inside too only when filled. An inside or
    // outside line lies on one side of the outline: either side counts, which is close enough.
    const line = hasLine(shape) ? (shape.stroke.align === 'center' || !shape.stroke.align ? shape.stroke.width / 2 : shape.stroke.width) : 0;
    const reach = Math.max(tolMm, line);
    if (worldRings(shape).some((r) => distanceToPolyline(pt, r, true) <= reach)) return true;
    if (!isFilled(shape)) return false;
  }
  if (hasPieces(shape)) {
    for (const pc of worldPieces(shape)) {
      if (pointInPolygon(pt, pc.outer) && !pc.holes.some((hole) => pointInPolygon(pt, hole))) return true;
      if ([pc.outer, ...pc.holes].some((r) => distanceToPolyline(pt, r, true) <= tolMm)) return true;
    }
    return false;
  }
  if (isClosed(shape)) {
    if (pointInPolygon(pt, pts)) return true;
    return distanceToPolyline(pt, pts, true) <= tolMm;
  }
  return distanceToPolyline(pt, pts, false) <= Math.max(tolMm, (shape.params.strokeWidth || 0) / 2);
}

// Build path params from world-space nodes: { x, y, width, height, rotation: 0, params.nodes }.
export function pathFromWorldNodes(worldNodes, closed, strokeWidth) {
  const n = normalizeNodes(worldNodes, closed);
  return { x: n.cx, y: n.cy, width: n.width, height: n.height, rotation: 0, params: { nodes: n.nodes, closed, strokeWidth } };
}

export function pathFromWorldPoints(worldPts, closed, strokeWidth) {
  return pathFromWorldNodes(worldPts.map((p) => ({ p, i: null, o: null, smooth: false })), closed, strokeWidth);
}

// New path box after outline c's local nodes (mm, in the shape's current frame) were edited.
// The other outlines stay where they are. contours (optional) replaces the whole outline list.
export function pathPatchFromLocalNodes(shape, nodes, c = 0, contours = null) {
  const all = contours || localContours(shape);
  if (!contours) all[c] = nodes;
  const n = normalizeNodes(all[0], !!shape.params.closed || all.length > 1, all.slice(1));
  const [x, y] = toWorld(shape, [n.cx, n.cy]);
  return { x, y, width: n.width, height: n.height, nodes: n.nodes, more: n.more };
}

// Build region params from world-space pieces: { x, y, width, height, rotation: 0, params.pieces }.
export function regionFromWorldPieces(pieces) {
  const b = bboxOfPoints(pieces.flatMap((pc) => [pc.outer, ...pc.holes].flat()));
  const width = Math.max(b.maxX - b.minX, 1e-6), height = Math.max(b.maxY - b.minY, 1e-6);
  const x = (b.minX + b.maxX) / 2, y = (b.minY + b.maxY) / 2;
  const norm = (ring) => ring.map(([px, py]) => [(px - x) / width, (py - y) / height]);
  return {
    x, y, width, height, rotation: 0,
    params: { pieces: pieces.map((pc) => ({ outer: norm(pc.outer), holes: pc.holes.map(norm) })) },
  };
}

// ---------- helpers ----------

function roundedRect(w, h, r) {
  const hw = w / 2, hh = h / 2;
  r = Math.max(0, Math.min(r, hw, hh));
  if (r <= 0) return [[hw, hh], [-hw, hh], [-hw, -hh], [hw, -hh]];
  const pts = [];
  const corners = [[hw - r, hh - r, 0], [-hw + r, hh - r, 90], [-hw + r, -hh + r, 180], [hw - r, -hh + r, 270]];
  for (const [cx, cy, start] of corners) {
    for (let i = 0; i <= 12; i++) {
      const a = (start + (i / 12) * 90) * DEG;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  }
  return pts;
}

function regularPolygon(n) {
  n = Math.max(3, Math.round(n));
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (90 + (i * 360) / n) * DEG;
    pts.push([Math.cos(a), Math.sin(a)]);
  }
  return pts;
}

function starPoints(n, inner) {
  n = Math.max(3, Math.round(n));
  const pts = [];
  for (let i = 0; i < n * 2; i++) {
    const a = (90 + (i * 180) / n) * DEG;
    const r = i % 2 === 0 ? 1 : inner;
    pts.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  return pts;
}

function fitToBox(pts, w, h) {
  const b = bboxOfPoints(pts);
  const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
  const sx = b.maxX - b.minX ? w / (b.maxX - b.minX) : 0;
  const sy = b.maxY - b.minY ? h / (b.maxY - b.minY) : 0;
  return pts.map(([x, y]) => [(x - cx) * sx, (y - cy) * sy]);
}

export function pointInPolygon([x, y], pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function distanceToPolyline(p, pts, closed) {
  let best = Infinity;
  const n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) {
    best = Math.min(best, distToSegment(p, pts[i], pts[(i + 1) % pts.length]));
  }
  return best;
}

function distToSegment([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
