// The outline of a part where a flat plane goes through it, as a network of edges like the ones in
// edges.js, so the section view can draw it and Measure can measure it. No drawing here.
import { network } from './edges.js';

const GRID = 1e3; // points this close (µm) are the same point

// The part's triangles crossed by the plane where coordinate `axis` (0 x, 1 y, 2 z) equals `at`.
export function slice(positions, triangles, axis, at) {
  const points = [], number = new Map(), segments = [];
  const add = (p) => {
    const key = `${Math.round(p[0] * GRID)},${Math.round(p[1] * GRID)},${Math.round(p[2] * GRID)}`;
    if (!number.has(key)) { number.set(key, points.length); points.push(p); }
    return number.get(key);
  };
  // Always worked out from the near side to the far side, so neighbours agree on the point.
  const cross = (a, b) => {
    const [p, q] = positions[a * 3 + axis] < at ? [a * 3, b * 3] : [b * 3, a * 3];
    const t = (at - positions[p + axis]) / (positions[q + axis] - positions[p + axis]);
    return [0, 1, 2].map((k) => (k === axis ? at : positions[p + k] + (positions[q + k] - positions[p + k]) * t));
  };
  // Parts are built in slabs, and where two meet both have a face: inside the part, not an edge.
  // The level lines are therefore added up by height, up-facing against down-facing.
  const level = new Map(); // height -> [[position along the line, +1 or -1, point]]
  const along = axis === 0 ? 1 : 0;
  for (let i = 0; i < triangles.length; i += 3) {
    const v = [triangles[i], triangles[i + 1], triangles[i + 2]];
    const near = v.map((n) => positions[n * 3 + axis] < at);
    if (near[0] === near[1] && near[1] === near[2]) continue;
    const alone = near[0] === near[1] ? 2 : near[0] === near[2] ? 1 : 0;
    const p = cross(v[alone], v[(alone + 1) % 3]), q = cross(v[alone], v[(alone + 2) % 3]);
    if (axis !== 2 && Math.abs(p[2] - q[2]) < 1e-5) {
      if (Math.abs(p[along] - q[along]) < 1e-6) continue;
      const [a, b, c] = v.map((n) => n * 3);
      const up = Math.sign((positions[b] - positions[a]) * (positions[c + 1] - positions[a + 1]) - (positions[b + 1] - positions[a + 1]) * (positions[c] - positions[a]));
      const key = Math.round(p[2] * GRID);
      if (!level.has(key)) level.set(key, []);
      const [first, last] = p[along] < q[along] ? [p, q] : [q, p];
      level.get(key).push([first[along], up, first], [last[along], -up, last]);
      continue;
    }
    const a = add(p), b = add(q);
    if (a !== b) segments.push([a, b]);
  }
  for (const ends of level.values()) {
    ends.sort((a, b) => a[0] - b[0]);
    let sum = 0, from = null;
    for (let i = 0; i < ends.length;) {
      const here = ends[i], before = sum;
      while (i < ends.length && ends[i][0] - here[0] < 1 / GRID) sum += ends[i++][1];
      if (!before === !sum) continue;
      if (sum) from = here[2];
      else { const a = add(from), b = add(here[2]); if (a !== b) segments.push([a, b]); }
    }
  }
  return network(points, segments);
}
