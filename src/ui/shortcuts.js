// The keyboard shortcuts window (File menu, or the ? key). The drawing and 3D tools come from the
// same lists the toolbars use, so they can't get out of step.
import { TOOL_INFO } from '../view2d/tools2d.js';
import { TOOLS_3D } from '../view3d/edit3d.js';
import { BOOLEAN_OPS } from '../core/booleanCommands.js';

const toolRows = (tools) => Object.values(tools).map((t) => [t.key, t.label]);

const sections = () => [
  ['Edit (2D and 3D)', [
    ['Ctrl+Z', 'Undo'], ['Ctrl+Y', 'Redo'], ['Ctrl+C', 'Copy'], ['Ctrl+X', 'Cut'], ['Ctrl+V', 'Paste'],
    ['Ctrl+D', 'Duplicate in place'], ['Ctrl+A', 'Select all'], ['Ctrl+G', 'Group'], ['Ctrl+Shift+G', 'Ungroup'],
    ['Delete', 'Delete'], ['Shift+Home', 'Center on the plate'], ['Esc', 'Stop, or clear the selection'],
  ]],
  ['File and view', [
    ['Ctrl+O', 'Open'], ['Ctrl+S', 'Save'], ['Ctrl+Shift+S', 'Save as'], ['Ctrl+I', 'Import'],
    ['Ctrl+1', 'Properties panel'], ['Ctrl+2', 'Layers panel'], ['?', 'This list'],
  ]],
  ['2D tools', toolRows(TOOL_INFO)],
  ['3D tools', toolRows(TOOLS_3D)],
  ['Arrange in 2D', [
    ['Arrows', 'Nudge 1 mm'], ['Shift+arrows', 'Nudge 10 mm'], ['Page Up / Down', 'Raise / lower'],
    ['Alt+arrows', 'Align to an edge'], ['Alt+Home', 'Align centers'], ['Home', 'Fit the plate in view'],
    ['Space+drag', 'Pan'], ['Alt while dragging', 'Snap'], ['#', 'Snap to grid on / off'],
  ]],
  ['Combine in 2D', [
    ...Object.values(BOOLEAN_OPS).map((op) => [op.keys, op.label]), ['Ctrl+K', 'Combine'], ['Ctrl+Shift+K', 'Break apart'],
  ]],
];

const el = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};

export function openShortcuts() {
  const close = el('button', { type: 'button', className: 'action-btn primary', textContent: 'Close' });
  const dlg = el('dialog', { className: 'dialog shortcuts-dialog' },
    el('h3', { textContent: 'Keyboard shortcuts' }),
    el('div', { className: 'shortcuts-grid' }, ...sections().map(([title, rows]) => el('section', {},
      el('h4', { textContent: title }),
      el('dl', {}, ...rows.flatMap(([keys, what]) => [el('dt', {}, el('kbd', { textContent: keys })), el('dd', { textContent: what })])),
    ))),
    el('div', { className: 'dialog-actions' }, close));
  close.addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); // the backdrop
  dlg.addEventListener('close', () => dlg.remove());
  document.body.appendChild(dlg);
  dlg.showModal();
  close.focus({ preventScroll: true });
}
