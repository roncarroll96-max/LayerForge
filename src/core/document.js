// Document editing. Every change goes through changeDoc(), which records undo history,
// tracks unsaved changes and notifies the views.
import { appState, setState, blankDocument } from './appState.js';
import { shapesBBox, hitTest } from './geometry.js';
import { createLogger } from './log.js';
import { applyLayers, isShown, isLocked } from './layers.js';
import { capture, follow, followersOf, withFollowers } from './together.js';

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
  mesh: 'Model',
  silhouette: 'Silhouette',
  union: 'Union',
  difference: 'Difference',
  intersection: 'Intersection',
  combined: 'Combined',
  weld: 'Weld',
  offset: 'Offset',
  box: 'Box',
  cylinder: 'Cylinder',
  cone: 'Cone',
  pyramid: 'Pyramid',
  sphere: 'Sphere',
  dome: 'Dome',
  tube: 'Tube',
  ring: 'Ring',
  wedge: 'Wedge',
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

// A copy of the design. The long point lists are shared with the shapes instead of copied (edits
// replace them, they never change one in place), so an undo step stays small however detailed the
// drawing is.
const POINT_LISTS = new Set(['pieces', 'nodes', 'more', 'pts']);
export function copyShape(s) {
  const { params, ...rest } = s;
  const copy = structuredClone(rest);
  copy.params = {};
  for (const [k, v] of Object.entries(params || {})) copy.params[k] = POINT_LISTS.has(k) ? v : structuredClone(v);
  return copy;
}

function snapshot() {
  const d = appState.doc;
  return {
    ...structuredClone({ groups: d.groups, layers: d.layers, activeLayerId: d.activeLayerId, faceDown: !!d.faceDown, plate: appState.plate }),
    shapes: d.shapes.map(copyShape),
  };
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

// (A snapshot is used once: undo and redo take it off their stack.)
function restore(data) {
  appState.doc.shapes = data.shapes;
  appState.doc.groups = data.groups || {};
  if (data.layers) {
    appState.doc.layers = data.layers;
    appState.doc.activeLayerId = data.activeLayerId;
    appState.doc.faceDown = !!data.faceDown;
  }
  applyLayers(appState.doc);
  appState.doc.dirty = true;
  const ids = new Set(data.shapes.map((s) => s.id));
  const patch = {
    selection: appState.selection.filter((id) => ids.has(id)),
    docVersion: appState.docVersion + 1,
    historyVersion: appState.historyVersion + 1,
  };
  // Only a real plate change re-fits the view; otherwise undo keeps the zoom you're working at.
  if (JSON.stringify(data.plate) !== JSON.stringify(appState.plate)) patch.plate = data.plate;
  setState(patch);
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
// repeats (e.g. arrow-key nudges) into one step. Holes and text on an object follow it (together.js);
// options.own = true: not this time, the change sees to them itself. options.before: what they follow it
// from (a capture()), for drags that always start over from the same point.
export function changeDoc(mutator, { dirty = true, undo: recordUndo = true, coalesce, own = false, before } = {}) {
  if (recordUndo) {
    if (gesture) {
      if (!gesture.recorded) { pushUndo(null); gesture.recorded = true; }
    } else {
      pushUndo(coalesce);
    }
  }
  const from = own ? null : before || capture();
  mutator(appState.doc);
  applyLayers(appState.doc); // heights follow the layers
  if (follow(appState.doc, from)) applyLayers(appState.doc);
  if (dirty) appState.doc.dirty = true;
  setState({ docVersion: appState.docVersion + 1, historyVersion: appState.historyVersion + 1 });
}

export function replaceDocument(doc) {
  applyLayers(doc);
  undoStack.length = 0;
  redoStack.length = 0;
  setState({ doc, selection: [], soloLayerId: null, docVersion: appState.docVersion + 1, historyVersion: appState.historyVersion + 1 });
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

// ---------- selection and groups ----------
// Groups can sit inside other groups: doc.groups[id] = { name, parentId }. A shape's groupId is
// its innermost group. Canvas clicks pick the outermost group; the Objects list can pick any level.

// The group and every group around it, innermost first.
export function groupChain(groupId, groups = appState.doc.groups) {
  const out = [];
  let g = groupId;
  while (g && groups[g] && !out.includes(g)) { out.push(g); g = groups[g].parentId; }
  return out;
}

export function topGroupId(shape, groups = appState.doc.groups) {
  const chain = groupChain(shape?.groupId, groups);
  return chain.length ? chain[chain.length - 1] : null;
}

// Every shape inside the group, at any depth.
export function groupMembers(groupId, doc = appState.doc) {
  return doc.shapes.filter((s) => groupChain(s.groupId, doc.groups).includes(groupId)).map((s) => s.id);
}

// Expands ids so a grouped shape brings its whole outermost group (canvas clicks use this).
export function withGroups(ids) {
  const out = new Set(ids);
  for (const id of ids) {
    const top = topGroupId(getShape(id));
    if (top) for (const m of groupMembers(top)) out.add(m);
  }
  return [...out];
}

// Shapes on locked layers can't be selected.
export function setSelection(ids) {
  const locked = new Set(appState.doc.shapes.filter(isLocked).map((s) => s.id));
  setState({ selection: [...new Set(ids)].filter((id) => !locked.has(id)) });
}

// The key object for aligning: the shape (with its group) the user clicked last.
export function setKeyShape(id) {
  if (appState.keyId !== id) setState({ keyId: id });
}

export function toggleInSelection(ids) {
  const list = Array.isArray(ids) ? ids : [ids];
  const sel = new Set(appState.selection);
  const allIn = list.every((id) => sel.has(id));
  for (const id of list) allIn ? sel.delete(id) : sel.add(id);
  setSelection([...sel]);
}

export function selectAll() {
  setSelection(appState.doc.shapes.filter((s) => isShown(s)).map((s) => s.id));
}

// The pieces the selection is made of: for each selected shape, the outermost group around it
// that is selected completely, or the shape itself. Returns [{ groupId } | { shapeId }].
export function selectionUnitsOf(doc, ids) {
  const sel = new Set(ids);
  const full = new Map();
  const isFull = (g) => {
    if (!full.has(g)) full.set(g, groupMembers(g, doc).every((m) => sel.has(m)));
    return full.get(g);
  };
  const units = new Map();
  for (const s of doc.shapes) {
    if (!sel.has(s.id)) continue;
    let unit = null;
    for (const g of groupChain(s.groupId, doc.groups)) if (isFull(g)) unit = g;
    const key = unit ? `g:${unit}` : `s:${s.id}`;
    if (!units.has(key)) units.set(key, unit ? { groupId: unit } : { shapeId: s.id });
  }
  return [...units.values()];
}

// Where a new shape made from the selection belongs: inside the group when the selection is one
// whole group, otherwise in the group all selected pieces share (or none).
export function groupForNewShape(ids = appState.selection) {
  const doc = appState.doc;
  const units = selectionUnitsOf(doc, ids);
  if (units.length === 1 && units[0].groupId) return units[0].groupId;
  const parentOf = (u) => (u.groupId ? doc.groups[u.groupId].parentId : doc.shapes.find((s) => s.id === u.shapeId).groupId) || null;
  const parents = new Set(units.map(parentOf));
  return parents.size === 1 ? [...parents][0] : null;
}

function freeGroupName(base = 'Group') {
  const used = new Set(Object.values(appState.doc.groups).map((g) => g.name));
  let n = 1;
  while (used.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

// Selected groups go inside the new group as they are, so groups can be nested.
export function groupSelected() {
  const ids = appState.selection;
  if (ids.length < 2) return;
  const id = newId('g');
  const name = freeGroupName();
  changeDoc((doc) => {
    const units = selectionUnitsOf(doc, ids);
    if (units.length < 2) return;
    // Parent of each unit; if they all share one, the new group goes inside it.
    const parentOf = (u) => (u.groupId ? doc.groups[u.groupId].parentId : doc.shapes.find((s) => s.id === u.shapeId).groupId) || null;
    const parents = new Set(units.map(parentOf));
    doc.groups[id] = { name, parentId: parents.size === 1 ? [...parents][0] : null };
    for (const u of units) {
      if (u.groupId) doc.groups[u.groupId].parentId = id;
      else doc.shapes.find((s) => s.id === u.shapeId).groupId = id;
    }
    pruneGroups(doc);
  });
}

// Undoes one level: the outermost fully selected groups open up and what was inside them moves
// up a level. With only part of a group selected, that group opens up.
export function ungroupSelected() {
  const ids = appState.selection;
  if (!selectedShapes().some((s) => s.groupId)) return;
  changeDoc((doc) => {
    let targets = selectionUnitsOf(doc, ids).filter((u) => u.groupId).map((u) => u.groupId);
    if (!targets.length) {
      const sel = new Set(ids);
      targets = [...new Set(doc.shapes.filter((s) => sel.has(s.id) && s.groupId).map((s) => s.groupId))];
    }
    for (const g of targets) dissolveGroup(doc, g);
    pruneGroups(doc);
  });
}

function dissolveGroup(doc, g) {
  const parent = doc.groups[g]?.parentId || null;
  for (const s of doc.shapes) if (s.groupId === g) s.groupId = parent;
  for (const other of Object.values(doc.groups)) if (other.parentId === g) other.parentId = parent;
  delete doc.groups[g];
}

export function renameGroup(groupId, name) {
  changeDoc((doc) => { if (doc.groups[groupId]) doc.groups[groupId].name = name; });
}

// Tidies groups: links to missing groups or loops are cut, shapes pointing at missing groups
// leave them, and a group with fewer than two things directly inside it opens up.
export function pruneGroups(doc) {
  const groups = doc.groups;
  for (const [id, g] of Object.entries(groups)) {
    if (!g.parentId || !groups[g.parentId]) { g.parentId = null; continue; }
    // A loop: walking up comes back here.
    let p = g.parentId;
    const seen = new Set([id]);
    while (p && groups[p]) {
      if (seen.has(p)) { g.parentId = null; break; }
      seen.add(p);
      p = groups[p].parentId;
    }
  }
  for (const s of doc.shapes) if (s.groupId && !groups[s.groupId]) s.groupId = null;
  for (let changed = true; changed;) {
    changed = false;
    const counts = {};
    for (const s of doc.shapes) if (s.groupId) counts[s.groupId] = (counts[s.groupId] || 0) + 1;
    for (const g of Object.values(groups)) if (g.parentId) counts[g.parentId] = (counts[g.parentId] || 0) + 1;
    for (const id of Object.keys(groups)) {
      if ((counts[id] || 0) < 2) { dissolveGroup(doc, id); changed = true; break; }
    }
  }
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
// A new shape goes on the active layer and takes its height and thickness.
export function addShape(props) {
  const { nameKind, ...rest } = props;
  const shape = {
    id: newId(),
    name: nextName(nameKind || props.type),
    rotation: 0,
    colorId: appState.currentFilament,
    visible: true,
    z: 0,
    thickness: DEFAULT_BASE_THICKNESS,
    layerId: appState.doc.activeLayerId,
    ownThickness: null,
    restsOn: null,
    groupId: null,
    ...rest,
    params: { ...(props.params || {}) },
  };
  changeDoc((doc) => doc.shapes.push(shape));
  setSelection([shape.id]);
  log.info(`added ${shape.name}`);
  return shape;
}

// Adds shapes that belong together (complete but for ids and the usual settings) as a group, or a
// single one by itself, in one undo step, and selects them.
export function addGroupOf(name, list) {
  const taken = new Set([...appState.doc.shapes, ...Object.values(appState.doc.groups)].map((s) => s.name));
  let title = name;
  for (let n = 2; taken.has(title); n++) title = `${name} ${n}`;
  const groupId = list.length > 1 ? newId('g') : null;
  const shapes = list.map((s) => ({
    rotation: 0, colorId: appState.currentFilament, visible: true, z: 0, restsOn: null, ...s,
    id: newId(), groupId, name: groupId ? s.name : title,
  }));
  changeDoc((doc) => {
    if (groupId) doc.groups[groupId] = { name: title, parentId: null };
    doc.shapes.push(...shapes);
  });
  setSelection(shapes.map((s) => s.id));
  return shapes;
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
    // What was on a consumed shape is now on the first new one, and a remade hole stays on its object.
    const on = new Set(doc.shapes.filter((s) => consumed.has(s.id)).map((s) => s.on));
    for (const s of doc.shapes) if (!consumed.has(s.id) && consumed.has(s.on)) s.on = newShapes[0]?.id;
    if (on.size === 1 && !on.has(undefined) && !consumed.has([...on][0])) for (const s of newShapes) s.on = [...on][0];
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
  if (!appState.selection.length) return;
  // Its holes and text go with it.
  const ids = new Set([...appState.selection, ...followersOf(appState.selection).map((s) => s.id)]);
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

// Names for copies: "Ellipse 1" -> "Ellipse 1 - Copy (1)", then "(2)", "(3)"... Copying a copy
// counts on from the same original ("Ellipse 1 - Copy (2)" -> "Ellipse 1 - Copy (3)"); old-style
// " copy copy" endings are tidied the same way. copyNamer(names) gives a function that numbers
// each copy past every name in `names` and the copies it has already named.
const COPY_END = /(?: - Copy \((\d+)\)| copy)$/i;
export function copyBaseName(name) {
  let base = String(name ?? '');
  while (COPY_END.test(base)) base = base.replace(COPY_END, '');
  return base || String(name ?? '');
}
export function copyNamer(names) {
  const highest = new Map();
  const note = (n) => {
    const m = / - Copy \((\d+)\)$/i.exec(n);
    if (!m) return;
    const base = copyBaseName(n);
    highest.set(base, Math.max(highest.get(base) || 0, +m[1]));
  };
  for (const n of names) note(n);
  return (name) => {
    const base = copyBaseName(name);
    const next = `${base} - Copy (${(highest.get(base) || 0) + 1})`;
    note(next);
    return next;
  };
}

// The groups that lie completely within `src`.
export function wholeGroups(src, groups = appState.doc.groups) {
  const ids = new Set(src.map((s) => s.id));
  const seen = new Map();
  for (const s of src) {
    for (const g of groupChain(s.groupId, groups)) if (!seen.has(g)) seen.set(g, groupMembers(g).every((m) => ids.has(m)));
  }
  return [...seen].filter(([, whole]) => whole).map(([g]) => g);
}

// Copies every selected shape exactly on top of the original (same place and height); the copies
// are selected, ready to move.
export function duplicateSelected() {
  const src = withFollowers(selectedShapes());
  if (!src.length) return;
  const groups = Object.fromEntries(wholeGroups(src).map((g) => [g, appState.doc.groups[g]]));
  addCopies(src, groups);
}

// Adds copies of `src` (shapes) and `groups` ({ id: group }) as one undo step and selects them.
// Those groups are copied with their nesting; copies of shapes from any other group stay in that
// group, if the design has it. Copies stacked together stay stacked.
export const addCopies = (src, groups) => addCopySets([src], groups);

// The same for several sets of copies at once, each with groups of its own.
export function addCopySets(sets, groups) {
  const own = appState.doc.groups;
  const shapeName = copyNamer(appState.doc.shapes.map((s) => s.name));
  const groupName = copyNamer(Object.values(own).map((g) => g.name || 'Group'));
  const newGroups = {};
  const copies = sets.flatMap((src) => {
    const idMap = new Map(src.map((s) => [s.id, newId()]));
    const groupMap = new Map(Object.keys(groups).map((g) => [g, newId('g')]));
    const mapGroup = (g) => groupMap.get(g) || (own[g] ? g : null);
    for (const [oldId, id] of groupMap) newGroups[id] = { name: groupName(groups[oldId].name || 'Group'), parentId: mapGroup(groups[oldId].parentId) };
    return src.map((s) => ({
      ...structuredClone(s),
      id: idMap.get(s.id),
      name: shapeName(s.name),
      restsOn: idMap.get(s.restsOn) || s.restsOn,
      ...(s.on ? { on: idMap.get(s.on) || s.on } : {}),
      groupId: mapGroup(s.groupId),
    }));
  });
  changeDoc((doc) => {
    Object.assign(doc.groups, newGroups);
    doc.shapes.push(...copies);
    pruneGroups(doc);
  });
  // (What is on a copy goes along with it, so it needn't be selected.)
  const made = new Set(copies.map((c) => c.id));
  setSelection(copies.filter((c) => !made.has(c.on)).map((c) => c.id));
  return copies;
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

export function selectionBBox() {
  return shapesBBox(selectedShapes());
}
