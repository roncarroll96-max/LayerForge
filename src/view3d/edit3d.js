// Editing in the 3D view: click to select, handles to move, rotate and scale (one tool at a time:
// Q select, W move, E rotate, R scale), drag a selected object to slide it and drop it onto
// whatever is under it, and "Drop on" (D) to rest the selection on top of an object you click.
// Measure (M) is in measure3d.js, Hole (H) in holes3d.js, Lay on face (F) in lay3d.js, Push/Pull (P) in pull3d.js.
//
// While a handle is dragged only an outline of the selection moves (the model rebuilds when you
// let go), so big designs stay smooth. Everything works in design coordinates; the 3D view may
// show the print turned over (face-down), which printFrame() maps.
import * as THREE from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { appState, setState, subscribe } from '../core/appState.js';
import {
  getShape, setKeyShape, setSelection, toggleInSelection, withGroups, selectedShapes, beginGesture, endGesture, deleteSelected, updateShapes, addShape,
} from '../core/document.js';
import { isShown, isLocked, layerById, setOwnThickness } from '../core/layers.js';
import {
  canShell, shellOf, shellLayers, canEdge, edgeOf, edgeSize, edgeClamped,
  canForm, formOf, canCut, isCutter, revolveOf, sweepOf, solidRings, solidBBox, solidHit,
  solidSpan, tiltOf, tiltData, tiltPoint, canTilt, fullTurn, formScale, canThread, gripOf, threadOf, faceTextOf,
} from '../core/geometry.js';
import { shapePieces, intersectPieces, piecesArea } from '../core/shapeOps.js';
import { moveShapes3d, dropShapesOn, spinShapes3d, tiltModels, tiltShapes3d, setTilt, scaleShapes3d, setLift } from '../core/transform3d.js';
import { printFrame, explodeOffsets } from '../cad/modelBuilder.js';
import { setStatus, setHint } from '../ui/shell.js';
import { centerOnPlate, selectionUnits } from '../core/shapeCommands.js';
import { align3d, canAlign, mirror3d } from '../core/arrange3d.js';
import { GRIP_KINDS, canGrip, gripFor, gripProblem, thinWall } from '../core/grips.js';
import { FINE, THREAD_STYLES, threadFor, threadProblem } from '../core/threads.js';
import { openThreaded } from '../ui/threadDialog.js';
import { openRepeat } from '../ui/repeatDialog.js';
import { isTyping } from '../view2d/canvas2d.js';
import { initMeasure } from './measure3d.js';
import { initLay } from './lay3d.js';
import { initPull } from './pull3d.js';
import { initText } from './text3d.js';
import { initHoles } from './holes3d.js';
import { createLogger } from '../core/log.js';
import { carried, hostFor, hostOf, putOn, withFollowers } from '../core/together.js';

const log = createLogger('edit3d');
const DEG = Math.PI / 180;
const ACCENT = 0xf28c28;
const fmt = (v) => String(Math.round(v * 100) / 100);

export const TOOLS_3D = {
  select: { key: 'Q', label: 'Select', hint: 'Click to select (a group comes along; click again for just that part, or Alt+click) · Shift adds · drag a selected object to slide it; let go over another object to rest on it · drag empty space to orbit' },
  move: { key: 'W', label: 'Move', hint: 'Drag an arrow to move along it, a square to slide in that plane; the blue arrow lifts above the layer · Shift snaps to 1 mm' },
  rotate: { key: 'E', label: 'Rotate', hint: 'Drag the blue ring to spin, the red and green rings to tilt · Shift snaps to 15°' },
  scale: { key: 'R', label: 'Scale', hint: 'Drag a handle to stretch width (red), depth (green) or thickness (blue); the centre box scales evenly · Shift snaps to 5%' },
  pull: { key: 'P', label: 'Push/Pull', hint: 'Drag a face in or out, or click it to type its size · Shift: whole mm · Esc leaves' },
  drop: { key: 'D', label: 'Drop on', hint: 'Click the object to rest the selection on (it keeps its place across the plate) · Esc cancels' },
  lay: { key: 'F', label: 'Lay on face', hint: 'Click the face that should lie on the build plate · Esc leaves' },
  hole: { key: 'H', label: 'Hole', hint: 'Choose a hole in the side panel, then click a face · Shift: whole mm · Esc leaves' },
  text: { key: 'T', label: 'Text', hint: 'Type the text in the side panel, then click a face · Shift: whole mm · Esc leaves' },
  measure: { key: 'M', label: 'Measure', hint: 'Point at an edge for its length · click two points for the distance · Esc leaves' },
};

export function initEdit3d(viewport, sidePanel) {
  const { scene, camera, dom, orbit, partsGroup, section } = viewport.internals;
  const raycaster = new THREE.Raycaster();

  // The selection outline lives inside a proxy object that the handles move, turn and stretch.
  const proxy = new THREE.Object3D();
  scene.add(proxy);
  const outlineMat = new THREE.LineBasicMaterial({ color: ACCENT, depthTest: false, transparent: true, opacity: 0.95 });
  let outline = null;

  const tc = new TransformControls(camera, dom);
  tc.setSize(0.85);
  const tcHelper = tc.getHelper();
  scene.add(tcHelper);
  tc.addEventListener('change', () => viewport.requestRender());
  tc.addEventListener('dragging-changed', (e) => { orbit.enabled = !e.value; });

  let frame = printFrame();
  let start = null; // handle drag: what the selection looked like when it began
  let body = null;  // dragging a selected object itself

  // ---------- picking ----------
  function rayFrom(e) {
    const r = dom.getBoundingClientRect();
    raycaster.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    return raycaster;
  }

  const onText = (hint, text, warn) => { setHint(hint); if (text) setStatus(text, warn); };
  const measure = initMeasure(viewport, { rayFrom, onText });
  const holes = initHoles(viewport, { rayFrom, frame: printFrame, onText });
  const text = initText(viewport, { rayFrom, frame: printFrame, onText, shapeAt: (hit) => shapeAt(hit), again: () => renderSidePanel() });
  const lay = initLay(viewport, {
    rayFrom, frame: printFrame, onText, shapeAt: (hit) => shapeAt(hit, { cutters: false }), done: () => setState({ tool3d: 'select' }),
  });
  const pull = initPull(viewport, { rayFrom, frame: printFrame, onText, again: () => refresh() });
  // The tools that click on the model without selecting or dragging it.
  const pointTool = () => ({ measure, hole: holes, lay, pull, text })[appState.tool3d];

  // The shape under the pointer: the hit on the model, mapped back to the design.
  function pickShape(e) {
    const h = section.firstHit(rayFrom(e), partsGroup.children);
    return h && shapeAt(h);
  }
  function shapeAt(h, { cutters = true } = {}) {
    frame = printFrame();
    const [x, y, z] = frame.map([h.point.x, h.point.y, h.point.z - h.object.position.z]);
    const camDist = camera.position.distanceTo(h.point);
    const tol = Math.max(0.05, camDist * 0.002);
    let best = null, bestScore = Infinity;
    const shapes = appState.doc.shapes;
    for (let i = 0; i < shapes.length; i++) {
      const s = shapes[i];
      if (!isShown(s) || isLocked(s) || (!cutters && isCutter(s))) continue;
      const [lo, hi] = solidSpan(s);
      const out = z < lo ? lo - z : z > hi ? z - hi : 0;
      if (out > tol + 0.05) continue;
      if (!solidHit(s, [x, y], tol)) continue;
      const score = out * 1000 - i * 1e-6; // inside its height band first, then higher in the stack
      if (score < bestScore) { best = s; bestScore = score; }
    }
    return best;
  }

  // ---------- outline and handles ----------
  function selectionInfo(shapes = selectedShapes()) {
    if (!shapes.length) return null;
    const b = solidBBox(shapes);
    if (!b) return null;
    const zMin = Math.min(...shapes.map((s) => solidSpan(s)[0]));
    const zMax = Math.max(...shapes.map((s) => solidSpan(s)[1]));
    return { b, zMin, zMax, cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2, cz: (zMin + zMax) / 2 };
  }

  function liftOf(shapes) {
    if (!appState.exploded.on) return 0;
    const lifts = explodeOffsets(appState.exploded.gap);
    return lifts.get(shapes[0]?.layerId) || 0;
  }

  // Puts the proxy where the handles should be (centre of the selection, turned to a single
  // shape's own angle for Scale) and rebuilds the outline in the proxy's own coordinates.
  function refresh() {
    if (start || body) return;
    if (outline) { proxy.remove(outline); outline.geometry.dispose(); outline = null; }
    proxy.position.set(0, 0, 0); proxy.quaternion.identity(); proxy.scale.set(1, 1, 1);
    const shapes = selectedShapes().filter(isShown);
    // No outline while measuring: it would hide the edges.
    const info = appState.mode === 'view3d' && appState.tool3d !== 'measure' ? selectionInfo(shapes) : null;
    if (!info) { tc.detach(); renderSidePanel(); viewport.requestRender(); return; }
    frame = printFrame();
    const lift = liftOf(shapes);
    const tool = appState.tool3d;
    const single = shapes.length === 1;
    // Scale stretches from the design's bottom (the thickness grows upward from the layer).
    const anchorZ = tool === 'scale' ? info.zMin : info.cz;
    const [px, py, pz] = frame.map([info.cx, info.cy, anchorZ]);
    proxy.position.set(px, py, pz + lift);
    if (tool === 'scale' && single) {
      // The handles follow the shape's own sides (tilted too), mirrored for face-down.
      let R = fullTurn(shapes[0]);
      if (frame.flip) R = R.map((row, r) => row.map((v, c) => v * (r === 1 ? 1 : -1) * (c === 1 ? 1 : -1)));
      const m4 = new THREE.Matrix4().set(R[0][0], R[0][1], R[0][2], 0, R[1][0], R[1][1], R[1][2], 0, R[2][0], R[2][1], R[2][2], 0, 0, 0, 0, 1);
      proxy.quaternion.setFromRotationMatrix(m4);
    }
    proxy.updateMatrixWorld(true);

    // Outline: each shape's outline at its bottom and top (or just a box for huge selections).
    const pts = [];
    const v = new THREE.Vector3();
    const push = (x, y, z) => {
      const [wx, wy, wz] = frame.map([x, y, z]);
      v.set(wx, wy, wz + lift);
      proxy.worldToLocal(v);
      pts.push(v.x, v.y, v.z);
    };
    const ringCount = shapes.reduce((n, s) => n + solidRings(s).reduce((m, r) => m + r.length, 0), 0);
    if (ringCount < 20000) {
      for (const s of shapes) {
        const td = tiltData(s);
        if (td) {
          // A tilted shape: its outline at the bottom and top, turned into place.
          const form = formOf(s);
          for (const ring of td.standing) {
            for (const u of [0, 1]) {
              const f = form ? formScale(form, u) : 1;
              if (f < 1e-4) continue;
              const z = s.z + u * s.thickness;
              const at = (p) => tiltPoint(td, [s.x + (p[0] - s.x) * f, s.y + (p[1] - s.y) * f, z]);
              for (let i = 0; i < ring.length; i++) {
                const a = at(ring[i]), c = at(ring[(i + 1) % ring.length]);
                push(...a); push(...c);
              }
            }
          }
          continue;
        }
        for (const ring of solidRings(s)) {
          for (const z of [s.z, s.z + s.thickness]) {
            for (let i = 0; i < ring.length; i++) {
              const a = ring[i], c = ring[(i + 1) % ring.length];
              push(a[0], a[1], z); push(c[0], c[1], z);
            }
          }
        }
      }
    }
    const { b, zMin, zMax } = info;
    const corners = [[b.minX, b.minY], [b.maxX, b.minY], [b.maxX, b.maxY], [b.minX, b.maxY]];
    for (let i = 0; i < 4; i++) {
      const a = corners[i], c = corners[(i + 1) % 4];
      for (const z of [zMin, zMax]) { push(a[0], a[1], z); push(c[0], c[1], z); }
      push(a[0], a[1], zMin); push(a[0], a[1], zMax);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    outline = new THREE.LineSegments(g, outlineMat);
    outline.renderOrder = 10;
    proxy.add(outline);

    // Handles for the current tool.
    if (tool === 'move' || tool === 'rotate' || tool === 'scale') {
      tc.setMode(tool === 'move' ? 'translate' : tool);
      tc.setSpace(tool === 'scale' && single ? 'local' : 'world');
      tc.showX = true;
      tc.showY = true;
      tc.showZ = true;
      tc.showE = false;
      tc.showXYZE = false;
      tc.attach(proxy);
    } else {
      tc.detach();
    }
    renderSidePanel();
    viewport.requestRender();
  }

  // ---------- handle drags ----------
  tc.addEventListener('mouseDown', () => {
    const shapes = selectedShapes().filter(isShown);
    const info = selectionInfo(shapes);
    if (!info) return;
    start = {
      ids: shapes.map((s) => s.id),
      info,
      pos: proxy.position.clone(),
      quat: proxy.quaternion.clone(),
      single: shapes.length === 1,
      axis: tc.axis,
    };
  });

  tc.addEventListener('objectChange', () => {
    if (!start) return;
    setHint(readout());
  });

  function readout() {
    const mode = tc.getMode();
    if (mode === 'translate') {
      const d = designDelta();
      return `Move: X ${fmt(d.dx)} · Y ${fmt(d.dy)} · lift ${fmt(d.dz)} mm`;
    }
    if (mode === 'rotate') {
      const e = new THREE.Euler().setFromQuaternion(start.quat.clone().invert().multiply(proxy.quaternion), 'XYZ');
      return `Rotate: ${['X', 'Y', 'Z'].map((k, i) => `${k} ${fmt([e.x, e.y, e.z][i] / DEG)}°`).join(' · ')}`;
    }
    const s = proxy.scale;
    return `Scale: width ${fmt(s.x * 100)}% · depth ${fmt(s.y * 100)}% · thickness ${fmt(s.z * 100)}%`;
  }

  function designDelta() {
    const d = proxy.position.clone().sub(start.pos);
    const k = frame.flip ? -1 : 1;
    return { dx: d.x * k, dy: d.y, dz: d.z * k };
  }

  tc.addEventListener('mouseUp', () => {
    if (!start) return;
    const s = start;
    const mode = tc.getMode();
    const { cx, cy, cz } = s.info;
    try {
      if (mode === 'translate') {
        const d = designDelta();
        if (Math.hypot(d.dx, d.dy, d.dz) > 1e-4) {
          moveShapes3d(s.ids, d);
          setStatus(`Moved ${s.ids.length} shape(s): X ${fmt(d.dx)}, Y ${fmt(d.dy)}, lift ${fmt(d.dz)} mm`);
        }
      } else if (mode === 'rotate') {
        const q = s.quat.clone().invert().multiply(proxy.quaternion);
        const m4 = new THREE.Matrix4().makeRotationFromQuaternion(q);
        const e = m4.elements; // column-major
        let m = [[e[0], e[4], e[8]], [e[1], e[5], e[9]], [e[2], e[6], e[10]]];
        if (frame.flip) m = m.map((row, r) => row.map((val, c) => val * (r === 1 ? 1 : -1) * (c === 1 ? 1 : -1)));
        const tilted = Math.abs(m[2][2] - 1) > 1e-6;
        if (!tilted) {
          const angle = Math.atan2(m[1][0], m[0][0]) / DEG;
          if (Math.abs(angle) > 1e-4) {
            spinShapes3d(s.ids, angle, [cx, cy]);
            setStatus(`Turned ${s.ids.length} shape(s) by ${fmt(angle)}°`);
          }
        } else {
          const pivot = s.ids.length > 1 ? [cx, cy, cz] : null;
          const n = tiltShapes3d(s.ids, m, pivot) + tiltModels(s.ids, m, pivot);
          setStatus(`Tilted ${n} shape(s) · the Tilt fields in the panel show the angles (Ctrl+Z to undo)`);
        }
      } else if (mode === 'scale') {
        const k = proxy.scale;
        const sx = Math.max(0.01, Math.abs(k.x)), sy = Math.max(0.01, Math.abs(k.y)), sz = Math.max(0.01, Math.abs(k.z));
        if (Math.abs(sx - 1) + Math.abs(sy - 1) + Math.abs(sz - 1) > 1e-4) {
          scaleShapes3d(s.ids, { sx, sy, sz, center: [cx, cy], single: s.single });
          setStatus(`Scaled ${s.ids.length} shape(s): width ${fmt(sx * 100)}%, depth ${fmt(sy * 100)}%, thickness ${fmt(sz * 100)}%`);
        }
      }
    } catch (err) {
      log.error('3D edit failed', err);
      setStatus(err.message || '3D edit failed', true);
    }
    start = null;
    setHint(TOOLS_3D[appState.tool3d].hint);
    refresh();
  });

  // Shift snaps.
  function applySnap(shift) {
    tc.setTranslationSnap(shift ? 1 : null);
    tc.setRotationSnap(shift ? 15 * DEG : null);
    tc.setScaleSnap(shift ? 0.05 : null);
  }
  window.addEventListener('keydown', (e) => { if (e.key === 'Shift') applySnap(true); });
  window.addEventListener('keyup', (e) => { if (e.key === 'Shift') applySnap(false); });
  window.addEventListener('blur', () => applySnap(false));

  // ---------- clicking, dragging a selected object, drop on ----------
  let down = null;
  let downWasSelected = false;
  dom.addEventListener('pointerdown', (e) => {
    if (appState.mode !== 'view3d' || e.button !== 0) return;
    if (tc.dragging || tc.axis) return; // the handles have it
    if (appState.tool3d === 'pull' && pull.grab(e)) {
      orbit.enabled = false;
      dom.setPointerCapture(e.pointerId);
    }
    if (pointTool()) { down = { x: e.clientX, y: e.clientY, shape: null, moved: false }; return; }
    const shape = pickShape(e);
    down = { x: e.clientX, y: e.clientY, shape, moved: false, wasSelected: !!shape && appState.selection.includes(shape.id) };
    // Alt+click goes straight to the one part, out of its group, so it can be dragged on its own.
    if (shape && e.altKey && appState.tool3d !== 'drop') {
      if (e.shiftKey || e.ctrlKey || e.metaKey) toggleInSelection(shape.id);
      else setSelection([shape.id]);
      if (appState.selection.includes(shape.id) && withGroups([shape.id]).length > 1) setStatus(`Selected just ${shape.name} (out of its group)`);
    }
    const selected = shape && appState.selection.includes(shape.id);
    if (selected && appState.tool3d !== 'drop' && !e.shiftKey) {
      // Dragging a selected object slides it across the plate (no orbiting).
      orbit.enabled = false;
      const shapes = selectedShapes().filter(isShown);
      const info = selectionInfo(shapes);
      const [, , pz] = printFrame().map([0, 0, frame.flip ? info.zMax : info.zMin]);
      const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -(pz + liftOf(shapes)));
      const p0 = rayFrom(e).ray.intersectPlane(plane, new THREE.Vector3());
      if (p0) body = { ids: shapes.map((s) => s.id), plane, p0, last: [0, 0], started: false };
      dom.setPointerCapture(e.pointerId);
    }
  });

  dom.addEventListener('pointermove', (e) => {
    if (appState.mode === 'view3d' && !e.buttons) pointTool()?.move(e);
    if (!down) return;
    if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) down.moved = true;
    if (pull.dragging() && down.moved) { pull.dragTo(e); return; }
    if (!body || !down.moved) return;
    const p = rayFrom(e).ray.intersectPlane(body.plane, new THREE.Vector3());
    if (!p) return;
    const k = frame.flip ? -1 : 1;
    let dx = (p.x - body.p0.x) * k, dy = p.y - body.p0.y;
    if (e.shiftKey) { dx = Math.round(dx); dy = Math.round(dy); }
    if (!body.started) { beginGesture(); body.started = true; }
    moveShapes3d(body.ids, { dx: dx - body.last[0], dy: dy - body.last[1] });
    body.last = [dx, dy];
    setHint(`Slide: X ${fmt(dx)} · Y ${fmt(dy)} mm · let go over another object to rest on it`);
  });

  function finishPointer(e) {
    if (!down) return;
    const d = down;
    down = null;
    orbit.enabled = true;
    if (pull.dragging()) { pull.drop(!d.moved); return; }
    if (body) {
      const b = body;
      body = null;
      if (b.started) {
        const landed = dropWhereItIs(b.ids);
        endGesture();
        setStatus(landed || `Moved ${b.ids.length} shape(s) X ${fmt(b.last[0])}, Y ${fmt(b.last[1])} mm`);
        setHint(TOOLS_3D[appState.tool3d].hint);
        refresh();
        return;
      }
    }
    if (d.moved || e.type === 'pointercancel') return; // that was an orbit
    if (pointTool()) { pointTool().click(e); return; }
    downWasSelected = d.wasSelected;
    clickAt(d.shape, e);
  }
  dom.addEventListener('pointerup', finishPointer);
  dom.addEventListener('pointercancel', finishPointer);

  function clickAt(shape, e) {
    if (appState.tool3d === 'drop') {
      if (!shape) return;
      dropOnto(shape);
      return;
    }
    if (!shape) { if (!e.shiftKey) setSelection([]); return; }
    setKeyShape(shape.id); // what "Line up" can go by
    if (e.altKey) return; // done on pointer down
    const unit = withGroups([shape.id]);
    if (e.shiftKey || e.ctrlKey || e.metaKey) { toggleInSelection(unit); return; }
    // First click picks the whole group; clicking a part of the group that is already selected
    // narrows it to just that part (as in the 2D view).
    const sel = appState.selection;
    const isUnit = sel.length === unit.length && unit.every((id) => sel.includes(id));
    if (isUnit && unit.length > 1 && downWasSelected) {
      setSelection([shape.id]);
      setStatus(`Selected just ${shape.name} (out of its group): drag or use the handles to change it on its own`);
    } else {
      setSelection(unit);
    }
  }

  // After a slide: rest on the highest other object under the selection's footprint, if any.
  function dropWhereItIs(ids) {
    if (ids.every((id) => { const s = getShape(id); return isCutter(s) || faceTextOf(s); })) return null; // they stay in what they are in
    const shapes = appState.doc.shapes.filter((s) => ids.includes(s.id));
    if (shapes.some((s) => layerById(s.layerId)?.inlay)) return null; // inlays stay sunk in their layer
    const target = highestUnder(shapes);
    if (!target) return null;
    const top = target.z + target.thickness;
    const bottom = Math.min(...shapes.map((s) => s.z));
    const L0 = shapes[0].layerId;
    if (Math.abs(top - bottom) < 1e-3 && shapes.every((s) => s.layerId === L0)) return null; // already resting there
    const L = dropShapesOn(ids, { layerId: target.layerId, top });
    return L ? `Resting on ${target.name} (layer ${L.name}, ${fmt(top)} mm up)` : null;
  }

  function highestUnder(shapes) {
    const ids = new Set(withFollowers(shapes).map((s) => s.id));
    const foot = shapes.flatMap((s) => shapePieces(s));
    const fb = solidBBox(shapes);
    if (!foot.length || !fb) return null;
    let best = null;
    for (const o of appState.doc.shapes) {
      if (ids.has(o.id) || !isShown(o)) continue;
      const ob = solidBBox([o]);
      if (!ob || ob.minX > fb.maxX || ob.maxX < fb.minX || ob.minY > fb.maxY || ob.maxY < fb.minY) continue;
      if (best && o.z + o.thickness <= best.z + best.thickness) continue;
      if (piecesArea(intersectPieces(foot, shapePieces(o))) > 0.01) best = o;
    }
    return best;
  }

  function dropOnto(target) {
    const ids = appState.selection.filter((id) => id !== target.id);
    if (!ids.length) { setStatus('Select what to drop first, then pick Drop on and click the object to rest it on', true); return; }
    if (ids.length !== appState.selection.length) setStatus('The object you clicked is part of the selection; it stays where it is');
    const top = target.z + target.thickness;
    const L = dropShapesOn(ids, { layerId: target.layerId, top });
    if (L) setStatus(`Resting on ${target.name} (layer ${L.name}, ${fmt(top)} mm up)`);
    setState({ tool3d: 'move' });
  }

  // ---------- 3D side panel: what's selected ----------
  function renderSidePanel() {
    if (!sidePanel) return;
    if (appState.tool3d === 'text' && text.typing()) return; // the field being typed in stays
    const shapes = selectedShapes();
    sidePanel.replaceChildren();
    if (appState.tool3d === 'text') { text.render(sidePanel, { sectionHead, note, pickRow, numRow }); return; }
    if (appState.tool3d === 'hole') { holes.render(sidePanel, { sectionHead, note, pickRow, numRow, again: renderSidePanel }); return; }
    if (appState.tool3d === 'pull') { pull.render(sidePanel, { sectionHead, note, numRow }); return; }
    if (!shapes.length) {
      const p = document.createElement('p');
      p.className = 'hint small';
      p.textContent = appState.tool3d === 'measure'
        ? 'Point at an edge to see its length, or a hole to see its diameter. Click two points to measure between them: corners and edges catch, two holes measure center to center, and two parallel edges straight across.'
        : 'Click an object to select it.';
      sidePanel.appendChild(p);
      return;
    }
    const head = document.createElement('div');
    head.className = 'sel3d-title';
    head.textContent = shapes.length === 1 ? shapes[0].name : `${shapes.length} shapes`;
    const layers = [...new Set(shapes.map((s) => layerById(s.layerId)?.name || '?'))];
    const zMin = Math.min(...shapes.map((s) => solidSpan(s)[0])), zMax = Math.max(...shapes.map((s) => solidSpan(s)[1]));
    const info = document.createElement('p');
    info.className = 'hint small';
    info.textContent = `${layers.length === 1 ? `Layer ${layers[0]}` : `${layers.length} layers`} · from ${fmt(zMin)} to ${fmt(zMax)} mm`;
    const ids = shapes.map((s) => s.id);
    // A number field; empty with "mixed" when the selected shapes differ.
    const numberRow = (name, values, title, onSet, { step = '0.1', min } = {}) => {
      const label = document.createElement('label');
      label.className = 'field';
      label.title = title;
      const span = document.createElement('span');
      span.textContent = name;
      const input = document.createElement('input');
      input.type = 'number';
      input.step = step;
      if (min !== undefined) input.min = String(min);
      const same = values.every((v) => v === values[0]);
      input.value = same ? fmt(values[0]) : '';
      if (!same) input.placeholder = 'mixed';
      input.addEventListener('change', () => { if (input.value !== '') onSet(Number(input.value)); });
      input.addEventListener('keydown', (e) => e.stopPropagation()); // W/E/R etc. are typing here
      const unit = document.createElement('span');
      unit.className = 'unit';
      unit.textContent = 'mm';
      label.append(span, input, unit);
      return label;
    };
    const thick = numberRow('Thickness', shapes.map((s) => s.thickness),
      'Typing a thickness gives the shape its own, instead of its layer\'s',
      (v) => { if (v > 0) setOwnThickness(ids, v); else setStatus('The thickness must be more than 0 mm', true); },
      { min: 0.05 });
    const own = shapes.filter((s) => s.ownThickness);
    const ownNote = document.createElement('p');
    ownNote.className = 'hint small';
    ownNote.textContent = !own.length ? 'Thickness from its layer'
      : own.length === shapes.length ? (shapes.length === 1 ? 'Has its own thickness' : 'All have their own thickness')
        : `${own.length} of ${shapes.length} have their own thickness`;
    const useLayer = document.createElement('button');
    useLayer.type = 'button';
    useLayer.className = 'action-btn';
    useLayer.textContent = 'Use the layer\'s thickness';
    useLayer.title = 'Follow the layer\'s thickness again';
    useLayer.addEventListener('click', () => setOwnThickness(own.map((s) => s.id), null));
    const label = numberRow('Lift', shapes.map((s) => s.lift || 0),
      'How far above its layer\'s base it starts (0 = resting on the layer)', (v) => setLift(ids, v));
    const rest = document.createElement('button');
    rest.type = 'button';
    rest.className = 'action-btn';
    rest.textContent = 'Rest on its layer';
    rest.title = 'Lift 0: sit on the layer\'s base again';
    rest.disabled = shapes.every((s) => !s.lift);
    rest.addEventListener('click', () => setLift(ids, 0));
    sidePanel.append(head, info, thick, ownNote);
    if (own.length) sidePanel.append(useLayer);
    const center = document.createElement('button');
    center.type = 'button';
    center.className = 'action-btn';
    center.textContent = 'Center on plate';
    center.title = 'Move the whole selection to the middle of the build plate; the items keep their spacing (Shift+Home)';
    center.addEventListener('click', () => setStatus(centerOnPlate()));
    const repeat = document.createElement('button');
    repeat.type = 'button';
    repeat.className = 'action-btn';
    repeat.textContent = 'Repeat…';
    repeat.title = 'Evenly spaced copies in a row, a grid or a circle';
    repeat.addEventListener('click', openRepeat);
    sidePanel.append(label, rest, center, repeat);
    renderOn(shapes);
    renderArrange();
    if (shapes.length === 1 && faceTextOf(shapes[0]) && shapes[0].type === 'text') {
      const edit = Object.assign(document.createElement('button'), { type: 'button', className: 'action-btn', textContent: 'Edit text (T)…', title: 'Change the words, size, depth or angle, or click another place for it' });
      edit.addEventListener('click', () => setTool('text'));
      sidePanel.append(edit);
    }
    renderTilt(shapes);
    // A thread takes the place of these.
    if (!shapes.some((s) => threadOf(s) || faceTextOf(s))) { renderForm(shapes); renderShell(shapes); renderEdges(shapes); }
    renderGrip(shapes);
    renderThread(shapes);
    renderCutter(shapes);
  }

  // Small helpers for the sections below.
  const sectionHead = (text) => sidePanel.appendChild(Object.assign(document.createElement('div'), { className: 'sel3d-section', textContent: text }));
  const note = (text, warn = false) => sidePanel.appendChild(Object.assign(document.createElement('p'), { className: `hint small${warn ? ' warn-text' : ''}`, textContent: text }));
  const who = (shapes) => (shapes.length === 1 ? shapes[0].name : `${shapes.length} shapes`);
  function pickRow(name, title, labels, value, onSet) {
    const label = document.createElement('label');
    label.className = 'field';
    label.title = title;
    const sel = document.createElement('select');
    sel.className = 'palette-select';
    for (const [v, t] of Object.entries(labels)) sel.add(new Option(t, v));
    sel.value = value;
    sel.addEventListener('change', () => onSet(sel.value));
    sel.addEventListener('keydown', (e) => e.stopPropagation());
    label.append(Object.assign(document.createElement('span'), { textContent: name }), sel);
    return label;
  }
  function numRow(name, title, value, unit, onSet, { step = '1', min = '0' } = {}) {
    const label = document.createElement('label');
    label.className = 'field';
    label.title = title;
    const input = Object.assign(document.createElement('input'), { type: 'number', step, min });
    input.value = value === '' ? '' : fmt(value);
    if (value === '') input.placeholder = 'mixed';
    input.addEventListener('change', () => { if (input.value !== '') onSet(Number(input.value)); });
    input.addEventListener('keydown', (e) => e.stopPropagation());
    label.append(Object.assign(document.createElement('span'), { textContent: name }), input, Object.assign(document.createElement('span'), { className: 'unit', textContent: unit }));
    return label;
  }

  // ---------- what goes along with what ----------
  function renderOn(shapes) {
    const ids = shapes.map((s) => s.id), hosts = [...new Set(shapes.map((s) => hostOf(s)))];
    const button = (textContent, title, run) => {
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'action-btn', textContent, title });
      b.addEventListener('click', run);
      sidePanel.append(b);
    };
    const load = carried(ids);
    if (load) note(`With ${load} on ${shapes.length > 1 ? 'them' : 'it'}, which ${/^1 \w+$/.test(load) ? 'goes' : 'go'} along.`);
    if (hosts.length === 1 && hosts[0]) {
      note(`On ${hosts[0].name}: goes along when that is moved, turned or resized.`);
      button(`Let go of ${hosts[0].name}`, 'It stays where it is from now on', () => { putOn(ids, null); setStatus(`${who(shapes)}: no longer on ${hosts[0].name}`); });
    }
    const host = hostFor(shapes);
    if (host) button(`Keep on ${host.name}`, 'From now on it goes along when that is moved, turned or resized', () => { putOn(ids, host); setStatus(`${who(shapes)}: now on ${host.name}`); });
  }

  // ---------- line up and mirror ----------
  // Named by what is on screen: face-down shows the design turned over, left and right swapped.
  let mirrorWhere = 'own';
  function renderArrange() {
    const units = selectionUnits().length;
    const flip = printFrame().flip;
    const buttons = (list) => {
      const grid = Object.assign(document.createElement('div'), { className: 'btn-grid' });
      grid.style.gridTemplateColumns = 'repeat(3, 1fr)';
      for (const { text, title, off, run } of list) {
        const b = Object.assign(document.createElement('button'), { type: 'button', className: 'mini-btn', textContent: text, title, disabled: !!off });
        b.addEventListener('click', () => setStatus(run()));
        grid.append(b);
      }
      sidePanel.append(grid);
    };
    sectionHead('Line up');
    const to = units > 1 ? appState.alignTo : 'plate';
    if (units > 1) {
      sidePanel.append(pickRow('To', 'What the objects line up to', { selection: 'Each other', key: 'The one clicked last (stays put)', plate: 'The build plate' }, to, (v) => { setState({ alignTo: v }); renderSidePanel(); }));
    } else note('To the build plate. Select two or more to line them up with each other, heights too.');
    const rows = [
      ['x', [['min', 'Left', 'left sides'], ['mid', 'Center', 'middles, left to right'], ['max', 'Right', 'right sides']]],
      ['y', [['min', 'Front', 'front sides'], ['mid', 'Middle', 'middles, front to back'], ['max', 'Back', 'back sides']]],
    ];
    if (units > 1) rows.push(['z', [['min', 'Bottoms', 'bottoms'], ['mid', 'Mid-height', 'middles, up and down'], ['max', 'Tops', 'tops']]]);
    for (const [axis, edges] of rows) {
      buttons(edges.map(([edge, text, what]) => {
        const real = flip && axis !== 'y' ? { min: 'max', mid: 'mid', max: 'min' }[edge] : edge;
        return { text, title: `Line up the ${what}`, off: !canAlign(axis, real, units, to), run: () => align3d(axis, real, to) };
      }));
    }
    sectionHead('Mirror');
    sidePanel.append(pickRow('Put it', 'Where the mirror image goes', { own: 'In place', plate: 'To the other side of the plate', copy: 'Copy to the other side of the plate' }, mirrorWhere, (v) => { mirrorWhere = v; }));
    buttons([['x', 'Left–right', 'Swap left and right'], ['y', 'Front–back', 'Swap front and back'], ['z', 'Upside down', 'Swap top and bottom (always in place)']]
      .map(([axis, text, title]) => ({ text, title, run: () => mirror3d(axis, mirrorWhere) })));
  }

  // ---------- tilt ----------
  // Turned about the shape's own X and Y axes (geometry.js: shape.tilt). Typed here, or with the
  // red and green rotate rings.
  function renderTilt(shapes) {
    sectionHead('Tilt');
    const flat = shapes.filter(canTilt);
    if (!flat.length) return note('Imported models tilt with the red and green rotate rings (E); the turn becomes part of the model.');
    const ids = flat.map((s) => s.id);
    const vals = (k) => flat.map((s) => Math.round((tiltOf(s)?.[k] || 0) * 100) / 100);
    const same = (v) => (v.every((x) => x === v[0]) ? v[0] : '');
    for (const [k, name, title] of [
      ['x', 'Around X', 'Tip it forward or back, around its own X axis (degrees)'],
      ['y', 'Around Y', 'Tip it left or right, around its own Y axis (degrees)'],
    ]) {
      sidePanel.appendChild(numRow(name, title, same(vals(k)), '°', (v) => setTilt(ids, { [k]: v }), { step: '15', min: '-360' }));
    }
    const tilted = flat.filter(tiltOf);
    if (!tilted.length) return;
    note('Tilted shapes rest their lowest point on their layer. They are made as exact solids and cut in 3D by any cutter they meet; they show from above in the 2D view.');
    const up = document.createElement('button');
    up.type = 'button';
    up.className = 'action-btn';
    up.textContent = 'Stand upright';
    up.title = 'Take the tilt off (its spin stays)';
    up.addEventListener('click', () => {
      setTilt(tilted.map((s) => s.id), { x: 0, y: 0 });
      setStatus(`${who(tilted)}: upright again`);
    });
    sidePanel.appendChild(up);
  }

  // ---------- form: cone, pyramid, sphere, dome ----------
  // How the outline changes as it rises (see geometry.js: shape.form). Applies at once.
  const FORM_LABELS = { none: 'Straight (flat top)', taper: 'Taper (cone, pyramid)', sphere: 'Sphere (round both ways)', dome: 'Dome (round top)' };
  function renderForm(shapes) {
    sectionHead('Form');
    if (shapes.every(isRound)) return renderRound(shapes);
    if (shapes.some((s) => revolveOf(s) || sweepOf(s))) return note('Revolved and swept shapes take their form from their profile (Revolve / Sweep tab).');
    if (!shapes.every(canForm)) return note(shapes.some((s) => s.type === 'mesh') ? 'Imported models keep their own form.' : 'Open lines can\'t take a form: close them first.');
    const ids = shapes.map((s) => s.id);
    const kinds = [...new Set(shapes.map((s) => formOf(s)?.kind || 'none'))];
    const kind = kinds.length === 1 ? kinds[0] : '';
    const labels = kind ? FORM_LABELS : { '': 'Mixed', ...FORM_LABELS };
    sidePanel.appendChild(pickRow('Form', 'How the outline changes as it rises: a taper shrinks (or grows) it evenly to the top', labels, kind, (v) => {
      if (!v) return;
      updateShapes(ids, (s) => {
        if (v === 'none') delete s.form;
        else s.form = { kind: v, top: v === 'taper' ? (s.form?.kind === 'taper' ? s.form.top : 0) : undefined };
        if (v !== 'none') delete s.edge;
      });
      setStatus(v === 'none' ? `${who(shapes)}: straight sides again` : `${who(shapes)}: ${FORM_LABELS[v].split(' (')[0].toLowerCase()} (Ctrl+Z to undo)`);
    }));
    if (kind === 'taper') {
      const tops = shapes.map((s) => Math.round((s.form.top ?? 0) * 100));
      sidePanel.appendChild(numRow('Top', 'Size at the top, as a share of the bottom: 0 % is a point, 100 % straight, more than 100 % widens upward', tops.every((v) => v === tops[0]) ? tops[0] : '', '%',
        (v) => { if (v >= 0 && v <= 1000) updateShapes(ids, (s) => { s.form = { ...s.form, top: v / 100 }; }); else setStatus('The top size must be 0 to 1000 %', true); },
        { step: '5', min: '0' }));
    }
    if (kind === 'sphere' && shapes.some((s) => Math.abs(s.thickness - Math.min(s.width, s.height)) > 0.01)) {
      const fix = document.createElement('button');
      fix.type = 'button';
      fix.className = 'action-btn';
      fix.textContent = 'Make it round';
      fix.title = 'Set the thickness to the width, so it is a ball rather than a squashed one';
      fix.addEventListener('click', () => {
        for (const s of shapes) setOwnThickness([s.id], Math.min(s.width, s.height));
      });
      note('It is squashed: its thickness differs from its width.');
      sidePanel.appendChild(fix);
    }
  }

  // Tubes and rings: a bar run around a circle. Their sizes as you would measure them.
  const isRound = (s) => s.type === 'ellipse' && !!sweepOf(s) && Math.abs(s.width - s.height) < 1e-3;
  function renderRound(shapes) {
    const ids = shapes.map((s) => s.id);
    const same = (of) => { const v = shapes.map((s) => Math.round(of(s) * 1000) / 1000); return v.every((x) => x === v[0]) ? v[0] : ''; };
    // The bar must leave a hole in the middle.
    const resize = (outside, wall) => {
      if (shapes.some((s) => !(wall(s) > 0) || outside(s) <= wall(s) * 2)) { setStatus('The wall must be more than 0 mm and leave a hole in the middle', true); renderSidePanel(); return; }
      updateShapes(ids, (s) => {
        const o = outside(s), w = wall(s);
        // A round bar stays round.
        if (s.sweep.profile === 'round' && Math.abs(s.thickness - s.sweep.width) < 1e-3) s.ownThickness = w;
        s.sweep = { ...s.sweep, width: w };
        s.width = s.height = o - w;
      });
    };
    const outer = (s) => s.width + s.sweep.width, bar = (s) => s.sweep.width;
    sidePanel.append(
      numRow('Outside Ø', 'How wide it is, edge to edge', same(outer), 'mm', (v) => resize(() => v, bar)),
      numRow('Wall width', 'How thick the wall or bar is; the outside stays the same', same(bar), 'mm', (v) => resize(outer, () => v), { step: '0.2' }),
    );
    const inside = same((s) => s.width - s.sweep.width);
    note(`${inside === '' ? '' : `Inside Ø ${fmt(inside)} mm. `}More bar shapes are in the Revolve / Sweep tab.`);
  }

  // ---------- grip ----------
  function renderGrip(shapes) {
    if (!shapes.every(canGrip)) return;
    sectionHead('Grip');
    const ids = shapes.map((s) => s.id), across = (s) => Math.min(s.width, s.height);
    const same = (of) => { const v = shapes.map(of); return v.every((x) => x === v[0]) ? v[0] : ''; };
    const kind = same((s) => gripOf(s)?.kind || 'none');
    sidePanel.append(pickRow('Grip', 'Ridges or dents all around, so it is easy to turn', { ...(kind ? {} : { '': 'Mixed' }), none: 'None (smooth)', ...GRIP_KINDS }, kind, (v) => {
      if (!v) return;
      const problem = v !== 'none' && shapes.map((s) => gripProblem(gripFor(v, across(s)), across(s))).find(Boolean);
      if (problem) { setStatus(problem, true); renderSidePanel(); return; }
      updateShapes(ids, (s) => { if (v === 'none') delete s.params.grip; else s.params.grip = gripFor(v, across(s)); });
      setStatus(`${who(shapes)}: ${v === 'none' ? 'smooth again' : 'with a grip'} (Ctrl+Z to undo)`);
    }));
    if (!kind || kind === 'none') return;
    const set = (patch) => {
      const problem = shapes.map((s) => gripProblem({ ...s.params.grip, ...patch }, across(s))).find(Boolean);
      if (problem) { setStatus(problem, true); renderSidePanel(); } else updateShapes(ids, (s) => { s.params.grip = { ...s.params.grip, ...patch }; });
    };
    sidePanel.append(
      numRow('How many', 'All the way around', same((s) => s.params.grip.count), '', (v) => set({ count: Math.round(v) }), { min: '3' }),
      numRow('Depth', 'How far they go in; the width stays the outside', same((s) => s.params.grip.depth), 'mm', (v) => set({ depth: v }), { step: '0.1' }),
    );
    const problem = shapes.map((s) => gripProblem(s.params.grip, across(s))).find(Boolean), thin = shapes.map(thinWall).filter((v) => v !== null);
    if (problem) note(problem, true);
    if (thin.length) note(Math.min(...thin) > 0 ? `The grip leaves only ${fmt(Math.min(...thin))} mm around the hole in it: make it wider, or the grip less deep.` : 'The grip cuts into the hole in it: make it wider, or the grip less deep.', true);
  }

  // ---------- thread ----------
  function renderThread(shapes) {
    if (!shapes.every(canThread)) return;
    sectionHead('Thread');
    const ids = shapes.map((s) => s.id);
    const same = (of) => { const v = shapes.map(of); return v.every((x) => x === v[0]) ? v[0] : ''; };
    const style = same((s) => threadOf(s)?.style || 'none');
    const labels = { ...(style ? {} : { '': 'Mixed' }), none: 'None', ...THREAD_STYLES };
    sidePanel.append(pickRow('Thread', 'Winds a screw thread around it. On a cutter it makes a threaded hole', labels, style, (v) => {
      if (!v) return;
      const problem = v !== 'none' && shapes.map((s) => threadProblem(threadFor(v, s.width), s.width, s.thickness)).find(Boolean);
      if (problem) { setStatus(problem, true); renderSidePanel(); return; }
      updateShapes(ids, (s) => {
        if (v === 'none') { delete s.thread; return; }
        s.thread = threadFor(v, s.width, s.thread ? { lead: s.thread.lead } : {});
        delete s.form; delete s.shell; delete s.edge;
      });
      setStatus(v === 'none' ? `${who(shapes)}: smooth again` : `${who(shapes)}: threaded (Ctrl+Z to undo)`);
    }));
    if (!style || style === 'none') return;
    const set = (patch) => {
      const problem = shapes.map((s) => threadProblem({ ...s.thread, ...patch }, s.width, s.thickness)).find(Boolean);
      if (problem) { setStatus(problem, true); renderSidePanel(); } else updateShapes(ids, (s) => { s.thread = { ...s.thread, ...patch }; });
    };
    sidePanel.append(numRow('Pitch', 'From one turn to the next. Both parts must have the same', same((s) => s.thread.pitch), 'mm', (v) => set({ pitch: v }), { step: '0.25' }));
    if (shapes.every(isCutter)) sidePanel.append(numRow('Extra room', 'How much wider the hole is than the bolt, on every side. More if it turns too stiffly, less if it wobbles', same((s) => s.thread.room), 'mm', (v) => set({ room: v }), { step: '0.05' }));
    const problem = shapes.map((s) => threadProblem(s.thread, s.width, s.thickness)).find(Boolean);
    if (problem) note(problem, true);
    else if (shapes.some((s) => s.thread.pitch < FINE)) note('A thread this fine seldom prints well.', true);
    else note('Its width is the outside of the thread. Print it standing up.');
  }

  // ---------- cutter ----------
  // A cutter prints nothing and takes its volume out of whatever it overlaps (geometry.js: shape.cut).
  function renderCutter(shapes) {
    sectionHead('Cutter');
    if (!shapes.every(canCut)) return note(shapes.some((s) => s.type === 'mesh') ? 'Imported models can\'t be cutters.' : 'Open lines can\'t be cutters: close them first.');
    const ids = shapes.map((s) => s.id);
    const cutters = shapes.filter(isCutter);
    const all = cutters.length === shapes.length;
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: all });
    box.indeterminate = !!cutters.length && !all;
    box.addEventListener('change', () => {
      updateShapes(ids, (s) => { if (box.checked) s.cut = true; else delete s.cut; });
      setStatus(box.checked ? `${who(shapes)}: now a cutter, it removes what it overlaps (Ctrl+Z to undo)` : `${who(shapes)}: prints again`);
    });
    const label = document.createElement('label');
    label.className = 'mini-check';
    label.title = 'A cutter prints nothing: it removes its own volume from every object it overlaps, whatever the color';
    label.append(box, document.createTextNode(' Cut it out of what it overlaps'));
    sidePanel.appendChild(label);
    if (!cutters.length) return;
    const lo = Math.min(...cutters.map((s) => s.z)), hi = Math.max(...cutters.map((s) => s.z + s.thickness));
    note(`Cuts from ${fmt(lo)} to ${fmt(hi)} mm. Use Lift and Thickness to set how deep; a cone (Form: Taper) makes a countersink.`);
    const down = document.createElement('button');
    down.type = 'button';
    down.className = 'action-btn';
    down.textContent = 'Cut down to the plate';
    down.title = 'Keep its top where it is and reach down to the build plate, so it cuts through everything below';
    down.disabled = lo <= 1e-6;
    down.addEventListener('click', () => {
      updateShapes(cutters.map((s) => s.id), (s) => {
        const top = s.z + s.thickness;
        s.lift = (s.lift || 0) - s.z;
        s.ownThickness = top;
      });
      setStatus(`${who(cutters)}: cuts down to the plate`);
    });
    sidePanel.appendChild(down);
  }

  // ---------- edges: fillet / chamfer ----------
  // Round or bevel where the outline meets the top and/or bottom face (see geometry.js:
  // shape.edge). Once applied, changing the settings updates it straight away, like Shell.
  const edgeDraft = { kind: 'fillet', size: 1, where: 'top' };
  const KIND_LABELS = { fillet: 'Fillet (rounded)', chamfer: 'Chamfer (bevelled)' };
  const WHERE_LABELS = { top: 'Top', bottom: 'Bottom', both: 'Top and bottom' };

  function renderEdges(shapes) {
    const head = document.createElement('div');
    head.className = 'sel3d-section';
    head.textContent = 'Edges';
    sidePanel.appendChild(head);
    if (shapes.some((s) => formOf(s) || revolveOf(s) || sweepOf(s))) {
      sidePanel.appendChild(Object.assign(document.createElement('p'), {
        className: 'hint small', textContent: 'Cones, spheres, revolved and swept shapes have no straight edges to round.',
      }));
      return;
    }
    if (!shapes.every(canEdge)) {
      sidePanel.appendChild(Object.assign(document.createElement('p'), {
        className: 'hint small',
        textContent: shapes.some((s) => s.type === 'mesh') ? 'Imported models can\'t be filleted.' : 'Open lines can\'t be filleted: close them first.',
      }));
      return;
    }
    const ids = shapes.map((s) => s.id);
    const edged = shapes.filter(edgeOf);
    const all = edged.length === shapes.length;
    const cur = all ? edged[0].edge : edgeDraft;
    const set = (patch) => {
      Object.assign(edgeDraft, patch);
      if (all) updateShapes(ids, (s) => { s.edge = { ...s.edge, ...patch }; });
      else renderSidePanel();
    };
    const selectRow = (name, title, labels, value, onSet) => {
      const label = document.createElement('label');
      label.className = 'field';
      label.title = title;
      const sel = document.createElement('select');
      sel.className = 'palette-select';
      for (const [v, t] of Object.entries(labels)) sel.add(new Option(t, v));
      sel.value = value;
      sel.addEventListener('change', () => onSet(sel.value));
      sel.addEventListener('keydown', (e) => e.stopPropagation());
      label.append(Object.assign(document.createElement('span'), { textContent: name }), sel);
      return label;
    };

    const kindRow = selectRow('Type', 'Fillet rounds the edge; chamfer cuts it at 45°', KIND_LABELS, cur.kind, (v) => set({ kind: v }));
    const sizeLabel = document.createElement('label');
    sizeLabel.className = 'field';
    sizeLabel.title = 'The fillet\'s radius, or how far the chamfer cuts in';
    const input = document.createElement('input');
    input.type = 'number';
    input.step = '0.1';
    input.min = '0.1';
    const sameSize = edged.every((s) => s.edge.size === cur.size);
    input.value = all && !sameSize ? '' : fmt(cur.size);
    if (all && !sameSize) input.placeholder = 'mixed';
    input.addEventListener('change', () => {
      const v = Number(input.value);
      if (v > 0) set({ size: v }); else setStatus('The size must be more than 0 mm', true);
    });
    input.addEventListener('keydown', (e) => e.stopPropagation());
    sizeLabel.append(Object.assign(document.createElement('span'), { textContent: 'Size' }), input, Object.assign(document.createElement('span'), { className: 'unit', textContent: 'mm' }));
    const whereRow = selectRow('Where', 'Which outline edges, as the object is designed (face-down printing turns it over)', WHERE_LABELS, cur.where, (v) => set({ where: v }));
    sidePanel.append(kindRow, sizeLabel, whereRow);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = all ? 'action-btn' : 'action-btn primary';
    const verb = edgeDraft.kind === 'chamfer' ? 'Chamfer' : 'Fillet';
    btn.textContent = all ? 'Sharp edges' : edged.length ? `${verb} all` : verb;
    btn.title = all ? 'Take the fillet or chamfer off' : 'Round or bevel the edges with these settings';
    btn.addEventListener('click', () => {
      const who = shapes.length === 1 ? shapes[0].name : `${shapes.length} shapes`;
      if (all) {
        updateShapes(ids, (s) => { delete s.edge; });
        setStatus(`${who}: sharp edges again`);
      } else {
        const v = Number(input.value) > 0 ? Number(input.value) : edgeDraft.size;
        edgeDraft.size = v;
        const edge = { ...edgeDraft };
        updateShapes(ids, (s) => { s.edge = { ...edge }; });
        setStatus(`${who}: ${edge.kind} ${fmt(v)} mm on the ${WHERE_LABELS[edge.where].toLowerCase()} edges (Ctrl+Z to undo)`);
      }
    });
    sidePanel.appendChild(btn);

    // Thinner than the size allows: say what it is limited to.
    const draft = all ? cur : edgeDraft;
    const limited = shapes.filter((s) => edgeClamped(draft, s.thickness));
    if (limited.length) {
      const max = Math.min(...limited.map((s) => edgeSize(draft, s.thickness)));
      sidePanel.appendChild(Object.assign(document.createElement('p'), {
        className: 'hint small warn-text',
        textContent: `${limited.length === shapes.length ? 'It is' : `${limited.length} of these are`} too thin for ${fmt(draft.size)} mm${draft.where === 'both' ? ' on both faces' : ''}, so the edge stops at ${fmt(max)} mm.`,
      }));
    }
  }

  // ---------- shell ----------
  // Pick a wall thickness and the face to leave open, then Shell hollows the selection out (see
  // geometry.js: shape.shell). Once shelled, changing the settings updates it straight away.
  const shellDraft = { wall: 1.2, open: 'top' };
  const OPEN_LABELS = { top: 'Top (open box)', bottom: 'Bottom (open underneath)', none: 'None (closed, hollow inside)' };

  function renderShell(shapes) {
    const head = document.createElement('div');
    head.className = 'sel3d-section';
    head.textContent = 'Shell';
    sidePanel.appendChild(head);
    if (!shapes.every(canShell)) {
      sidePanel.appendChild(Object.assign(document.createElement('p'), {
        className: 'hint small',
        textContent: shapes.some((s) => s.type === 'mesh') ? 'Imported models can\'t be shelled.' : 'Open lines can\'t be shelled: close them first.',
      }));
      return;
    }
    const ids = shapes.map((s) => s.id);
    const shelled = shapes.filter(shellOf);
    const all = shelled.length === shapes.length;
    const cur = all ? shelled[0].shell : shellDraft;
    // Shelled: edits apply at once (one undo step each). Not yet: they set up the Shell button.
    const set = (patch) => {
      Object.assign(shellDraft, patch);
      if (all) updateShapes(ids, (s) => { s.shell = { ...s.shell, ...patch }; });
      else renderSidePanel();
    };

    const label = document.createElement('label');
    label.className = 'field';
    label.title = 'How thick the walls, floor and ceiling are';
    const input = document.createElement('input');
    input.type = 'number';
    input.step = '0.1';
    input.min = '0.1';
    const sameWall = shelled.every((s) => s.shell.wall === cur.wall);
    input.value = all && !sameWall ? '' : fmt(cur.wall);
    if (all && !sameWall) input.placeholder = 'mixed';
    input.addEventListener('change', () => {
      const v = Number(input.value);
      if (v > 0) set({ wall: v }); else setStatus('The wall must be more than 0 mm', true);
    });
    input.addEventListener('keydown', (e) => e.stopPropagation());
    label.append(Object.assign(document.createElement('span'), { textContent: 'Wall' }), input, Object.assign(document.createElement('span'), { className: 'unit', textContent: 'mm' }));

    const openLabel = document.createElement('label');
    openLabel.className = 'field';
    openLabel.title = 'The face left off, as the object is designed (face-down printing turns it over)';
    const sel = document.createElement('select');
    sel.className = 'palette-select';
    for (const [v, t] of Object.entries(OPEN_LABELS)) sel.add(new Option(t, v));
    sel.value = cur.open;
    sel.addEventListener('change', () => set({ open: sel.value }));
    sel.addEventListener('keydown', (e) => e.stopPropagation());
    openLabel.append(Object.assign(document.createElement('span'), { textContent: 'Open' }), sel);
    sidePanel.append(label, openLabel);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = all ? 'action-btn' : 'action-btn primary';
    btn.textContent = all ? 'Remove shell' : shelled.length ? 'Shell all' : 'Shell';
    btn.title = all ? 'Make it solid again' : 'Hollow it out with these settings';
    btn.addEventListener('click', () => {
      if (all) {
        updateShapes(ids, (s) => { delete s.shell; });
        setStatus(`${shapes.length === 1 ? shapes[0].name : `${shapes.length} shapes`}: solid again`);
      } else {
        const w = Number(input.value) > 0 ? Number(input.value) : shellDraft.wall;
        shellDraft.wall = w;
        updateShapes(ids, (s) => { s.shell = { wall: w, open: shellDraft.open }; });
        setStatus(`Shelled ${shapes.length === 1 ? shapes[0].name : `${shapes.length} shapes`}: ${fmt(w)} mm walls, ${shellDraft.open === 'none' ? 'closed' : `open at the ${shellDraft.open}`} (Ctrl+Z to undo)`);
      }
    });
    sidePanel.appendChild(btn);

    // Shapes too thin for the walls stay solid: say so.
    const wall = all ? cur.wall : shellDraft.wall;
    const open = all ? cur.open : shellDraft.open;
    const solid = shapes.filter((s) => !shellLayers({ wall, open }, s.thickness));
    if (solid.length) {
      sidePanel.appendChild(Object.assign(document.createElement('p'), {
        className: 'hint small warn-text',
        textContent: `${solid.length === shapes.length ? 'It is' : `${solid.length} of these are`} too thin for ${fmt(wall)} mm ${open === 'none' ? 'floor and ceiling' : open === 'top' ? 'floor' : 'ceiling'}, so ${solid.length === 1 ? 'it stays' : 'they stay'} solid. Use a thinner wall or a thicker object.`,
      }));
    } else if (all) {
      sidePanel.appendChild(Object.assign(document.createElement('p'), {
        className: 'hint small', textContent: 'Parts narrower than two walls stay solid.',
      }));
    }
  }

  // ---------- tool buttons and keys ----------
  function setTool(name) {
    if (!TOOLS_3D[name]) return;
    setState({ tool3d: name });
  }
  for (const b of document.querySelectorAll('[data-tool3d]')) b.addEventListener('click', () => setTool(b.dataset.tool3d));

  // ---------- Add: 3D shapes ----------
  // Each is an ordinary flat shape with its own thickness and a form (see geometry.js), placed in
  // the middle of the plate on the active layer, so it can be edited like any other.
  const PRIMITIVES = {
    box: { type: 'rect', params: { cornerRadius: 0 }, thickness: 20 },
    cylinder: { type: 'ellipse', params: {}, thickness: 20 },
    cone: { type: 'ellipse', params: {}, thickness: 20, form: { kind: 'taper', top: 0 } },
    pyramid: { type: 'rect', params: { cornerRadius: 0 }, thickness: 20, form: { kind: 'taper', top: 0 } },
    sphere: { type: 'ellipse', params: {}, thickness: 20, form: { kind: 'sphere' } },
    dome: { type: 'ellipse', params: {}, thickness: 10, form: { kind: 'dome' } },
    // A bar run around a circle: the circle is the middle of the wall.
    tube: { type: 'ellipse', params: {}, width: 18, height: 18, thickness: 20, sweep: { profile: 'square', width: 2 } },
    ring: { type: 'ellipse', params: {}, width: 15, height: 15, thickness: 5, sweep: { profile: 'round', width: 5 } },
    // A triangle stood on its side: its thickness is the depth of the wedge.
    wedge: { type: 'path', params: { closed: true, nodes: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5]].map((p) => ({ p, i: null, o: null })) }, thickness: 20, tilt: { x: 90, y: 0 } },
  };
  for (const b of document.querySelectorAll('[data-add3d]')) {
    b.addEventListener('click', () => {
      const kind = b.dataset.add3d;
      const { thickness, ...p } = PRIMITIVES[kind];
      const shape = addShape({ x: 0, y: 0, width: 20, height: 20, ...structuredClone(p), ownThickness: thickness, thickness, nameKind: kind });
      setSelection([shape.id]);
      setStatus(`Added ${shape.name} in the middle of the plate · change its size with Scale (R) or in the panel`);
    });
  }
  document.getElementById('addThreaded').addEventListener('click', openThreaded);
  function syncButtons() {
    for (const b of document.querySelectorAll('[data-tool3d]')) b.classList.toggle('active', b.dataset.tool3d === appState.tool3d);
    dom.style.cursor = /^(drop|measure|hole|text|lay|pull)$/.test(appState.tool3d) ? 'crosshair' : '';
  }

  window.addEventListener('keydown', (e) => {
    if (appState.mode !== 'view3d' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (isTyping(e) || document.querySelector('dialog[open]')) return;
    const k = e.key.toLowerCase();
    const tool = Object.entries(TOOLS_3D).find(([, t]) => t.key.toLowerCase() === k)?.[0];
    if (tool) { e.preventDefault(); setTool(tool); return; }
    if (e.key === 'Escape') {
      e.preventDefault();
      if (appState.tool3d === 'measure') { if (measure.clear()) setHint(measure.hint()); else setTool('select'); } else if (appState.tool3d === 'text' && text.clear()) { /* let go of the text; the next Esc leaves */ } else if (/^(hole|text|lay|pull)$/.test(appState.tool3d)) setTool('select');
      else if (appState.tool3d === 'drop') setTool('move');
      else setSelection([]);
      return;
    }
    if (e.key === 'Home' && e.shiftKey) { e.preventDefault(); setStatus(centerOnPlate()); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelected(); }
  });

  subscribe((s, patch) => {
    if ('tool3d' in patch) { syncButtons(); if (s.mode === 'view3d') setHint(TOOLS_3D[s.tool3d].hint); }
    if ('mode' in patch && s.mode === 'view3d') setHint(TOOLS_3D[s.tool3d].hint);
    if ('tool3d' in patch || 'mode' in patch) {
      measure.show(s.mode === 'view3d' && s.tool3d === 'measure');
      holes.show(s.mode === 'view3d' && s.tool3d === 'hole');
      text.show(s.mode === 'view3d' && s.tool3d === 'text');
      lay.show(s.mode === 'view3d' && s.tool3d === 'lay');
      pull.show(s.mode === 'view3d' && s.tool3d === 'pull');
    }
    // What was measured may be somewhere else now.
    if ('docVersion' in patch || 'exploded' in patch || 'section' in patch || patch.preview?.status === 'ready') { measure.clear(); lay.clear(); pull.clear(); }
    // Out of sight there is nothing to refresh; coming back to the 3D view is a mode change.
    if ('mode' in patch) refresh();
    else if (s.mode === 'view3d' && ('selection' in patch || 'docVersion' in patch || 'tool3d' in patch || 'exploded' in patch || 'soloLayerId' in patch)) refresh();
  });
  syncButtons();
  refresh();
  return { refresh, setTool };
}
