// Node editing commands for the selected path, plus Convert to path and Join lines.
// The node tool keeps the selected node indices in appState.nodeSelection.
import { appState, setState } from './appState.js';
import { selectedShapes, updateShapes, replaceShapes, newId, nextName, beginGesture, endGesture, deleteSelected, setSelection, getShape } from './document.js';
import { localOutline, localPieces, pathPatchFromLocalNodes, pathFromWorldNodes, toWorld } from './geometry.js';
import {
  localNodes, smoothNode, cornerNode, splitSegment, deleteNodes, closeNodes, shapeToLocalNodes,
  contourCount, fitClosedRing, localContours, flattenNodes, moveNodes,
} from './pathNodes.js';
import { runNodeAction } from './nodeEdits.js';

// The single selected path, or null.
export function editablePath() {
  const sel = selectedShapes();
  return sel.length === 1 && sel[0].type === 'path' ? sel[0] : null;
}

// The outline of the selected path the node tool is working on (0 = the first).
export function activeContour(shape = editablePath()) {
  const c = appState.nodeContour || 0;
  return shape && c < contourCount(shape) ? c : 0;
}

// Local nodes of the outline being edited.
export const editNodes = (shape) => localNodes(shape, activeContour(shape));

// Write edited local nodes of the active outline back to the shape (its box follows the new
// outline). contours (optional) replaces every outline at once.
// A line that closes becomes a shape: one still named automatically ("Line 3") is renamed to the
// next free "Path" name. Names the user typed stay.
const AUTO_LINE_NAME = /^Line \d+$/;
export const closedName = (s) => (AUTO_LINE_NAME.test(s.name) ? nextName('path') : s.name);

export function applyNodes(shape, nodes, extra = {}, options, contours = null) {
  const patch = pathPatchFromLocalNodes({ ...shape, params: { ...shape.params, ...extra } }, nodes, activeContour(shape), contours);
  const name = extra.closed && !shape.params.closed ? closedName(shape) : shape.name;
  updateShapes([shape.id], (s) => {
    s.name = name;
    s.x = patch.x; s.y = patch.y; s.width = patch.width; s.height = patch.height;
    s.params.nodes = patch.nodes;
    if (patch.more.length) s.params.more = patch.more; else delete s.params.more;
    delete s.params.pts;
    Object.assign(s.params, extra);
  }, options);
}

const sortedSel = () => [...appState.nodeSelection].sort((a, b) => a - b);

export function smoothSelectedNodes() {
  const s = editablePath();
  if (!s || !appState.nodeSelection.length) return 'Select nodes with the node tool first';
  let nodes = editNodes(s);
  for (const k of sortedSel()) nodes = smoothNode(nodes, k, !!s.params.closed);
  applyNodes(s, nodes);
  return '';
}

export function cornerSelectedNodes() {
  const s = editablePath();
  if (!s || !appState.nodeSelection.length) return 'Select nodes with the node tool first';
  let nodes = editNodes(s);
  for (const k of sortedSel()) nodes = cornerNode(nodes, k);
  applyNodes(s, nodes);
  return '';
}

export function deleteSelectedNodes() {
  const s = editablePath();
  if (!s || !appState.nodeSelection.length) return 'Select nodes with the node tool first';
  if (hasOtherNodes(s)) return removeNodesOnOutlines(s);
  return removeNodes(s, appState.nodeSelection);
}

// ---------- nodes selected on several outlines ----------
// Selected node indices per outline: { outline: [indices] }, the active one included.
export function selectedByOutline(shape = editablePath()) {
  const out = {};
  if (!shape) return out;
  const count = contourCount(shape);
  for (const [c, ks] of Object.entries(appState.nodeOthers || {})) if (+c < count && ks.length) out[+c] = ks;
  if (appState.nodeSelection.length) out[activeContour(shape)] = appState.nodeSelection;
  return out;
}

export const hasOtherNodes = (shape = editablePath()) => Object.keys(selectedByOutline(shape)).length > 1;

// Moves the selected nodes of every outline by local (lx, ly), starting from contours (the
// outlines' local nodes, as they were when the move began).
export function moveNodesOnOutlines(shape, contours, lx, ly, options) {
  const sel = selectedByOutline(shape);
  const moved = contours.map((list, c) => (sel[c] ? moveNodes(list, sel[c], lx, ly) : list));
  applyNodes(shape, moved[0], {}, options, moved);
}

// Deletes the selected nodes of every outline. An outline left with too few nodes goes as a
// whole (the letters of a cut-out text, say); with no outline left the shape is deleted.
export function removeNodesOnOutlines(shape) {
  const sel = selectedByOutline(shape);
  const min = 3; // several outlines: the shape is closed
  let gone = 0, removed = 0;
  const kept = [];
  localContours(shape).forEach((list, c) => {
    const ks = sel[c];
    if (!ks) { kept.push(list); return; }
    if (list.length - new Set(ks).size < min) { gone++; return; }
    removed += new Set(ks).size;
    kept.push(deleteNodes(list, ks));
  });
  if (!kept.length) {
    const name = shape.name;
    deleteSelected();
    return `Deleted ${name} (Ctrl+Z to undo)`;
  }
  applyNodes(shape, kept[0], {}, undefined, kept);
  setState({ nodeSelection: [], nodeContour: 0 });
  const parts = [];
  if (gone) parts.push(`${gone} whole outline${gone === 1 ? '' : 's'}`);
  if (removed) parts.push(`${removed} node${removed === 1 ? '' : 's'}`);
  return `Removed ${parts.join(' and ')} (Ctrl+Z to undo)`;
}

// Deletes nodes ks of the active outline. When too few would be left for that outline to exist,
// a shape with several outlines loses the whole outline (a hole or a piece), and deleting every
// node of a single-outline shape deletes the shape.
export function removeNodes(s, ks) {
  const nodes = editNodes(s);
  const left = nodes.length - new Set(ks).size;
  const closed = !!s.params.closed;
  const min = closed ? 3 : 2;
  if (left < min) {
    if (contourCount(s) > 1) {
      deleteActiveContour();
      return 'Removed that whole outline (Ctrl+Z to undo)';
    }
    if (left <= 0) {
      const name = s.name;
      deleteSelected();
      return `Deleted ${name} (Ctrl+Z to undo)`;
    }
    return `A ${closed ? 'closed shape' : 'line'} needs at least ${min} nodes: select them all (Ctrl+A) and press Delete to remove the whole shape`;
  }
  applyNodes(s, deleteNodes(nodes, ks));
  setState({ nodeSelection: [] });
  return '';
}

// Adds a node halfway along each segment between selected neighbours (or after a single
// selected node).
export function addNodesBetweenSelected() {
  const s = editablePath();
  if (!s || !appState.nodeSelection.length) return 'Select nodes with the node tool first';
  const closed = !!s.params.closed;
  let nodes = editNodes(s);
  const sel = new Set(appState.nodeSelection);
  const n = nodes.length;
  const segs = [];
  for (let k = 0; k < (closed ? n : n - 1); k++) {
    const next = (k + 1) % n;
    if ((sel.has(k) && sel.has(next)) || (sel.size === 1 && sel.has(k))) segs.push(k);
  }
  if (!segs.length && sel.size === 1 && sel.has(n - 1) && !closed) segs.push(n - 2);
  if (!segs.length) return 'Select two neighbouring nodes';
  // Split from the end backwards so earlier indices stay valid; the j-th new node (in path
  // order) ends up at its segment index + 1 + j.
  const asc = [...segs].sort((a, b) => a - b);
  for (const k of [...asc].reverse()) nodes = splitSegment(nodes, k, 0.5);
  applyNodes(s, nodes);
  setState({ nodeSelection: asc.map((k, j) => k + 1 + j) });
  return '';
}

export function splitAt(shape, k, t) {
  const nodes = splitSegment(editNodes(shape), k, t);
  applyNodes(shape, nodes);
  setState({ nodeSelection: [k + 1] });
}

export function toggleNodeType(shape, k) {
  const nodes = editNodes(shape);
  applyNodes(shape, nodes[k].smooth || nodes[k].i || nodes[k].o ? cornerNode(nodes, k) : smoothNode(nodes, k, !!shape.params.closed));
}

// Close an open path (its two end nodes join).
export function joinEnds() {
  const s = editablePath();
  if (!s) return 'Select a line with the node tool first';
  if (s.params.closed) return 'This shape is already closed';
  const nodes = editNodes(s);
  if (nodes.length < 2) return 'Not enough nodes to join';
  applyNodes(s, closeNodes(nodes), { closed: true });
  setState({ nodeSelection: [] });
  return 'Joined the ends: the line is now a filled shape';
}

// Break a closed path open at the selected node (it becomes a line).
export function breakAtSelected() {
  const s = editablePath();
  if (!s || appState.nodeSelection.length !== 1) return 'Select one node to break the shape open there';
  if (!s.params.closed) return 'Breaking works on closed shapes; this is already a line';
  return runNodeAction('break', { kind: 'node', k: appState.nodeSelection[0] });
}

// ---------- conversions ----------
const CONVERTIBLE = new Set(['rect', 'ellipse', 'polygon', 'star', 'region']);

export const canConvertToPath = (s) => CONVERTIBLE.has(s.type) && (s.type !== 'region' || s.params.pieces?.length > 0);

// Curve-fit accuracy for converted outlines: tighter for small shapes.
const fitTol = (s) => Math.min(0.05, Math.max(0.01, Math.max(s.width, s.height) / 1500));

// Basic shapes and filled shapes (traced, imported, combined) become editable paths, in place.
// Every outline and hole gets its own nodes; traced outlines are fitted with a few smooth curves.
export function convertToPath(shapes) {
  let nodeCount = 0;
  for (const s of shapes) {
    const contours = s.type === 'region'
      ? localPieces(s).flatMap((pc) => [pc.outer, ...pc.holes]).map((ring) => fitClosedRing(ring, fitTol(s)))
        .filter((nodes) => nodes.length >= 3)
      : [shapeToLocalNodes(s, localOutline(s))];
    if (!contours.length) continue;
    nodeCount += contours.reduce((n, c) => n + c.length, 0);
    const patch = pathPatchFromLocalNodes({ ...s, params: { closed: true } }, contours[0], 0, contours);
    updateShapes([s.id], (sh) => {
      sh.type = 'path';
      sh.x = patch.x; sh.y = patch.y; sh.width = patch.width; sh.height = patch.height;
      sh.params = { nodes: patch.nodes, closed: true, strokeWidth: 1 };
      if (patch.more.length) sh.params.more = patch.more;
    });
  }
  return nodeCount;
}

export function convertSelectedToPath() {
  const shapes = selectedShapes().filter(canConvertToPath);
  if (!shapes.length) return 'Select a rectangle, ellipse, polygon, star or filled shape';
  convertToPath(shapes);
  return `Converted ${shapes.length} shape(s) to paths: use the node tool (A) to edit them`;
}

// Simplify: redraw filled shapes with fewer nodes, staying within `tol` mm of their current
// outline. Shapes that aren't paths yet are converted first. Open lines are left alone.
export const SIMPLIFY_LEVELS = [
  { id: 'little', label: 'a little', tol: 0.1 },
  { id: 'more', label: 'more', tol: 0.25 },
  { id: 'lot', label: 'a lot', tol: 0.5 },
];

export const canSimplify = (s) => (s.type === 'path' ? !!s.params.closed : canConvertToPath(s));


export function simplifyShapes(shapes, tol) {
  shapes = shapes.filter(canSimplify);
  if (!shapes.length) return null;
  let before = 0, after = 0;
  beginGesture(); // conversion + simplify = one undo step
  try {
    for (const orig of shapes) {
      if (orig.type !== 'path') convertToPath([orig]);
      const s = appState.doc.shapes.find((x) => x.id === orig.id);
      const old = localContours(s);
      before += old.reduce((n, c) => n + c.length, 0);
      const contours = old.map((nodes) => {
        const fit = fitClosedRing(flattenNodes(nodes, true), tol);
        return fit.length >= 3 && fit.length < nodes.length ? fit : nodes;
      });
      after += contours.reduce((n, c) => n + c.length, 0);
      const patch = pathPatchFromLocalNodes(s, contours[0], 0, contours);
      updateShapes([s.id], (sh) => {
        sh.x = patch.x; sh.y = patch.y; sh.width = patch.width; sh.height = patch.height;
        sh.params.nodes = patch.nodes;
        if (patch.more.length) sh.params.more = patch.more; else delete sh.params.more;
      });
    }
  } finally {
    endGesture();
  }
  setState({ nodeSelection: [] });
  return { count: shapes.length, before, after };
}

// Removes the outline being edited (a piece or a hole) from a path with several outlines.
export function deleteActiveContour() {
  const s = editablePath();
  if (!s || contourCount(s) < 2) return 'This path has only one outline';
  const c = activeContour(s);
  const contours = Array.from({ length: contourCount(s) }, (_, k) => localNodes(s, k)).filter((_, k) => k !== c);
  applyNodes(s, contours[0], {}, undefined, contours);
  setState({ nodeSelection: [], nodeContour: 0 });
  return 'Removed that outline';
}

// Two open lines become one, joined at their nearest ends. When the two ends left over are close
// too (within a sixth of the lines' size), they are joined as well and the result is a closed,
// filled shape.
export function joinSelectedLines() {
  const lines = selectedShapes().filter((s) => s.type === 'path' && !s.params.closed);
  if (lines.length !== 2) return 'Select exactly two lines';
  const world = (s) => localNodes(s).map((n) => ({
    p: toWorld(s, n.p), i: n.i ? toWorld(s, n.i) : null, o: n.o ? toWorld(s, n.o) : null, smooth: n.smooth,
  }));
  const reverse = (nodes) => nodes.slice().reverse().map((n) => ({ ...n, i: n.o, o: n.i }));
  let a = world(lines[0]), b = world(lines[1]);
  const d = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const options = [
    [a, b, d(a.at(-1).p, b[0].p)],
    [a, reverse(b), d(a.at(-1).p, b.at(-1).p)],
    [reverse(a), b, d(a[0].p, b[0].p)],
    [reverse(a), reverse(b), d(a[0].p, b.at(-1).p)],
  ].sort((x, y) => x[2] - y[2]);
  [a, b] = options[0];
  let nodes;
  if (options[0][2] < 0.05) {
    const joint = { ...a.at(-1), o: b[0].o };
    nodes = [...a.slice(0, -1), joint, ...b.slice(1)];
  } else {
    nodes = [...a, ...b];
  }
  const all = nodes.map((n) => n.p);
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  const size = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const rest = d(nodes[0].p, nodes.at(-1).p);
  const close = nodes.length >= 3 && rest <= size / 6;
  if (close && rest < 0.05) nodes = [{ ...nodes[0], i: nodes.at(-1).i, smooth: false }, ...nodes.slice(1, -1)];
  const merged = {
    id: newId(),
    name: nextName(close ? 'path' : 'line'),
    type: 'path',
    colorId: lines[0].colorId,
    visible: true,
    z: lines[0].z || 0,
    thickness: lines[0].thickness,
    restsOn: null,
    layerId: lines[0].layerId,
    ownThickness: lines[0].ownThickness ?? null,
    groupId: null,
    ...pathFromWorldNodes(nodes, close, lines[0].params.strokeWidth || 1),
  };
  if (!close && lines.some((s) => s.params.hairline)) merged.params.hairline = true;
  replaceShapes(lines.map((s) => s.id), [merged]);
  return close ? `Joined into ${merged.name} and closed it: a filled shape (Ctrl+Z to undo)` : `Joined into ${merged.name}`;
}

// Joins two open lines at the ends you pick: end aEnd of line a (0 = first node, else the last)
// meets end bEnd of line b, and the two become one line with a single corner node there. The
// joined line takes over line a's name, color, layer and group, and stays a hairline if either
// line was one. With `close`, the two ends left over are joined too (by a straight segment, or
// into one node if they already meet), so the result is a closed, filled shape. Returns the
// joined shape (selected, its joint node selected), or null.
export function joinLineEnds(aId, aEnd, bId, bEnd, { close = false } = {}) {
  const a = getShape(aId), b = getShape(bId);
  if (!a || !b || a.id === b.id || a.params.closed || b.params.closed) return null;
  const world = (s) => localNodes(s).map((n) => ({
    p: toWorld(s, n.p), i: n.i ? toWorld(s, n.i) : null, o: n.o ? toWorld(s, n.o) : null, smooth: n.smooth,
  }));
  const reverse = (nodes) => nodes.slice().reverse().map((n) => ({ ...n, i: n.o, o: n.i }));
  let an = world(a), bn = world(b);
  if (an.length < 2 || bn.length < 2) return null;
  if (aEnd === 0) an = reverse(an);              // a's joining end goes last
  if (bEnd !== 0) bn = reverse(bn);              // b's joining end goes first
  const joint = { p: bn[0].p, i: an.at(-1).i, o: bn[0].o, smooth: false };
  let nodes = [...an.slice(0, -1), joint, ...bn.slice(1)];
  if (close) {
    const first = nodes[0].p, last = nodes.at(-1).p;
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.05) {
      nodes = [{ ...nodes[0], i: nodes.at(-1).i, smooth: false }, ...nodes.slice(1, -1)];
    }
  }
  const merged = {
    ...structuredClone(a),
    id: newId(),
    rotation: 0,
    restsOn: null,
    ...pathFromWorldNodes(nodes, close, a.params.strokeWidth || 1),
  };
  if (close) merged.name = closedName(a);
  if (!close && (a.params.hairline || b.params.hairline)) merged.params.hairline = true;
  replaceShapes([a.id, b.id], [merged]);
  setSelection([merged.id]);
  setState({ nodeSelection: [an.length - 1], nodeContour: 0 });
  return merged;
}
