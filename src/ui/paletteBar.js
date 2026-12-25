// Bottom color bar. Clicking a color sets the color for new shapes and recolors the selection.
import { appState, setState, subscribe } from '../core/appState.js';
import { updateShapes } from '../core/document.js';
import { PALETTES } from '../core/palettes.js';
import { customColors, addCustomColor, removeCustomColor } from '../core/colors.js';
import { isClosed, DEFAULT_LINE } from '../core/geometry.js';
import { setStatus } from './shell.js';

export function initPaletteBar() {
  const select = document.getElementById('paletteSelect');
  const box = document.getElementById('swatches');
  const customBox = document.getElementById('customSwatches');
  const projectBox = document.getElementById('projectSwatches');
  const projectSep = document.getElementById('projectColorsSep');
  const projectLabel = document.getElementById('projectColorsLabel');
  const addBtn = document.getElementById('btnAddColor');
  const dialog = document.getElementById('colorDialog');
  const form = document.getElementById('colorForm');
  const nameInput = document.getElementById('colorName');
  const hexInput = document.getElementById('colorHex');

  for (const p of PALETTES) select.add(new Option(p.name, p.id));
  select.value = appState.activePalette;
  select.addEventListener('change', () => setState({ activePalette: select.value }));

  function pick(colorId) {
    setState({ currentFilament: colorId });
    if (appState.selection.length) updateShapes(appState.selection, (s) => { s.colorId = colorId; });
  }

  // Shift+click: the color of the selected closed shapes' line (they get a line if they had none).
  function pickLine(colorId) {
    const ids = appState.doc.shapes.filter((s) => appState.selection.includes(s.id) && isClosed(s) && s.type !== 'mesh').map((s) => s.id);
    if (!ids.length) { setStatus('Select one or more closed shapes, then Shift+click a color to color their line', true); return; }
    updateShapes(ids, (s) => { s.stroke = { ...(s.stroke?.width > 0 ? s.stroke : DEFAULT_LINE), colorId }; });
  }

  function swatch(color, brand, removable) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch';
    b.style.background = color.hex;
    b.title = `${brand} · ${color.name} · recolors the selected shapes and is used for new shapes · Shift+click colors their line${removable ? ' · right-click to remove' : ''}`;
    b.classList.toggle('current', appState.currentFilament === color.id);
    b.addEventListener('click', (e) => (e.shiftKey ? pickLine(color.id) : pick(color.id)));
    if (removable) {
      b.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        if (confirm(`Remove "${color.name}" from My colors? Shapes using it keep their color in this project.`)) removeCustomColor(color.id);
      });
    }
    return b;
  }

  let shown = '';
  function render() {
    // Every edit gets here; the bar itself seldom changes.
    const inUse = [...new Set(appState.doc.shapes.map((s) => s.colorId))].filter((id) => appState.doc.embeddedColors?.[id]);
    const now = JSON.stringify([appState.activePalette, appState.colorsVersion, appState.currentFilament, inUse, appState.doc.embeddedColors]);
    if (now === shown) return;
    shown = now;
    const palette = PALETTES.find((p) => p.id === appState.activePalette) || PALETTES[0];
    box.replaceChildren(...palette.colors.map((c) => swatch(c, palette.name, false)));
    const mine = customColors();
    customBox.replaceChildren(...mine.map((c) => swatch(c, 'My colors', true)));
    // Colors carried by the document (imports, opened projects) that are still in use.
    const used = new Set(appState.doc.shapes.map((s) => s.colorId));
    const project = Object.entries(appState.doc.embeddedColors || {})
      .filter(([id]) => used.has(id) || appState.currentFilament === id)
      .map(([id, c]) => ({ id, ...c }));
    projectBox.replaceChildren(...project.map((c) => swatch(c, 'In this project', false)));
    projectSep.hidden = projectLabel.hidden = !project.length;
  }

  addBtn.addEventListener('click', () => {
    nameInput.value = '';
    dialog.showModal();
    nameInput.focus();
  });
  document.getElementById('colorCancel').addEventListener('click', () => dialog.close());
  form.addEventListener('submit', () => {
    const color = addCustomColor(nameInput.value, hexInput.value);
    pick(color.id);
  });

  subscribe((s, patch) => {
    if ('activePalette' in patch || 'colorsVersion' in patch || 'currentFilament' in patch || 'doc' in patch || 'docVersion' in patch) render();
  });
  render();
}
