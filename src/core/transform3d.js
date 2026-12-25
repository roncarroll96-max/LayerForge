// Changes made with the 3D handles, each one undo step. All values are in design coordinates
// (the way the piece is seen, before any face-down flip).
import { appState } from './appState.js';
import { changeDoc } from './document.js';
import { isShown, layerById } from './layers.js';
import { getMesh } from './meshStore.js';
import { meshShapeFromTriangles } from '../io/meshShapes.js';
import { canTilt, revolveData, fullTurn, turnAngles, matMul, tiltData, isCutter, solidBBox, solidSpan } from './geometry.js';

const DEG = Math.PI / 180;
const round = (v) => Math.round(v * 1000) / 1000;
const normalizeAngle = (a) => { let r = a % 360; if (r > 180) r -= 360; if (r <= -180) r += 360; return round(r); };

function eachShape(ids, fn) {
  const set = new Set(ids);
  changeDoc((doc) => { for (const s of doc.shapes) if (set.has(s.id)) fn(s, doc); });
}

// Slide across the plate (dx, dy) and lift up or down (dz) above each shape's layer.
export function moveShapes3d(ids, { dx = 0, dy = 0, dz = 0 }) {
  eachShape(ids, (s) => {
    s.x = round(s.x + dx);
    s.y = round(s.y + dy);
    if (dz) s.lift = round((s.lift || 0) + dz);
  });
}

// Lift above the layer's base (0 = resting on it). Typing a value, so repeats merge into one undo.
export function setLift(ids, value) {
  const v = Number(value);
  if (!Number.isFinite(v)) return;
  eachShape(ids, (s) => { s.lift = round(v); });
}

// Rest the selection on top of another object, its lowest point at `top` (design height); the
// shapes keep their heights relative to each other. It joins the layer that starts at that height
// (so it rests on that layer like everything else there), or else the object's own layer, lifted.
// Returns the layer it went to.
export function dropShapesOn(ids, { dx = 0, dy = 0, layerId, top }) {
  const layers = appState.doc.layers;
  const L = layers.find((l) => !l.inlay && Math.abs(l.base - top) < 1e-3) || layerById(layerId);
  if (!L) return null;
  const shapes = appState.doc.shapes.filter((s) => ids.includes(s.id));
  const bottom = Math.min(...shapes.map((s) => s.z));
  const dz = top - bottom;
  eachShape(ids, (s) => {
    s.x = round(s.x + dx);
    s.y = round(s.y + dy);
    s.layerId = L.id;
    s.lift = round(s.z + dz - L.base);
  });
  return L;
}

// Spin around the vertical axis through `center` ([x, y]) by `angle` degrees.
export function spinShapes3d(ids, angle, [cx, cy]) {
  const c = Math.cos(angle * DEG), sn = Math.sin(angle * DEG);
  eachShape(ids, (s) => {
    const dx = s.x - cx, dy = s.y - cy;
    s.x = round(cx + dx * c - dy * sn);
    s.y = round(cy + dx * sn + dy * c);
    s.rotation = normalizeAngle((s.rotation || 0) + angle);
  });
}

// Tilt drawn shapes by the world turn `m` (3×3, rows): their whole turn becomes m · (spin, tilt),
// written back as a new spin and tilt. Several shapes also move around `pivot` ([x, y, z]); a
// single one turns where it is. Each rests its lowest point on its base height afterwards.
export function tiltShapes3d(ids, m, pivot = null) {
  let n = 0;
  eachShape(ids, (s) => {
    if (!canTilt(s)) return;
    if (pivot) {
      const td = tiltData(s);
      const c = td ? [td.center[0], td.center[1], td.center[2] + td.dz] : [s.x, s.y, s.z + s.thickness / 2];
      const d = [c[0] - pivot[0], c[1] - pivot[1], c[2] - pivot[2]];
      s.x = round(s.x + pivot[0] + m[0][0] * d[0] + m[0][1] * d[1] + m[0][2] * d[2] - c[0]);
      s.y = round(s.y + pivot[1] + m[1][0] * d[0] + m[1][1] * d[1] + m[1][2] * d[2] - c[1]);
    }
    const a = turnAngles(matMul(m, fullTurn(s)));
    s.rotation = normalizeAngle(a.spin);
    const x = normalizeAngle(a.x), y = normalizeAngle(a.y);
    if (Math.abs(x) < 1e-3 && Math.abs(y) < 1e-3) delete s.tilt;
    else s.tilt = { x, y };
    n++;
  });
  return n;
}

// Type a tilt: { x } and/or { y } in degrees. Both 0 takes the tilt off.
export function setTilt(ids, patch) {
  eachShape(ids, (s) => {
    if (!canTilt(s)) return;
    const t = { x: s.tilt?.x || 0, y: s.tilt?.y || 0 };
    for (const k of ['x', 'y']) if (Number.isFinite(patch[k])) t[k] = normalizeAngle(patch[k]);
    if (Math.abs(t.x) < 1e-3 && Math.abs(t.y) < 1e-3) delete s.tilt;
    else s.tilt = t;
  });
}

// An imported model turned by `m` around its own middle, its spin baked in too: a new mesh shape
// placed around that middle, or null.
function turnedModel(s, m) {
  const mesh = getMesh(s.params.meshId);
  if (!mesh) return null;
  const nat = s.params.natural;
  const kx = s.width / nat.w, ky = s.height / nat.h, kz = s.thickness / nat.d;
  const a = (s.rotation || 0) * DEG, c = Math.cos(a), sn = Math.sin(a);
  const src = mesh.positions;
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    const x0 = src[i] * kx, y0 = src[i + 1] * ky, z0 = src[i + 2] * kz - s.thickness / 2;
    const x = x0 * c - y0 * sn, y = x0 * sn + y0 * c; // its spin, baked in too
    out[i] = m[0][0] * x + m[0][1] * y + m[0][2] * z0;
    out[i + 1] = m[1][0] * x + m[1][1] * y + m[1][2] * z0;
    out[i + 2] = m[2][0] * x + m[2][1] * y + m[2][2] * z0;
  }
  const made = meshShapeFromTriangles(out, mesh.triangles, { name: s.name, colorId: s.colorId });
  if (made && s.params.fitId) made.params.fitId = s.params.fitId;
  return made;
}

// Tilt imported models: `m` is a 3×3 rotation (rows) about `pivot` ([x, y, z], design coordinates;
// by default each model's own centre). The turn is baked into the model, so its outline from
// above, size and height all follow. The lowest point stays at the height it had (so a model
// resting on something keeps resting on it), and never goes below the build plate.
export function tiltModels(ids, m, pivot = null) {
  const made = new Map();
  for (const s of appState.doc.shapes) {
    if (!ids.includes(s.id) || s.type !== 'mesh') continue;
    const ns = turnedModel(s, m);
    if (!ns) continue;
    let ctr = [s.x, s.y, s.z + s.thickness / 2];
    if (pivot) {
      const d = [ctr[0] - pivot[0], ctr[1] - pivot[1], ctr[2] - pivot[2]];
      ctr = [0, 1, 2].map((r) => pivot[r] + m[r][0] * d[0] + m[r][1] * d[1] + m[r][2] * d[2]);
    }
    made.set(s.id, { ns, x: ctr[0] + ns.x, y: ctr[1] + ns.y, bottom: ctr[2] + ns.z, oldBottom: s.z, ctr });
  }
  if (!made.size) return 0;
  const all = [...made.values()];
  const dz = Math.min(...all.map((r) => r.oldBottom)) - Math.min(...all.map((r) => r.bottom));
  for (const r of all) r.bottom = Math.max(0, r.bottom + dz);
  changeDoc((doc) => {
    doc.shapes = doc.shapes.map((s) => {
      const r = made.get(s.id);
      if (!r) return s;
      const L = layerById(s.layerId, doc);
      return {
        ...s,
        x: round(r.x),
        y: round(r.y),
        width: r.ns.width,
        height: r.ns.height,
        rotation: 0,
        ownThickness: r.ns.thickness,
        lift: round(r.bottom - (L?.base || 0)),
        params: r.ns.params,
        turnedBy: { m, at: [r.ctr[0], r.ctr[1], r.bottom - r.ns.z] },
      };
    });
  });
  return made.size;
}

// Scale around `center` ([x, y]). single: one shape scaled along its own width and height; several
// shapes scale their positions too, and a rotated shape's size follows the nearer axis. sz scales
// the thickness (the shapes get their own thickness).
export function scaleShapes3d(ids, { sx = 1, sy = 1, sz = 1, center: [cx, cy], single = false }) {
  eachShape(ids, (s) => {
    if (single) {
      s.width = round(s.width * sx);
      s.height = round(s.height * sy);
    } else {
      s.x = round(cx + (s.x - cx) * sx);
      s.y = round(cy + (s.y - cy) * sy);
      const swap = Math.abs(Math.sin((s.rotation || 0) * DEG)) > Math.SQRT1_2;
      s.width = round(s.width * (swap ? sy : sx));
      s.height = round(s.height * (swap ? sx : sy));
    }
    if (Math.abs(sz - 1) > 1e-4) s.ownThickness = round(Math.max(0.05, s.thickness * sz));
  });
}

// ---------- lay on face ----------
const axisOf = (s) => revolveData(s)?.center || [s.x, s.y];
// The point an object turns around, where it is now.
export const middleOf = (s) => { const td = tiltData(s); return td ? [td.center[0], td.center[1], td.center[2] + td.dz] : [...axisOf(s), s.z + s.thickness / 2]; };

// Cutters that belong to these shapes: they reach into them and into nothing else that prints, like
// the holes of a part. Turning the part has to take them along.
export function cuttersOf(ids) {
  const set = new Set(ids);
  const shown = appState.doc.shapes.filter(isShown);
  const box = (s) => { const b = solidBBox([s]), [z0, z1] = solidSpan(s); return b && [b.minX, b.maxX, b.minY, b.maxY, z0, z1]; };
  const prints = shown.filter((s) => !isCutter(s)).map((s) => [set.has(s.id), box(s)]).filter(([, b]) => b);
  const meet = (a, b) => [0, 2, 4].every((k) => a[k] < b[k + 1] - 1e-3 && b[k] < a[k + 1] - 1e-3);
  return shown.filter((s) => {
    if (set.has(s.id) || !isCutter(s)) return false;
    const b = box(s), hits = b ? prints.filter(([, p]) => meet(b, p)) : [];
    return hits.length > 0 && hits.every(([mine]) => mine);
  }).map((s) => s.id);
}

// Turns these shapes as one solid thing so that the direction `normal` ([x, y, z], design
// coordinates) points at the build plate, and sets them down on it. One undo step. Returns false
// if they lie that way already.
export function layOnFace(ids, normal) {
  const set = new Set(ids);
  const flip = !!appState.doc.faceDown; // then the design's top is what lies on the plate
  const down = [0, 0, flip ? 1 : -1];
  const m = turnTo(normal, down);
  const shapes = appState.doc.shapes.filter((s) => set.has(s.id));
  const solid = shapes.filter((s) => !isCutter(s));
  const reach = (list) => [Math.min(...list.map((s) => solidSpan(s)[0])), Math.max(...list.map((s) => solidSpan(s)[1]))];
  const others = appState.doc.shapes.filter((s) => !set.has(s.id) && isShown(s) && !isCutter(s));
  const wayTo = (list) => {
    const [lo, hi] = reach(list);
    return flip ? Math.max(hi - lo, others.length ? reach(others)[1] : 0) - hi : -lo;
  };
  const still = Math.abs(m[0][0] - 1) + Math.abs(m[1][1] - 1) + Math.abs(m[2][2] - 1) < 1e-9;
  if (still && Math.abs(wayTo(solid)) < 1e-3) return false;

  const b = solidBBox(solid), [lo, hi] = reach(solid);
  const pivot = [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, (lo + hi) / 2];
  const moved = (c) => { const d = c.map((v, i) => v - pivot[i]); return pivot.map((p, r) => p + m[r][0] * d[0] + m[r][1] * d[1] + m[r][2] * d[2]); };
  changeDoc((doc) => {
    const turned = [];
    for (const s of doc.shapes) {
      if (!set.has(s.id)) continue;
      const to = moved(middleOf(s));
      if (s.type === 'mesh') {
        const ns = still ? null : turnedModel(s, m);
        if (ns) {
          Object.assign(s, { x: to[0] + ns.x, y: to[1] + ns.y, width: ns.width, height: ns.height, rotation: 0, ownThickness: ns.thickness, thickness: ns.thickness, params: ns.params });
          s.z = to[2] + ns.z;
          s.turnedBy = { m, at: to };
        }
      } else if (!still) {
        const a = turnAngles(matMul(m, fullTurn(s)));
        s.rotation = normalizeAngle(a.spin);
        const x = normalizeAngle(a.x), y = normalizeAngle(a.y);
        if (Math.abs(x) < 1e-3 && Math.abs(y) < 1e-3) delete s.tilt; else s.tilt = { x, y };
        const now = middleOf(s);
        s.x += to[0] - now[0]; s.y += to[1] - now[1]; s.z += to[2] - now[2];
      }
      turned.push(s);
    }
    const dz = wayTo(turned.filter((s) => !isCutter(s)));
    for (const s of turned) {
      s.x = round(s.x); s.y = round(s.y);
      if (s.turnedBy) s.turnedBy.at[2] += dz;
      s.lift = round(s.z + dz - (layerById(s.layerId, doc)?.base || 0));
    }
  });
  return true;
}

// The turn (3x3, rows) that takes direction a straight to direction b (both one long).
function turnTo(a, b) {
  const c = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  if (c > 1 - 1e-9) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  if (c < -1 + 1e-9) return [[1, 0, 0], [0, -1, 0], [0, 0, -1]]; // over the front edge
  const [x, y, z] = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const k = 1 / (1 + c);
  return [[c + x * x * k, x * y * k - z, x * z * k + y], [y * x * k + z, c + y * y * k, y * z * k - x], [z * x * k - y, z * y * k + x, c + z * z * k]];
}
