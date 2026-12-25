// The single source of truth for the running app. Modules read from it and change it only
// through setState() (or the document helpers that call it), so subscribers hear every change.
import pkg from '../../package.json';

export function blankDocument() {
  return {
    name: 'Untitled',
    shapes: [],          // bottom-most first
    // One slab of the print per layer, bottom first (see core/layers.js).
    layers: [{ id: `L${Date.now().toString(36)}`, name: 'Layer 1', thickness: 2, visible: true, locked: false, inlay: false }],
    activeLayerId: null, // where new shapes go (null: the top layer)
    faceDown: false,     // print upside down: the 3D view and 3MF flip and mirror the design
    groups: {},          // groupId -> { name, parentId } (groups can sit inside groups)
    embeddedColors: {},  // custom colors carried inside an opened project file
    fileHandle: null,    // where Save writes (File System Access API), if known
    dirty: false,
  };
}

export const appState = {
  version: pkg.version,
  mode: 'design2d',        // 'design2d' | 'revolve' | 'view3d' (revolve draws on the 2D canvas too)
  plate: { width: 256, depth: 256 }, // mm
  engine: { status: 'loading', loadMs: null, error: null },

  doc: blankDocument(),
  docVersion: 0,           // bumps on every document change
  historyVersion: 0,       // bumps when undo/redo availability may have changed
  selection: [],           // selected shape ids
  tool: 'select',
  tool3d: 'move',          // 3D view: select | move | rotate | scale | drop (pick what to rest on) | pull | lay | hole | measure
  snap: { enabled: false, step: 1 }, // mm; off: hold Alt while dragging to snap
  lockProportions: true,

  nodeSelection: [],       // node tool: selected node indices of the selected path
  nodeContour: 0,          // node tool: which outline of the selected path is being edited
  nodeOthers: {},          // node tool: selected nodes on the other outlines too { outline: [indices] }
                           // (a drag box over several holes); cleared when nodeSelection changes
  textDefaults: null,      // last used text settings (font, size, spacing, align)
  fontsVersion: 0,         // bumps when more fonts become available
  offset: { distance: 2, corners: 'round' },  // last used Offset settings
  circleLevel: 'near',     // Circles tools: how far from round still counts
  alignTo: 'selection', // align target for 2+ items: selection | key | plate
  soloLayerId: null,      // show only this layer (a way of looking; not saved, not used by export)
  dimOtherLayers: false,  // 2D view: fade shapes that aren't on the active layer
  section: { on: false, axis: 'y', at: 0, side: 1 }, // 3D view: cut open at `at` mm; side 1 hides what is before it
  exploded: { on: false, gap: 10 }, // 3D view: layers pulled apart by `gap` mm (preview only)
  booleanOp: 'assistant', // what the stacked Boolean button does on a plain click
  // Subtract and Intersection add the result as a new shape and keep both originals (remembered
  // in this browser).
  booleanKeep: (() => { try { return localStorage.getItem('layerforge.booleanKeep') === '1'; } catch { return false; } })(),
  booleanPreview: null, // Boolean Assistant: { pieces, colorId, ids } drawn over the 2D view
  keyId: null,          // the key object (last clicked shape); with alignTo 'key' the others line up to it
  silhouette: { border: 2, joinGaps: 0, thickness: 2, keepHoles: false, lift: true }, // last used Silhouette settings
  preview: { status: 'idle', shapes: 0, colors: 0, triangles: 0, buildMs: 0, problems: [] },

  currentFilament: 'white',
  activePalette: 'inland-pla',
  colorsVersion: 0,        // bumps when custom colors change
};

const listeners = new Set();

export function setState(patch) {
  // The extra outlines' node selection belongs with the node selection it was made with.
  if (('nodeSelection' in patch || 'nodeContour' in patch) && !('nodeOthers' in patch) && Object.keys(appState.nodeOthers).length) {
    patch = { ...patch, nodeOthers: {} };
  }
  Object.assign(appState, patch);
  for (const fn of listeners) fn(appState, patch);
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// The 2D canvas is in use (drawing, or the Revolve / Sweep tab, which works on the same canvas).
export const is2dMode = (mode = appState.mode) => mode === 'design2d' || mode === 'revolve';
