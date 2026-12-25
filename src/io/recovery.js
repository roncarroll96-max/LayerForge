// Recovery copy: while a project has unsaved changes, a copy of it is kept in this browser
// (IndexedDB) about once a minute, and again whenever the tab is hidden or closed. If LayerForge
// closes without saving (a crash, a reload, the browser shutting down), the next start offers to
// restore it.
//
// Each tab keeps its own copy and removes only its own: saving, opening a project or starting a
// new one clears it, so a second tab never wipes the first tab's work. On start, the newest copy
// left behind is offered (if a tab is still open, its copy is newer than any on disk and it's
// offered too; restoring it in a second tab just makes a duplicate, which is harmless).
import { appState, setState, subscribe } from '../core/appState.js';
import { replaceDocument } from '../core/document.js';
import { serializeProject, parseProject } from './projectFile.js';
import { createLogger } from '../core/log.js';

const log = createLogger('recovery');
const DB = 'layerforge-recovery';
const STORE = 'copies';
const EVERY_MS = 60_000;
const tabId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

// ---------- IndexedDB, as promises ----------
let dbPromise = null;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'tabId' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}
async function run(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
const putCopy = (rec) => run('readwrite', (s) => s.put(rec));
const deleteCopy = (id) => run('readwrite', (s) => s.delete(id));
const allCopies = () => run('readonly', (s) => s.getAll());

// ---------- keeping the copy ----------
let writtenVersion = -1; // docVersion of the last copy written by this tab
let hasCopy = false;
let busy = false;

async function keep() {
  const doc = appState.doc;
  if (!doc.dirty || writtenVersion === appState.docVersion || busy) return;
  busy = true;
  const version = appState.docVersion;
  const rec = {
    tabId,
    savedAt: Date.now(),
    name: doc.name,
    shapes: doc.shapes.length,
    appVersion: appState.version,
    text: serializeProject(doc, 0),
  };
  try {
    // Keep where Save writes, too, so a restored project still saves to its file.
    try { await putCopy({ ...rec, handle: doc.fileHandle || null }); } catch { await putCopy(rec); }
    writtenVersion = version;
    hasCopy = true;
    log.info(`kept a recovery copy (${rec.shapes} shapes, ${Math.round(rec.text.length / 1024)} KB)`);
  } catch (err) {
    log.warn('could not keep a recovery copy', err);
  } finally {
    busy = false;
  }
}

async function forget() {
  if (!hasCopy) return;
  hasCopy = false;
  writtenVersion = -1;
  try { await deleteCopy(tabId); } catch (err) { log.warn('could not remove the recovery copy', err); }
}

function startKeeping() {
  setInterval(keep, EVERY_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') keep(); });
  window.addEventListener('pagehide', keep);
  // Saved, opened or new: nothing unsaved left, so this tab's copy goes.
  let wasDirty = appState.doc.dirty;
  subscribe((s, patch) => {
    if (!('docVersion' in patch) && !('doc' in patch)) return;
    const dirty = s.doc.dirty;
    if (!dirty && (wasDirty || 'doc' in patch)) forget();
    wasDirty = dirty;
  });
}

// ---------- offering it back ----------
function ago(ms) {
  const min = Math.round((Date.now() - ms) / 60_000);
  if (min < 1) return 'less than a minute ago';
  if (min < 60) return `${min} minute${min > 1 ? 's' : ''} ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} hour${h > 1 ? 's' : ''} ago`;
  return new Date(ms).toLocaleString();
}

function ask(copy, more) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'dialog recovery-dialog';
    const h = document.createElement('h3');
    h.textContent = 'Restore your unsaved work?';
    const p = document.createElement('p');
    p.className = 'hint';
    p.textContent = 'LayerForge closed before this project was saved. A recovery copy was kept:';
    const what = document.createElement('div');
    what.className = 'recovery-what';
    const name = Object.assign(document.createElement('strong'), { textContent: copy.name || 'Untitled' });
    const info = Object.assign(document.createElement('span'), {
      textContent: `${copy.shapes} shape${copy.shapes === 1 ? '' : 's'} · kept ${ago(copy.savedAt)}`,
    });
    what.append(name, info);
    const note = document.createElement('p');
    note.className = 'hint small';
    note.textContent = `Restore opens it with its changes still unsaved: save it to keep it.${more ? ` ${more} older recovery cop${more === 1 ? 'y' : 'ies'} will be removed.` : ''} Discard removes the copy for good.`;
    const actions = document.createElement('div');
    actions.className = 'dialog-actions';
    const discard = Object.assign(document.createElement('button'), { type: 'button', className: 'action-btn', textContent: 'Discard' });
    const restore = Object.assign(document.createElement('button'), { type: 'button', className: 'action-btn primary', textContent: 'Restore' });
    actions.append(discard, restore);
    dlg.append(h, p, what, note, actions);
    document.body.appendChild(dlg);
    const done = (answer) => { dlg.close(); dlg.remove(); resolve(answer); };
    discard.addEventListener('click', () => done(false));
    restore.addEventListener('click', () => done(true));
    dlg.addEventListener('cancel', (e) => e.preventDefault()); // Esc: choose a button
    dlg.showModal();
    restore.focus();
  });
}

function restore(copy, setStatus) {
  const { doc, plate, skipped } = parseProject(copy.text, `${copy.name || 'Untitled'}.lfp`);
  doc.name = copy.name || 'Untitled';
  doc.fileHandle = copy.handle || null;
  doc.dirty = true;
  if (plate) setState({ plate });
  replaceDocument(doc);
  setState({ docVersion: appState.docVersion + 1 }); // show the unsaved mark
  setStatus(`Restored ${doc.name} from the recovery copy (${ago(copy.savedAt)}) · save it to keep it${skipped.length ? ` · skipped ${skipped.length} unreadable shape(s)` : ''}`);
}

// Call once at start, after the file menu is ready. Offers the newest copy left behind, then keeps
// this tab's own copy from then on.
export async function initRecovery({ setStatus }) {
  if (typeof indexedDB === 'undefined') { log.warn('no IndexedDB: recovery copies are off'); return; }
  try {
    const copies = (await allCopies()).filter((c) => c.tabId !== tabId && c.text).sort((a, b) => b.savedAt - a.savedAt);
    if (copies.length) {
      const [newest, ...older] = copies;
      const yes = await ask(newest, older.length);
      if (yes) {
        try {
          restore(newest, setStatus);
        } catch (err) {
          log.error('could not restore the recovery copy', err);
          setStatus(`Could not restore the recovery copy: ${err.message}`, true);
          return startKeeping(); // keep the copy on disk, in case a newer LayerForge can read it
        }
      } else {
        setStatus('Discarded the recovery copy');
      }
      for (const c of copies) await deleteCopy(c.tabId);
      if (yes) await keep(); // the restored work is this tab's copy now
    }
  } catch (err) {
    log.warn('could not read recovery copies', err);
  }
  startKeeping();
}
