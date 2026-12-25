// Curved paths. A path is one or more outlines, each a list of nodes; each node is a point with optional curve handles:
//   { p: [x, y], i: [x, y] | null (handle towards the previous node), o: [x, y] | null, smooth }
// In a shape's params the coordinates are normalised to its box ([-0.5, 0.5], like other paths);
// tools work on "local" nodes in mm (centred on the shape, before rotation).
// params.nodes is outline 0. A closed path may hold more outlines in params.more (each a node
// list, always closed): separate pieces and holes, filled even-odd (a ring inside a ring is a hole).

import { gripOf, localOutline } from './geometry.js';

const SEG_MM = 0.4;   // curves are flattened into straight pieces about this long
const KAPPA = 0.5522847498; // handle length for a quarter circle

const cloneNode = (n) => ({ p: [...n.p], i: n.i ? [...n.i] : null, o: n.o ? [...n.o] : null, smooth: !!n.smooth });

// Normalised nodes of outline c of a path shape (older files store plain points).
export function pathNodes(shape, c = 0) {
  const p = shape.params;
  if (c > 0) return p.more?.[c - 1] || [];
  if (Array.isArray(p.nodes)) return p.nodes;
  return (p.pts || []).map((pt) => ({ p: pt, i: null, o: null, smooth: false }));
}

export const contourCount = (shape) => 1 + (shape.params.more?.length || 0);

const scaleNode = (n, sx, sy) => ({
  p: [n.p[0] * sx, n.p[1] * sy],
  i: n.i ? [n.i[0] * sx, n.i[1] * sy] : null,
  o: n.o ? [n.o[0] * sx, n.o[1] * sy] : null,
  smooth: !!n.smooth,
});

export function localNodes(shape, c = 0) {
  return pathNodes(shape, c).map((n) => scaleNode(n, shape.width, shape.height));
}

// Every outline's local nodes.
export function localContours(shape) {
  return Array.from({ length: contourCount(shape) }, (_, c) => localNodes(shape, c));
}

// ---------- flattening ----------
function cubicPoints(p0, c1, c2, p3, out) {
  const len = Math.hypot(c1[0] - p0[0], c1[1] - p0[1]) + Math.hypot(c2[0] - c1[0], c2[1] - c1[1]) + Math.hypot(p3[0] - c2[0], p3[1] - c2[1]);
  const n = Math.max(4, Math.min(64, Math.ceil(len / SEG_MM)));
  for (let k = 1; k <= n; k++) {
    const t = k / n, u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    out.push([a * p0[0] + b * c1[0] + c * c2[0] + d * p3[0], a * p0[1] + b * c1[1] + c * c2[1] + d * p3[1]]);
  }
}

export const isCurve = (a, b) => !!(a.o || b.i);

// Points along the path (local mm). A closed path doesn't repeat its first point.
export function flattenNodes(nodes, closed) {
  if (!nodes.length) return [];
  const out = [[...nodes[0].p]];
  const count = closed ? nodes.length : nodes.length - 1;
  for (let k = 0; k < count; k++) {
    const a = nodes[k], b = nodes[(k + 1) % nodes.length];
    if (isCurve(a, b)) cubicPoints(a.p, a.o || a.p, b.i || b.p, b.p, out);
    else out.push([...b.p]);
  }
  if (closed && out.length > 1) out.pop();
  return out;
}

// Point on segment k at t (0..1).
export function segmentPoint(nodes, k, t) {
  const a = nodes[k], b = nodes[(k + 1) % nodes.length];
  if (!isCurve(a, b)) return [a.p[0] + (b.p[0] - a.p[0]) * t, a.p[1] + (b.p[1] - a.p[1]) * t];
  const c1 = a.o || a.p, c2 = b.i || b.p, u = 1 - t;
  const f = (i) => u * u * u * a.p[i] + 3 * u * u * t * c1[i] + 3 * u * t * t * c2[i] + t * t * t * b.p[i];
  return [f(0), f(1)];
}

// Nearest segment and t to a point (local mm): { k, t, dist }.
export function nearestOnPath(nodes, closed, pt) {
  let best = { k: -1, t: 0, dist: Infinity };
  const count = closed ? nodes.length : nodes.length - 1;
  for (let k = 0; k < count; k++) {
    const steps = isCurve(nodes[k], nodes[(k + 1) % nodes.length]) ? 48 : 1;
    let prev = segmentPoint(nodes, k, 0);
    for (let s = 1; s <= steps; s++) {
      const cur = segmentPoint(nodes, k, s / steps);
      const dx = cur[0] - prev[0], dy = cur[1] - prev[1];
      const l2 = dx * dx + dy * dy;
      const q = l2 ? Math.max(0, Math.min(1, ((pt[0] - prev[0]) * dx + (pt[1] - prev[1]) * dy) / l2)) : 0;
      const d = Math.hypot(pt[0] - (prev[0] + q * dx), pt[1] - (prev[1] + q * dy));
      if (d < best.dist) best = { k, t: (s - 1 + q) / steps, dist: d };
      prev = cur;
    }
  }
  return best;
}

// ---------- edits (all on local nodes, return new arrays) ----------
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

// Insert a node on segment k at t, keeping the curve's shape (de Casteljau split).
export function splitSegment(nodes, k, t) {
  const out = nodes.map(cloneNode);
  const a = out[k], bi = (k + 1) % out.length, b = out[bi];
  let node;
  if (!isCurve(a, b)) {
    node = { p: lerp(a.p, b.p, t), i: null, o: null, smooth: false };
  } else {
    const p0 = a.p, c1 = a.o || a.p, c2 = b.i || b.p, p3 = b.p;
    const q0 = lerp(p0, c1, t), q1 = lerp(c1, c2, t), q2 = lerp(c2, p3, t);
    const r0 = lerp(q0, q1, t), r1 = lerp(q1, q2, t);
    const m = lerp(r0, r1, t);
    a.o = q0; b.i = q2;
    node = { p: m, i: r0, o: r1, smooth: true };
  }
  out.splice(k + 1, 0, node);
  return out;
}

// Smooth: handles in line with the neighbours, a third of the way to each.
export function smoothNode(nodes, idx, closed) {
  const out = nodes.map(cloneNode);
  const n = out[idx];
  const prev = idx > 0 ? out[idx - 1] : closed ? out[out.length - 1] : null;
  const next = idx < out.length - 1 ? out[idx + 1] : closed ? out[0] : null;
  const from = prev ? prev.p : n.p, to = next ? next.p : n.p;
  let tx = to[0] - from[0], ty = to[1] - from[1];
  const tl = Math.hypot(tx, ty) || 1;
  tx /= tl; ty /= tl;
  const lp = prev ? Math.hypot(n.p[0] - prev.p[0], n.p[1] - prev.p[1]) / 3 : 0;
  const ln = next ? Math.hypot(next.p[0] - n.p[0], next.p[1] - n.p[1]) / 3 : 0;
  n.i = prev ? [n.p[0] - tx * lp, n.p[1] - ty * lp] : null;
  n.o = next ? [n.p[0] + tx * ln, n.p[1] + ty * ln] : null;
  n.smooth = true;
  return out;
}

export function cornerNode(nodes, idx) {
  const out = nodes.map(cloneNode);
  Object.assign(out[idx], { i: null, o: null, smooth: false });
  return out;
}

// Move a handle; a smooth node keeps its other handle in line (same length as before).
export function moveHandle(nodes, idx, which, pos) {
  const out = nodes.map(cloneNode);
  const n = out[idx];
  n[which] = [...pos];
  const other = which === 'i' ? 'o' : 'i';
  if (n.smooth && n[other]) {
    const len = Math.hypot(n[other][0] - n.p[0], n[other][1] - n.p[1]);
    const dx = n.p[0] - pos[0], dy = n.p[1] - pos[1];
    const d = Math.hypot(dx, dy) || 1;
    n[other] = [n.p[0] + (dx / d) * len, n.p[1] + (dy / d) * len];
  }
  return out;
}

export function moveNodes(nodes, indices, dx, dy) {
  const out = nodes.map(cloneNode);
  for (const k of indices) {
    const n = out[k];
    n.p = [n.p[0] + dx, n.p[1] + dy];
    if (n.i) n.i = [n.i[0] + dx, n.i[1] + dy];
    if (n.o) n.o = [n.o[0] + dx, n.o[1] + dy];
  }
  return out;
}

export function deleteNodes(nodes, indices) {
  const drop = new Set(indices);
  return nodes.filter((_, k) => !drop.has(k)).map(cloneNode);
}

// Open a closed path at node idx: the path now starts and ends there.
export function breakAt(nodes, idx) {
  const rot = [...nodes.slice(idx), ...nodes.slice(0, idx)].map(cloneNode);
  const end = cloneNode(rot[0]);
  rot[0].i = null;
  end.o = null;
  return [...rot, end];
}

// Close an open path; if its ends meet, they become one node.
export function closeNodes(nodes) {
  const out = nodes.map(cloneNode);
  const a = out[0], b = out[out.length - 1];
  if (out.length > 2 && Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1]) < 0.05) {
    a.i = b.i;
    out.pop();
  }
  return out;
}

// ---------- conversions ----------
// Box-filling outlines of the basic shapes as nodes (local mm), with true curves for ellipses
// and rounded corners.
export function shapeToLocalNodes(shape, polygonPoints) {
  const w = shape.width, h = shape.height, hw = w / 2, hh = h / 2;
  const corner = (p) => ({ p, i: null, o: null, smooth: false });
  if (gripOf(shape)) return localOutline(shape).map(corner);
  if (shape.type === 'ellipse') {
    const kx = hw * KAPPA, ky = hh * KAPPA;
    return [
      { p: [hw, 0], i: [hw, -ky], o: [hw, ky], smooth: true },
      { p: [0, hh], i: [kx, hh], o: [-kx, hh], smooth: true },
      { p: [-hw, 0], i: [-hw, ky], o: [-hw, -ky], smooth: true },
      { p: [0, -hh], i: [-kx, -hh], o: [kx, -hh], smooth: true },
    ];
  }
  if (shape.type === 'rect') {
    const r = Math.max(0, Math.min(shape.params.cornerRadius || 0, hw, hh));
    if (r < 0.01) return [[hw, hh], [-hw, hh], [-hw, -hh], [hw, -hh]].map(corner);
    const k = r * KAPPA;
    return [
      { p: [hw, hh - r], i: null, o: [hw, hh - r + k], smooth: false },
      { p: [hw - r, hh], i: [hw - r + k, hh], o: null, smooth: false },
      { p: [-hw + r, hh], i: null, o: [-hw + r - k, hh], smooth: false },
      { p: [-hw, hh - r], i: [-hw, hh - r + k], o: null, smooth: false },
      { p: [-hw, -hh + r], i: null, o: [-hw, -hh + r - k], smooth: false },
      { p: [-hw + r, -hh], i: [-hw + r - k, -hh], o: null, smooth: false },
      { p: [hw - r, -hh], i: null, o: [hw - r + k, -hh], smooth: false },
      { p: [hw, -hh + r], i: [hw, -hh + r - k], o: null, smooth: false },
    ];
  }
  return polygonPoints.map(corner);
}

// Normalise local nodes (mm) into box-relative params; the box is the flattened outline's
// bounds. Returns { cx, cy (local offset of the new centre), width, height, nodes }.
export function normalizeNodes(nodes, closed, more = []) {
  const pts = [nodes, ...more].flatMap((list) => flattenNodes(list, closed || list !== nodes));
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  const width = maxX - minX, height = maxY - minY;
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const nx = (v) => (width ? (v - cx) / width : 0), ny = (v) => (height ? (v - cy) / height : 0);
  const norm = (q) => (q ? [nx(q[0]), ny(q[1])] : null);
  const normList = (list) => list.map((n) => ({ p: norm(n.p), i: norm(n.i), o: norm(n.o), smooth: !!n.smooth }));
  return { cx, cy, width, height, nodes: normList(nodes), more: more.map(normList) };
}

// ---------- fitting curves to a traced outline ----------
// A closed polyline (mm) becomes a few nodes: sharp turns stay corners, the rest is fitted with
// smooth cubic curves (Schneider's method) to within tol mm. Straight stretches stay straight.
export function fitClosedRing(ring, tol = 0.05) {
  let pts = [];
  for (const p of ring) if (!pts.length || Math.hypot(p[0] - pts.at(-1)[0], p[1] - pts.at(-1)[1]) > 1e-6) pts.push(p);
  while (pts.length > 1 && Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]) <= 1e-6) pts.pop();
  const n = pts.length;
  if (n < 3) return pts.map((p) => ({ p: [...p], i: null, o: null, smooth: false }));
  const corners = findCorners(pts);
  const segs = [];
  // Runs between corners (or the whole loop from point 0 when there are none).
  const starts = corners.length ? corners : [0];
  for (let r = 0; r < starts.length; r++) {
    const a = starts[r], b = r + 1 < starts.length ? starts[r + 1] : starts[0] + n;
    const run = [];
    for (let k = a; k <= b; k++) run.push(pts[k % n]);
    let t1, t2;
    if (corners.length) {
      t1 = endTangent(run, false); t2 = endTangent(run, true);
    } else {
      const d = norm2(sub2(pts[1], pts[n - 1]));
      t1 = d; t2 = [-d[0], -d[1]];
    }
    const from = segs.length;
    fitCubic(run, 0, run.length - 1, t1, t2, tol, segs, 0);
    if (corners.length) segs[from].startsRun = true;
  }
  // Node k starts segment k; its in-handle is the end handle of the segment before it.
  const near0 = (h, p) => !h || Math.hypot(h[0] - p[0], h[1] - p[1]) < 1e-9;
  return segs.map((sg, k) => {
    const prev = segs[(k - 1 + segs.length) % segs.length];
    const i = near0(prev.c2, sg.p0) ? null : [...prev.c2];
    const o = near0(sg.c1, sg.p0) ? null : [...sg.c1];
    return { p: [...sg.p0], i, o, smooth: !sg.startsRun && !!(i && o) };
  });
}

// ---------- freehand strokes ----------
// A hand-drawn stroke (mm points, as the mouse moved) becomes a few smooth nodes. `step` is the
// spacing the stroke is evened out to (about 3 screen pixels), `tol` how far the curves may stray
// from it. The wobble of a hand is smoothed away first; sharp turns (over ~60°) stay corners.
// closed: the stroke ends where it started, so the result is a loop.
export function fitFreehand(points, { step = 0.5, tol = 0.3, closed = false } = {}) {
  // Even spacing, so fast and slow mouse moves count the same.
  const raw = [];
  for (const p of points) if (!raw.length || len2(sub2(p, raw.at(-1))) > 1e-6) raw.push(p);
  if (closed && raw.length > 2) raw.push(raw[0]);
  if (raw.length < 2) return raw.map((p) => ({ p: [...p], i: null, o: null, smooth: false }));
  let pts = [raw[0]];
  let carry = 0;
  for (let k = 1; k < raw.length; k++) {
    const a = raw[k - 1], b = raw[k], d = len2(sub2(b, a));
    let at = step - carry;
    while (at <= d) {
      const t = at / d;
      pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      at += step;
    }
    carry = d - (at - step);
  }
  if (len2(sub2(raw.at(-1), pts.at(-1))) > step * 0.3) pts.push(raw.at(-1));
  else pts[pts.length - 1] = raw.at(-1);
  if (closed) pts.pop(); // the loop's last point is its first
  const n = pts.length;
  if (n < 3) return pts.map((p) => ({ p: [...p], i: null, o: null, smooth: false }));
  // Smooth out the wobble (the ends of an open stroke stay put).
  for (let pass = 0; pass < 3; pass++) {
    pts = pts.map((p, k) => {
      if (!closed && (k === 0 || k === n - 1)) return p;
      const a = pts[(k - 1 + n) % n], b = pts[(k + 1) % n];
      return [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4];
    });
  }
  // Sharp turns, judged over a few steps either side so a jittery hand doesn't count.
  const reach = 4;
  const at = (k) => (closed ? pts[(k + n) % n] : pts[Math.max(0, Math.min(n - 1, k))]);
  const turn = pts.map((p, k) => {
    if (!closed && (k < 2 || k > n - 3)) return 0;
    const a = norm2(sub2(p, at(k - reach))), b = norm2(sub2(at(k + reach), p));
    return Math.acos(Math.max(-1, Math.min(1, dot2(a, b))));
  });
  const LIM = 60 * Math.PI / 180;
  const corners = [];
  for (let k = 0; k < n; k++) {
    if (turn[k] < LIM) continue;
    let best = true;
    for (let d = -reach; d <= reach && best; d++) {
      const j = closed ? (k + d + n) % n : k + d;
      if (d && j >= 0 && j < n && (turn[j] > turn[k] || (turn[j] === turn[k] && j < k))) best = false;
    }
    if (best) corners.push(k);
  }
  // Runs between corners (and the ends of an open stroke), each fitted with curves.
  const segs = [];
  let breaks;
  if (closed) breaks = corners.length ? corners : [0];
  else breaks = [...new Set([0, ...corners, n - 1])].sort((a, b) => a - b);
  const runs = closed
    ? breaks.map((a, r) => [a, r + 1 < breaks.length ? breaks[r + 1] : breaks[0] + n])
    : breaks.slice(0, -1).map((a, r) => [a, breaks[r + 1]]);
  for (const [a, b] of runs) {
    const run = [];
    for (let k = a; k <= b; k++) run.push(pts[k % n]);
    if (run.length < 2) continue;
    let t1, t2;
    if (closed && !corners.length) {
      const d = norm2(sub2(pts[1], pts[n - 1]));
      t1 = d; t2 = [-d[0], -d[1]];
    } else {
      t1 = endTangent(run, false); t2 = endTangent(run, true);
    }
    fitCubic(run, 0, run.length - 1, t1, t2, tol, segs, 0);
  }
  if (!segs.length) return [];
  // Node k starts segment k; its in-handle is the end handle of the segment before it.
  const near0 = (h, p) => !h || len2(sub2(h, p)) < 1e-9;
  const isCorner = (p) => corners.some((k) => len2(sub2(pts[k], p)) < 1e-9);
  const nodes = segs.map((sg, k) => {
    const prev = k ? segs[k - 1] : closed ? segs.at(-1) : null;
    const i = prev && !near0(prev.c2, sg.p0) ? [...prev.c2] : null;
    const o = near0(sg.c1, sg.p0) ? null : [...sg.c1];
    return { p: [...sg.p0], i, o, smooth: !!(i && o) && !isCorner(sg.p0) };
  });
  if (!closed) {
    const last = segs.at(-1);
    nodes.push({ p: [...last.p3], i: near0(last.c2, last.p3) ? null : [...last.c2], o: null, smooth: false });
  }
  return nodes;
}

const sub2 = (a, b) => [a[0] - b[0], a[1] - b[1]];
const len2 = (a) => Math.hypot(a[0], a[1]);
const norm2 = (a) => { const l = len2(a) || 1; return [a[0] / l, a[1] / l]; };
const dot2 = (a, b) => a[0] * b[0] + a[1] * b[1];

// Indices of sharp turns: the direction over ~reach mm before and after a point differs by more
// than 40 degrees. Only the sharpest point of each turn is kept.
function findCorners(pts) {
  const n = pts.length;
  let perim = 0;
  for (let k = 0; k < n; k++) perim += len2(sub2(pts[(k + 1) % n], pts[k]));
  const reach = Math.min(0.4, perim / 12);
  const away = (k, dir) => {
    let d = 0, j = k;
    for (let s = 0; s < n - 1; s++) {
      const nj = (j + dir + n) % n;
      d += len2(sub2(pts[nj], pts[j]));
      j = nj;
      if (d >= reach) break;
    }
    return pts[j];
  };
  const turn = pts.map((p, k) => {
    const a = norm2(sub2(p, away(k, -1))), b = norm2(sub2(away(k, 1), p));
    return Math.acos(Math.max(-1, Math.min(1, dot2(a, b))));
  });
  // Also catch sharp corners of sparse outlines (polygons), where the neighbours themselves are far.
  const local = pts.map((p, k) => {
    const a = norm2(sub2(p, pts[(k - 1 + n) % n])), b = norm2(sub2(pts[(k + 1) % n], p));
    return Math.acos(Math.max(-1, Math.min(1, dot2(a, b))));
  });
  const LIM = 40 * Math.PI / 180;
  const out = [];
  for (let k = 0; k < n; k++) {
    const isSparse = len2(sub2(pts[k], pts[(k - 1 + n) % n])) >= reach && len2(sub2(pts[(k + 1) % n], pts[k])) >= reach;
    const v = isSparse ? local[k] : turn[k];
    if (v < LIM) continue;
    // Sharpest within the turn: no neighbour within reach turns more.
    let best = true;
    for (const dir of [-1, 1]) {
      let d = 0, j = k;
      for (let s = 0; s < n - 1 && best; s++) {
        const nj = (j + dir + n) % n;
        d += len2(sub2(pts[nj], pts[j]));
        j = nj;
        if (d > reach) break;
        const vj = turn[j];
        if (vj > v || (vj === v && j < k)) best = false;
      }
    }
    if (best || isSparse) out.push(k);
  }
  return out;
}

// Unit tangent leaving the start of a run (or entering its end, pointing backwards).
function endTangent(run, atEnd) {
  const m = run.length;
  const p0 = atEnd ? run[m - 1] : run[0];
  let q = atEnd ? run[m - 2] : run[1];
  let d = 0;
  for (let s = 1; s < m; s++) {
    q = atEnd ? run[m - 1 - s] : run[s];
    d = len2(sub2(q, p0));
    if (d > 0.15 || s >= 3) break;
  }
  return norm2(sub2(q, p0));
}

function fitCubic(P, first, last, t1, t2, tol, out, depth) {
  const p0 = P[first], p3 = P[last];
  // Straight stretch: every point within tol of the chord.
  let straight = true;
  for (let k = first + 1; k < last && straight; k++) if (distToChord(P[k], p0, p3) > tol) straight = false;
  if (straight || last - first < 2) { out.push({ p0, c1: null, c2: null, p3 }); return; }
  let u = chordParams(P, first, last);
  let bez = generate(P, first, last, u, t1, t2);
  let [err, split] = maxError(P, first, last, bez, u);
  // A curve is kept only if it passes near every point AND never strays from the outline between
  // them (sparse outlines let a curve through every point yet bulge far out in the gaps).
  const follows = () => err < tol && curveError(P, first, last, bez) < tol;
  if (follows()) { out.push(bez); return; }
  if (err < tol * 4) {
    for (let it = 0; it < 6; it++) {
      u = reparam(P, first, last, u, bez);
      bez = generate(P, first, last, u, t1, t2);
      [err, split] = maxError(P, first, last, bez, u);
      if (follows()) { out.push(bez); return; }
    }
  }
  if (depth > 30 || last - first < 3) {
    // No curve fits this short stretch: keep the original straight edges exactly.
    for (let k = first; k < last; k++) out.push({ p0: P[k], c1: null, c2: null, p3: P[k + 1] });
    return;
  }
  split = Math.max(first + 1, Math.min(last - 1, split));
  const tc = norm2(sub2(P[split - 1], P[split + 1]));
  fitCubic(P, first, split, t1, tc, tol, out, depth + 1);
  fitCubic(P, split, last, [-tc[0], -tc[1]], t2, tol, out, depth + 1);
}

// Furthest the curve gets from the outline it replaces, sampled along the curve.
function curveError(P, first, last, bez) {
  let max = 0;
  for (let j = 1; j < 24; j++) {
    const q = bez3(bez, j / 24);
    let d = Infinity;
    for (let k = first; k < last && d > 0; k++) d = Math.min(d, distToChord(q, P[k], P[k + 1]));
    if (d > max) max = d;
  }
  return max;
}

function distToChord(p, a, b) {
  const d = sub2(b, a), l2 = dot2(d, d);
  const t = l2 ? Math.max(0, Math.min(1, dot2(sub2(p, a), d) / l2)) : 0;
  return len2(sub2(p, [a[0] + d[0] * t, a[1] + d[1] * t]));
}

function chordParams(P, first, last) {
  const u = [0];
  for (let k = first + 1; k <= last; k++) u.push(u.at(-1) + len2(sub2(P[k], P[k - 1])));
  const total = u.at(-1) || 1;
  return u.map((v) => v / total);
}

const bez3 = (b, t) => {
  const s = 1 - t;
  return [0, 1].map((i) => s * s * s * b.p0[i] + 3 * s * s * t * b.c1[i] + 3 * s * t * t * b.c2[i] + t * t * t * b.p3[i]);
};

function generate(P, first, last, u, t1, t2) {
  const p0 = P[first], p3 = P[last];
  let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
  for (let k = 0; k < u.length; k++) {
    const t = u[k], s = 1 - t;
    const b0 = s * s * s, b1 = 3 * s * s * t, b2 = 3 * s * t * t, b3 = t * t * t;
    const a1 = [t1[0] * b1, t1[1] * b1], a2 = [t2[0] * b2, t2[1] * b2];
    c00 += dot2(a1, a1); c01 += dot2(a1, a2); c11 += dot2(a2, a2);
    const tmp = sub2(P[first + k], [p0[0] * (b0 + b1) + p3[0] * (b2 + b3), p0[1] * (b0 + b1) + p3[1] * (b2 + b3)]);
    x0 += dot2(a1, tmp); x1 += dot2(a2, tmp);
  }
  const det = c00 * c11 - c01 * c01;
  let al = det ? (x0 * c11 - x1 * c01) / det : 0;
  let ar = det ? (c00 * x1 - c01 * x0) / det : 0;
  const segLen = len2(sub2(p3, p0)), eps = 1e-6 * segLen;
  if (al < eps || ar < eps) al = ar = segLen / 3;
  return { p0, c1: [p0[0] + t1[0] * al, p0[1] + t1[1] * al], c2: [p3[0] + t2[0] * ar, p3[1] + t2[1] * ar], p3 };
}

function maxError(P, first, last, bez, u) {
  let max = 0, at = Math.floor((first + last) / 2);
  for (let k = first + 1; k < last; k++) {
    const d = len2(sub2(bez3(bez, u[k - first]), P[k]));
    if (d > max) { max = d; at = k; }
  }
  return [max, at];
}

function reparam(P, first, last, u, b) {
  return u.map((t, k) => {
    const p = P[first + k], s = 1 - t;
    const q = bez3(b, t);
    const d1 = [0, 1].map((i) => 3 * (s * s * (b.c1[i] - b.p0[i]) + 2 * s * t * (b.c2[i] - b.c1[i]) + t * t * (b.p3[i] - b.c2[i])));
    const d2 = [0, 1].map((i) => 6 * (s * (b.c2[i] - 2 * b.c1[i] + b.p0[i]) + t * (b.p3[i] - 2 * b.c2[i] + b.c1[i])));
    const diff = sub2(q, p);
    const den = dot2(d1, d1) + dot2(diff, d2);
    const nt = den ? t - dot2(diff, d1) / den : t;
    return Math.max(0, Math.min(1, nt));
  });
}
