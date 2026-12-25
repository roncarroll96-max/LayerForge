// Copy, cut and paste shapes (Ctrl+C / X / V). The copy is kept in this tab, so it can also be
// pasted into another project opened here. It isn't put on the system clipboard.
import { appState } from './appState.js';
import { selectedShapes, addCopies, wholeGroups, copyShape, deleteSelected } from './document.js';
import { withFollowers } from './together.js';
import { colorsToEmbed } from './colors.js';

const PASTE_STEP = 5; // mm right and down for each paste, so a copy never hides the original
let clip = null;      // { shapes, groups, colors, pastes }

const count = (n) => `${n} shape${n === 1 ? '' : 's'}`;

export function copySelected() {
  const src = withFollowers(selectedShapes());
  if (!src.length) return 'Select something to copy first';
  const groups = {};
  for (const id of wholeGroups(src)) groups[id] = { ...appState.doc.groups[id] };
  clip = { shapes: src.map(copyShape), groups, colors: colorsToEmbed({ shapes: src }), pastes: 1 };
  return `Copied ${count(src.length)} · Ctrl+V to paste`;
}

export function cutSelected() {
  if (!selectedShapes().length) return 'Select something to cut first';
  copySelected();
  clip.pastes = 0; // the original is gone: the first paste goes back where it was
  deleteSelected();
  return `Cut ${count(clip.shapes.length)} · Ctrl+V to paste`;
}

export function pasteShapes() {
  if (!clip) return 'Nothing to paste yet: select shapes and press Ctrl+C';
  const shift = clip.pastes++ * PASTE_STEP;
  // Each shape goes back to its own layer; where that isn't there (another project) or is locked,
  // to the active layer.
  const layers = new Map(appState.doc.layers.map((l) => [l.id, l]));
  const src = clip.shapes.map((s) => {
    const L = layers.get(s.layerId);
    return { ...copyShape(s), x: s.x + shift, y: s.y - shift, layerId: L && !L.locked ? L.id : appState.doc.activeLayerId };
  });
  // Colors the other project knew and this one doesn't.
  appState.doc.embeddedColors = { ...clip.colors, ...appState.doc.embeddedColors };
  const pasted = addCopies(src, clip.groups);
  if (!selectedShapes().length) return `Pasted ${count(pasted.length)} onto a locked layer: unlock it to select them`;
  return `Pasted ${count(pasted.length)}`;
}
