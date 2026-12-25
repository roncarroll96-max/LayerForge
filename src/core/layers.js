// Layers: each layer is one slab of the print. Layers stack bottom to top on their own, and every
// shape on a layer takes the layer's base height and thickness (a shape may have its own thickness).
// applyLayers() runs after every document change and writes each shape's z and thickness, so the
// 3D build and export keep reading plain per-shape heights.
//
// doc.layers: bottom first, [{ id, name, thickness, visible, locked, inlay }]
// doc.activeLayerId: where new shapes go · doc.faceDown: print upside down (flip + mirror in 3D)
// shape.layerId, shape.ownThickness (null = the layer's thickness), shape.lift (mm above the layer's
// base, 0 by default; set by moving up and down in 3D or dropping onto another object)
import { appState, setState } from './appState.js';
import {
  changeDoc, newId, setSelection, groupChain, groupMembers, pruneGroups, resolveHeights, copyNamer,
} from './document.js';
import { isCutter } from './geometry.js';

export const BASE_LAYER_THICKNESS = 2; // mm, the bottom layer
export const LAYER_THICKNESS = 1;      // mm, layers added above
const MIN_FLOOR = 0.2;                 // mm an inlay always leaves under it
const round = (v) => Math.round(v * 1000) / 1000;

let seq = 0;
export const newLayerId = () => `L${Date.now().toString(36)}${(seq++).toString(36)}`;

export function makeLayer(name, thickness = LAYER_THICKNESS, extra = {}) {
  return { id: newLayerId(), name, thickness, visible: true, locked: false, inlay: false, ...extra };
}

// ---------- heights ----------
// Works out every layer's base and top and writes them onto the shapes. Keeps doc.shapes sorted
// by layer (bottom layer first), keeping the order within each layer.
export function applyLayers(doc) {
  if (!Array.isArray(doc.layers) || !doc.layers.length) doc.layers = [makeLayer('Layer 1', BASE_LAYER_THICKNESS)];
  const index = new Map(doc.layers.map((l, i) => [l.id, i]));
  if (!index.has(doc.activeLayerId)) doc.activeLayerId = doc.layers[doc.layers.length - 1].id;
  doc.layers[0].inlay = false; // nothing to sink into
  let prevBase = 0, prevTop = 0;
  doc.layers.forEach((L, i) => {
    if (!(L.thickness > 0)) L.thickness = LAYER_THICKNESS;
    if (i === 0) {
      L.base = 0; L.top = L.thickness; L.depth = L.thickness; L.clamped = false;
    } else if (L.inlay) {
      // Sunk into the layer below, flush with its top, never through its bottom.
      const floor = prevBase + Math.min(MIN_FLOOR, (prevTop - prevBase) / 2);
      L.base = round(Math.max(prevTop - L.thickness, floor));
      L.clamped = L.base > prevTop - L.thickness + 1e-6;
      L.top = prevTop; L.depth = round(prevTop - L.base);
    } else {
      L.base = prevTop; L.top = round(prevTop + L.thickness); L.depth = L.thickness; L.clamped = false;
    }
    if (!L.inlay) { prevBase = L.base; prevTop = L.top; }
  });
  const active = doc.layers[index.get(doc.activeLayerId)];
  for (const s of doc.shapes) {
    let L = index.has(s.layerId) ? doc.layers[index.get(s.layerId)] : null;
    if (!L) { L = active; s.layerId = L.id; }
    if (!(s.ownThickness > 0)) s.ownThickness = null;
    // Never below the plate, except a cutter (it prints nothing), so it can cut right through.
    s.lift = Number.isFinite(s.lift) ? (isCutter(s) ? round(s.lift) : Math.max(round(s.lift), -L.base)) : 0;
    s.z = round(L.base + s.lift);
    s.thickness = s.ownThickness ?? L.depth;
    s.restsOn = null;
  }
  const order = new Map(doc.shapes.map((s, i) => [s.id, i]));
  doc.shapes.sort((a, b) => index.get(a.layerId) - index.get(b.layerId) || order.get(a.id) - order.get(b.id));
}

// Layers built from shapes' heights (projects from before layers, imports, easyCAD3D files):
// shapes at the same base height share a layer, whose thickness reaches up to the next layer
// (the top one takes its shapes' most common thickness). Shapes of another thickness keep it as
// their own. Sets layerId / ownThickness on the shapes; returns the layers, bottom first.
export function layersFromHeights(shapes, nameFor = (i) => `Layer ${i + 1}`) {
  if (!shapes.length) return [];
  const heights = resolveHeights(shapes);
  const zOf = (s) => round(heights.get(s.id) ?? s.z ?? 0);
  const zs = [...new Set(shapes.map(zOf))].sort((a, b) => a - b);
  const layers = zs.map((z, i) => {
    const on = shapes.filter((s) => zOf(s) === z);
    const next = zs[i + 1];
    let thickness = next !== undefined ? round(next - (i === 0 ? 0 : z)) : mostCommon(on.map((s) => round(s.thickness)));
    if (i === 0 && next === undefined) thickness = mostCommon(on.map((s) => round(s.thickness)));
    if (!(thickness > 0)) thickness = LAYER_THICKNESS;
    const layer = makeLayer(nameFor(i, zs.length, on), thickness);
    for (const s of on) {
      s.layerId = layer.id;
      s.ownThickness = Math.abs(round(s.thickness) - thickness) > 1e-6 ? s.thickness : null;
      s.restsOn = null;
    }
    return layer;
  });
  return layers;
}

// A traced picture: the backplate (shapes `isPlate` picks) on its own layer and every color on
// one layer above it, however the colors were raised. A raised color keeps its height as a lift
// within that layer, so you can sort the colors onto your own layers afterwards.
export function plateAndColorLayers(shapes, isPlate) {
  if (!shapes.length) return [];
  const heights = resolveHeights(shapes);
  const zOf = (s) => round(heights.get(s.id) ?? s.z ?? 0);
  const plate = shapes.filter(isPlate);
  const colors = shapes.filter((s) => !isPlate(s));
  const layers = [];
  for (const on of [plate, colors]) {
    if (!on.length) continue;
    const base = Math.min(...on.map(zOf));
    const thickness = mostCommon(on.map((s) => round(s.thickness))) || LAYER_THICKNESS;
    const layer = makeLayer(`Layer ${layers.length + 1}`, thickness);
    for (const s of on) {
      s.layerId = layer.id;
      s.ownThickness = Math.abs(round(s.thickness) - thickness) > 1e-6 ? s.thickness : null;
      s.lift = round(zOf(s) - base);
      s.restsOn = null;
    }
    layers.push(layer);
  }
  return layers;
}

function mostCommon(values) {
  const count = new Map();
  for (const v of values) count.set(v, (count.get(v) || 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? LAYER_THICKNESS;
}

// ---------- lookups ----------
export const layerById = (id, doc = appState.doc) => doc.layers?.find((l) => l.id === id) || null;
export const layerOf = (s, doc = appState.doc) => layerById(s?.layerId, doc);
export const activeLayer = () => layerById(appState.doc.activeLayerId) || appState.doc.layers[appState.doc.layers.length - 1];
export const layerIndex = (id) => appState.doc.layers.findIndex((l) => l.id === id);

// Shown in the 2D and 3D views: the shape, its layer, and solo all allow it.
export function layerShown(L) {
  return !!L && L.visible && (!appState.soloLayerId || appState.soloLayerId === L.id);
}
export function isShown(s) {
  const L = layerOf(s);
  return s.visible && (L ? layerShown(L) : true) && (!s.on || goesWith(s, isShown));
}
// Holes and text are hidden along with the object they are on.
const goesWith = (s, shown) => { const host = appState.doc.shapes.find((o) => o.id === s.on); return !host || host.on === s.id || shown(host); };
export const isLocked = (s) => !!layerOf(s)?.locked;
// Goes into the 3MF: solo is only a way of looking, so it doesn't leave layers out.
export function isExported(s) {
  const L = layerOf(s);
  return s.visible && (L ? L.visible : true) && (!s.on || goesWith(s, isExported));
}
export const shapesOnLayer = (id, doc = appState.doc) => doc.shapes.filter((s) => s.layerId === id);

// Each layer's slab as printed (face-down flips the order), bottom first: [{ id, z0, z1 }].
export function printedBands(doc = appState.doc) {
  const total = Math.max(0, ...doc.layers.map((l) => l.top ?? 0));
  return doc.layers.map((l) => (doc.faceDown
    ? { id: l.id, z0: round(total - l.top), z1: round(total - l.base) }
    : { id: l.id, z0: l.base, z1: l.top }));
}

// ---------- commands (each one undo step) ----------
export function setActiveLayer(id) {
  if (!layerById(id) || appState.doc.activeLayerId === id) return;
  changeDoc((doc) => { doc.activeLayerId = id; }, { undo: false, dirty: false });
}

// A new layer just above `aboveId` (default: the active layer); it becomes the active layer.
export function addLayer({ aboveId = appState.doc.activeLayerId, name, thickness } = {}) {
  const used = new Set(appState.doc.layers.map((l) => l.name));
  let n = appState.doc.layers.length + 1;
  while (used.has(`Layer ${n}`)) n++;
  const layer = makeLayer(name || `Layer ${n}`, thickness ?? LAYER_THICKNESS);
  changeDoc((doc) => {
    const i = doc.layers.findIndex((l) => l.id === aboveId);
    doc.layers.splice(i < 0 ? doc.layers.length : i + 1, 0, layer);
    doc.activeLayerId = layer.id;
  });
  setSelection([]); // you're starting on the new, empty layer
  return layer;
}

export function updateLayer(id, patch, options) {
  changeDoc((doc) => {
    const L = doc.layers.find((l) => l.id === id);
    if (L) Object.assign(L, patch);
  }, options);
  if (patch.locked) setSelection(appState.selection); // drops the newly locked shapes
  if (patch.visible === false && appState.soloLayerId === id) setState({ soloLayerId: null });
}

// dir: +1 up one, -1 down one.
export function moveLayer(id, dir) {
  const i = layerIndex(id), j = i + dir;
  if (i < 0 || j < 0 || j >= appState.doc.layers.length) return;
  changeDoc((doc) => { [doc.layers[i], doc.layers[j]] = [doc.layers[j], doc.layers[i]]; });
}

// Put a layer at a new position (0 = bottom), e.g. after dragging it in the list.
export function moveLayerTo(id, to) {
  const i = layerIndex(id);
  if (i < 0 || i === to) return;
  changeDoc((doc) => {
    const [L] = doc.layers.splice(i, 1);
    doc.layers.splice(Math.max(0, Math.min(to, doc.layers.length)), 0, L);
  });
}

// mode 'delete': its shapes go too; 'move': they go to the layer below (above, for the bottom one).
export function deleteLayer(id, mode = 'move') {
  const layers = appState.doc.layers;
  const i = layerIndex(id);
  if (i < 0 || layers.length < 2) return 'There is always at least one layer';
  const target = layers[i > 0 ? i - 1 : 1];
  const count = shapesOnLayer(id).length;
  changeDoc((doc) => {
    if (mode === 'delete') doc.shapes = doc.shapes.filter((s) => s.layerId !== id);
    else for (const s of doc.shapes) if (s.layerId === id) s.layerId = target.id;
    doc.layers = doc.layers.filter((l) => l.id !== id);
    if (doc.activeLayerId === id) doc.activeLayerId = target.id;
    pruneGroups(doc);
  });
  if (appState.soloLayerId === id) setState({ soloLayerId: null });
  setSelection(appState.selection);
  const name = layers[i]?.name || 'Layer';
  if (!count) return `Deleted ${name}`;
  return mode === 'delete' ? `Deleted ${name} and its ${count} shape(s)` : `Deleted ${name}; its ${count} shape(s) moved to ${target.name}`;
}

// A copy of the layer and its shapes, just above it. Groups that lie wholly on the layer are
// copied too; shapes from groups that reach other layers come out ungrouped.
export function duplicateLayer(id) {
  const doc0 = appState.doc;
  const L = layerById(id);
  if (!L) return '';
  const copy = makeLayer(copyNamer(doc0.layers.map((l) => l.name))(L.name), L.thickness, { inlay: L.inlay });
  const shapeName = copyNamer(doc0.shapes.map((s) => s.name));
  const groupName = copyNamer(Object.values(doc0.groups).map((g) => g.name || 'Group'));
  const src = shapesOnLayer(id);
  const onLayer = new Set(src.map((s) => s.id));
  const groupMap = new Map();
  for (const s of src) {
    for (const g of groupChain(s.groupId)) {
      if (!groupMap.has(g) && groupMembers(g).every((m) => onLayer.has(m))) groupMap.set(g, newId('g'));
    }
  }
  const newIds = new Map(src.map((s) => [s.id, newId()]));
  const copies = src.map((s) => ({
    ...structuredClone(s), id: newIds.get(s.id), ...(s.on ? { on: newIds.get(s.on) || s.on } : {}), name: shapeName(s.name), layerId: copy.id,
    groupId: groupChain(s.groupId).map((g) => groupMap.get(g)).find(Boolean) || null,
  }));
  changeDoc((doc) => {
    for (const [oldId, gid] of groupMap) {
      const parent = doc0.groups[oldId]?.parentId;
      doc.groups[gid] = { name: groupName(doc0.groups[oldId]?.name || 'Group'), parentId: groupMap.get(parent) || null };
    }
    doc.layers.splice(layerIndex(id) + 1, 0, copy);
    doc.shapes.push(...copies);
    doc.activeLayerId = copy.id;
    pruneGroups(doc);
  });
  setSelection(copies.map((c) => c.id));
  return `Made ${copy.name} with ${copies.length} shape(s)`;
}

export function moveShapesToLayer(ids, layerId) {
  const L = layerById(layerId);
  if (!L || !ids.length) return '';
  const set = new Set(ids);
  changeDoc((doc) => { for (const s of doc.shapes) if (set.has(s.id)) s.layerId = layerId; });
  setSelection(appState.selection); // a locked target drops them from the selection
  return `Moved ${ids.length} shape(s) to ${L.name}${L.locked ? ' (locked, so they are no longer selected)' : ''}`;
}

export function selectLayerShapes(id) {
  const L = layerById(id);
  if (L?.locked) return `${L.name} is locked: unlock it to select its shapes`;
  setSelection(shapesOnLayer(id).filter((s) => s.visible).map((s) => s.id));
  return '';
}

export function toggleSolo(id) {
  setState({ soloLayerId: appState.soloLayerId === id ? null : id });
}

export function setFaceDown(on) {
  changeDoc((doc) => { doc.faceDown = !!on; });
}

// A shape's own thickness (null = follow its layer).
export function setOwnThickness(ids, value) {
  const set = new Set(ids);
  changeDoc((doc) => { for (const s of doc.shapes) if (set.has(s.id)) s.ownThickness = value > 0 ? value : null; }, { coalesce: 'thickness' });
}
