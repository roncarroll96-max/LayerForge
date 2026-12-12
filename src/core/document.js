// Document editing. Every change goes through changeDoc(), which records undo history,
// tracks unsaved changes and notifies the views.
import { appState, setState, blankDocument } from './appState.js';
import { shapesBBox, hitTest } from './geometry.js';
import { createLogger } from './log.js';

const log = createLogger('document');

export const TYPE_LABELS = {
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  polygon: 'Polygon',
  star: 'Star',
  path: 'Path',
  line: 'Line',
  region: 'Shape',
  text: 'Text',
  union: 'Union',
  difference: 'Difference',
  intersection: 'Intersection',
  combined: 'Combined',
  offset: 'Offset',
};

// Default thicknesses: a shape on the plate is a base layer, a shape on another shape is a color layer.
export const DEFAULT_BASE_THICKNESS = 2;
export const DEFAULT_LAYER_THICKNESS = 1;

let idSeq = 0;
export const newId = (prefix = 's') => `${prefix}${Date.now().toString(36)}${(idSeq++).toString(36)}`;

// ---------- undo / redo ----------
const HISTORY_LIMIT = 100;
const undoStack = [];
const redoStack = [];
let gesture = null;           // open drag: the whole drag is one undo step
let lastCoalesce = { key: null, time: 0 };

function snapshot() {
  const d = appState.doc;
  return JSON.stringify({ shapes: d.shapes, groups: d.groups, plate: appState.plate });
}

function pushUndo(coalesceKey) {
  const now = Date.now();
  if (coalesceKey && coalesceKey === lastCoalesce.key && now - lastCoalesce.time < 1200) {
    lastCoalesce.time = now;
    return;
  }
  lastCoalesce = { key: coalesceKey || null, time: now };
  undoStack.push(snapshot());
  if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
  redoStack.length = 0;
}

function restore(snap) {
  const data = JSON.parse(snap);
  appState.doc.shapes = data.shapes;
  appState.doc.groups = data.groups || {};
  appState.doc.dirty = true;
  const ids = new Set(data.shapes.map((s) => s.id));
  setState({
    plate: data.plate,
    selection: appState.selection.filter((id) => ids.has(id)),
    docVersion: appState.docVersion + 1,
    historyVersion: appState.historyVersion + 1,
  });
}

export function undo() {
  if (!undoStack.length) return false;
  redoStack.push(snapshot());
  restore(undoStack.pop());
  lastCoalesce = { key: null, time: 0 };
  return true;
}

export function redo() {
  if (!redoStack.length) return false;
  undoStack.push(snapshot());
  restore(redoStack.pop());
  lastCoalesce = { key: null, time: 0 };
  return true;
}

export const canUndo = () => undoStack.length > 0;
export const canRedo = () => redoStack.length > 0;

export function beginGesture() { gesture = { recorded: false }; }
export function endGesture() { gesture = null; }

// options.undo = false for changes that shouldn't be undoable; options.coalesce merges rapid
// repeats (e.g. arrow-key nudges) into one step.
export function changeDoc(mutator, { dirty = true, undo: recordUndo = true, coalesce } = {}) {
  if (recordUndo) {
    if (gesture) {
      if (!gesture.recorded) { pushUndo(null); gesture.recorded = true; }
    } else {
      pushUndo(coalesce);
    }
  }
  mutator(appState.doc);
  if (dirty) appState.doc.dirty = true;
  setState({ docVersion: appState.docVersion + 1, historyVersion: appState.historyVersion + 1 });
}

export function replaceDocument(doc) {
  undoStack.length = 0;
  redoStack.length = 0;
  setState({ doc, selection: [], docVersion: appState.docVersion + 1, historyVersion: appState.historyVersion + 1 });
  log.info(`document: ${doc.name} (${doc.shapes.length} shapes)`);
}

export function newDocument() {
  replaceDocument(blankDocument());
}

// ---------- lookups ----------
export function getShape(id) {
  return appState.doc.shapes.find((s) => s.id === id) || null;
}

export function selectedShapes() {
  const ids = new Set(appState.selection);
  return appState.doc.shapes.filter((s) => ids.has(s.id));
}

// Base height of every shape, following "sits on" links (missing links count as the plate).
export function resolveHeights(shapes = appState.doc.shapes) {
  const byId = new Map(shapes.map((s) => [s.id, s]));
  const z = new Map();
  const visit = (s, depth) => {
    if (z.has(s.id)) return z.get(s.id);
    let base = s.z || 0;
    const under = s.restsOn && byId.get(s.restsOn);
    if (under && depth < 64) base = visit(under, depth + 1) + (under.thickness ?? DEFAULT_BASE_THICKNESS);
    z.set(s.id, base);
    return base;
  };
  for (const s of shapes) visit(s, 0);
  return z;
}

// Shapes resting (directly or indirectly) on `id`, to stop circular "sits on" links.
export function dependentsOf(id) {
  const out = new Set();
  let grew = true;
  while (grew) {
    grew = false;
    for (const s of appState.doc.shapes) {
      if (!out.has(s.id) && (s.restsOn === id || out.has(s.restsOn))) { out.add(s.id); grew = true; }
    }
  }
  return out;
}

// Topmost visible shape under a point, ignoring `exclude` ids.
function shapeUnder(pt, exclude = new Set()) {
  const shapes = appState.doc.shapes;
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i];
    if (s.visible && !exclude.has(s.id) && hitTest(s, pt, 0)) return s;
  }
  return null;
}

// ---------- selection and groups ----------
export function groupMembers(groupId) {
  return appState.doc.shapes.filter((s) => s.groupId === groupId).map((s) => s.id);
}

// Expands ids so a grouped shape brings its whole group (canvas clicks use this).
export function withGroups(ids) {
  const out = new Set(ids);
  for (const id of ids) {
    const s = getShape(id);
    if (s?.groupId) for (const m of groupMembers(s.groupId)) out.add(m);
  }
  return [...out];
}

export function setSelection(ids) {
  setState({ selection: [...new Set(ids)] });
}

export function toggleInSelection(ids) {
  const list = Array.isArray(ids) ? ids : [ids];
  const sel = new Set(appState.selection);
  const allIn = list.every((id) => sel.has(id));
  for (const id of list) allIn ? sel.delete(id) : sel.add(id);
  setSelection([...sel]);
}

export function selectAll() {
  setSelection(appState.doc.shapes.filter((s) => s.visible).map((s) => s.id));
}

export function groupSelected() {
  const ids = appState.selection;
  if (ids.length < 2) return;
  const id = newId('g');
  const used = new Set(Object.values(appState.doc.groups).map((g) => g.name));
  let n = 1;
  while (used.has(`Group ${n}`)) n++;
  changeDoc((doc) => {
    doc.groups[id] = { name: `Group ${n}` };
    for (const s of doc.shapes) if (ids.includes(s.id)) s.groupId = id;
    pruneGroups(doc);
  });
}

export function ungroupSelected() {
  const groups = new Set(selectedShapes().map((s) => s.groupId).filter(Boolean));
  if (!groups.size) return;
  changeDoc((doc) => {
    for (const s of doc.shapes) if (groups.has(s.groupId)) s.groupId = null;
    pruneGroups(doc);
  });
}

export function renameGroup(groupId, name) {
  changeDoc((doc) => { if (doc.groups[groupId]) doc.groups[groupId].name = name; });
}

// Groups with fewer than two members disappear.
function pruneGroups(doc) {
  const counts = {};
  for (const s of doc.shapes) if (s.groupId) counts[s.groupId] = (counts[s.groupId] || 0) + 1;
  for (const s of doc.shapes) if (s.groupId && counts[s.groupId] < 2) s.groupId = null;
  for (const id of Object.keys(doc.groups)) if (!(counts[id] >= 2)) delete doc.groups[id];
}

// ---------- shape edits ----------
export function nextName(kind) {
  const base = TYPE_LABELS[kind] || 'Shape';
  const used = new Set(appState.doc.shapes.map((s) => s.name));
  let n = 1;
  while (used.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

// props: { type, x, y, width, height, rotation?, params, colorId?, nameKind? }
// A new shape drawn over another one automatically sits on top of it.
export function addShape(props) {
  const { nameKind, ...rest } = props;
  const under = shapeUnder([props.x, props.y]);
  const shape = {
    id: newId(),
    name: nextName(nameKind || props.type),
    rotation: 0,
    colorId: appState.currentFilament,
    visible: true,
    z: 0,
    thickness: under ? DEFAULT_LAYER_THICKNESS : DEFAULT_BASE_THICKNESS,
    restsOn: under ? under.id : null,
    groupId: null,
    ...rest,
    params: { ...(props.params || {}) },
  };
  changeDoc((doc) => doc.shapes.push(shape));
  setSelection([shape.id]);
  log.info(`added ${shape.name}${under ? ` on ${under.name}` : ''}`);
  return shape;
}

// Replace `consumedIds` with `newShapes` (complete shape objects) at the stack position of
// the lowest consumed shape, in one undo step. Shapes that sat on a consumed shape now sit on
// the first new shape; a new shape that would sit on a consumed shape keeps its height instead.
export function replaceShapes(consumedIds, newShapes) {
  const consumed = new Set(consumedIds);
  const heights = resolveHeights();
  changeDoc((doc) => {
    const index = doc.shapes.findIndex((s) => consumed.has(s.id));
    for (const ns of newShapes) {
      if (ns.restsOn && consumed.has(ns.restsOn)) {
        ns.z = heights.get(ns.restsOn) + (doc.shapes.find((s) => s.id === ns.restsOn).thickness ?? DEFAULT_BASE_THICKNESS);
        ns.restsOn = null;
      }
    }
    for (const s of doc.shapes) {
      if (!consumed.has(s.id) && consumed.has(s.restsOn)) s.restsOn = newShapes[0]?.id ?? null;
    }
    const kept = doc.shapes.filter((s) => !consumed.has(s.id));
    const at = index < 0 ? kept.length : doc.shapes.slice(0, index).filter((s) => !consumed.has(s.id)).length;
    kept.splice(at, 0, ...newShapes);
    doc.shapes = kept;
    pruneGroups(doc);
  });
  setSelection(newShapes.map((s) => s.id));
}

// Insert complete shape objects directly below `belowId` in the stack (one undo step).
export function insertShapesBelow(belowId, newShapes) {
  changeDoc((doc) => {
    const i = doc.shapes.findIndex((s) => s.id === belowId);
    doc.shapes.splice(i < 0 ? 0 : i, 0, ...newShapes);
  });
}

export function updateShapes(ids, fn, options) {
  const set = new Set(ids);
  changeDoc((doc) => { for (const s of doc.shapes) if (set.has(s.id)) fn(s); }, options);
}

export function deleteSelected() {
  const ids = new Set(appState.selection);
  if (!ids.size) return;
  const heights = resolveHeights();
  changeDoc((doc) => {
    // Shapes sitting on a deleted shape stay at the same height, now on their own.
    for (const s of doc.shapes) {
      if (!ids.has(s.id) && ids.has(s.restsOn)) { s.z = heights.get(s.id); s.restsOn = null; }
    }
    doc.shapes = doc.shapes.filter((s) => !ids.has(s.id));
    pruneGroups(doc);
  });
  setSelection([]);
}

export function duplicateSelected() {
  const src = selectedShapes();
  if (!src.length) return;
  const idMap = new Map(src.map((s) => [s.id, newId()]));
  const groupMap = new Map();
  for (const s of src) if (s.groupId && !groupMap.has(s.groupId)) groupMap.set(s.groupId, newId('g'));
  const copies = src.map((s) => ({
    ...structuredClone(s),
    id: idMap.get(s.id),
    name: `${s.name} copy`,
    x: s.x + 5,
    y: s.y - 5,
    restsOn: idMap.get(s.restsOn) || s.restsOn,  // copies stacked together stay stacked
    groupId: s.groupId ? groupMap.get(s.groupId) : null,
  }));
  changeDoc((doc) => {
    for (const [oldId, newGroupId] of groupMap) {
      doc.groups[newGroupId] = { name: `${doc.groups[oldId]?.name || 'Group'} copy` };
    }
    doc.shapes.push(...copies);
    pruneGroups(doc);
  });
  setSelection(copies.map((c) => c.id));
}

export function moveSelectedBy(dx, dy) {
  updateShapes(appState.selection, (s) => { s.x += dx; s.y += dy; }, { coalesce: 'nudge' });
}

// dir: +1 raise one, -1 lower one, 'top', 'bottom'
export function reorderSelected(dir) {
  const ids = new Set(appState.selection);
  if (!ids.size) return;
  changeDoc((doc) => {
    const arr = doc.shapes;
    if (dir === 'top' || dir === 'bottom') {
      const picked = arr.filter((s) => ids.has(s.id));
      const rest = arr.filter((s) => !ids.has(s.id));
      doc.shapes = dir === 'top' ? [...rest, ...picked] : [...picked, ...rest];
      return;
    }
    const order = dir > 0 ? [...arr.keys()].reverse() : [...arr.keys()];
    for (const i of order) {
      const j = i + dir;
      if (!ids.has(arr[i].id) || j < 0 || j >= arr.length || ids.has(arr[j].id)) continue;
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
  }, { coalesce: 'reorder' });
}

// "Sit on shape below": rest each selected shape on the topmost shape beneath its centre.
export function sitOnShapeBelow() {
  const sel = selectedShapes();
  changeDoc((doc) => {
    for (const s of sel) {
      const exclude = new Set([s.id, ...dependentsOf(s.id)]);
      const under = shapeUnder([s.x, s.y], exclude);
      const target = doc.shapes.find((x) => x.id === s.id);
      target.restsOn = under ? under.id : null;
      if (!under) target.z = 0;
    }
  });
}

export function selectionBBox() {
  return shapesBBox(selectedShapes());
}
