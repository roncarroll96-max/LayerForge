// LayerForge entry point: builds the shell, the two views, and starts the CAD engine.
import { appState, setState } from './core/appState.js';
import { findColor } from './core/palettes.js';
import { createLogger } from './core/log.js';
import { initShell, setStatus } from './ui/shell.js';
import { createCanvas2D } from './view2d/canvas2d.js';
import { createViewport } from './view3d/viewport.js';
import { cad } from './cad/cadClient.js';

const log = createLogger('main');

initShell();
createCanvas2D(document.getElementById('canvas2d'), appState.plate);
const viewport = createViewport(document.getElementById('viewport3d'), appState.plate);

const btnBuild = document.getElementById('btnBuildTest');
const statsEl = document.getElementById('engineStats');

function showStats(rows) {
  statsEl.replaceChildren();
  for (const [label, value, cls] of rows) {
    const dt = document.createElement('dt'); dt.textContent = label;
    const dd = document.createElement('dd'); dd.textContent = value;
    if (cls) dd.className = cls;
    statsEl.append(dt, dd);
  }
}

// Rough speed grades so the user can judge the engine at a glance.
const grade = (ms, good, ok) => (ms <= good ? 'good' : ms <= ok ? 'slow' : 'bad');

let lastLoadMs = null;

async function buildTest() {
  btnBuild.disabled = true;
  setStatus('Building test part…');
  try {
    const t0 = performance.now();
    const { parts, stats } = await cad.buildTest();
    const totalMs = Math.round(performance.now() - t0);
    viewport.setParts(parts, (id) => findColor(id)?.hex);
    showStats([
      ['Engine load', `${(lastLoadMs / 1000).toFixed(2)} s`, grade(lastLoadMs, 4000, 10000)],
      ['Build (CAD)', `${stats.buildMs} ms`, grade(stats.buildMs, 300, 1500)],
      ['Mesh for display', `${stats.meshMs} ms`, grade(stats.meshMs, 200, 1000)],
      ['Round trip', `${totalMs} ms`, grade(totalMs, 600, 2500)],
      ['Triangles', stats.triangles.toLocaleString()],
      ['Volume', `${stats.volume.toFixed(0)} mm³`],
    ]);
    setStatus(`Test part built in ${totalMs} ms`);
    log.info('test part stats', stats, `round trip ${totalMs} ms`);
  } catch (err) {
    log.error(err);
    setStatus(`Build failed: ${err.message}`, true);
  } finally {
    btnBuild.disabled = false;
  }
}

btnBuild.addEventListener('click', buildTest);

setStatus('Loading CAD engine…');
cad.init()
  .then(({ loadMs }) => {
    lastLoadMs = loadMs;
    setState({ engine: { status: 'ready', loadMs, error: null } });
    setStatus(`CAD engine ready in ${(loadMs / 1000).toFixed(2)} s`);
    return buildTest();
  })
  .catch((err) => {
    log.error('engine failed to load', err);
    setState({ engine: { status: 'error', loadMs: null, error: err.message } });
    setStatus(`CAD engine failed to load: ${err.message}`, true);
  });
