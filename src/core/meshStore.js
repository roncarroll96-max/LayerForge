// Triangle meshes for imported models (STL, 3MF, non-flat .e3d parts). The heavy data lives
// here, outside the document, so undo snapshots stay small: a mesh shape only stores its meshId.
// Positions are local: centred on X/Y, bottom at Z = 0, in the model's original millimetres.
import { createLogger } from './log.js';

const log = createLogger('meshStore');
const meshes = new Map(); // id -> { positions: Float32Array, triangles: Uint32Array, size: [w, h, d] }
let seq = 0;

export function addMesh(positions, triangles, id = null) {
  const meshId = id || `m${Date.now().toString(36)}${(seq++).toString(36)}`;
  const size = [0, 1, 2].map((k) => {
    let lo = Infinity, hi = -Infinity;
    for (let i = k; i < positions.length; i += 3) { if (positions[i] < lo) lo = positions[i]; if (positions[i] > hi) hi = positions[i]; }
    return hi - lo;
  });
  meshes.set(meshId, { positions, triangles, size });
  return meshId;
}

export const getMesh = (id) => meshes.get(id) || null;

// ---------- project files: base64 of the raw little-endian arrays ----------
function toBase64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromBase64(b64) {
  const s = atob(b64);
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8;
}

// The meshes a document uses, ready for JSON.
export function meshesForDoc(doc) {
  const out = {};
  for (const s of doc.shapes) {
    if (s.type !== 'mesh' || out[s.params.meshId]) continue;
    const m = meshes.get(s.params.meshId);
    if (!m) continue;
    out[s.params.meshId] = {
      positions: toBase64(new Uint8Array(m.positions.buffer, m.positions.byteOffset, m.positions.byteLength)),
      triangles: toBase64(new Uint8Array(m.triangles.buffer, m.triangles.byteOffset, m.triangles.byteLength)),
    };
  }
  return out;
}

// Loads meshes from a project file; returns the ids that loaded.
export function loadMeshes(data) {
  const ok = new Set();
  for (const [id, m] of Object.entries(data || {})) {
    try {
      const p = fromBase64(m.positions), t = fromBase64(m.triangles);
      const positions = new Float32Array(p.buffer, 0, p.length / 4);
      const triangles = new Uint32Array(t.buffer, 0, t.length / 4);
      if (positions.length % 3 || triangles.length % 3 || triangles.some((v) => v >= positions.length / 3)) throw new Error('bad sizes');
      addMesh(positions, triangles, id);
      ok.add(id);
    } catch (err) {
      log.warn(`mesh ${id} could not be read`, err);
    }
  }
  return ok;
}
