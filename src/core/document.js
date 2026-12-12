// Document editing. Every change goes through changeDoc() so there is one place to add
// undo snapshots (0.3), dirty tracking and redraw notifications.
import { appState, setState, blankDocument } from './appState.js';
import { shapesBBox } from './geometry.js';
import { createLogger } from './log.js';

const log = createLogger('document');

export const TYPE_LABELS = {
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  polygon: 'Polygon',
  star: 'Star',
  path: 'Path',
  line: 'Line',
};

let idSeq = 0;
const newId = () => `s${Date.now().toString(36)}${(idSeq++).toString(36)}`;

export function changeDoc(mutator, { dirty = true } = {}) {
  mutator(appState.doc);
  if (dirty) appState.doc.dirty = true;
  setState({ docVersion: appState.docVersion + 1 });
}

export function replaceDocument(doc) {
  setState({ doc, selection: [], docVersion: appState.docVersion + 1 });
  log.info(`document: ${doc.name} (${doc.shapes.length} shapes)`);
}

export function newDocument() {
  replaceDocument(blankDocument());
}

export function getShape(id) {
  return appState.doc.shapes.find((s) => s.id === id) || null;
}

export function selectedShapes() {
  const ids = new Set(appState.selection);
  return appState.doc.shapes.filter((s) => ids.has(s.id));
}

export function setSelection(ids) {
  setState({ selection: [...new Set(ids)] });
}

export function toggleInSelection(id) {
  const sel = new Set(appState.selection);
  sel.has(id) ? sel.delete(id) : sel.add(id);
  setSelection([...sel]);
}

export function selectAll() {
  setSelection(appState.doc.shapes.filter((s) => s.visible).map((s) => s.id));
}

function nextName(kind) {
  const base = TYPE_LABELS[kind] || 'Shape';
  const used = new Set(appState.doc.shapes.map((s) => s.name));
  let n = 1;
  while (used.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

// props: { type, x, y, width, height, rotation?, params, colorId?, nameKind? }
export function addShape(props) {
  const { nameKind, ...rest } = props;
  const shape = {
    id: newId(),
    name: nextName(nameKind || props.type),
    rotation: 0,
    colorId: appState.currentFilament,
    visible: true,
    ...rest,
    params: { ...(props.params || {}) },
  };
  changeDoc((doc) => doc.shapes.push(shape));
  setSelection([shape.id]);
  log.info(`added ${shape.name}`);
  return shape;
}

export function updateShapes(ids, fn) {
  const set = new Set(ids);
  changeDoc((doc) => { for (const s of doc.shapes) if (set.has(s.id)) fn(s); });
}

export function deleteSelected() {
  const ids = new Set(appState.selection);
  if (!ids.size) return;
  changeDoc((doc) => { doc.shapes = doc.shapes.filter((s) => !ids.has(s.id)); });
  setSelection([]);
}

export function duplicateSelected() {
  const src = selectedShapes();
  if (!src.length) return;
  const copies = src.map((s) => ({
    ...structuredClone(s),
    id: newId(),
    name: `${s.name} copy`,
    x: s.x + 5,
    y: s.y - 5,
  }));
  changeDoc((doc) => doc.shapes.push(...copies));
  setSelection(copies.map((c) => c.id));
}

export function moveSelectedBy(dx, dy) {
  updateShapes(appState.selection, (s) => { s.x += dx; s.y += dy; });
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
  });
}

export function selectionBBox() {
  return shapesBBox(selectedShapes());
}
