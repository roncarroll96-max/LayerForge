// Finds the edges of a 3D part for the Measure tool: where two faces meet at an angle. The part is
// a plain list of triangles, so its straight edges, circles and arcs are recognised from their
// points. No drawing here, so it can be tested by itself.
const CREASE = Math.cos((20 * Math.PI) / 180); // faces closer in direction than this are one surface
const SMOOTH = Math.cos((25 * Math.PI) / 180); // an edge turning less than this carries on
const STRAIGHT = Math.sin((0.3 * Math.PI) / 180); // turning less than this is one straight line
const SWEEP = (30 * Math.PI) / 180; // a shorter bit of a curve could pass for an arc by chance
const GRID = 1e3; // corners this close (µm) are the same corner

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// A shape can come as several meshes that touch, like the floor and walls of a hollow box. Those of
// one color and layer are looked at as one, so there are no edges where they meet.
export function joined(mesh) {
  const list = mesh.parent.children.filter((m) => m.userData.body === mesh.userData.body);
  if (list.length === 1) return { list, positions: mesh.geometry.attributes.position.array, triangles: mesh.geometry.index.array };
  const sum = (of) => list.reduce((n, m) => n + of(m).length, 0);
  const pos = (m) => m.geometry.attributes.position.array, tri = (m) => m.geometry.index.array;
  const positions = new Float32Array(sum(pos)), triangles = new Uint32Array(sum(tri));
  let p = 0, t = 0;
  for (const m of list) {
    const base = p / 3;
    positions.set(pos(m), p);
    for (const i of tri(m)) triangles[t++] = i + base;
    p += pos(m).length;
  }
  return { list, positions, triangles };
}

// positions: flat [x, y, z, …]; triangles: corner numbers. Returns
//   { points: [[x, y, z]], segments: [[a, b]], at: Map point -> segments there, corners: [point] }
export function findEdges(positions, triangles) {
  const count = positions.length / 3;
  const q = new Float64Array(count * 3);
  for (let i = 0; i < q.length; i++) q[i] = Math.round(positions[i] * GRID);
  // Weld corners through a hash table: far quicker than text keys on big models.
  let size = 16;
  while (size < count * 2) size *= 2;
  const table = new Int32Array(size).fill(-1);
  const same = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    const x = q[i * 3], y = q[i * 3 + 1], z = q[i * 3 + 2];
    let slot = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & (size - 1);
    for (;;) {
      const j = table[slot];
      if (j < 0) { table[slot] = i; same[i] = i; break; }
      if (q[j * 3] === x && q[j * 3 + 1] === y && q[j * 3 + 2] === z) { same[i] = j; break; }
      slot = (slot + 1) & (size - 1);
    }
  }
  const point = (i) => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];

  const faces = new Map(); // edge -> the directions of the faces along it
  for (let t = 0; t < triangles.length; t += 3) {
    const c = [same[triangles[t]], same[triangles[t + 1]], same[triangles[t + 2]]];
    if (c[0] === c[1] || c[1] === c[2] || c[0] === c[2]) continue;
    const [p0, p1, p2] = c.map(point);
    const n = cross(sub(p1, p0), sub(p2, p0));
    const len = Math.hypot(...n);
    if (!(len > 1e-9)) continue;
    const dir = n.map((v) => v / len);
    for (let k = 0; k < 3; k++) {
      const a = Math.min(c[k], c[(k + 1) % 3]), b = Math.max(c[k], c[(k + 1) % 3]);
      const key = a * count + b;
      if (faces.has(key)) faces.get(key).push(dir); else faces.set(key, [dir]);
    }
  }

  const points = [], segments = [], number = new Map();
  const add = (i) => {
    if (!number.has(i)) { number.set(i, points.length); points.push(point(i)); }
    return number.get(i);
  };
  for (const [key, dirs] of faces) {
    if (!isEdge(dirs)) continue;
    segments.push([add(Math.floor(key / count)), add(key % count)]);
  }
  return network(points, segments);
}

// Points and the segments between them ([[a, b]], numbers of points), ready for edgeAt.
export function network(points, segments) {
  const at = new Map(points.map((_, i) => [i, []]));
  segments.forEach(([a, b], i) => { at.get(a).push(i); at.get(b).push(i); });
  const edges = { points, segments, at };
  edges.corners = [...at].filter(([p, list]) => list.length !== 2 || next(edges, p, list[0]) < 0).map(([p]) => p);
  return edges;
}

function isEdge(dirs) {
  let list = dirs;
  // A part built in slabs has two faces back to back where they meet: inside it, not an edge.
  if (list.length > 2) {
    list = list.slice();
    for (let i = 0; i < list.length; i++) {
      const j = list.findIndex((d, k) => k > i && dot(d, list[i]) < -0.999);
      if (j > 0) { list.splice(j, 1); list.splice(i, 1); i = -1; }
    }
    if (!list.length) return false;
  }
  if (list.length === 1) return true;
  return list.some((a, i) => list.some((b, j) => j > i && dot(a, b) < CREASE));
}

const otherEnd = ([a, b], p) => (a === p ? b : a);

// The segment that carries on smoothly from segment `from` past point p, or -1.
function next({ points, segments, at }, p, from) {
  const back = points[otherEnd(segments[from], p)], here = points[p];
  const d = sub(here, back), dl = Math.hypot(...d);
  let best = -1, straightest = SMOOTH;
  for (const s of at.get(p)) {
    if (s === from) continue;
    const e = sub(points[otherEnd(segments[s], p)], here);
    const cos = dot(d, e) / (dl * Math.hypot(...e));
    if (cos > straightest) { straightest = cos; best = s; }
  }
  return best;
}

const MAX_WALK = 4000;

// The whole edge that segment number `seg` belongs to:
//   { kind: 'line' | 'circle' | 'arc' | 'curve', length, points, middle, radius, center }
export function edgeAt(edges, seg) {
  // Follow it both ways as long as it runs on smoothly.
  const [a, b] = edges.segments[seg];
  const seen = new Set([seg]);
  const walk = (p, s) => {
    const out = [];
    for (let i = 0; i < MAX_WALK; i++) {
      s = next(edges, p, s);
      if (s < 0 || seen.has(s)) return { out, closed: s === seg };
      seen.add(s);
      p = otherEnd(edges.segments[s], p);
      out.push(p);
    }
    return { out, closed: false };
  };
  const ahead = walk(b, seg);
  const behind = ahead.closed ? { out: [] } : walk(a, seg);
  let path = [...behind.out.reverse(), a, b, ...ahead.out].map((p) => edges.points[p]);
  let i = behind.out.length; // the segment asked about runs from path[i] to path[i + 1]

  if (ahead.closed) {
    path.pop(); // it came back to where it began
    const circle = circleThrough(path);
    if (circle) return { kind: 'circle', length: 2 * Math.PI * circle.radius, points: path, ...circle };
    // Start the loop on the far side, so there is as much of it before the segment as after.
    i = Math.floor(path.length / 2) - 1;
    path = [...path.slice(path.length - i), ...path.slice(0, path.length - i)];
  }
  // A straight stretch, which may be made of several segments.
  const d = sub(path[i + 1], path[i]), dl = Math.hypot(...d);
  // By direction, not distance: in a finely stepped curve every step is almost in line with the last.
  const inLine = (p, q) => { const e = sub(q, p); return Math.hypot(...cross(e, d)) / (dl * Math.hypot(...e)) < STRAIGHT; };
  let from = i, to = i + 1;
  while (from > 0 && inLine(path[from - 1], path[from])) from--;
  while (to < path.length - 1 && inLine(path[to], path[to + 1])) to++;
  const line = path.slice(from, to + 1);
  const straight = { kind: 'line', length: distance(line[0], line.at(-1)), points: [line[0], line.at(-1)] };
  straight.middle = line[0].map((v, k) => (v + line.at(-1)[k]) / 2);
  // Much longer than the steps beside it: a straight side between two curves.
  const near = [i - 1, i + 1].filter((k) => k >= 0 && k + 1 < path.length).map((k) => distance(path[k], path[k + 1]));
  if (line.length > 2 || path.length < 5 || near.every((l) => dl > l * 3)) return straight;

  // An arc: the longest stretch around here that lies on one circle.
  let arc = null;
  for (const order of [[-1, 1], [1, -1]]) {
    let lo = i, hi = i + 1, fit = null;
    for (const way of order) {
      for (;;) {
        const l = way < 0 ? lo - 1 : lo, h = way > 0 ? hi + 1 : hi;
        if (l < 0 || h >= path.length) break;
        const c = circleThrough(path.slice(l, h + 1), 0.002, 0.0003);
        if (!c) break;
        lo = l; hi = h; fit = c;
      }
    }
    if (fit && hi - lo >= 4 && lengthOf(path.slice(lo, hi + 1)) > fit.radius * SWEEP && (!arc || hi - lo > arc.points.length - 1)) arc = { kind: 'arc', points: path.slice(lo, hi + 1), beyond: [path[lo - 1], path[hi + 1]], ...fit };
  }
  if (arc && !fades(arc)) return { kind: 'arc', length: lengthOf(arc.points), points: arc.points, center: arc.center, radius: arc.radius };
  return { kind: 'curve', length: lengthOf(ahead.closed ? [...path, path[0]] : path), points: path };
}

// Whether the bend only eases off past the arc's ends, as round the tip of an oval: then it is part
// of a free curve. A real arc ends in something else, like a straight side.
function fades({ points, beyond, radius }) {
  return beyond.some((p, k) => {
    if (!p) return false;
    const end = points.at(k ? -1 : 0), d = sub(end, points.at(k ? -2 : 1)), e = sub(p, end);
    const turn = Math.atan2(Math.hypot(...cross(d, e)), dot(d, e));
    const bend = (turn * 2 * radius) / (Math.hypot(...d) + Math.hypot(...e)); // 1: as much as the arc
    return bend > 0.6 && bend < 1.6;
  });
}

const lengthOf = (pts) => pts.reduce((n, p, i) => (i ? n + distance(p, pts[i - 1]) : 0), 0);

// The circle all these points lie on, or null.
function circleThrough(pts, slack = 0.005, perRadius = 0.001) {
  if (pts.length < 3) return null;
  const a = pts[0], b = pts[Math.floor(pts.length / 3) || 1], c = pts[Math.floor((pts.length * 2) / 3)];
  const mid = pts.length === 3 ? [a, pts[1], pts[2]] : [a, b, c];
  const u = sub(mid[1], mid[0]), v = sub(mid[2], mid[0]), n = cross(u, v), nn = dot(n, n);
  if (nn < 1e-12) return null;
  const w = cross(n, u).map((x, k) => x * dot(v, v) + cross(v, n)[k] * dot(u, u));
  const center = mid[0].map((x, k) => x + w[k] / (2 * nn));
  const radius = distance(center, mid[0]);
  if (radius > 5000) return null;
  const tolerance = slack + radius * perRadius, unit = n.map((x) => x / Math.sqrt(nn));
  for (const p of pts) {
    const r = sub(p, center);
    if (Math.abs(Math.hypot(...r) - radius) > tolerance || Math.abs(dot(r, unit)) > tolerance) return null;
  }
  return { center, radius };
}
