// Node tool (A): edit the points and curve handles of the selected path.
//   drag a node to move it (Shift+click adds to the node selection, drag on empty space box-selects)
//   drag a handle to bend the curve (smooth nodes keep both handles in line)
//   double-click the outline to add a node, double-click a node to switch corner / smooth
//   Delete removes selected nodes, arrows nudge them, Ctrl+A selects all nodes
import { appState, setState, subscribe } from '../core/appState.js';
import { setSelection, beginGesture, endGesture } from '../core/document.js';
import { toWorld, toLocal, hitTest, DEG } from '../core/geometry.js';
import { setStatus } from '../ui/shell.js';
import { localNodes, flattenNodes, nearestOnPath, moveNodes, moveHandle } from '../core/pathNodes.js';
import {
  editablePath, applyNodes, splitAt, toggleNodeType, deleteSelectedNodes, canConvertToPath,
} from '../core/nodeCommands.js';

const ACCENT = '#f08a24';
const HIT_PX = 7;

export function createNodeTool(view) {
  let drag = null;

  const setNodeSel = (list) => setState({ nodeSelection: [...new Set(list)].sort((a, b) => a - b) });

  // Clear the node selection whenever a different shape is selected.
  let lastShapeId = null;
  subscribe((state, patch) => {
    if ('selection' in patch) {
      const id = state.selection.length === 1 ? state.selection[0] : null;
      if (id !== lastShapeId) { lastShapeId = id; if (state.nodeSelection.length) setState({ nodeSelection: [] }); }
      if (state.tool === 'node') view.setHint(hint());
    }
    if ('nodeSelection' in patch || 'docVersion' in patch) view.requestRender();
  });

  const tol = () => HIT_PX / view.scale;
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  // World movement -> movement in the shape's own (unrotated) frame.
  const toLocalDelta = (shape, dx, dy) => {
    const a = -shape.rotation * DEG, c = Math.cos(a), s = Math.sin(a);
    return [dx * c - dy * s, dx * s + dy * c];
  };

  function shapeAt(world) {
    const shapes = appState.doc.shapes;
    for (let i = shapes.length - 1; i >= 0; i--) {
      if (shapes[i].visible && hitTest(shapes[i], world, tol())) return shapes[i];
    }
    return null;
  }

  function hint() {
    const sel = appState.selection.length === 1 ? appState.doc.shapes.find((s) => s.id === appState.selection[0]) : null;
    if (!sel) return 'Click a path (pen or line shape) to edit its nodes';
    if (sel.type === 'path') return 'Drag nodes or handles · double-click the outline to add a node · double-click a node for corner/smooth · Delete removes nodes';
    if (sel.type === 'text') return 'Text has no nodes: use Convert to shape in the panel first';
    return canConvertToPath(sel) ? 'This shape has no editable nodes yet: use Convert to path in the panel' : 'Only paths have editable nodes';
  }

  function hitNode(shape, local) {
    const nodes = localNodes(shape);
    const t = tol();
    for (const k of appState.nodeSelection) {
      const n = nodes[k];
      if (!n) continue;
      for (const which of ['i', 'o']) if (n[which] && dist(local, n[which]) <= t) return { kind: 'handle', k, which };
    }
    for (let k = nodes.length - 1; k >= 0; k--) if (dist(local, nodes[k].p) <= t) return { kind: 'node', k };
    const near = nearestOnPath(nodes, !!shape.params.closed, local);
    if (near.dist <= t) return { kind: 'segment', ...near };
    return null;
  }

  function down({ e, world }) {
    const shape = editablePath();
    if (shape) {
      const local = toLocal(shape, world);
      const hit = hitNode(shape, local);
      if (hit?.kind === 'handle') {
        beginGesture();
        drag = { kind: 'handle', shape: structuredClone(shape), nodes: localNodes(shape), k: hit.k, which: hit.which };
        return;
      }
      if (hit?.kind === 'node') {
        const sel = appState.nodeSelection;
        if (e.shiftKey) { setNodeSel(sel.includes(hit.k) ? sel.filter((k) => k !== hit.k) : [...sel, hit.k]); return; }
        if (!sel.includes(hit.k)) setNodeSel([hit.k]);
        beginGesture();
        drag = { kind: 'nodes', shape: structuredClone(shape), nodes: localNodes(shape), start: world };
        return;
      }
      if (hit?.kind === 'segment') { if (!e.shiftKey) setNodeSel([]); return; }
    }
    const other = shapeAt(world);
    if (other && other.id !== shape?.id) { setSelection([other.id]); view.setHint(hint()); return; }
    if (shape) drag = { kind: 'marquee', a: world, b: world, base: e.shiftKey ? [...appState.nodeSelection] : [] };
    else setSelection([]);
    view.setHint(hint());
  }

  function move({ e, world }) {
    if (!drag) {
      const shape = editablePath();
      const hit = shape && hitNode(shape, toLocal(shape, world));
      view.setCursor(hit?.kind === 'node' || hit?.kind === 'handle' ? 'move' : hit?.kind === 'segment' ? 'copy' : 'default');
      return;
    }
    if (drag.kind === 'nodes') {
      const dx = view.snapDelta(world[0] - drag.start[0], e), dy = view.snapDelta(world[1] - drag.start[1], e);
      const [lx, ly] = toLocalDelta(drag.shape, dx, dy);
      applyNodes(drag.shape, moveNodes(drag.nodes, appState.nodeSelection, lx, ly));
    } else if (drag.kind === 'handle') {
      applyNodes(drag.shape, moveHandle(drag.nodes, drag.k, drag.which, toLocal(drag.shape, world)));
    } else if (drag.kind === 'marquee') {
      drag.b = world;
      view.requestRender();
    }
  }

  function up() {
    if (drag?.kind === 'marquee') {
      const shape = editablePath();
      if (shape) {
        const minX = Math.min(drag.a[0], drag.b[0]), maxX = Math.max(drag.a[0], drag.b[0]);
        const minY = Math.min(drag.a[1], drag.b[1]), maxY = Math.max(drag.a[1], drag.b[1]);
        const hits = localNodes(shape).map((n, k) => [toWorld(shape, n.p), k])
          .filter(([[x, y]]) => x >= minX && x <= maxX && y >= minY && y <= maxY).map(([, k]) => k);
        setNodeSel([...drag.base, ...hits]);
      }
    }
    if (drag && drag.kind !== 'marquee') endGesture();
    drag = null;
    view.requestRender();
  }

  function dblclick({ world }) {
    const shape = editablePath();
    if (!shape) return;
    const hit = hitNode(shape, toLocal(shape, world));
    if (hit?.kind === 'node') toggleNodeType(shape, hit.k);
    else if (hit?.kind === 'segment') splitAt(shape, hit.k, hit.t);
  }

  function key(e) {
    const shape = editablePath();
    if (!shape) return false;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.key.toLowerCase() === 'a') { setNodeSel(localNodes(shape).map((_, k) => k)); return true; }
    if (!appState.nodeSelection.length) return false;
    if (e.key === 'Delete' || e.key === 'Backspace') { const msg = deleteSelectedNodes(); if (msg) setStatus(msg); return true; }
    if (e.key === 'Escape') { setNodeSel([]); return true; }
    const step = e.shiftKey ? 10 : 1;
    const arrows = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (arrows[e.key]) {
      const [lx, ly] = toLocalDelta(shape, ...arrows[e.key]);
      applyNodes(shape, moveNodes(localNodes(shape), appState.nodeSelection, lx, ly), {}, { coalesce: 'node-nudge' });
      return true;
    }
    return false;
  }

  function drawOverlay(ctx, strokeWorld) {
    const shape = editablePath();
    if (shape) {
      const nodes = localNodes(shape);
      const w = (p) => toWorld(shape, p);
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 1.5;
      strokeWorld(ctx, flattenNodes(nodes, !!shape.params.closed).map(w), !!shape.params.closed);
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
    if (drag?.kind === 'marquee') {
      const [ax, ay] = view.toScreen(drag.a), [bx, by] = view.toScreen(drag.b);
      ctx.fillStyle = 'rgba(240,138,36,0.08)';
      ctx.strokeStyle = ACCENT;
      ctx.setLineDash([4, 3]);
      ctx.fillRect(ax, ay, bx - ax, by - ay);
      ctx.strokeRect(ax, ay, bx - ax, by - ay);
      ctx.setLineDash([]);
    }
  }

  const cancel = () => { if (drag && drag.kind !== 'marquee') endGesture(); drag = null; };

  return { down, move, up, dblclick, key, drawOverlay, hint, cancel };
}
