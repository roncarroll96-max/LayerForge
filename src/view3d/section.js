// The section view: cuts the model open along a flat plane, only on screen. The part of it in
// front of the plane is hidden, and the cut faces are filled in with each part's color.
//
// A cut face is painted with the stencil buffer: every pixel counts the part's back faces up and its
// front faces down, and wherever that isn't zero the plane is inside the part.
import * as THREE from 'three';
import { joined } from './edges.js';
import { slice } from './slice.js';

const NUDGE = 0.0013; // mm: keeps the plane off the round heights where faces lie

export function createSection({ scene, renderer, partsGroup, requestRender }) {
  let at = null; // { axis: 0..2, pos (mm), side: 1 keeps what is beyond pos, -1 what is before it }
  const plane = new THREE.Plane();
  const group = new THREE.Group();
  scene.add(group);
  const lineMat = new THREE.LineBasicMaterial({ color: 0x0b0c0f });
  let edges = new Map(); // part -> its outline in the plane, in its own coordinates
  let stale = false;

  const stencil = (side, op) => new THREE.MeshBasicMaterial({
    side, clippingPlanes: [plane], colorWrite: false, depthWrite: false, depthTest: false,
    stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc, stencilFail: op, stencilZFail: op, stencilZPass: op,
  });
  const countBack = stencil(THREE.BackSide, THREE.IncrementWrapStencilOp);
  const countFront = stencil(THREE.FrontSide, THREE.DecrementWrapStencilOp);

  function clear() {
    for (const o of group.children) if (o.userData.own) { o.geometry.dispose(); if (o.material !== lineMat) o.material.dispose(); }
    group.clear();
    edges = new Map();
  }

  // After the plane, the parts or their places change. Done just before drawing, once.
  function update() { stale = true; requestRender(); }
  function prepare() {
    if (!stale) return;
    stale = false;
    clear();
    for (const m of partsGroup.children) m.material.clippingPlanes = at ? [plane] : null;
    if (!at) return;
    const { axis, pos, side } = at;
    plane.normal.set(0, 0, 0).setComponent(axis, side);
    plane.constant = -side * (pos + NUDGE);
    let order = 1;
    for (const m of partsGroup.children) {
      if (m.userData.ghost) continue;
      m.geometry.boundingBox || m.geometry.computeBoundingBox();
      const box = m.geometry.boundingBox.clone().translate(m.position);
      if (box.min.getComponent(axis) > pos + NUDGE || box.max.getComponent(axis) < pos + NUDGE) continue;
      for (const mat of [countBack, countFront]) {
        const count = new THREE.Mesh(m.geometry, mat);
        count.position.copy(m.position);
        count.renderOrder = order;
        group.add(count);
      }
      // The cut face: a sheet over the part's box, painted only where the count says so.
      const size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3()).setComponent(axis, pos + NUDGE);
      const [w, h] = [[size.z, size.y], [size.x, size.z], [size.x, size.y]][axis];
      const cap = new THREE.Mesh(new THREE.PlaneGeometry(w + 1, h + 1), new THREE.MeshStandardMaterial({
        color: m.material.color, emissive: m.material.color, emissiveIntensity: 0.3, roughness: 0.8, metalness: 0, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2,
        stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc,
        stencilFail: THREE.ZeroStencilOp, stencilZFail: THREE.ZeroStencilOp, stencilZPass: THREE.ZeroStencilOp,
      }));
      if (axis === 0) cap.rotation.y = Math.PI / 2;
      if (axis === 1) cap.rotation.x = Math.PI / 2;
      cap.position.copy(mid);
      cap.renderOrder = order + 0.5;
      cap.onAfterRender = () => renderer.clearStencil();
      cap.userData.own = true;
      group.add(cap);
      order++;

      if (edges.has(m)) continue; // outlined with another part of its body
      const { list, positions, triangles } = joined(m);
      const e = slice(positions, triangles, axis, pos + NUDGE - m.position.getComponent(axis));
      for (const other of list) edges.set(other, e);
      const pts = new Float32Array(e.segments.length * 6);
      e.segments.forEach(([a, b], i) => { pts.set(e.points[a], i * 6); pts.set(e.points[b], i * 6 + 3); });
      const lines = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pts, 3)), lineMat);
      lines.position.copy(m.position);
      lines.renderOrder = 1e5;
      lines.userData.own = true;
      group.add(lines);
    }
  }

  // ---------- what can be clicked ----------
  const shows = (p, slack = 0) => !at || plane.distanceToPoint(p) >= -slack;

  // The first of these parts the ray meets that isn't cut away: { object, point, distance, normal,
  // cut } or null. cut: it is a cut face.
  function firstHit(raycaster, meshes) {
    prepare();
    const hit = raycaster.intersectObjects(meshes, false).find((h) => shows(h.point));
    const first = hit ? { object: hit.object, point: hit.point, distance: hit.distance, normal: hit.face.normal, cut: false } : null;
    const { ray } = raycaster;
    if (!at || shows(ray.origin)) return first;
    const p = ray.intersectPlane(plane, new THREE.Vector3());
    if (!p) return first;
    const distance = p.distanceTo(ray.origin);
    for (const m of meshes) {
      if (m.userData.ghost || !edges.has(m)) continue;
      // Inside the part if the ray leaves it once more than it enters it from here on.
      const { side } = m.material;
      m.material.side = THREE.DoubleSide;
      const leaves = raycaster.intersectObject(m, false).reduce((n, h) => (h.distance > distance ? n + Math.sign(h.face.normal.dot(ray.direction)) : n), 0);
      m.material.side = side;
      if (leaves > 0) return { object: m, point: p, distance, normal: plane.normal.clone().negate(), cut: true };
    }
    return first;
  }

  return {
    set(v) { at = v; update(); },
    update,
    prepare,
    shows,
    firstHit,
    edgesOf: (mesh) => { prepare(); return edges.get(mesh) || null; },
  };
}
