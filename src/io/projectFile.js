// LayerForge project files (.lfp): plain JSON, so they're easy to back up, share and inspect.
import { appState, blankDocument } from '../core/appState.js';
import { colorsToEmbed } from '../core/colors.js';

export const FORMAT = 'layerforge-project';
export const FORMAT_VERSION = 1;
const SHAPE_TYPES = new Set(['rect', 'ellipse', 'polygon', 'star', 'path']);

export function serializeProject(doc) {
  return JSON.stringify({
    format: FORMAT,
    formatVersion: FORMAT_VERSION,
    appVersion: appState.version,
    savedAt: new Date().toISOString(),
    plate: appState.plate,
    colors: colorsToEmbed(doc),
    shapes: doc.shapes,
  }, null, 2);
}

// Returns { doc, plate } or throws an Error with a message suitable for the user.
export function parseProject(text, fileName = 'Untitled') {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('This file is not a LayerForge project (it is not valid JSON).');
  }
  if (data?.format !== FORMAT) throw new Error('This file is not a LayerForge project.');
  if (data.formatVersion > FORMAT_VERSION) {
    throw new Error(`This project was saved by a newer LayerForge (${data.appVersion}). Please update LayerForge.`);
  }
  if (!Array.isArray(data.shapes)) throw new Error('The project file is damaged: it has no shape list.');

  const shapes = [];
  const skipped = [];
  for (const s of data.shapes) {
    if (!s || !SHAPE_TYPES.has(s.type) || ![s.x, s.y, s.width, s.height].every(Number.isFinite)) {
      skipped.push(s?.name || '(unnamed)');
      continue;
    }
    shapes.push({
      id: String(s.id),
      name: String(s.name || s.type),
      type: s.type,
      x: s.x, y: s.y, width: s.width, height: s.height,
      rotation: Number.isFinite(s.rotation) ? s.rotation : 0,
      colorId: String(s.colorId || 'gray'),
      visible: s.visible !== false,
      params: s.params && typeof s.params === 'object' ? s.params : {},
    });
  }

  const doc = blankDocument();
  doc.name = fileName.replace(/\.lfp$/i, '');
  doc.shapes = shapes;
  doc.embeddedColors = data.colors && typeof data.colors === 'object' ? data.colors : {};
  const plate = data.plate && Number.isFinite(data.plate.width) && Number.isFinite(data.plate.depth)
    ? { width: data.plate.width, depth: data.plate.depth }
    : null;
  return { doc, plate, skipped };
}
