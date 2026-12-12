// CAD engine worker. Loads OpenCascade (via replicad) off the main thread so the UI never freezes,
// and turns the design's shapes into exact solids, then into meshes for the 3D view or a 3MF file.
import opencascade from 'replicad-opencascadejs';
import wasmUrl from 'replicad-opencascadejs/wasm?url';
import {
  setOC, draw, drawCircle, drawEllipse, drawRectangle, drawRoundedRectangle,
} from 'replicad';
import { localOutline, localPieces, worldOutline, isClosed, bboxOfPoints } from '../core/geometry.js';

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

// An open line becomes a printable outline: one slot per segment with round ends, merged.
function strokeDrawing(pts, width) {
  const r = Math.max(width, 0.05) / 2;
  let result = null;
  const add = (d) => { result = result ? result.fuse(d) : d; };
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
    const len = Math.hypot(bx - ax, by - ay);
    if (len <= EPS) continue;
    const nx = (-(by - ay) / len) * r, ny = ((bx - ax) / len) * r;
    add(polyDrawing([[ax + nx, ay + ny], [bx + nx, by + ny], [bx - nx, by - ny], [ax - nx, ay - ny]]));
  }
  for (const [x, y] of pts) add(drawCircle(r).translate([x, y]));
  if (!result) throw new Error('line has no length');
  return result;
}

function shapeDrawing(s) {
  const { width: w, height: h, params: p } = s;
  let d;
  if (s.type === 'rect') {
    const r = Math.min(p.cornerRadius || 0, w / 2 - 0.001, h / 2 - 0.001);
    d = r > 0.01 ? drawRoundedRectangle(w, h, r) : drawRectangle(w, h);
  } else if (s.type === 'ellipse') {
    if (Math.abs(w - h) < 1e-6) d = drawCircle(w / 2);
    else if (w > h) d = drawEllipse(w / 2, h / 2);
    else d = drawEllipse(h / 2, w / 2).rotate(90, [0, 0]);
  } else if (s.type === 'region') {
    // Each piece: outer outline minus its holes; pieces are then merged.
    for (const pc of localPieces(s)) {
      if (crossesItself(pc.outer)) throw new Error('an outline crosses itself');
      let piece = polyDrawing(pc.outer);
      for (const hole of pc.holes) piece = piece.cut(polyDrawing(hole));
      d = d ? d.fuse(piece) : piece;
    }
    if (!d) throw new Error('it has no outline');
  } else if (isClosed(s)) {
    const pts = localOutline(s);
    if (crossesItself(pts)) throw new Error('its outline crosses itself; move a point so the edges no longer cross');
    d = polyDrawing(pts);
  } else {
    d = strokeDrawing(localOutline(s), p.strokeWidth || 1);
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
  const pad = isClosed(s) ? 0 : (s.params.strokeWidth || 1) / 2;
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

// shapes: visible shapes in stack order (bottom first) with resolved base height `z`.
function buildModel(shapes, quality) {
  const t0 = performance.now();
  const problems = [];
  const items = [];

  for (const s of shapes) {
    try {
      if (!(s.thickness > 0)) throw new Error('thickness must be more than 0');
      const solid = shapeDrawing(s).sketchOnPlane('XY', s.z).extrude(s.thickness);
      items.push({ s, solid, z0: s.z, z1: s.z + s.thickness, box: footprint(s) });
    } catch (err) {
      problems.push({ id: s.id, name: s.name, message: `could not be made solid: ${err.message || 'its outline may cross itself'}` });
    }
  }

  // Where different colors overlap at the same height, the shape higher in the stack wins.
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i], b = items[j];
      if (a.s.colorId === b.s.colorId) continue;
      if (Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0) <= EPS || !boxesOverlap(a.box, b.box)) continue;
      try {
        a.solid = a.solid.cut(b.solid);
      } catch (err) {
        problems.push({ id: a.s.id, name: a.s.name, message: `could not be trimmed where ${b.s.name} covers it` });
      }
    }
  }

  // One solid per filament color.
  const byColor = new Map();
  for (const it of items) {
    const prev = byColor.get(it.s.colorId);
    try {
      byColor.set(it.s.colorId, prev ? prev.fuse(it.solid) : it.solid);
    } catch (err) {
      problems.push({ id: it.s.id, name: it.s.name, message: 'could not be merged with other shapes of its color' });
    }
  }

  const parts = [];
  let triangles = 0;
  for (const [colorId, solid] of byColor) {
    try {
      const mesh = quality === 'export' ? exportMesh(solid) : previewMesh(solid);
      if (!mesh.triangles.length) continue;
      triangles += mesh.triangles.length / 3;
      parts.push({ colorId, ...mesh });
    } catch (err) {
      problems.push({ id: null, name: colorId, message: 'could not be converted to triangles' });
    }
  }

  const buildMs = Math.round(performance.now() - t0);
  return { parts, problems, stats: { shapes: items.length, colors: parts.length, triangles, buildMs } };
}

self.onmessage = async (ev) => {
  const { id, type } = ev.data;
  try {
    if (type === 'init') {
      const loadMs = await loadEngine();
      self.postMessage({ id, ok: true, result: { loadMs } });
    } else if (type === 'buildModel') {
      await loadEngine();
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
