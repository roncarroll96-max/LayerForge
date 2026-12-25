// Finds the spot on the model under the pointer, for the tools that put something on a face (Hole, Text).
import * as THREE from 'three';
import { appState } from '../core/appState.js';
import { isShown } from '../core/layers.js';
import { isCutter, solidBBox } from '../core/geometry.js';
import { materialAt } from '../core/holes.js';
import { faceAt, sideMiddle } from '../core/pushPull.js';
import { roundSurface } from '../core/sideHoles.js';

const CATCH = 9; // px: how near the middle of an object catches

export function createFaceSpots(viewport, { rayFrom, frame }) {
  const { camera, dom, partsGroup, section } = viewport.internals;

  // The spot under the pointer: { x, y, z, down, lift, middle } in the design (down: which way the face
  // looks), with { side, normal, round, curve, ball } when it isn't a flat top or underside (see
  // roundSurface); or null. through(hit, point, normal): optional, gives another [point, normal] when
  // what is in front should be looked through.
  function spotAt(e, through) {
    const hit = section.firstHit(rayFrom(e), partsGroup.children.filter((m) => !m.userData.ghost));
    if (!hit || hit.cut) return null;
    const f = frame(), lift = hit.object.position.z;
    const k = f.flip ? -1 : 1;
    let point = f.map([hit.point.x, hit.point.y, hit.point.z - lift]), normal = [hit.normal.x * k, hit.normal.y, hit.normal.z * k];
    [point, normal] = through?.(hit, point, normal) || [point, normal];
    const [x, y, z] = point;
    const spot = { x, y, z, down: normal[2] > 0, lift, middle: false };
    if (Math.abs(normal[2]) < 0.999 || !materialAt([x, y], z, spot.down)) return sideSpot(spot, normal, e, f);
    if (e.shiftKey) return { ...spot, x: Math.round(x), y: Math.round(y) };
    const at = e.altKey ? null : middleNear(spot, e, f);
    return at ? { ...spot, x: at[0], y: at[1], middle: true } : { ...spot, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
  }
  // On a side or slope. Catches the middle of a flat side, and halfway up a round one.
  function sideSpot(spot, near, e, f) {
    const here = [spot.x, spot.y, spot.z], curve = roundSurface(here, near);
    const normal = curve?.normal || near, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const at = (p, middle = false) => ({ ...spot, x: p[0], y: p[1], z: p[2], side: true, normal, round: !!curve, curve: curve?.curve || null, ball: !!curve && !curve.curve, grip: curve?.grip || 0, middle });
    const face = e.altKey || e.shiftKey || curve ? null : faceAt(here, near);
    const middle = curve ? (e.altKey || e.shiftKey ? null : curve.level) : face && !face.why && !face.cutter ? sideMiddle(face) : null;
    if (middle && pixels(f.map(middle), spot.lift, e) < CATCH) return at(middle, true);
    if (curve) return at(curve.point);
    // Round numbers, moved back onto the face.
    const step = e.shiftKey ? 1 : 0.1, p = here.map((v) => Math.round(v / step) * step), off = dot(p.map((v, i) => v - here[i]), normal);
    return at(p.map((v, i) => v - normal[i] * off));
  }
  function pixels([x, y, z], lift, e) {
    const r = dom.getBoundingClientRect(), v = new THREE.Vector3(x, y, z + lift).project(camera);
    return Math.hypot(((v.x + 1) / 2) * r.width - (e.clientX - r.left), ((1 - v.y) / 2) * r.height - (e.clientY - r.top));
  }

  // Everywhere a line leaves the model (mm along it), from a point and direction in the design.
  const caster = new THREE.Raycaster();
  function exits(p, dir, lift) {
    const f = frame(), k = f.flip ? -1 : 1, [x, y, z] = f.map(p), d = new THREE.Vector3(dir[0] * k, dir[1], dir[2] * k);
    caster.set(new THREE.Vector3(x, y, z + lift), d);
    const meshes = partsGroup.children.filter((m) => !m.userData.ghost), sides = meshes.map((m) => m.material.side);
    for (const m of meshes) m.material.side = THREE.DoubleSide;
    const hits = caster.intersectObjects(meshes, false);
    meshes.forEach((m, i) => { m.material.side = sides[i]; });
    return hits.map((h) => ({ at: h.distance, out: h.face.normal.dot(d) > 0 }));
  }
  // How much of the body (see bodyAt) there is behind a point of its face, in mm.
  function behind(p, normal, lift, body) {
    const START = 0.02, inward = normal.map((v) => -v), from = p.map((v, i) => v + normal[i] * START);
    return Math.max(0, ...exits(from, inward, lift).filter((h) => h.out && body.inside(from.map((v, i) => v + inward[i] * h.at))).map((h) => h.at - START));
  }

  // The middle of an object close by (also of another hole, to put one over it).
  function middleNear(spot, e, f) {
    let best = null, near = CATCH;
    for (const s of appState.doc.shapes) {
      if (!isShown(s) || isCutter(s)) continue;
      const b = solidBBox([s]);
      if (!b) continue;
      const c = [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];
      const d = pixels(f.map([...c, spot.z]), spot.lift, e);
      if (d < near) { near = d; best = c; }
    }
    return best;
  }

  return { spotAt, exits, behind };
}
