// Keeps the 3D preview in step with the design: rebuilds (debounced) when the design changes
// while the 3D tab is open, and never runs two builds at once.
import { appState, setState, subscribe } from '../core/appState.js';
import { resolveHeights } from '../core/document.js';
import { colorHex } from '../core/colors.js';
import { cad } from './cadClient.js';
import { createLogger } from '../core/log.js';

const log = createLogger('model');

// Visible shapes, bottom of the stack first, with their resolved base heights.
export function modelShapes() {
  const heights = resolveHeights();
  return appState.doc.shapes
    .filter((s) => s.visible)
    .map((s) => ({ ...structuredClone(s), z: heights.get(s.id) ?? 0 }));
}

export function createPreviewBuilder({ viewport, onResult, onError }) {
  let running = false;
  let again = false;
  let timer = null;
  let builtVersion = -1;

  async function run() {
    if (running) { again = true; return; }
    running = true;
    const version = appState.docVersion;
    setState({ preview: { ...appState.preview, status: 'building' } });
    try {
      const result = await cad.buildModel(modelShapes(), 'preview');
      viewport.setParts(result.parts, colorHex);
      builtVersion = version;
      setState({ preview: { status: 'ready', ...result.stats, problems: result.problems } });
      onResult?.(result);
      log.info('preview built', result.stats, result.problems.length ? result.problems : '');
    } catch (err) {
      log.error('preview failed', err);
      setState({ preview: { ...appState.preview, status: 'error' } });
      onError?.(err);
    } finally {
      running = false;
      if (again) { again = false; run(); }
    }
  }

  function schedule(delay = 250) {
    clearTimeout(timer);
    timer = setTimeout(run, delay);
  }

  subscribe((state, patch) => {
    if (state.mode !== 'view3d') return;
    if ('mode' in patch && builtVersion !== state.docVersion) schedule(0);
    else if ('docVersion' in patch || 'colorsVersion' in patch) schedule();
  });

  return { rebuild: () => schedule(0) };
}
