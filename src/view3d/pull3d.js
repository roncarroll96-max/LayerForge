// The Push/Pull tool of the 3D view (P): drag a face in or out, or click it and type its new size.
import * as THREE from 'three';
import { appState, subscribe } from '../core/appState.js';
import { beginGesture, endGesture, setSelection } from '../core/document.js';
import { faceAt, pushPull, sameFace } from '../core/pushPull.js';
import { createFaceTint } from './faceTint.js';

const fmt = (v) => String(Math.round(v * 100) / 100 + 0);

export function initPull(viewport, { rayFrom, frame, onText, again }) {
  const { camera, dom, partsGroup, section } = viewport.internals;
  const tint = createFaceTint(viewport);
  let on = false, queued = null;
  let face = null; // the one clicked or dragged last, for the panel
  let drag = null, typing = false;

  function find(e) {
    const hit = section.firstHit(rayFrom(e), partsGroup.children.filter((m) => !m.userData.ghost));
    if (!hit || hit.cut) return null;
    const f = frame(), k = f.flip ? -1 : 1, { x, y, z } = hit.normal;
    const found = faceAt(f.map([hit.point.x, hit.point.y, hit.point.z - hit.object.position.z]), [x * k, y, z * k]);
    return found && { hit, face: found };
  }

  function move(e) {
    if (queued) { queued = e; return; }
    queued = e;
    requestAnimationFrame(() => {
      const at = queued;
      queued = null;
      if (!on || drag) return;
      const f = find(at);
      tint.show(f && !f.face.why ? f.hit : null);
      dom.style.cursor = f && !f.face.why ? 'grab' : 'crosshair';
      onText(!f ? hint() : f.face.why || `${f.face.name}${f.face.label ? ` · ${f.face.label.toLowerCase()} ${fmt(f.face.size)} mm` : ''} · drag this face, or click it to type`);
    });
  }

  // Takes the pointer when there is a face under it; otherwise the drag turns the view.
  function grab(e) {
    const f = find(e);
    if (!f || f.face.why) return false;
    const n = f.hit.normal.clone(), { ray } = rayFrom(e);
    tint.show(f.hit);
    drag = { face: f.face, n, p: f.hit.point.clone(), y: e.clientY, d: 0, started: false,
      // Looking straight at the face there is nothing to drag along: up is out, down is in.
      flat: Math.abs(ray.direction.dot(n)) > 0.97,
      perPixel: (camera.position.distanceTo(f.hit.point) * 2 * Math.tan((camera.fov * Math.PI) / 360)) / dom.clientHeight };
    drag.from = drag.flat ? 0 : along(ray);
    dom.style.cursor = 'grabbing';
    return true;
  }
  // How far along the face's own direction the pointer is.
  function along({ origin, direction }) {
    const w = drag.p.clone().sub(origin), b = direction.dot(drag.n);
    return (direction.dot(w) * b - drag.n.dot(w)) / (1 - b * b);
  }

  function dragTo(e) {
    let d = drag.flat ? (drag.y - e.clientY) * drag.perPixel : along(rayFrom(e).ray) - drag.from;
    const { size, per } = drag.face, step = e.shiftKey ? 1 : 0.1;
    // Whole steps of the size, where it has one.
    d = size === null ? Math.round(d / step) * step : (Math.round((size + d * per) / step) * step - size) / per;
    if (!drag.started) { beginGesture(); drag.started = true; setSelection([drag.face.id]); }
    // An imported model changes when the face is let go of; until then only the face is seen moving.
    const went = pushPull(drag.face, d, { ask: drag.face.kind === 'mesh' });
    tint.slide(drag.n.clone().multiplyScalar(went - drag.d));
    drag.d = went;
    onText(`${says(drag.face, went)} · Shift: whole mm`);
  }
  const says = (f, d) => `${f.name}: ${f.label ? `${f.label.toLowerCase()} ${fmt(f.size + d * f.per)} mm` : 'face moved'} (${d < 0 ? '−' : '+'}${fmt(Math.abs(d))})`;

  function drop(clicked) {
    const { started, d } = drag;
    face = drag.face;
    drag = null;
    dom.style.cursor = 'crosshair';
    if (started) {
      if (face.kind === 'mesh') { typing = true; pushPull(face, d); typing = false; }
      endGesture();
      onText(hint(), `${says(face, d)} · Ctrl+Z undoes it`);
      refind();
    } else if (clicked) setSelection([face.id]);
    tint.show(null);
    again();
  }

  // Tapped where there is nothing to pull.
  function click(e) {
    const f = find(e);
    face = null;
    onText(hint(), f?.face.why || 'Click or drag a face of an object that isn\'t locked', true);
    again();
  }
  const hint = () => 'Drag a face in or out, or click it to type its size · Shift: whole mm · Esc leaves';
  function refind() { if (face) face = sameFace(face.kind === 'mesh' ? { ...face, point: face.next ?? face.point } : { ...face, index: face.next ?? face.index }); }

  function show(v) {
    on = v;
    if (on) return;
    if (drag?.started) endGesture();
    drag = null; face = null;
    tint.show(null);
  }
  dom.addEventListener('pointerleave', () => { if (on && !drag) tint.show(null); });
  // An undo or a change elsewhere: the face may be gone or another size.
  subscribe((s, patch) => {
    if (!on || drag || typing || !face || !('docVersion' in patch)) return;
    const now = s.doc.shapes.find((o) => o.id === face.id);
    if (!now) face = null;
    else if (face.kind === 'edge' && now.params !== face.start.params) face = null;
    else refind();
  });

  function render(panel, { sectionHead, note, numRow }) {
    sectionHead('Push/Pull');
    if (!face) { note('Drag a face in or out: flat tops, undersides and sides, round sides, and the insides of holes. Or click one to type its size here.'); return; }
    note(face.name);
    if (face.outOnly) note('Its sides slope, so it can only be pulled out.');
    const by = (d) => {
      if (!Number.isFinite(d) || Math.abs(d) < 1e-6) return;
      const f = face;
      typing = true;
      const went = pushPull(f, d);
      typing = false;
      face = f;
      refind();
      onText(hint(), `${says(f, went)} · Ctrl+Z undoes it`);
      again();
    };
    if (face.label) panel.append(numRow(face.label, face.kind === 'mesh' ? 'From this face to the far side of the model, which stays where it is' : 'Its size: the opposite side stays where it is', face.size, 'mm', (v) => by((v - face.size) / face.per), { step: '0.5' }));
    panel.append(numRow('Move by', 'How far to move this face: more than 0 is out, less than 0 is in', 0, 'mm', by, { step: '0.5', min: '' }));
  }
  return {
    move, click, show, render, grab,
    dragging: () => !!drag, dragTo, drop,
    clear: () => { if (!drag) tint.show(null); },
  };
}
