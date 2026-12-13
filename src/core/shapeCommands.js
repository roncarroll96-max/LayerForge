// User commands built on the 2D shape operations: booleans, combine / break apart, offset,
// align and distribute. Each command is one undo step.
import { appState } from './appState.js';
import {
  selectedShapes, replaceShapes, insertShapesBelow, updateShapes, newId, nextName, setSelection,
  beginGesture, endGesture, topGroupId, changeDoc, resolveHeights, groupForNewShape, DEFAULT_BASE_THICKNESS,
} from './document.js';
import { regionFromWorldPieces, shapesBBox, isClosed } from './geometry.js';
import {
  unionPieces, differencePieces, intersectionPieces, shapePieces, offsetPieces, silhouettePieces,
} from './shapeOps.js';
import { createLogger } from './log.js';
import { bestCircle, roundNearCircles, nearCircle, circleRing } from './circles.js';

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

const MESH_MSG = 'Imported models (STL/3MF) can\'t be combined or offset yet';
const hasMesh = (shapes) => shapes.some((s) => s.type === 'mesh');

// Returns a message for the status bar.
function booleanCommand(kind, fn) {
  const shapes = inStackOrder();
  if (shapes.length < 2) return 'Select two or more shapes first';
  if (hasMesh(shapes)) return MESH_MSG;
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
  if (hasMesh(shapes)) return MESH_MSG;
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

// Silhouette: one outline around everything selected (imported models included), in the current
// filament color. opts: { border, joinGaps, keepHoles, thickness, lift }. With `lift`, it becomes
// a backing: it goes under the selection's lowest point and the selection sits on top of it.
export function silhouetteSelected(opts) {
  const shapes = inStackOrder();
  if (!shapes.length) return 'Select one or more shapes first';
  const pieces = silhouettePieces(shapes.flatMap(shapePieces), opts);
  if (!pieces.length) return 'The border shrinks everything away, so nothing was made';
  const heights = resolveHeights();
  const minZ = Math.min(...shapes.map((s) => heights.get(s.id)));
  const thickness = opts.thickness || DEFAULT_BASE_THICKNESS;
  const sil = {
    id: newId(),
    name: nextName('silhouette'),
    type: 'region',
    colorId: appState.currentFilament,
    visible: true,
    z: minZ,
    thickness,
    restsOn: null,
    groupId: null,
    ...regionFromWorldPieces(pieces),
  };
  sil.groupId = groupForNewShape(shapes.map((s) => s.id)); // moves with the design it outlines
  const sel = new Set(shapes.map((s) => s.id));
  changeDoc((doc) => {
    const i = doc.shapes.findIndex((s) => sel.has(s.id));
    doc.shapes.splice(i < 0 ? 0 : i, 0, sil);
    if (!opts.lift) return;
    for (const s of doc.shapes) {
      if (!sel.has(s.id) || (s.restsOn && sel.has(s.restsOn))) continue; // stacked ones follow
      if (s.restsOn) continue; // sits on something outside the selection: leave it
      if (Math.abs((s.z || 0) - minZ) < 1e-6) s.restsOn = sil.id;
      else s.z = (s.z || 0) + thickness;
    }
  });
  setSelection([sil.id]);
  log.info(`silhouette of ${shapes.length} shape(s): ${pieces.length} piece(s)`);
  return `${sil.name}: ${pieces.length} piece${pieces.length > 1 ? 's' : ''}${opts.lift ? `, ${thickness} mm under the selection` : ''}. Click a color in the bottom bar to change its color.`;
}

// Make circle: each selected shape becomes the circle that best fits its outline. A shape with
// no holes becomes a true circle (an ellipse shape, built exactly in 3D); holes that are nearly
// circles become perfect too, and other holes stay as they are.
export function makeCircleSelected() {
  const shapes = inStackOrder().filter((s) => s.type !== 'mesh' && s.type !== 'text' && isClosed(s));
  if (!shapes.length) return 'Select one or more closed shapes (not text or imported models)';
  const results = [];
  const ids = [];
  beginGesture();
  for (const s of shapes) {
    const pieces = shapePieces(s);
    if (!pieces.length) continue;
    const main = pieces.reduce((a, b) => (Math.abs(area(b.outer)) > Math.abs(area(a.outer)) ? b : a));
    const fc = bestCircle(main.outer);
    if (!fc) continue;
    const holes = pieces.flatMap((pc) => pc.holes).filter((h) => {
      const c = Math.hypot(...centroid(h).map((v, i) => v - (i ? fc.cy : fc.cx)));
      return c < fc.r; // holes inside the new circle stay
    });
    if (!holes.length) {
      updateShapes([s.id], (sh) => {
        sh.type = 'ellipse';
        sh.x = fc.cx; sh.y = fc.cy; sh.width = 2 * fc.r; sh.height = 2 * fc.r; sh.rotation = 0;
        sh.params = {};
      });
      ids.push(s.id);
    } else {
      const rounded = holes.map((h) => { const hc = nearCircle(h, 0.08); return hc ? circleRing(hc.cx, hc.cy, hc.r, -1) : h; });
      const r = regionFrom(s, [{ outer: circleRing(fc.cx, fc.cy, fc.r, 1), holes: rounded }], 'region');
      r.name = s.name;
      replaceShapes([s.id], [r]);
      ids.push(r.id);
    }
    results.push(`${s.name} Ø${(2 * fc.r).toFixed(2)} mm`);
  }
  endGesture();
  setSelection(ids);
  return results.length ? `Made circles: ${results.join(', ')}` : 'Could not fit a circle';
}

// Round near-circles: inside the selected shapes, every outline or hole that is nearly a circle
// becomes a perfect one; everything else stays exactly as it is.
export function roundCirclesSelected(tol) {
  const shapes = inStackOrder().filter((s) => s.type !== 'mesh' && s.type !== 'text' && isClosed(s));
  if (!shapes.length) return 'Select one or more closed shapes (not text or imported models)';
  let total = 0;
  const made = [];
  beginGesture();
  for (const s of shapes) {
    const { pieces, count } = roundNearCircles(shapePieces(s), tol);
    if (!count) { made.push(s.id); continue; }
    total += count;
    const r = regionFrom(s, pieces, 'region');
    r.name = s.name;
    replaceShapes([s.id], [r]);
    made.push(r.id);
  }
  endGesture();
  setSelection(made);
  return total ? `Made ${total} near-circle${total > 1 ? 's' : ''} perfect` : 'No outlines close enough to a circle were found; try a looser setting or Make circle';
}

const area = (ring) => ring.reduce((a, p, i) => { const q = ring[(i + 1) % ring.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
const centroid = (ring) => [ring.reduce((a, p) => a + p[0], 0) / ring.length, ring.reduce((a, p) => a + p[1], 0) / ring.length];

export function canBreakApart(shapes) {
  return shapes.some((s) => s.type === 'region' && s.params.pieces?.length > 1);
}

// Offset each selected shape by `distance` mm. mode 'copy': a new shape just below the original
// (for borders and backplates); mode 'replace': the shape itself changes.
export function offsetSelected(distance, corners, mode) {
  const shapes = inStackOrder();
  if (!shapes.length) return 'Select a shape first';
  if (hasMesh(shapes)) return MESH_MSG;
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
export function selectionUnits() {
  const units = new Map();
  for (const s of inStackOrder()) {
    const key = topGroupId(s) || s.id;
    if (!units.has(key)) units.set(key, []);
    units.get(key).push(s);
  }
  return [...units.values()].map((shapes) => ({ ids: shapes.map((s) => s.id), box: shapesBBox(shapes) }));
}

export const ALIGN_EDGES = {
  left: 'Align left edges', hcenter: 'Align centers left to right', right: 'Align right edges',
  top: 'Align top edges', vcenter: 'Align centers top to bottom', bottom: 'Align bottom edges',
  centers: 'Align both centers',
};

// The selected item (whole group or single shape) holding the key object, or null.
export function keyUnit(units = selectionUnits()) {
  return appState.keyId ? units.find((u) => u.ids.includes(appState.keyId)) || null : null;
}

// edge: left | hcenter | right | top | vcenter | bottom | centers. Grouped shapes move as one.
// to: 'selection' (the box around everything selected), 'key' (the key object stays put and the
// others line up to it) or 'plate'. A single item always aligns to the build plate.
export function alignSelected(edge, to = appState.alignTo) {
  const units = selectionUnits();
  if (!units.length) return 'Select shapes first';
  if (units.length === 1) to = 'plate';
  let target, fixed = null;
  if (to === 'plate') {
    target = { minX: -appState.plate.width / 2, maxX: appState.plate.width / 2, minY: -appState.plate.depth / 2, maxY: appState.plate.depth / 2 };
  } else if (to === 'key') {
    fixed = keyUnit(units);
    if (!fixed) return 'Click the item the others should line up to (it becomes the key object), then align again';
    target = fixed.box;
  } else {
    target = shapesBBox(selectedShapes());
  }
  const moves = new Map();
  for (const u of units) {
    if (u === fixed) continue;
    const b = u.box;
    let dx = 0, dy = 0;
    if (edge === 'left') dx = target.minX - b.minX;
    if (edge === 'right') dx = target.maxX - b.maxX;
    if (edge === 'hcenter' || edge === 'centers') dx = (target.minX + target.maxX) / 2 - (b.minX + b.maxX) / 2;
    if (edge === 'bottom') dy = target.minY - b.minY;
    if (edge === 'top') dy = target.maxY - b.maxY;
    if (edge === 'vcenter' || edge === 'centers') dy = (target.minY + target.maxY) / 2 - (b.minY + b.maxY) / 2;
    for (const id of u.ids) moves.set(id, [dx, dy]);
  }
  if (moves.size) updateShapes([...moves.keys()], (s) => { const [dx, dy] = moves.get(s.id); s.x += dx; s.y += dy; });
  const what = ALIGN_EDGES[edge].replace('Align ', '').toLowerCase();
  if (to === 'plate') return units.length === 1 ? `Aligned to the build plate (${what})` : `Aligned ${units.length} items to the build plate (${what})`;
  if (to === 'key') return `Lined up ${units.length - 1} item(s) to the key object (${what})`;
  return `Aligned ${units.length} items (${what})`;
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
