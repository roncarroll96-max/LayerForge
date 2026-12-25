// Cuts finished meshes in two along a flat plane and works out where pegs go. Runs in the CAD
// worker. Everything is in the coordinates of the print as shown (the build plate at z = 0).
//
// Uses the Manifold library, loaded the first time something is split.
import wasmUrl from 'manifold-3d/manifold.wasm?url';

const WALL = 1;       // mm of material kept around and behind a peg hole
const CHAMFER = 0.5;  // mm, the lead-in at a peg's end
const HOLE_EXTRA = 0.5; // mm a hole is deeper than the peg reaches, so the parts close
const AUTO_WIDTH = 5, AUTO_DEPTHS = [6, 4.5, 3], MIN_WIDTH = 1.5;
const SIDES = 48;

let ready = null;
const load = () => (ready ??= import('manifold-3d').then(async ({ default: init }) => {
  const lib = await init({ locateFile: () => wasmUrl });
  lib.setup();
  return lib;
}).catch((err) => { ready = null; throw err; }));

// Coordinates turned so that the cut is the plane w = 0, and back. A turn, not a mirror.
const turnIn = ([x, y, z], axis, at) => (axis === 0 ? [y, z, x - at] : axis === 1 ? [z, x, y - at] : [x, y, z - at]);
const turnOut = ([u, v, w], axis, at) => (axis === 0 ? [w + at, u, v] : axis === 1 ? [v, w + at, u] : [u, v, w + at]);
const each = (from, turn) => {
  const out = new Float32Array(from.length);
  for (let i = 0; i < from.length; i += 3) out.set(turn([from[i], from[i + 1], from[i + 2]]), i);
  return out;
};

// parts: [{ colorId, positions, triangles }], one per color. axis: 0 x, 1 y, 2 z; at: mm.
// pegs: { kind: 'loose' | 'fixed' | 'none', count (per cut face), width, depth (null: as fits, up to
// 5 and 6 mm), room (how much wider the hole is) }. Fixed pegs stand on the first piece.
// Returns { pieces: [[{ colorId, volume, positions, triangles }], [...]] (before the cut, after it),
// pegs: { centers: [[x, y, z]], width, depth, skipped } } or { error }.
export async function splitMeshes(parts, axis, at, pegs) {
  const { Manifold, Mesh } = await load();
  const made = [];
  const keep = (m) => { made.push(m); return m; };
  try {
    const halves = [[], []];
    for (const { colorId, positions, triangles } of parts) {
      const mesh = new Mesh({ numProp: 3, vertProperties: each(positions, (p) => turnIn(p, axis, at)), triVerts: triangles.slice() });
      mesh.merge();
      let solid;
      try {
        solid = keep(new Manifold(mesh));
        if (solid.status() !== 'NoError') throw new Error(solid.status());
      } catch {
        return { error: 'It can\'t be split: a model in it has holes in its surface. Repair it and import it again.' };
      }
      // Shapes are built in slabs that touch: made one body, without faces inside.
      const whole = keep(Manifold.union(solid.decompose().map(keep)));
      const [after, before] = whole.splitByPlane([0, 0, 1], 0).map(keep);
      [before, after].forEach((m, i) => { if (!m.isEmpty() && m.volume() > 1e-3) halves[i].push({ colorId, solid: m }); });
    }
    if (halves.some((h) => !h.length)) return { error: 'The cut doesn\'t go through it: move the cut first' };

    let placed = null;
    if (pegs.kind !== 'none') {
      placed = placePegs(halves.map((h) => keep(Manifold.union(h.map((p) => p.solid)))), pegs, { Manifold, keep });
      if (placed.error) return placed;
      const { spots, width, depth } = placed;
      const bore = (width + pegs.room) / 2 / Math.cos(Math.PI / SIDES); // its flats, not its corners, are that wide
      const deep = depth + HOLE_EXTRA;
      const row = (solid) => keep(Manifold.union(spots.map(([u, v]) => keep(solid.translate([u, v, 0])))));
      const drill = (half, from) => {
        const holes = row(keep(keep(Manifold.cylinder(deep + 1, bore, bore, SIDES)).translate([0, 0, from])));
        for (const p of half) p.solid = keep(p.solid.subtract(holes));
      };
      drill(halves[1], -1);
      if (pegs.kind === 'loose') drill(halves[0], -deep);
      else {
        const r = width / 2, tip = Math.min(CHAMFER, r / 2);
        const peg = keep(keep(Manifold.cylinder(depth - tip, r, r, SIDES)).add(keep(keep(Manifold.cylinder(tip, r, r - tip, SIDES)).translate([0, 0, depth - tip]))));
        for (const [u, v] of spots) {
          // In the color it stands on.
          const foot = keep(keep(Manifold.cylinder(0.2, r, r, SIDES)).translate([u, v, -0.2]));
          const on = halves[0].map((p) => [keep(p.solid.intersect(foot)).volume(), p]).sort((a, b) => b[0] - a[0])[0][1];
          on.solid = keep(on.solid.add(keep(peg.translate([u, v, 0]))));
        }
      }
    }
    return {
      pieces: halves.map((half) => half.filter((p) => !p.solid.isEmpty()).map(({ colorId, solid }) => {
        const { vertProperties, triVerts, numProp } = solid.getMesh();
        if (numProp !== 3) throw new Error('unexpected mesh layout');
        return { colorId, volume: solid.volume(), positions: each(vertProperties, (p) => turnOut(p, axis, at)), triangles: Uint32Array.from(triVerts) };
      })),
      pegs: placed && { centers: placed.spots.map(([u, v]) => turnOut([u, v, 0], axis, at)), width: placed.width, depth: placed.depth, skipped: placed.skipped },
    };
  } finally {
    for (const m of made) m.delete();
  }
}

// Where pegs fit: on the cut face, with solid material around and behind the hole on both sides.
function placePegs([before, after], pegs, { Manifold, keep }) {
  const face = keep(keep(after.trimByPlane([0, 0, -1], -0.02)).project());
  const box = face.bounds(), pad = 5;
  const size = [box.max[0] - box.min[0] + pad * 2, box.max[1] - box.min[1] + pad * 2];
  // Seen along the pegs: the face less everything that is hollow within their reach.
  const roomFor = (depth) => {
    let room = face;
    const reach = depth + HOLE_EXTRA + WALL;
    for (const [solid, from, to] of [[before, pegs.kind === 'loose' ? -reach : -WALL, 0], [after, 0, reach]]) {
      const block = keep(keep(Manifold.cube([...size, to - from])).translate([box.min[0] - pad, box.min[1] - pad, from]));
      const hollow = keep(keep(block.subtract(solid)).project());
      // Hairline gaps where colors meet don't count.
      room = keep(room.subtract(keep(keep(hollow.offset(-0.02, 'Miter')).offset(0.02, 'Miter'))));
    }
    return room;
  };
  const inset = (room, width) => keep(room.offset(-((width + pegs.room) / 2 + WALL), 'Miter'));
  const widest = (room, most = 100) => {
    if (!inset(room, most).isEmpty()) return most;
    let lo = 0, hi = most;
    for (let i = 0; i < 14; i++) { const mid = (lo + hi) / 2; if (inset(room, mid).isEmpty()) hi = mid; else lo = mid; }
    return Math.floor(lo * 10) / 10;
  };

  let best = null;
  for (const depth of pegs.depth ? [pegs.depth] : AUTO_DEPTHS) {
    const room = roomFor(depth), width = widest(room, pegs.width || AUTO_WIDTH);
    if (!best || width > best.width) best = { room, width, depth };
  }
  const { room, depth } = best;
  if (best.width < (pegs.width || MIN_WIDTH)) {
    return { error: best.width >= MIN_WIDTH
      ? `${pegs.width} mm pegs don't fit in the cut face. The widest that fits is ${best.width} mm.`
      : 'There is no room for pegs here. Move the cut to a thicker spot, make them shorter, or choose No pegs.' };
  }
  const width = best.width;
  const spots = [];
  let skipped = 0;
  for (const part of face.decompose().map(keep)) {
    if (part.area() < 0.5) continue;
    const found = spread(keep(part.intersect(inset(room, width))), pegs.count, width + pegs.room + WALL);
    if (!found.length) skipped++;
    spots.push(...found);
  }
  return { spots, width, depth, skipped };

  // Up to n spots in the area, as far apart as can be; a single one goes in the widest part.
  function spread(area, n, apart) {
    if (area.isEmpty()) return [];
    let core = area, step = 8;
    for (let i = 0; i < 40 && step > 0.01; i++) {
      const next = keep(core.offset(-step, 'Miter'));
      if (next.isEmpty()) step /= 2; else core = next;
    }
    const ring = core.toPolygons()[0], xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
    // Its middle, when that is in it (it is tiny or a thin strip by now).
    const mid = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    const center = inside(mid, area.toPolygons()) ? mid : ring[0].slice();
    if (n === 1) return [center];
    const points = area.toPolygons().flatMap((r) => r.flatMap((p, i) => {
      const q = r[(i + 1) % r.length], k = Math.min(20, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 5)) || 1;
      return Array.from({ length: k }, (_, j) => [p[0] + ((q[0] - p[0]) * j) / k, p[1] + ((q[1] - p[1]) * j) / k]);
    }));
    const away = (p, list) => Math.min(...list.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1])));
    const farthest = (list) => points.reduce((b, p) => { const d = away(p, list); return d > b.d + 1e-6 ? { p, d } : b; }, { p: null, d: -1 });
    const out = [farthest([center]).p];
    while (out.length < n) {
      const { p, d } = farthest(out);
      if (d < apart) break;
      out.push(p);
    }
    return out.length > 1 ? out : [center];
  }
}

function inside([x, y], rings) {
  let odd = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) odd = !odd;
  }
  return odd;
}
