// Shared helpers for importers: matching imported colors to filaments, building region shapes
// from world-space pieces, and adding a batch of imported shapes as one undo step.
import { appState } from '../core/appState.js';
import {
  changeDoc, newId, setSelection, DEFAULT_BASE_THICKNESS, pruneGroups, topGroupId,
} from '../core/document.js';
import { regionFromWorldPieces, bboxOfPoints } from '../core/geometry.js';
import { shapePieces, silhouettePieces } from '../core/shapeOps.js';
import { PALETTES } from '../core/palettes.js';
import { customColors } from '../core/colors.js';
import { createLogger } from '../core/log.js';
import { layersFromHeights, plateAndColorLayers } from '../core/layers.js';

const log = createLogger('import');

// ---------- colors ----------
function hexToRgb(hex) {
  const h = String(hex).replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6);
  const n = parseInt(full, 16);
  return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : null;
}

export function normalizeHex(hex) {
  const rgb = hexToRgb(hex);
  return rgb ? `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}` : null;
}

function lab([r, g, b]) {
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const R = lin(r), G = lin(g), B = lin(b);
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047);
  const y = f(R * 0.2126 + G * 0.7152 + B * 0.0722);
  const z = f((R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

const deltaE = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const SAME_COLOR = 6; // ΔE below this looks the same: reuse the existing filament

// A filament color id for an imported color: an existing filament if it looks the same,
// otherwise a color carried inside this project (named after the source's filament name, if any).
export function importColor(hex, name) {
  const norm = normalizeHex(hex) || '#808080';
  const target = lab(hexToRgb(norm));
  const candidates = [
    ...(PALETTES.find((p) => p.id === appState.activePalette)?.colors || []),
    ...customColors(),
    ...Object.entries(appState.doc.embeddedColors || {}).map(([id, c]) => ({ id, ...c })),
  ];
  let best = null, bestD = Infinity;
  for (const c of candidates) {
    const rgb = hexToRgb(c.hex);
    if (!rgb) continue;
    const d = deltaE(target, lab(rgb));
    if (d < bestD) { bestD = d; best = c; }
  }
  if (best && bestD < SAME_COLOR) return best.id;
  const id = `imp-${norm.slice(1)}`;
  appState.doc.embeddedColors[id] = { name: (name && String(name).trim()) || norm.toUpperCase(), hex: norm };
  return id;
}

// ---------- shapes ----------
// A complete region shape from world pieces (mm, Y up). Returns null if there is nothing to fill.
export function regionShape(pieces, { name, colorId, z = 0, thickness = DEFAULT_BASE_THICKNESS }) {
  if (!pieces.length) return null;
  return {
    id: newId(),
    name,
    type: 'region',
    colorId,
    visible: true,
    z,
    thickness,
    restsOn: null,
    groupId: null,
    ...regionFromWorldPieces(pieces),
  };
}

// Pieces in reading order: top row first, left to right (rows are 5 mm bands).
export function readingOrder(pieces) {
  const key = (pc) => { const b = bboxOfPoints(pc.outer); return [b.maxY, (b.minX + b.maxX) / 2]; };
  return pieces.map((pc) => ({ pc, k: key(pc) }))
    .sort((a, b) => Math.round(b.k[0] / 5) - Math.round(a.k[0] / 5) || a.k[1] - b.k[1])
    .map((e) => e.pc);
}

// Shapes for one color split into separate pieces, in a group named after the color
// ("Red" holding "Red 1", "Red 2"…). `pieceLists` are the world pieces of each part.
export function pieceGroup(pieceLists, { name, colorId, z, thickness }, groups) {
  const gid = pieceLists.length > 1 ? newId('g') : null;
  if (gid) groups[gid] = { name, parentId: null };
  return pieceLists.map((pieces, i) => {
    const r = regionShape(pieces, { name: pieceLists.length > 1 ? `${name} ${i + 1}` : name, colorId, z, thickness });
    if (r) r.groupId = gid;
    return r;
  }).filter(Boolean);
}

// Every shape made of several separate pieces becomes one shape per piece, grouped by shape.
// Returns { shapes, groups }.
export function splitIntoPieces(shapes) {
  const out = [];
  const groups = {};
  for (const s of shapes) {
    const pieces = shapePieces(s);
    if (pieces.length < 2) { out.push(s); continue; }
    out.push(...pieceGroup(readingOrder(pieces).map((pc) => [pc]), s, groups));
  }
  return { shapes: out, groups };
}

// A backing under imported shapes: one outline around all of them at z 0, with the shapes
// lifted onto it. Returns the backing shape (put it first, at the bottom of the stack).
export function backingFor(shapes, { border, joinGaps, thickness, colorId }) {
  const pieces = silhouettePieces(shapes.flatMap(shapePieces), { border, joinGaps });
  const back = regionShape(pieces, { name: 'Backing', colorId, z: 0, thickness });
  if (back) for (const s of shapes) s.z = (s.z || 0) + thickness;
  return back;
}

// World box around a list of piece lists.
export function piecesBox(pieceLists) {
  const pts = pieceLists.flat().flatMap((pc) => [pc.outer, ...pc.holes].flat());
  return pts.length ? bboxOfPoints(pts) : null;
}

// Move and scale world pieces: p -> (p - from) * k + to.
export function transformPieces(pieces, { from = [0, 0], to = [0, 0], k = 1 }) {
  const f = ([x, y]) => [(x - from[0]) * k + to[0], (y - from[1]) * k + to[1]];
  return pieces.map((pc) => ({ outer: pc.outer.map(f), holes: pc.holes.map((h) => h.map(f)) }));
}

// Adds shapes (bottom of the stack first) in one undo step and selects them. `groups` are the
// importer's own groups ({ id: { name, parentId } }, shapes point at them by groupId). With a
// `groupName`, everything is wrapped in one more group of that name when there is more than one
// piece; the importer's groups then sit inside it.
// Layers: into an empty project the import's own layers (backplate, colors) replace the starting
// layer. Into a project with shapes it shares the existing layers from the bottom up (its backplate
// on the bottom layer, its colors on the next), so designs sit side by side on the plate; its shapes
// then follow those layers' thicknesses, and layers it needs beyond the existing ones are added on
// top. The returned list carries a `layerNote` for the status line.
// layerName names the new layers when there is no groupName (an import that comes in ungrouped).
export function addImportedShapes(shapes, { groupName, layerName = groupName, groups = {}, oneColorLayer = false } = {}) {
  if (!shapes.length) return [];
  const temp = { shapes, groups: structuredClone(groups) };
  pruneGroups(temp); // a group needs at least two things inside it
  if (groupName) {
    const tops = new Set(shapes.map((s) => topGroupId(s, temp.groups) || `s:${s.id}`));
    if (tops.size > 1) {
      const outer = newId('g');
      for (const g of Object.values(temp.groups)) if (!g.parentId) g.parentId = outer;
      for (const s of shapes) if (!s.groupId) s.groupId = outer;
      temp.groups[outer] = { name: groupName, parentId: null };
    }
  }
  // Layers from the importer's heights: a backplate layer and a color layer above it (one per
  // height when colors are raised). A traced picture (oneColorLayer) always keeps all its colors on
  // one layer; raised colors are lifted within it. Imported models on their own go on the active layer.
  let newLayers = [];
  let layerNote = '';
  let lastLayerId = null;
  if (shapes.every((s) => s.type === 'mesh')) {
    for (const s of shapes) { s.layerId = appState.doc.activeLayerId; s.ownThickness = s.thickness; }
  } else {
    newLayers = oneColorLayer
      ? plateAndColorLayers(shapes, (s) => BACKPLATE_NAME.test(s.name))
      : layersFromHeights(shapes);
    nameImportLayers(newLayers, shapes, layerName || 'Import');
    if (appState.doc.shapes.length) {
      const shared = appState.doc.layers.filter((l) => !l.inlay);
      const placed = [];
      const changed = [];
      newLayers = newLayers.filter((nl, i) => {
        const target = shared[i];
        if (!target) return true; // more layers than the project has: add this one on top
        for (const s of shapes) if (s.layerId === nl.id) s.layerId = target.id;
        placed.push(`${nl.name.replace(`${layerName || 'Import'} `, '')} → ${target.name}`);
        if (Math.abs(nl.thickness - target.thickness) > 1e-6) changed.push(`${nl.thickness} → ${target.thickness} mm`);
        lastLayerId = target.id;
        return false;
      });
      layerNote = `shared layers: ${placed.join(', ')}`
        + (changed.length ? ` (thickness follows those layers: ${changed.join(', ')})` : '')
        + (newLayers.length ? ` · added ${newLayers.map((l) => l.name).join(', ')} on top` : '');
    }
  }
  changeDoc((doc) => {
    Object.assign(doc.groups, temp.groups);
    if (!doc.shapes.length && newLayers.length) doc.layers = newLayers;
    else doc.layers.push(...newLayers);
    const last = newLayers[newLayers.length - 1]?.id || lastLayerId;
    if (last) doc.activeLayerId = last;
    doc.shapes.push(...shapes);
  });
  setSelection(shapes.map((s) => s.id));
  log.info(`imported ${shapes.length} shape(s)${groupName ? ` as "${groupName}"` : ''}${layerNote ? `, ${layerNote}` : ''}`);
  return Object.assign(shapes, { layerNote });
}

const BACKPLATE_NAME = /^(backplate|backing)$/i;

// "<file> backplate", "<file> colors" (numbered when there are several color layers).
function nameImportLayers(layers, shapes, base) {
  if (layers.length === 1) { layers[0].name = base; return; }
  const isPlate = (l) => shapes.filter((s) => s.layerId === l.id).every((s) => BACKPLATE_NAME.test(s.name));
  const colorLayers = layers.filter((l) => !isPlate(l));
  for (const l of layers) {
    const k = colorLayers.indexOf(l);
    l.name = k < 0 ? `${base} backplate` : colorLayers.length > 1 ? `${base} colors ${k + 1}` : `${base} colors`;
  }
}

// How much to shrink something w × h mm so it fits on the plate (1 = fits already).
export function fitScale(w, h, margin = 0.95) {
  const k = Math.min((appState.plate.width * margin) / w, (appState.plate.depth * margin) / h);
  return k < 1 ? k : 1;
}

export const baseName = (fileName) => String(fileName || 'Import').replace(/\.[^.]+$/, '');
