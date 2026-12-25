// Main-thread side of the CAD worker: turns messages into promises.
import { createLogger } from '../core/log.js';
import { getMesh } from '../core/meshStore.js';

const log = createLogger('cad');
const worker = new Worker(new URL('./cadWorker.js', import.meta.url), { type: 'module' });
const pending = new Map();
let nextId = 1;

worker.onmessage = (ev) => {
  const { id, ok, result, error } = ev.data;
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  ok ? p.resolve(result) : p.reject(new Error(error));
};

const sentMeshes = new Set(); // mesh ids the worker already holds

worker.onerror = (ev) => {
  log.error('worker failed', ev.message);
  sentMeshes.clear();
  for (const p of pending.values()) p.reject(new Error(ev.message || 'CAD worker failed'));
  pending.clear();
};

function request(type, payload = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, type, ...payload });
  });
}

// The meshes these shapes use that the worker doesn't have yet.
function newMeshes(shapes) {
  const meshes = {};
  for (const s of shapes) {
    const id = s.type === 'mesh' ? s.params.meshId : null;
    if (!id || sentMeshes.has(id) || meshes[id]) continue;
    const m = getMesh(id);
    if (m) { meshes[id] = { positions: m.positions, triangles: m.triangles }; sentMeshes.add(id); }
  }
  return meshes;
}

export const cad = {
  init: () => request('init'),
  // shapes: plain shape objects with resolved base height `z`; quality: 'preview' | 'export'
  // Mesh data travels once per mesh; later builds only name it.
  buildModel: (shapes, quality = 'preview') => request('buildModel', { shapes, quality, meshes: newMeshes(shapes) }),
  // Builds these shapes and cuts them in two (see split.js).
  split: (shapes, axis, at, pegs) => request('split', { shapes, axis, at, pegs, meshes: newMeshes(shapes) }),
};
