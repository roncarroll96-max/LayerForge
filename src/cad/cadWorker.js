// CAD engine worker. Loads OpenCascade (via replicad) off the main thread so the UI never freezes,
// and turns the design's shapes into exact solids, then into meshes for the 3D view or a 3MF file.
import opencascade from 'replicad-opencascadejs';
import wasmUrl from 'replicad-opencascadejs/wasm?url';
import {
  setOC, draw, drawCircle, drawEllipse, drawRectangle, drawRoundedRectangle,
} from 'replicad';
import {
  localOutline, localPieces, worldOutline, isClosed, isFilled, hasLine, lineReach, bboxOfPoints, hasPieces, shellOf, shellLayers,
  edgeOf, edgeSize, edgeInset,
} from '../core/geometry.js';
import { shapePieces, shapeParts, subtractPieces, mergePieces, intersectPieces, piecesArea, growPieces } from '../core/shapeOps.js';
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
function bandMeshes(items) {
  const zs = [...new Set(items.flatMap((it) => [it.z0, it.z1]).map((z) => Math.round(z / EPS) * EPS))].sort((x, y) => x - y);
  const perColor = new Map(); // `colorId|layerId` -> [{ z0, z1, pieces }] (consecutive identical bands merged)
  for (let k = 0; k + 1 < zs.length; k++) {
    const za = zs[k], zb = zs[k + 1];
    if (zb - za <= EPS) continue;
    const active = items.filter((it) => it.z0 <= za + EPS && it.z1 >= zb - EPS);
    if (!active.length) continue;
    const vis = new Map();
    let above = [];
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
  for (const [key, slabs] of perColor) {
    const [colorId, layerId] = key.split('|');
    for (const sl of slabs) out.push({ colorId, layerId: layerId || null, ...prismMesh(sl.pieces, sl.z0, sl.z1) });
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

// shapes: visible shapes in stack order (bottom first) with resolved base height `z`.
function buildModel(shapes, quality) {
  const t0 = performance.now();
  const problems = [];
  const items = [];
  const meshItems = [];

  for (const s of shapes) {
    if (!(s.thickness > 0)) { problems.push({ id: s.id, name: s.name, message: 'could not be made solid: thickness must be more than 0' }); continue; }
    if (s.type === 'mesh') {
      const m = meshStore.get(s.params.meshId);
      if (!m) { problems.push({ id: s.id, name: s.name, message: 'is missing its model data' }); continue; }
      meshItems.push({ s, colorId: s.colorId, mesh: true, positions: placeMesh(s, m.positions), triangles: m.triangles, z0: s.z, z1: s.z + s.thickness, box: footprint(s) });
      continue;
    }
    if (s.type === 'text' && !(s.params.pieces || []).length) { problems.push({ id: s.id, name: s.name, message: 'could not be made solid: it has no text' }); continue; }
    const base = { s, z0: s.z, z1: s.z + s.thickness, box: footprint(s) };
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
  const step = EDGE_STEP[quality] || EDGE_STEP.preview;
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
      if (!edge) { list.push(it); continue; }
      if (done.has(it.s)) continue;
      done.add(it.s);
      const own = items.filter((o) => o.s === it.s);
      if (own.length === 1 && !it.parts && exactEdgeOk(it.s)) { list.push({ ...it, edge }); continue; }
      try {
        list.push(...edgeItems(it.s, own, edge, step));
      } catch (err) {
        problems.push({ id: it.s.id, name: it.s.name, message: `could not round its edges: ${err.message || 'its outline may cross itself'}` });
        list.push(...own);
      }
    }
    items.splice(0, items.length, ...list);
  }

  // Which shapes overlap another shape (in 2D and in height)?
  const overlaps = (a, b) => Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0) > EPS && boxesOverlap(a.box, b.box);
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (overlaps(items[i], items[j]) && areasOverlap(items[i], items[j])) { items[i].overlap = true; items[j].overlap = true; }
    }
  }

  const outputs = []; // { colorId, mesh }
  let exact = 0;
  const late = []; // edged items the CAD engine couldn't round: built in steps with the bands
  for (const it of items) {
    if (it.overlap || it.stepped) continue;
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
      outputs.push({ colorId: it.colorId, layerId: it.s.layerId ?? null, mesh: quality === 'export' ? exportMesh(solid) : previewMesh(solid) });
      exact++;
    } catch (err) {
      problems.push({ id: it.s.id, name: it.s.name, message: `could not be made solid: ${err.message || 'its outline may cross itself'}` });
    }
  }
  const tExact = performance.now();

  const banded = [];
  for (const it of [...items.map((x) => (x.overlap && x.edge ? stepsFor(x) : [x])).flat(), ...late]) {
    if (!it.overlap && !it.stepped) continue;
    try {
      const pieces = itemPieces(it);
      if (!pieces.length) throw new Error('it has no area');
      banded.push({ ...it, pieces });
    } catch (err) {
      problems.push({ id: it.s.id, name: it.s.name, message: `could not be made solid: ${err.message || 'its outline may cross itself'}` });
    }
  }
  for (const m of bandMeshes(banded)) outputs.push({ colorId: m.colorId, layerId: m.layerId, mesh: { positions: m.positions, triangles: m.triangles } });
  const tBands = performance.now();

  // Imported meshes are added as they are; they aren't trimmed against other colors yet.
  for (const mi of meshItems) {
    const other = [...items, ...meshItems].find((o) => o !== mi && o.colorId !== mi.colorId && overlaps(o, mi) && areasOverlap(mi, o));
    if (other) problems.push({ id: mi.s.id, name: mi.s.name, message: `overlaps ${other.s.name}: models aren't trimmed yet, so the slicer decides the color where they overlap` });
    outputs.push({ colorId: mi.s.colorId, layerId: mi.s.layerId ?? null, mesh: { positions: mi.positions, triangles: new Uint32Array(mi.triangles) } });
  }

  // Export: one mesh per color (3MF part). Preview: one flat-shaded part per output.
  const parts = [];
  let triangles = 0;
  for (const o of outputs) {
    triangles += o.mesh.triangles.length / 3;
    if (quality === 'export') {
      const part = parts.find((p) => p.colorId === o.colorId);
      if (part) Object.assign(part, appendMesh(part, o.mesh));
      else parts.push({ colorId: o.colorId, positions: o.mesh.positions, triangles: o.mesh.triangles });
    } else {
      parts.push({ colorId: o.colorId, layerId: o.layerId, ...(o.mesh.vertices ? o.mesh : flatShaded(o.mesh.positions, o.mesh.triangles)) });
    }
  }
  const colors = new Set(parts.map((p) => p.colorId)).size;
  const buildMs = Math.round(performance.now() - t0);
  const timing = { exact, exactMs: Math.round(tExact - t0), banded: banded.length, bandMs: Math.round(tBands - tExact) };
  return { parts, problems, stats: { shapes: new Set([...items, ...meshItems].map((it) => it.s.id)).size, colors, triangles, buildMs, timing } };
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
