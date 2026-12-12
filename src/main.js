// LayerForge entry point: builds the shell, views and panels, then starts the CAD engine.
import { appState, setState } from './core/appState.js';
import { colorHex } from './core/colors.js';
import { createLogger } from './core/log.js';
import { initShell, setStatus, setHint, setEngineStatus, setCursorPos } from './ui/shell.js';
import { createCanvas2D } from './view2d/canvas2d.js';
import { TOOL_INFO } from './view2d/tools2d.js';
import { createViewport } from './view3d/viewport.js';
import { initToolStrip } from './ui/toolStrip.js';
import { initPropertiesPanel } from './ui/propertiesPanel.js';
import { initObjectsPanel } from './ui/objectsPanel.js';
import { initPaletteBar } from './ui/paletteBar.js';
import { initFileMenu } from './ui/fileMenu.js';
import { initKeyboard } from './ui/keyboard.js';
import { cad } from './cad/cadClient.js';

const log = createLogger('main');

initShell();
const view2d = createCanvas2D(document.getElementById('canvas2d'), { onCursor: setCursorPos, onHint: setHint });
setHint(TOOL_INFO[appState.tool].hint);
initToolStrip(document.getElementById('toolStrip'), { onFit: () => view2d.fitPlate() });
initPropertiesPanel(document.getElementById('propsPanel'), document.getElementById('propsTitle'));
initObjectsPanel(document.getElementById('objectsList'), document.getElementById('objectsToolbar'));
initPaletteBar();
const fileCommands = initFileMenu({ setStatus });
initKeyboard({ fileCommands, view2d });

const viewport = createViewport(document.getElementById('viewport3d'), appState.plate);

// Development-only handle for testing from the browser console; not included in built versions.
if (import.meta.env.DEV) window.layerforge = { appState, view2d };

// ---------- CAD engine test (3D tab) ----------
const btnBuild = document.getElementById('btnBuildTest');
const statsEl = document.getElementById('engineStats');
let lastLoadMs = null;

function showStats(rows) {
  statsEl.replaceChildren();
  for (const [label, value, cls] of rows) {
    const dt = document.createElement('dt'); dt.textContent = label;
    const dd = document.createElement('dd'); dd.textContent = value;
    if (cls) dd.className = cls;
    statsEl.append(dt, dd);
  }
}

const grade = (ms, good, ok) => (ms <= good ? 'good' : ms <= ok ? 'slow' : 'bad');

async function buildTest() {
  btnBuild.disabled = true;
  try {
    const t0 = performance.now();
    const { parts, stats } = await cad.buildTest();
    const totalMs = Math.round(performance.now() - t0);
    viewport.setParts(parts, colorHex);
    showStats([
      ['Engine load', `${(lastLoadMs / 1000).toFixed(2)} s`, grade(lastLoadMs, 4000, 10000)],
      ['Build (CAD)', `${stats.buildMs} ms`, grade(stats.buildMs, 300, 1500)],
      ['Mesh for display', `${stats.meshMs} ms`, grade(stats.meshMs, 200, 1000)],
      ['Round trip', `${totalMs} ms`, grade(totalMs, 600, 2500)],
      ['Triangles', stats.triangles.toLocaleString()],
      ['Volume', `${stats.volume.toFixed(0)} mm³`],
    ]);
    log.info('test part stats', stats, `round trip ${totalMs} ms`);
  } catch (err) {
    log.error(err);
    setStatus(`Engine test failed: ${err.message}`, true);
  } finally {
    btnBuild.disabled = false;
  }
}

btnBuild.addEventListener('click', buildTest);

cad.init()
  .then(({ loadMs }) => {
    lastLoadMs = loadMs;
    setState({ engine: { status: 'ready', loadMs, error: null } });
    setEngineStatus(`Engine ready · ${(loadMs / 1000).toFixed(1)} s`, 'ready');
    return buildTest();
  })
  .catch((err) => {
    log.error('engine failed to load', err);
    setState({ engine: { status: 'error', loadMs: null, error: err.message } });
    setEngineStatus('Engine failed', 'error');
    setStatus(`CAD engine failed to load: ${err.message}`, true);
  });
