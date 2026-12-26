// Fills an outline with holes with triangles, for the flat ends of a solid.
import { ShapeUtils, Vector2 } from 'three';

// outer and holes: rings of [x, y]. Returns triangles as three indices each into all points, the outer ones
// first. The library leaves out a point that lies in one line with its neighbors (such as where the corner
// of a hole is in line with where a rounded corner starts). The triangle that then runs past the point
// doesn't share its edge with those that end there, and slicers call that an open edge; so such triangles
// are split at the point.
export function capFaces(outer, holes) {
  const flat = (r) => r.map(([x, y]) => new Vector2(x, y));
  const faces = ShapeUtils.triangulateShape(flat(outer), holes.map(flat));
  const pts = [outer, ...holes].flat();
  let missing = pts.length + 2 * holes.length - 2 - faces.length;
  if (missing <= 0) return faces;

  const key = (a, b) => a * pts.length + b;
  const ring = new Set(); // the edges of the outline itself, the way its triangles run along it
  let from = 0;
  for (const r of [outer, ...holes]) { r.forEach((_, i) => ring.add(key(from + i, from + ((i + 1) % r.length)))); from += r.length; }
  for (let round = 0; missing > 0 && round < 50; round++) {
    const edges = new Set(faces.flatMap(([a, b, c]) => [key(a, b), key(b, c), key(c, a)]));
    const open = (a, b) => !edges.has(key(b, a)) && !ring.has(key(a, b));
    // Points where something doesn't meet: at the ends of open edges, and of outline edges nothing runs along.
    const ends = new Set();
    for (const f of faces) for (let i = 0; i < 3; i++) if (open(f[i], f[(i + 1) % 3])) { ends.add(f[i]); ends.add(f[(i + 1) % 3]); }
    for (const k of ring) if (!edges.has(k)) { ends.add(Math.floor(k / pts.length)); ends.add(k % pts.length); }
    let split = 0;
    for (let n = faces.length - 1; n >= 0; n--) {
      const f = faces[n];
      for (let i = 0; i < 3; i++) {
        const a = f[i], b = f[(i + 1) % 3], c = f[(i + 2) % 3];
        if (!open(a, b)) continue;
        const p = nearestOn(pts, a, b, ends);
        if (p < 0) continue;
        faces[n] = [a, p, c];
        faces.push([p, b, c]);
        split++;
        break;
      }
    }
    if (!split) break;
    missing -= split;
  }
  return faces;
}

// Of these points, the one on the line between a and b that is nearest to a, or -1.
function nearestOn(pts, a, b, among) {
  const [ax, ay] = pts[a], dx = pts[b][0] - ax, dy = pts[b][1] - ay, len = Math.hypot(dx, dy);
  let best = -1, near = 1;
  for (const p of among) {
    if (p === a || p === b) continue;
    const x = pts[p][0] - ax, y = pts[p][1] - ay, t = (x * dx + y * dy) / (len * len);
    if (t * len > 1e-7 && t < near && (1 - t) * len > 1e-7 && Math.abs(x * dy - y * dx) / len < 1e-7) { best = p; near = t; }
  }
  return best;
}
