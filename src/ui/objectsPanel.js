// Left objects list: Layers > groups > shapes, top layer at the top (the way the print grows).
// A layer row: fold arrow, show/hide, lock, solo, name, thickness. Click a layer to make it the
// active one (new shapes go there; in the 3D view it also selects the layer's shapes); drag layers
// to reorder them, and drag shapes or groups onto a layer to move them there. Shapes and groups:
// click selects, Ctrl+click adds or removes one, Shift+click selects every row from the last one
// clicked to this one, double-click renames, right-click opens a menu. Groups fold too (their arrow), and Fold all folds every layer. A group can reach across layers; it shows under each layer it has
// shapes on, holding only that layer's shapes.
import { appState, subscribe } from '../core/appState.js';
import {
  setSelection, toggleInSelection, updateShapes, reorderSelected, duplicateSelected, deleteSelected,
  groupSelected, groupMembers, renameGroup, changeDoc, groupChain, setKeyShape,
} from '../core/document.js';
import {
  addLayer, setActiveLayer, updateLayer, moveLayer, moveLayerTo, duplicateLayer, selectLayerShapes,
  toggleSolo, moveShapesToLayer, layerIndex, shapesOnLayer, layerShown,
} from '../core/layers.js';
import { colorHex } from '../core/colors.js';
import { showObjectMenu } from './objectMenu.js';
import { showContextMenu } from './contextMenu.js';
import { askDeleteLayer } from './layerDialogs.js';
import { setStatus } from './shell.js';
import { ungroupSelection, canUngroup } from '../text/textCommands.js';

const EYE_OPEN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.6"/></svg>';
const EYE_SHUT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 6.1A11 11 0 0 1 12 6c6.4 0 10 6 10 6a17 17 0 0 1-3 3.6M6.6 6.6C3.7 8.4 2 12 2 12s3.6 6 10 6a10 10 0 0 0 4.4-1"/></svg>';
const LOCK_SHUT = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
const LOCK_OPEN = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/></svg>';
const SOLO = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5" class="fill"/></svg>';

const DRAG_SHAPES = 'application/x-layerforge-shapes';
const DRAG_LAYER = 'application/x-layerforge-layer';
const fmt = (n) => (Math.round(n * 100) / 100).toString();

export function initObjectsPanel(list, toolbar) {
  const actions = [
    ['+ Layer', 'Add a layer above the active one (it becomes the active layer)', () => addLayer(), 0],
    ['Fold all', 'Fold every layer shut so only the layer rows show (click again to open them all)', () => foldAll(), 0],
    ['Raise', 'Move up one within its layer (Page Up)', () => reorderSelected(1), 1],
    ['Lower', 'Move down one within its layer (Page Down)', () => reorderSelected(-1), 1],
    ['Group', 'Group the selected shapes so they select and move together (Ctrl+G). Selected groups go inside the new group.', groupSelected, 2],
    ['Ungroup', 'Open up the selected group one level, or split a text into one path per letter (Ctrl+Shift+G)',
      () => ungroupSelection().then((m) => m && setStatus(m)).catch((err) => setStatus(err.message, true)), 'grouped'],
    ['Duplicate', 'Duplicate (Ctrl+D)', duplicateSelected, 1],
    ['Delete', 'Delete (Delete key)', deleteSelected, 1],
  ];
  const actionButtons = actions.map(([label, title, fn, needs]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mini-btn';
    b.textContent = label;
    b.title = title;
    b.addEventListener('click', fn);
    toolbar.appendChild(b);
    return { b, needs };
  });

  let renaming = null;            // shape id, `group:<id>` or `layer:<id>`
  const collapsed = new Set();    // layer ids folded shut (a view setting, not saved)
  const foldedGroups = new Set(); // `${groupId}:${layerId}`: a group's rows folded under one layer
  const allFolded = () => appState.doc.layers.every((L) => collapsed.has(L.id));
  function foldAll() {
    if (allFolded()) { collapsed.clear(); foldedGroups.clear(); }
    else for (const L of appState.doc.layers) collapsed.add(L.id);
    render();
  }

  // The ▸/▾ arrow at the start of a layer or group row.
  function foldButton(isShut, what, onToggle) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'fold-btn';
    b.textContent = isShut ? '▸' : '▾';
    b.title = isShut ? `Open ${what}` : `Fold ${what} shut`;
    b.setAttribute('aria-expanded', String(!isShut));
    b.addEventListener('click', (e) => { e.stopPropagation(); onToggle(); render(); });
    b.addEventListener('dblclick', (e) => e.stopPropagation());
    return b;
  }

  function iconButton(cls, svg, title, onClick, pressed) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `eye-btn ${cls}`;
    b.innerHTML = svg;
    b.title = title;
    if (pressed !== undefined) b.setAttribute('aria-pressed', String(pressed));
    b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
    return b;
  }

  const eyeButton = (visible, label, onToggle) => iconButton('', visible ? EYE_OPEN : EYE_SHUT, visible ? `Hide ${label}` : `Show ${label}`, onToggle);

  function nameLabel(key, text, onSave, title = 'Click to select · Ctrl+click to add or remove · Shift+click to select everything from the last one clicked · double-click to rename') {
    if (renaming !== key) {
      const span = document.createElement('span');
      span.className = 'obj-name';
      span.textContent = text;
      span.title = title;
      return span;
    }
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'rename-input';
    input.value = text;
    const done = (save) => {
      if (renaming !== key) return;
      renaming = null;
      const v = input.value.trim();
      if (save && v && v !== text) onSave(v);
      else render();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') done(true);
      if (e.key === 'Escape') done(false);
      e.stopPropagation();
    });
    input.addEventListener('blur', () => done(true));
    input.addEventListener('click', (e) => e.stopPropagation());
    queueMicrotask(() => { input.focus(); input.select(); });
    return input;
  }

  // ---------- drag and drop ----------
  // Dragging a selected row drags the whole selection; otherwise just that shape or group.
  function dragShapes(rowEl, ids) {
    rowEl.draggable = true;
    rowEl.addEventListener('dragstart', (e) => {
      const sel = appState.selection;
      const moving = ids.every((id) => sel.includes(id)) ? sel : ids;
      e.dataTransfer.setData(DRAG_SHAPES, JSON.stringify(moving));
      e.dataTransfer.effectAllowed = 'move';
    });
  }

  // Shapes dropped on a layer (or on a row inside it) move to that layer; a dropped layer goes
  // where the target layer is.
  function dropTarget(rowEl, layerId) {
    rowEl.addEventListener('dragover', (e) => {
      const types = e.dataTransfer.types;
      if (!types.includes(DRAG_SHAPES) && !types.includes(DRAG_LAYER)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      rowEl.classList.add('drop-target');
    });
    rowEl.addEventListener('dragleave', () => rowEl.classList.remove('drop-target'));
    rowEl.addEventListener('drop', (e) => {
      rowEl.classList.remove('drop-target');
      const shapes = e.dataTransfer.getData(DRAG_SHAPES);
      const layer = e.dataTransfer.getData(DRAG_LAYER);
      e.preventDefault();
      if (shapes) setStatus(moveShapesToLayer(JSON.parse(shapes), layerId));
      else if (layer && layer !== layerId) moveLayerTo(layer, layerIndex(layerId));
    });
  }

  // ---------- rows ----------
  function layerRow(L, shapes) {
    const count = shapes.length;
    const doc = appState.doc;
    const rowEl = document.createElement('div');
    rowEl.className = 'obj-row layer-row';
    rowEl.classList.toggle('active-layer', doc.activeLayerId === L.id);
    rowEl.classList.toggle('hidden-shape', !layerShown(L));
    rowEl.classList.toggle('locked', !!L.locked);
    const shut = collapsed.has(L.id);
    const fold = foldButton(shut, 'this layer', () => (shut ? collapsed.delete(L.id) : collapsed.add(L.id)));
    const label = nameLabel(`layer:${L.id}`, L.name, (v) => updateLayer(L.id, { name: v }),
      'Click to make this the active layer (new shapes go here) · double-click to rename · drag to reorder · drop shapes here to move them');
    const info = document.createElement('span');
    info.className = 'layer-info';
    // A folded layer that holds selected shapes gets a mark, so the selection isn't lost from view.
    const showSelection = (sel) => {
      const selCount = shut ? shapes.filter((s) => sel.has(s.id)).length : 0;
      rowEl.classList.toggle('has-selected', selCount > 0);
      info.textContent = `${L.inlay ? 'inlay ' : ''}${fmt(L.inlay ? L.depth ?? L.thickness : L.thickness)} mm · ${selCount ? `${selCount}/` : ''}${count}`;
      info.title = `${L.inlay ? `Sunk ${fmt(L.depth ?? L.thickness)} mm into the layer below` : `${fmt(L.thickness)} mm thick`}, from ${fmt(L.base ?? 0)} to ${fmt(L.top ?? 0)} mm · ${count} shape(s)${selCount ? ` (${selCount} selected)` : ''}${L.clamped ? ' · inlay limited so it doesn\'t cut through the layer below' : ''}`;
    };
    selectionMarks.push(showSelection);
    const solo = iconButton('solo-btn', SOLO, appState.soloLayerId === L.id ? 'Show all layers again' : 'Solo: show only this layer', () => toggleSolo(L.id), appState.soloLayerId === L.id);
    solo.classList.toggle('on', appState.soloLayerId === L.id);
    const lock = iconButton('lock-btn', L.locked ? LOCK_SHUT : LOCK_OPEN, L.locked ? `Unlock ${L.name}` : `Lock ${L.name}: it stays visible but can't be clicked or moved`, () => updateLayer(L.id, { locked: !L.locked }), !!L.locked);
    lock.classList.toggle('on', !!L.locked);
    const eye = eyeButton(L.visible, L.name, () => updateLayer(L.id, { visible: !L.visible }));
    rowEl.append(fold, label, info, solo, lock, eye);
    rowEl.addEventListener('click', () => {
      if (renaming) return;
      setActiveLayer(L.id);
      anchor = null;
      if (appState.mode === 'view3d') {
        // In 3D, a layer click picks up everything on it, ready for the handles.
        const msg = selectLayerShapes(L.id);
        if (msg) setStatus(msg, true);
      } else {
        setSelection([]);
      }
    });
    rowEl.addEventListener('dblclick', () => { renaming = `layer:${L.id}`; render(); });
    rowEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (renaming) return;
      setActiveLayer(L.id);
      layerMenu(L, e.clientX, e.clientY);
    });
    rowEl.draggable = true;
    rowEl.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData(DRAG_LAYER, L.id);
      e.dataTransfer.effectAllowed = 'move';
    });
    dropTarget(rowEl, L.id);
    return rowEl;
  }

  function layerMenu(L, x, y) {
    const layers = appState.doc.layers;
    const i = layerIndex(L.id);
    showContextMenu(x, y, [
      { heading: L.name },
      { label: 'Add layer above', run: () => addLayer({ aboveId: L.id }) },
      { label: 'Duplicate layer', title: 'Copy the layer and its shapes', run: () => setStatus(duplicateLayer(L.id)) },
      { key: 'R', label: 'Rename', run: () => { renaming = `layer:${L.id}`; render(); } },
      { label: 'Select its shapes', disabled: !shapesOnLayer(L.id).length, run: () => { const m = selectLayerShapes(L.id); if (m) setStatus(m); } },
      'sep',
      { label: 'Move layer up', disabled: i >= layers.length - 1, run: () => moveLayer(L.id, 1) },
      { label: 'Move layer down', disabled: i <= 0, run: () => moveLayer(L.id, -1) },
      'sep',
      { label: appState.soloLayerId === L.id ? 'Show all layers' : 'Solo (show only this layer)', run: () => toggleSolo(L.id) },
      { label: L.locked ? 'Unlock' : 'Lock', run: () => updateLayer(L.id, { locked: !L.locked }) },
      { label: L.visible ? 'Hide' : 'Show', run: () => updateLayer(L.id, { visible: !L.visible }) },
      'sep',
      { label: 'Delete layer…', disabled: layers.length < 2, title: layers.length < 2 ? 'There is always at least one layer' : '', run: () => askDeleteLayer(L) },
    ]);
  }

  function shapeRow(s, depth) {
    const rowEl = document.createElement('div');
    rowEl.className = 'obj-row';
    selectionMarks.push((sel) => rowEl.classList.toggle('selected', sel.has(s.id)));
    rowEl.classList.toggle('hidden-shape', !s.visible);
    rowEl.style.paddingLeft = `${6 + depth * 16}px`;
    const dot = document.createElement('span');
    dot.className = 'color-dot';
    dot.style.background = colorHex(s.colorId);
    const label = nameLabel(s.id, s.name, (v) => updateShapes([s.id], (sh) => { sh.name = v; }));
    rowEl.append(dot, label);
    if (s.ownThickness) {
      const own = document.createElement('span');
      own.className = 'own-thick';
      own.textContent = `${fmt(s.ownThickness)} mm`;
      own.title = 'Has its own thickness instead of its layer\'s';
      rowEl.append(own);
    }
    rowEl.append(eyeButton(s.visible, s.name, () => updateShapes([s.id], (sh) => { sh.visible = !sh.visible; })));
    rowItems.push({ key: s.id, ids: [s.id] });
    rowEl.addEventListener('click', (e) => {
      if (renaming) return;
      setKeyShape(s.id);
      pick(e, s.id, [s.id]);
    });
    rowEl.addEventListener('dblclick', () => { renaming = s.id; render(); });
    rowEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (renaming) return;
      setKeyShape(s.id);
      if (!appState.selection.includes(s.id)) setSelection([s.id]);
      showObjectMenu(e.clientX, e.clientY, { onRename: () => { renaming = s.id; render(); } });
    });
    dragShapes(rowEl, [s.id]);
    dropTarget(rowEl, s.layerId);
    return rowEl;
  }

  function groupRow(groupId, depth, layerId) {
    const g = appState.doc.groups[groupId] || { name: 'Group' };
    const members = groupMembers(groupId);
    const inGroup = new Set(members);
    const shapes = appState.doc.shapes.filter((s) => inGroup.has(s.id));
    const here = shapes.filter((s) => s.layerId === layerId).length;
    const spans = here < shapes.length;
    const allVisible = shapes.every((s) => s.visible);
    const rowEl = document.createElement('div');
    rowEl.className = 'obj-row group-row';
    rowEl.style.paddingLeft = `${6 + depth * 16}px`;
    const foldKey = `${groupId}:${layerId}`;
    const shut = foldedGroups.has(foldKey);
    selectionMarks.push((sel) => {
      const allSel = members.length > 0 && members.every((id) => sel.has(id));
      rowEl.classList.toggle('selected', allSel);
      rowEl.classList.toggle('has-selected', shut && !allSel && members.some((id) => sel.has(id)));
    });
    const icon = foldButton(shut, 'this group', () => (shut ? foldedGroups.delete(foldKey) : foldedGroups.add(foldKey)));
    const label = nameLabel(`group:${groupId}`, g.name, (v) => renameGroup(groupId, v));
    rowEl.append(icon, label);
    if (spans) {
      const mark = document.createElement('span');
      mark.className = 'span-mark';
      mark.textContent = `${here}/${shapes.length}`;
      mark.title = `This group also has shapes on other layers: ${here} of its ${shapes.length} shapes are on this layer. Clicking it selects all of them.`;
      rowEl.append(mark);
    }
    rowEl.append(eyeButton(allVisible, g.name, () => changeDoc((doc) => {
      for (const s of doc.shapes) if (inGroup.has(s.id)) s.visible = !allVisible;
    })));
    const key = `group:${groupId}:${layerId}`;
    rowItems.push({ key, ids: members });
    rowEl.addEventListener('click', (e) => {
      if (renaming) return;
      if (members.length) setKeyShape(members[0]);
      pick(e, key, members);
    });
    rowEl.addEventListener('dblclick', () => { renaming = `group:${groupId}`; render(); });
    rowEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (renaming) return;
      if (members.length) setKeyShape(members[0]);
      if (!members.every((id) => appState.selection.includes(id))) setSelection(members);
      showObjectMenu(e.clientX, e.clientY, { heading: `${g.name} (${members.length} shapes)`, onRename: () => { renaming = `group:${groupId}`; render(); } });
    });
    dragShapes(rowEl, members);
    dropTarget(rowEl, layerId);
    return rowEl;
  }

  // Row clicks: plain selects, Ctrl (or Cmd) adds or removes, Shift selects the run of rows from
  // the anchor (the last row clicked without Shift) to this one, in list order.
  let anchor = null;
  let rowItems = []; // the shape and group rows in list order, rebuilt by render()
  function pick(e, key, ids) {
    if (e.shiftKey && anchor) {
      const a = rowItems.findIndex((r) => r.key === anchor);
      const b = rowItems.findIndex((r) => r.key === key);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        const run = rowItems.slice(lo, hi + 1).flatMap((r) => r.ids);
        setSelection(e.ctrlKey || e.metaKey ? [...appState.selection, ...run] : run);
        return;
      }
    }
    anchor = key;
    if (e.ctrlKey || e.metaKey || e.shiftKey) toggleInSelection(ids);
    else setSelection(ids);
  }

  // Every edit and every step of a drag asks for the list again, but rows only change with what
  // they show. The selection is marked on the rows that are there.
  const page = list.closest('.tab-page');
  let shown = '';
  let selectionMarks = []; // per row: (selected ids) => show it

  function update() {
    if (page?.hidden) return; // drawn when its tab opens (see panelTabs.js)
    const { doc } = appState;
    const now = JSON.stringify([
      doc.layers, doc.activeLayerId, doc.groups, appState.soloLayerId, appState.colorsVersion,
      doc.shapes.map((s) => [s.id, s.name, s.layerId, s.groupId, s.visible, s.ownThickness, colorHex(s.colorId)]),
    ]);
    if (now === shown) showSelection();
    else { shown = now; render(); }
  }

  function showSelection() {
    const sel = new Set(appState.selection);
    const selShapes = appState.doc.shapes.filter((s) => sel.has(s.id));
    for (const { b, needs } of actionButtons) {
      b.disabled = needs === 'grouped' ? !canUngroup(selShapes) : sel.size < needs;
    }
    for (const mark of selectionMarks) mark(sel);
  }

  function render() {
    rowItems = [];
    selectionMarks = [];
    const doc = appState.doc;
    const foldBtn = actionButtons[1].b;
    foldBtn.textContent = allFolded() ? 'Open all' : 'Fold all';
    foldBtn.title = allFolded() ? 'Open every layer and group' : 'Fold every layer shut so only the layer rows show';
    list.replaceChildren();
    const groups = doc.groups;
    const chains = new Map(doc.shapes.map((s) => [s.id, groupChain(s.groupId).reverse()])); // outermost first
    for (let li = doc.layers.length - 1; li >= 0; li--) {
      const L = doc.layers[li];
      const shapes = doc.shapes.filter((s) => s.layerId === L.id);
      list.appendChild(layerRow(L, shapes));
      if (collapsed.has(L.id)) continue;
      if (!shapes.length) {
        const empty = document.createElement('div');
        empty.className = 'layer-empty';
        empty.textContent = doc.activeLayerId === L.id ? 'Empty: new shapes go here' : 'Empty';
        dropTarget(empty, L.id);
        list.appendChild(empty);
        continue;
      }
      // Walk this layer's shapes top-down; the first shape of a group brings in that group's
      // shapes on this layer, in order.
      const shown = new Set();
      const walk = (depth, inGroup) => {
        for (let i = shapes.length - 1; i >= 0; i--) {
          const s = shapes[i];
          const chain = chains.get(s.id);
          if (inGroup && chain[depth - 2] !== inGroup) continue;
          const g = chain[depth - 1];
          if (g && groups[g]) {
            if (shown.has(g)) continue;
            shown.add(g);
            list.appendChild(groupRow(g, depth, L.id));
            if (!foldedGroups.has(`${g}:${L.id}`)) walk(depth + 1, g);
          } else if (!shown.has(s.id)) {
            shown.add(s.id);
            list.appendChild(shapeRow(s, depth));
          }
        }
      };
      walk(1, null);
    }
    if (!doc.shapes.length) {
      const note = document.createElement('p');
      note.className = 'empty-note layers-note';
      note.textContent = 'No shapes yet. Pick a drawing tool on the left of the design view, or Import a picture.';
      list.appendChild(note);
    }
    showSelection();
  }

  subscribe((s, patch) => {
    if ('docVersion' in patch || 'selection' in patch || 'colorsVersion' in patch || 'soloLayerId' in patch) update();
  });
  page?.addEventListener('tabshown', update);
  update();
}
