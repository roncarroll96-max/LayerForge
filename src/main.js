// LayerForge entry point: builds the shell, views and panels, then starts the CAD engine.
import { appState, setState, subscribe } from './core/appState.js';
import { undo, redo, canUndo, canRedo, setSelection, newDocument, replaceDocument } from './core/document.js';
import { createLogger } from './core/log.js';
import { initShell, setStatus, setHint, setEngineStatus, setCursorPos } from './ui/shell.js';
import { createCanvas2D } from './view2d/canvas2d.js';
import { TOOL_INFO } from './view2d/tools2d.js';
import { createViewport } from './view3d/viewport.js';
import { initEdit3d } from './view3d/edit3d.js';
import { initToolStrip } from './ui/toolStrip.js';
import { initBooleanTools, initBooleanBar } from './ui/booleanTools.js';
import { makeMovable } from './ui/movableBar.js';
import { initNodeBar } from './ui/nodeBar.js';
import { initPropertiesPanel } from './ui/propertiesPanel.js';
import { initObjectsPanel } from './ui/objectsPanel.js';
import { initPanelResize } from './ui/panelResize.js';
import { initPanelTabs } from './ui/panelTabs.js';
import { initPaletteBar } from './ui/paletteBar.js';
import { initFileMenu } from './ui/fileMenu.js';
import { initRecovery } from './io/recovery.js';
import { initRevolvePanel } from './ui/revolvePanel.js';
import { openTemplatePicker } from './ui/templatePicker.js';
import { startTour, maybeStartTour } from './ui/tour.js';
import { shapesBBox } from './core/geometry.js';
import { initKeyboard } from './ui/keyboard.js';
import { initImport } from './ui/importFlow.js';
import { export3MF } from './ui/exportFlow.js';
import { createPreviewBuilder, explodeOffsets } from './cad/modelBuilder.js';
import { cad } from './cad/cadClient.js';
import { restoreInstalledFonts } from './text/fonts.js';

const log = createLogger('main');

initShell();
const view2d = createCanvas2D(document.getElementById('canvas2d'), { onCursor: setCursorPos, onHint: setHint });
setHint(TOOL_INFO[appState.tool].hint);
initToolStrip(document.getElementById('toolStrip'), {
  onFit: () => view2d.fitPlate(),
  afterTools: (strip) => initBooleanTools(strip, strip.parentElement),
});
initBooleanBar(document.getElementById('toolStrip').parentElement, TOOL_INFO);
makeMovable(document.getElementById('toolStrip'), 'layerforge.toolStripPos', { vertical: true });
makeMovable(document.querySelector('.boolean-bar'), 'layerforge.booleanBarPos');
makeMovable(initNodeBar(document.getElementById('toolStrip').parentElement), 'layerforge.nodeBarPos', { vertical: true });
// The 3D view's toolbars: view controls, editing tools and Add shapes.
makeMovable(document.getElementById('viewBar'), 'layerforge.viewBar3dPos');
makeMovable(document.querySelector('.tool3d-bar'), 'layerforge.toolBar3dPos');
makeMovable(document.querySelector('.add3d-bar'), 'layerforge.addBar3dPos');
initPropertiesPanel(document.getElementById('propsPanel'), document.getElementById('propsTitle'));
initObjectsPanel(document.getElementById('objectsList'), document.getElementById('objectsToolbar'));
const appEl = document.getElementById('app');
initPanelResize(appEl, { panel: document.querySelector('.panel-right'), side: 'right', key: 'layerforge.sideWidth', label: 'Properties and Layers', standard: 300 });
initPanelTabs(document.querySelector('.panel-right'));
initPaletteBar();
initRevolvePanel(document.getElementById('revolvePanel'));
const importer = initImport({ setStatus });
const confirmUnsaved = () => !appState.doc.dirty || confirm('Your project has unsaved changes. Discard them?');
const openTemplates = (confirmDiscard = confirmUnsaved) => openTemplatePicker({
  confirmDiscard, setStatus, onLoaded: (doc) => requestAnimationFrame(() => view2d.fitBox(shapesBBox(doc.shapes))),
});
const tourOptions = { onTemplates: () => openTemplates() };
const fileCommands = initFileMenu({ setStatus, onImport: importer.open, onTemplates: openTemplates, onTour: () => startTour(tourOptions) });
// The tour waits for the recovery question, if there is one.
initRecovery({ setStatus }).finally(() => setTimeout(() => maybeStartTour(tourOptions), 400));
initKeyboard({ fileCommands, view2d });

restoreInstalledFonts(); // no prompt: only if permission was given before

const viewport = createViewport(document.getElementById('viewport3d'), appState.plate);
initEdit3d(viewport, document.getElementById('sel3d'));
for (const b of document.querySelectorAll('[data-view3d]')) b.addEventListener('click', () => viewport.setView(b.dataset.view3d));
document.getElementById('xrayToggle').addEventListener('change', (e) => viewport.setXray(e.target.checked));
// Exploded view: layers lift apart by the gap (a view only; the export never changes).
const explodeToggle = document.getElementById('explodeToggle');
const explodeGap = document.getElementById('explodeGap');
const explodeLabel = document.getElementById('explodeGapLabel');
function applyExplode() {
  const { on, gap } = appState.exploded;
  explodeGap.disabled = !on;
  explodeLabel.textContent = `${gap} mm`;
  viewport.setLift(on ? explodeOffsets(gap) : new Map());
}
explodeToggle.addEventListener('change', () => setState({ exploded: { ...appState.exploded, on: explodeToggle.checked } }));
explodeGap.addEventListener('input', () => setState({ exploded: { ...appState.exploded, gap: Number(explodeGap.value) } }));
subscribe((s, patch) => { if ('exploded' in patch || 'docVersion' in patch || 'soloLayerId' in patch) applyExplode(); });
subscribe((s, patch) => { if ('plate' in patch) viewport.setPlate(s.plate); });

// ---------- undo / redo buttons ----------
const btnUndo = document.getElementById('btnUndo');
const btnRedo = document.getElementById('btnRedo');
btnUndo.addEventListener('click', undo);
btnRedo.addEventListener('click', redo);
subscribe((s, patch) => {
  if ('historyVersion' in patch) { btnUndo.disabled = !canUndo(); btnRedo.disabled = !canRedo(); }
});

// ---------- 3D preview ----------
const statsEl = document.getElementById('previewStats');
const problemsEl = document.getElementById('previewProblems');
createPreviewBuilder({ viewport, onResult: () => applyExplode(), onError: (err) => setStatus(`3D preview failed: ${err.message}`, true) });

function renderPreviewInfo() {
  const p = appState.preview;
  const rows = p.status === 'building' && !p.shapes
    ? [['Status', 'Building…']]
    : [
      ['Status', p.status === 'building' ? 'Updating…' : p.status === 'error' ? 'Failed' : p.status === 'ready' ? 'Up to date' : 'Waiting'],
      ['Shapes', String(p.shapes)],
      ['Filament colors', String(p.colors)],
      ['Triangles', p.triangles.toLocaleString()],
      ['Build time', `${p.buildMs} ms`],
    ];
  statsEl.replaceChildren(...rows.flatMap(([k, v]) => {
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    return [dt, dd];
  }));
  problemsEl.replaceChildren();
  if (p.problems?.length) {
    const box = document.createElement('div');
    box.className = 'problems';
    const h = document.createElement('strong');
    h.textContent = `Printing problems (${p.problems.length})`;
    box.appendChild(h);
    for (const pr of p.problems) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'problem-item';
      b.textContent = `${pr.name} ${pr.message}`;
      b.title = 'Show me: select this shape in the 2D view';
      b.addEventListener('click', () => { if (pr.id) { setState({ mode: 'design2d' }); setSelection([pr.id]); } });
      box.appendChild(b);
    }
    problemsEl.appendChild(box);
  }
}
subscribe((s, patch) => { if ('preview' in patch) renderPreviewInfo(); });
renderPreviewInfo();

// ---------- export ----------
async function runExport() {
  try { await export3MF({ setStatus }); } catch (err) { log.error(err); setStatus(`Export failed: ${err.message}`, true); }
}
document.getElementById('btnExport').addEventListener('click', runExport);

// Development-only handle for testing from the browser console; not included in built versions.
if (import.meta.env.DEV) window.layerforge = { appState, setState, setSelection, newDocument, replaceDocument, view2d, export3MF, cad, importer };

// ---------- CAD engine ----------
cad.init()
  .then(({ loadMs }) => {
    setState({ engine: { status: 'ready', loadMs, error: null } });
    setEngineStatus(`Engine ready · ${(loadMs / 1000).toFixed(1)} s`, 'ready');
  })
  .catch((err) => {
    log.error('engine failed to load', err);
    setState({ engine: { status: 'error', loadMs: null, error: err.message } });
    setEngineStatus('Engine failed', 'error');
    setStatus(`CAD engine failed to load: ${err.message}`, true);
  });
