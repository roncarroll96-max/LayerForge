// Makes screw threads (see core/threads.js) as solids with the Manifold library. The thread is laid out
// as one long spiral strip that is closed at its ends, then trimmed to its height.
import { threadOf } from '../core/geometry.js';
import { threadProfile, threadProblem } from '../core/threads.js';
import { meshLibrary, meshFrom } from './meshCut.js';

const FLIP = [-1, 1, -1];
const FINENESS = { export: 0.01, preview: 0.04 }; // mm the flats of a round side may be off

// The spiral, from below -h to above h, around the origin: { positions, triangles }.
function spiral({ r, root, crest, flank, pitch }, h, sides) {
  const profile = [[-crest / 2, r], [crest / 2, r], [crest / 2 + flank, root], [pitch - crest / 2 - flank, root]];
  const from = -Math.ceil(h / pitch + 1) - 1, turns = 2 * -from + 1, rows = turns * 4;
  const pos = [], tris = [];
  const start = []; // the first corner of each row
  // A row ends where the row one turn up begins, so the first column has four corners more.
  for (let m = 0; m < rows + 4; m++) {
    start.push(pos.length / 3);
    const [dz, radius] = profile[m % 4];
    for (let i = 0; i < (m < rows ? sides : 1); i++) {
      const a = (i / sides) * Math.PI * 2;
      pos.push(radius * Math.cos(a), radius * Math.sin(a), (from + Math.floor(m / 4) + i / sides) * pitch + dz);
    }
  }
  const at = (m, i) => (i === sides ? start[m + 4] : start[m] + i);
  for (let m = 0; m < rows - 1; m++) {
    for (let i = 0; i < sides; i++) tris.push(at(m, i), at(m, i + 1), at(m + 1, i + 1), at(m, i), at(m + 1, i + 1), at(m + 1, i));
  }
  // The ends: a fan around the axis, along the last row and down the step where a turn is complete.
  const low = pos.length / 3, high = low + 1;
  pos.push(0, 0, (from - 1) * pitch, 0, 0, (from + turns + 2) * pitch);
  for (let i = 0; i < sides; i++) {
    tris.push(at(0, i + 1), at(0, i), low, at(rows - 1, i), at(rows - 1, i + 1), high);
  }
  for (let k = 0; k < 4; k++) tris.push(start[k], start[k + 1], low, start[rows + k], start[rows - 1 + k], high);
  return { positions: Float32Array.from(pos), triangles: Uint32Array.from(tris) };
}

// The thread of a shape around the origin, standing up. The caller deletes it.
function threadSolid(s, quality) {
  const lib = meshLibrary();
  const t = threadOf(s), problem = threadProblem(t, s.width, s.thickness);
  if (problem) throw new Error(problem.charAt(0).toLowerCase() + problem.slice(1));
  const p = threadProfile(s);
  const h = s.thickness / 2 + (s.cut ? 0.005 : 0); // a cutter leaves no skin where it ends flush with a face
  const sides = Math.max(24, Math.min(180, Math.ceil(Math.PI / Math.acos(1 - FINENESS[quality] / p.r) / 4) * 4));
  const ring = (r, z) => Array.from({ length: sides }, (_, i) => [r * Math.cos((i / sides) * Math.PI * 2), r * Math.sin((i / sides) * Math.PI * 2), z]);
  const at = (end) => t.lead === 'both' || t.lead === end;
  const { positions, triangles } = spiral(p, h, sides);
  const mesh = new lib.Mesh({ numProp: 3, vertProperties: positions, triVerts: triangles });
  const made = [new lib.Manifold(mesh)];
  const keep = (m) => { made.push(m); return m; };
  try {
    // Beyond the ridges the trimming surfaces only cross them, which keeps the result clean.
    const wide = p.r + 0.5, deep = p.r - p.root;
    const slope = (out) => Math.min(out - p.root, h * 0.9);
    const ends = s.cut ? { bottom: false, top: false } : { bottom: at('bottom'), top: at('top') };
    const c = slope(wide), nose = wide - c;
    const envelope = keep(lib.Manifold.hull([
      ...(ends.bottom ? [...ring(nose, -h), ...ring(wide, -h + c)] : ring(wide, -h)),
      ...(ends.top ? [...ring(wide, h - c), ...ring(nose, h)] : ring(wide, h)),
    ]));
    let solid = keep(made[0].intersect(envelope));
    if (s.cut) {
      // The mouth of a threaded hole widens to the thread's outside, so a bolt finds its way in.
      const d = Math.min(deep, h);
      for (const [end, k] of [['bottom', -1], ['top', 1]]) {
        if (at(end)) solid = keep(solid.add(keep(lib.Manifold.hull([...ring(p.r, k * h), ...ring(p.r - d, k * (h - d))]))));
      }
    }
    if (solid.status() !== 'NoError' || solid.isEmpty()) throw new Error('the thread could not be made');
    made.splice(made.indexOf(solid), 1);
    return solid;
  } finally { for (const m of made) m.delete(); }
}

// Where the shape stands: a function from its own coordinates, as three columns and an offset.
function place(s) {
  const a = ((s.rotation || 0) * Math.PI) / 180, c = Math.cos(a), n = Math.sin(a);
  let m = [[c, -n, 0], [n, c, 0], [0, 0, 1]], at = [s.x, s.y, s.z + s.thickness / 2];
  if (s.zFlip) m = m.map((row) => row.map((v, k) => v * FLIP[k]));
  const td = s.tiltData;
  if (td) {
    const mul = (v) => td.m.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);
    const cols = [0, 1, 2].map((k) => mul(m.map((row) => row[k])));
    m = [0, 1, 2].map((r) => cols.map((col) => col[r]));
    at = mul(at.map((v, k) => v - td.center[k])).map((v, k) => v + td.center[k] + (k === 2 ? td.dz : 0));
  }
  return [...[0, 1, 2].flatMap((k) => [m[0][k], m[1][k], m[2][k], 0]), ...at, 1];
}

// The thread as a solid where the shape stands. own: a remembered one around the origin.
export const placedThread = (s, own) => own.transform(place(s));
export { threadSolid, meshFrom };
