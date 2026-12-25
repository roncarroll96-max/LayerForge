// Filament colors: built-in brand palettes, the user's own named colors (remembered in this
// browser), and colors embedded in an opened project file (so friends see your custom colors).
import { appState, setState } from './appState.js';
import { PALETTES } from './palettes.js';
import { createLogger } from './log.js';

const log = createLogger('colors');
const STORAGE_KEY = 'layerforge.customColors';

let custom = loadCustom();

function loadCustom() {
  try {
    const list = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(list) ? list.filter((c) => c && c.id && c.hex) : [];
  } catch (err) {
    log.warn('could not read saved custom colors', err);
    return [];
  }
}

function saveCustom() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(custom));
  } catch (err) {
    log.warn('could not save custom colors', err);
  }
  setState({ colorsVersion: appState.colorsVersion + 1 });
}

export function customColors() {
  return custom;
}

export function findColor(id) {
  for (const p of PALETTES) {
    const c = p.colors.find((c) => c.id === id);
    if (c) return { ...c, brand: p.name };
  }
  const mine = custom.find((c) => c.id === id);
  if (mine) return { ...mine, brand: 'My colors' };
  const embedded = appState.doc.embeddedColors?.[id];
  if (embedded) return { ...embedded, id, brand: 'From project' };
  return null;
}

const builtInHex = new Map(PALETTES.flatMap((p) => p.colors.map((c) => [c.id, c.hex])).reverse()); // first palette wins

export function colorHex(id) {
  return builtInHex.get(id) || findColor(id)?.hex || '#bbbbbb';
}

export function addCustomColor(name, hex) {
  const color = { id: `c-${Date.now().toString(36)}`, name: name.trim() || hex, hex };
  custom = [...custom, color];
  saveCustom();
  log.info(`added custom color ${color.name} ${color.hex}`);
  return color;
}

export function removeCustomColor(id) {
  const color = custom.find((c) => c.id === id);
  if (!color) return;
  // Keep shapes that use it displaying correctly in this document.
  if (appState.doc.shapes.some((s) => s.colorId === id)) {
    appState.doc.embeddedColors[id] = { name: color.name, hex: color.hex };
  }
  custom = custom.filter((c) => c.id !== id);
  saveCustom();
}

// Colors a document needs that aren't in the built-in palettes (written into project files).
export function colorsToEmbed(doc) {
  const out = {};
  for (const s of doc.shapes) {
    if (PALETTES.some((p) => p.colors.some((c) => c.id === s.colorId))) continue;
    const c = findColor(s.colorId);
    if (c) out[s.colorId] = { name: c.name, hex: c.hex };
  }
  return out;
}
