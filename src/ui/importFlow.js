// Import: SVG drawings, PNG/JPG pictures (traced into colored shapes), STL/3MF models and
// easyCAD3D projects. Reached from the Import button, File > Import… (Ctrl+I) or by dropping
// files on the window. Every import is one undo step.
import { addImportedShapes, baseName } from '../io/importCommon.js';
import { readE3D } from '../io/e3dImport.js';
import { readSTL, read3MF, modelShapes } from '../io/modelImport.js';
import { svgImportDialog, imageImportDialog, IMAGE_TYPES } from './importDialogs.js';
import { createLogger } from '../core/log.js';

const log = createLogger('importFlow');
// Lets the status message paint before a long, blocking read.
const paint = () => new Promise((r) => setTimeout(r, 30));
const ACCEPT = '.svg,.png,.jpg,.jpeg,.webp,.bmp,.gif,.stl,.3mf,.e3d';

export function initImport({ setStatus }) {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: ACCEPT, multiple: true, hidden: true });
  document.body.appendChild(input);
  input.addEventListener('change', async () => {
    const files = [...(input.files || [])];
    input.value = '';
    for (const f of files) await importFile(f);
  });

  async function importFile(file) {
    const name = file.name || 'file';
    const t0 = performance.now();
    try {
      let added = [];
      let extra = '';
      if (/\.svg$/i.test(name) || file.type === 'image/svg+xml') {
        const r = await svgImportDialog(await file.text(), name);
        if (!r) return setStatus('Import cancelled');
        added = addImportedShapes(r.shapes, { groupName: baseName(name), groups: r.groups });
      } else if (IMAGE_TYPES.test(name) || /^image\//.test(file.type)) {
        const r = await imageImportDialog(file, name);
        if (!r) return setStatus('Import cancelled');
        added = addImportedShapes(r.shapes, { groupName: baseName(name), groups: r.groups, oneColorLayer: true, ...(r.grouped ? {} : { groupName: null, layerName: baseName(name) }) });
      } else if (/\.e3d$/i.test(name)) {
        setStatus(`Reading ${name}…`);
        await paint();
        const r = readE3D(new Uint8Array(await file.arrayBuffer()), name);
        added = addImportedShapes(r.shapes, { groups: r.groups });
        extra = r.warnings.join(' · ');
      } else if (/\.stl$/i.test(name)) {
        setStatus(`Reading ${name}…`);
        await paint();
        const mesh = readSTL(new Uint8Array(await file.arrayBuffer()));
        const { shapes } = modelShapes([{ name: baseName(name), ...mesh, hex: null, itemIndex: 0 }], name);
        added = addImportedShapes(shapes, {});
      } else if (/\.3mf$/i.test(name)) {
        setStatus(`Reading ${name}…`);
        await paint();
        const r = read3MF(new Uint8Array(await file.arrayBuffer()));
        const { shapes, groups } = modelShapes(r.parts, name);
        added = addImportedShapes(shapes, { groups });
        extra = r.warnings.join(' · ');
      } else if (/\.lfp$/i.test(name)) {
        return setStatus('That is a LayerForge project: use File > Open to open it', true);
      } else {
        return setStatus(`${name}: LayerForge can import SVG, PNG, JPG, STL, 3MF and .e3d files`, true);
      }
      if (!added.length) return setStatus(`${name}: nothing could be imported`, true);
      const secs = ((performance.now() - t0) / 1000).toFixed(1);
      const notes = [added.layerNote, extra].filter(Boolean).join(' · ');
      setStatus(`Imported ${name}: ${added.length} shape(s) · ${secs} s${notes ? ` · ${notes}` : ''}`, false);
      if (extra) log.warn(extra);
    } catch (err) {
      log.error(`import of ${name} failed`, err);
      setStatus(err.message || `Could not import ${name}`, true);
      alert(err.message || `Could not import ${name}`);
    }
  }

  // Drop files anywhere on the window.
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', (e) => { if (hasFiles(e)) { depth++; document.body.classList.add('drop-hot'); } });
  window.addEventListener('dragleave', (e) => { if (hasFiles(e) && --depth <= 0) { depth = 0; document.body.classList.remove('drop-hot'); } });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', async (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth = 0;
    document.body.classList.remove('drop-hot');
    for (const f of [...e.dataTransfer.files]) await importFile(f);
  });

  const open = () => input.click();
  document.getElementById('btnImport')?.addEventListener('click', open);
  return { open, importFile };
}
