// Keeps holes and face text on their object. A shape with `on` (the id of another one) goes along when that
// one is moved, turned or resized, however that was done: changeDoc() calls follow() after every change.
import { appState } from './appState.js';
import {
  distanceToPolyline, faceLevel, faceTextOf, formOf, fullTurn, isCutter, localOutline, matMul, matMulVec, pointInPolygon, revolveOf,
  solidReach, sweepOf, turnAngles,
} from './geometry.js';
import { middleOf } from './transform3d.js';
import { boxOf, solidBoxes, touch } from './touching.js';
import { updateShapes } from './document.js';

const EPS = 0.05; // mm: this close to a face is on it
const add = (a, b) => a.map((v, i) => v + b[i]);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const times = (a, k) => a.map((v) => v * k);
const turned = (m) => [0, 1, 2].map((r) => m.map((row) => row[r])); // the turn back
const isStill = (m) => Math.abs(m[0][0] - 1) + Math.abs(m[1][1] - 1) + Math.abs(m[2][2] - 1) < 1e-9;
const clean = (v) => Math.round(v * 1e6) / 1e6 + 0;

// ---------- lookups ----------
export const hostOf = (s, doc = appState.doc) => (s?.on && doc.shapes.find((o) => o.id === s.on)) || null;
// What something put on `s` belongs to: things are never on a hole or text that is on something itself.
export const rootOf = (s) => { for (let n = 0; n < 8 && hostOf(s); n++) s = hostOf(s); return s; };
// Everything on these shapes that isn't one of them.
export function followersOf(ids, doc = appState.doc) {
  const has = new Set(ids), out = [];
  for (let grew = true; grew;) {
    grew = false;
    for (const s of doc.shapes) if (s.on && has.has(s.on) && !has.has(s.id)) { has.add(s.id); out.push(s); grew = true; }
  }
  return out;
}
export const withFollowers = (shapes) => {
  const ids = new Set([...shapes, ...followersOf(shapes.map((s) => s.id))].map((s) => s.id));
  return appState.doc.shapes.filter((s) => ids.has(s.id));
};

// What loose holes or face text could be put on: the topmost object all of them touch, or null.
export function hostFor(shapes) {
  if (!shapes.length || !shapes.every((s) => !s.on && (isCutter(s) || faceTextOf(s)))) return null;
  const ids = new Set(shapes.map((s) => s.id)), boxes = shapes.map(boxOf).filter(Boolean);
  const o = solidBoxes((s) => !ids.has(s.id) && !s.on).filter(({ box }) => boxes.every((b) => touch(b, box))).at(-1);
  return o?.s || null;
}
// `host`: a shape, or null to let go.
export const putOn = (ids, host) => updateShapes(ids, (s) => { if (host && host.id !== s.id) s.on = host.id; else delete s.on; });

// "2 holes and a text", or ''.
export function carried(ids) {
  const list = followersOf(ids), texts = list.filter(faceTextOf).length;
  const holes = new Set(list.filter((s) => !faceTextOf(s)).map((s) => s.groupId || s.id)).size;
  const say = (n, one) => (n ? [`${n} ${one}${n > 1 ? 's' : ''}`] : []);
  return [...say(holes, 'hole'), ...say(texts, 'text')].join(' and ');
}

// ---------- following ----------
// How things are before a change: id -> shape, or null when nothing is on anything.
export function capture(doc = appState.doc) {
  const linked = doc.shapes.filter((s) => s.on);
  if (!linked.length) return null;
  const hosts = new Set(linked.map((s) => s.on));
  return new Map(doc.shapes.filter((s) => s.on || hosts.has(s.id)).map((s) => [s.id, { ...s, params: { ...s.params } }]));
}

// Takes everything along with the objects that changed since `before`. applyLayers must have run; returns
// whether it has to run again. An object can leave a note in `turnedBy` ({ m, at }: the turn, and where its
// old middle went) when its turn went into its form, as for imported models.
export function follow(doc, before) {
  const byId = new Map(doc.shapes.map((s) => [s.id, s])), done = new Set();
  let moved = false;
  const visit = (s) => {
    if (done.has(s.id)) return;
    done.add(s.id);
    if (!s.on) return;
    const host = byId.get(s.on);
    if (!host) { delete s.on; return; }
    visit(host);
    const was = before?.get(s.id), h0 = before?.get(host.id);
    if (was?.on !== s.on || !h0) return;
    const way = wayOf(h0, host);
    if (!way) return;
    carry(s, was, way, doc, h0.layerId, host.layerId);
    moved = true;
    // What prints can't go below the plate: the object makes room for it.
    const under = isCutter(s) || isCutter(host) ? 0 : -(s.lift + baseOf(s, doc));
    if (under > 5e-4) rise.set(host.id, Math.max(rise.get(host.id) || 0, under));
  };
  const rise = new Map();
  for (const s of doc.shapes) visit(s);
  for (const [id, up] of rise) for (const s of [byId.get(id), ...followersOf([id], doc)]) s.lift += up;
  for (const s of doc.shapes) { delete s.turnedBy; delete s.pulled; }
  return moved;
}

const baseOf = (s, doc) => doc.layers.find((l) => l.id === s.layerId)?.base || 0;
const sizeOf = (s) => { const r = solidReach(s); return [s.width / 2 + r, s.height / 2 + r, s.thickness / 2]; };

// How the object went from h0 to h1: { R0, m0, m1, R1, T, shift(q, out) }, or null if it didn't.
// shift: how a point q goes (all in the object's own directions, from its middle). A point on a face that
// `out` points out of goes with that face; any other one stays where it was while the object is resized.
function wayOf(h0, h1) {
  const R0 = fullTurn(h0), m0 = middleOf(h0);
  if (h1.turnedBy) {
    const { m, at } = h1.turnedBy;
    return { R0, m0, m1: at, R1: matMul(m, R0), T: m, shift: () => ({ by: [0, 0, 0] }) };
  }
  if (h1.pulled) {
    // One face of an imported model moved (pushPull.js): what is on it goes along, all else stays where it is.
    const { by, n, on } = h1.pulled, m1 = middleOf(h1), stay = matMulVec(turned(R0), sub(m0, m1)), H = sizeOf(h0);
    const shift = (q, out) => {
      if (dot(out, n) > 0.99 && on(q)) return { by: add(stay, by), hit: true, wider: 0 };
      return { by: stay, hit: out.some((v, k) => Math.abs(v) > 0.99 && Math.sign(v) * q[k] >= H[k] - EPS), wider: 0 };
    };
    return { R0, m0, m1, R1: R0, T: matMul(R0, turned(R0)), shift };
  }
  const R1 = fullTurn(h1), m1 = middleOf(h1), T = matMul(R1, turned(R0)), still = isStill(T);
  const H0 = sizeOf(h0), H1 = sizeOf(h1), grew = H0.map((v, k) => (Math.abs(H1[k] - v) < 1e-6 ? 0 : H1[k] - v));
  if (still && !grew.some(Boolean) && Math.hypot(...sub(m1, m0)) < 1e-6) return null;
  const c = still ? matMulVec(turned(R0), sub(m1, m0)) : [0, 0, 0];
  const middle = (a, b) => Math.max(Math.min(a, b), Math.min(Math.max(a, b), 0));
  const plain = !revolveOf(h0) && !revolveOf(h1) && !formOf(h0) && !formOf(h1);
  const f = h1.width / h0.width, even = Math.abs(f - h1.height / h0.height) < 1e-4;
  const tube = plain && h0.type === 'ellipse' && sweepOf(h0) && sweepOf(h1) && even;
  const round = plain && !['rect', 'mesh', 'text'].includes(h0.type) && !sweepOf(h0) && even;

  const shift = (q, out) => {
    let hit = false;
    const by = grew.map((d, k) => {
      if (!d) return 0;
      const side = Math.abs(out[k]) > 0.99 && Math.sign(out[k]) * q[k] >= H0[k] - EPS ? Math.sign(out[k]) : 0;
      if (side) hit = true;
      return side ? side * d : middle(c[k] + d, c[k] - d) - c[k];
    });
    let wider = 0;
    if ((grew[0] || grew[1]) && Math.abs(out[2]) < 0.01 && (tube || round)) {
      const reach = q[0] * out[0] + q[1] * out[1], far = Math.hypot(q[0], q[1]);
      if (tube) {
        const wall = (s, k) => (s.width + k * s.sweep.width) / 2, k = reach > 0 ? 1 : -1;
        hit = k > 0 ? far >= wall(h0, 1) - EPS : far <= wall(h0, -1) + EPS;
        wider = wall(h1, k) - wall(h0, k);
        if (hit) { by[0] = (q[0] / far) * wider; by[1] = (q[1] / far) * wider; }
      } else {
        const line = localOutline(h0), p = [q[0], q[1]];
        hit = reach > 0 && (!pointInPolygon(p, line) || distanceToPolyline(p, line, true) <= EPS);
        wider = (f - 1) * reach;
        if (hit) { by[0] = out[0] * wider; by[1] = out[1] * wider; }
      }
    }
    return { by, hit, wider: hit ? wider : 0 };
  };
  return { R0, m0, m1, R1, T, shift };
}

function carry(s, was, { R0, m0, m1, R1, T, shift }, doc, layer0, layer1) {
  const back = turned(R0), R = fullTurn(was), axis = matMulVec(back, [R[0][2], R[1][2], R[2][2]]);
  let q = matMulVec(back, sub(middleOf(was), m0));
  if (faceTextOf(was)) {
    // Goes by the place on the face, not by its own middle.
    const { by, wider } = shift(add(q, times(axis, faceLevel(was))), axis);
    q = add(q, by);
    if (was.onFace.r) s.onFace = { ...s.onFace, r: clean(was.onFace.r + Math.sign(was.onFace.r) * wider) };
  } else if (isCutter(was)) {
    const half = times(axis, was.thickness / 2), top = shift(add(q, half), axis), low = shift(sub(q, half), times(axis, -1));
    if (top.hit && low.hit) {
      // Through and through: it stays that.
      const t = Math.max(EPS, was.thickness + dot(sub(top.by, low.by), axis));
      if (Math.abs(t - was.thickness) > 1e-6) s.ownThickness = s.thickness = clean(t);
      q = add(q, times(add(top.by, low.by), 0.5));
    } else q = add(q, top.hit ? top.by : low.hit ? low.by : shift(q, [0, 0, 0]).by);
  } else q = add(q, shift(q, [0, 0, 0]).by);

  s.rotation = was.rotation;
  if (was.tilt) s.tilt = { ...was.tilt }; else delete s.tilt;
  if (Math.abs(T[2][2] - 1) < 1e-9) s.rotation = isStill(T) ? was.rotation : clean((was.rotation || 0) + (Math.atan2(T[1][0], T[0][0]) * 180) / Math.PI);
  else {
    const a = turnAngles(matMul(T, R));
    s.rotation = clean(a.spin);
    if (Math.abs(a.x) < 1e-6 && Math.abs(a.y) < 1e-6) delete s.tilt; else s.tilt = { x: clean(a.x), y: clean(a.y) };
  }
  if (s.rotation > 180) s.rotation -= 360; else if (s.rotation <= -180) s.rotation += 360;
  if (layer0 !== layer1 && was.layerId === layer0) s.layerId = layer1;
  const to = add(m1, matMulVec(R1, q)), now = middleOf({ ...s, z: 0 });
  s.x = clean(s.x + to[0] - now[0]);
  s.y = clean(s.y + to[1] - now[1]);
  s.lift = to[2] - now[2] - baseOf(s, doc);
}
