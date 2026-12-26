// Push/Pull for triangle meshes (imported models): finds the flat face at a point, how far it can go, and
// makes the mesh with that face moved. Knows nothing of shapes: places are in mm, in the mesh's own directions.
//
// Two ways, whichever fits the face:
// - stretch: the straight sides next to it (in line with the way it goes) get longer or shorter. Rounded and
//   beveled edges between the face and those sides go along with it and keep their form.
// - out only: with slopes around it there is nothing to stretch, so it is pulled out straight.
const MIN = 0.2;       // mm: nothing gets thinner than this
const FAR = 1000;      // mm: as far as anything goes
const WALL = 2e-3;     // how much a side may lean and still count as straight
const LEVEL = 0.01;    // mm: this close to a plane is on it
const SAME = 2e-3;     // mm: points this close meet
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// ---------- getting a mesh ready ----------
export function prepareMesh(positions, triangles) {
  let P = Float64Array.from(positions), T = Uint32Array.from(triangles);
  let near = around(P, T);
  if (!closed(T, near)) { [P, T] = weld(P, T); near = around(P, T); }
  const count = T.length / 3, N = new Float64Array(T.length); // 0, 0, 0 for a triangle without an area
  for (let t = 0; t < count; t++) {
    const [a, b, c] = corners(P, T, t), n = cross(sub(b, a), sub(c, a)), l = Math.hypot(...n);
    const long = Math.max(Math.hypot(...sub(b, a)), Math.hypot(...sub(c, b)), Math.hypot(...sub(a, c)));
    if (l > 1e-4 * long) for (let k = 0; k < 3; k++) N[t * 3 + k] = n[k] / l;
  }
  return { P, T, N, near, count, faces: new Map() };
}
const at = (P, v) => [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
const corners = (P, T, t) => [at(P, T[t * 3]), at(P, T[t * 3 + 1]), at(P, T[t * 3 + 2])];
const normalOf = (m, t) => [m.N[t * 3], m.N[t * 3 + 1], m.N[t * 3 + 2]];

// The triangles at each point: list[from[v]] to list[from[v + 1]].
function around(P, T) {
  const from = new Uint32Array(P.length / 3 + 1);
  for (const v of T) from[v + 1]++;
  for (let v = 1; v < from.length; v++) from[v] += from[v - 1];
  const next = from.slice(), list = new Uint32Array(T.length);
  for (let i = 0; i < T.length; i++) list[next[T[i]]++] = Math.floor(i / 3);
  return { from, list };
}
const runs = (T, t, a, b) => { for (let k = 0; k < 3; k++) if (T[t * 3 + k] === a && T[t * 3 + ((k + 1) % 3)] === b) return true; return false; };
// The triangle on the other side of edge a → b, or -1.
function across(T, { from, list }, a, b) {
  for (let i = from[a]; i < from[a + 1]; i++) if (runs(T, list[i], b, a)) return list[i];
  return -1;
}
function closed(T, near) {
  for (let i = 0; i < T.length; i += 3) for (let k = 0; k < 3; k++) if (across(T, near, T[i + k], T[i + ((k + 1) % 3)]) < 0) return false;
  return true;
}
function weld(P, T) {
  const ids = new Map(), to = new Uint32Array(P.length / 3), out = [];
  for (let v = 0; v < to.length; v++) {
    const key = at(P, v).map((x) => Math.round(x * 1e4)).join();
    let id = ids.get(key);
    if (id === undefined) { ids.set(key, id = out.length / 3); out.push(...at(P, v)); }
    to[v] = id;
  }
  const tris = [];
  for (let i = 0; i < T.length; i += 3) { const [a, b, c] = [to[T[i]], to[T[i + 1]], to[T[i + 2]]]; if (a !== b && b !== c && c !== a) tris.push(a, b, c); }
  return [Float64Array.from(out), Uint32Array.from(tris)];
}

// ---------- the face at a point ----------
// { n, level, length, stretch, flat, moving } or { why }, or null when the mesh has no surface there.
// length: from the face to the far side of the model.
export function meshFace(m, p, normal) {
  let seed = -1, best = 0.03;
  for (let t = 0; t < m.count; t++) {
    const i = t * 3;
    if (m.N[i] * normal[0] + m.N[i + 1] * normal[1] + m.N[i + 2] * normal[2] < 0.9995) continue;
    const a = m.T[i] * 3, off = Math.abs((p[0] - m.P[a]) * m.N[i] + (p[1] - m.P[a + 1]) * m.N[i + 1] + (p[2] - m.P[a + 2]) * m.N[i + 2]);
    if (off < best && within(m, t, p, 0.03)) { best = off; seed = t; }
  }
  if (seed < 0) return null;
  if (!m.faces.has(seed)) {
    const face = lookAt(m, seed);
    for (const t of face.flat || [seed]) m.faces.set(t, face);
  }
  return m.faces.get(seed);
}

function within(m, t, p, slack) {
  const c = corners(m.P, m.T, t), n = normalOf(m, t);
  for (let k = 0; k < 3; k++) {
    const e = sub(c[(k + 1) % 3], c[k]), l = Math.hypot(...e);
    if (dot(cross(n, e), sub(p, c[k])) < -slack * l) return false;
  }
  return true;
}

function lookAt(m, seed) {
  const n = normalOf(m, seed), level = dot(n, at(m.P, m.T[seed * 3])), height = (v) => dot(n, at(m.P, v));
  const onLevel = (t) => [0, 1, 2].every((k) => Math.abs(height(m.T[t * 3 + k]) - level) < LEVEL);
  const lean = (t) => dot(n, normalOf(m, t)), empty = (t) => !m.N[t * 3] && !m.N[t * 3 + 1] && !m.N[t * 3 + 2];
  const spread = (list, take) => {
    const seen = new Set(list), todo = [...list];
    while (todo.length) {
      const t = todo.pop();
      for (let k = 0; k < 3; k++) {
        const o = across(m.T, m.near, m.T[t * 3 + k], m.T[t * 3 + ((k + 1) % 3)]);
        if (o < 0 || seen.has(o)) continue;
        const r = take(o);
        if (r === null) return null;
        if (r) { seen.add(o); todo.push(o); }
      }
    }
    return seen;
  };
  const flat = spread([seed], (t) => onLevel(t) && (empty(t) || lean(t) > 0.9999));
  let low = Infinity;
  for (let v = 0; v < m.P.length / 3; v++) low = Math.min(low, height(v));
  const face = { n, level, length: level - low, flat };

  // One of the strips a round side is made of: those on both sides of it lean a little and are about as big.
  // (The strips of a rounded edge next to a flat face are much smaller than that face.)
  const area = (tris) => { let a = 0; for (const t of tris) { const [p, q, r] = corners(m.P, m.T, t); a += Math.hypot(...cross(sub(q, p), sub(r, p))); } return a; };
  const beside = new Map(); // direction -> a triangle beside it
  for (const t of flat) for (let k = 0; k < 3; k++) {
    const o = across(m.T, m.near, m.T[t * 3 + k], m.T[t * 3 + ((k + 1) % 3)]);
    if (o >= 0 && !flat.has(o) && !empty(o) && lean(o) > 0.9) beside.set(normalOf(m, o).map((v) => v.toFixed(2)).join(), o);
  }
  const strips = [...beside.values()].filter((o) => {
    const on = normalOf(m, o), h = dot(on, at(m.P, m.T[o * 3]));
    return area(spread([o], (t) => !empty(t) && dot(on, normalOf(m, t)) > 0.9999 && Math.abs(dot(on, at(m.P, m.T[t * 3])) - h) < LEVEL)) > area(flat) / 2;
  });
  const ROUND = { why: 'Round sides of imported models can\'t be pulled: use a flat face, or Scale', flat };
  if (strips.length > 1) return ROUND;

  // Everything up to the straight sides goes along, unless that reaches another level or the underside.
  const moving = spread(flat, (t) => {
    if (empty(t)) return true;
    const c = lean(t);
    if (Math.abs(c) <= WALL) return false;
    return c < 0 || (c > 0.9999 && !onLevel(t)) ? null : true;
  });
  const isWall = (t) => empty(t) || Math.abs(lean(t)) <= WALL;
  if (moving && [...points(m, moving)].every((v) => trisAt(m, v).every((t) => moving.has(t) || isWall(t)))) return { ...face, stretch: true, moving };

  let round = false, open = true;
  for (const t of flat) for (let k = 0; k < 3; k++) {
    const a = m.T[t * 3 + k], b = m.T[t * 3 + ((k + 1) % 3)], o = across(m.T, m.near, a, b);
    if (o < 0 || flat.has(o)) continue;
    if (lean(o) > 0.9) round = true;
    if ([0, 1, 2].some((j) => height(m.T[o * 3 + j]) > level + LEVEL)) open = false;
  }
  if (round) return ROUND;
  if (!open) return { why: 'This face has slopes going up around it, so it can\'t be pulled', flat };
  return { ...face, stretch: false, moving: flat };
}
const trisAt = ({ near: { from, list } }, v) => Array.from(list.subarray(from[v], from[v + 1]));
const points = (m, tris) => { const out = new Set(); for (const t of tris) for (let k = 0; k < 3; k++) out.add(m.T[t * 3 + k]); return out; };

// Whether a point (not more than `past` in front of it) is on the part that moves, seen along its direction.
export function onMoving(m, face, q, past = 2) {
  for (const t of face.moving) {
    const [a, b, c] = corners(m.P, m.T, t), n = normalOf(m, t), k = dot(face.n, n);
    if (k < 0.01) continue;
    const up = dot(sub(q, a), n) / k; // from the triangle to the point, along the direction
    if (up < -0.05 || up > past) continue;
    const p = q.map((v, i) => v - face.n[i] * up);
    if ([[a, b], [b, c], [c, a]].every(([s, e]) => dot(cross(n, sub(e, s)), sub(p, s)) > -0.05 * Math.hypot(...sub(e, s)))) return true;
  }
  return false;
}

// ---------- how far it can go: [in (0 or less), out] ----------
export function rangeOf(m, face) {
  if (!face.stretch) return [0, FAR];
  return face.range ??= [
    -Math.max(0, Math.min(roomBehind(m, face), slide(m, face, -1, FAR).went) - MIN) + 0,
    Math.max(0, slide(m, face, 1, FAR + MIN).went - MIN),
  ];
}

// How far the material goes on behind what moves: up to an underside, or a hollow inside. Looked up in a
// grid of cells across the face, and at the corners of what is behind it.
function roomBehind(m, face) {
  const { n, moving } = face, side = Math.abs(n[0]) < 0.6 ? [1, 0, 0] : [0, 1, 0];
  const u = cross(n, side).map((v, _, a) => v / Math.hypot(...a)), w = cross(n, u);
  const flat = new Float64Array(m.P.length);
  for (let v = 0; v < m.P.length / 3; v++) { const p = at(m.P, v); flat[v * 3] = dot(p, u); flat[v * 3 + 1] = dot(p, w); flat[v * 3 + 2] = dot(p, n); }
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const v of points(m, moving)) { const x = flat[v * 3], y = flat[v * 3 + 1]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const G = 400, step = Math.max(x1 - x0, y1 - y0, 1e-6) / G;
  const top = new Float64Array(G * G).fill(-Infinity);
  let room = Infinity;
  const each = (t, mark) => {
    const [a, b, c] = [0, 1, 2].map((k) => at(flat, m.T[t * 3 + k]));
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-12) return;
    const from = (v, lo) => Math.max(0, Math.ceil((v - lo) / step - 0.5)), to = (v, lo) => Math.min(G - 1, Math.floor((v - lo) / step - 0.5));
    const ix1 = to(Math.max(a[0], b[0], c[0]), x0), iy1 = to(Math.max(a[1], b[1], c[1]), y0);
    for (let iy = from(Math.min(a[1], b[1], c[1]), y0); iy <= iy1; iy++) for (let ix = from(Math.min(a[0], b[0], c[0]), x0); ix <= ix1; ix++) {
      const x = x0 + (ix + 0.5) * step, y = y0 + (iy + 0.5) * step;
      const s = ((x - a[0]) * (c[1] - a[1]) - (y - a[1]) * (c[0] - a[0])) / area, r = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / area;
      if (s >= -1e-9 && r >= -1e-9 && s + r <= 1 + 1e-9) mark(iy * G + ix, a[2] + s * (b[2] - a[2]) + r * (c[2] - a[2]));
    }
  };
  for (const t of moving) each(t, (i, z) => { if (z > top[i]) top[i] = z; });
  for (let t = 0; t < m.count; t++) {
    if (moving.has(t) || dot(n, normalOf(m, t)) > -WALL) continue;
    each(t, (i, z) => { const d = top[i] - z; if (d > 1e-3 && d < room) room = d; });
    for (let k = 0; k < 3; k++) {
      const [x, y, z] = at(flat, m.T[t * 3 + k]), ix = Math.floor((x - x0) / step), iy = Math.floor((y - y0) / step);
      if (ix < 0 || iy < 0 || ix >= G || iy >= G) continue;
      const d = top[iy * G + ix] - z;
      if (d > step && d < room) room = d;
    }
  }
  return room;
}

// ---------- moving it ----------
// The mesh with the face moved by d (within rangeOf): { positions, triangles }.
export function moveFace(m, face, d) {
  if (!face.stretch) return pullOut(m, face, d);
  const { T, dead, since, dir, went } = slide(m, face, Math.sign(d) || 1, Math.abs(d));
  const P = m.P.slice();
  for (const [v, t0] of since) for (let k = 0; k < 3; k++) P[v * 3 + k] += dir[k] * (went - t0);
  return packed(P, T, dead);
}

function pullOut(m, face, d) {
  const P = Array.from(m.P), T = Array.from(m.T), copy = new Map();
  for (const v of points(m, face.flat)) { copy.set(v, P.length / 3); P.push(...at(m.P, v).map((x, k) => x + face.n[k] * d)); }
  for (const t of face.flat) for (let k = 0; k < 3; k++) {
    const a = m.T[t * 3 + k], b = m.T[t * 3 + ((k + 1) % 3)];
    T[t * 3 + k] = copy.get(a);
    const o = across(m.T, m.near, a, b);
    if (o < 0 || !face.flat.has(o)) T.push(a, b, copy.get(b), a, copy.get(b), copy.get(a));
  }
  return packed(P, T, new Set());
}

// Without the points nothing uses anymore.
function packed(P, T, dead) {
  const to = new Map(), positions = [], triangles = [];
  for (let i = 0; i < T.length; i++) {
    if (dead.has(Math.floor(i / 3))) continue;
    let v = to.get(T[i]);
    if (v === undefined) { to.set(T[i], v = positions.length / 3); positions.push(P[T[i] * 3], P[T[i] * 3 + 1], P[T[i] * 3 + 2]); }
    triangles.push(v);
  }
  return { positions: Float64Array.from(positions), triangles: Uint32Array.from(triangles) };
}

// Slides what moves along the straight sides, at most `far` mm. As it goes, triangles of those sides shrink
// to nothing: each time one does, the ones around it are rearranged, so the surface stays closed and any
// number of rows of triangles can be passed. Ends early where something other than a straight side begins.
function slide(m, face, sign, far) {
  const { P } = m, T = m.T.slice(), dir = face.n.map((v) => v * sign), dead = new Set();
  const moving = new Set(face.moving), since = new Map(); // point -> how far things were when it came along
  const normals = new Map(), wallNormal = (t) => normals.get(t) || normalOf(m, t);
  const isWall = (t) => Math.abs(dot(face.n, wallNormal(t))) <= WALL;
  const own = new Map(), tris = (v) => { let s = own.get(v); if (!s) own.set(v, s = new Set(trisAt(m, v))); return s; };
  const queue = makeQueue(), turn = new Map(); // when each side triangle is gone; turn: which of its entries counts
  let went = 0;
  const refresh = (t) => {
    const mark = (turn.get(t) || 0) + 1;
    turn.set(t, mark);
    if (dead.has(t) || moving.has(t)) return;
    const vs = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]], go = vs.map((v) => (since.has(v) ? 1 : 0)), k = go[0] + go[1] + go[2];
    if (k !== 1 && k !== 2) return;
    // Its size changes evenly, so the moment stays right until one of its points changes.
    const [a, b, c] = vs.map(place), w = wallNormal(t), ab = sub(b, a), ac = sub(c, a);
    const rate = (go[1] - go[0]) * dot(cross(dir, ac), w) + (go[2] - go[0]) * dot(cross(ab, dir), w);
    if (rate < -1e-9) queue.push({ when: went + Math.max(0, dot(cross(ab, ac), w) / -rate), t, mark });
  };
  const takeAlong = (v) => { since.set(v, went); for (const t of tris(v)) refresh(t); };
  const free = (v) => { for (const t of tris(v)) if (!moving.has(t) && !isWall(t)) return false; return true; };
  const place = (v) => { const p = at(P, v), t0 = since.get(v); return t0 === undefined ? p : p.map((x, k) => x + dir[k] * (went - t0)); };
  const drop = (t) => { dead.add(t); for (let k = 0; k < 3; k++) tris(T[t * 3 + k]).delete(t); };
  const set = (t, ...vs) => {
    for (let k = 0; k < 3; k++) tris(T[t * 3 + k]).delete(t);
    vs.forEach((v, k) => { T[t * 3 + k] = v; });
    for (const v of vs) tris(v).add(t);
  };
  const end = () => ({ went, T, dead, since, dir });

  for (const v of points(m, moving)) since.set(v, 0);
  for (const v of since.keys()) for (const t of tris(v)) refresh(t);

  for (let n = 0, most = 200 + 20 * m.count; n < most; n++) {
    // The next triangle to shrink to nothing.
    let next = queue.pop();
    while (next && (dead.has(next.t) || turn.get(next.t) !== next.mark)) next = queue.pop();
    if (!next || next.when >= far) { went = far; return end(); }
    went = Math.max(went, next.when);
    const x = next.t;

    const vs = [T[x * 3], T[x * 3 + 1], T[x * 3 + 2]], ps = vs.map(place);
    // Two of its points have met: from here on they are one.
    const pair = [0, 1, 2].find((k) => since.has(vs[k]) !== since.has(vs[(k + 1) % 3]) && Math.hypot(...sub(ps[k], ps[(k + 1) % 3])) < SAME);
    if (pair !== undefined) {
      const [a, b] = [vs[pair], vs[(pair + 1) % 3]], [mover, met] = since.has(a) ? [a, b] : [b, a];
      if (!free(met)) return end();
      for (const t of [...tris(met)]) {
        const now = [0, 1, 2].map((k) => T[t * 3 + k]);
        if (now.includes(mover)) drop(t); else set(t, ...now.map((v) => (v === met ? mover : v)));
      }
      for (const t of tris(mover)) refresh(t);
      continue;
    }
    // Otherwise one point, q, is now on the edge between the other two: that edge goes, and q is joined to
    // the far corner of the triangle on its other side.
    const span = (k) => Math.hypot(...sub(ps[(k + 1) % 3], ps[(k + 2) % 3])), i = [0, 1, 2].reduce((best, k) => (span(k) > span(best) ? k : best), 0);
    const q = vs[i], r = vs[(i + 1) % 3], p = vs[(i + 2) % 3];
    const y = [...tris(p)].find((t) => t !== x && runs(T, t, p, r));
    if (y === undefined) return end();
    const s = [0, 1, 2].map((k) => T[y * 3 + k]).find((v) => v !== p && v !== r);
    if (moving.has(y)) {
      if (!since.has(q) && !free(q)) return end();
      moving.add(x);
    } else if (!isWall(y)) return end();
    if (s === q) { drop(x); drop(y); continue; }
    normals.set(x, wallNormal(y));
    set(x, p, q, s); set(y, q, r, s);
    if (moving.has(y) && !since.has(q)) takeAlong(q);
    refresh(x); refresh(y);
  }
  return end(); // too tangled: this far is certain
}

// Gives back what was put in by `when`, the earliest first.
function makeQueue() {
  const q = [];
  const swap = (i, j) => { [q[i], q[j]] = [q[j], q[i]]; };
  return {
    push(e) {
      let i = q.push(e) - 1;
      for (let up = (i - 1) >> 1; i > 0 && q[i].when < q[up].when; i = up, up = (i - 1) >> 1) swap(i, up);
    },
    pop() {
      if (q.length < 2) return q.pop();
      const first = q[0];
      q[0] = q.pop();
      for (let i = 0; ;) {
        const l = 2 * i + 1, least = [l, l + 1].reduce((b, k) => (k < q.length && q[k].when < q[b].when ? k : b), i);
        if (least === i) return first;
        swap(i, least); i = least;
      }
    },
  };
}
