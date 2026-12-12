// Main-thread side of the CAD worker: turns messages into promises.
import { createLogger } from '../core/log.js';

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

worker.onerror = (ev) => {
  log.error('worker failed', ev.message);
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

export const cad = {
  init: () => request('init'),
  // shapes: plain shape objects with resolved base height `z`; quality: 'preview' | 'export'
  buildModel: (shapes, quality = 'preview') => request('buildModel', { shapes, quality }),
};
