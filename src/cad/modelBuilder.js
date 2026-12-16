// Keeps the 3D preview in step with the design: rebuilds (debounced) when the design changes
// while the 3D tab is open, and never runs two builds at once.
import { appState, setState, subscribe } from '../core/appState.js';
import { resolveHeights } from '../core/document.js';
import { isShown, isExported, layerShown } from '../core/layers.js';
import { shapePieces, outlinePieces } from '../core/shapeOps.js';
import { regionFromWorldPieces, isClosed } from '../core/geometry.js';
import { colorHex } from '../core/colors.js';
import { cad } from './cadClient.js';
import { createLogger } from '../core/log.js';

const log = createLogger('model');

// Shapes for the 3D build, bottom of the stack first, with their resolved base heights. The
// preview follows what's shown (solo included); the export takes every visible layer. Face-down
// turns the whole print over: heights flip and the design is mirrored left to right.
export function modelShapes({ forExport = false } = {}) {
  const heights = resolveHeights();
  const shapes = appState.doc.shapes
    .filter((s) => (forExport ? isExported(s) : isShown(s)))
    .map((s) => ({ ...structuredClone(s), z: heights.get(s.id) ?? 0 }));
  if (!appState.doc.faceDown) return shapes;
  const total = Math.max(0, ...shapes.map((s) => s.z + s.thickness));
  return shapes.map((s) => faceDown(s, total));
}

function faceDown(s, total) {
  const z = total - (s.z + s.thickness);
  // Turned over, a shell open at the top is open at the bottom.
  if (s.shell) s = { ...s, shell: { ...s.shell, open: { top: 'bottom', bottom: 'top' }[s.shell.open] || s.shell.open } };
  if (s.edge) s = { ...s, edge: { ...s.edge, where: { top: 'bottom', bottom: 'top' }[s.edge.where] || s.edge.where } };
  if (s.type === 'rect' || s.type === 'ellipse') return { ...s, z, x: -s.x, rotation: -(s.rotation || 0) };
  if (s.type === 'mesh') return { ...s, z, x: -s.x, rotation: -(s.rotation || 0), flip: true };
  const mirror = (r) => r.map(([x, y]) => [-x, y]).reverse();
  // Closed shapes keep their fill and line settings: mirror the outline, not what it prints.
  const pieces = (isClosed(s) ? outlinePieces(s) : shapePieces(s)).map((pc) => ({ outer: mirror(pc.outer), holes: pc.holes.map(mirror) }));
  return { ...s, ...regionFromWorldPieces(pieces), type: 'region', z };
}

// How the design maps onto the print as shown in the 3D view: face-down turns it over around the
// Y axis, (x, y, z) -> (-x, y, total - z), which is its own inverse.
export function printFrame() {
  const heights = resolveHeights();
  const shown = appState.doc.shapes.filter(isShown);
  const total = Math.max(0, ...shown.map((s) => (heights.get(s.id) ?? 0) + s.thickness));
  const flip = !!appState.doc.faceDown;
  return { flip, total, map: ([x, y, z]) => (flip ? [-x, y, total - z] : [x, y, z]) };
}

// Exploded view: how far each layer lifts, by layer id. Shown layers keep their order (turned
// over for face-down) and each lifts `gap` mm more than the one under it.
export function explodeOffsets(gap) {
  const shown = appState.doc.layers.filter(layerShown);
  const order = appState.doc.faceDown ? shown.slice().reverse() : shown;
  return new Map(order.map((l, i) => [l.id, i * gap]));
}

export function createPreviewBuilder({ viewport, onResult, onError }) {
  let running = false;
  let again = false;
  let timer = null;
  let builtVersion = -1;

  async function run() {
    if (running) { again = true; return; }
    running = true;
    const version = appState.docVersion;
    setState({ preview: { ...appState.preview, status: 'building' } });
    try {
      const result = await cad.buildModel(modelShapes(), 'preview');
      viewport.setParts(result.parts, colorHex);
      builtVersion = version;
      setState({ preview: { status: 'ready', ...result.stats, problems: result.problems } });
      onResult?.(result);
      log.info('preview built', result.stats, result.problems.length ? result.problems : '');
    } catch (err) {
      log.error('preview failed', err);
      setState({ preview: { ...appState.preview, status: 'error' } });
      onError?.(err);
    } finally {
      running = false;
      if (again) { again = false; run(); }
    }
  }

  function schedule(delay = 250) {
    clearTimeout(timer);
    timer = setTimeout(run, delay);
  }

  subscribe((state, patch) => {
    if (state.mode !== 'view3d') return;
    if ('mode' in patch && builtVersion !== state.docVersion) schedule(0);
    else if ('docVersion' in patch || 'colorsVersion' in patch || 'soloLayerId' in patch) schedule();
  });

  return { rebuild: () => schedule(0) };
}
