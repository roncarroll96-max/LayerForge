// LayerForge project files (.lfp): plain JSON, so they're easy to back up, share and inspect.
// Version 2 (0.3) adds heights, stacking and groups; version 1 files open with default heights.
// Version 3 (0.7) adds layers; older files get layers built from their shapes' heights.
import { appState, blankDocument } from '../core/appState.js';
import { colorsToEmbed } from '../core/colors.js';
import { DEFAULT_BASE_THICKNESS, pruneGroups } from '../core/document.js';
import { meshesForDoc, loadMeshes } from '../core/meshStore.js';
import { layersFromHeights, LAYER_THICKNESS } from '../core/layers.js';

export const FORMAT = 'layerforge-project';
export const FORMAT_VERSION = 3;
const SHAPE_TYPES = new Set(['rect', 'ellipse', 'polygon', 'star', 'path', 'region', 'text', 'mesh']);
const isRing = (r) => Array.isArray(r) && r.length >= 3 && r.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
const pt = (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);
const validNodes = (list, min) => Array.isArray(list) && list.length >= min
  && list.every((n) => pt(n?.p) && (n.i == null || pt(n.i)) && (n.o == null || pt(n.o)));
const validPath = (p) => (Array.isArray(p?.nodes)
  ? validNodes(p.nodes, 2) && (p.more == null || (p.closed && Array.isArray(p.more) && p.more.every((l) => validNodes(l, 3))))
  : Array.isArray(p?.pts) && p.pts.length >= 2 && p.pts.every(pt));
const validText = (p) => typeof p?.text === 'string' && p.font && typeof p.font.key === 'string'
  && Array.isArray(p.pieces) && p.pieces.every((pc) => isRing(pc.outer) && (pc.holes || []).every(isRing));
const validStroke = (st) => !!st && typeof st === 'object' && Number.isFinite(st.width) && st.width > 0;
const validRegion = (p) => Array.isArray(p?.pieces) && p.pieces.length > 0
  && p.pieces.every((pc) => isRing(pc.outer) && (pc.holes || []).every(isRing));
const validMesh = (p, loaded) => typeof p?.meshId === 'string' && loaded.has(p.meshId)
  && [p.natural?.w, p.natural?.h, p.natural?.d].every((v) => Number.isFinite(v) && v > 0)
  && Array.isArray(p.pieces) && p.pieces.every((pc) => isRing(pc.outer) && (pc.holes || []).every(isRing));
const num = (v, fallback) => (Number.isFinite(v) ? v : fallback);

// indent: spaces per level (saved files are easy to read; the recovery copy does without).
export function serializeProject(doc, indent = 2) {
  return JSON.stringify({
    format: FORMAT,
    formatVersion: FORMAT_VERSION,
    appVersion: appState.version,
    savedAt: new Date().toISOString(),
    plate: appState.plate,
    colors: colorsToEmbed(doc),
    groups: doc.groups,
    layers: doc.layers.map(({ id, name, thickness, visible, locked, inlay }) => ({ id, name, thickness, visible, locked, inlay })),
    activeLayerId: doc.activeLayerId,
    faceDown: !!doc.faceDown,
    shapes: doc.shapes,
    meshes: meshesForDoc(doc),
  }, null, indent);
}

// Returns { doc, plate, skipped, layersMade } or throws an Error with a message suitable for the user.
// A grip that makes no sense is left off.
function withGrip(params) {
  if (!params.grip) return params;
  const { grip: { kind, count, depth }, ...rest } = params;
  return Number.isInteger(count) && count >= 3 && count <= 2000 && depth > 0 && Number.isFinite(depth) ? { ...rest, grip: { kind: kind === 'dents' ? 'dents' : 'ridges', count, depth } } : rest;
}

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

  const groups = {};
  if (data.groups && typeof data.groups === 'object') {
    for (const [id, g] of Object.entries(data.groups)) {
      if (!g || typeof g !== 'object') continue;
      groups[id] = { name: String(g.name || 'Group'), parentId: g.parentId ? String(g.parentId) : null };
    }
  }
  const shapes = [];
  const skipped = [];
  const loadedMeshes = loadMeshes(data.meshes);
  for (const s of data.shapes) {
    if (!s || !SHAPE_TYPES.has(s.type) || ![s.x, s.y, s.width, s.height].every(Number.isFinite)
      || (s.type === 'region' && !validRegion(s.params))
      || (s.type === 'path' && !validPath(s.params))
      || (s.type === 'text' && !validText(s.params))
      || (s.type === 'mesh' && !validMesh(s.params, loadedMeshes))) {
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
      ...(s.on ? { on: String(s.on) } : {}),
      layerId: s.layerId ? String(s.layerId) : null,
      ownThickness: Number.isFinite(s.ownThickness) && s.ownThickness > 0 ? s.ownThickness : null,
      lift: num(s.lift, 0),
      groupId: s.groupId && groups[s.groupId] ? String(s.groupId) : null,
      params: withGrip(s.params && typeof s.params === 'object' ? s.params : {}),
      ...(s.noFill ? { noFill: true } : {}),
      ...(validStroke(s.stroke) ? {
        stroke: {
          width: s.stroke.width,
          colorId: s.stroke.colorId ? String(s.stroke.colorId) : null,
          align: ['inside', 'outside'].includes(s.stroke.align) ? s.stroke.align : 'center',
          join: s.stroke.join === 'round' ? 'round' : 'sharp',
        },
      } : {}),
      ...(s.shell && Number.isFinite(s.shell.wall) && s.shell.wall > 0 ? {
        shell: { wall: s.shell.wall, open: ['bottom', 'none'].includes(s.shell.open) ? s.shell.open : 'top' },
      } : {}),
      ...(s.edge && Number.isFinite(s.edge.size) && s.edge.size > 0 ? {
        edge: {
          kind: s.edge.kind === 'chamfer' ? 'chamfer' : 'fillet',
          size: s.edge.size,
          where: ['bottom', 'both'].includes(s.edge.where) ? s.edge.where : 'top',
        },
      } : {}),
      ...(s.form && ['taper', 'sphere', 'dome'].includes(s.form.kind) ? {
        form: { kind: s.form.kind, ...(s.form.kind === 'taper' ? { top: Math.min(10, Math.max(0, num(s.form.top, 0))) } : {}) },
      } : {}),
      ...(s.thread && s.thread.pitch > 0 && Number.isFinite(s.thread.pitch) ? {
        thread: {
          style: s.thread.style === 'jar' ? 'jar' : 'metric', pitch: s.thread.pitch, room: Math.max(0, num(s.thread.room, 0)),
          lead: ['top', 'bottom', 'none'].includes(s.thread.lead) ? s.thread.lead : 'both',
        },
      } : {}),
      ...(s.onFace ? {
        onFace: {
          style: ['cut', 'flush'].includes(s.onFace.style) ? s.onFace.style : 'raised',
          r: num(s.onFace.r, 0), slope: num(s.onFace.slope, 0), turn: num(s.onFace.turn, 0),
        },
      } : {}),
      ...(s.cut ? { cut: true } : {}),
      ...(s.tilt && (Number.isFinite(s.tilt.x) || Number.isFinite(s.tilt.y)) ? { tilt: { x: num(s.tilt.x, 0), y: num(s.tilt.y, 0) } } : {}),
      ...(s.revolve ? {
        revolve: { axis: ['center', 'right'].includes(s.revolve.axis) ? s.revolve.axis : 'left', angle: Math.min(360, Math.max(1, num(s.revolve.angle, 360))) },
      } : {}),
      ...(s.sweep && Number.isFinite(s.sweep.width) && s.sweep.width > 0 ? {
        sweep: { profile: ['half', 'square', 'v'].includes(s.sweep.profile) ? s.sweep.profile : 'round', width: s.sweep.width },
      } : {}),
    });
  }
  // Drop links to shapes that didn't load.
  const ids = new Set(shapes.map((s) => s.id));
  for (const s of shapes) if (s.restsOn && !ids.has(s.restsOn)) s.restsOn = null;
  for (const s of shapes) if (s.on && (!ids.has(s.on) || s.on === s.id)) delete s.on;

  const doc = blankDocument();
  doc.name = fileName.replace(/\.lfp$/i, '');
  doc.shapes = shapes;
  // Layers: as saved, or (older projects) built from the shapes' heights, which keeps them all.
  let layersMade = 0;
  const savedLayers = Array.isArray(data.layers) ? data.layers.filter((l) => l && l.id).map((l) => ({
    id: String(l.id), name: String(l.name || 'Layer'), thickness: num(l.thickness, LAYER_THICKNESS),
    visible: l.visible !== false, locked: !!l.locked, inlay: !!l.inlay,
  })) : [];
  if (savedLayers.length) {
    doc.layers = savedLayers;
    doc.activeLayerId = data.activeLayerId ? String(data.activeLayerId) : null;
    doc.faceDown = !!data.faceDown;
  } else if (shapes.length) {
    doc.layers = layersFromHeights(shapes);
    layersMade = doc.layers.length;
  }
  doc.groups = groups;
  pruneGroups(doc); // nested groups: cut loops and links to missing groups
  doc.embeddedColors = data.colors && typeof data.colors === 'object' ? data.colors : {};
  const plate = data.plate && Number.isFinite(data.plate.width) && Number.isFinite(data.plate.depth)
    ? { width: data.plate.width, depth: data.plate.depth }
    : null;
  return { doc, plate, skipped, layersMade };
}
