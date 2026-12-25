// User commands built on the 2D shape operations: booleans, combine / break apart, offset,
// align and distribute. Each command is one undo step.
import { appState } from './appState.js';
import {
  selectedShapes, replaceShapes, insertShapesBelow, updateShapes, newId, nextName, setSelection,
  beginGesture, endGesture, topGroupId, changeDoc, resolveHeights, groupForNewShape, DEFAULT_BASE_THICKNESS,
} from './document.js';
import {
  regionFromWorldPieces, shapesBBox, isClosed, copyStyle, nestRings, pathPatchFromLocalNodes, tiltOf, revolveOf, sweepOf,
} from './geometry.js';
import { localContours, flattenNodes } from './pathNodes.js';
import {
  shapePieces, outlinePieces, offsetPieces, silhouettePieces,
} from './shapeOps.js';
import { createLogger } from './log.js';
import { makeLayer } from './layers.js';
import { bestCircle, roundNearCircles, nearCircle, circleRing } from './circles.js';
import { followersOf } from './together.js';
import { mirrorShape } from './arrange3d.js';

const log = createLogger('shapeOps');

// Selected shapes, bottom of the stack first.
const inStackOrder = () => selectedShapes();

// A new region shape that takes its color, layer and thickness from `base`.
export function regionFrom(base, pieces, nameKind) {
  return {
    id: newId(),
    name: nextName(nameKind),
    type: 'region',
    colorId: base.colorId,
    visible: true,
    z: base.z || 0,
    thickness: base.thickness,
    restsOn: null,
    layerId: base.layerId,
    ownThickness: base.ownThickness ?? null,
    groupId: null,
    ...regionFromWorldPieces(pieces),
  };
}

const MESH_MSG = 'Imported models (STL/3MF) can\'t be combined or offset yet';
const hasMesh = (shapes) => shapes.some((s) => s.type === 'mesh');

// Combine: one shape whose pieces keep their own outlines (separate pieces gets them back).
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

// Separate pieces: every piece of the selected shapes becomes its own shape (holes stay with
// the piece they belong to).
export function separatePiecesSelected() {
  const shapes = inStackOrder().filter((s) => s.type === 'region' && s.params.pieces.length > 1);
  if (!shapes.length) return 'Select a shape with more than one piece';
  const made = [];
  beginGesture(); // one undo step for all shapes
  for (const s of shapes) {
    const pieces = outlinePieces(s);
    const parts = pieces.map((pc, i) => copyStyle(s, { ...regionFrom(s, [pc], 'region'), name: `${s.name} ${i + 1}` }));
    replaceShapes([s.id], parts);
    made.push(...parts);
  }
  endGesture();
  setSelection(made.map((p) => p.id));
  return `Separated into ${made.length} shapes, holes kept (Ctrl+Z to undo)`;
}

// Break Apart: every outline of the shape, holes included, becomes a solid shape of its own, so a square with
// four holes becomes a solid square with four solid shapes lying on it. Paths keep their nodes and
// curves. Tilted, revolved and swept shapes are left alone.
const hasOutlines = (s) => {
  if (tiltOf(s) || revolveOf(s) || sweepOf(s)) return false;
  if (s.type === 'region') return s.params.pieces.length > 1 || s.params.pieces.some((pc) => pc.holes?.length);
  return s.type === 'path' && isClosed(s) && !!s.params.more?.length;
};

// A closed path's outlines: [{ nodes (local), ring, hole }].
function pathOutlines(s) {
  const outlines = localContours(s).map((nodes) => ({ nodes, ring: flattenNodes(nodes, true) })).filter((o) => o.ring.length >= 3);
  const holes = new Set(nestRings(outlines.map((o) => o.ring)).flatMap((pc) => pc.holes));
  return outlines.map((o) => ({ ...o, hole: holes.has(o.ring) }));
}

export const canBreakApart = (shapes) => shapes.some(hasOutlines);

export function breakApartSelected() {
  const shapes = inStackOrder().filter(hasOutlines);
  if (!shapes.length) return 'Select a shape with holes or more than one piece';
  const made = [];
  const freed = [];
  beginGesture(); // one undo step for all shapes
  for (const s of shapes) {
    const outlines = s.type === 'path' ? pathOutlines(s)
      : outlinePieces(s).flatMap((pc) => [{ ring: pc.outer, hole: false }, ...pc.holes.map((ring) => ({ ring, hole: true }))]);
    // Largest first (at the bottom), so whatever lies inside another outline ends up on top of it.
    outlines.sort((a, b) => Math.abs(area(b.ring)) - Math.abs(area(a.ring)));
    const solids = outlines.filter((o) => !o.hole).length;
    let holeNo = 0, solidNo = 0;
    const parts = outlines.map(({ nodes, ring, hole }) => {
      const outer = area(ring) < 0 ? [...ring].reverse() : ring;
      // A path outline is already in the shape's own frame; region rings are in world mm.
      const r = regionFrom(s, [{ outer, holes: [] }], 'region');
      if (nodes) {
        const p = pathPatchFromLocalNodes(s, nodes, 0, [nodes]);
        Object.assign(r, {
          type: 'path', x: p.x, y: p.y, width: p.width, height: p.height, rotation: s.rotation || 0,
          params: { nodes: p.nodes, closed: true, strokeWidth: s.params.strokeWidth ?? 1 },
        });
      }
      copyStyle(s, r);
      r.restsOn = s.restsOn ?? null;
      r.name = hole ? `${s.name} hole ${++holeNo}` : solids > 1 ? `${s.name} ${++solidNo}` : s.name;
      if (hole) freed.push(r.id);
      return r;
    });
    replaceShapes([s.id], parts);
    made.push(...parts.map((p) => p.id));
  }
  endGesture();
  // Former holes have the same color as what they lie on: select just them to show where they are.
  setSelection(freed.length ? freed : made);
  const holes = freed.length ? `; the ${freed.length === 1 ? 'one that was a hole is' : `${freed.length} that were holes are`} selected` : '';
  return `Broke apart into ${made.length} shapes${holes} (Ctrl+Z to undo)`;
}

// Silhouette: one outline around everything selected (imported models included), in the current
// filament color. opts: { border, joinGaps, keepHoles, thickness, lift }. With `lift`, it becomes
// a backing on a new layer under the selection's lowest layer, so everything above sits on it;
// otherwise it goes on the selection's lowest layer with its own thickness.
export function silhouetteSelected(opts) {
  const shapes = inStackOrder();
  if (!shapes.length) return 'Select one or more shapes first';
  const pieces = silhouettePieces(shapes.flatMap(shapePieces), opts);
  if (!pieces.length) return 'The border shrinks everything away, so nothing was made';
  const thickness = opts.thickness || DEFAULT_BASE_THICKNESS;
  const lowest = appState.doc.layers.find((l) => shapes.some((s) => s.layerId === l.id)) || appState.doc.layers[0];
  const sil = {
    id: newId(),
    name: nextName('silhouette'),
    type: 'region',
    colorId: appState.currentFilament,
    visible: true,
    z: 0,
    thickness,
    restsOn: null,
    layerId: lowest.id,
    ownThickness: opts.lift ? null : thickness,
    groupId: null,
    ...regionFromWorldPieces(pieces),
  };
  const backingLayer = opts.lift ? makeLayer(`${sil.name} backing`, thickness) : null;
  if (backingLayer) sil.layerId = backingLayer.id;
  sil.groupId = groupForNewShape(shapes.map((s) => s.id)); // moves with the design it outlines
  const sel = new Set(shapes.map((s) => s.id));
  changeDoc((doc) => {
    const i = doc.shapes.findIndex((s) => sel.has(s.id));
    doc.shapes.splice(i < 0 ? 0 : i, 0, sil);
    if (backingLayer) doc.layers.splice(doc.layers.findIndex((l) => l.id === lowest.id), 0, backingLayer);
  });
  setSelection([sil.id]);
  log.info(`silhouette of ${shapes.length} shape(s): ${pieces.length} piece(s)`);
  return `${sil.name}: ${pieces.length} piece${pieces.length > 1 ? 's' : ''}${opts.lift ? ` on a new ${thickness} mm layer under the selection` : ''}. Click a color in the bottom bar to change its color.`;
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
    const pieces = outlinePieces(s);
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
      }, { own: true });
      ids.push(s.id);
    } else {
      const rounded = holes.map((h) => { const hc = nearCircle(h, 0.08); return hc ? circleRing(hc.cx, hc.cy, hc.r, -1) : h; });
      const r = copyStyle(s, regionFrom(s, [{ outer: circleRing(fc.cx, fc.cy, fc.r, 1), holes: rounded }], 'region'));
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
    const { pieces, count } = roundNearCircles(outlinePieces(s), tol);
    if (!count) { made.push(s.id); continue; }
    total += count;
    const r = copyStyle(s, regionFrom(s, pieces, 'region'));
    r.name = s.name;
    replaceShapes([s.id], [r]);
    made.push(r.id);
  }
  endGesture();
  setSelection(made);
  return total ? `Made ${total} near-circle${total > 1 ? 's' : ''} perfect` : 'No outlines close enough to a circle were found; try a looser setting or Make circle';
}

// ---------- flip ----------
// A shape's outline mirrored left-right in its own frame (before rotation). Rectangles, ellipses,
// polygons and stars are already symmetric that way; paths and regions mirror their points.
const mirrorPt = (p) => (p ? [-p[0], p[1]] : p);
export function mirrorLocalX(sh) {
  const p = sh.params;
  if (sh.type === 'path') {
    const flipNodes = (list) => list.map((n) => ({ ...n, p: mirrorPt(n.p), i: mirrorPt(n.i), o: mirrorPt(n.o) }));
    if (Array.isArray(p.nodes)) p.nodes = flipNodes(p.nodes);
    else if (p.pts) p.pts = p.pts.map(mirrorPt);
    if (p.more) p.more = p.more.map(flipNodes);
  } else if (sh.type === 'region') {
    const ring = (r) => r.map(mirrorPt).reverse(); // reversed so outers and holes keep their turning direction
    p.pieces = p.pieces.map((pc) => ({ outer: ring(pc.outer), holes: (pc.holes || []).map(ring) }));
  }
}

const normAngle = (a) => { a = ((a % 360) + 360) % 360; return a > 180 ? a - 360 : a; };

// Flip the selection left-right ('h') or upside down ('v') about the middle of its box, in one
// undo step. Mirroring a shape in its own frame and turning the rotation the other way mirrors it
// in the world; upside down is the same plus a half turn.
export function flipSelected(axis) {
  const all = inStackOrder();
  if (!all.length) return 'Select a shape first';
  const shapes = all.filter((s) => s.type !== 'text' && s.type !== 'mesh');
  if (!shapes.length) return 'Text and imported models can\'t be flipped (convert text to a shape first)';
  const b = shapesBBox(shapes);
  const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
  // (What is on them is mirrored along; that has to know about 3D.)
  const picked = new Set(shapes.map((s) => s.id)), layers = new Map(appState.doc.layers.map((l) => [l.id, l]));
  beginGesture();
  updateShapes(shapes.map((s) => s.id), (sh) => {
    mirrorLocalX(sh);
    if (axis === 'h') { sh.x = 2 * cx - sh.x; sh.rotation = normAngle(-(sh.rotation || 0)); }
    else { sh.y = 2 * cy - sh.y; sh.rotation = normAngle(180 - (sh.rotation || 0)); }
  }, { own: true });
  const on = followersOf(shapes.map((s) => s.id)).filter((s) => !picked.has(s.id));
  if (on.length) updateShapes(on.map((s) => s.id), (s) => mirrorShape(s, axis === 'h' ? 'x' : 'y', axis === 'h' ? cx : cy, layers), { own: true });
  endGesture();
  const skipped = all.length - shapes.length;
  return `Flipped ${axis === 'h' ? 'left to right' : 'upside down'}${skipped ? ` · ${skipped} text or model shape(s) left as they are` : ''}`;
}

const area = (ring) => ring.reduce((a, p, i) => { const q = ring[(i + 1) % ring.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
const centroid = (ring) => [ring.reduce((a, p) => a + p[0], 0) / ring.length, ring.reduce((a, p) => a + p[1], 0) / ring.length];

export function canSeparatePieces(shapes) {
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
    const r = copyStyle(s, regionFrom(s, pieces, 'offset'));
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
// Grouped shapes move as one unit, and what is on a selected object goes along with it.
export function selectionUnits() {
  const units = new Map(), all = inStackOrder(), ids = new Set(all.map((s) => s.id));
  for (const s of all) {
    if (ids.has(s.on)) continue;
    const key = topGroupId(s) || s.id;
    if (!units.has(key)) units.set(key, []);
    units.get(key).push(s);
  }
  return [...units.values()].map((shapes) => ({ ids: shapes.map((s) => s.id), box: shapesBBox(shapes) }));
}

export const ALIGN_EDGES = {
  left: 'Align left edges', hcenter: 'Align centers left to right', right: 'Align right edges',
  top: 'Align top edges', vcenter: 'Align centers top to bottom', bottom: 'Align bottom edges',
  centers: 'Align by centers',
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
    target = shapesBBox(selectedShapes().filter((s) => units.some((u) => u.ids.includes(s.id))));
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

// Moves everything selected together so the box around it is centred on the build plate; the
// items keep their places relative to each other.
export function centerOnPlate() {
  const shapes = selectedShapes();
  if (!shapes.length) return 'Select shapes first';
  const b = shapesBBox(shapes);
  if (!b) return 'Nothing to center';
  const dx = -(b.minX + b.maxX) / 2, dy = -(b.minY + b.maxY) / 2;
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return 'Already centered on the build plate';
  updateShapes(shapes.map((s) => s.id), (s) => { s.x += dx; s.y += dy; });
  const n = selectionUnits().length;
  return n === 1 ? 'Centered on the build plate' : `Centered ${n} items on the build plate, keeping their spacing`;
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
