// The flat face under the pointer, tinted: used by Lay on face and Push/Pull.
import * as THREE from 'three';
import { joined } from './edges.js';

export function createFaceTint(viewport) {
  const { scene } = viewport.internals;
  const tint = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({
    color: 0x4cc9f0, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }));
  tint.renderOrder = 15;
  tint.frustumCulled = false;
  tint.visible = false;
  scene.add(tint);
  let shown = '';

  // hit: what section.firstHit() found, or null for none.
  function show(hit) {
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

  // Moves the tinted face along with what is being dragged.
  function slide(vector) {
    tint.position.add(vector);
    viewport.requestRender();
  }
  return { show, slide };
}
