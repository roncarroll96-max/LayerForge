// Keeps the 3D preview in step with the design: rebuilds (debounced) when the design changes
// while the 3D tab is open, and never runs two builds at once.
import { appState, setState, subscribe } from '../core/appState.js';
import { resolveHeights } from '../core/document.js';
import { isShown, isExported, layerShown } from '../core/layers.js';
import { shapePieces, outlinePieces } from '../core/shapeOps.js';
import { regionFromWorldPieces, isClosed, revolveData, sweepData, formOf, threadOf, faceTextOf, tiltData, solidSpan } from '../core/geometry.js';
import { colorHex } from '../core/colors.js';
import { cad } from './cadClient.js';
import { createMemo, createIds } from './buildCache.js';
import { createLogger } from '../core/log.js';

const log = createLogger('model');

// What a shape's outline depends on, apart from where it stands: the worker reuses whatever it
// made for the same key. Long point lists count by identity (see createIds), which is quick.
const listId = createIds();
const POINT_LISTS = new Set(['pieces', 'nodes', 'more', 'pts']);
const geoKey = (s) => `${s.type}|${s.width}|${s.height}|${JSON.stringify(s.params, (k, v) => (POINT_LISTS.has(k) && v ? `#${listId(v)}` : v))}`;
const mirrored = createMemo(); // face-down: mirrored outlines, kept between builds

// Shapes for the 3D build, bottom of the stack first, with their resolved base heights. The
// preview follows what's shown (solo included); the export takes every visible layer. Face-down
// turns the whole print over: heights flip and the design is mirrored left to right.
export function modelShapes({ forExport = false } = {}) {
  const heights = resolveHeights();
  const shapes = appState.doc.shapes
    .filter((s) => (forExport ? isExported(s) : isShown(s)))
    .map((s) => {
      // A copy for this build (postMessage copies the point lists; nothing here changes them).
      const c = { ...s, z: heights.get(s.id) ?? 0 };
      // Revolve and sweep are worked out here, from the shape as designed (face-down flips them).
      const rd = revolveData(c), sd = sweepData(c);
      if (rd) c.revolveData = rd;
      if (sd) c.sweepData = sd;
      const td = tiltData(c);
      if (td) c.tiltData = { m: td.m, center: td.center, dz: td.dz, z0: td.z0, z1: td.z1, box: bbox(td.rings[0]) };
      return c;
    });
  if (!appState.doc.faceDown) return shapes.map(withKey);
  const total = Math.max(0, ...shapes.map((s) => (s.tiltData ? s.tiltData.z1 : s.z + s.thickness)));
  const out = shapes.map((s) => withKey(faceDown(s, total)));
  mirrored.endBuild();
  return out;
}

const withKey = (s) => ({ ...s, geoKey: geoKey(s) });

function bbox(ring) {
  const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

function faceDown(s, total) {
  const z = total - (s.z + s.thickness);
  // Turned over (x -> -x, z -> total - z): the tilt is seen in the mirror too, F·m·F with
  // F = diag(-1, 1, -1), and its lift runs the other way.
  if (s.tiltData) {
    const td = s.tiltData;
    const F = [-1, 1, -1];
    s = {
      ...s,
      tiltData: {
        m: td.m.map((row, r) => row.map((v, c) => v * F[r] * F[c])),
        center: [-td.center[0], td.center[1], total - td.center[2]],
        dz: -td.dz,
        z0: total - td.z1,
        z1: total - td.z0,
        box: { minX: -td.box.maxX, maxX: -td.box.minX, minY: td.box.minY, maxY: td.box.maxY },
      },
    };
  }
  // Turned over, a shell open at the top is open at the bottom.
  if (s.shell) s = { ...s, shell: { ...s.shell, open: { top: 'bottom', bottom: 'top' }[s.shell.open] || s.shell.open } };
  if (s.edge) s = { ...s, edge: { ...s.edge, where: { top: 'bottom', bottom: 'top' }[s.edge.where] || s.edge.where } };
  // Turned over, profiles run top to bottom, and the design is mirrored left to right.
  if (formOf(s) || threadOf(s)) s = { ...s, zFlip: true };
  if (s.revolveData) {
    const rd = s.revolveData;
    s = {
      ...s,
      revolveData: {
        ...rd,
        center: [-rd.center[0], rd.center[1]],
        start: 180 - rd.start - rd.angle,
        pieces: rd.pieces.map((pc) => ({ outer: pc.outer.map(([r, h]) => [r, 1 - h]), holes: pc.holes.map((hh) => hh.map(([r, h]) => [r, 1 - h])) })),
      },
    };
  }
  if (s.sweepData) {
    const sd = s.sweepData;
    s = { ...s, sweepData: { ...sd, flip: true, rings: sd.rings.map((r) => r.map(([x, y]) => [-x, y]).reverse()) } };
  }
  if (faceTextOf(s)) return { ...s, z, x: -s.x, rotation: -(s.rotation || 0), zFlip: true };
  if (s.type === 'rect' || s.type === 'ellipse') return { ...s, z, x: -s.x, rotation: -(s.rotation || 0) };
  if (s.type === 'mesh') return { ...s, z, x: -s.x, rotation: -(s.rotation || 0), flip: true };
  const mirror = (r) => r.map(([x, y]) => [-x, y]).reverse();
  // Closed shapes keep their fill and line settings: mirror the outline, not what it prints.
  const region = mirrored.memo(`${geoKey(s)}|${s.x}|${s.y}|${s.rotation || 0}`, () => regionFromWorldPieces(
    (isClosed(s) ? outlinePieces(s) : shapePieces(s)).map((pc) => ({ outer: mirror(pc.outer), holes: pc.holes.map(mirror) })),
  ));
  return { ...s, ...region, type: 'region', z };
}

// How the design maps onto the print as shown in the 3D view: face-down turns it over around the
// Y axis, (x, y, z) -> (-x, y, total - z), which is its own inverse.
export function printFrame() {
  const heights = resolveHeights();
  const shown = appState.doc.shapes.filter(isShown);
  const total = Math.max(0, ...shown.map((s) => solidSpan({ ...s, z: heights.get(s.id) ?? 0 })[1]));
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
      // With a layer shown alone, what holds its shapes up may just be out of sight.
      const problems = appState.soloLayerId ? result.problems.filter((p) => !p.floating) : result.problems;
      setState({ preview: { status: 'ready', ...result.stats, problems } });
      onResult?.(result);
      log.info('preview built', result.stats, problems.length ? problems : '');
    } catch (err) {
      log.error('preview failed', err);
      setState({ preview: { ...appState.preview, status: 'error' } });
      onError?.(err);
    } finally {
      running = false;
      if (again) { again = false; run(); }
    }
  }

  // Wait for a pause in the edits: about as long as a build takes, so quick ones show at once.
  function schedule(delay = Math.min(250, Math.max(40, appState.preview.buildMs || 0))) {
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
