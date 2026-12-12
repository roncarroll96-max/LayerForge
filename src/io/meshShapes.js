// Mesh shapes: an imported triangle mesh placed in the design. The mesh itself goes into the
// mesh store (local coordinates); the shape keeps its box, height and outline seen from above,
// so the 2D view, selection and snapping work like any other shape.
import { newId } from '../core/document.js';
import { meshSilhouette } from '../core/shapeOps.js';
import { addMesh } from '../core/meshStore.js';
import { createLogger } from '../core/log.js';

const log = createLogger('meshShapes');

// Closed (watertight) mesh: every edge is used once in each direction.
function isClosed(tris) {
  const edges = new Map();
  for (let i = 0; i < tris.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const a = tris[i + k], b = tris[i + (k + 1) % 3];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      edges.set(key, (edges.get(key) || 0) + (a < b ? 1 : 1000));
    }
  }
  for (const v of edges.values()) if (v !== 1001) return false;
  return true;
}

// positions: flat [x, y, z, …] in mm (any numeric array), triangles: vertex indices.
// offset: added to every position first (e.g. to move plate coordinates to the plate centre).
export function meshShapeFromTriangles(positions, triangles, { name, colorId, offset = [0, 0, 0] }) {
  const n = positions.length / 3;
  if (!n || triangles.length < 3) return null;
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const w = maxX - minX, h = maxY - minY, d = maxZ - minZ;
  if (!(w > 1e-6 && h > 1e-6 && d > 1e-6)) return null;
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const local = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    local[i * 3] = positions[i * 3] - cx;
    local[i * 3 + 1] = positions[i * 3 + 1] - cy;
    local[i * 3 + 2] = positions[i * 3 + 2] - minZ;
  }
  const tris = triangles instanceof Uint32Array ? triangles : Uint32Array.from(triangles);
  const t0 = performance.now();
  const outline = meshSilhouette(local, tris, { upOnly: isClosed(tris) });
  const norm = (ring) => ring.map(([x, y]) => [x / w, y / h]);
  const pieces = outline.map((pc) => ({ outer: norm(pc.outer), holes: pc.holes.map(norm) }));
  const meshId = addMesh(local, tris);
  log.info(`${name}: ${tris.length / 3} triangles, ${w.toFixed(1)} × ${h.toFixed(1)} × ${d.toFixed(1)} mm, outline in ${Math.round(performance.now() - t0)} ms`);
  return {
    id: newId(),
    name,
    type: 'mesh',
    x: cx + offset[0],
    y: cy + offset[1],
    width: w,
    height: h,
    rotation: 0,
    colorId,
    visible: true,
    z: minZ + offset[2],
    thickness: d,
    restsOn: null,
    groupId: null,
    params: { meshId, natural: { w, h, d }, pieces, triangles: tris.length / 3 },
  };
}
