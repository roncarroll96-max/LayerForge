// Lining up and mirroring in the 3D view. Unlike their 2D cousins (shapeCommands.js) these go by the
// objects as they stand, tilted and all, and work on heights too. All in design coordinates.
import { appState } from './appState.js';
import { addCopies, beginGesture, changeDoc, endGesture, selectedShapes, setSelection, updateShapes, wholeGroups } from './document.js';
import { keyUnit, mirrorLocalX, selectionUnits } from './shapeCommands.js';
import { formOf, fullTurn, isCutter, matMul, revolveOf, rotZ, solidBBox, solidSpan, sweepOf, faceTextOf, threadOf, turnAngles } from './geometry.js';
import { getMesh } from './meshStore.js';
import { meshShapeFromTriangles } from '../io/meshShapes.js';
import { withFollowers } from './together.js';

const round = (v) => Math.round(v * 1000) / 1000 + 0;
const RAD = Math.PI / 180;

// The box around these shapes: { x: [from, to], y, z }.
function boxOf(shapes) {
  const b = solidBBox(shapes);
  if (!b) return null;
  const spans = shapes.map(solidSpan);
  return { x: [b.minX, b.maxX], y: [b.minY, b.maxY], z: [Math.min(...spans.map((s) => s[0])), Math.max(...spans.map((s) => s[1]))] };
}
const AT = { min: (r) => r[0], mid: (r) => (r[0] + r[1]) / 2, max: (r) => r[1] };

// ---------- align ----------
// axis: x | y | z; edge: min | mid | max. Grouped shapes move as one. to: 'selection', 'key' (the
// item clicked last stays put) or 'plate'; a single item always goes by the plate, which has no
// heights to line up to but its own.
export const canAlign = (axis, edge, units, to) => axis !== 'z' || (units > 1 && (to !== 'plate' || edge === 'min'));

export function align3d(axis, edge, to = appState.alignTo) {
  const units = selectionUnits();
  if (!units.length) return 'Select objects first';
  if (units.length === 1) to = 'plate';
  if (!canAlign(axis, edge, units.length, to)) return units.length === 1 ? 'Select two or more objects to line up their heights' : 'Only bottoms can be lined up to the build plate';
  const byId = new Map(appState.doc.shapes.map((s) => [s.id, s]));
  const boxes = new Map(units.map((u) => [u, boxOf(u.ids.map((id) => byId.get(id)))]));
  const { width, depth } = appState.plate;
  let target, fixed = null;
  if (to === 'plate') target = { x: [-width / 2, width / 2], y: [-depth / 2, depth / 2], z: [0, 0] };
  else if (to === 'key') {
    fixed = keyUnit(units);
    if (!fixed) return 'Click the object the others should line up to, then align again';
    target = boxes.get(fixed);
  } else target = boxOf(units.flatMap((u) => u.ids.map((id) => byId.get(id))));
  const moves = new Map();
  let low = 0;
  for (const u of units) {
    if (u === fixed) continue;
    const b = boxes.get(u)[axis], d = AT[edge](target[axis]) - AT[edge](b);
    // Cutters may reach below the plate, what prints may not.
    if (axis === 'z' && b[0] + d < -1e-6 && !u.ids.every((id) => isCutter(byId.get(id)))) { low++; continue; }
    if (Math.abs(d) > 1e-6) for (const id of u.ids) moves.set(id, d);
  }
  if (moves.size) {
    updateShapes([...moves.keys()], (s) => {
      const d = moves.get(s.id);
      if (axis === 'z') s.lift = round((s.lift || 0) + d); else s[axis] = round(s[axis] + d);
    });
  }
  const left = low ? `${low} item${low > 1 ? 's' : ''} left where ${low > 1 ? 'they are' : 'it is'}: too tall, it would go below the build plate` : '';
  if (!moves.size) return left || 'Already lined up';
  return [`Lined up ${units.length - low - (fixed ? 1 : 0)} item${units.length - low - (fixed ? 1 : 0) > 1 ? 's' : ''}${to === 'plate' ? ' to the build plate' : to === 'key' ? ' to the one clicked last' : ''}`, left].filter(Boolean).join(' · ');
}

// ---------- mirror ----------
const FLIP = { x: [[-1, 0, 0], [0, 1, 0], [0, 0, 1]], y: [[1, 0, 0], [0, -1, 0], [0, 0, 1]], z: [[1, 0, 0], [0, 1, 0], [0, 0, -1]] };
const SWAP = { top: 'bottom', bottom: 'top' };

// Whether a shape can be turned upside down by changing it, without tilting it.
function turnsOver(s) {
  if (revolveOf(s) || faceTextOf(s)) return false;
  if (sweepOf(s)) return /^(round|square)$/.test(sweepOf(s).profile);
  const f = formOf(s);
  return !f || f.kind === 'sphere' || (f.kind === 'taper' && f.top >= 0.1 && f.top <= 10);
}
const canMirror = (s, axis) => s.type !== 'text' || !!faceTextOf(s) || (axis === 'z' && turnsOver(s));

// Turns a shape into its mirror image in the plane where `axis` is `at`. An object is its own
// outline and height, turned into place (R). Its image is the image of that, turned by M · R · L:
// L is the flip already made in the object itself, so what is left is a plain turn.
export function mirrorShape(s, axis, at, layers) {
  const M = FLIP[axis], R = fullTurn(s), [lo, hi] = solidSpan(s);
  const rv = revolveOf(s);
  // A revolve stands on its axis, away from the middle of its outline.
  const off = (spin) => {
    const ax = !rv || rv.axis === 'center' ? 0 : (rv.axis === 'left' ? -1 : 1) * s.width / 2;
    return [ax * Math.cos(spin * RAD), ax * Math.sin(spin * RAD)];
  };
  const from = off(s.rotation || 0);
  const center = [s.x + from[0], s.y + from[1]];

  let turn;
  if (s.type === 'mesh') {
    // Imported models have no tilt: the flip goes into the model.
    const mesh = getMesh(s.params.meshId), k = axis === 'z' ? 2 : 0;
    if (!mesh) return false;
    const positions = mesh.positions.slice(), triangles = mesh.triangles.slice();
    for (let i = k; i < positions.length; i += 3) positions[i] = -positions[i];
    for (let i = 0; i < triangles.length; i += 3) [triangles[i + 1], triangles[i + 2]] = [triangles[i + 2], triangles[i + 1]];
    const made = meshShapeFromTriangles(positions, triangles, { name: s.name, colorId: s.colorId });
    if (!made) return false;
    s.params = { ...s.params, ...made.params };
    turn = matMul(M, matMul(R, FLIP[axis === 'z' ? 'z' : 'x']));
  } else if (axis === 'z' && turnsOver(s)) {
    if (s.shell) s.shell = { ...s.shell, open: SWAP[s.shell.open] || s.shell.open };
    if (s.edge) s.edge = { ...s.edge, where: SWAP[s.edge.where] || s.edge.where };
    if (threadOf(s)) s.thread = { ...s.thread, lead: SWAP[s.thread.lead] || s.thread.lead };
    const f = formOf(s);
    if (f?.kind === 'taper') {
      // The top becomes the bottom, which is what the outline is the size of.
      s.width *= f.top; s.height *= f.top;
      if (s.params.cornerRadius) s.params = { ...s.params, cornerRadius: s.params.cornerRadius * f.top };
      s.form = { ...f, top: 1 / f.top };
    }
    turn = matMul(M, matMul(R, FLIP.z));
  } else if (rv) {
    // The part of a circle it goes round runs the other way: start where it ended.
    const angle = Math.min(360, Math.max(1, Number(rv.angle) || 360));
    turn = matMul(M, matMul(R, matMul(FLIP.y, rotZ(angle >= 360 ? 0 : -angle))));
  } else if (faceTextOf(s)) {
    // Goes to the mirrored place, but can still be read (and stays upright).
    s.onFace = { ...s.onFace, turn: -s.onFace.turn, slope: axis === 'z' ? -s.onFace.slope : s.onFace.slope };
    turn = matMul(M, matMul(R, axis === 'z' ? FLIP.y : FLIP.x));
  } else {
    mirrorLocalX(s);
    turn = matMul(M, matMul(R, FLIP.x));
  }

  const a = turnAngles(turn);
  s.rotation = round(a.spin);
  if (Math.abs(a.x) < 1e-3 && Math.abs(a.y) < 1e-3) delete s.tilt; else s.tilt = { x: round(a.x), y: round(a.y) };
  const k = { x: 0, y: 1 }[axis];
  if (k !== undefined) center[k] = 2 * at - center[k];
  const to = off(s.rotation);
  s.x = round(center[0] - to[0]);
  s.y = round(center[1] - to[1]);
  if (axis === 'z') s.lift = round(2 * at - hi - (layers.get(s.layerId)?.base || 0));
  return lo <= hi;
}

// axis: x (left to right), y (front to back) or z (upside down). where: 'own' (about the middle of
// the selection), 'plate' (over to the other side of the build plate) or 'copy' (the same, and the
// original stays). Upside down is always about its own middle. One undo step.
export function mirror3d(axis, where = 'own') {
  const all = withFollowers(selectedShapes());
  if (!all.length) return 'Select objects first';
  if (axis === 'z') where = 'own';
  const shapes = all.filter((s) => canMirror(s, axis));
  if (!shapes.length) return 'Text can\'t be mirrored: convert it to a shape first (2D, Quick Actions)';
  // By what prints; cutters often stick out of it.
  const solid = shapes.filter((s) => !isCutter(s));
  const box = boxOf(solid.length ? solid : shapes);
  if (!box) return 'Nothing to mirror';
  const at = where === 'own' ? AT.mid(box[axis]) : 0;
  if (where === 'copy' && Math.abs(AT.mid(box[axis])) < 1e-3) return 'It is in the middle of the plate: the copy would land on it. Move it to one side first.';
  let ids = shapes.map((s) => s.id);
  let missed = 0;
  const picked = appState.selection;
  beginGesture();
  try {
    if (where === 'copy') {
      const copies = addCopies(shapes, Object.fromEntries(wholeGroups(shapes).map((g) => [g, appState.doc.groups[g]])));
      setSelection([...picked, ...appState.selection]);
      ids = copies.map((s) => s.id);
    }
    const set = new Set(ids);
    changeDoc((doc) => {
      const layers = new Map(doc.layers.map((l) => [l.id, l]));
      for (const s of doc.shapes) if (set.has(s.id) && !mirrorShape(s, axis, at, layers)) missed++;
    }, { own: true });
  } finally {
    endGesture();
  }
  const skipped = all.length - shapes.length;
  const how = { x: 'left to right', y: 'front to back', z: 'upside down' }[axis];
  return [`${where === 'copy' ? 'Added a mirrored copy' : 'Mirrored'} ${how}${where === 'own' ? '' : ', across the middle of the plate'}`,
    skipped ? `${skipped} text left as ${skipped > 1 ? 'they are' : 'it is'} (convert to a shape first)` : '',
    missed ? `${missed} could not be mirrored` : '', 'Ctrl+Z undoes it'].filter(Boolean).join(' · ');
}
