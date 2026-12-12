// Runs the tracing engine in a background worker so the page stays responsive.
// The engine is plain (non-module) script text, so the worker is built from it as a blob.
import engineSrc from './potraceEngine.js?raw';
import { createLogger } from '../core/log.js';

const log = createLogger('vectorize');

const workerMain = `
self.onmessage = (e) => {
  const { id, img, opts } = e.data;
  try {
    const r = Vectorizer.vectorize(img, opts, (m) => self.postMessage({ id, progress: m }));
    for (const l of r.layers) l.d = Vectorizer.layerD(l);
    self.postMessage({ id, result: r });
  } catch (err) { self.postMessage({ id, error: String(err && err.message || err) }); }
};`;

let worker = null;
let jobId = 0;
const jobs = new Map();

function getWorker() {
  if (worker) return worker;
  const url = URL.createObjectURL(new Blob([engineSrc, workerMain], { type: 'text/javascript' }));
  worker = new Worker(url);
  worker.onmessage = (e) => {
    const { id, progress, result, error } = e.data;
    const job = jobs.get(id);
    if (!job) return;
    if (progress) { job.onProgress?.(progress); return; }
    jobs.delete(id);
    if (error) job.reject(new Error(error));
    else job.resolve(result);
  };
  worker.onerror = (e) => {
    log.error('tracing worker failed', e.message);
    for (const j of jobs.values()) j.reject(new Error(e.message || 'Tracing failed'));
    jobs.clear();
    worker = null;
  };
  return worker;
}

// img: { data: Uint8ClampedArray (RGBA), width, height } (its buffer is handed to the worker).
// Only the newest job matters: older ones still finish but report `stale: true`.
export function traceImage(img, opts, onProgress) {
  const id = ++jobId;
  return new Promise((resolve, reject) => {
    jobs.set(id, { resolve: (r) => resolve({ ...r, stale: id !== jobId }), reject, onProgress: (m) => id === jobId && onProgress?.(m) });
    getWorker().postMessage({ id, img, opts }, [img.data.buffer]);
  });
}
