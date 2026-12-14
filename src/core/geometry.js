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

// Outline in local coordinates (centred, unrotated).
export function localOutline(shape) {
  const { width: w, height: h, params: p } = shape;
  switch (shape.type) {
    case 'rect': return roundedRect(w, h, p.cornerRadius || 0);
    case 'ellipse': {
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
export function localPieces(shape) {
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
  return localRings(shape).map((ring) => ring.map((p) => toWorld(shape, p)));
}

export function worldPieces(shape) {
  return localPieces(shape).map((pc) => ({
    outer: pc.outer.map((p) => toWorld(shape, p)),
    holes: pc.holes.map((r) => r.map((p) => toWorld(shape, p))),
  }));
}

export function toWorld(shape, [lx, ly]) {
  const a = shape.rotation * DEG, c = Math.cos(a), s = Math.sin(a);
  return [shape.x + lx * c - ly * s, shape.y + lx * s + ly * c];
}

export function toLocal(shape, [wx, wy]) {
  const a = -shape.rotation * DEG, c = Math.cos(a), s = Math.sin(a);
  const dx = wx - shape.x, dy = wy - shape.y;
  return [dx * c - dy * s, dx * s + dy * c];
}

export function worldOutline(shape) {
  return localOutline(shape).map((p) => toWorld(shape, p));
}

export function bboxOfPoints(pts) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

// Axis-aligned world box around one or more shapes (open lines include half their width).
export function shapesBBox(shapes) {
  const all = [];
  for (const s of shapes) {
    const pts = worldOutline(s);
    const pad = isClosed(s) || s.params.hairline ? 0 : (s.params.strokeWidth || 0) / 2;
    for (const [x, y] of pts) all.push([x - pad, y - pad], [x + pad, y + pad]);
  }
  return all.length ? bboxOfPoints(all) : null;
}

export function hitTest(shape, pt, tolMm) {
  const pts = worldOutline(shape);
  if (pts.length < 2) return false;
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

function pointInPolygon([x, y], pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function distanceToPolyline(p, pts, closed) {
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
