// Right-click menu for the selected shapes, shared by the 2D view and the Objects list.
// Every item acts on the current selection (the caller selects what was clicked first).
import { appState, setState } from '../core/appState.js';
import {
  selectedShapes, setSelection, withGroups, duplicateSelected, deleteSelected, reorderSelected,
  groupSelected, updateShapes,
} from '../core/document.js';
import {
  canConvertToPath, convertToPath, convertSelectedToPath, canSimplify, simplifyShapes, SIMPLIFY_LEVELS,
} from '../core/nodeCommands.js';
import { selectionUnits, alignSelected, centerOnPlate, ALIGN_EDGES, canBreakApart, breakApartSelected } from '../core/shapeCommands.js';
import { showContextMenu } from './contextMenu.js';
import { BOOLEAN_OPS, booleanReason, booleanUnits } from '../core/booleanCommands.js';
import { runBoolean } from './booleanTools.js';
import { copySelected, cutSelected } from '../core/clipboard.js';
import { moveShapesToLayer } from '../core/layers.js';
import { setStatus } from './shell.js';
import { openRepeat } from './repeatDialog.js';
import { ungroupSelection, canUngroup } from '../text/textCommands.js';

// options.onRename: shown as "Rename" (the Objects list renames in place); options.heading
// replaces the menu title (a group's name).
export function showObjectMenu(clientX, clientY, { onRename, heading } = {}) {
  const shapes = selectedShapes();
  if (!shapes.length) return false;
  const one = shapes.length === 1 ? shapes[0] : null;
  const editable = one && (one.type === 'path' || canConvertToPath(one));
  const simplifiable = shapes.filter(canSimplify);
  const convertible = shapes.filter((s) => s.type !== 'path' && canConvertToPath(s));
  const grouped = canUngroup(shapes);
  const hasText = shapes.some((s) => s.type === 'text');
  const groupOfOne = one?.groupId ? withGroups([one.id]) : null;

  const items = [{ heading: heading || (one ? one.name : `${shapes.length} shapes`) }];
  // Group and Ungroup first: they are what a right-click on several shapes is most often for.
  items.push(
    {
      key: 'G', label: 'Group (Ctrl+G)', disabled: shapes.length < 2, run: groupSelected,
      title: shapes.length < 2 ? 'Select two or more shapes to group them' : 'Group the selected shapes so they select and move together',
    },
    {
      key: 'U', label: hasText ? 'Ungroup into letters (Ctrl+Shift+G)' : 'Ungroup (Ctrl+Shift+G)', disabled: !grouped,
      run: () => ungroupSelection().then((m) => m && setStatus(m)).catch((err) => setStatus(err.message, true)),
      title: hasText ? 'Split the text into one editable path per letter (it is no longer editable as text)'
        : grouped ? 'Take the selected shapes out of their group' : 'None of the selected shapes is in a group',
    },
    'sep',
  );
  items.push({
    key: 'A', label: 'Edit nodes', disabled: !editable,
    title: 'Open this shape in the node tool (shapes that aren\'t paths yet become paths first)',
    run: () => {
      if (one.type !== 'path') {
        const count = convertToPath([one]);
        setStatus(`${one.name} is now an editable path with ${count} nodes (Ctrl+Z to undo)`);
      }
      setState({ tool: 'node' });
    },
  });
  for (const lv of SIMPLIFY_LEVELS) {
    items.push({
      label: `Simplify ${lv.label} (fewer nodes, within ${lv.tol} mm)`,
      disabled: !simplifiable.length,
      title: 'Redraw with fewer nodes, staying within this distance of the current outline. Open lines are left as they are.',
      run: () => {
        const r = simplifyShapes(simplifiable, lv.tol);
        if (!r) return;
        setStatus(r.after < r.before
          ? `Simplified ${r.count} shape(s): ${r.before} → ${r.after} nodes (Ctrl+Z to undo)`
          : `Already as simple as it gets at this level (${r.after} nodes): try a stronger level`);
      },
    });
  }
  items.push({
    label: 'Convert to path', disabled: !convertible.length,
    title: 'Turn the selected shapes into editable paths',
    run: () => setStatus(convertSelectedToPath()),
  });
  items.push({
    label: 'Break Apart (Ctrl+Shift+K)', disabled: !canBreakApart(shapes),
    title: 'Make every outline a solid shape of its own, holes included; the shape a hole was cut from is filled in',
    run: () => setStatus(breakApartSelected()),
  });
  // Align: two or more items line up (to the selection, the key object or the plate, as set in
  // the panel); a single item aligns to the build plate.
  const unitCount = selectionUnits().length;
  const toName = unitCount === 1 ? 'build plate' : { selection: 'selection', key: 'key object', plate: 'build plate' }[appState.alignTo];
  items.push('sep', { heading: 'Alignment' });
  for (const [edge, keys, ic] of [['left', 'Alt+Left', 'alignLeft'], ['hcenter', 'Alt+PgDn', 'alignHCenter'], ['right', 'Alt+Right', 'alignRight'],
    ['top', 'Alt+Up', 'alignTop'], ['vcenter', 'Alt+PgUp', 'alignVCenter'], ['bottom', 'Alt+Down', 'alignBottom'], ['centers', 'Alt+Home', 'alignCenters']]) {
    items.push({
      icon: ic,
      label: `${ALIGN_EDGES[edge].replace('Align ', '').replace(/^./, (c) => c.toUpperCase())} (${keys})`,
      title: `${ALIGN_EDGES[edge]}, lined up to the ${toName}`,
      run: () => setStatus(alignSelected(edge)),
    });
  }
  items.push({ icon: 'centerPlate', label: 'Center on plate (Shift+Home)', title: 'Move the whole selection to the middle of the build plate, keeping the spacing', run: () => setStatus(centerOnPlate()) });
  // Boolean tools, for two or more shapes.
  if (shapes.length >= 2) {
    const units = booleanUnits();
    items.push('sep', { heading: 'Boolean' });
    for (const op of ['assistant', 'union', 'subtract', 'intersect', 'weld']) {
      const info = BOOLEAN_OPS[op];
      const reason = booleanReason(op, units);
      items.push({ label: `${info.label}${op === 'assistant' ? '…' : ''} (${info.keys})`, disabled: !!reason, title: reason || info.title, run: () => runBoolean(op) });
    }
  }
  // Move to another layer (top layer first, like the Objects list).
  const layers = appState.doc.layers;
  if (layers.length > 1) {
    items.push('sep', { heading: 'Move to layer' });
    const onlyLayer = shapes.every((s) => s.layerId === shapes[0].layerId) ? shapes[0].layerId : null;
    for (let i = layers.length - 1; i >= 0; i--) {
      const L = layers[i];
      items.push({ label: `${L.name}${L.id === onlyLayer ? ' (here now)' : ''}`, disabled: L.id === onlyLayer, run: () => setStatus(moveShapesToLayer(shapes.map((s) => s.id), L.id)) });
    }
  }
  items.push('sep');
  if (groupOfOne && groupOfOne.length > 1) {
    items.push({ label: 'Select its whole group', run: () => setSelection(groupOfOne) });
  }
  if (onRename && (one || heading)) items.push({ key: 'R', label: 'Rename', run: onRename });
  items.push(
    { label: 'Cut (Ctrl+X)', run: () => setStatus(cutSelected()) },
    { label: 'Copy (Ctrl+C)', title: 'Ctrl+V pastes it, also into another project', run: () => setStatus(copySelected()) },
    { key: 'D', label: 'Duplicate (Ctrl+D)', run: duplicateSelected },
    { label: 'Repeat…', title: 'Evenly spaced copies in a row, a grid or a circle', run: openRepeat },
    { label: 'Delete (Delete key)', run: deleteSelected },
    'sep',
    { label: 'Raise (Page Up)', run: () => reorderSelected(1) },
    { label: 'Lower (Page Down)', run: () => reorderSelected(-1) },
    { key: 'H', label: 'Hide', run: () => updateShapes(shapes.map((s) => s.id), (s) => { s.visible = false; }) },
  );
  showContextMenu(clientX, clientY, items);
  return true;
}
