// File menu: New, Open, Save, Save As. Uses the browser's file picker (Edge/Chrome) so Save
// writes back to the same file; falls back to download/upload where that isn't available.
import { appState, setState, subscribe } from '../core/appState.js';
import { newDocument, replaceDocument } from '../core/document.js';
import { serializeProject, parseProject } from '../io/projectFile.js';
import { createLogger } from '../core/log.js';
import { exportSVG } from './exportFlow.js';
import { openShortcuts } from './shortcuts.js';

const log = createLogger('file');
const PICKER_TYPES = [{ description: 'LayerForge project', accept: { 'application/json': ['.lfp'] } }];
const canPick = typeof window.showSaveFilePicker === 'function' && typeof window.showOpenFilePicker === 'function';

export function initFileMenu({ setStatus, onImport, onTemplates, onTour }) {
  const btn = document.getElementById('btnFileMenu');
  const menu = document.getElementById('fileMenu');
  const nameEl = document.getElementById('docName');
  const fileInput = document.getElementById('openFileInput');

  const open = () => { menu.hidden = false; btn.setAttribute('aria-expanded', 'true'); };
  const close = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
  btn.addEventListener('click', (e) => { e.stopPropagation(); menu.hidden ? open() : close(); });
  document.addEventListener('click', (e) => { if (!menu.contains(e.target)) close(); });
  menu.addEventListener('click', (e) => {
    const cmd = e.target.closest('[data-cmd]')?.dataset.cmd;
    if (!cmd) return;
    close();
    commands[cmd]();
  });

  function confirmDiscard() {
    return !appState.doc.dirty || confirm('Your project has unsaved changes. Discard them?');
  }

  async function doNew() {
    if (!confirmDiscard()) return;
    newDocument();
    setStatus('New project');
  }

  async function doOpen() {
    if (!confirmDiscard()) return;
    try {
      if (canPick) {
        const [handle] = await window.showOpenFilePicker({ types: PICKER_TYPES, multiple: false });
        const file = await handle.getFile();
        loadText(await file.text(), file.name, handle);
      } else {
        fileInput.value = '';
        fileInput.click();
      }
    } catch (err) {
      if (err.name !== 'AbortError') fail('Could not open the file', err);
    }
  }

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (file) loadText(await file.text(), file.name, null);
  });

  function loadText(text, fileName, handle) {
    try {
      const { doc, plate, skipped, layersMade } = parseProject(text, fileName);
      doc.fileHandle = handle;
      if (plate) setState({ plate });
      replaceDocument(doc);
      setStatus(`Opened ${fileName}${layersMade ? ` · sorted its shapes into ${layersMade} layer(s) by height` : ''}${skipped.length ? ` · skipped ${skipped.length} unreadable shape(s)` : ''}`);
      if (skipped.length) log.warn('skipped shapes', skipped);
    } catch (err) {
      fail(err.message, err);
    }
  }

  async function doSave() {
    if (!appState.doc.fileHandle) return doSaveAs();
    try {
      await writeTo(appState.doc.fileHandle);
      markSaved(appState.doc.fileHandle.name);
    } catch (err) {
      if (err.name !== 'AbortError') fail('Could not save the project', err);
    }
  }

  async function doSaveAs() {
    const suggested = `${appState.doc.name || 'Untitled'}.lfp`;
    try {
      if (canPick) {
        const handle = await window.showSaveFilePicker({ suggestedName: suggested, types: PICKER_TYPES });
        await writeTo(handle);
        appState.doc.fileHandle = handle;
        markSaved(handle.name);
      } else {
        const name = prompt('Save project as:', suggested);
        if (!name) return;
        const fileName = /\.lfp$/i.test(name) ? name : `${name}.lfp`;
        download(serializeProject(appState.doc), fileName);
        markSaved(fileName);
      }
    } catch (err) {
      if (err.name !== 'AbortError') fail('Could not save the project', err);
    }
  }

  async function writeTo(handle) {
    const writable = await handle.createWritable();
    await writable.write(serializeProject(appState.doc));
    await writable.close();
  }

  function download(text, fileName) {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: fileName });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function markSaved(fileName) {
    appState.doc.name = fileName.replace(/\.lfp$/i, '');
    appState.doc.dirty = false;
    setState({ docVersion: appState.docVersion + 1 });
    setStatus(`Saved ${fileName}`);
    log.info(`saved ${fileName}`);
  }

  function fail(message, err) {
    log.error(message, err);
    setStatus(message, true);
    alert(message);
  }

  function refreshName() {
    const d = appState.doc;
    nameEl.textContent = `${d.name}${d.dirty ? ' •' : ''}`;
    nameEl.title = d.dirty ? 'Unsaved changes' : 'All changes saved';
    document.title = `${d.dirty ? '• ' : ''}${d.name} · LayerForge`;
  }
  subscribe((s, patch) => { if ('docVersion' in patch || 'doc' in patch) refreshName(); });
  refreshName();

  window.addEventListener('beforeunload', (e) => {
    if (appState.doc.dirty) { e.preventDefault(); e.returnValue = ''; }
  });

  const commands = {
    new: doNew, open: doOpen, save: doSave, saveAs: doSaveAs, import: () => onImport?.(),
    template: () => onTemplates?.(confirmDiscard), tour: () => onTour?.(), shortcuts: openShortcuts,
    exportSvg: () => exportSVG({ setStatus }).catch((err) => fail('Could not export the SVG', err)),
  };
  return commands;
}
