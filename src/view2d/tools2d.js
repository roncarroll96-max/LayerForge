// 2D tools. Each tool handles pointer events in world mm and can draw an overlay.
// Rules kept simple on purpose (spec: one clear action per button):
//   corner handles resize proportionally, side handles resize one direction,
//   Shift = square / circle / 15° steps, Alt = snap while dragging (grid and alignment guides;
//   with grid snapping turned on, Alt moves freely instead).
import { appState, setState, subscribe } from '../core/appState.js';
import {
  addShape, updateShapes, setSelection, toggleInSelection, selectedShapes, getShape, setKeyShape,
  withGroups, beginGesture, endGesture, topGroupId, groupMembers,
} from '../core/document.js';
import {
  worldOutline, worldRings, toWorld, toLocal, hitTest, shapesBBox, pathFromWorldPoints, pathFromWorldNodes, isClosed, DEG,
} from '../core/geometry.js';
import { flattenNodes, fitFreehand } from '../core/pathNodes.js';
import { createNodeTool } from './nodeTool.js';
import { setStatus } from '../ui/shell.js';
import { canConvertToPath, convertToPath } from '../core/nodeCommands.js';
import { showObjectMenu } from '../ui/objectMenu.js';
import { createText, focusTextEditor } from '../text/textCommands.js';
import { splitAlong } from '../core/splitCommands.js';
import { createLogger } from '../core/log.js';
import { isShown, isLocked } from '../core/layers.js';

const log = createLogger('tools2d');

// Do segments p-q and a-b touch or cross?
function segmentsCross(p, q, a, b) {
  const o = (u, v, w) => (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]);
  const d1 = o(a, b, p), d2 = o(a, b, q), d3 = o(p, q, a), d4 = o(p, q, b);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const on = (u, v, w) => Math.min(u[0], v[0]) <= w[0] && w[0] <= Math.max(u[0], v[0]) && Math.min(u[1], v[1]) <= w[1] && w[1] <= Math.max(u[1], v[1]);
  return (d1 === 0 && on(a, b, p)) || (d2 === 0 && on(a, b, q)) || (d3 === 0 && on(p, q, a)) || (d4 === 0 && on(p, q, b));
}

const ACCENT = '#f08a24';
const HANDLE_PX = 7;
const ROTATE_GAP_PX = 26;
const DRAG_START_PX = 3;
const DEFAULT_SIZE = 20; // mm, used when you click without dragging
// The grab hand in the middle of the selection box: drag it to move the selection (handy for
// thin lines, text and shapes under other shapes). Hidden when the box is too small on screen
// to fit it between the resize handles.
const HAND_PX = 13;          // radius of its round badge
const HAND_MIN_BOX_PX = 56;  // the box must be at least this wide and tall on screen
const CENTERED_COLOR = '#4cc38a'; // the hand turns green when centred on another shape
// A simple open hand, drawn with lines in a 24×24 box.
const HAND_ICON = new Path2D('M8.5 12.5V7a1.2 1.2 0 0 1 2.4 0v4.5M10.9 11V5.5a1.2 1.2 0 0 1 2.4 0V11'
  + 'M13.3 11V6.2a1.2 1.2 0 0 1 2.4 0v5M15.7 11.5V8.6a1.2 1.2 0 0 1 2.4 0v5.6c0 3.4-2.4 5.8-5.8 5.8h-.9'
  + 'c-2.2 0-3.5-.9-4.7-2.6l-2.4-3.6a1.2 1.2 0 0 1 2-1.4l1.7 2.1');

export const TOOL_INFO = {
  select: { label: 'Select', key: 'V', hint: 'Click a shape to select it (grouped shapes select together; click again to pick just that one) · right-click for a menu · drag to move (or the hand in the middle) · pink guides show what lines up (let go while one shows to land exactly on it) · the hand turns green when centered on another shape · hold Alt to snap to the grid · handles resize or rotate · drag right on empty space: select shapes fully inside the box · drag left: also select what the box touches' },
  node: { label: 'Node edit', key: 'A', hint: 'Click a path to edit its nodes' },
  rect: { label: 'Rectangle', key: 'R', hint: 'Drag to draw a rectangle (Shift: square) · click for a 20 mm square · keep drawing for more · Escape: back to Select' },
  rounded: { label: 'Rounded rectangle', key: 'U', hint: 'Drag to draw a rounded rectangle (Shift: square) · corner radius is in the properties panel · keep drawing for more · Escape: back to Select' },
  ellipse: { label: 'Ellipse', key: 'E', hint: 'Drag to draw an ellipse (Shift: circle) · click for a 20 mm circle · keep drawing for more · Escape: back to Select' },
  polygon: { label: 'Polygon', key: 'N', hint: 'Drag to draw a polygon (Shift: even width and height) · number of sides is in the properties panel · keep drawing for more · Escape: back to Select' },
  star: { label: 'Star', key: 'S', hint: 'Drag to draw a star (Shift: even width and height) · points and inner size are in the properties panel · keep drawing for more · Escape: back to Select' },
  line: { label: 'Line', key: 'L', hint: 'Click point after point for a line with straight segments · double-click or Enter to finish · click the first point to close and fill · Backspace removes the last point · Shift: 15° steps · a single drag draws one straight line · Escape cancels' },
  text: { label: 'Text', key: 'T', hint: 'Click where the text should start, then type in the panel on the right' },
  pencil: { label: 'Pencil (freehand)', key: 'F', hint: 'Hold the mouse button down and draw: the stroke becomes a smooth curved path · end where you started to close and fill it · draw slowly for more detail · Escape leaves the tool' },
  split: { label: 'Split with a line', key: 'K', hint: 'Drag a straight line across a shape (or click where it starts, then where it ends) to cut it into separate shapes · Shift: 15° steps · start and end outside the shape · with shapes selected, only those are cut · Escape leaves the tool' },
  splitFree: { label: 'Split freehand', key: 'J', hint: 'Hold the mouse button down and draw across a shape: it is cut along your stroke into separate shapes · start and end outside the shape · with shapes selected, only those are cut · Escape leaves the tool' },
  pen: { label: 'Pen', key: 'P', hint: 'Click for a corner, drag for a curve · click the first point or double-click to close and fill · Enter keeps it as an open line · Backspace removes the last point' },
};

const SHAPE_TOOLS = {
  rect: { type: 'rect', params: () => ({ cornerRadius: 0 }), nameKind: 'rect' },
  rounded: { type: 'rect', params: () => ({ cornerRadius: 3 }), nameKind: 'rect' },
  ellipse: { type: 'ellipse', params: () => ({}), nameKind: 'ellipse' },
  polygon: { type: 'polygon', params: () => ({ sides: 6 }), nameKind: 'polygon' },
  star: { type: 'star', params: () => ({ points: 5, innerRatio: 0.5 }), nameKind: 'star' },
};

export function createTools(view) {
  let drag = null;   // active select-tool drag
  let draw = null;   // active drawing state
  let hoverId = null;
  let cursorWorld = null;
  const nodeTool = createNodeTool(view);

  const screenDist = (a, b) => {
    const [ax, ay] = view.toScreen(a), [bx, by] = view.toScreen(b);
    return Math.hypot(ax - bx, ay - by);
  };

  function setTool(name) {
    if (appState.tool !== name) setState({ tool: name });
  }

  subscribe((state, patch) => {
    if ('tool' in patch) {
      draw = null;
      drag = null;
      view.setCursor(state.tool === 'select' || state.tool === 'node' ? 'default' : 'crosshair');
      view.setHint(state.tool === 'node' ? nodeTool.hint() : TOOL_INFO[state.tool]?.hint || '');
      view.requestRender();
    }
  });

  // ---------- selection frame and handles ----------
  function selectionFrame() {
    const shapes = selectedShapes().filter((s) => isShown(s));
    if (!shapes.length) return null;
    const handles = [];
    if (shapes.length === 1) {
      const s = shapes[0];
      for (const hx of [-1, 0, 1]) for (const hy of [-1, 0, 1]) {
        if (!hx && !hy) continue;
        handles.push({ hx, hy, pt: toWorld(s, [(hx * s.width) / 2, (hy * s.height) / 2]) });
      }
      const top = toWorld(s, [0, s.height / 2]);
      const rot = toWorld(s, [0, s.height / 2 + ROTATE_GAP_PX / view.scale]);
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => toWorld(s, [(a * s.width) / 2, (b * s.height) / 2]));
      const hand = s.width * view.scale >= HAND_MIN_BOX_PX && s.height * view.scale >= HAND_MIN_BOX_PX;
      return { single: s, handles, top, rot, corners, center: [s.x, s.y], hand };
    }
    const b = shapesBBox(shapes);
    const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
    const hw = (b.maxX - b.minX) / 2, hh = (b.maxY - b.minY) / 2;
    for (const hx of [-1, 0, 1]) for (const hy of [-1, 0, 1]) {
      if (!hx && !hy) continue;
      handles.push({ hx, hy, pt: [cx + hx * hw, cy + hy * hh] });
    }
    const top = [cx, b.maxY];
    const rot = [cx, b.maxY + ROTATE_GAP_PX / view.scale];
    const corners = [[b.minX, b.minY], [b.maxX, b.minY], [b.maxX, b.maxY], [b.minX, b.maxY]];
    const hand = hw * 2 * view.scale >= HAND_MIN_BOX_PX && hh * 2 * view.scale >= HAND_MIN_BOX_PX;
    return { single: null, box: b, handles, top, rot, corners, center: [cx, cy], hand };
  }

  function handleAt(world) {
    const f = selectionFrame();
    if (!f) return null;
    if (screenDist(world, f.rot) <= HANDLE_PX + 2) return { kind: 'rotate', frame: f };
    for (const h of f.handles) if (screenDist(world, h.pt) <= HANDLE_PX) return { kind: 'resize', frame: f, h };
    if (f.hand && screenDist(world, f.center) <= HAND_PX + 2) return { kind: 'grab', frame: f };
    return null;
  }

  function shapeAt(world) {
    const tol = 4 / view.scale;
    const shapes = appState.doc.shapes;
    for (let i = shapes.length - 1; i >= 0; i--) {
      if (isShown(shapes[i]) && !isLocked(shapes[i]) && hitTest(shapes[i], world, tol)) return shapes[i];
    }
    return null;
  }

  function cursorForHandle(hit) {
    if (hit.kind === 'grab') return 'grab';
    if (hit.kind === 'rotate') return 'grab';
    const { hx, hy } = hit.h;
    const rot = hit.frame.single ? hit.frame.single.rotation : 0;
    const ang = ((Math.atan2(hy, hx) / DEG - rot) % 180 + 180) % 180; // screen y is flipped
    if (ang < 22.5 || ang >= 157.5) return 'ew-resize';
    if (ang < 67.5) return 'nesw-resize';
    if (ang < 112.5) return 'ns-resize';
    return 'nwse-resize';
  }

  // ---------- select tool ----------
  function selectDown({ e, world }) {
    const hit = handleAt(world);
    if (hit?.kind === 'grab') {
      // Move the whole selection from the hand, wherever the shapes themselves are.
      beginGesture();
      view.setCursor('grabbing');
      drag = {
        kind: 'move', start: world, started: false, startScreen: view.toScreen(world), clickedId: null, viaHand: true,
        orig: new Map(selectedShapes().map((s) => [s.id, { x: s.x, y: s.y }])),
        ...guideTargets(),
      };
      return;
    }
    if (hit) {
      const shapes = selectedShapes();
      beginGesture();
      drag = {
        kind: hit.kind, frame: hit.frame, h: hit.h, start: world,
        orig: new Map(shapes.map((s) => [s.id, structuredClone(s)])),
        ...(hit.kind === 'resize' ? guideTargets() : {}),
        startAngle: Math.atan2(world[1] - hit.frame.center[1], world[0] - hit.frame.center[0]),
      };
      return;
    }
    const shape = shapeAt(world);
    const additive = e.shiftKey || e.ctrlKey;
    if (shape) {
      // Clicking a grouped shape on the canvas selects its whole group; clicking it again (without
      // dragging) selects just that shape, so the next drag moves only it.
      const unit = withGroups([shape.id]);
      setKeyShape(shape.id);
      if (additive) { toggleInSelection(unit); return; }
      const wasSelected = appState.selection.includes(shape.id);
      if (!wasSelected) setSelection(unit);
      beginGesture();
      drag = {
        kind: 'move', start: world, started: false, startScreen: view.toScreen(world), clickedId: shape.id, wasSelected,
        orig: new Map(selectedShapes().map((s) => [s.id, { x: s.x, y: s.y }])),
        ...guideTargets(),
      };
      return;
    }
    drag = { kind: 'marquee', a: world, b: world, additive, base: additive ? [...appState.selection] : [] };
    if (!additive) setSelection([]);
  }

  function selectMove({ e, world }) {
    if (!drag) {
      const hit = handleAt(world);
      if (hit) { view.setCursor(cursorForHandle(hit)); setHover(null); return; }
      const s = shapeAt(world);
      view.setCursor(s ? 'move' : 'default');
      setHover(s ? s.id : null);
      return;
    }
    if (drag.kind === 'move') {
      if (!drag.started) {
        const [sx, sy] = view.toScreen(world);
        if (Math.hypot(sx - drag.startScreen[0], sy - drag.startScreen[1]) < DRAG_START_PX) return;
        drag.started = true;
      }
      moveSelection(drag, world, e);
    } else if (drag.kind === 'marquee') {
      drag.b = world;
      view.requestRender();
    } else if (drag.kind === 'resize') {
      drag.last = { p: view.snapPoint(world, e), e };
      resizeWithGuides(drag, drag.last.p, e);
    } else if (drag.kind === 'rotate') {
      rotateSelection(drag, world, e);
    }
  }

  // Move the selection for the pointer at `world`. Alignment guides show when an edge or centre
  // comes close to another shape's (or the plate's); while snapping (Alt), or when the shapes are
  // let go (settle), the selection lands exactly on the nearest one.
  function moveSelection(d, world, e, settle = false) {
    d.last = { world, e };
    const rawX = world[0] - d.start[0], rawY = world[1] - d.start[1];
    let dx = view.snapDelta(rawX, e);
    let dy = view.snapDelta(rawY, e);
    const gx = nearestGuide(d, 'x', rawX), gy = nearestGuide(d, 'y', rawY);
    if (settle || view.snapping(e)) {
      if (gx) dx = rawX + gx.shift;
      if (gy) dy = rawY + gy.shift;
    }
    d.guides = [...guidesAt(d, 'x', dx, dy), ...guidesAt(d, 'y', dx, dy)];
    updateShapes([...d.orig.keys()], (s) => {
      const o = d.orig.get(s.id);
      s.x = o.x + dx; s.y = o.y + dy;
    });
  }

  // ---------- alignment guides ----------
  // Lines of a box: x: left, centre, right; y: bottom, middle, top.
  const GUIDE_PX = 6; // how close (on screen) an edge or centre must come to show a guide
  const linesOf = (b) => ({
    x: [['left', b.minX], ['center', (b.minX + b.maxX) / 2], ['right', b.maxX]],
    y: [['bottom', b.minY], ['middle', (b.minY + b.maxY) / 2], ['top', b.maxY]],
  });

  // At the start of a move: the selection's box and every box it can line up with (other visible
  // shapes, and the build plate).
  function guideTargets() {
    const sel = selectedShapes();
    const box = shapesBBox(sel);
    if (!box) return { box: null, targets: [] };
    const ids = new Set(sel.map((s) => s.id));
    const targets = appState.doc.shapes.filter((s) => !ids.has(s.id) && isShown(s))
      .map((s) => ({ box: shapesBBox([s]), name: s.name })).filter((t) => t.box);
    const { width: pw, depth: pd } = appState.plate;
    targets.push({ box: { minX: -pw / 2, maxX: pw / 2, minY: -pd / 2, maxY: pd / 2 }, name: 'build plate', plate: true });
    return { box, targets };
  }

  // The nearest guide on one axis for a move of d mm: { shift } (mm to add to land on it), or null.
  function nearestGuide(d, axis, delta) {
    if (!d.box) return null;
    const tol = GUIDE_PX / view.scale;
    let best = null;
    const mine = linesOf(d.box)[axis];
    for (const t of d.targets) {
      for (const [, tv] of linesOf(t.box)[axis]) {
        for (const [, mv] of mine) {
          const gap = tv - (mv + delta);
          if (Math.abs(gap) <= tol && (!best || Math.abs(gap) < Math.abs(best.shift))) best = { shift: gap };
        }
      }
    }
    return best;
  }

  // Centered on another shape: the shape (not the plate) whose box centre matches the selection's
  // on both axes. While moving, from the guides showing now (letting go lands exactly on them);
  // otherwise, only when the centres match exactly. Null when not centered.
  const CENTER_TOL = 1e-3; // mm
  let centeredMemo = { key: '', hit: false };
  function centeredHit() {
    if (drag?.kind === 'move' && drag.started) {
      const gs = drag.guides || [];
      return gs.some((gx) => gx.axis === 'x' && gx.mine === 'center' && gx.theirs === 'center' && !gx.target.plate
        && gs.some((gy) => gy.axis === 'y' && gy.mine === 'middle' && gy.theirs === 'middle' && gy.target === gx.target));
    }
    if (drag) return false;
    const key = `${appState.docVersion}|${appState.selection.join(',')}`;
    if (centeredMemo.key === key) return centeredMemo.hit;
    let hit = false;
    const sel = selectedShapes();
    const box = shapesBBox(sel);
    if (box) {
      const ids = new Set(sel.map((s) => s.id));
      const cx = (box.minX + box.maxX) / 2, cy = (box.minY + box.maxY) / 2;
      hit = appState.doc.shapes.some((s) => {
        if (ids.has(s.id) || !isShown(s)) return false;
        const b = shapesBBox([s]);
        return b && Math.abs((b.minX + b.maxX) / 2 - cx) < CENTER_TOL && Math.abs((b.minY + b.maxY) / 2 - cy) < CENTER_TOL;
      });
    }
    centeredMemo = { key, hit };
    return hit;
  }

  // Every guide on one axis for a move of (dx, dy): lines where the moved box lines up (within
  // GUIDE_PX) with a target, the closest ones only. Exact ones are drawn solid, near ones dashed.
  function guidesAt(d, axis, dx, dy) {
    if (!d.box) return [];
    return guidesOn(d, { minX: d.box.minX + dx, maxX: d.box.maxX + dx, minY: d.box.minY + dy, maxY: d.box.maxY + dy }, axis);
  }

  // Guides for a box where it is now. kinds (optional): only these lines of the box count (for
  // resizing: the edges being dragged).
  function guidesOn(d, moved, axis, kinds = null) {
    const tol = GUIDE_PX / view.scale;
    const found = [];
    for (const t of d.targets) {
      for (const [tk, tv] of linesOf(t.box)[axis]) {
        for (const [mk, mv] of linesOf(moved)[axis]) {
          if (kinds && !kinds.includes(mk)) continue;
          const gap = Math.abs(tv - mv);
          if (gap <= tol) found.push({ axis, at: tv, gap, mine: mk, theirs: tk, moved, target: t });
        }
      }
    }
    if (!found.length) return [];
    const least = Math.min(...found.map((g) => g.gap));
    return found.filter((g) => g.gap <= least + 1e-6);
  }

  // ---------- guides while resizing ----------
  // The edges a resize handle drags, in world terms: { x: ['right'], y: [] } and so on. Only for
  // a box lined up with the page (a shape turned by a multiple of 90°, or several shapes);
  // null for a shape at another angle.
  function resizeEdges(d) {
    const s = d.frame.single;
    if (s && Math.abs(((s.rotation % 90) + 90) % 90) > 0.01 && Math.abs(((s.rotation % 90) + 90) % 90 - 90) > 0.01) return null;
    const dir = [d.h.pt[0] - d.frame.center[0], d.h.pt[1] - d.frame.center[1]];
    const eps = 1e-6;
    return {
      x: dir[0] > eps ? ['right'] : dir[0] < -eps ? ['left'] : [],
      y: dir[1] > eps ? ['top'] : dir[1] < -eps ? ['bottom'] : [],
    };
  }

  // Resize to point p, then show the guides for the dragged edges. While snapping (Alt), the
  // nearest dragged edge moves onto its guide.
  function resizeWithGuides(d, p, e, settle = false) {
    const apply = (pt) => (d.frame.single ? resizeSingle(d, pt) : resizeMulti(d, pt));
    apply(p);
    const edges = d.box ? resizeEdges(d) : null;
    if (!edges) { d.guides = []; return; }
    const boxNow = () => shapesBBox(selectedShapes());
    let box = boxNow();
    if (settle || view.snapping(e)) {
      let best = null;
      for (const axis of ['x', 'y']) {
        for (const g of guidesOn(d, box, axis, edges[axis])) {
          if (!best || g.gap < best.gap) best = g;
        }
      }
      if (best && best.gap > 1e-9) {
        const lines = Object.fromEntries(linesOf(box)[best.axis]);
        const shift = best.at - lines[best.mine];
        apply(best.axis === 'x' ? [p[0] + shift, p[1]] : [p[0], p[1] + shift]);
        box = boxNow();
      }
    }
    d.guides = [...guidesOn(d, box, 'x', edges.x), ...guidesOn(d, box, 'y', edges.y)];
  }

  const GUIDE_NAMES = { left: 'left', center: 'center', right: 'right', bottom: 'bottom', middle: 'middle', top: 'top' };
  const guideLabel = (g) => {
    const what = g.mine === g.theirs
      ? { left: 'Left edges', center: 'Centers', right: 'Right edges', bottom: 'Bottom edges', middle: 'Middles', top: 'Top edges' }[g.mine]
      : `${GUIDE_NAMES[g.mine]} to ${GUIDE_NAMES[g.theirs]}`.replace(/^./, (c) => c.toUpperCase());
    return g.target.plate ? `${what} · plate` : what;
  };

  // Box selection. Dragging right (enclosing): only shapes entirely inside the box. Dragging left
  // (crossing): shapes inside the box or touched by its edges.
  const inBox = (b, [x, y]) => x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY;

  function boxEncloses(b, s) {
    const bb = shapesBBox([s]);
    return bb.minX >= b.minX && bb.maxX <= b.maxX && bb.minY >= b.minY && bb.maxY <= b.maxY;
  }

  function boxTouches(b, s) {
    const bb = shapesBBox([s]);
    if (bb.maxX < b.minX || bb.minX > b.maxX || bb.maxY < b.minY || bb.minY > b.maxY) return false;
    const rings = worldRings(s);
    const closed = isClosed(s);
    // Any point of an outline inside the box?
    if (rings.some((r) => r.some((p) => inBox(b, p)))) return true;
    // Any outline edge crossing an edge of the box?
    const corners = [[b.minX, b.minY], [b.maxX, b.minY], [b.maxX, b.maxY], [b.minX, b.maxY]];
    const crossesBox = (p, q) => corners.some((c, i) => segmentsCross(p, q, c, corners[(i + 1) % 4]));
    return rings.some((r) => r.some((p, i) => (i < r.length - 1 || (closed && r.length > 2)) && crossesBox(p, r[(i + 1) % r.length])));
  }

  function selectUp() {
    // Let go while a guide shows: land exactly on it (part of the same undo step).
    if (drag?.guides?.length && drag.last) {
      if (drag.kind === 'move' && drag.started) moveSelection(drag, drag.last.world, drag.last.e, true);
      else if (drag.kind === 'resize') resizeWithGuides(drag, drag.last.p, drag.last.e, true);
      drag.guides = [];
    }
    // A plain click (no drag) on a shape inside a multi-selection selects just that shape, except
    // when aligning to a key object: then it makes that item the key and keeps the selection.
    if (drag?.kind === 'move' && !drag.started && drag.clickedId) {
      const unit = withGroups([drag.clickedId]);
      const sel = appState.selection;
      const isUnit = sel.length === unit.length && unit.every((id) => sel.includes(id));
      if (sel.length > unit.length && drag.wasSelected && appState.alignTo === 'key') {
        const g = topGroupId(getShape(drag.clickedId));
        setStatus(`${g ? appState.doc.groups[g]?.name || 'That group' : getShape(drag.clickedId).name} is now the key object: the others line up to it`);
      } else if (sel.length > unit.length) setSelection(unit);
      else if (isUnit && unit.length > 1 && drag.wasSelected) {
        setSelection([drag.clickedId]);
        setStatus(`Selected just ${getShape(drag.clickedId).name} (out of its group): drag to move it on its own`);
      }
    }
    endGesture();
    if (drag?.guides?.length) view.requestRender();
    if (drag?.kind === 'marquee') {
      const minX = Math.min(drag.a[0], drag.b[0]), maxX = Math.max(drag.a[0], drag.b[0]);
      const minY = Math.min(drag.a[1], drag.b[1]), maxY = Math.max(drag.a[1], drag.b[1]);
      if (screenDist(drag.a, drag.b) > DRAG_START_PX) {
        const box = { minX, minY, maxX, maxY };
        const crossing = drag.b[0] < drag.a[0];
        const hit = new Set(appState.doc.shapes.filter((s) => isShown(s) && !isLocked(s) && (crossing ? boxTouches(box, s) : boxEncloses(box, s))).map((s) => s.id));
        // A group counts as one object: an enclosing box must hold all of it, a crossing box
        // only has to touch part of it.
        const picked = [];
        const seen = new Set();
        for (const id of hit) {
          const top = topGroupId(getShape(id));
          if (!top) { picked.push(id); continue; }
          if (seen.has(top)) continue;
          seen.add(top);
          const members = groupMembers(top);
          if (crossing || members.every((m) => hit.has(m) || !isShown(getShape(m)) || isLocked(getShape(m)))) picked.push(...members);
        }
        setSelection([...drag.base, ...picked]);
      }
    }
    drag = null;
    view.requestRender();
  }

  function resizeSingle(d, world) {
    const o = d.orig.values().next().value;
    const { hx, hy } = d.h;
    const p = toLocal(o, world);
    const ax = (-hx * o.width) / 2, ay = (-hy * o.height) / 2; // opposite handle (anchor)
    let w = o.width, h = o.height;
    if (hx && hy) {
      const s = Math.max(
        o.width ? Math.abs(p[0] - ax) / o.width : 0,
        o.height ? Math.abs(p[1] - ay) / o.height : 0,
      );
      w = o.width * s; h = o.height * s;
    } else if (hx) {
      w = Math.abs(p[0] - ax);
    } else {
      h = Math.abs(p[1] - ay);
    }
    w = Math.max(w, o.width ? 0.1 : 0);
    h = Math.max(h, o.height ? 0.1 : 0);
    const lc = [hx ? ax + (hx * w) / 2 : 0, hy ? ay + (hy * h) / 2 : 0];
    const [cx, cy] = toWorld(o, lc);
    updateShapes([o.id], (s) => { s.width = w; s.height = h; s.x = cx; s.y = cy; });
  }

  function resizeMulti(d, world) {
    const b = d.frame.box;
    const { hx, hy } = d.h;
    const ax = hx > 0 ? b.minX : b.maxX, ay = hy > 0 ? b.minY : b.maxY;
    const bw = b.maxX - b.minX, bh = b.maxY - b.minY;
    let sx = hx ? Math.abs(world[0] - ax) / (bw || 1) : 1;
    let sy = hy ? Math.abs(world[1] - ay) / (bh || 1) : 1;
    if (hx && hy) sx = sy = Math.max(sx, sy);
    sx = Math.max(sx, 0.01); sy = Math.max(sy, 0.01);
    updateShapes([...d.orig.keys()], (s) => {
      const o = d.orig.get(s.id);
      s.x = hx ? ax + (o.x - ax) * sx : o.x;
      s.y = hy ? ay + (o.y - ay) * sy : o.y;
      // Rotated shapes keep their rotation; their size follows the nearer axis.
      const swap = Math.abs(Math.sin(o.rotation * DEG)) > Math.SQRT1_2;
      s.width = o.width * (swap ? sy : sx);
      s.height = o.height * (swap ? sx : sy);
    });
  }

  function rotateSelection(d, world, e) {
    const [cx, cy] = d.frame.center;
    let delta = (Math.atan2(world[1] - cy, world[0] - cx) - d.startAngle) / DEG;
    if (e.shiftKey) delta = Math.round(delta / 15) * 15;
    const c = Math.cos(delta * DEG), s = Math.sin(delta * DEG);
    updateShapes([...d.orig.keys()], (sh) => {
      const o = d.orig.get(sh.id);
      const dx = o.x - cx, dy = o.y - cy;
      sh.x = cx + dx * c - dy * s;
      sh.y = cy + dx * s + dy * c;
      sh.rotation = normalizeAngle(o.rotation + delta);
    });
  }

  function setHover(id) {
    if (hoverId !== id) { hoverId = id; view.requestRender(); }
  }

  // ---------- shape tools (rect, rounded, ellipse, polygon, star) ----------
  function boxFromDrag(a, b, square) {
    let dx = b[0] - a[0], dy = b[1] - a[1];
    if (square) {
      const m = Math.max(Math.abs(dx), Math.abs(dy));
      dx = Math.sign(dx || 1) * m; dy = Math.sign(dy || 1) * m;
    }
    return { x: a[0] + dx / 2, y: a[1] + dy / 2, width: Math.abs(dx), height: Math.abs(dy) };
  }

  function shapeToolDown(tool, { e, world }) {
    const p = view.snapPoint(world, e);
    draw = { tool, a: p, b: p };
  }

  function shapeToolMove({ e, world }) {
    if (!draw) return;
    draw.b = view.snapPoint(world, e);
    draw.square = e.shiftKey;
    view.requestRender();
  }

  function shapeToolUp(tool) {
    if (!draw) return;
    const def = SHAPE_TOOLS[tool];
    let box;
    if (screenDist(draw.a, draw.b) < 4) {
      box = { x: draw.a[0], y: draw.a[1], width: DEFAULT_SIZE, height: DEFAULT_SIZE };
    } else {
      box = boxFromDrag(draw.a, draw.b, draw.square);
      if (box.width < 0.1 || box.height < 0.1) { draw = null; view.requestRender(); return; }
    }
    draw = null;
    addShape({ type: def.type, ...box, params: def.params(), nameKind: def.nameKind });
    view.requestRender(); // the tool stays on for the next shape (Escape or V goes back to Select)
  }

  function previewShape(tool) {
    const def = SHAPE_TOOLS[tool];
    const box = boxFromDrag(draw.a, draw.b, draw.square);
    return { type: def.type, ...box, rotation: 0, params: def.params() };
  }

  // ---------- line tool ----------
  function constrainAngle(a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    const ang = Math.round(Math.atan2(dy, dx) / (15 * DEG)) * 15 * DEG;
    return [a[0] + len * Math.cos(ang), a[1] + len * Math.sin(ang)];
  }

  // Click point after point; a drag from the first point draws one straight line and finishes.
  // Double-click or Enter finishes an open line, clicking the first point closes and fills it,
  // Backspace removes the last point. Shift keeps each segment to 15° steps.
  const linePoint = (e, world) => {
    const p = view.snapPoint(world, e);
    return e.shiftKey && draw?.pts.length ? constrainAngle(draw.pts.at(-1), p) : p;
  };

  function lineDown({ e, world }) {
    const p = linePoint(e, world);
    if (!draw) { draw = { pts: [p], cur: p, firstPress: true }; view.requestRender(); return; }
    const { pts } = draw;
    if (pts.length >= 3 && screenDist(p, pts[0]) <= 8) { finishLine(true); return; }
    if (screenDist(p, pts.at(-1)) <= 3) return; // the second click of a double-click
    pts.push(p);
    draw.cur = p;
    view.requestRender();
  }

  function lineMove({ e, world }) {
    if (!draw) return;
    draw.cur = linePoint(e, world);
    view.requestRender();
  }

  function lineUp() {
    if (!draw?.firstPress) return;
    draw.firstPress = false;
    // Pressed, dragged and let go: one straight line, done.
    if (draw.pts.length === 1 && screenDist(draw.pts[0], draw.cur) > 4) {
      draw.pts.push(draw.cur);
      finishLine(false);
    }
  }

  function finishLine(closed) {
    if (!draw) return;
    const pts = draw.pts;
    draw = null;
    view.requestRender();
    if (closed && pts.length >= 3) {
      addShape({ type: 'path', ...pathFromWorldPoints(pts, true, 1), nameKind: 'path' });
    } else if (pts.length >= 2 && pts.some((p) => Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]) >= 0.1)) {
      addShape({ type: 'path', ...pathFromWorldPoints(pts, false, 1), nameKind: 'line' });
    } else return;
    setTool('select');
  }

  // ---------- pencil tool (freehand) ----------
  // Hold the button down and draw; on release the stroke is smoothed and fitted with a few curve
  // nodes (finer when zoomed in). Ending near the start closes and fills it. The tool stays on,
  // ready for the next stroke.
  const mmPerPx = () => 1 / Math.max(1e-9, screenDist([0, 0], [1, 0]));

  function pencilDown({ world }) {
    draw = { stroke: [[...world]] };
    view.requestRender();
  }

  function pencilMove({ world }) {
    if (!draw?.stroke) return;
    if (screenDist(world, draw.stroke.at(-1)) >= 1.5) {
      draw.stroke.push([...world]);
      view.requestRender();
    }
  }

  function pencilUp({ world }) {
    if (!draw?.stroke) return;
    const stroke = draw.stroke;
    draw = null;
    view.requestRender();
    if (world && screenDist(world, stroke.at(-1)) > 0.5) stroke.push([...world]);
    let length = 0;
    for (let k = 1; k < stroke.length; k++) length += screenDist(stroke[k], stroke[k - 1]);
    if (length < 6) return; // a click, not a stroke
    const closed = length > 60 && screenDist(stroke[0], stroke.at(-1)) <= 12;
    const px = mmPerPx();
    const nodes = fitFreehand(stroke, { step: 2.5 * px, tol: 1.5 * px, closed });
    if (nodes.length < 2) return;
    addShape({ type: 'path', ...pathFromWorldNodes(nodes, closed, 1), nameKind: closed ? 'path' : 'line' });
    setStatus(`Drew a ${closed ? 'closed shape' : 'line'} with ${nodes.length} nodes · Node edit (A) to adjust it`);
  }

  // ---------- split tools ----------
  // Split with a line: drag from one side to the other, or click the start and then the end.
  // Split freehand: draw the cut like the pencil. The tools stay on for the next cut.
  const CUT_COLOR = '#ef5b5b';

  function runSplit(cut) {
    const msg = splitAlong(cut);
    if (msg) setStatus(msg, msg.startsWith('The line'));
  }

  function splitLineDown({ e, world }) {
    const p = view.snapPoint(world, e);
    if (draw?.cut) {
      // second click: the end of the line
      const end = e.shiftKey ? constrainAngle(draw.cut[0], p) : p;
      const cut = [draw.cut[0], end];
      draw = null;
      view.requestRender();
      if (screenDist(cut[0], cut[1]) > 4) runSplit(cut);
      return;
    }
    draw = { cut: [p], cur: p, pressed: true };
    view.requestRender();
  }

  function splitLineMove({ e, world }) {
    if (!draw?.cut) return;
    const p = view.snapPoint(world, e);
    draw.cur = e.shiftKey ? constrainAngle(draw.cut[0], p) : p;
    view.requestRender();
  }

  function splitLineUp() {
    if (!draw?.pressed) return;
    draw.pressed = false;
    if (screenDist(draw.cut[0], draw.cur) > 4) { // dragged: done
      const cut = [draw.cut[0], draw.cur];
      draw = null;
      view.requestRender();
      runSplit(cut);
    }
  }

  function splitFreeUp({ world }) {
    if (!draw?.stroke) return;
    const stroke = draw.stroke;
    draw = null;
    view.requestRender();
    if (world && screenDist(world, stroke.at(-1)) > 0.5) stroke.push([...world]);
    let length = 0;
    for (let k = 1; k < stroke.length; k++) length += screenDist(stroke[k], stroke[k - 1]);
    if (length < 6) return;
    runSplit(stroke);
  }

  // ---------- pen tool ----------
  // Click = corner point, drag = curve (pulls out smooth handles), click the first point or
  // double-click to close, Enter = open line, Backspace = remove the last point.
  function penDown({ e, world }) {
    const p = view.snapPoint(world, e);
    if (!draw) draw = { nodes: [], dragging: null };
    const nodes = draw.nodes;
    if (nodes.length >= 2 && screenDist(p, nodes[0].p) <= 8) { finishPen(true); return; }
    const last = nodes[nodes.length - 1];
    if (!last || screenDist(last.p, p) > 2) nodes.push({ p, i: null, o: null, smooth: false });
    draw.dragging = { index: nodes.length - 1, start: view.toScreen(p) };
    view.requestRender();
  }

  function penMove({ e, world }) {
    cursorWorld = view.snapPoint(world, e);
    const dg = draw?.dragging;
    if (dg) {
      const [sx, sy] = view.toScreen(world);
      if (Math.hypot(sx - dg.start[0], sy - dg.start[1]) > DRAG_START_PX) {
        const n = draw.nodes[dg.index];
        n.o = [...world];
        n.i = [2 * n.p[0] - world[0], 2 * n.p[1] - world[1]];
        n.smooth = true;
      }
    }
    if (draw) view.requestRender();
  }

  function penUp() {
    if (draw) draw.dragging = null;
  }

  function finishPen(closed) {
    if (!draw) return;
    const nodes = draw.nodes;
    draw = null;
    const curved = nodes.some((n) => n.i || n.o);
    if (closed && (nodes.length >= 3 || (nodes.length >= 2 && curved))) {
      addShape({ type: 'path', ...pathFromWorldNodes(nodes, true, 1), nameKind: 'path' });
      setTool('select');
    } else if (nodes.length >= 2) {
      nodes[0].i = null;
      nodes[nodes.length - 1].o = null;
      addShape({ type: 'path', ...pathFromWorldNodes(nodes, false, 1), nameKind: 'line' });
      setTool('select');
    }
    view.requestRender();
  }

  // ---------- routing ----------
  function down(ev) {
    const t = appState.tool;
    if (t === 'select') selectDown(ev);
    else if (t === 'node') nodeTool.down(ev);
    else if (SHAPE_TOOLS[t]) shapeToolDown(t, ev);
    else if (t === 'line') lineDown(ev);
    else if (t === 'pencil') pencilDown(ev);
    else if (t === 'pen') penDown(ev);
    else if (t === 'split') splitLineDown(ev);
    else if (t === 'splitFree') pencilDown(ev);
    else if (t === 'text') textDown(ev);
  }

  // ---------- text tool ----------
  function textDown({ e, world }) {
    const p = view.snapPoint(world, e);
    setTool('select');
    createText(p)
      .then(() => focusTextEditor())
      .catch((err) => { log.error(err); view.setHint(`Could not create text: ${err.message}`); });
  }

  function move(ev) {
    const t = appState.tool;
    if (t === 'select') selectMove(ev);
    else if (t === 'node') nodeTool.move(ev);
    else if (SHAPE_TOOLS[t]) shapeToolMove(ev);
    else if (t === 'line') lineMove(ev);
    else if (t === 'pencil') pencilMove(ev);
    else if (t === 'pen') penMove(ev);
    else if (t === 'split') splitLineMove(ev);
    else if (t === 'splitFree') pencilMove(ev);
  }

  function up(ev) {
    const t = appState.tool;
    if (t === 'select') selectUp(ev);
    else if (t === 'node') nodeTool.up(ev);
    else if (SHAPE_TOOLS[t]) shapeToolUp(t, ev);
    else if (t === 'line') lineUp(ev);
    else if (t === 'pencil') pencilUp(ev);
    else if (t === 'pen') penUp(ev);
    else if (t === 'split') splitLineUp(ev);
    else if (t === 'splitFree') splitFreeUp(ev);
  }

  function dblclick(ev) {
    if (appState.tool === 'node') nodeTool.dblclick(ev);
    if (appState.tool === 'select') {
      const s = shapeAt(ev.world);
      if (s?.type === 'text') { setSelection([s.id]); focusTextEditor(); }
      else if (s?.type === 'path') { setSelection([s.id]); setTool('node'); }
      else if (s && canConvertToPath(s)) {
        setSelection([s.id]);
        const count = convertToPath([s]);
        setTool('node');
        setStatus(`${s.name} is now an editable path with ${count} nodes (Ctrl+Z to undo)`);
      }
    }
    if (appState.tool === 'pen' && draw) finishPen(draw.nodes.length >= 3);
    if (appState.tool === 'line' && draw) finishLine(false);
  }

  // Right-click: the node tool's menu on a node or outline; otherwise the menu for the shape(s).
  // A shape that isn't selected yet is selected first (with its group, as a left click would;
  // in the node tool just that shape).
  function contextmenu(ev) {
    if (appState.tool === 'node' && nodeTool.contextmenu(ev)) return true;
    if (appState.tool !== 'node' && appState.tool !== 'select') return false;
    const shape = shapeAt(ev.world);
    if (shape) setKeyShape(shape.id);
    if (shape && !appState.selection.includes(shape.id)) {
      setSelection(appState.tool === 'node' ? [shape.id] : withGroups([shape.id]));
    }
    return showObjectMenu(ev.e.clientX, ev.e.clientY);
  }

  function leave() { nodeTool.leave(); }

  // Returns true when the key was used by the active tool.
  function key(e) {
    if (appState.tool === 'node' && nodeTool.key(e)) return true;
    if (appState.tool === 'line' && draw) {
      if (e.key === 'Enter') { finishLine(false); return true; }
      if (e.key === 'Backspace') {
        draw.pts.pop();
        if (!draw.pts.length) draw = null;
        view.requestRender();
        return true;
      }
    }
    if (appState.tool === 'pen' && draw) {
      if (e.key === 'Enter') { finishPen(false); return true; }
      if (e.key === 'Backspace') { draw.nodes.pop(); if (!draw.nodes.length) draw = null; view.requestRender(); return true; }
    }
    if (e.key === 'Escape') {
      if (draw || drag) { draw = null; drag = null; endGesture(); view.requestRender(); return true; }
      nodeTool.cancel();
      if (appState.tool !== 'select') { setTool('select'); return true; }
      if (appState.selection.length) { setSelection([]); return true; }
    }
    return false;
  }

  // ---------- overlay ----------
  function strokeWorld(ctx, pts, closed) {
    ctx.beginPath();
    pts.map(view.toScreen).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    if (closed) ctx.closePath();
    ctx.stroke();
  }

  // Alignment guides: a magenta line through both boxes, with what lines up, e.g. "Centers".
  // Solid when exactly in line, dashed when only close (hold Alt to snap onto it).
  const GUIDE_COLOR = '#ff4fd8';
  function drawGuides(ctx, guides) {
    ctx.save();
    ctx.lineWidth = 1;
    ctx.font = '11px "Segoe UI", sans-serif';
    const labelled = new Set();
    for (const g of guides) {
      const a = g.moved, b = g.target.box;
      const pad = 6 / view.scale;
      const [p, q] = g.axis === 'x'
        ? [[g.at, Math.min(a.minY, b.minY) - pad], [g.at, Math.max(a.maxY, b.maxY) + pad]]
        : [[Math.min(a.minX, b.minX) - pad, g.at], [Math.max(a.maxX, b.maxX) + pad, g.at]];
      const [px, py] = view.toScreen(p), [qx, qy] = view.toScreen(q);
      ctx.strokeStyle = GUIDE_COLOR;
      ctx.setLineDash(g.gap < 1e-3 ? [] : [4, 3]);
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(qx, qy); ctx.stroke();
      // the matching point on each box
      ctx.setLineDash([]);
      ctx.fillStyle = GUIDE_COLOR;
      for (const box of [a, b]) {
        const mid = g.axis === 'x' ? [g.at, (box.minY + box.maxY) / 2] : [(box.minX + box.maxX) / 2, g.at];
        const [mx, my] = view.toScreen(mid);
        ctx.fillRect(mx - 2.5, my - 2.5, 5, 5);
      }
      const text = guideLabel(g);
      const key = `${g.axis}${text}`;
      if (labelled.has(key)) continue;
      labelled.add(key);
      const w = ctx.measureText(text).width + 8;
      const [lx, ly] = g.axis === 'x' ? [px - w / 2, Math.min(py, qy) - 18] : [Math.max(px, qx) + 4, py - 8];
      ctx.fillStyle = GUIDE_COLOR;
      ctx.fillRect(lx, ly, w, 15);
      ctx.fillStyle = '#15171c';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(text, lx + 4, ly + 8);
    }
    ctx.restore();
  }

  // The grab hand: a dark round badge with an orange hand (filled orange while dragging). Green
  // instead when the selection's centre sits on another shape's centre.
  function drawHand(ctx, [x, y], active, centered) {
    const color = centered ? CENTERED_COLOR : ACCENT;
    ctx.save();
    ctx.beginPath(); ctx.arc(x, y, HAND_PX, 0, Math.PI * 2);
    ctx.fillStyle = active ? color : 'rgba(21,23,28,0.85)';
    ctx.fill();
    ctx.lineWidth = centered ? 2.5 : 1.5;
    ctx.strokeStyle = color;
    ctx.stroke();
    const k = (HAND_PX * 1.45) / 24; // the 24-unit icon fills most of the badge
    ctx.translate(x - 12 * k, y - 12.6 * k);
    ctx.scale(k, k);
    ctx.lineWidth = 1.7;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = active ? '#15171c' : color;
    ctx.stroke(HAND_ICON);
    ctx.restore();
  }

  function drawOverlay(ctx) {
    const t = appState.tool;
    ctx.lineWidth = 1.5;

    if (t === 'select' && hoverId && !appState.selection.includes(hoverId)) {
      const s = getShape(hoverId);
      if (s) { ctx.strokeStyle = 'rgba(255,255,255,0.55)'; for (const r of worldRings(s)) strokeWorld(ctx, r, isClosed(s)); }
    }

    if (t === 'select') {
      const f = selectionFrame();
      if (f) {
        ctx.strokeStyle = 'rgba(240,138,36,0.7)';
        ctx.setLineDash([4, 4]);
        strokeWorld(ctx, f.corners, true);
        ctx.setLineDash([]);
        strokeWorld(ctx, [f.top, f.rot], false);
        for (const h of f.handles) {
          const [x, y] = view.toScreen(h.pt);
          ctx.fillStyle = '#15171c';
          ctx.strokeStyle = ACCENT;
          ctx.fillRect(x - 4, y - 4, 8, 8);
          ctx.strokeRect(x - 4, y - 4, 8, 8);
        }
        const [rx, ry] = view.toScreen(f.rot);
        ctx.beginPath(); ctx.arc(rx, ry, 5, 0, Math.PI * 2);
        ctx.fillStyle = ACCENT; ctx.fill();
        if (f.hand) drawHand(ctx, view.toScreen(f.center), drag?.viaHand, centeredHit());
      }
      // The key object, when the others line up to it: a solid box marked KEY.
      if (appState.alignTo === 'key' && appState.keyId && appState.selection.includes(appState.keyId)) {
        const key = getShape(appState.keyId);
        const top = topGroupId(key);
        const sel = selectedShapes();
        const unit = sel.filter((s) => (topGroupId(s) || s.id) === (top || key.id));
        if (unit.length < sel.length) {
          const b = shapesBBox(unit);
          const [x0, y0] = view.toScreen([b.minX, b.maxY]), [x1, y1] = view.toScreen([b.maxX, b.minY]);
          ctx.lineWidth = 2.5;
          ctx.strokeStyle = ACCENT;
          ctx.strokeRect(x0 - 3, y0 - 3, x1 - x0 + 6, y1 - y0 + 6);
          ctx.lineWidth = 1.5;
          ctx.font = 'bold 10px sans-serif';
          const w = ctx.measureText('KEY').width + 8;
          ctx.fillStyle = ACCENT;
          ctx.fillRect(x0 - 3, y0 - 17, w, 14);
          ctx.fillStyle = '#15171c';
          ctx.fillText('KEY', x0 + 1, y0 - 6);
        }
      }
      if (drag?.kind === 'marquee') {
        // Red, solid: enclosing (dragging right). Green, dashed: crossing (dragging left).
        const [ax, ay] = view.toScreen(drag.a), [bx, by] = view.toScreen(drag.b);
        const crossing = drag.b[0] < drag.a[0];
        ctx.fillStyle = crossing ? 'rgba(76,195,138,0.10)' : 'rgba(239,91,91,0.10)';
        ctx.strokeStyle = crossing ? '#4cc38a' : '#ef5b5b';
        ctx.setLineDash(crossing ? [5, 4] : []);
        ctx.fillRect(ax, ay, bx - ax, by - ay);
        ctx.strokeRect(ax, ay, bx - ax, by - ay);
        ctx.setLineDash([]);
      }
      if (((drag?.kind === 'move' && drag.started) || drag?.kind === 'resize') && drag.guides?.length) drawGuides(ctx, drag.guides);
    }

    if (t === 'node') nodeTool.drawOverlay(ctx, strokeWorld);
    ctx.strokeStyle = ACCENT;
    if (SHAPE_TOOLS[t] && draw) strokeWorld(ctx, worldOutline(previewShape(t)), true);
    if (t === 'line' && draw) {
      strokeWorld(ctx, [...draw.pts, draw.cur], false);
      ctx.fillStyle = ACCENT;
      draw.pts.forEach((p, i) => {
        const [x, y] = view.toScreen(p);
        ctx.beginPath(); ctx.arc(x, y, i === 0 ? 5 : 3, 0, Math.PI * 2); ctx.fill();
      });
    }
    if (t === 'pencil' && draw?.stroke) strokeWorld(ctx, draw.stroke, false);
    if ((t === 'split' && draw?.cut) || (t === 'splitFree' && draw?.stroke)) {
      ctx.strokeStyle = CUT_COLOR;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      strokeWorld(ctx, t === 'split' ? [draw.cut[0], draw.cur] : draw.stroke, false);
      ctx.setLineDash([]);
      if (t === 'split') {
        const [x, y] = view.toScreen(draw.cut[0]);
        ctx.fillStyle = CUT_COLOR;
        ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
      }
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 1.5;
    }
    if (t === 'pen' && draw?.nodes.length) {
      const preview = draw.dragging || !cursorWorld ? draw.nodes : [...draw.nodes, { p: cursorWorld, i: null, o: null }];
      strokeWorld(ctx, flattenNodes(preview, false), false);
      ctx.fillStyle = ACCENT;
      draw.nodes.forEach((n, i) => {
        const [x, y] = view.toScreen(n.p);
        ctx.beginPath(); ctx.arc(x, y, i === 0 ? 5 : 3, 0, Math.PI * 2); ctx.fill();
        if (n.i && n.o && i === draw.nodes.length - 1) {
          ctx.strokeStyle = 'rgba(240,138,36,0.6)';
          strokeWorld(ctx, [n.i, n.o], false);
          ctx.strokeStyle = ACCENT;
        }
      });
    }
  }

  log.info('tools ready');
  return { down, move, up, dblclick, key, drawOverlay, setTool, contextmenu, leave };
}

export function normalizeAngle(a) {
  a = ((a % 360) + 360) % 360;
  return a > 180 ? a - 360 : a;
}
