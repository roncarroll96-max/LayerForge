// Cuts triangle meshes (imported models) with the Manifold library, which is loaded the first time
// it is needed. Runs in the CAD worker.
import wasmUrl from 'manifold-3d/manifold.wasm?url';

const PAST = 0.005; // mm a cutter reaches past its own ends, so no skin is left where they are flush

let ready = null, lib = null;
export const loadManifold = () => (ready ??= import('manifold-3d').then(async ({ default: init }) => {
  const made = await init({ locateFile: () => wasmUrl });
  made.setup();
  lib = made;
  return made;
}).catch((err) => { ready = null; throw err; }));
export const manifoldReady = () => !!lib;
export const meshLibrary = () => { if (!lib) throw new Error('the cutting library did not load'); return lib; };

// A closed mesh as one solid body (slabs and parts that touch or overlap are joined); throws if the
// surface has holes. The caller deletes it.
export function solidOf({ positions, triangles }) {
  const mesh = new lib.Mesh({ numProp: 3, vertProperties: Float32Array.from(positions), triVerts: Uint32Array.from(triangles) });
  mesh.merge();
  let raw;
  try { raw = new lib.Manifold(mesh); } catch { throw new Error('its surface has holes'); }
  const bodies = raw.status() === 'NoError' ? raw.decompose() : [];
  try {
    if (!bodies.length) throw new Error('its surface has holes');
    return lib.Manifold.union(bodies);
  } finally {
    for (const m of [raw, ...bodies]) m.delete();
  }
}

export function meshFrom(solid) {
  const { vertProperties, triVerts, numProp } = solid.getMesh();
  if (numProp !== 3) throw new Error('unexpected mesh layout');
  return { positions: Float32Array.from(vertProperties), triangles: Uint32Array.from(triVerts) };
}

// A cutter's mesh as a solid. axis: the direction its thickness runs in.
export function cutterSolid({ positions, triangles }, axis) {
  const out = Float32Array.from(positions);
  const along = (i) => out[i] * axis[0] + out[i + 1] * axis[1] + out[i + 2] * axis[2];
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < out.length; i += 3) { const t = along(i); if (t < lo) lo = t; if (t > hi) hi = t; }
  for (let i = 0; i < out.length; i += 3) {
    const t = along(i), by = t < lo + 1e-3 ? -PAST : t > hi - 1e-3 ? PAST : 0;
    for (let k = 0; by && k < 3; k++) out[i + k] += by * axis[k];
  }
  return solidOf({ positions: out, triangles });
}

// The solid less the cutters, as a mesh (without triangles when nothing is left).
export function subtractAll(solid, cutters) {
  const all = lib.Manifold.union(cutters), rest = solid.subtract(all);
  try { return meshFrom(rest); } finally { all.delete(); rest.delete(); }
}
