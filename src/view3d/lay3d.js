// The Lay on face tool of the 3D view (F): click a flat face, and the object turns to lie on it.
import * as THREE from 'three';
import { appState } from '../core/appState.js';
import { setSelection, withGroups } from '../core/document.js';
import { joined } from './edges.js';
import { cuttersOf, layOnFace } from '../core/transform3d.js';

export function initLay(viewport, { rayFrom, frame, shapeAt, onText, done }) {
  const { scene, dom, partsGroup, section } = viewport.internals;
  // The face under the pointer, tinted.
  const tint = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({
    color: 0x4cc9f0, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }));
  tint.renderOrder = 15;
  tint.frustumCulled = false;
  tint.visible = false;
  scene.add(tint);
  let on = false, queued = null, shown = '';

  const hitAt = (e) => {
    const hit = section.firstHit(rayFrom(e), partsGroup.children.filter((m) => !m.userData.ghost));
    return hit && !hit.cut ? hit : null;
  };

  function draw(hit) {
    const n = hit?.normal, d = hit ? n.dot(hit.point) - n.z * hit.object.position.z : 0;
    const key = hit ? `${hit.object.id}|${n.x.toFixed(3)}|${n.y.toFixed(3)}|${n.z.toFixed(3)}|${d.toFixed(2)}` : '';
    if (key === shown) return;
    shown = key;
    tint.visible = !!hit;
    if (hit) {
      // Every triangle of the part in the same plane, facing the same way.
      const { positions: pos, triangles: tri } = joined(hit.object), out = [];
      const off = (i) => Math.abs(pos[i] * n.x + pos[i + 1] * n.y + pos[i + 2] * n.z - d);
      const u = new THREE.Vector3(), v = new THREE.Vector3();
      for (let t = 0; t < tri.length; t += 3) {
        const [a, b, c] = [tri[t] * 3, tri[t + 1] * 3, tri[t + 2] * 3];
        if (off(a) > 0.01 || off(b) > 0.01 || off(c) > 0.01) continue;
        u.set(pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]);
        v.set(pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]);
        if (u.cross(v).dot(n) > 0) for (const i of [a, b, c]) out.push(pos[i], pos[i + 1], pos[i + 2]);
      }
      tint.geometry.dispose();
      tint.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
      tint.position.copy(hit.object.position);
    }
    viewport.requestRender();
  }

  function move(e) {
    if (queued) { queued = e; return; }
    queued = e;
    requestAnimationFrame(() => {
      const at = queued;
      queued = null;
      if (on) draw(hitAt(at));
    });
  }

  function click(e) {
    const hit = hitAt(e);
    const shape = hit && shapeAt(hit);
    if (!shape) { onText(hint(), 'Click a flat face of an object that isn\'t locked', true); return; }
    // Everything selected turns together; otherwise the object with its group. Its holes come along.
    const ids = appState.selection.includes(shape.id) ? [...appState.selection] : withGroups([shape.id]);
    const holes = cuttersOf(ids);
    const { x, y, z } = hit.normal, k = frame().flip ? -1 : 1;
    const turned = layOnFace([...ids, ...holes], [x * k, y, z * k]);
    draw(null);
    setSelection([...ids, ...holes]);
    const name = ids.length === 1 ? shape.name : `${ids.length} shapes`;
    if (turned) done();
    onText(hint(), turned ? `${name} now lies on that face${holes.length ? ', holes and all' : ''} (Ctrl+Z to undo)` : `${name} already lies on that face`);
  }
  const hint = () => 'Click the face that should lie on the build plate · Esc leaves';

  function show(v) {
    on = v;
    if (!on) draw(null);
  }
  dom.addEventListener('pointerleave', () => { if (on) draw(null); });
  return { move, click, show, clear: () => draw(null) };
}
