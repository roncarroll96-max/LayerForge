// CAD engine worker. Loads OpenCascade (via replicad) off the main thread so the UI never freezes,
// and turns the design's shapes into exact solids, then into meshes for the 3D view or a 3MF file.
import opencascade from 'replicad-opencascadejs';
import wasmUrl from 'replicad-opencascadejs/wasm?url';
import {
  setOC, draw, drawCircle, drawEllipse, drawRectangle, drawRoundedRectangle, makeSphere,
  makeLine, assembleWire, makeFace, basicFaceExtrusion, Vector,
} from 'replicad';
import {
  localOutline, localPieces, worldOutline, isClosed, isFilled, hasLine, lineReach, bboxOfPoints, hasPieces, shellOf, shellLayers,
  edgeOf, edgeSize, edgeInset, formOf, formScale, sweepHalf, isCutter, gripOf, threadOf, faceTextOf,
} from '../core/geometry.js';
import { shapePieces, shapeParts, subtractPieces, mergePieces, intersectPieces, piecesArea, growPieces, strokePieces } from '../core/shapeOps.js';
import { createMemo, createIds } from './buildCache.js';
import { cutterSolid, loadManifold, manifoldReady, solidOf, subtractAll } from './meshCut.js';
import { meshFrom, placedThread, threadSolid } from './thread.js';
import { faceTextSolid } from './faceText.js';
import { splitMeshes } from './split.js';
import { findFloating, meshSlabs } from './floating.js';
import { ShapeUtils, Vector2 } from 'three';

const log = (...a) => console.info('[LayerForge] cadWorker:', ...a);
const EPS = 1e-4;

// ---------- what earlier builds made (see buildCache.js) ----------
const { memo, intern, endBuild } = createMemo();
const listId = createIds();

// The keys results are kept under. Every setting that changes a result must be in its key.
//   flatKey:  what the shape covers seen from above, where it stands.
//   solidKey: the solid by itself, wherever it stands (no position, spin or color).
//   worldKey: the solid where it stands, and its colors.
//   tiltKey:  the same, turned over by its tilt.
const flatKey = (s) => (s.flatKey ??= intern(`f|${s.geoKey}|${JSON.stringify([s.noFill, s.stroke, s.x, s.y, s.rotation])}`));
const solidKey = (s) => (s.solidKey ??= intern(`s|${s.geoKey}|${JSON.stringify([
  s.noFill, s.stroke, s.thickness, s.edge, s.shell, s.form, s.thread, s.cut && !!s.thread, s.onFace, s.zFlip, s.revolveData?.pieces, s.revolveData?.angle,
])}`));
const worldKey = (s) => (s.worldKey ??= intern(`w|${solidKey(s)}|${JSON.stringify([
  s.x, s.y, s.z, s.rotation, s.colorId, s.revolveData?.center, s.revolveData?.start, s.sweepData,
])}`));
const tiltKey = (s) => (s.tiltKey ??= intern(`t|${worldKey(s)}|${JSON.stringify(s.tiltData)}`));

let ready = null;
function loadEngine() {
  if (!ready) {
    const t0 = performance.now();
    ready = opencascade({ locateFile: () => wasmUrl }).then((oc) => {
      setOC(oc);
      const ms = Math.round(performance.now() - t0);
      log(`engine loaded in ${ms} ms`);
      return ms;
    });
  }
  return ready;
}

// ---------- 2D outlines ----------
function cleanRing(pts) {
  const clean = [];
  for (const p of pts) {
    const last = clean[clean.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > EPS) clean.push(p);
  }
  if (clean.length > 2 && Math.hypot(clean[0][0] - clean.at(-1)[0], clean[0][1] - clean.at(-1)[1]) <= EPS) clean.pop();
  if (clean.length < 3) throw new Error('needs at least three distinct points');
  return clean;
}

function polyDrawing(pts) {
  const clean = cleanRing(pts);
  let pen = draw(clean[0]);
  for (let i = 1; i < clean.length; i++) pen = pen.lineTo(clean[i]);
  return pen.close();
}

// Pieces (outer + holes) as one drawing.
function piecesDrawing(pieces) {
  let d = null;
  for (const pc of pieces) {
    if (crossesItself(pc.outer)) throw new Error('an outline crosses itself');
    let piece = polyDrawing(pc.outer);
    for (const hole of pc.holes) piece = piece.cut(polyDrawing(hole));
    d = d ? d.fuse(piece) : piece;
  }
  if (!d) throw new Error('it has no outline');
  return d;
}

// One piece (outer + holes, straight edges) as a solid from height z0 to z1. Its face is made
// directly from its edges, which is much quicker than combining drawings.
function pieceSolid(pc, z0, z1) {
  if (crossesItself(pc.outer)) throw new Error('an outline crosses itself');
  const turned = (ring) => ring.reduce((a, p, i) => { const q = ring[(i + 1) % ring.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) > 0;
  const wire = (ring, ccw) => {
    const pts = cleanRing(ring).map(([x, y]) => [x, y, z0]);
    if (turned(ring) !== ccw) pts.reverse();
    return assembleWire(pts.map((p, i) => makeLine(p, pts[(i + 1) % pts.length])));
  };
  const face = makeFace(wire(pc.outer, true), pc.holes.map((h) => wire(h, false)));
  return basicFaceExtrusion(face, new Vector([0, 0, z1 - z0]));
}

function shapeDrawing(s) {
  const { width: w, height: h, params: p } = s;
  // An open line: its printed area (line width, round ends), already in world position.
  if (!isClosed(s)) return piecesDrawing(shapePieces(s));
  if (s.type === 'text' && !(p.pieces || []).length) throw new Error('it has no text');
  let d;
  if (s.type === 'rect') {
    const r = Math.min(p.cornerRadius || 0, w / 2 - 0.001, h / 2 - 0.001);
    d = r > 0.01 ? drawRoundedRectangle(w, h, r) : drawRectangle(w, h);
  } else if (s.type === 'ellipse' && !gripOf(s)) {
    if (Math.abs(w - h) < 1e-6) d = drawCircle(w / 2);
    else if (w > h) d = drawEllipse(w / 2, h / 2);
    else d = drawEllipse(h / 2, w / 2).rotate(90, [0, 0]);
  } else if (hasPieces(s)) {
    d = piecesDrawing(localPieces(s));
  } else {
    const pts = localOutline(s);
    if (crossesItself(pts)) throw new Error('its outline crosses itself; move a point so the edges no longer cross');
    d = polyDrawing(pts);
  }
  if (s.rotation) d = d.rotate(s.rotation, [0, 0]);
  return d.translate([s.x, s.y]);
}

// True if any two non-neighbouring edges of a closed outline intersect.
function crossesItself(pts) {
  const n = pts.length;
  const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // first and last edges share a corner
      const c = pts[j], d = pts[(j + 1) % n];
      const d1 = orient(a, b, c), d2 = orient(a, b, d), d3 = orient(c, d, a), d4 = orient(c, d, b);
      if (((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) && ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS))) return true;
    }
  }
  return false;
}

function footprint(s) {
  // A revolved or swept shape stands on its own footprint, given with it (see modelBuilder).
  if (s.revolveData) {
    const { center: [cx, cy], rmax } = s.revolveData;
    return { minX: cx - rmax, minY: cy - rmax, maxX: cx + rmax, maxY: cy + rmax };
  }
  if (s.sweepData) {
    const b = bboxOfPoints(s.sweepData.rings.flat());
    const pad = s.sweepData.width / 2;
    return { minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad };
  }
  const b = bboxOfPoints(worldOutline(s));
  const pad = lineReach(s);
  return { minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad };
}

const boxesOverlap = (a, b) => a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;

// ---------- meshes ----------
function previewMesh(shape) {
  const m = shape.mesh({ tolerance: 0.05, angularTolerance: 0.3 });
  return { vertices: new Float32Array(m.vertices), normals: new Float32Array(m.normals), triangles: new Uint32Array(m.triangles) };
}

// Export meshes are welded (shared corners merged) so slicers see one closed surface.
function exportMesh(shape) {
  const m = shape.mesh({ tolerance: 0.01, angularTolerance: 0.1 });
  return welded(m.vertices, m.triangles);
}

function welded(vertices, triangles) {
  const m = { vertices, triangles };
  const count = m.vertices.length / 3;
  const remap = new Uint32Array(count);
  const pos = [];
  // Corners rounded to 0.1 µm, found again through a hash table of indexes.
  const q = new Float64Array(count * 3);
  for (let i = 0; i < q.length; i++) q[i] = Math.round(m.vertices[i] * 1e4);
  let size = 16;
  while (size < count * 2) size *= 2;
  const table = new Int32Array(size).fill(-1); // slot -> first corner with those coordinates
  for (let i = 0; i < count; i++) {
    const x = q[i * 3], y = q[i * 3 + 1], z = q[i * 3 + 2];
    let slot = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & (size - 1);
    for (;;) {
      const j = table[slot];
      if (j < 0) {
        table[slot] = i;
        remap[i] = pos.length / 3;
        pos.push(m.vertices[i * 3], m.vertices[i * 3 + 1], m.vertices[i * 3 + 2]);
        break;
      }
      if (q[j * 3] === x && q[j * 3 + 1] === y && q[j * 3 + 2] === z) { remap[i] = remap[j]; break; }
      slot = (slot + 1) & (size - 1);
    }
  }
  const tris = [];
  for (let i = 0; i < m.triangles.length; i += 3) {
    const a = remap[m.triangles[i]], b = remap[m.triangles[i + 1]], c = remap[m.triangles[i + 2]];
    if (a !== b && b !== c && a !== c) tris.push(a, b, c);
  }
  return { positions: new Float32Array(pos), triangles: new Uint32Array(tris) };
}

// ---------- imported meshes ----------
const meshStore = new Map(); // meshId -> { positions, triangles } (local: centred, bottom at 0)

// Local mesh -> world: stretch to the shape's box and height, turn, move. A face-down model
// (`flip`, with x and rotation already mirrored) is turned over: local x and height run backwards,
// which is a half turn, so the triangles keep facing out.
function placeMesh(s, local) {
  const nat = s.params.natural;
  const kx = s.width / nat.w, ky = s.height / nat.h, kz = s.thickness / nat.d;
  const a = (s.rotation || 0) * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a);
  const out = new Float32Array(local.length);
  const fx = s.flip ? -1 : 1;
  for (let i = 0; i < local.length; i += 3) {
    const x = fx * local[i] * kx, y = local[i + 1] * ky;
    out[i] = s.x + x * c - y * sn;
    out[i + 1] = s.y + x * sn + y * c;
    out[i + 2] = s.flip ? s.z + s.thickness - local[i + 2] * kz : s.z + local[i + 2] * kz;
  }
  // A mirrored stretch (negative size) would turn the mesh inside out.
  return out;
}

// Preview: every triangle gets its own corners and face normal, so edges stay crisp.
function flatShaded(pos, tris) {
  const vertices = new Float32Array(tris.length * 3);
  const normals = new Float32Array(tris.length * 3);
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    for (let k = 0; k < 3; k++) {
      const src = tris[t + k] * 3, dst = (t + k) * 3;
      vertices[dst] = pos[src]; vertices[dst + 1] = pos[src + 1]; vertices[dst + 2] = pos[src + 2];
      normals[dst] = nx; normals[dst + 1] = ny; normals[dst + 2] = nz;
    }
  }
  const triangles = new Uint32Array(tris.length);
  for (let i = 0; i < triangles.length; i++) triangles[i] = i;
  return { vertices, normals, triangles };
}

// Preview of threads and what they cut: smooth where faces meet at a slight angle (round sides), crisp
// at real edges.
function smoothShaded({ positions: pos, triangles: tris }) {
  const out = flatShaded(pos, tris), { vertices: v, normals: n } = out, around = new Map();
  const id = (i) => `${Math.round(v[i * 3] * 1e3)},${Math.round(v[i * 3 + 1] * 1e3)},${Math.round(v[i * 3 + 2] * 1e3)}`;
  const area = (t) => { const [a, b, c] = [t * 9, t * 9 + 3, t * 9 + 6], u = [0, 1, 2].map((k) => v[b + k] - v[a + k]), w = [0, 1, 2].map((k) => v[c + k] - v[a + k]); return Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]); };
  const areas = Float32Array.from({ length: tris.length / 3 }, (_, t) => area(t)), ids = [];
  for (let i = 0; i < tris.length; i++) { const k = id(i); ids.push(k); const l = around.get(k); if (l) l.push(i); else around.set(k, [i]); }
  const soft = new Float32Array(n.length);
  for (let i = 0; i < tris.length; i++) {
    let x = 0, y = 0, z = 0;
    for (const j of around.get(ids[i])) {
      if (n[i * 3] * n[j * 3] + n[i * 3 + 1] * n[j * 3 + 1] + n[i * 3 + 2] * n[j * 3 + 2] < 0.85) continue;
      const w = areas[Math.floor(j / 3)];
      x += n[j * 3] * w; y += n[j * 3 + 1] * w; z += n[j * 3 + 2] * w;
    }
    const len = Math.hypot(x, y, z);
    soft.set(len > 1e-12 ? [x / len, y / len, z / len] : [n[i * 3], n[i * 3 + 1], n[i * 3 + 2]], i * 3);
  }
  return { ...out, normals: soft };
}

function meshBox(p) {
  const b = { minX: Infinity, minY: Infinity, z0: Infinity, maxX: -Infinity, maxY: -Infinity, z1: -Infinity };
  for (let i = 0; i < p.length; i += 3) {
    b.minX = Math.min(b.minX, p[i]); b.maxX = Math.max(b.maxX, p[i]);
    b.minY = Math.min(b.minY, p[i + 1]); b.maxY = Math.max(b.maxY, p[i + 1]);
    b.z0 = Math.min(b.z0, p[i + 2]); b.z1 = Math.max(b.z1, p[i + 2]);
  }
  return b;
}
const within = (a, b, m = 0.01) => a.minX > b.minX - m && a.maxX < b.maxX + m && a.minY > b.minY - m && a.maxY < b.maxY + m;

// ---------- overlapping shapes: trimmed in 2D, height band by height band ----------
// Where shapes overlap, the one higher in the stack wins. Doing that with exact 3D booleans
// takes about half a second per pair, which is far too slow for imported art with dozens of
// overlapping layers. Instead, for each height band (between consecutive shape tops/bottoms)
// the visible area of every shape is worked out in 2D with Clipper (painter's rule: each shape
// minus everything above it), areas are merged per color, and each color's area is extruded
// straight into triangles. Shapes that overlap nothing stay exact CAD solids.

// Several indexed meshes as one.
function concatMeshes(meshes) {
  const positions = new Float32Array(meshes.reduce((n, m) => n + m.positions.length, 0));
  const triangles = new Uint32Array(meshes.reduce((n, m) => n + m.triangles.length, 0));
  let p = 0, t = 0;
  for (const m of meshes) {
    const base = p / 3;
    positions.set(m.positions, p);
    for (let i = 0; i < m.triangles.length; i++) triangles[t + i] = m.triangles[i] + base;
    p += m.positions.length;
    t += m.triangles.length;
  }
  return { positions, triangles };
}

// Closed prism mesh (caps + walls, shared corners) for pieces between z0 and z1.
function prismMesh(pieces, z0, z1) {
  const { xy, upper, triangles } = prismPlan(pieces);
  const positions = new Float32Array(upper.length * 3);
  for (let i = 0; i < upper.length; i++) {
    positions[i * 3] = xy[i * 2];
    positions[i * 3 + 1] = xy[i * 2 + 1];
    positions[i * 3 + 2] = upper[i] ? z1 : z0;
  }
  return { positions, triangles };
}

// The part of a prism that doesn't depend on its height: corners, which of them are at the top,
// and triangles. Worked out once per piece list.
const prismPlans = new WeakMap();
function prismPlan(pieces) {
  let plan = prismPlans.get(pieces);
  if (plan) return plan;
  const xy = [];
  const upper = [];
  const tris = [];
  const area2 = (r) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a; };
  for (const pc of pieces) {
    const outer = area2(pc.outer) < 0 ? pc.outer.slice().reverse() : pc.outer;
    const holes = pc.holes.map((h) => (area2(h) > 0 ? h.slice().reverse() : h));
    const rings = [outer, ...holes];
    const corners = []; // per cap corner: its bottom index and its ring's length (top = bottom + length)
    for (const ring of rings) {
      const n = ring.length, b = upper.length, t = b + n;
      for (const [x, y] of ring) { xy.push(x, y); upper.push(0); }
      for (const [x, y] of ring) { xy.push(x, y); upper.push(1); }
      // walls: outer counter-clockwise and holes clockwise, so normals point out of the solid
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        tris.push(b + i, b + j, t + j, b + i, t + j, t + i);
        corners.push([b + i, n]);
      }
    }
    // caps: triangulate once, map triangle corners back to ring vertices
    const faces = ShapeUtils.triangulateShape(outer.map(([x, y]) => new Vector2(x, y)), holes.map((h) => h.map(([x, y]) => new Vector2(x, y))));
    for (const f of faces) {
      const [a, b, c] = f.map((k) => corners[k]);
      tris.push(a[0] + a[1], b[0] + b[1], c[0] + c[1]);
      tris.push(a[0], c[0], b[0]);
    }
  }
  plan = { xy: new Float64Array(xy), upper: new Uint8Array(upper), triangles: new Uint32Array(tris) };
  prismPlans.set(pieces, plan);
  return plan;
}

// Do two regions (see regionOf) cover the same area? Parts they share are left out first.
function sameRegion(a, b) {
  if (a.id === b.id) return true;
  const inA = new Set(a.parts), inB = new Set(b.parts);
  const onlyA = a.parts.filter((p) => !inB.has(p)).flat(), onlyB = b.parts.filter((p) => !inA.has(p)).flat();
  // Different sizes can't be the same area; that settles most cases without any clipping.
  if (Math.abs(piecesArea(onlyA) - piecesArea(onlyB)) >= 1e-6) return false;
  return piecesArea(subtractPieces(onlyA, onlyB)) + piecesArea(subtractPieces(onlyB, onlyA)) < 1e-6;
}

const boxes = new WeakMap();
function boxOf(pieces) {
  let b = boxes.get(pieces);
  if (!b) boxes.set(pieces, b = bboxOfPoints(pieces.flatMap((pc) => pc.outer)));
  return b;
}
// Outlines that only touch belong together too, hence the margin (mm).
const boxesTouch = (a, b, m = 0.002) => a.minX <= b.maxX + m && b.minX <= a.maxX + m && a.minY <= b.maxY + m && b.minY <= a.maxY + m;

// The union of several piece lists as { id, parts }. Lists that are nowhere near each other are
// merged apart, one part per cluster, so moving one shape only redoes the cluster it is in.
function regionOf(lists) {
  const cluster = lists.map((_, i) => i);
  const root = (i) => { while (cluster[i] !== i) i = cluster[i] = cluster[cluster[i]]; return i; };
  for (let i = 0; i < lists.length; i++) {
    for (let j = i + 1; j < lists.length; j++) if (boxesTouch(boxOf(lists[i]), boxOf(lists[j]))) cluster[root(j)] = root(i);
  }
  const members = new Map();
  lists.forEach((list, i) => { const r = root(i); members.set(r, [...(members.get(r) || []), list]); });
  const parts = [...members.values()]
    .map((group) => memo(`merge|${group.map(listId)}`, () => mergePieces(...group)))
    .filter((p) => p.length);
  return { id: parts.map(listId).join(), parts };
}

// items: [{ s, pieces, z0, z1 }] in stack order. Returns [{ colorId, layerId, mesh }]
// (kept apart per layer, so the exploded view can lift each layer; the meshes are remembered).
function bandMeshes(items, cut3d = null, quality = 'preview') {
  const zs = [...new Set(items.flatMap((it) => [it.z0, it.z1]).map((z) => Math.round(z / EPS) * EPS))].sort((x, y) => x - y);
  const perColor = new Map(); // `colorId|layerId` -> [{ z0, z1, region }] (consecutive identical bands merged)
  const keyOf = (it) => `${it.cutter ? CUT_ID : it.colorId}|${it.s.layerId ?? ''}`;
  let lastBand = '';
  let regions = null; // [key, region] of the band before
  for (let k = 0; k + 1 < zs.length; k++) {
    const za = zs[k], zb = zs[k + 1];
    if (zb - za <= EPS) continue;
    const all = items.filter((it) => it.z0 <= za + EPS && it.z1 >= zb - EPS);
    if (!all.length) continue;
    const band = all.map((it) => `${keyOf(it)}|${listId(it.pieces)}`).join(';');
    if (band !== lastBand) {
      lastBand = band;
      // Cutters print nothing: everything else loses their area in this band. Their own area is
      // kept apart (CUT_ID) so the preview can show them as see-through ghosts.
      const cutters = all.filter((it) => it.cutter);
      const active = all.filter((it) => !it.cutter);
      const vis = new Map();
      const add = (it, pieces) => { const key = keyOf(it); vis.set(key, [...(vis.get(key) || []), pieces]); };
      for (const it of cutters) add(it, it.pieces);
      for (let i = active.length - 1; i >= 0; i--) {
        const it = active[i];
        // Only what reaches this shape matters: cutters, and shapes higher in the stack.
        const above = [...cutters, ...active.slice(i + 1)].filter((o) => boxesTouch(boxOf(o.pieces), boxOf(it.pieces))).map((o) => o.pieces);
        const v = above.length ? memo(`trim|${listId(it.pieces)}|${above.map(listId)}`, () => subtractPieces(it.pieces, above.flat())) : it.pieces;
        if (v.length) add(it, v);
      }
      regions = [...vis].map(([key, lists]) => [key, regionOf(lists)]);
    }
    for (const [key, region] of regions) {
      if (!region.parts.length) continue;
      const slabs = perColor.get(key) || [];
      const last = slabs[slabs.length - 1];
      if (last && Math.abs(last.z1 - za) <= EPS && sameRegion(last.region, region)) last.z1 = zb;
      else slabs.push({ z0: za, z1: zb, region });
      perColor.set(key, slabs);
    }
  }
  const out = [];
  // One mesh per color and layer: a stepped shape is many slabs, and a mesh each is slow to show.
  for (const [key, slabs] of perColor) {
    const [colorId, layerId] = key.split('|');
    const cuts = cut3d && colorId !== CUT_ID ? cut3d : null;
    const plan = slabs.map((sl) => `${sl.z0},${sl.z1},${sl.region.id}`).join(';');
    // Kept for a couple of builds only: these are the biggest results, and the parts they are
    // put together from are kept longer.
    const mesh = memo(`slabs|${quality}|${cuts?.key ?? ''}|${plan}`, () => finish(concatMeshes(
      slabs.flatMap((sl) => sl.region.parts.map((pieces) => slabMesh(pieces, sl.z0, sl.z1, cuts, quality))),
    ), quality), 2);
    if (mesh.triangles.length) out.push({ colorId, layerId: layerId || null, mesh });
  }
  return out;
}

function slabMesh(pieces, z0, z1, cuts, quality) {
  if (!cuts?.reaching(boxOf(pieces), z0, z1).length) return prismMesh(pieces, z0, z1);
  try {
    return cutSlab(pieces, z0, z1, cuts, quality);
  } catch (err) {
    log('3D cut failed on a slab, left uncut:', err?.message || err);
    return prismMesh(pieces, z0, z1);
  }
}

// A slab a tilted cutter reaches: the pieces it touches are made CAD solids and cut exactly.
function cutSlab(pieces, z0, z1, cuts, quality) {
  return memo(`cutslab|${quality}|${listId(pieces)}|${z0}|${z1}|${cuts.key}`, () => concatMeshes(pieces.map((pc) => {
    const by = cuts.reaching(bboxOfPoints(pc.outer), z0, z1);
    return by.length ? meshOf(cutBy(pieceSolid(pc, z0, z1), by), quality) : prismMesh([pc], z0, z1);
  })));
}

// (simplify tidies the solid for more CAD work; it is only going to be meshed.)
const cutBy = (solid, cutters) => cutters.reduce((out, c) => out.cut(c.solid, { simplify: false }), solid);

// An indexed mesh as the build hands it over: as it is for export, flat-shaded for the preview.
// (indexed: how its corners were connected, for cutting it further. Slabs that touch share corners.)
const finish = (mesh, quality) => (quality === 'export' ? mesh : { ...flatShaded(mesh.positions, mesh.triangles), indexed: mesh });

const partsOf = (s) => memo(`parts|${flatKey(s)}|${s.colorId}`, () => shapeParts(s));

// What an item prints, seen from above (worked out once, when first needed).
const itemPieces = (it) => (it.pieces ??= memo(`pieces|${flatKey(it.s)}`, () => shapePieces(it.s)));

// True when two items (seen from above) share real area, not just their boxes.
function areasOverlap(a, b) {
  try {
    const pa = itemPieces(a), pb = itemPieces(b);
    return memo(`overlap|${listId(pa)}|${listId(pb)}`, () => piecesArea(intersectPieces(pa, pb)) > 0.01);
  } catch {
    return true;
  }
}

// A shelled shape (see geometry.js: shape.shell) as height bands, per color it prints: a floor
// and a ceiling of the full area (whichever the shell keeps), and between them only the walls, the
// area less the area grown inward by the wall thickness. Returns [] when nothing is hollow (the
// inside is narrower than two walls), so the shape is built solid.
function shellItems(s, base, wall, { floor, ceiling }) {
  const parts = isClosed(s) && (isFilled(s) || hasLine(s)) ? partsOf(s) : [];
  const total = itemPieces({ s });
  const inner = growPieces(total, -wall, 'sharp');
  if (!total.length || piecesArea(inner) < 0.01) return [];
  const out = [];
  const z0 = base.z0, z1 = base.z1;
  for (const part of parts) {
    const ring = subtractPieces(part.pieces, inner);
    const band = (a, b, pieces) => { if (b - a > EPS && pieces.length) out.push({ ...base, z0: a, z1: b, colorId: part.colorId, pieces, parts: true }); };
    band(z0, z0 + floor, part.pieces);
    band(z0 + floor, z1 - ceiling, ring);
    band(z1 - ceiling, z1, part.pieces);
  }
  return out;
}

// ---------- edges: fillet / chamfer (see geometry.js: shape.edge) ----------
// A plain, simple shape that overlaps nothing gets an exact CAD fillet or chamfer on its top/bottom
// outline. Anything else (overlaps, lines, shells, detailed outlines, or a fillet the CAD engine can't make) is
// built in fine height steps instead, the outline pulled in a little more on each one, as a
// slicer would print it anyway.
const EDGE_STEP = { preview: 0.2, export: 0.1 };

// The CAD engine's fillet slows down sharply with the number of outline edges (about a second
// at 200, far longer for traced art), and every edit in 3D rebuilds it. Detailed outlines
// therefore go in steps, which take milliseconds whatever the detail.
const EXACT_EDGE_MAX_POINTS = 64;
function exactEdgeOk(s) {
  if (s.type === 'rect' || (s.type === 'ellipse' && !gripOf(s))) return true;
  const n = hasPieces(s)
    ? (s.params.pieces || []).reduce((sum, pc) => sum + pc.outer.length + pc.holes.reduce((m, h) => m + h.length, 0), 0)
    : localOutline(s).length;
  return n <= EXACT_EDGE_MAX_POINTS;
}

// Height cuts of an edged shape (local, 0 = its bottom): fine steps through the rounded or
// bevelled parts, one band for the straight middle. Returns [{ z0, z1, inset }].
function edgeSteps(edge, t, step) {
  const size = edgeSize(edge, t);
  const n = Math.max(1, Math.min(64, Math.ceil(size / step)));
  const cuts = new Set([0, t]);
  for (let k = 0; k <= n; k++) {
    if (edge.where !== 'top') cuts.add((size * k) / n);
    if (edge.where !== 'bottom') cuts.add(t - (size * k) / n);
  }
  const zs = [...cuts].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i + 1 < zs.length; i++) {
    if (zs[i + 1] - zs[i] > EPS) out.push({ z0: zs[i], z1: zs[i + 1], inset: edgeInset(edge, t, (zs[i] + zs[i + 1]) / 2) });
  }
  return out;
}

// One shape's items, cut into edge steps: each keeps what it prints, inside the pulled-in outline.
function edgeItems(s, own, edge, step) {
  const total = itemPieces({ s });
  const inner = new Map();
  const insetOf = (d) => { if (!inner.has(d)) inner.set(d, growPieces(total, -d, 'round')); return inner.get(d); };
  const out = [];
  for (const st of edgeSteps(edge, s.thickness, step)) {
    const z0 = s.z + st.z0, z1 = s.z + st.z1;
    for (const it of own) {
      const a = Math.max(z0, it.z0), b = Math.min(z1, it.z1);
      if (b - a <= EPS) continue;
      const pieces = st.inset > EPS ? intersectPieces(itemPieces(it), insetOf(st.inset)) : itemPieces(it);
      if (pieces.length) out.push({ ...it, z0: a, z1: b, pieces, parts: true, stepped: true, edge: undefined });
    }
  }
  return out;
}

// The exact version: fillet or chamfer the solid's outline edges at its top and/or bottom.
function edgeSolid(solid, it) {
  const { edge } = it;
  const t = it.z1 - it.z0;
  // A fillet the full height (or half each, for both) leaves no side face: the CAD engine can't
  // make that, so stay just short of it.
  const size = Math.min(edgeSize(edge, t), (edge.where === 'both' ? t / 2 : t) - 0.01);
  if (!(size > 0.01)) throw new Error('too small');
  const at = (z) => (f) => f.inPlane('XY', z);
  const finder = edge.where === 'top' ? at(it.z1) : edge.where === 'bottom' ? at(it.z0) : (e) => e.either([at(it.z0), at(it.z1)]);
  return edge.kind === 'chamfer' ? solid.chamfer(size, finder) : solid.fillet(size, finder);
}

// ---------- profiled shapes: forms, revolve, sweep (see geometry.js) ----------
// Each is built from its cross-section at each height: fine steps through the parts that change,
// like a slicer, or an exact CAD solid where one is quick to make (round forms, simple revolves).
const CUT_ID = '__cut';
const MAX_STEPS = 300;

const isProfiled = (s) => !!(formOf(s) || s.revolveData || s.sweepData);

// Heights (local, 0..t) to cut a profiled shape at.
function profileCuts(s, step) {
  const t = s.thickness;
  const sd = s.sweepData;
  if (sd && sd.profile === 'square') return [0, t];
  const n = Math.max(1, Math.min(MAX_STEPS, Math.ceil(t / step)));
  const cuts = new Set();
  for (let k = 0; k <= n; k++) cuts.add((t * k) / n);
  // A revolve's corners get a cut of their own, so its flat faces stay exactly where they are.
  for (const pc of s.revolveData?.pieces || []) for (const ring of [pc.outer, ...pc.holes]) for (const [, h] of ring) cuts.add(h * t);
  return [...cuts].sort((a, b) => a - b);
}

// Polygon circle (or a slice of one, for part turns) of radius r around c.
function circlePoints(c, r, a0 = 0, sweep = 360) {
  const n = Math.max(24, Math.min(256, Math.ceil((2 * Math.PI * r) / 0.4)));
  const full = sweep >= 360 - 1e-6;
  const count = full ? n : Math.max(2, Math.ceil((n * sweep) / 360));
  const pts = [];
  for (let i = 0; i < (full ? count : count + 1); i++) {
    const a = ((a0 + (sweep * i) / count) * Math.PI) / 180;
    pts.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]);
  }
  if (!full) pts.push(c);
  return pts;
}

// Where a horizontal line at height h crosses a revolve profile: radius intervals [r0, r1].
function revolveIntervals(rd, h) {
  const xs = [];
  for (const pc of rd.pieces) {
    for (const ring of [pc.outer, ...pc.holes]) {
      for (let i = 0; i < ring.length; i++) {
        const [x1, y1] = ring[i], [x2, y2] = ring[(i + 1) % ring.length];
        if ((y1 <= h && y2 > h) || (y2 <= h && y1 > h)) xs.push(x1 + ((h - y1) / (y2 - y1)) * (x2 - x1));
      }
    }
  }
  xs.sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i + 1 < xs.length; i += 2) {
    const a = xs[i], b = xs[i + 1];
    // Folded onto one side of the axis: a stretch crossing it fills from the axis out.
    if (a >= 0) out.push([a, b]);
    else if (b <= 0) out.push([-b, -a]);
    else out.push([0, Math.max(-a, b)]);
  }
  return out;
}

const scalePieces = (pieces, c, f) => pieces.map((pc) => {
  const m = (ring) => ring.map(([x, y]) => [c[0] + (x - c[0]) * f, c[1] + (y - c[1]) * f]);
  return { outer: m(pc.outer), holes: pc.holes.map(m) };
});

// Cross-section of a profiled shape at local height z: [{ colorId, pieces }] (world mm).
function profiledSection(s, z, cache) {
  const t = s.thickness;
  const u = s.zFlip ? 1 - z / t : z / t;
  const rd = s.revolveData;
  if (rd) {
    let rings = [];
    for (const [r0, r1] of revolveIntervals(rd, z / t)) {
      if (r1 - r0 < 1e-4) continue;
      const outer = circlePoints(rd.center, r1);
      rings = mergePieces(rings, r0 > 1e-4 ? subtractPieces([{ outer, holes: [] }], [{ outer: circlePoints(rd.center, r0), holes: [] }]) : [{ outer, holes: [] }]);
    }
    if (rings.length && rd.angle < 360 - 1e-6) rings = intersectPieces(rings, [{ outer: circlePoints(rd.center, rd.rmax * 1.2 + 1, rd.start, rd.angle), holes: [] }]);
    return [{ colorId: s.colorId, pieces: rings }];
  }
  const sd = s.sweepData;
  if (sd) {
    const half = (sd.width / 2) * sweepHalf(sd.profile, sd.flip ? 1 - z / t : z / t);
    if (half < 1e-3) return [];
    const cap = sd.profile === 'square' ? 'butt' : 'round';
    return [{ colorId: s.colorId, pieces: strokePieces(sd.rings, sd.open, half * 2, { join: 'round', cap }) }];
  }
  const f = formScale(formOf(s), u);
  if (f < 1e-3) return [];
  cache.parts ??= isClosed(s) && (isFilled(s) || hasLine(s)) ? partsOf(s) : [];
  return cache.parts.map((p) => ({ colorId: p.colorId, pieces: scalePieces(p.pieces, [s.x, s.y], f) }));
}

// A profiled shape in steps: items for the band builder (one per band and color). A shell keeps
// only walls between its floor and ceiling, measured across at each height.
function profiledItems(s, base, step) {
  const shell = shellOf(s);
  const layers = shell && shellLayers(shell, s.thickness);
  const cuts = profileCuts(s, step);
  const cache = {};
  const out = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = cuts[i], b = cuts[i + 1];
    if (b - a <= EPS) continue;
    const mid = (a + b) / 2;
    let parts = profiledSection(s, mid, cache).filter((p) => p.pieces.length);
    if (!parts.length) continue;
    if (layers && mid > layers.floor && mid < s.thickness - layers.ceiling) {
      const total = mergePieces(...parts.map((p) => p.pieces));
      const inner = growPieces(total, -shell.wall, 'sharp');
      if (piecesArea(inner) > 0.01) parts = parts.map((p) => ({ ...p, pieces: subtractPieces(p.pieces, inner) })).filter((p) => p.pieces.length);
    }
    for (const p of parts) out.push({ ...base, z0: s.z + a, z1: s.z + b, colorId: p.colorId, pieces: p.pieces, parts: true, stepped: true });
  }
  return out;
}

// Exact CAD solids for profiled shapes, where one is quick and sure to work; null otherwise.
function profiledExact(s) {
  if (shellOf(s) || s.sweepData) return null;
  const t = s.thickness, z0 = s.z;
  const rd = s.revolveData;
  if (rd) {
    const n = rd.pieces.reduce((m, pc) => m + pc.outer.length + pc.holes.reduce((k, h) => k + h.length, 0), 0);
    if (n > 120) return null;
    // The profile in (radius, height mm), folded onto the positive side of the axis.
    const scaled = rd.pieces.map((pc) => {
      const m = (ring) => ring.map(([r, h]) => [r, h * t]);
      return { outer: m(pc.outer), holes: pc.holes.map(m) };
    });
    const big = rd.rmax * 2 + 10;
    const right = intersectPieces(scaled, [{ outer: [[0, -1], [big, -1], [big, t + 1], [0, t + 1]], holes: [] }]);
    const left = intersectPieces(scaled, [{ outer: [[-big, -1], [0, -1], [0, t + 1], [-big, t + 1]], holes: [] }])
      .map((pc) => ({ outer: pc.outer.map(([r, h]) => [-r, h]).reverse(), holes: pc.holes.map((hh) => hh.map(([r, h]) => [-r, h]).reverse()) }));
    const profile = mergePieces(right, left);
    if (!profile.length) return null;
    return () => {
      let solid = piecesDrawing(profile).sketchOnPlane('XZ').revolve([0, 0, 1], { origin: [0, 0, 0], angle: rd.angle });
      if (rd.start) solid = solid.rotate(rd.start, [0, 0, 0], [0, 0, 1]);
      return solid.translate([rd.center[0], rd.center[1], z0]);
    };
  }
  const form = formOf(s);
  if (!form || hasLine(s) || !isFilled(s)) return null;
  const round = s.type === 'ellipse' && !gripOf(s) && Math.abs(s.width - s.height) < 1e-6;
  const R = s.width / 2;
  if (round) {
    const top = formScale(form, s.zFlip ? 0 : 1) * R, bottom = formScale(form, s.zFlip ? 1 : 0) * R;
    if (form.kind === 'taper') {
      return () => {
        // Half the cone's side view, from the axis out; a point (radius 0) drops a corner.
        const pts = [[0, 0], [bottom, 0], [top, t], [0, t]]
          .filter((p, i, a) => i === 0 || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > 1e-6)
          .filter((p, i, a) => i < a.length - 1 || Math.hypot(p[0] - a[0][0], p[1] - a[0][1]) > 1e-6);
        return polyDrawing(pts).sketchOnPlane('XZ').revolve([0, 0, 1], { origin: [0, 0, 0] }).translate([s.x, s.y, z0]);
      };
    }
    if (form.kind === 'sphere' && Math.abs(t - s.width) < 1e-6) {
      return () => makeSphere(R).translate([s.x, s.y, z0 + R]);
    }
    if (form.kind === 'dome' && Math.abs(t - R) < 1e-6) {
      return () => {
        const ball = makeSphere(R);
        const cutBox = drawRectangle(4 * R, 4 * R).sketchOnPlane('XY', -2 * R).extrude(2 * R);
        return ball.cut(cutBox).rotate(s.zFlip ? 180 : 0, [0, 0, 0], [1, 0, 0]).translate([s.x, s.y, z0 + (s.zFlip ? R : 0)]);
      };
    }
  }
  return null;
}

// ---------- tilted shapes and 3D cuts (see geometry.js: shape.tilt) ----------
// A tilted shape can't be cut in flat height bands, so it is made as exact CAD solids, turned into
// place, and cut with real 3D booleans: a tilted cutter cuts whatever it reaches, and any cutter
// cuts a tilted shape. Where an exact solid can't be made (stepped forms, shells, sweeps), the
// shape's height steps are made as solids instead, turned together.

// Indexed mesh from a CAD solid: { positions, triangles }.
function meshOf(solid, quality) {
  if (quality === 'export') return exportMesh(solid);
  const m = previewMesh(solid);
  return welded(m.vertices, m.triangles);
}

// A rotation matrix (rows) as an axis and an angle in degrees.
function axisAngle(m) {
  const cos = Math.min(1, Math.max(-1, (m[0][0] + m[1][1] + m[2][2] - 1) / 2));
  const angle = Math.acos(cos);
  if (angle < 1e-9) return { angle: 0, axis: [0, 0, 1] };
  const v = [m[2][1] - m[1][2], m[0][2] - m[2][0], m[1][0] - m[0][1]];
  const len = Math.hypot(...v);
  if (len > 1e-6) return { angle: (angle * 180) / Math.PI, axis: v.map((x) => x / len) };
  // A half turn: the axis comes from (m + I) / 2 = a·aᵀ.
  const k = [0, 1, 2].reduce((best, i) => (m[i][i] > m[best][best] ? i : best), 0);
  const ak = Math.sqrt(Math.max(0, (m[k][k] + 1) / 2));
  const axis = [0, 1, 2].map((j) => (j === k ? ak : m[k][j] / (2 * ak)));
  return { angle: 180, axis };
}

function tiltSolid(solid, td) {
  const { angle, axis } = axisAngle(td.m);
  const [cx, cy, cz] = td.center;
  let out = solid.translate([-cx, -cy, -cz]);
  if (angle > 1e-6) out = out.rotate(angle, [0, 0, 0], axis);
  return out.translate([cx, cy, cz + td.dz]);
}

// What one shape prints as flat items (before any tilt), for the stepped fallback.
function plainItems(s, base) {
  if (!isClosed(s) || (isFilled(s) && !hasLine(s))) return [{ ...base, colorId: s.colorId }];
  return partsOf(s).map((part) => ({ ...base, colorId: part.colorId, pieces: part.pieces, parts: true }));
}

// A shape as CAD solids, untilted: [{ colorId, solid }]. Exact where that's quick and sure,
// otherwise one solid per height step (`stepped`).
function shapeSolids(s, step) {
  const base = { s, z0: s.z, z1: s.z + s.thickness, colorId: s.colorId };
  const edge = edgeOf(s);
  const shell = shellOf(s);
  const layers = shell && shellLayers(shell, s.thickness);
  let exact = null;
  if (isProfiled(s)) exact = profiledExact(s);
  else if (!layers && isClosed(s) && isFilled(s) && !hasLine(s) && (!edge || exactEdgeOk(s))) {
    exact = () => {
      const solid = shapeDrawing(s).sketchOnPlane('XY', s.z).extrude(s.thickness);
      return edge ? edgeSolid(solid, { edge, z0: s.z, z1: s.z + s.thickness }) : solid;
    };
  } else if (!layers && !isClosed(s) && !edge) {
    exact = () => piecesDrawing(shapePieces(s)).sketchOnPlane('XY', s.z).extrude(s.thickness);
  }
  if (exact) {
    try {
      return { solids: [{ colorId: s.colorId, solid: exact() }], stepped: false };
    } catch (err) {
      log(`exact solid failed for ${s.name}, using steps:`, err?.message || err);
    }
  }
  let list;
  if (isProfiled(s)) list = profiledItems(s, base, step);
  else {
    list = layers ? shellItems(s, base, shell.wall, layers) : [];
    if (!list.length) list = plainItems(s, base);
    if (edge) list = edgeItems(s, list, edge, step);
  }
  if (list.length > MAX_STEPS) throw new Error('it has too many height steps to tilt; use a simpler form');
  const solids = [];
  for (const it of list) {
    const pieces = itemPieces(it);
    for (const pc of pieces) solids.push({ colorId: it.colorId, solid: pieceSolid(pc, it.z0, it.z1) });
  }
  if (!solids.length) throw new Error('it has no area');
  return { solids, stepped: true };
}

const reach3d = (a, box, z0, z1) => boxesOverlap(a.box, box) && Math.min(a.z1, z1) - Math.max(a.z0, z0) > EPS;

// ---------- shapes that stand alone ----------
// Made once around the origin (no position, spin or color) and then put in place, so moving or
// turning a shape, or having several alike, costs nothing.
const atOrigin = (s) => ({
  ...s, x: 0, y: 0, z: 0, rotation: 0, flatKey: undefined, solidKey: undefined, worldKey: undefined,
  ...(s.revolveData ? { revolveData: { ...s.revolveData, center: [0, 0], start: 0 } } : {}),
});

// The outline of a shape with straight edges only, as pieces around the origin, or null when it
// has true curves. Extruding it needs no CAD engine: the triangles are the same, exactly.
function straightPieces(s0) {
  if ((s0.type === 'ellipse' && !gripOf(s0)) || !isClosed(s0)) return null;
  if (s0.type === 'rect' && Math.min(s0.params.cornerRadius || 0, s0.width / 2 - 0.001, s0.height / 2 - 0.001) > 0.01) return null;
  if (hasPieces(s0)) {
    const own = localPieces(s0);
    if (!own.length) throw new Error('it has no outline');
    if (own.some((pc) => crossesItself(pc.outer))) throw new Error('an outline crosses itself');
    const pieces = itemPieces({ s: s0 });
    if (!pieces.length) throw new Error('it has no outline');
    return pieces;
  }
  const pts = localOutline(s0);
  if (crossesItself(pts)) throw new Error('its outline crosses itself; move a point so the edges no longer cross');
  return [{ outer: cleanRing(pts), holes: [] }];
}

// The item's CAD solid around the origin (remembered: clone it before moving it).
const originSolid = (it) => memo(`solid|${solidKey(it.s)}`, () => {
  const s0 = atOrigin(it.s);
  if (it.exact) return { solid: profiledExact(s0)() };
  const solid = shapeDrawing(s0).sketchOnPlane('XY', 0).extrude(s0.thickness);
  return { solid: it.edge ? edgeSolid(solid, { edge: it.edge, z0: 0, z1: s0.thickness }) : solid };
}).solid;

// The mesh of an item that overlaps nothing, in place. Throws when it can't be made.
function aloneMesh(it, cut3d, quality) {
  const { s } = it;
  const by = cut3d?.reaching(it.box, it.z0, it.z1) || [];
  const flat = it.parts || !isClosed(s); // lines: pieces that are already where they belong
  if (flat) {
    const pieces = itemPieces(it);
    if (!pieces.length) throw new Error('it has no outline');
    return finish(by.length ? cutSlab(pieces, it.z0, it.z1, cut3d, quality) : prismMesh(pieces, it.z0, it.z1), quality);
  }
  const rd = it.exact && s.revolveData;
  const place = rd ? { x: rd.center[0], y: rd.center[1], z: it.z0, turn: rd.start || 0 } : { x: s.x, y: s.y, z: it.z0, turn: s.rotation || 0 };
  if (by.length) {
    return memo(`cutsolid|${quality}|${worldKey(s)}|${by.map((c) => c.key)}`, () => {
      let solid = originSolid(it).clone();
      if (place.turn) solid = solid.rotate(place.turn, [0, 0, 0], [0, 0, 1]);
      return fullMesh(cutBy(solid.translate([place.x, place.y, place.z]), by), quality);
    });
  }
  const mesh = memo(`alone|${quality}|${solidKey(s)}`, () => {
    const pieces = it.exact || it.edge ? null : straightPieces(atOrigin(s));
    return pieces ? finish(prismMesh(pieces, 0, s.thickness), quality) : fullMesh(originSolid(it), quality);
  });
  return placed(mesh, place);
}

const fullMesh = (solid, quality) => (quality === 'export' ? exportMesh(solid) : previewMesh(solid));

// A copy of a mesh made around the origin, turned (degrees) and moved to where it stands.
function placed(mesh, { x, y, z, turn }) {
  const a = (turn * Math.PI) / 180, c = Math.cos(a), sn = Math.sin(a);
  const move = (from, dx, dy, dz) => {
    const out = new Float32Array(from.length);
    for (let i = 0; i < from.length; i += 3) {
      out[i] = from[i] * c - from[i + 1] * sn + dx;
      out[i + 1] = from[i] * sn + from[i + 1] * c + dy;
      out[i + 2] = from[i + 2] + dz;
    }
    return out;
  };
  if (!mesh.vertices) return { positions: move(mesh.positions, x, y, z), triangles: mesh.triangles };
  return { vertices: move(mesh.vertices, x, y, z), normals: move(mesh.normals, 0, 0, 0), triangles: mesh.triangles };
}

// Height steps made for a shape (kind: which way), remembered without what belongs to this build.
function stepItems(kind, it, step, make) {
  const { s, box, overlap } = it;
  const list = memo(`steps|${kind}|${step}|${worldKey(s)}`, () => make().map((o) => {
    const { s: _s, box: _box, overlap: _overlap, ...own } = o;
    return own;
  }));
  return list.map((o) => ({ ...o, s, box, ...(overlap ? { overlap } : {}) }));
}

// ---------- printing check: floating parts (see floating.js) ----------
const MAX_LISTED = 10;

// The height slabs a drawn shape fills. Rounded and bevelled edges are left out: they don't change
// what touches what.
function shapeSlabs(s, step) {
  const base = { s, z0: s.z, z1: s.z + s.thickness, box: footprint(s) };
  if (isProfiled(s)) return stepItems('profile', base, step, () => profiledItems(s, base, step));
  const shell = shellOf(s);
  const layers = shell && shellLayers(shell, s.thickness);
  const list = layers ? stepItems('shell', base, step, () => shellItems(s, base, shell.wall, layers)) : [];
  return list.length ? list : [{ z0: base.z0, z1: base.z1, pieces: itemPieces({ s }) }];
}

// Is the shape one connected body?
const isWhole = (s) => (s.revolveData ? s.revolveData.pieces : s.sweepData ? s.sweepData.rings : itemPieces({ s })).length === 1;

const meshSolid = (key, mesh, z0, z1, count) => meshSlabs(mesh, z0, z1, count, memo(`sections|${key}|${count}`, () => new Map()));
const stepsIn = (h, most) => Math.max(1, Math.min(most, Math.ceil(h / 0.2)));

// shapes: the drawn, untilted ones that could be built. tilted: [{ s, key, mesh, cut }], already
// cut. models: imported meshes, already cut (then they have a cutKey). cutters3d: the tilted cutters.
function floatingProblems({ shapes, tilted, models, cutters3d, step }) {
  const solids = [
    ...shapes.filter((s) => !isCutter(s)).map((s) => ({
      s, z0: s.z, z1: s.z + s.thickness, box: footprint(s), whole: isWhole(s), slabs: () => shapeSlabs(s, step),
    })),
    ...tilted.map(({ s, key, mesh, cut }) => {
      const { z0, z1, box } = s.tiltData;
      return { s, z0, z1, box, cut: true, whole: !cut && isWhole(s), slabs: meshSolid(key, mesh, z0, z1, stepsIn(z1 - z0, MAX_STEPS)) };
    }),
    // An uncut model counts as one body: its parts often only meet inside each other.
    ...models.filter((m) => m.triangles.length).map((m) => {
      const slabs = meshSolid(m.cutKey || m.key || `${worldKey(m.s)}|${!!m.s.flip}`, m, m.z0, m.z1, stepsIn(m.z1 - m.z0, 60));
      // Where a file with holes in its surface gives no cross-section, its outline stands in.
      const filled = (lo, hi) => slabs(lo, hi).map((sl) => (sl.pieces.length ? sl : { ...sl, pieces: itemPieces({ s: m.s }) }));
      return { s: m.s, z0: m.z0, z1: m.z1, box: m.box, cut: true, whole: !m.cutKey && !m.wins, slabs: m.cutKey ? slabs : filled };
    }),
  ];
  const cutters = [
    ...shapes.filter(isCutter).map((s) => ({ z0: s.z, z1: s.z + s.thickness, box: footprint(s), slabs: () => shapeSlabs(s, step) })),
    ...cutters3d.map((c) => ({
      z0: c.z0, z1: c.z1, box: c.box,
      slabs: meshSolid(`${step}|${c.key}`, memo(`cuttermesh|${step}|${c.key}`, () => meshOf(c.solid, 'preview')), c.z0, c.z1, stepsIn(c.z1 - c.z0, MAX_STEPS)),
    })),
  ];
  if (!solids.length) return [];
  const found = findFloating(solids, cutters, { memo, listId });
  const out = found.map(({ s, all }) => ({
    id: s.id, name: s.name, floating: true,
    message: all ? 'is floating: nothing connects it to the plate' : 'has a floating part: nothing connects it to the plate',
  }));
  if (out.length <= MAX_LISTED) return out;
  const rest = out.splice(MAX_LISTED - 1);
  return [...out, { id: rest[0].id, ids: rest.map((p) => p.id), name: `${rest.length} more shapes`, message: 'are floating or have floating parts', floating: true }];
}

// Made with the mesh library: threads, and text on a face.
const isCarved = (s) => !!(threadOf(s) || faceTextOf(s));

// Those need the mesh library, and so do models that something cuts; without it there is a warning.
async function prepare(shapes) {
  if (shapes.some(isCarved) || (shapes.some((s) => s.type === 'mesh') && shapes.some(isCutter))) await loadManifold().catch((err) => log('mesh library:', err?.message || err));
}

// shapes: visible shapes in stack order (bottom first) with resolved base height `z`.
function buildModel(shapes, quality) {
  const t0 = performance.now();
  const problems = [];
  const items = [];
  const meshItems = [];
  const tilted = [];
  const carved = []; // threads and text on a face, printed or cut: meshes, like imported models
  const step = EDGE_STEP[quality] || EDGE_STEP.preview;

  for (const s of shapes) {
    if (!(s.thickness > 0)) { problems.push({ id: s.id, name: s.name, message: 'could not be made solid: thickness must be more than 0' }); continue; }
    if (s.type === 'mesh') {
      const m = meshStore.get(s.params.meshId);
      if (!m) { problems.push({ id: s.id, name: s.name, message: 'is missing its model data' }); continue; }
      meshItems.push({ s, colorId: s.colorId, mesh: true, positions: placeMesh(s, m.positions), triangles: m.triangles, z0: s.z, z1: s.z + s.thickness, box: footprint(s) });
      continue;
    }
    if (s.type === 'text' && !(s.params.pieces || []).length) { problems.push({ id: s.id, name: s.name, message: 'could not be made solid: it has no text' }); continue; }
    if (isCarved(s)) { carved.push(s); continue; }
    if (s.tiltData) { tilted.push(s); continue; }
    const base = { s, z0: s.z, z1: s.z + s.thickness, box: footprint(s) };
    if (isProfiled(s)) {
      try {
        const steps = () => stepItems('profile', base, step, () => profiledItems(s, base, step)).map((it) => ({ ...it, profiled: true }));
        const exactSolid = isCutter(s) ? null : profiledExact(s);
        if (exactSolid) {
          const rd = s.revolveData;
          // Seen from above (for overlap tests): its widest circle, or its outline.
          const pieces = rd ? memo(`disc|${rd.center}|${rd.rmax}`, () => [{ outer: circlePoints(rd.center, rd.rmax), holes: [] }]) : undefined;
          items.push({ ...base, colorId: s.colorId, exact: exactSolid, stepsAlt: steps, profiled: true, ...(pieces ? { pieces } : {}) });
        } else {
          const list = steps();
          if (!list.length) throw new Error('it has no area at any height');
          items.push(...list);
        }
      } catch (err) {
        problems.push({ id: s.id, name: s.name, message: `could not be made solid: ${err.message || 'its outline may cross itself'}` });
      }
      continue;
    }
    const shell = shellOf(s);
    const layers = shell && shellLayers(shell, s.thickness);
    if (layers) {
      try {
        const n = items.length;
        items.push(...stepItems('shell', base, step, () => shellItems(s, base, shell.wall, layers)));
        if (items.length > n) continue;
      } catch (err) {
        problems.push({ id: s.id, name: s.name, message: `could not be shelled: ${err.message || 'its outline may cross itself'}` });
        continue;
      }
    }
    if (!isClosed(s) || (isFilled(s) && !hasLine(s))) { items.push({ ...base, colorId: s.colorId }); continue; }
    // Unfilled or lined: one item per color it prints (fill, then the line on top). An unfilled
    // shape prints only its line, a thin wall; a guide (no fill, no line) prints nothing.
    try {
      for (const part of partsOf(s)) items.push({ ...base, colorId: part.colorId, pieces: part.pieces, parts: true });
    } catch (err) {
      problems.push({ id: s.id, name: s.name, message: `could not be made solid: ${err.message || 'its outline may cross itself'}` });
    }
  }

  // Edged shapes: one plain item tries the exact fillet/chamfer (below); others go in steps now.
  const stepsFor = (it) => {
    try {
      return stepItems('edge', it, step, () => edgeItems(it.s, [{ ...it, edge: undefined }], it.edge, step));
    } catch (err) {
      problems.push({ id: it.s.id, name: it.s.name, message: `could not round its edges: ${err.message || 'its outline may cross itself'}` });
      return [{ ...it, edge: undefined }];
    }
  };
  {
    const done = new Set();
    const list = [];
    for (const it of items) {
      const edge = edgeOf(it.s);
      if (!edge || it.profiled) { list.push(it); continue; }
      if (done.has(it.s)) continue;
      done.add(it.s);
      const own = items.filter((o) => o.s === it.s);
      if (own.length === 1 && !it.parts && exactEdgeOk(it.s) && !isCutter(it.s)) { list.push({ ...it, edge }); continue; }
      try {
        list.push(...stepItems('edge', it, step, () => edgeItems(it.s, own, edge, step)));
      } catch (err) {
        problems.push({ id: it.s.id, name: it.s.name, message: `could not round its edges: ${err.message || 'its outline may cross itself'}` });
        list.push(...own);
      }
    }
    items.splice(0, items.length, ...list);
  }

  // Cutters are always cut in bands: they take their area out of whatever they overlap.
  for (const it of items) if (isCutter(it.s)) { it.cutter = true; it.stepped = true; }

  // Which shapes overlap another shape (in 2D and in height)?
  const overlaps = (a, b) => Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0) > EPS && boxesOverlap(a.box, b.box);
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (items[i].overlap && items[j].overlap) continue; // both known already
      if (overlaps(items[i], items[j]) && areasOverlap(items[i], items[j])) { items[i].overlap = true; items[j].overlap = true; }
    }
  }

  const outputs = []; // { colorId, layerId, mesh } (meshes may be remembered ones: never changed)
  let exact = 0;

  // Tilted cutters: exact solids turned into place. They cut whatever they reach, in 3D.
  const cutters3d = []; // { key, s, solid, box, z0, z1 }
  for (const s of tilted.filter(isCutter)) {
    try {
      const solids = memo(`cutter|${step}|${tiltKey(s)}`, () => shapeSolids(s, step).solids.map(({ solid }) => ({ solid: tiltSolid(solid, s.tiltData) })));
      solids.forEach(({ solid }, i) => cutters3d.push({ key: `${tiltKey(s)}.${i}`, s, solid, box: s.tiltData.box, z0: s.tiltData.z0, z1: s.tiltData.z1 }));
      if (quality !== 'export' && solids.length) {
        const ghost = memo(`ghost|${tiltKey(s)}`, () => finish(concatMeshes(solids.map(({ solid }) => meshOf(solid, quality))), quality));
        outputs.push({ colorId: CUT_ID, layerId: s.layerId ?? null, mesh: ghost });
      }
    } catch (err) {
      problems.push({ id: s.id, name: s.name, message: `could not be made a tilted cutter: ${err.message || 'its outline may cross itself'}` });
    }
  }
  const cut3d = cutters3d.length ? {
    key: cutters3d.map((c) => c.key).join(),
    reaching: (box, z0, z1) => cutters3d.filter((c) => reach3d(c, box, z0, z1)),
  } : null;
  const late = []; // edged items the CAD engine couldn't round: built in steps with the bands
  for (const it of items) {
    if (it.overlap || it.stepped) continue;
    try {
      outputs.push({ colorId: it.colorId, layerId: it.s.layerId ?? null, mesh: aloneMesh(it, cut3d, quality) });
      exact++;
    } catch (err) {
      if (it.exact || it.edge) {
        log(`exact ${it.edge?.kind || 'solid'} failed for ${it.s.name}, using steps:`, err?.message || err);
        late.push(...(it.exact ? it.stepsAlt() : stepsFor(it)));
      } else {
        problems.push({ id: it.s.id, name: it.s.name, message: `could not be made solid: ${err.message || 'its outline may cross itself'}` });
      }
    }
  }
  const tExact = performance.now();

  const banded = [];
  const expand = (x) => (!x.overlap ? [x] : x.exact ? x.stepsAlt() : x.edge ? stepsFor(x) : [x]);
  for (const it of [...items.map(expand).flat(), ...late]) {
    if (!it.overlap && !it.stepped) continue;
    try {
      const pieces = itemPieces(it);
      if (!pieces.length) throw new Error('it has no area');
      banded.push({ ...it, pieces });
    } catch (err) {
      problems.push({ id: it.s.id, name: it.s.name, message: `could not be made solid: ${err.message || 'its outline may cross itself'}` });
    }
  }
  for (const m of bandMeshes(banded, cut3d, quality)) outputs.push(m);
  const tBands = performance.now();

  // Tilted shapes that print: turned into place, then cut by every cutter that reaches them (tilted
  // ones as they are, straight ones made as solids for this).
  const tiltedMeshes = []; // for the floating parts check
  let straightCutters = null;
  const straightCuts = () => (straightCutters ??= shapes.filter((s) => isCutter(s) && !s.tiltData && !isCarved(s) && s.thickness > 0).flatMap((s) => {
    try {
      return memo(`straightcut|${step}|${worldKey(s)}`, () => shapeSolids(s, step).solids)
        .map(({ solid }, i) => ({ key: `${worldKey(s)}.${i}`, s, solid, box: footprint(s), z0: s.z, z1: s.z + s.thickness }));
    } catch (err) {
      problems.push({ id: s.id, name: s.name, message: `can't cut tilted shapes: ${err.message || 'its outline may cross itself'}` });
      return [];
    }
  }));
  for (const s of tilted.filter((x) => !isCutter(x))) {
    const td = s.tiltData;
    try {
      const cutters = [...cutters3d, ...straightCuts()].filter((c) => reach3d(c, td.box, td.z0, td.z1));
      const key = `tilted|${quality}|${tiltKey(s)}|${cutters.map((c) => c.key)}`;
      const meshes = memo(key, () => {
        const perColor = new Map();
        for (const { colorId, solid } of shapeSolids(s, step).solids) {
          perColor.set(colorId, [...(perColor.get(colorId) || []), meshOf(cutBy(tiltSolid(solid, td), cutters), quality)]);
        }
        return [...perColor].map(([colorId, list]) => ({ colorId, mesh: finish(concatMeshes(list), quality) }));
      });
      for (const { colorId, mesh } of meshes) outputs.push({ colorId, layerId: s.layerId ?? null, mesh });
      tiltedMeshes.push({ s, key, cut: cutters.length > 0, mesh: concatMeshes(meshes.map(({ mesh: m }) => (m.vertices ? { positions: m.vertices, triangles: m.triangles } : m))) });
      exact++;
      // Places are rounded to a thousandth of a mm, so parts that only touch may seem to overlap.
      const T = 0.005, inner = { minX: td.box.minX + T, maxX: td.box.maxX - T, minY: td.box.minY + T, maxY: td.box.maxY - T };
      const other = [...items.filter((o) => !o.cutter), ...tilted.filter((o) => o !== s && !isCutter(o)).map((o) => ({ s: o, colorId: o.colorId, box: o.tiltData.box, z0: o.tiltData.z0, z1: o.tiltData.z1 }))]
        .find((o) => o.s !== s && o.colorId !== s.colorId && reach3d(o, inner, td.z0 + T, td.z1 - T));
      if (other) problems.push({ id: s.id, name: s.name, message: `may overlap ${other.s.name}: tilted shapes aren't trimmed against other colors, so the slicer decides the color where they meet` });
    } catch (err) {
      problems.push({ id: s.id, name: s.name, message: `could not be made solid tilted: ${err.message || 'its outline may cross itself'}` });
    }
  }

  // Threads and text on a face: printed ones are cut and added like models, cutters go last (below).
  // Text also takes its place out of what has another color.
  const threadCuts = [];
  const winners = [];
  for (const s of carved) {
    const text = faceTextOf(s);
    try {
      const own = text ? memo(`facetext|${quality}|${solidKey(s)}`, () => ({ solid: faceTextSolid(s, quality) })).solid
        : memo(`thread|${quality}|${JSON.stringify([s.thread, s.width, s.thickness, !!s.cut])}`, () => ({ solid: threadSolid(s, quality) })).solid;
      const key = `threadat|${quality}|${tiltKey(s)}`;
      const made = memo(key, () => { const solid = placedThread(s, own); return { solid, mesh: meshFrom(solid) }; });
      const td = s.tiltData, at = td ? { box: td.box, z0: td.z0, z1: td.z1 } : { box: footprint(s), z0: s.z, z1: s.z + s.thickness };
      if (!isCutter(s)) {
        meshItems.push({ s, colorId: s.colorId, thread: made.solid, wins: !!text, key, ...made.mesh, ...at });
        // Level with the face: reaching just past it, so no skin is left.
        if (text) winners.push({ key, colorId: s.colorId, s, ...at, solid: text.style === 'flush' ? memo(`${key}|past`, () => { const past = faceTextSolid(s, quality, 0.01); try { return { solid: placedThread(s, past) }; } finally { past.delete(); } }).solid : made.solid });
        continue;
      }
      const M = 1; // the extra room makes it a little wider than the shape
      threadCuts.push({ key, s, solid: made.solid, box: { minX: at.box.minX - M, minY: at.box.minY - M, maxX: at.box.maxX + M, maxY: at.box.maxY + M }, z0: at.z0 - M, z1: at.z1 + M });
      if (quality !== 'export') outputs.push({ colorId: CUT_ID, layerId: s.layerId ?? null, mesh: memo(`${key}|ghost`, () => smoothShaded(made.mesh)) });
    } catch (err) {
      problems.push({ id: s.id, name: s.name, message: `could not be ${text ? 'put on its face' : 'made a thread'}: ${err.message || 'its sizes don\'t fit'}` });
    }
  }

  // Imported meshes: cut by every cutter that reaches them, otherwise added as they are. They aren't trimmed against other colors yet.
  for (const mi of meshItems) {
    const own = mi.key || `${worldKey(mi.s)}|${!!mi.s.flip}`;
    const by = [...cutters3d, ...straightCuts()].filter((c) => reach3d(c, mi.box, mi.z0, mi.z1));
    if (by.length) {
      const key = `modelcut|${own}|${by.map((c) => c.key)}`;
      try {
        if (!manifoldReady()) throw new Error('the cutting library did not load');
        const cut = memo(key, () => subtractAll(mi.thread || memo(`modelsolid|${own}`, () => ({ solid: solidOf(mi) })).solid, by.map((c) => memo(`modelcutter|${c.key}`, () => ({
          solid: cutterSolid(meshOf(c.solid, 'export'), c.s.tiltData ? c.s.tiltData.m.map((row) => row[2]) : [0, 0, 1]),
        })).solid)));
        Object.assign(mi, cut, { cutKey: key });
      } catch (err) {
        problems.push({ id: mi.s.id, name: mi.s.name, message: `can't be cut: ${err.message || 'its surface may have holes'}` });
      }
    }
    if (!mi.triangles.length) continue;
    const other = [...items, ...meshItems].find((o) => o !== mi && !o.cutter && !o.wins && !mi.wins && !(mi.s.params.fitId && mi.s.params.fitId === o.s.params.fitId) && o.colorId !== mi.colorId && overlaps(o, mi) && areasOverlap(mi, o));
    // A bolt in its hole stands inside the outline of what the hole is in.
    const inHole = other && mi.thread && shapes.some((c) => isCutter(c) && within(mi.box, c.tiltData?.box || footprint(c)));
    if (other && !inHole) problems.push({ id: mi.s.id, name: mi.s.name, message: `overlaps ${other.s.name}: ${mi.thread ? 'threads' : 'models'} aren't trimmed yet, so the slicer decides the color where they overlap` });
    outputs.push({ colorId: mi.s.colorId, layerId: mi.s.layerId ?? null, wins: mi.wins, mesh: mi.thread && quality !== 'export' ? memo(`${own}|${mi.cutKey || ''}|shown`, () => smoothShaded({ positions: mi.positions, triangles: mi.triangles })) : { positions: mi.positions, triangles: mi.triangles } });
  }

  // Threaded holes and cut-in text: out of everything they reach, whatever it is. Printed text: out of
  // other colors.
  if (threadCuts.length || winners.length) {
    const failed = new Set();
    for (const o of outputs) {
      if (o.colorId === CUT_ID) continue;
      const positions = o.mesh.positions || o.mesh.vertices, b = memo(`box|${listId(positions)}`, () => meshBox(positions), 2);
      const by = [...threadCuts, ...(o.wins ? [] : winners.filter((w) => w.colorId !== o.colorId))].filter((c) => reach3d(c, b, b.z0, b.z1));
      if (!by.length) continue;
      try {
        o.mesh = memo(`threadcut|${listId(positions)}|${by.map((c) => c.key)}`, () => {
          const whole = solidOf(o.mesh.indexed || (o.mesh.positions ? o.mesh : welded(o.mesh.vertices, o.mesh.triangles)));
          try {
            const cut = subtractAll(whole, by.map((c) => c.solid));
            return quality === 'export' ? cut : smoothShaded(cut);
          } finally { whole.delete(); }
        }, 3);
      } catch (err) {
        for (const c of by) failed.add(c);
        log('threaded hole failed:', err?.message || err);
      }
    }
    for (const { s } of failed) problems.push({ id: s.id, name: s.name, message: 'can\'t be cut into everything it reaches: a model there may have holes in its surface' });
    for (let i = outputs.length - 1; i >= 0; i--) if (!outputs[i].mesh.triangles.length) outputs.splice(i, 1);
  }

  const tFloat = performance.now();
  try {
    const lost = new Set(problems.filter((p) => p.message.startsWith('could not be')).map((p) => p.id)); // not in the model
    problems.push(...floatingProblems({
      shapes: shapes.filter((s) => s.type !== 'mesh' && !s.tiltData && !(isCarved(s) && !isCutter(s)) && s.thickness > 0 && !lost.has(s.id)),
      tilted: tiltedMeshes, models: meshItems, cutters3d, step,
    }));
  } catch (err) {
    log('floating parts check failed:', err?.message || err); // the model itself is fine
  }
  const floatMs = Math.round(performance.now() - tFloat);

  // Export: one mesh per color (3MF part). Preview: one flat-shaded part per output. Everything
  // handed over is a copy: the page takes the arrays, and the remembered ones stay here.
  const parts = [];
  let triangles = 0;
  const perColor = new Map();
  for (const o of outputs) {
    if (o.colorId === CUT_ID && quality === 'export') continue; // cutters print nothing
    triangles += o.mesh.triangles.length / 3;
    if (quality === 'export') perColor.set(o.colorId, [...(perColor.get(o.colorId) || []), o.mesh]);
    else {
      const { vertices, normals, triangles: tris } = o.mesh.vertices ? o.mesh : flatShaded(o.mesh.positions, o.mesh.triangles);
      parts.push({ colorId: o.colorId, layerId: o.layerId, vertices: vertices.slice(), normals: normals.slice(), triangles: tris.slice() });
    }
  }
  for (const [colorId, meshes] of perColor) parts.push({ colorId, ...concatMeshes(meshes) });
  const colors = new Set(parts.map((p) => p.colorId).filter((c) => c !== CUT_ID)).size;
  const buildMs = Math.round(performance.now() - t0);
  const timing = { exact, exactMs: Math.round(tExact - t0), banded: banded.length, bandMs: Math.round(tBands - tExact), floatMs };
  return { parts, problems, stats: { shapes: new Set([...items, ...meshItems, ...tilted.map((s) => ({ s }))].map((it) => it.s.id)).size, colors, triangles, buildMs, timing } };
}

self.onmessage = async (ev) => {
  const { id, type } = ev.data;
  try {
    if (type === 'init') {
      const loadMs = await loadEngine();
      self.postMessage({ id, ok: true, result: { loadMs } });
    } else if (type === 'buildModel') {
      await loadEngine();
      for (const [mid, m] of Object.entries(ev.data.meshes || {})) meshStore.set(mid, m);
      await prepare(ev.data.shapes);
      const result = buildModel(ev.data.shapes, ev.data.quality);
      endBuild();
      const transfer = result.parts.flatMap((p) => Object.values(p).filter((v) => v?.buffer).map((v) => v.buffer));
      self.postMessage({ id, ok: true, result }, transfer);
    } else if (type === 'split') {
      await loadEngine();
      for (const [mid, m] of Object.entries(ev.data.meshes || {})) meshStore.set(mid, m);
      await prepare(ev.data.shapes);
      const { parts, problems } = buildModel(ev.data.shapes, 'export');
      const broken = problems.find((p) => /^(could not be|is missing|can't be cut)/.test(p.message));
      const result = broken ? { error: `${broken.name} ${broken.message}` } : await splitMeshes(parts, ev.data.axis, ev.data.at, ev.data.pegs);
      self.postMessage({ id, ok: true, result }, (result.pieces || []).flat().flatMap((p) => [p.positions.buffer, p.triangles.buffer]));
    } else {
      throw new Error(`Unknown request: ${type}`);
    }
  } catch (err) {
    console.error('[LayerForge] cadWorker:', err);
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};
