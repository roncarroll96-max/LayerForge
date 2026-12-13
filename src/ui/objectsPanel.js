// Left objects list: top of the list = top of the stack. Click selects, Shift/Ctrl+click adds,
// double-click renames, right-click opens a menu, the eye shows/hides. Groups show as a header with their contents indented
// (groups can hold groups); click a header to select that group, or a shape to select just it.
import { appState, subscribe } from '../core/appState.js';
import {
  setSelection, toggleInSelection, updateShapes, reorderSelected, duplicateSelected, deleteSelected,
  groupSelected, ungroupSelected, groupMembers, renameGroup, changeDoc, groupChain, setKeyShape,
} from '../core/document.js';
import { colorHex } from '../core/colors.js';
import { showObjectMenu } from './objectMenu.js';

const EYE_OPEN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.6"/></svg>';
const EYE_SHUT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 6.1A11 11 0 0 1 12 6c6.4 0 10 6 10 6a17 17 0 0 1-3 3.6M6.6 6.6C3.7 8.4 2 12 2 12s3.6 6 10 6a10 10 0 0 0 4.4-1"/></svg>';

export function initObjectsPanel(list, toolbar) {
  const actions = [
    ['Raise', 'Move up one in the stack (Page Up)', () => reorderSelected(1), 1],
    ['Lower', 'Move down one in the stack (Page Down)', () => reorderSelected(-1), 1],
    ['Group', 'Group the selected shapes so they select and move together (Ctrl+G). Selected groups go inside the new group.', groupSelected, 2],
    ['Ungroup', 'Open up the selected group one level (Ctrl+Shift+G)', ungroupSelected, 'grouped'],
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

  let renaming = null; // shape id or `group:<id>`

  function eyeButton(visible, label, onToggle) {
    const eye = document.createElement('button');
    eye.type = 'button';
    eye.className = 'eye-btn';
    eye.innerHTML = visible ? EYE_OPEN : EYE_SHUT;
    eye.title = visible ? `Hide ${label}` : `Show ${label}`;
    eye.addEventListener('click', (e) => { e.stopPropagation(); onToggle(); });
    return eye;
  }

  function nameLabel(key, text, onSave) {
    if (renaming !== key) {
      const span = document.createElement('span');
      span.className = 'obj-name';
      span.textContent = text;
      span.title = 'Click to select · Shift/Ctrl+click to add · double-click to rename';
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
    queueMicrotask(() => { input.focus(); input.select(); });
    return input;
  }

  function shapeRow(s, sel, depth) {
    const rowEl = document.createElement('div');
    rowEl.className = 'obj-row';
    rowEl.classList.toggle('selected', sel.has(s.id));
    rowEl.classList.toggle('hidden-shape', !s.visible);
    rowEl.style.paddingLeft = depth ? `${6 + depth * 16}px` : '';
    const dot = document.createElement('span');
    dot.className = 'color-dot';
    dot.style.background = colorHex(s.colorId);
    const label = nameLabel(s.id, s.name, (v) => updateShapes([s.id], (sh) => { sh.name = v; }));
    const eye = eyeButton(s.visible, s.name, () => updateShapes([s.id], (sh) => { sh.visible = !sh.visible; }));
    rowEl.append(dot, label, eye);
    rowEl.addEventListener('click', (e) => {
      if (renaming) return;
      setKeyShape(s.id);
      if (e.shiftKey || e.ctrlKey) toggleInSelection(s.id);
      else setSelection([s.id]);
    });
    rowEl.addEventListener('dblclick', () => { renaming = s.id; render(); });
    rowEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (renaming) return;
      setKeyShape(s.id);
      if (!appState.selection.includes(s.id)) setSelection([s.id]);
      showObjectMenu(e.clientX, e.clientY, { onRename: () => { renaming = s.id; render(); } });
    });
    return rowEl;
  }

  function groupRow(groupId, sel, depth) {
    const g = appState.doc.groups[groupId] || { name: 'Group' };
    const members = groupMembers(groupId);
    const shapes = appState.doc.shapes.filter((s) => members.includes(s.id));
    const allVisible = shapes.every((s) => s.visible);
    const rowEl = document.createElement('div');
    rowEl.className = 'obj-row group-row';
    if (depth) rowEl.style.paddingLeft = `${6 + depth * 16}px`;
    rowEl.classList.toggle('selected', members.every((id) => sel.has(id)));
    const icon = document.createElement('span');
    icon.className = 'group-icon';
    icon.textContent = '▾';
    const label = nameLabel(`group:${groupId}`, g.name, (v) => renameGroup(groupId, v));
    const eye = eyeButton(allVisible, g.name, () => changeDoc((doc) => {
      for (const s of doc.shapes) if (members.includes(s.id)) s.visible = !allVisible;
    }));
    rowEl.append(icon, label, eye);
    rowEl.addEventListener('click', (e) => {
      if (renaming) return;
      if (members.length) setKeyShape(members[0]);
      if (e.shiftKey || e.ctrlKey) toggleInSelection(members);
      else setSelection(members);
    });
    rowEl.addEventListener('dblclick', () => { renaming = `group:${groupId}`; render(); });
    rowEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (renaming) return;
      if (members.length) setKeyShape(members[0]);
      if (!members.every((id) => appState.selection.includes(id))) setSelection(members);
      showObjectMenu(e.clientX, e.clientY, { heading: `${g.name} (${members.length} shapes)`, onRename: () => { renaming = `group:${groupId}`; render(); } });
    });
    return rowEl;
  }

  function render() {
    const sel = new Set(appState.selection);
    const selShapes = appState.doc.shapes.filter((s) => sel.has(s.id));
    for (const { b, needs } of actionButtons) {
      b.disabled = needs === 'grouped' ? !selShapes.some((s) => s.groupId) : sel.size < needs;
    }
    list.replaceChildren();
    const shapes = appState.doc.shapes;
    if (!shapes.length) {
      list.innerHTML = '<p class="empty-note">No shapes yet. Pick a drawing tool on the left of the design view.</p>';
      return;
    }
    // Walk the stack top-down; the first shape of a group brings in that whole group, in order.
    const groups = appState.doc.groups;
    const chains = new Map(shapes.map((s) => [s.id, groupChain(s.groupId).reverse()])); // outermost first
    const shown = new Set();
    const walk = (depth, inGroup) => {
      for (let i = shapes.length - 1; i >= 0; i--) {
        const s = shapes[i];
        const chain = chains.get(s.id);
        if (inGroup && chain[depth - 1] !== inGroup) continue;
        const g = chain[depth];
        if (g && groups[g]) {
          if (shown.has(g)) continue;
          shown.add(g);
          list.appendChild(groupRow(g, sel, depth));
          walk(depth + 1, g);
        } else if (!shown.has(s.id)) {
          shown.add(s.id);
          list.appendChild(shapeRow(s, sel, depth));
        }
      }
    };
    walk(0, null);
  }

  subscribe((s, patch) => {
    if ('docVersion' in patch || 'selection' in patch || 'colorsVersion' in patch) render();
  });
  render();
}
