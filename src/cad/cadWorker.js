// CAD engine worker. Loads OpenCascade (via replicad) off the main thread so the UI never freezes,
// and turns the design's shapes into exact solids, then into meshes for the 3D view or a 3MF file.
import opencascade from 'replicad-opencascadejs';
import wasmUrl from 'replicad-opencascadejs/wasm?url';
import {
  setOC, draw, drawCircle, drawEllipse, drawRectangle, drawRoundedRectangle, makeSphere,
} from 'replicad';
import {
  localOutline, localPieces, worldOutline, isClosed, isFilled, hasLine, lineReach, bboxOfPoints, hasPieces, shellOf, shellLayers,
  edgeOf, edgeSize, edgeInset, formOf, formScale, sweepHalf, isCutter,
} from '../core/geometry.js';
import { shapePieces, shapeParts, subtractPieces, mergePieces, intersectPieces, piecesArea, growPieces, strokePieces } from '../core/shapeOps.js';
import { ShapeUtils, Vector2 } from 'three';

const log = (...a) => console.info('[LayerForge] cadWorker:', ...a);
const EPS = 1e-4;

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
function polyDrawing(pts) {
  const clean = [];
  for (const p of pts) {
    const last = clean[clean.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > EPS) clean.push(p);
  }
  if (clean.length > 2 && Math.hypot(clean[0][0] - clean.at(-1)[0], clean[0][1] - clean.at(-1)[1]) <= EPS) clean.pop();
  if (clean.length < 3) throw new Error('needs at least three distinct points');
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

function shapeDrawing(s) {
  const { width: w, height: h, params: p } = s;
  // An open line: its printed area (line width, round ends), already in world position.
  if (!isClosed(s)) return piecesDrawing(shapePieces(s));
  if (s.type === 'text' && !(p.pieces || []).length) throw new Error('it has no text');
  let d;
  if (s.type === 'rect') {
    const r = Math.min(p.cornerRadius || 0, w / 2 - 0.001, h / 2 - 0.001);
    d = r > 0.01 ? drawRoundedRectangle(w, h, r) : drawRectangle(w, h);
  } else if (s.type === 'ellipse') {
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
  const map = new Map();
  const pos = [];
  const remap = new Uint32Array(m.vertices.length / 3);
  for (let i = 0; i < remap.length; i++) {
    const x = m.vertices[i * 3], y = m.vertices[i * 3 + 1], z = m.vertices[i * 3 + 2];
    const key = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
    let idx = map.get(key);
    if (idx === undefined) { idx = pos.length / 3; map.set(key, idx); pos.push(x, y, z); }
    remap[i] = idx;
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

function appendMesh(part, mi) {
  const base = part.positions.length / 3;
  const positions = new Float32Array(part.positions.length + mi.positions.length);
  positions.set(part.positions);
  positions.set(mi.positions, part.positions.length);
  const tris = new Uint32Array(part.triangles.length + mi.triangles.length);
  tris.set(part.triangles);
  for (let i = 0; i < mi.triangles.length; i++) tris[part.triangles.length + i] = mi.triangles[i] + base;
  return { positions, triangles: tris };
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
  const pos = [];
  const tris = [];
  const area2 = (r) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a; };
  for (const pc of pieces) {
    const outer = area2(pc.outer) < 0 ? pc.outer.slice().reverse() : pc.outer;
    const holes = pc.holes.map((h) => (area2(h) > 0 ? h.slice().reverse() : h));
    const rings = [outer, ...holes];
    const starts = [];
    for (const ring of rings) {
      starts.push(pos.length / 3);
      for (const [x, y] of ring) pos.push(x, y, z0);
      for (const [x, y] of ring) pos.push(x, y, z1);
    }
    // walls: outer counter-clockwise and holes clockwise, so normals point out of the solid
    rings.forEach((ring, r) => {
      const n = ring.length, b = starts[r], t = b + n;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        tris.push(b + i, b + j, t + j, b + i, t + j, t + i);
      }
    });
    // caps: triangulate once, map triangle corners back to ring vertices
    const flatIndex = [];
    rings.forEach((ring, r) => ring.forEach((_, i) => flatIndex.push([r, i])));
    const faces = ShapeUtils.triangulateShape(outer.map(([x, y]) => new Vector2(x, y)), holes.map((h) => h.map(([x, y]) => new Vector2(x, y))));
    for (const f of faces) {
      const [a, b2, c] = f.map((k) => flatIndex[k]);
      const bot = ([r, i]) => starts[r] + i;
      const top = ([r, i]) => starts[r] + rings[r].length + i;
      tris.push(top(a), top(b2), top(c));
      tris.push(bot(a), bot(c), bot(b2));
    }
  }
  return { positions: new Float32Array(pos), triangles: new Uint32Array(tris) };
}

const samePieces = (a, b) => piecesArea(subtractPieces(a, b)) + piecesArea(subtractPieces(b, a)) < 1e-6;

// items: [{ s, pieces, z0, z1 }] in stack order. Returns [{ colorId, layerId, positions, triangles }]
// (kept apart per layer, so the exploded view can lift each layer).
function bandMeshes(items, cut3d = null, quality = 'preview') {
  const zs = [...new Set(items.flatMap((it) => [it.z0, it.z1]).map((z) => Math.round(z / EPS) * EPS))].sort((x, y) => x - y);
  const perColor = new Map(); // `colorId|layerId` -> [{ z0, z1, pieces }] (consecutive identical bands merged)
  for (let k = 0; k + 1 < zs.length; k++) {
    const za = zs[k], zb = zs[k + 1];
    if (zb - za <= EPS) continue;
    const all = items.filter((it) => it.z0 <= za + EPS && it.z1 >= zb - EPS);
    if (!all.length) continue;
    // Cutters print nothing: everything else loses their area in this band. Their own area is
    // kept apart (CUT_ID) so the preview can show them as see-through ghosts.
    const cutters = all.filter((it) => it.cutter);
    const active = all.filter((it) => !it.cutter);
    const cut = cutters.length ? mergePieces(...cutters.map((it) => it.pieces)) : [];
    const vis = new Map();
    for (const it of cutters) {
      const key = `${CUT_ID}|${it.s.layerId ?? ''}`;
      vis.set(key, [...(vis.get(key) || []), ...it.pieces]);
    }
    let above = cut;
    for (let i = active.length - 1; i >= 0; i--) {
      const it = active[i];
      const v = above.length ? subtractPieces(it.pieces, above) : it.pieces;
      const key = `${it.colorId}|${it.s.layerId ?? ''}`;
      if (v.length) vis.set(key, [...(vis.get(key) || []), ...v]);
      above = above.length ? mergePieces(above, it.pieces) : it.pieces;
    }
    for (const [key, list] of vis) {
      const region = mergePieces(list);
      if (!region.length) continue;
      const slabs = perColor.get(key) || [];
      const last = slabs[slabs.length - 1];
      if (last && Math.abs(last.z1 - za) <= EPS && samePieces(last.pieces, region)) last.z1 = zb;
      else slabs.push({ z0: za, z1: zb, pieces: region });
      perColor.set(key, slabs);
    }
  }
  const out = [];
  // One mesh per color and layer: a stepped shape is many slabs, and a mesh each is slow to show.
  for (const [key, slabs] of perColor) {
    const [colorId, layerId] = key.split('|');
    const meshes = slabs.map((sl) => {
      // A tilted cutter reaches this slab: make it a CAD solid and cut it exactly.
      if (cut3d && colorId !== CUT_ID) {
        const box = bboxOfPoints(sl.pieces.flatMap((pc) => pc.outer));
        if (cut3d.reaches(box, sl.z0, sl.z1)) {
          try {
            const solid = cut3d.apply(piecesDrawing(sl.pieces).sketchOnPlane('XY', sl.z0).extrude(sl.z1 - sl.z0), box, sl.z0, sl.z1);
            return meshOf(solid, quality);
          } catch (err) {
            log('3D cut failed on a slab, left uncut:', err?.message || err);
          }
        }
      }
      return prismMesh(sl.pieces, sl.z0, sl.z1);
    });
    const { positions, triangles } = concatMeshes(meshes);
    if (triangles.length) out.push({ colorId, layerId: layerId || null, positions, triangles });
  }
  return out;
}

// What an item prints, seen from above (worked out once, when first needed).
const itemPieces = (it) => (it.pieces ??= shapePieces(it.s));

// True when two items (seen from above) share real area, not just their boxes.
function areasOverlap(a, b) {
  try {
    const pa = itemPieces(a);
    return piecesArea(pa) - piecesArea(subtractPieces(pa, itemPieces(b))) > 0.01;
  } catch {
    return true;
  }
}

// A shelled shape (see geometry.js: shape.shell) as height bands, per color it prints: a floor
// and a ceiling of the full area (whichever the shell keeps), and between them only the walls, the
// area less the area grown inward by the wall thickness. Returns [] when nothing is hollow (the
// inside is narrower than two walls), so the shape is built solid.
function shellItems(s, base, wall, { floor, ceiling }) {
  const parts = isClosed(s) && (isFilled(s) || hasLine(s)) ? shapeParts(s) : [];
  const total = shapePieces(s);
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
  if (s.type === 'rect' || s.type === 'ellipse') return true;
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
  const total = shapePieces(s);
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
  cache.parts ??= isClosed(s) && (isFilled(s) || hasLine(s)) ? shapeParts(s) : [];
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
  const round = s.type === 'ellipse' && Math.abs(s.width - s.height) < 1e-6;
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
  return { positions: m.vertices, triangles: m.triangles };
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
  return shapeParts(s).map((part) => ({ ...base, colorId: part.colorId, pieces: part.pieces, parts: true }));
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
    if (pieces.length) solids.push({ colorId: it.colorId, solid: piecesDrawing(pieces).sketchOnPlane('XY', it.z0).extrude(it.z1 - it.z0) });
  }
  if (!solids.length) throw new Error('it has no area');
  return { solids, stepped: true };
}

const reach3d = (a, box, z0, z1) => boxesOverlap(a.box, box) && Math.min(a.z1, z1) - Math.max(a.z0, z0) > EPS;

// shapes: visible shapes in stack order (bottom first) with resolved base height `z`.
function buildModel(shapes, quality) {
  const t0 = performance.now();
  const problems = [];
  const items = [];
  const meshItems = [];
  const tilted = [];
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
    if (s.tiltData) { tilted.push(s); continue; }
    const base = { s, z0: s.z, z1: s.z + s.thickness, box: footprint(s) };
    if (isProfiled(s)) {
      try {
        const steps = () => profiledItems(s, base, step).map((it) => ({ ...it, profiled: true }));
        const exactSolid = isCutter(s) ? null : profiledExact(s);
        if (exactSolid) {
          const rd = s.revolveData;
          // Seen from above (for overlap tests): its widest circle, or its outline.
          const pieces = rd ? [{ outer: circlePoints(rd.center, rd.rmax), holes: [] }] : undefined;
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
        items.push(...shellItems(s, base, shell.wall, layers));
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
      for (const part of shapeParts(s)) items.push({ ...base, colorId: part.colorId, pieces: part.pieces, parts: true });
    } catch (err) {
      problems.push({ id: s.id, name: s.name, message: `could not be made solid: ${err.message || 'its outline may cross itself'}` });
    }
  }

  // Edged shapes: one plain item tries the exact fillet/chamfer (below); others go in steps now.
  const stepsFor = (it) => {
    try {
      return edgeItems(it.s, [{ ...it, edge: undefined }], it.edge, step);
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
        list.push(...edgeItems(it.s, own, edge, step));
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
      if (overlaps(items[i], items[j]) && areasOverlap(items[i], items[j])) { items[i].overlap = true; items[j].overlap = true; }
    }
  }

  const outputs = []; // { colorId, mesh }
  let exact = 0;

  // Tilted cutters: exact solids turned into place. They cut whatever they reach, in 3D.
  const cutters3d = []; // { s, solid, box, z0, z1 }
  for (const s of tilted.filter(isCutter)) {
    try {
      const { solids } = shapeSolids(s, step);
      const ghosts = [];
      for (const { solid } of solids) {
        const placed = tiltSolid(solid, s.tiltData);
        cutters3d.push({ s, solid: placed, box: s.tiltData.box, z0: s.tiltData.z0, z1: s.tiltData.z1 });
        if (quality !== 'export') ghosts.push(meshOf(placed, quality));
      }
      if (ghosts.length) outputs.push({ colorId: CUT_ID, layerId: s.layerId ?? null, mesh: ghosts.length === 1 ? ghosts[0] : concatMeshes(ghosts) });
    } catch (err) {
      problems.push({ id: s.id, name: s.name, message: `could not be made a tilted cutter: ${err.message || 'its outline may cross itself'}` });
    }
  }
  const cut3d = cutters3d.length ? {
    reaches: (box, z0, z1) => cutters3d.some((c) => reach3d(c, box, z0, z1)),
    apply: (solid, box, z0, z1) => {
      for (const c of cutters3d) if (reach3d(c, box, z0, z1)) solid = solid.cut(c.solid);
      return solid;
    },
  } : null;
  const cutExact = (solid, it) => (cut3d && cut3d.reaches(it.box, it.z0, it.z1) ? cut3d.apply(solid, it.box, it.z0, it.z1) : solid);
  const late = []; // edged items the CAD engine couldn't round: built in steps with the bands
  for (const it of items) {
    if (it.overlap || it.stepped) continue;
    if (it.exact) {
      try {
        const solid = cutExact(it.exact(), it);
        outputs.push({ colorId: it.colorId, layerId: it.s.layerId ?? null, mesh: quality === 'export' ? exportMesh(solid) : previewMesh(solid) });
        exact++;
      } catch (err) {
        log(`exact solid failed for ${it.s.name}, using steps:`, err?.message || err);
        late.push(...it.stepsAlt());
      }
      continue;
    }
    try {
      const drawing = it.parts ? piecesDrawing(it.pieces) : shapeDrawing(it.s);
      let solid = drawing.sketchOnPlane('XY', it.z0).extrude(it.z1 - it.z0);
      if (it.edge) {
        try {
          solid = edgeSolid(solid, it);
        } catch (err) {
          log(`exact ${it.edge.kind} failed for ${it.s.name}, using steps:`, err?.message || err);
          late.push(...stepsFor(it));
          continue;
        }
      }
      solid = cutExact(solid, it);
      outputs.push({ colorId: it.colorId, layerId: it.s.layerId ?? null, mesh: quality === 'export' ? exportMesh(solid) : previewMesh(solid) });
      exact++;
    } catch (err) {
      problems.push({ id: it.s.id, name: it.s.name, message: `could not be made solid: ${err.message || 'its outline may cross itself'}` });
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
  for (const m of bandMeshes(banded, cut3d, quality)) outputs.push({ colorId: m.colorId, layerId: m.layerId, mesh: { positions: m.positions, triangles: m.triangles } });
  const tBands = performance.now();

  // Tilted shapes that print: turned into place, then cut by every cutter that reaches them (tilted
  // ones as they are, straight ones made as solids for this).
  let straightCutters = null;
  const straightCuts = () => (straightCutters ??= shapes.filter((s) => isCutter(s) && !s.tiltData && s.type !== 'mesh' && s.thickness > 0).flatMap((s) => {
    try {
      return shapeSolids(s, step).solids.map(({ solid }) => ({ s, solid, box: footprint(s), z0: s.z, z1: s.z + s.thickness }));
    } catch (err) {
      problems.push({ id: s.id, name: s.name, message: `can't cut tilted shapes: ${err.message || 'its outline may cross itself'}` });
      return [];
    }
  }));
  for (const s of tilted.filter((x) => !isCutter(x))) {
    const td = s.tiltData;
    try {
      const { solids } = shapeSolids(s, step);
      const cutters = [...cutters3d, ...straightCuts()].filter((c) => reach3d(c, td.box, td.z0, td.z1));
      const perColor = new Map();
      for (const { colorId, solid } of solids) {
        let placed = tiltSolid(solid, td);
        for (const c of cutters) placed = placed.cut(c.solid);
        perColor.set(colorId, [...(perColor.get(colorId) || []), meshOf(placed, quality)]);
      }
      for (const [colorId, list] of perColor) outputs.push({ colorId, layerId: s.layerId ?? null, mesh: list.length === 1 ? list[0] : concatMeshes(list) });
      exact++;
      const other = [...items.filter((o) => !o.cutter), ...tilted.filter((o) => o !== s && !isCutter(o)).map((o) => ({ s: o, colorId: o.colorId, box: o.tiltData.box, z0: o.tiltData.z0, z1: o.tiltData.z1 }))]
        .find((o) => o.s !== s && o.colorId !== s.colorId && reach3d(o, td.box, td.z0, td.z1));
      if (other) problems.push({ id: s.id, name: s.name, message: `may overlap ${other.s.name}: tilted shapes aren't trimmed against other colors, so the slicer decides the color where they meet` });
    } catch (err) {
      problems.push({ id: s.id, name: s.name, message: `could not be made solid tilted: ${err.message || 'its outline may cross itself'}` });
    }
  }

  // Imported meshes are added as they are; they aren't trimmed against other colors yet.
  for (const mi of meshItems) {
    if (cutters3d.some((c) => reach3d(c, mi.box, mi.z0, mi.z1))) problems.push({ id: mi.s.id, name: mi.s.name, message: 'is reached by a tilted cutter: imported models aren\'t cut yet' });
    const other = [...items, ...meshItems].find((o) => o !== mi && o.colorId !== mi.colorId && overlaps(o, mi) && areasOverlap(mi, o));
    if (other) problems.push({ id: mi.s.id, name: mi.s.name, message: `overlaps ${other.s.name}: models aren't trimmed yet, so the slicer decides the color where they overlap` });
    outputs.push({ colorId: mi.s.colorId, layerId: mi.s.layerId ?? null, mesh: { positions: mi.positions, triangles: new Uint32Array(mi.triangles) } });
  }

  // Export: one mesh per color (3MF part). Preview: one flat-shaded part per output.
  const parts = [];
  let triangles = 0;
  for (const o of outputs) {
    if (o.colorId === CUT_ID && quality === 'export') continue; // cutters print nothing
    triangles += o.mesh.triangles.length / 3;
    if (quality === 'export') {
      const part = parts.find((p) => p.colorId === o.colorId);
      if (part) Object.assign(part, appendMesh(part, o.mesh));
      else parts.push({ colorId: o.colorId, positions: o.mesh.positions, triangles: o.mesh.triangles });
    } else {
      parts.push({ colorId: o.colorId, layerId: o.layerId, ...(o.mesh.vertices ? o.mesh : flatShaded(o.mesh.positions, o.mesh.triangles)) });
    }
  }
  const colors = new Set(parts.map((p) => p.colorId).filter((c) => c !== CUT_ID)).size;
  const buildMs = Math.round(performance.now() - t0);
  const timing = { exact, exactMs: Math.round(tExact - t0), banded: banded.length, bandMs: Math.round(tBands - tExact) };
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
      const result = buildModel(ev.data.shapes, ev.data.quality);
      const transfer = result.parts.flatMap((p) => Object.values(p).filter((v) => v?.buffer).map((v) => v.buffer));
      self.postMessage({ id, ok: true, result }, transfer);
    } else {
      throw new Error(`Unknown request: ${type}`);
    }
  } catch (err) {
    console.error('[LayerForge] cadWorker:', err);
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};
