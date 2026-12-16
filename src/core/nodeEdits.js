// Node edits aimed at one spot on the selected path: the node or the line part (segment) under
// the mouse. Used by the node tool's hover keys and its right-click menu. Each edit is one undo
// step and returns a message for the status bar ('' when there is nothing to say).
//
// A target is { kind: 'node', k } or { kind: 'segment', k, t } on the path being edited. A node
// target that is part of a multi-node selection acts on every selected node (where that makes
// sense). Positions along a path are written P = k + t: segment k (node k to node k+1), t in 0..1.
import { appState, setState } from './appState.js';
import { replaceShapes, newId, setSelection } from './document.js';
import { isShown } from './layers.js';
import { toWorld, toLocal, worldRings, isClosed, pathFromWorldNodes, pathPatchFromLocalNodes } from './geometry.js';
import {
  localNodes, smoothNode, splitSegment, deleteNodes, breakAt, closeNodes, segmentPoint, isCurve, moveNodes,
  contourCount, flattenNodes,
} from './pathNodes.js';
import { editablePath, applyNodes, editNodes, activeContour, removeNodes, hasOtherNodes, removeNodesOnOutlines } from './nodeCommands.js';

const clone = (n) => ({ p: [...n.p], i: n.i ? [...n.i] : null, o: n.o ? [...n.o] : null, smooth: !!n.smooth });
const segCount = (nodes, closed) => (closed ? nodes.length : nodes.length - 1);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const near = (a, b, d = 1e-6) => Math.hypot(a[0] - b[0], a[1] - b[1]) < d;

// The nodes a node target acts on: all selected nodes if it is one of them, else just it.
function targetNodes(target) {
  const sel = appState.nodeSelection;
  return sel.length > 1 && sel.includes(target.k) ? [...sel].sort((a, b) => a - b) : [target.k];
}

// ---------- splitting a path at positions ----------
// Inserts a node at position P (reusing a node already there). Returns { nodes, idx }.
function cutAt(nodes, closed, P) {
  const count = segCount(nodes, closed);
  let k = Math.floor(P), t = P - k;
  if (k >= count) { k = count - 1; t = 1; }
  if (t < 1e-6) return { nodes, idx: k, split: false };
  if (t > 1 - 1e-6) return { nodes, idx: (k + 1) % nodes.length, split: false };
  return { nodes: splitSegment(nodes, k, t), idx: k + 1, split: true };
}

// Cuts at two positions a < b. Returns { nodes, ia, ib }.
function cutTwo(nodes, closed, a, b) {
  const rb = cutAt(nodes, closed, b);
  let pa = a;
  // Splitting segment k at tb leaves its first part as segment k, re-scaled to 0..tb.
  const kb = Math.floor(b), tb = b - kb;
  if (rb.split && Math.floor(a) === kb) pa = kb + (a - kb) / tb;
  const ra = cutAt(rb.nodes, closed, pa);
  const ib = ra.split && ra.idx <= rb.idx ? rb.idx + 1 : rb.idx;
  return { nodes: ra.nodes, ia: ra.idx, ib };
}

// Open-path piece from node index i to j (inclusive), with the outer handles dropped.
function piece(nodes, i, j) {
  const out = nodes.slice(i, j + 1).map(clone);
  if (out.length) { out[0].i = null; out.at(-1).o = null; }
  return out;
}

const hasLength = (nodes) => nodes.length >= 2 && nodes.some((n) => !near(n.p, nodes[0].p, 1e-4));

// Replaces the path with open lines made of these node lists (local mm). The first keeps the
// shape; more than one makes new shapes in the same group. Selects the first.
// On a path with several outlines only the edited outline opens: it leaves as new line shapes
// and the rest of the outlines stay a filled shape.
// A filled shape that is broken open shows as a hairline (params.hairline) until it is closed
// again or given a line width, instead of the 1 mm band an open line gets.
function writeOpenPieces(shape, lists, message) {
  lists = lists.filter(hasLength);
  if (!lists.length) return 'Nothing would be left of this line, so nothing was changed';
  const strokeWidth = shape.params.strokeWidth || 1;
  const hairline = !!shape.params.closed || !!shape.params.hairline;
  if (contourCount(shape) > 1) {
    const c = activeContour(shape);
    const rest = Array.from({ length: contourCount(shape) }, (_, k) => localNodes(shape, k)).filter((_, k) => k !== c);
    const made = splitOff(shape, rest, lists, strokeWidth, true);
    setSelection([made[0].id]);
    setState({ nodeSelection: [], nodeContour: 0 });
    return `${message}: it is now a separate line`;
  }
  if (lists.length === 1) {
    applyNodes(shape, lists[0], { closed: false, strokeWidth, hairline });
    setState({ nodeSelection: [] });
    return message;
  }
  const made = lineShapes(shape, lists, strokeWidth, true, hairline);
  replaceShapes([shape.id], made);
  setSelection([made[0].id]);
  setState({ nodeSelection: [] });
  return `${message} (now ${made.length} lines)`;
}

// New open-line shapes from local node lists of shape. keepName: the first keeps the shape's name.
function lineShapes(shape, lists, strokeWidth, keepName, hairline = false) {
  return lists.map((nodes, i) => withHairline({
    id: newId(),
    name: i === 0 && keepName ? shape.name : `${shape.name} line ${i + 1}`,
    type: 'path',
    colorId: shape.colorId,
    visible: shape.visible,
    z: shape.z || 0,
    thickness: shape.thickness,
    restsOn: null,
    layerId: shape.layerId,
    ownThickness: shape.ownThickness ?? null,
    groupId: shape.groupId || null,
    rotation: 0,
    ...pathFromWorldNodes(nodes.map((n) => ({
      p: toWorld(shape, n.p), i: n.i ? toWorld(shape, n.i) : null, o: n.o ? toWorld(shape, n.o) : null, smooth: n.smooth,
    })), false, strokeWidth),
  }, hairline));
}

function withHairline(shape, on) {
  if (on) shape.params.hairline = true;
  return shape;
}

// The shape keeps the outlines in rest (still filled); lists become new line shapes after it.
function splitOff(shape, rest, lists, strokeWidth, hairline) {
  const made = lineShapes(shape, lists, strokeWidth, false, hairline);
  const kept = structuredClone(shape);
  const patch = pathPatchFromLocalNodes(shape, rest[0], 0, rest);
  Object.assign(kept, { x: patch.x, y: patch.y, width: patch.width, height: patch.height });
  kept.params.nodes = patch.nodes;
  if (patch.more.length) kept.params.more = patch.more; else delete kept.params.more;
  replaceShapes([shape.id], [kept, ...made]);
  return made;
}

// ---------- smooth / straighten / corner ----------
// Curves one segment, with handles following its neighbours (as a smooth node would).
function smoothSegment(nodes, k, closed) {
  const n = nodes.length;
  const bi = (k + 1) % n;
  const sa = smoothNode(nodes, k, closed), sb = smoothNode(nodes, bi, closed);
  const out = nodes.map(clone);
  out[k].o = sa[k].o;
  out[bi].i = sb[bi].i;
  // A straight segment between two ends with no neighbours: bow it a little so it shows.
  if (!out[k].o || !out[bi].i || (near(out[k].o, out[k].p) && near(out[bi].i, out[bi].p))) {
    const d = sub(out[bi].p, out[k].p);
    const bow = [-d[1] * 0.25, d[0] * 0.25];
    out[k].o = [out[k].p[0] + d[0] / 3 + bow[0], out[k].p[1] + d[1] / 3 + bow[1]];
    out[bi].i = [out[bi].p[0] - d[0] / 3 + bow[0], out[bi].p[1] - d[1] / 3 + bow[1]];
  }
  return out;
}

// Straight lines on both sides of node idx.
function straightenAt(nodes, idx, closed) {
  const out = nodes.map(clone);
  const n = out.length;
  Object.assign(out[idx], { i: null, o: null, smooth: false });
  const prev = idx > 0 ? idx - 1 : closed ? n - 1 : -1;
  const next = idx < n - 1 ? idx + 1 : closed ? 0 : -1;
  if (prev >= 0) { out[prev].o = null; out[prev].smooth = false; }
  if (next >= 0) { out[next].i = null; out[next].smooth = false; }
  return out;
}

// ---------- intersections (world mm) ----------
// Where segment p->p2 meets q->q2: fraction along p->p2, or null.
function segHit(p, p2, q, q2) {
  const r = sub(p2, p), s = sub(q2, q);
  const den = cross(r, s);
  if (Math.abs(den) < 1e-12) return null;
  const qp = sub(q, p);
  const u = cross(qp, s) / den, v = cross(qp, r) / den;
  return u >= -1e-9 && u <= 1 + 1e-9 && v >= -1e-9 && v <= 1 + 1e-9 ? u : null;
}

// Every other visible shape's outlines (open lines: their centre line) as world polylines.
function boundaries(excludeId) {
  const out = [];
  for (const s of appState.doc.shapes) {
    if (!isShown(s) || s.id === excludeId) continue;
    const closed = isClosed(s);
    for (const ring of worldRings(s)) if (ring.length >= 2) out.push(closed ? [...ring, ring[0]] : ring);
  }
  return out;
}

// The path as world sample points, each with its position P.
function samples(shape, nodes, closed) {
  const out = [];
  const count = segCount(nodes, closed);
  for (let k = 0; k < count; k++) {
    const steps = isCurve(nodes[k], nodes[(k + 1) % nodes.length]) ? 48 : 1;
    for (let s = k ? 1 : 0; s <= steps; s++) out.push({ P: k + s / steps, w: toWorld(shape, segmentPoint(nodes, k, s / steps)) });
  }
  return out;
}

// Positions along the path where it crosses other shapes or itself.
function crossings(shape, nodes, closed) {
  const pts = samples(shape, nodes, closed);
  const count = segCount(nodes, closed);
  const found = [];
  const others = boundaries(shape.id);
  const c = activeContour(shape);
  for (let k = 0; k < contourCount(shape); k++) {
    if (k === c) continue;
    const ring = flattenNodes(localNodes(shape, k), true).map((p) => toWorld(shape, p));
    others.push([...ring, ring[0]]);
  }
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const add = (u) => found.push(a.P + u * (b.P - a.P));
    for (const line of others) {
      for (let j = 0; j < line.length - 1; j++) {
        const u = segHit(a.w, b.w, line[j], line[j + 1]);
        if (u != null) add(u);
      }
    }
    // The path crossing itself (segments that aren't neighbours).
    const ka = Math.min(Math.floor(a.P), count - 1);
    for (let j = 0; j < pts.length - 1; j++) {
      const kb = Math.min(Math.floor(pts[j].P), count - 1);
      const gap = Math.abs(ka - kb);
      if (gap <= 1 || (closed && gap === count - 1)) continue;
      const u = segHit(a.w, b.w, pts[j].w, pts[j + 1].w);
      if (u != null) add(u);
    }
  }
  found.sort((x, y) => x - y);
  return found.filter((P, i) => P > 1e-6 && P < count - 1e-6 && (i === 0 || P - found[i - 1] > 1e-6));
}

// ---------- the commands ----------
export const NODE_ACTIONS = {
  smooth: { key: 'S', label: 'Smooth node or line', title: 'Node: smooth curve through it. Line: bend it into a curve.' },
  line: { key: 'L', label: 'Curve to straight line', title: 'Make the curve under the mouse (or both sides of the node) straight' },
  corner: { key: 'C', label: 'Make node a corner', title: 'Its handles move independently, so the outline can bend sharply there' },
  delete: { key: 'D', label: 'Delete node or line', title: 'Node: remove it. Line: remove that part of the outline.' },
  insert: { key: 'I', label: 'Insert node here', title: 'Add a node at the mouse position on the outline' },
  midpoint: { key: 'M', label: 'Insert node at midpoint', title: 'Add a node halfway along this part of the outline' },
  break: { key: 'B', label: 'Break shape at point', title: 'Cut the outline open here (a closed shape becomes a line)' },
  trim: { key: 'T', label: 'Trim line', title: 'Remove the part of the line between the nearest crossings with other shapes' },
  extend: { key: 'E', label: 'Extend line', title: 'Lengthen the nearest end of the line until it meets another shape' },
  align: { key: 'A', label: 'Align selected nodes', title: 'Line the selected nodes up with this one (in a row or a column, whichever is closer)' },
};

export function runNodeAction(action, target, extra = {}) {
  const shape = editablePath();
  if (!shape || !target) return 'Point at a node or the outline of the selected path';
  const closed = !!shape.params.closed;
  const nodes = editNodes(shape);
  const n = nodes.length;
  const isNode = target.kind === 'node';
  const P = isNode ? target.k : target.k + target.t;

  switch (action) {
    case 'smooth': {
      if (isNode) {
        let out = nodes;
        for (const k of targetNodes(target)) out = smoothNode(out, k, closed);
        applyNodes(shape, out);
      } else applyNodes(shape, smoothSegment(nodes, target.k, closed));
      return '';
    }
    case 'line': {
      if (isNode) {
        let out = nodes;
        for (const k of targetNodes(target)) out = straightenAt(out, k, closed);
        applyNodes(shape, out);
        return '';
      }
      const a = nodes[target.k], b = nodes[(target.k + 1) % n];
      if (!isCurve(a, b)) return 'This part is already a straight line';
      const out = nodes.map(clone);
      out[target.k].o = null; out[target.k].smooth = false;
      out[(target.k + 1) % n].i = null; out[(target.k + 1) % n].smooth = false;
      applyNodes(shape, out);
      return '';
    }
    case 'corner': {
      const ks = isNode ? targetNodes(target) : [target.k, (target.k + 1) % n];
      if (ks.every((k) => !nodes[k].smooth)) return isNode ? 'Already a corner: drag a handle to bend one side only' : 'Both ends are already corners';
      const out = nodes.map(clone);
      for (const k of ks) out[k].smooth = false;
      applyNodes(shape, out);
      return '';
    }
    case 'delete': {
      if (isNode) {
        // Nodes selected on several outlines (a box over a row of letters): delete them all.
        if (hasOtherNodes(shape) && appState.nodeSelection.includes(target.k)) return removeNodesOnOutlines(shape);
        return removeNodes(shape, targetNodes(target));
      }
      const k = target.k;
      if (closed) {
        // Opening at the far end of the segment: the path now runs from there round to its start.
        const opened = breakAt(nodes, (k + 1) % n);
        return writeOpenPieces(shape, [opened.slice(0, n)], 'Removed that part: the shape is now a line');
      }
      return writeOpenPieces(shape, [piece(nodes, 0, k), piece(nodes, k + 1, n - 1)], 'Removed that part of the line');
    }
    case 'insert':
    case 'midpoint': {
      let k = target.k, t = 0.5;
      if (!isNode && action === 'insert') t = target.t;
      if (isNode && !closed && k === n - 1) k = n - 2; // last node: the segment before it
      const out = splitSegment(nodes, k, t);
      applyNodes(shape, out);
      setState({ nodeSelection: [k + 1] });
      return '';
    }
    case 'break': {
      const { nodes: cut, idx } = cutAt(nodes, closed, P);
      if (closed && contourCount(shape) > 1) return writeOpenPieces(shape, [breakAt(cut, idx)], 'Opened that outline');
      if (closed) {
        applyNodes(shape, breakAt(cut, idx), { closed: false, strokeWidth: shape.params.strokeWidth || 1, hairline: true });
        setState({ nodeSelection: [] });
        return 'Opened the shape here: it is now a line';
      }
      if (idx === 0 || idx === cut.length - 1) return 'This is already an end of the line';
      return writeOpenPieces(shape, [piece(cut, 0, idx), piece(cut, idx, cut.length - 1)], 'Broke the line in two');
    }
    case 'trim': return trim(shape, nodes, closed, P);
    case 'extend': return extend(shape, nodes, closed, P);
    case 'align': return align(shape, nodes, target, extra.axis);
    case 'close': {
      if (closed) return 'This shape is already closed';
      applyNodes(shape, closeNodes(nodes), { closed: true });
      setState({ nodeSelection: [] });
      return 'Joined the ends: the line is now a filled shape';
    }
    default: return '';
  }
}

function trim(shape, nodes, closed, C) {
  const xs = crossings(shape, nodes, closed);
  const count = segCount(nodes, closed);
  if (!closed) {
    const lo = xs.filter((x) => x < C).at(-1) ?? 0;
    const hi = xs.find((x) => x > C) ?? count;
    if (lo === 0 && hi === count) return 'Nothing crosses this line, so there is nothing to trim to';
    const { nodes: cut, ia, ib } = cutTwo(nodes, false, Math.max(lo, 1e-9), Math.min(hi, count));
    const lists = [];
    if (lo > 0) lists.push(piece(cut, 0, ia));
    if (hi < count) lists.push(piece(cut, ib, cut.length - 1));
    return writeOpenPieces(shape, lists, 'Trimmed');
  }
  if (xs.length < 2) return 'A closed shape needs to be crossed in two places to trim between them';
  const lo = xs.filter((x) => x < C).at(-1) ?? xs.at(-1);
  const hi = xs.find((x) => x > C) ?? xs[0];
  // Keep the part from hi forward (round the loop) to lo.
  const a = Math.min(lo, hi), b = Math.max(lo, hi);
  const { nodes: cut, ia, ib } = cutTwo(nodes, true, a, b);
  const iHi = hi === a ? ia : ib, iLo = hi === a ? ib : ia;
  const m = cut.length;
  const opened = breakAt(cut, iHi); // starts (and ends) at hi
  const kept = piece(opened, 0, (iLo - iHi + m) % m);
  return writeOpenPieces(shape, [kept], 'Trimmed: the shape is now a line');
}

function extend(shape, nodes, closed, P) {
  if (closed) return 'Only lines (open paths) can be extended';
  const n = nodes.length;
  const atEnd = P > segCount(nodes, false) / 2;
  const endIdx = atEnd ? n - 1 : 0;
  const end = nodes[endIdx], nb = nodes[atEnd ? n - 2 : 1];
  // Direction the line is heading as it reaches this end.
  let from = atEnd ? (end.i || nb.o || nb.p) : (end.o || nb.i || nb.p);
  if (near(from, end.p)) from = nb.p;
  const p0 = toWorld(shape, end.p), f = toWorld(shape, from);
  const d = sub(p0, f);
  const len = Math.hypot(...d);
  if (!len) return 'This end has no direction to extend in';
  const far = [p0[0] + (d[0] / len) * 5000, p0[1] + (d[1] / len) * 5000];
  let best = null;
  for (const line of boundaries(shape.id)) {
    for (let j = 0; j < line.length - 1; j++) {
      const u = segHit(p0, far, line[j], line[j + 1]);
      if (u != null && u * 5000 > 1e-3 && (best == null || u < best)) best = u;
    }
  }
  if (best == null) return 'No other shape lies ahead of this end of the line';
  const hit = toLocal(shape, [p0[0] + (far[0] - p0[0]) * best, p0[1] + (far[1] - p0[1]) * best]);
  const straightEnd = atEnd ? !isCurve(nb, end) : !isCurve(end, nb);
  let out = nodes.map(clone);
  if (straightEnd) out[endIdx].p = hit;
  else if (atEnd) out.push({ p: hit, i: null, o: null, smooth: false });
  else out.unshift({ p: hit, i: null, o: null, smooth: false });
  applyNodes(shape, out);
  setState({ nodeSelection: [] });
  return `Extended by ${(best * 5000).toFixed(2)} mm`;
}

// axis: 'row' (same height), 'column' (same left-right position) or undefined (whichever the
// selected nodes are closer to already). The node under the mouse stays put.
function align(shape, nodes, target, axis) {
  if (target.kind !== 'node') return 'Point at the node the others should line up with';
  const ks = [...new Set([...appState.nodeSelection, target.k])];
  if (ks.length < 2) return 'Select the nodes to line up (Shift+click or drag a box), then point at the one to line up with';
  const ref = toWorld(shape, nodes[target.k].p);
  const ws = ks.map((k) => toWorld(shape, nodes[k].p));
  if (!axis) {
    const xs = ws.map((w) => w[0]), ys = ws.map((w) => w[1]);
    axis = Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys) ? 'row' : 'column';
  }
  let out = nodes;
  ks.forEach((k, i) => {
    const w = ws[i];
    const goal = axis === 'row' ? [w[0], ref[1]] : [ref[0], w[1]];
    const [lx, ly] = sub(toLocal(shape, goal), nodes[k].p);
    out = moveNodes(out, [k], lx, ly);
  });
  applyNodes(shape, out);
  return `Lined up ${ks.length} nodes in a ${axis}`;
}

// Everything that applies to a target, for the right-click menu.
export function actionsFor(target) {
  const shape = editablePath();
  if (!shape || !target) return [];
  const closed = !!shape.params.closed;
  const nodes = editNodes(shape);
  const n = nodes.length;
  const isNode = target.kind === 'node';
  const segCurved = !isNode && isCurve(nodes[target.k], nodes[(target.k + 1) % n]);
  const nodeCurved = isNode && (nodes[target.k].i || nodes[target.k].o
    || (target.k > 0 || closed) && nodes[(target.k - 1 + n) % n].o || (target.k < n - 1 || closed) && nodes[(target.k + 1) % n].i);
  const sel = new Set([...appState.nodeSelection, ...(isNode ? [target.k] : [])]);
  const isEnd = isNode && !closed && (target.k === 0 || target.k === n - 1);
  const off = {
    line: isNode ? !nodeCurved : !segCurved,
    corner: isNode ? !nodes[target.k].smooth : !nodes[target.k].smooth && !nodes[(target.k + 1) % n].smooth,
    smooth: isNode && nodes[target.k].smooth,
    insert: isNode,
    break: isEnd,
    extend: closed,
    align: !isNode || sel.size < 2,
  };
  return Object.entries(NODE_ACTIONS).map(([id, a]) => ({ id, ...a, disabled: !!off[id] }));
}

