// Left objects list: top of the list = top of the stack. Click selects, Shift/Ctrl+click adds,
// double-click renames, the eye shows/hides.
import { appState, subscribe } from '../core/appState.js';
import {
  setSelection, toggleInSelection, updateShapes, reorderSelected, duplicateSelected, deleteSelected,
} from '../core/document.js';
import { colorHex } from '../core/colors.js';

const EYE_OPEN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.6"/></svg>';
const EYE_SHUT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 6.1A11 11 0 0 1 12 6c6.4 0 10 6 10 6a17 17 0 0 1-3 3.6M6.6 6.6C3.7 8.4 2 12 2 12s3.6 6 10 6a10 10 0 0 0 4.4-1"/></svg>';

export function initObjectsPanel(list, toolbar) {
  const actions = [
    ['Raise', 'Move up one in the stack (Page Up)', () => reorderSelected(1)],
    ['Lower', 'Move down one in the stack (Page Down)', () => reorderSelected(-1)],
    ['Duplicate', 'Duplicate (Ctrl+D)', duplicateSelected],
    ['Delete', 'Delete (Delete key)', deleteSelected],
  ];
  const actionButtons = actions.map(([label, title, fn]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mini-btn';
    b.textContent = label;
    b.title = title;
    b.addEventListener('click', fn);
    toolbar.appendChild(b);
    return b;
  });

  let renaming = null;

  function render() {
    const sel = new Set(appState.selection);
    for (const b of actionButtons) b.disabled = !sel.size;
    list.replaceChildren();
    const shapes = appState.doc.shapes;
    if (!shapes.length) {
      list.innerHTML = '<p class="empty-note">No shapes yet. Pick a drawing tool on the left of the design view.</p>';
      return;
    }
    for (let i = shapes.length - 1; i >= 0; i--) {
      const s = shapes[i];
      const rowEl = document.createElement('div');
      rowEl.className = 'obj-row';
      rowEl.classList.toggle('selected', sel.has(s.id));
      rowEl.classList.toggle('hidden-shape', !s.visible);

      const dot = document.createElement('span');
      dot.className = 'color-dot';
      dot.style.background = colorHex(s.colorId);

      let label;
      if (renaming === s.id) {
        label = document.createElement('input');
        label.type = 'text';
        label.className = 'rename-input';
        label.value = s.name;
        const done = (save) => {
          if (renaming !== s.id) return;
          renaming = null;
          const v = label.value.trim();
          if (save && v && v !== s.name) updateShapes([s.id], (sh) => { sh.name = v; });
          else render();
        };
        label.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') done(true);
          if (e.key === 'Escape') done(false);
          e.stopPropagation();
        });
        label.addEventListener('blur', () => done(true));
        queueMicrotask(() => { label.focus(); label.select(); });
      } else {
        label = document.createElement('span');
        label.className = 'obj-name';
        label.textContent = s.name;
        label.title = 'Click to select · Shift/Ctrl+click to add · double-click to rename';
      }

      const eye = document.createElement('button');
      eye.type = 'button';
      eye.className = 'eye-btn';
      eye.innerHTML = s.visible ? EYE_OPEN : EYE_SHUT;
      eye.title = s.visible ? `Hide ${s.name}` : `Show ${s.name}`;
      eye.addEventListener('click', (e) => {
        e.stopPropagation();
        updateShapes([s.id], (sh) => { sh.visible = !sh.visible; });
      });

      rowEl.append(dot, label, eye);
      rowEl.addEventListener('click', (e) => {
        if (renaming) return;
        if (e.shiftKey || e.ctrlKey) toggleInSelection(s.id);
        else setSelection([s.id]);
      });
      rowEl.addEventListener('dblclick', () => { renaming = s.id; render(); });
      list.appendChild(rowEl);
    }
  }

  subscribe((s, patch) => {
    if ('docVersion' in patch || 'selection' in patch || 'colorsVersion' in patch) render();
  });
  render();
}
