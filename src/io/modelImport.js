// STL and 3MF model import. Each part becomes a mesh shape with its own color; parts of one
// multi-part object are grouped. The whole import is centred on the plate and set on it.
import { unzipSync, strFromU8 } from 'fflate';
import { newId } from '../core/document.js';
import { appState } from '../core/appState.js';
import { importColor, baseName } from './importCommon.js';
import { meshShapeFromTriangles } from './meshShapes.js';
import { createLogger } from '../core/log.js';

const log = createLogger('modelImport');

// Merges corners that sit at the same spot, so the mesh is one connected surface.
function weld(raw) {
  const map = new Map();
  const pos = [];
  const tris = new Uint32Array(raw.length / 3);
  for (let i = 0; i < raw.length; i += 3) {
    const key = `${Math.round(raw[i] * 1e4)},${Math.round(raw[i + 1] * 1e4)},${Math.round(raw[i + 2] * 1e4)}`;
    let idx = map.get(key);
    if (idx === undefined) { idx = pos.length / 3; map.set(key, idx); pos.push(raw[i], raw[i + 1], raw[i + 2]); }
    tris[i / 3] = idx;
  }
  // Drop triangles that collapsed to a line.
  const keep = [];
  for (let t = 0; t < tris.length; t += 3) {
    if (tris[t] !== tris[t + 1] && tris[t + 1] !== tris[t + 2] && tris[t] !== tris[t + 2]) keep.push(tris[t], tris[t + 1], tris[t + 2]);
  }
  return { positions: Float64Array.from(pos), triangles: Uint32Array.from(keep) };
}

// ---------- STL ----------
export function readSTL(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = bytes.length >= 84 ? dv.getUint32(80, true) : 0;
  let raw;
  if (bytes.length >= 84 && 84 + count * 50 === bytes.length) {
    raw = new Float64Array(count * 9);
    for (let t = 0; t < count; t++) {
      const o = 84 + t * 50 + 12;
      for (let k = 0; k < 9; k++) raw[t * 9 + k] = dv.getFloat32(o + k * 4, true);
    }
  } else {
    const text = strFromU8(bytes);
    if (!/^\s*solid/i.test(text) && !/facet/i.test(text)) throw new Error('This file is not a readable STL model.');
    const nums = [];
    const re = /vertex\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/g;
    let m;
    while ((m = re.exec(text))) nums.push(+m[1], +m[2], +m[3]);
    raw = Float64Array.from(nums.slice(0, nums.length - (nums.length % 9)));
  }
  if (!raw.length) throw new Error('This STL file has no triangles.');
  return weld(raw);
}

// ---------- 3MF ----------
const UNIT_MM = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

function parseMatrix(text) {
  const a = String(text || '').trim().split(/\s+/).map(Number);
  return a.length === 12 && a.every(Number.isFinite) ? a : IDENTITY;
}

// 3MF matrices are row vectors: p' = p · M (rows m00 m01 m02 / m10 m11 m12 / m20 m21 m22 / m30 m31 m32).
function compose(a, b) { // apply a, then b
  const r = new Array(12);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 3; j++) {
      r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j] + (i === 3 ? b[9 + j] : 0);
    }
  }
  return r;
}

const byTag = (el, tag) => [...el.getElementsByTagNameNS('*', tag)];
const attrPath = (el) => el.getAttribute('p:path') || [...el.attributes].find((a) => a.localName === 'path')?.value || null;
const cleanPath = (p) => String(p || '').replace(/^\//, '');

function bambuExtruders(files) {
  const out = { objects: new Map(), parts: new Map(), names: new Map() };
  const cfg = files['Metadata/model_settings.config'];
  if (!cfg) return out;
  const xml = new DOMParser().parseFromString(strFromU8(cfg), 'text/xml');
  for (const obj of byTag(xml, 'object')) {
    const ext = obj.querySelector(':scope > metadata[key="extruder"]')?.getAttribute('value');
    if (ext) out.objects.set(obj.getAttribute('id'), +ext);
    for (const part of byTag(obj, 'part')) {
      const pe = part.querySelector('metadata[key="extruder"]')?.getAttribute('value');
      const pn = part.querySelector('metadata[key="name"]')?.getAttribute('value');
      if (pe) out.parts.set(part.getAttribute('id'), +pe);
      if (pn) out.names.set(part.getAttribute('id'), pn);
    }
  }
  return out;
}

function bambuFilaments(files) {
  const cfg = files['Metadata/project_settings.config'];
  if (!cfg) return null;
  try {
    const j = JSON.parse(strFromU8(cfg));
    return { colors: j.filament_colour || [], names: j.filament_settings_id || [] };
  } catch { return null; }
}

// Returns { parts: [{ name, positions, triangles, hex, filamentName, itemIndex, itemName }], warnings }.
export function read3MF(bytes) {
  let files;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error('This file is not a readable 3MF model.');
  }
  const warnings = new Set();
  const models = new Map(); // path -> { doc, unit, objects: Map(id -> el), materials: Map(id -> colors[]) }
  const loadModel = (path) => {
    path = cleanPath(path);
    if (models.has(path)) return models.get(path);
    const entry = files[path];
    if (!entry) return null;
    const doc = new DOMParser().parseFromString(strFromU8(entry), 'text/xml');
    const root = doc.documentElement;
    const unit = UNIT_MM[root.getAttribute('unit') || 'millimeter'] || 1;
    const objects = new Map(byTag(doc, 'object').map((o) => [o.getAttribute('id'), o]));
    const materials = new Map();
    for (const bm of byTag(doc, 'basematerials')) materials.set(bm.getAttribute('id'), byTag(bm, 'base').map((b) => ({ hex: (b.getAttribute('displaycolor') || '').slice(0, 7), name: b.getAttribute('name') })));
    for (const cg of byTag(doc, 'colorgroup')) materials.set(cg.getAttribute('id'), byTag(cg, 'color').map((c) => ({ hex: (c.getAttribute('color') || '').slice(0, 7), name: null })));
    const m = { doc, unit, objects, materials };
    models.set(path, m);
    return m;
  };

  const rootRel = files['_rels/.rels'] ? /Target="([^"]+\.model)"/i.exec(strFromU8(files['_rels/.rels']))?.[1] : null;
  const mainPath = cleanPath(rootRel || Object.keys(files).find((f) => /^3D\/.*\.model$/i.test(f)) || '');
  const main = loadModel(mainPath);
  if (!main) throw new Error('This 3MF file has no model inside it.');

  const bambu = bambuExtruders(files);
  const fil = bambuFilaments(files);
  const parts = [];

  function emit(model, obj, matrix, ctx) {
    const meshEl = byTag(obj, 'mesh')[0];
    if (!meshEl) return;
    const v = byTag(meshEl, 'vertex');
    const raw = new Float64Array(v.length * 3);
    const k = model.unit;
    for (let i = 0; i < v.length; i++) {
      const x = +v[i].getAttribute('x') * k, y = +v[i].getAttribute('y') * k, z = +v[i].getAttribute('z') * k;
      raw[i * 3] = x * matrix[0] + y * matrix[3] + z * matrix[6] + matrix[9] * 1;
      raw[i * 3 + 1] = x * matrix[1] + y * matrix[4] + z * matrix[7] + matrix[10] * 1;
      raw[i * 3 + 2] = x * matrix[2] + y * matrix[5] + z * matrix[8] + matrix[11] * 1;
    }
    const tEls = byTag(meshEl, 'triangle');
    const tris = new Uint32Array(tEls.length * 3);
    let painted = false;
    for (let i = 0; i < tEls.length; i++) {
      tris[i * 3] = +tEls[i].getAttribute('v1');
      tris[i * 3 + 1] = +tEls[i].getAttribute('v2');
      tris[i * 3 + 2] = +tEls[i].getAttribute('v3');
      if (!painted && (tEls[i].hasAttribute('paint_color') || tEls[i].hasAttribute('slic3rpe:mmu_segmentation'))) painted = true;
    }
    if (painted) warnings.add('Colors painted onto triangles were not kept: each part gets one color.');
    // A mirrored placement turns triangles inside out: flip them back.
    const det = matrix[0] * (matrix[4] * matrix[8] - matrix[5] * matrix[7]) - matrix[1] * (matrix[3] * matrix[8] - matrix[5] * matrix[6]) + matrix[2] * (matrix[3] * matrix[7] - matrix[4] * matrix[6]);
    if (det < 0) for (let i = 0; i < tris.length; i += 3) { const t = tris[i + 1]; tris[i + 1] = tris[i + 2]; tris[i + 2] = t; }

    // Color: the object's material, else the slicer's filament number, else the parent's.
    let hex = null, filamentName = null;
    const pid = obj.getAttribute('pid') || tEls[0]?.getAttribute('pid');
    const pindex = obj.getAttribute('pindex') ?? tEls[0]?.getAttribute('p1') ?? '0';
    const mat = pid && model.materials.get(pid)?.[+pindex];
    const id = obj.getAttribute('id');
    const ext = bambu.parts.get(id) ?? ctx.extruder;
    if (ext && fil?.colors[ext - 1]) { hex = fil.colors[ext - 1]; filamentName = fil.names[ext - 1] || null; }
    else if (mat?.hex) { hex = mat.hex; filamentName = mat.name; }
    parts.push({
      name: bambu.names.get(id) || obj.getAttribute('name') || ctx.name || 'Part',
      raw, triangles: tris, hex: hex || '#9a9a9a', filamentName,
      itemIndex: ctx.itemIndex, itemName: ctx.name,
    });
  }

  function walk(model, objId, matrix, ctx, depth) {
    const obj = model.objects.get(objId);
    if (!obj || depth > 16) return;
    if (obj.getAttribute('type') && !['model', 'solidsupport'].includes(obj.getAttribute('type'))) {
      warnings.add('Support or other non-model objects were skipped.');
      return;
    }
    const c = { ...ctx, name: ctx.name || obj.getAttribute('name'), extruder: bambu.objects.get(objId) ?? ctx.extruder };
    const comps = byTag(obj, 'component');
    if (comps.length) {
      for (const comp of comps) {
        const sub = attrPath(comp) ? loadModel(attrPath(comp)) : model;
        if (!sub) { warnings.add('A part stored in another file inside the 3MF was missing.'); continue; }
        walk(sub, comp.getAttribute('objectid'), compose(parseMatrix(comp.getAttribute('transform')), matrix), { ...c, extruder: bambu.parts.get(comp.getAttribute('objectid')) ?? c.extruder }, depth + 1);
      }
    } else {
      emit(model, obj, matrix, c);
    }
  }

  const items = byTag(main.doc, 'item');
  items.forEach((item, i) => {
    const model = attrPath(item) ? loadModel(attrPath(item)) : main;
    if (!model) return;
    walk(model, item.getAttribute('objectid'), parseMatrix(item.getAttribute('transform')), { itemIndex: i, name: null, extruder: null }, 0);
  });
  if (!parts.length) throw new Error('This 3MF file has no printable parts.');

  // Weld each part.
  const out = parts.map((p) => {
    const raw = new Float64Array(p.triangles.length * 3);
    for (let t = 0; t < p.triangles.length; t++) {
      const v = p.triangles[t] * 3;
      raw[t * 3] = p.raw[v]; raw[t * 3 + 1] = p.raw[v + 1]; raw[t * 3 + 2] = p.raw[v + 2];
    }
    return { ...p, ...weld(raw) };
  });
  return { parts: out, warnings: [...warnings], itemCount: items.length };
}

// ---------- to shapes ----------
// parts: [{ name, positions, triangles, hex, filamentName, itemIndex, itemName }]
// Returns { shapes, groups }, centred on the plate and sitting on it.
export function modelShapes(parts, fileName) {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of parts) {
    for (let i = 0; i < p.positions.length; i += 3) {
      const x = p.positions[i], y = p.positions[i + 1], z = p.positions[i + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
    }
  }
  const offset = [-(minX + maxX) / 2, -(minY + maxY) / 2, -minZ];
  const colorIds = new Map();
  const shapes = [];
  const groups = {};
  const itemGroups = new Map();
  const perItem = new Map();
  for (const p of parts) perItem.set(p.itemIndex, (perItem.get(p.itemIndex) || 0) + 1);
  for (const p of parts) {
    const key = `${p.hex}|${p.filamentName}`;
    if (!colorIds.has(key)) colorIds.set(key, p.hex ? importColor(p.hex, p.filamentName) : appState.currentFilament);
    const s = meshShapeFromTriangles(p.positions, p.triangles, { name: p.name || baseName(fileName), colorId: colorIds.get(key), offset });
    if (!s) continue;
    if (perItem.get(p.itemIndex) > 1) {
      if (!itemGroups.has(p.itemIndex)) {
        const gid = newId('g');
        itemGroups.set(p.itemIndex, gid);
        groups[gid] = { name: p.itemName || baseName(fileName) };
      }
      s.groupId = itemGroups.get(p.itemIndex);
    }
    shapes.push(s);
  }
  log.info(`${fileName}: ${shapes.length} model part(s)`);
  return { shapes, groups };
}
