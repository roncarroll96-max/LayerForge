// LayerForge project files (.lfp): plain JSON, so they're easy to back up, share and inspect.
// Version 2 (0.3) adds heights, stacking and groups; version 1 files open with default heights.
import { appState, blankDocument } from '../core/appState.js';
import { colorsToEmbed } from '../core/colors.js';
import { DEFAULT_BASE_THICKNESS } from '../core/document.js';

export const FORMAT = 'layerforge-project';
export const FORMAT_VERSION = 2;
const SHAPE_TYPES = new Set(['rect', 'ellipse', 'polygon', 'star', 'path', 'region', 'text']);
const isRing = (r) => Array.isArray(r) && r.length >= 3 && r.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
const pt = (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);
const validPath = (p) => (Array.isArray(p?.nodes)
  ? p.nodes.length >= 2 && p.nodes.every((n) => pt(n?.p) && (n.i == null || pt(n.i)) && (n.o == null || pt(n.o)))
  : Array.isArray(p?.pts) && p.pts.length >= 2 && p.pts.every(pt));
const validText = (p) => typeof p?.text === 'string' && p.font && typeof p.font.key === 'string'
  && Array.isArray(p.pieces) && p.pieces.every((pc) => isRing(pc.outer) && (pc.holes || []).every(isRing));
const validRegion = (p) => Array.isArray(p?.pieces) && p.pieces.length > 0
  && p.pieces.every((pc) => isRing(pc.outer) && (pc.holes || []).every(isRing));
const num = (v, fallback) => (Number.isFinite(v) ? v : fallback);

export function serializeProject(doc) {
  return JSON.stringify({
    format: FORMAT,
    formatVersion: FORMAT_VERSION,
    appVersion: appState.version,
    savedAt: new Date().toISOString(),
    plate: appState.plate,
    colors: colorsToEmbed(doc),
    groups: doc.groups,
    shapes: doc.shapes,
  }, null, 2);
}

// Returns { doc, plate, skipped } or throws an Error with a message suitable for the user.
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

  const groups = data.groups && typeof data.groups === 'object' ? data.groups : {};
  const shapes = [];
  const skipped = [];
  for (const s of data.shapes) {
    if (!s || !SHAPE_TYPES.has(s.type) || ![s.x, s.y, s.width, s.height].every(Number.isFinite)
      || (s.type === 'region' && !validRegion(s.params))
      || (s.type === 'path' && !validPath(s.params))
      || (s.type === 'text' && !validText(s.params))) {
      skipped.push(s?.name || '(unnamed)');
      continue;
    }
    shapes.push({
      id: String(s.id),
      name: String(s.name || s.type),
      type: s.type,
      x: s.x, y: s.y, width: s.width, height: s.height,
      rotation: num(s.rotation, 0),
      colorId: String(s.colorId || 'gray'),
      visible: s.visible !== false,
      z: num(s.z, 0),
      thickness: num(s.thickness, DEFAULT_BASE_THICKNESS),
      restsOn: s.restsOn ? String(s.restsOn) : null,
      groupId: s.groupId && groups[s.groupId] ? String(s.groupId) : null,
      params: s.params && typeof s.params === 'object' ? s.params : {},
    });
  }
  // Drop links to shapes that didn't load.
  const ids = new Set(shapes.map((s) => s.id));
  for (const s of shapes) if (s.restsOn && !ids.has(s.restsOn)) s.restsOn = null;

  const doc = blankDocument();
  doc.name = fileName.replace(/\.lfp$/i, '');
  doc.shapes = shapes;
  doc.groups = groups;
  doc.embeddedColors = data.colors && typeof data.colors === 'object' ? data.colors : {};
  const plate = data.plate && Number.isFinite(data.plate.width) && Number.isFinite(data.plate.depth)
    ? { width: data.plate.width, depth: data.plate.depth }
    : null;
  return { doc, plate, skipped };
}
