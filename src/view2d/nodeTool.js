// Node tool (A): edit the points and curve handles of the selected path.
//   drag a node to move it (Shift+click adds to the node selection, drag anywhere off the path box-selects, even starting over other shapes (a click on another shape edits that one): rightwards takes the outlines it encloses, or else the nodes inside; leftwards also the ends of lines it touches)
//   drag a handle to bend the curve (smooth nodes keep both handles in line)
//   drag a line between two nodes to bend it: its end nodes get curve handles
//   double-click the outline to add a node, double-click a node to switch corner / smooth
//   Delete removes selected nodes, arrows nudge them, Ctrl+A selects all nodes
//   hover a node or the outline and press a letter (S L C D I M B T E A), or right-click it for
//   a menu of the same edits
//   a path with several outlines (pieces and holes) edits one outline at a time: the one you
//   click or point at becomes the active one
//   clicking a basic or filled shape turns it into a path first (one undo step)
//   drag one end of an open line onto its other end, or onto an end of another line: it snaps
//   there (a green ring shows it) and letting go closes the line into a filled shape, or joins the
//   two lines into one (Alt while dragging: no snapping)
import { appState, setState, subscribe } from '../core/appState.js';
import { setSelection, beginGesture, endGesture } from '../core/document.js';
import { toWorld, toLocal, hitTest, shapesBBox, DEG } from '../core/geometry.js';
import { setStatus } from '../ui/shell.js';
import { isShown, isLocked } from '../core/layers.js';
import { closeNodes, localNodes, localContours, flattenNodes, nearestOnPath, moveNodes, moveHandle, segmentPoint, isCurve, contourCount } from '../core/pathNodes.js';
import { NODE_ACTIONS, runNodeAction, actionsFor } from '../core/nodeEdits.js';
import { showContextMenu } from '../ui/contextMenu.js';
import {
  editablePath, applyNodes, splitAt, toggleNodeType, deleteSelectedNodes, canConvertToPath,
  activeContour, editNodes, convertToPath, deleteActiveContour, joinLineEnds,
  selectedByOutline, hasOtherNodes, moveNodesOnOutlines,
} from '../core/nodeCommands.js';

const ACCENT = '#f08a24';
const HIT_PX = 7;
const DRAG_START_PX = 3;
const JOIN_PX = 12; // how close an end node must come to the other end to snap onto it
const CLOSE_PX = 40; // joining two lines also closes the gap between their other ends up to this far apart
const JOIN_COLOR = '#3ddc84';

// Bends segment k (node k to node k2) so the point at t on it moves by delta (local mm). Its end
// nodes get handles if they had none; the end nearer the grab takes more of the change, so the
// curve feels pinned at the far end. Smooth nodes keep their other handle in line.
// Does the straight piece a-b touch the box (inside it or crossing one of its sides)?
function segmentTouchesBox(a, b, box) {
  // Liang-Barsky clipping: some part of the piece survives clipping to the box.
  let t0 = 0, t1 = 1;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  for (const [p, q] of [[-dx, a[0] - box.minX], [dx, box.maxX - a[0]], [-dy, a[1] - box.minY], [dy, box.maxY - a[1]]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
  }
  return true;
}

function bendSegment(nodes, k, k2, t, delta) {
  const a = nodes[k], b = nodes[k2];
  const third = (f) => [a.p[0] + (b.p[0] - a.p[0]) * f, a.p[1] + (b.p[1] - a.p[1]) * f];
  const c1 = a.o || third(1 / 3), c2 = b.i || third(2 / 3);
  // w: share of the change taken by the far handle (0 near the start, 0.5 in the middle, 1 near the end).
  const w = t <= 1 / 6 ? 0 : t <= 0.5 ? Math.pow((6 * t - 1) / 2, 3) / 2 : t <= 5 / 6 ? 1 - Math.pow((6 * (1 - t) - 1) / 2, 3) / 2 : 1;
  const f1 = (1 - w) / (3 * t * (1 - t) * (1 - t)), f2 = w / (3 * t * t * (1 - t));
  const out = moveHandle(nodes, k, 'o', [c1[0] + delta[0] * f1, c1[1] + delta[1] * f1]);
  return moveHandle(out, k2, 'i', [c2[0] + delta[0] * f2, c2[1] + delta[1] * f2]);
}

export function createNodeTool(view) {
  let drag = null;
  let pointer = null; // last mouse position over the design (world mm), null when outside
  let hover = null;   // node or segment under the mouse, for the highlight
  const KEY_ACTIONS = Object.fromEntries(Object.entries(NODE_ACTIONS).map(([id, a]) => [a.key.toLowerCase(), id]));

  const setNodeSel = (list) => setState({ nodeSelection: [...new Set(list)].sort((a, b) => a - b) });
  // Make outline c the one being edited (its node selection starts empty).
  const setActive = (c) => { if (c != null && c !== activeContour()) setState({ nodeContour: c, nodeSelection: [] }); };

  // Clear the node selection whenever a different shape is selected.
  let lastShapeId = null;
  subscribe((state, patch) => {
    if ('selection' in patch) {
      const id = state.selection.length === 1 ? state.selection[0] : null;
      if (id !== lastShapeId) {
        lastShapeId = id;
        if (state.nodeSelection.length || state.nodeContour) setState({ nodeSelection: [], nodeContour: 0 });
      }
      if (state.tool === 'node') view.setHint(hint());
    }
    if ('nodeSelection' in patch || 'nodeOthers' in patch || 'docVersion' in patch) view.requestRender();
    if ('snap' in patch && state.tool === 'node') view.setHint(hint());
  });

  const tol = () => HIT_PX / view.scale;
  const screenGap = (a, b) => {
    const [ax, ay] = view.toScreen(a), [bx, by] = view.toScreen(b);
    return Math.hypot(ax - bx, ay - by);
  };
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  // World movement -> movement in the shape's own (unrotated) frame.
  const toLocalDelta = (shape, dx, dy) => {
    const a = -shape.rotation * DEG, c = Math.cos(a), s = Math.sin(a);
    return [dx * c - dy * s, dx * s + dy * c];
  };

  function shapeAt(world) {
    const shapes = appState.doc.shapes;
    for (let i = shapes.length - 1; i >= 0; i--) {
      if (isShown(shapes[i]) && !isLocked(shapes[i]) && hitTest(shapes[i], world, tol())) return shapes[i];
    }
    return null;
  }

  function hint() {
    const sel = appState.selection.length === 1 ? appState.doc.shapes.find((s) => s.id === appState.selection[0]) : null;
    if (!sel) return 'Click a shape to edit its nodes';
    if (sel.type === 'path') {
      const many = contourCount(sel) > 1 ? ' · click an outline or hole to edit its nodes' : '';
      const snap = appState.snap.enabled ? ' · nodes snap to the grid: hold Alt while dragging to move freely, or press # to turn snapping off' : ' · hold Alt while dragging to snap nodes to the grid';
      return 'Drag nodes or handles · drag a line to bend it · drag a box right for the outlines it encloses (or the nodes inside), left for everything it touches · double-click the outline to add a node · point at a node or line and press S L C D I M B T E A, or right-click it for the menu' + many + snap;
    }
    if (sel.type === 'text') return 'Text has no nodes: use Convert to shape in the panel first';
    if (sel.type === 'mesh') return 'Imported 3D models have no nodes';
    return canConvertToPath(sel) ? 'Click the shape to turn it into an editable path' : 'This shape has no editable nodes';
  }

  // Node, handle or outline part under a local point. Handles belong to the selected nodes of
  // the active outline; nodes and lines of the active outline win over the others.
  function hitNode(shape, local) {
    const t = tol();
    const active = activeContour(shape);
    const order = [active, ...Array.from({ length: contourCount(shape) }, (_, c) => c).filter((c) => c !== active)];
    const nodes = localNodes(shape, active);
    for (const k of appState.nodeSelection) {
      const n = nodes[k];
      if (!n) continue;
      for (const which of ['i', 'o']) if (n[which] && dist(local, n[which]) <= t) return { kind: 'handle', k, which, c: active };
    }
    for (const c of order) {
      const list = localNodes(shape, c);
      for (let k = list.length - 1; k >= 0; k--) if (dist(local, list[k].p) <= t) return { kind: 'node', k, c };
    }
    let best = null;
    for (const c of order) {
      const near = nearestOnPath(localNodes(shape, c), !!shape.params.closed, local);
      if (near.dist <= t && (!best || near.dist < best.dist - 1e-9)) best = { kind: 'segment', ...near, c };
    }
    return best;
  }

  function down({ e, world }) {
    const shape = editablePath();
    if (shape) {
      const local = toLocal(shape, world);
      const hit = hitNode(shape, local);
      if (hit?.kind === 'handle') {
        beginGesture();
        drag = { kind: 'handle', shape: structuredClone(shape), nodes: editNodes(shape), k: hit.k, which: hit.which };
        return;
      }
      // A node already selected on another outline: make its outline the active one, keeping
      // everything selected (so it can drag them all).
      if (hit?.kind === 'node' && !e.shiftKey && hit.c !== activeContour(shape) && appState.nodeOthers[hit.c]?.includes(hit.k)) {
        const all = selectedByOutline(shape);
        const others = Object.fromEntries(Object.entries(all).filter(([c]) => +c !== hit.c));
        setState({ nodeContour: hit.c, nodeSelection: all[hit.c], nodeOthers: others });
      }
      if (hit) setActive(hit.c);
      if (hit?.kind === 'node') {
        const sel = appState.nodeSelection;
        if (e.shiftKey) { setNodeSel(sel.includes(hit.k) ? sel.filter((k) => k !== hit.k) : [...sel, hit.k]); return; }
        if (!sel.includes(hit.k)) setNodeSel([hit.k]);
        beginGesture();
        const nodes = editNodes(shape);
        // The grabbed node snaps to the grid; the other selected nodes keep their distance to it.
        drag = { kind: 'nodes', shape: structuredClone(shape), nodes, start: world, grab: toWorld(shape, nodes[hit.k].p) };
        if (hasOtherNodes(shape)) drag.contours = localContours(shape); // nodes on several outlines move together
        // One end of an open line, dragged alone, can be dropped on its other end (closing it) or
        // on an end of another open line (joining the two).
        drag.targets = [];
        drag.joining = null;
        const last = nodes.length - 1;
        if (!shape.params.closed && appState.nodeSelection.length === 1 && (hit.k === 0 || hit.k === last)) {
          drag.end = hit.k === 0 ? 0 : last;
          const curved = nodes.some((n) => n.i || n.o);
          if (nodes.length >= 4 || (nodes.length === 3 && curved)) {
            drag.targets.push({ kind: 'close', at: toWorld(shape, nodes[hit.k === 0 ? last : 0].p) });
          }
          // Joining one end to another line also closes the shape when the two ends left over are
          // close together: within CLOSE_PX on screen, or a sixth of the joined lines' size.
          const own = toWorld(shape, nodes[hit.k === 0 ? last : 0].p);
          for (const o of appState.doc.shapes) {
            if (o.id === shape.id || o.type !== 'path' || o.params.closed || !isShown(o) || isLocked(o)) continue;
            const on = localNodes(o);
            if (on.length < 2) continue;
            const b = shapesBBox([shape, o]);
            const size = Math.hypot(b.maxX - b.minX, b.maxY - b.minY);
            for (const end of [0, on.length - 1]) {
              const rest = toWorld(o, on[end === 0 ? on.length - 1 : 0].p);
              const gap = Math.hypot(own[0] - rest[0], own[1] - rest[1]);
              const closes = screenGap(own, rest) <= CLOSE_PX || gap <= size / 6;
              drag.targets.push({ kind: 'join', id: o.id, end, name: o.name, at: toWorld(o, on[end].p), closes, gap: [own, rest] });
            }
          }
        }
        return;
      }
      if (hit?.kind === 'segment') {
        const nodes = editNodes(shape);
        const k2 = (hit.k + 1) % nodes.length;
        if (!e.shiftKey) setNodeSel([hit.k, k2]); // shows the handles being bent
        drag = {
          kind: 'bend', pending: true, shape: structuredClone(shape), nodes, k: hit.k, k2,
          t: Math.max(0.05, Math.min(0.95, hit.t)), start: world, startScreen: view.toScreen(world),
        };
        return;
      }
    }
    const other = shapeAt(world);
    // With no path being edited, pressing another shape picks it at once. While editing one, a
    // press anywhere else starts a node box for it, so the box can begin on top of other shapes
    // (letters, a plate behind it): only a click that doesn't move switches to the shape under it.
    if (other && other.id !== shape?.id && !shape) { editOther(other); return; }
    if (shape) {
      drag = { kind: 'marquee', a: world, b: world, base: e.shiftKey ? selectedByOutline(shape) : null };
      if (other && other.id !== shape.id) { drag.other = other; drag.startScreen = view.toScreen(world); }
    } else setSelection([]);
    view.setHint(hint());
  }

  // Whether a box drag has moved far enough on screen to count as a drag, not a click.
  function movedFar(d) {
    const [sx, sy] = view.toScreen(d.b);
    return Math.hypot(sx - d.startScreen[0], sy - d.startScreen[1]) >= DRAG_START_PX;
  }

  // Leave the edited path and edit another shape (made into a path where that's possible).
  function editOther(other) {
    setSelection([other.id]);
    if (other.type !== 'path' && canConvertToPath(other)) {
      const count = convertToPath([other]);
      setStatus(`${other.name} is now an editable path with ${count} nodes (Ctrl+Z to undo)`);
    } else if (other.type !== 'path') setStatus(hint());
    view.setHint(hint());
  }

  // The node or segment under a world point of the edited path (handles don't count).
  function targetAt(world) {
    const shape = editablePath();
    if (!shape || !world) return null;
    const hit = hitNode(shape, toLocal(shape, world));
    return hit && hit.kind !== 'handle' ? hit : null;
  }

  const sameTarget = (a, b) => (a?.kind === b?.kind && a?.k === b?.k && a?.c === b?.c);

  function move({ e, world }) {
    pointer = world;
    if (!drag) {
      const shape = editablePath();
      const hit = shape && hitNode(shape, toLocal(shape, world));
      view.setCursor(hit?.kind === 'node' || hit?.kind === 'handle' ? 'move' : hit?.kind === 'segment' ? 'copy' : 'default');
      const next = hit && hit.kind !== 'handle' ? hit : null;
      if (!sameTarget(next, hover)) { hover = next; view.requestRender(); }
      return;
    }
    if (drag.kind === 'nodes') {
      const free = [drag.grab[0] + world[0] - drag.start[0], drag.grab[1] + world[1] - drag.start[1]];
      const was = drag.joining;
      drag.joining = null;
      if (!e.altKey) {
        let best = JOIN_PX;
        for (const t of drag.targets || []) {
          const d = screenGap(free, t.at);
          if (d <= best) { best = d; drag.joining = t; }
        }
      }
      // Shift: connect only, leave the other two ends open.
      const closeToo = drag.joining?.kind === 'join' && drag.joining.closes && !e.shiftKey;
      if (drag.joining !== was || closeToo !== drag.closeToo) {
        drag.closeToo = closeToo;
        view.setHint(!drag.joining ? hint()
          : drag.joining.kind === 'close' ? 'Let go to join the ends and close the shape · hold Alt to place the node without joining'
            : closeToo ? `Let go to connect to ${drag.joining.name} and close the shape · hold Shift to only connect, Alt to place the node without joining`
              : `Let go to connect to ${drag.joining.name}: the two lines become one · hold Alt to place the node without joining`);
      }
      const target = drag.joining ? drag.joining.at : view.snapPoint(free, e);
      const [lx, ly] = toLocalDelta(drag.shape, target[0] - drag.grab[0], target[1] - drag.grab[1]);
      if (drag.contours) moveNodesOnOutlines(drag.shape, drag.contours, lx, ly);
      else applyNodes(drag.shape, moveNodes(drag.nodes, appState.nodeSelection, lx, ly));
    } else if (drag.kind === 'bend') {
      if (drag.pending) {
        const [sx, sy] = view.toScreen(world);
        if (Math.hypot(sx - drag.startScreen[0], sy - drag.startScreen[1]) < DRAG_START_PX) return;
        drag.pending = false;
        beginGesture();
      }
      const a = toLocal(drag.shape, drag.start), b = toLocal(drag.shape, world);
      applyNodes(drag.shape, bendSegment(drag.nodes, drag.k, drag.k2, drag.t, [b[0] - a[0], b[1] - a[1]]));
    } else if (drag.kind === 'handle') {
      applyNodes(drag.shape, moveHandle(drag.nodes, drag.k, drag.which, toLocal(drag.shape, world)));
    } else if (drag.kind === 'marquee') {
      drag.b = world;
      view.requestRender();
    }
  }

  function up() {
    if (drag?.kind === 'nodes' && drag.joining?.kind === 'join') {
      // Dropped on another line's end: the two lines become one, with one corner node there.
      const shape = editablePath();
      const t = drag.joining;
      const merged = shape && joinLineEnds(shape.id, drag.end, t.id, t.end, { close: !!drag.closeToo });
      if (merged && drag.closeToo) setStatus(`Connected ${shape.name} to ${t.name} and closed the gap: ${merged.name} is one closed, filled shape (Ctrl+Z to undo)`);
      else if (merged) setStatus(`Connected ${shape.name} to ${t.name}: they are one line now · drag its other end onto the last free end to close it (Ctrl+Z to undo)`);
      view.setHint(hint());
    } else if (drag?.kind === 'nodes' && drag.joining) {
      // Dropped on the other end: close the line; the two ends become one corner node.
      const shape = editablePath();
      if (shape) {
        const closed = closeNodes(editNodes(shape));
        const joined = closed[0];
        joined.smooth = false;
        applyNodes(shape, closed, { closed: true });
        setNodeSel([0]);
        setStatus(`Joined the ends: ${editablePath()?.name || shape.name} is now a closed, filled shape (Ctrl+Z to undo)`);
      }
      view.setHint(hint());
    }
    if (drag?.kind === 'marquee' && drag.other && !movedFar(drag)) {
      // A click (no drag) on another shape: edit that one instead.
      const other = drag.other;
      drag = null;
      editOther(other);
      view.requestRender();
      return;
    }
    if (drag?.kind === 'marquee') {
      const shape = editablePath();
      if (shape) {
        const minX = Math.min(drag.a[0], drag.b[0]), maxX = Math.max(drag.a[0], drag.b[0]);
        const minY = Math.min(drag.a[1], drag.b[1]), maxY = Math.max(drag.a[1], drag.b[1]);
        // Like selecting objects: dragging right takes the nodes inside the box; dragging left
        // (crossing) also takes both end nodes of every line or curve the box touches.
        const crossing = drag.b[0] < drag.a[0];
        const box = { minX, minY, maxX, maxY };
        const inside = ([x, y]) => x >= minX && x <= maxX && y >= minY && y <= maxY;
        const inBox = (c) => {
          const nodes = localNodes(shape, c);
          const hits = nodes.map((n, k) => [toWorld(shape, n.p), k]).filter(([p]) => inside(p)).map(([, k]) => k);
          if (!crossing || nodes.length < 2) return hits;
          const found = new Set(hits);
          const count = shape.params.closed ? nodes.length : nodes.length - 1;
          for (let k = 0; k < count; k++) {
            const k2 = (k + 1) % nodes.length;
            if (found.has(k) && found.has(k2)) continue;
            const steps = isCurve(nodes[k], nodes[k2]) ? 32 : 1;
            let prev = toWorld(shape, nodes[k].p);
            for (let i = 1; i <= steps; i++) {
              const cur = toWorld(shape, segmentPoint(nodes, k, i / steps));
              if (segmentTouchesBox(prev, cur, box)) { found.add(k); found.add(k2); break; }
              prev = cur;
            }
          }
          return [...found];
        };
        // Every outline the box reaches (a row of letters, say). The one with the most nodes in
        // the box becomes the active outline (the active one on a tie); the rest are selected too.
        // Dragging right, like enclosing objects: when the box holds whole outlines (the letters
        // cut into a ring, say), it takes just those, not the nodes of the outlines it only cuts
        // through. With no whole outline inside, it takes the nodes inside.
        const active = activeContour(shape);
        const picked = drag.base ? { ...drag.base } : {};
        const hitsBy = Array.from({ length: contourCount(shape) }, (_, c) => inBox(c));
        const whole = crossing ? [] : hitsBy.map((h, c) => (h.length && h.length === localNodes(shape, c).length ? c : -1)).filter((c) => c >= 0);
        for (let c = 0; c < hitsBy.length; c++) {
          const hits = hitsBy[c];
          if (!hits.length || (whole.length && !whole.includes(c))) continue;
          picked[c] = [...new Set([...(picked[c] || []), ...hits])].sort((a, b) => a - b);
        }
        const cs = Object.keys(picked).map(Number);
        if (!cs.length) { setNodeSel([]); }
        else {
          const main = cs.reduce((m, c) => (picked[c].length > picked[m].length || (picked[c].length === picked[m].length && c === active) ? c : m), cs[0]);
          const others = Object.fromEntries(cs.filter((c) => c !== main).map((c) => [c, picked[c]]));
          setState({ nodeContour: main, nodeSelection: picked[main], nodeOthers: others });
          if (cs.length > 1) {
            const n = cs.reduce((t, c) => t + picked[c].length, 0);
            setStatus(`${n} nodes selected on ${cs.length} outlines · Delete removes them (outlines left with too few nodes go as a whole) · drag one to move them all`);
          }
        }
      }
    }
    if (drag && drag.kind !== 'marquee' && !drag.pending) endGesture();
    drag = null;
    view.requestRender();
  }

  function dblclick({ world }) {
    const shape = editablePath();
    if (!shape) return;
    const hit = hitNode(shape, toLocal(shape, world));
    if (hit) setActive(hit.c);
    if (hit?.kind === 'node') toggleNodeType(shape, hit.k);
    else if (hit?.kind === 'segment') splitAt(shape, hit.k, hit.t);
  }

  function key(e) {
    const shape = editablePath();
    if (!shape) return false;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.key.toLowerCase() === 'a') { setNodeSel(editNodes(shape).map((_, k) => k)); return true; }
    // A letter while pointing at a node or the outline runs that edit there.
    const action = !ctrl && !e.altKey && !drag && KEY_ACTIONS[e.key.toLowerCase()];
    if (action) {
      const target = targetAt(pointer);
      if (target) { run(action, target); return true; }
    }
    if (!appState.nodeSelection.length) return false;
    if (e.key === 'Delete' || e.key === 'Backspace') { const msg = deleteSelectedNodes(); if (msg) setStatus(msg); return true; }
    if (e.key === 'Escape') { setNodeSel([]); return true; }
    const step = e.shiftKey ? 10 : 1;
    const arrows = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (arrows[e.key]) {
      const [lx, ly] = toLocalDelta(shape, ...arrows[e.key]);
      if (hasOtherNodes(shape)) moveNodesOnOutlines(shape, localContours(shape), lx, ly, { coalesce: 'node-nudge' });
      else applyNodes(shape, moveNodes(editNodes(shape), appState.nodeSelection, lx, ly), {}, { coalesce: 'node-nudge' });
      return true;
    }
    return false;
  }

  function run(action, target, extra) {
    setActive(target.c);
    const msg = runNodeAction(action, target, extra);
    if (msg) setStatus(msg);
    hover = targetAt(pointer); // node numbers may have changed
    view.setHint(hint());
    view.requestRender();
  }

  // Right-click on a node or the outline: a menu of the edits for that spot.
  function contextmenu({ e, world }) {
    pointer = world;
    const shape = editablePath();
    const target = targetAt(world);
    if (!shape || !target) return false;
    setActive(target.c);
    if (target.kind === 'node' && !appState.nodeSelection.includes(target.k)) setNodeSel([target.k]);
    const closed = !!shape.params.closed;
    const outlines = contourCount(shape);
    const where = outlines > 1 ? ` · outline ${target.c + 1} of ${outlines}` : '';
    const items = [{ heading: (target.kind === 'node' ? `Node ${target.k + 1} of ${editNodes(shape).length}` : 'Line') + where }];
    for (const a of actionsFor(target)) {
      if (a.id === 'align') continue;
      items.push({ key: a.key, label: a.label, title: a.title, disabled: a.disabled, run: () => run(a.id, target) });
    }
    const alignOff = actionsFor(target).find((a) => a.id === 'align').disabled;
    items.push('sep',
      { key: 'A', label: 'Align selected nodes', title: NODE_ACTIONS.align.title, disabled: alignOff, run: () => run('align', target) },
      { label: '   in a row (same height)', disabled: alignOff, run: () => run('align', target, { axis: 'row' }) },
      { label: '   in a column (same left-right)', disabled: alignOff, run: () => run('align', target, { axis: 'column' }) },
      'sep',
      { label: closed ? 'Shape is closed' : 'Join the ends (make it a filled shape)', disabled: closed, run: () => run('close', target) },
      { label: 'Select all nodes of this outline (Ctrl+A)', run: () => setNodeSel(editNodes(shape).map((_, k) => k)) });
    if (outlines > 1) {
      items.push({ label: 'Delete this outline', title: 'Remove this whole piece or hole from the shape', run: () => {
        const msg = deleteActiveContour();
        if (msg) setStatus(msg);
        hover = null;
        view.setHint(hint());
        view.requestRender();
      } });
    }
    showContextMenu(e.clientX, e.clientY, items);
    return true;
  }

  function leave() {
    pointer = null;
    if (hover) { hover = null; view.requestRender(); }
  }

  function drawOverlay(ctx, strokeWorld) {
    const shape = editablePath();
    if (shape) {
      const active = activeContour(shape);
      const closed = !!shape.params.closed;
      const w = (p) => toWorld(shape, p);
      // The other outlines first, dimmer, so the active one stays on top.
      for (let c = 0; c < contourCount(shape); c++) {
        if (c === active) continue;
        const list = localNodes(shape, c);
        ctx.strokeStyle = 'rgba(240,138,36,0.55)';
        ctx.lineWidth = 1;
        strokeWorld(ctx, flattenNodes(list, true).map(w), true);
        const picked = new Set(appState.nodeOthers?.[c] || []);
        for (const [k, n] of list.entries()) {
          ctx.fillStyle = picked.has(k) ? ACCENT : '#15171c';
          const [x, y] = view.toScreen(w(n.p));
          ctx.beginPath();
          if (n.smooth) ctx.arc(x, y, 3, 0, Math.PI * 2); else ctx.rect(x - 2.5, y - 2.5, 5, 5);
          ctx.fill(); ctx.stroke();
        }
      }
      const nodes = localNodes(shape, active);
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 1.5;
      strokeWorld(ctx, flattenNodes(nodes, closed).map(w), closed);
      const hn = hover ? localNodes(shape, hover.c) : [];
      if (hover?.kind === 'segment' && hover.k < hn.length) {
        const a = hn[hover.k], b = hn[(hover.k + 1) % hn.length];
        const steps = isCurve(a, b) ? 32 : 1;
        const pts = Array.from({ length: steps + 1 }, (_, i) => w(segmentPoint(hn, hover.k, i / steps)));
        ctx.strokeStyle = 'rgba(255,177,92,0.9)';
        ctx.lineWidth = 4;
        strokeWorld(ctx, pts, false);
      }
      if (hover?.kind === 'node' && hn[hover.k]) {
        const [x, y] = view.toScreen(w(hn[hover.k].p));
        ctx.strokeStyle = 'rgba(255,177,92,0.9)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.stroke();
      }
      const sel = new Set(appState.nodeSelection);
      ctx.lineWidth = 1;
      for (const k of sel) {
        const n = nodes[k];
        if (!n) continue;
        for (const h of [n.i, n.o]) {
          if (!h) continue;
          ctx.strokeStyle = 'rgba(240,138,36,0.7)';
          strokeWorld(ctx, [w(n.p), w(h)], false);
          const [x, y] = view.toScreen(w(h));
          ctx.beginPath(); ctx.arc(x, y, 3.5, 0, Math.PI * 2);
          ctx.fillStyle = '#15171c'; ctx.fill(); ctx.strokeStyle = ACCENT; ctx.stroke();
        }
      }
      nodes.forEach((n, k) => {
        const [x, y] = view.toScreen(w(n.p));
        ctx.fillStyle = sel.has(k) ? ACCENT : '#15171c';
        ctx.strokeStyle = ACCENT;
        ctx.beginPath();
        if (n.smooth) ctx.arc(x, y, 4.5, 0, Math.PI * 2);
        else ctx.rect(x - 4, y - 4, 8, 8);
        ctx.fill(); ctx.stroke();
      });
    }
    // Dragging a line's end: dashed rings mark the ends it can join; the one under the node turns
    // into a solid green ring with a label, and joins on release.
    for (const t of drag?.kind === 'nodes' ? drag.targets || [] : []) {
      const [x, y] = view.toScreen(t.at);
      ctx.save();
      if (drag.joining === t) {
        ctx.strokeStyle = JOIN_COLOR;
        ctx.fillStyle = 'rgba(61,220,132,0.25)';
        ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(x, y, 12, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.font = '600 12px system-ui, sans-serif';
        const label = t.kind === 'close' ? 'Release to close' : drag.closeToo ? `Release to connect to ${t.name} and close` : `Release to connect to ${t.name}`;
        if (drag.closeToo) {
          // The segment that will close the other gap.
          const [p, q] = t.gap.map(view.toScreen);
          ctx.save();
          ctx.setLineDash([5, 4]);
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
          ctx.restore();
        }
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = 'rgba(21,23,28,0.92)';
        ctx.fillRect(x + 16, y - 27, tw + 12, 22);
        ctx.strokeStyle = JOIN_COLOR;
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 16, y - 27, tw + 12, 22);
        ctx.fillStyle = JOIN_COLOR;
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.fillText(label, x + 22, y - 16);
      } else {
        ctx.strokeStyle = 'rgba(61,220,132,0.8)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.arc(x, y, 10, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
    }
    if (drag?.kind === 'marquee') {
      // Same look as selecting objects. Red, solid: nodes inside (dragging right). Green, dashed:
      // crossing (dragging left), also the ends of lines the box touches.
      const [ax, ay] = view.toScreen(drag.a), [bx, by] = view.toScreen(drag.b);
      const crossing = drag.b[0] < drag.a[0];
      ctx.fillStyle = crossing ? 'rgba(76,195,138,0.10)' : 'rgba(239,91,91,0.10)';
      ctx.strokeStyle = crossing ? '#4cc38a' : '#ef5b5b';
      ctx.setLineDash(crossing ? [5, 4] : []);
      ctx.fillRect(ax, ay, bx - ax, by - ay);
      ctx.strokeRect(ax, ay, bx - ax, by - ay);
      ctx.setLineDash([]);
    }
  }

  const cancel = () => { if (drag && drag.kind !== 'marquee') endGesture(); drag = null; };

  return { down, move, up, dblclick, key, drawOverlay, hint, cancel, contextmenu, leave };
}
