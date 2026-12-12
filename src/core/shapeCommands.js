// User commands built on the 2D shape operations: booleans, combine / break apart, offset,
// align and distribute. Each command is one undo step.
import { appState } from './appState.js';
import {
  selectedShapes, replaceShapes, insertShapesBelow, updateShapes, newId, nextName, setSelection,
  beginGesture, endGesture,
} from './document.js';
import { regionFromWorldPieces, shapesBBox } from './geometry.js';
import {
  unionPieces, differencePieces, intersectionPieces, shapePieces, offsetPieces,
} from './shapeOps.js';
import { createLogger } from './log.js';

const log = createLogger('shapeOps');

// Selected shapes, bottom of the stack first.
const inStackOrder = () => selectedShapes();

// A new region shape that takes its color, height and stacking from `base`.
function regionFrom(base, pieces, nameKind) {
  return {
    id: newId(),
    name: nextName(nameKind),
    type: 'region',
    colorId: base.colorId,
    visible: true,
    z: base.z || 0,
    thickness: base.thickness,
    restsOn: base.restsOn,
    groupId: null,
    ...regionFromWorldPieces(pieces),
  };
}

// Returns a message for the status bar.
function booleanCommand(kind, fn) {
  const shapes = inStackOrder();
  if (shapes.length < 2) return 'Select two or more shapes first';
  const pieces = fn(shapes);
  if (!pieces.length) {
    return kind === 'intersection' ? 'The shapes don\'t overlap, so there is nothing in common'
      : 'Nothing would be left, so nothing was changed';
  }
  const result = regionFrom(shapes[0], pieces, kind);
  replaceShapes(shapes.map((s) => s.id), [result]);
  log.info(`${kind}: ${shapes.length} shapes -> ${pieces.length} piece(s)`);
  return `${result.name}: ${pieces.length} piece${pieces.length > 1 ? 's' : ''}, color and height from ${shapes[0].name}`;
}

export const unionSelected = () => booleanCommand('union', unionPieces);
export const differenceSelected = () => booleanCommand('difference', differencePieces);
export const intersectionSelected = () => booleanCommand('intersection', intersectionPieces);

// Combine: one shape whose pieces keep their own outlines (break apart gets them back).
export function combineSelected() {
  const shapes = inStackOrder();
  if (shapes.length < 2) return 'Select two or more shapes first';
  const pieces = shapes.flatMap(shapePieces);
  if (!pieces.length) return 'Nothing to combine';
  const result = regionFrom(shapes[0], pieces, 'combined');
  replaceShapes(shapes.map((s) => s.id), [result]);
  return `${result.name}: ${pieces.length} pieces in one shape`;
}

// Break apart: every piece of the selected shapes becomes its own shape (holes stay with
// the piece they belong to).
export function breakApartSelected() {
  const shapes = inStackOrder().filter((s) => s.type === 'region' && s.params.pieces.length > 1);
  if (!shapes.length) return 'Select a shape with more than one piece';
  const made = [];
  beginGesture(); // all shapes break apart in one undo step
  for (const s of shapes) {
    const pieces = shapePieces(s);
    const parts = pieces.map((pc, i) => ({ ...regionFrom(s, [pc], 'region'), name: `${s.name} ${i + 1}` }));
    replaceShapes([s.id], parts);
    made.push(...parts);
  }
  endGesture();
  setSelection(made.map((p) => p.id));
  return `Broke apart into ${made.length} shapes`;
}

export function canBreakApart(shapes) {
  return shapes.some((s) => s.type === 'region' && s.params.pieces?.length > 1);
}

// Offset each selected shape by `distance` mm. mode 'copy': a new shape just below the original
// (for borders and backplates); mode 'replace': the shape itself changes.
export function offsetSelected(distance, corners, mode) {
  const shapes = inStackOrder();
  if (!shapes.length) return 'Select a shape first';
  if (!distance) return 'Enter a distance other than 0';
  const results = [];
  const failed = [];
  beginGesture(); // one undo step for all shapes
  for (const s of shapes) {
    const pieces = offsetPieces(s, distance, corners);
    if (!pieces.length) { failed.push(s.name); continue; }
    const r = regionFrom(s, pieces, 'offset');
    if (mode === 'copy') {
      r.name = `${s.name} ${distance > 0 ? 'outline' : 'inset'}`;
      insertShapesBelow(s.id, [r]);
    } else {
      r.name = s.name;
      replaceShapes([s.id], [r]);
    }
    results.push(r);
  }
  endGesture();
  if (results.length) setSelection(results.map((r) => r.id));
  const msg = results.length ? `${mode === 'copy' ? 'Made' : 'Offset'} ${results.length} shape(s) by ${distance} mm` : '';
  const fail = failed.length ? `${failed.join(', ')} would shrink away completely` : '';
  return [msg, fail].filter(Boolean).join(' · ');
}

// ---------- align and distribute ----------
// Grouped shapes move as one unit.
function selectionUnits() {
  const units = new Map();
  for (const s of inStackOrder()) {
    const key = s.groupId || s.id;
    if (!units.has(key)) units.set(key, []);
    units.get(key).push(s);
  }
  return [...units.values()].map((shapes) => ({ ids: shapes.map((s) => s.id), box: shapesBBox(shapes) }));
}

// edge: left | hcenter | right | top | vcenter | bottom. One unit aligns to the build plate.
export function alignSelected(edge) {
  const units = selectionUnits();
  if (!units.length) return 'Select shapes first';
  const target = units.length === 1
    ? { minX: -appState.plate.width / 2, maxX: appState.plate.width / 2, minY: -appState.plate.depth / 2, maxY: appState.plate.depth / 2 }
    : shapesBBox(selectedShapes());
  const moves = new Map();
  for (const u of units) {
    const b = u.box;
    let dx = 0, dy = 0;
    if (edge === 'left') dx = target.minX - b.minX;
    if (edge === 'right') dx = target.maxX - b.maxX;
    if (edge === 'hcenter') dx = (target.minX + target.maxX) / 2 - (b.minX + b.maxX) / 2;
    if (edge === 'bottom') dy = target.minY - b.minY;
    if (edge === 'top') dy = target.maxY - b.maxY;
    if (edge === 'vcenter') dy = (target.minY + target.maxY) / 2 - (b.minY + b.maxY) / 2;
    for (const id of u.ids) moves.set(id, [dx, dy]);
  }
  updateShapes([...moves.keys()], (s) => { const [dx, dy] = moves.get(s.id); s.x += dx; s.y += dy; });
  return units.length === 1 ? 'Aligned to the build plate' : `Aligned ${units.length} items`;
}

// Equal gaps between items, keeping the outermost two in place. axis: 'x' | 'y'.
export function distributeSelected(axis) {
  const units = selectionUnits();
  if (units.length < 3) return 'Select three or more items to distribute';
  const lo = axis === 'x' ? 'minX' : 'minY', hi = axis === 'x' ? 'maxX' : 'maxY';
  units.sort((a, b) => (a.box[lo] + a.box[hi]) - (b.box[lo] + b.box[hi]));
  const total = units.reduce((sum, u) => sum + (u.box[hi] - u.box[lo]), 0);
  const span = units.at(-1).box[hi] - units[0].box[lo];
  const gap = (span - total) / (units.length - 1);
  let pos = units[0].box[lo];
  const moves = new Map();
  for (const u of units) {
    const d = pos - u.box[lo];
    for (const id of u.ids) moves.set(id, d);
    pos += u.box[hi] - u.box[lo] + gap;
  }
  updateShapes([...moves.keys()], (s) => { if (axis === 'x') s.x += moves.get(s.id); else s.y += moves.get(s.id); });
  return `Spaced ${units.length} items ${gap.toFixed(1)} mm apart`;
}
