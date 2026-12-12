// The single source of truth for the running app. Modules read from it and change it only
// through setState(), so anything that cares can subscribe to changes.
import pkg from '../../package.json';

export const appState = {
  version: pkg.version,
  mode: 'view3d',          // 'design2d' | 'revolve' | 'view3d'
  plate: { width: 256, depth: 256 }, // mm (spec default, changeable later)
  engine: {
    status: 'loading',     // 'loading' | 'ready' | 'error'
    loadMs: null,
    error: null,
  },
  currentFilament: null,   // id of the selected palette color
};

const listeners = new Set();

export function setState(patch) {
  Object.assign(appState, patch);
  for (const fn of listeners) fn(appState, patch);
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
