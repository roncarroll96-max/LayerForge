// Export 3MF (and SVG, below). 3MF: build at export quality, warn about problems (export is still allowed), save.
import { appState } from '../core/appState.js';
import { findColor } from '../core/colors.js';
import { modelShapes } from '../cad/modelBuilder.js';
import { cad } from '../cad/cadClient.js';
import { build3MF } from '../io/threeMF.js';
import { buildSVG, svgShapes } from '../io/svgExport.js';
import { createLogger } from '../core/log.js';

const log = createLogger('export');
const canPick = typeof window.showSaveFilePicker === 'function';

export async function export3MF({ setStatus }) {
  const shapes = modelShapes({ forExport: true });
  if (!shapes.length) {
    alert('There is nothing to export yet: draw a shape, or show hidden shapes and layers.');
    return;
  }
  const hiddenLayers = appState.doc.layers.filter((l) => !l.visible && appState.doc.shapes.some((s) => s.layerId === l.id));
  const fileName = `${appState.doc.name || 'Untitled'}.3mf`;

  // Ask where to save first, while the click still counts as a user action for the browser.
  let handle = null;
  if (canPick) {
    try {
      handle = await window.showSaveFilePicker({
        suggestedName: fileName,
        types: [{ description: '3MF print file', accept: { 'model/3mf': ['.3mf'] } }],
      });
    } catch (err) {
      if (err.name === 'AbortError') return;
      throw err;
    }
  }

  setStatus('Building 3MF…');
  const t0 = performance.now();
  let result;
  try {
    result = await cad.buildModel(shapes, 'export');
  } catch (err) {
    log.error(err);
    setStatus(`Export failed: ${err.message}`, true);
    alert(`Export failed: ${err.message}`);
    return;
  }

  if (result.problems.length) {
    const list = result.problems.map((p) => `• ${p.name} ${p.message}`).join('\n');
    if (!confirm(`Please check these before printing:\n\n${list}\n\nExport anyway?`)) {
      setStatus('Export cancelled');
      return;
    }
  }
  if (!result.parts.length) {
    alert('Nothing could be exported: none of the shapes could be made solid.');
    return;
  }

  // Part names = filament names; disambiguate duplicates with the brand.
  const named = result.parts.map((p) => {
    const c = findColor(p.colorId);
    return { ...p, name: c?.name || p.colorId, brand: c?.brand || '', hex: c?.hex || '#BBBBBB' };
  });
  for (const p of named) {
    if (named.filter((q) => q.name === p.name).length > 1) p.name = `${p.name} (${p.brand})`;
  }

  const bytes = build3MF(named, {
    title: appState.doc.name || 'LayerForge design',
    appName: `LayerForge ${appState.version}`,
    offset: [appState.plate.width / 2, appState.plate.depth / 2],
  });

  try {
    if (handle) {
      const w = await handle.createWritable();
      await w.write(bytes);
      await w.close();
    } else {
      const url = URL.createObjectURL(new Blob([bytes], { type: 'model/3mf' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: fileName });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    }
  } catch (err) {
    log.error(err);
    setStatus(`Could not save the 3MF: ${err.message}`, true);
    return;
  }

  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  const savedName = handle?.name || fileName;
  const left = hiddenLayers.length ? ` · left out hidden layer(s): ${hiddenLayers.map((l) => l.name).join(', ')}` : '';
  const flip = appState.doc.faceDown ? ' · face-down (flipped and mirrored)' : '';
  setStatus(`Exported ${savedName} · ${named.length} filament color(s) · ${result.stats.triangles.toLocaleString()} triangles · ${secs} s${flip}${left}`);
  log.info(`exported ${savedName}`, result.stats);
  return { bytes, parts: named, stats: result.stats };
}

// Export SVG: the design seen from above, in mm (see io/svgExport.js). Hidden shapes and layers,
// cutters and guides are left out.
export async function exportSVG({ setStatus }) {
  const text = buildSVG();
  if (!text) {
    alert('There is nothing to export yet: draw a shape, or show hidden shapes and layers.');
    return;
  }
  const fileName = `${appState.doc.name || 'Untitled'}.svg`;
  let savedName = fileName;
  try {
    if (canPick) {
      const handle = await window.showSaveFilePicker({
        suggestedName: fileName,
        types: [{ description: 'SVG image', accept: { 'image/svg+xml': ['.svg'] } }],
      });
      const w = await handle.createWritable();
      await w.write(text);
      await w.close();
      savedName = handle.name;
    } else {
      const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: fileName });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    }
  } catch (err) {
    if (err.name === 'AbortError') return;
    log.error(err);
    setStatus(`Could not save the SVG: ${err.message}`, true);
    return;
  }
  const count = svgShapes().length;
  setStatus(`Exported ${savedName} · ${count} shape(s), actual size in mm`);
  log.info(`exported ${savedName}`);
}
