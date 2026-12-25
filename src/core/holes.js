// Ready-made holes for the Hole tool: what to cut for a screw, magnet, nut or insert of a given size.
// A hole is one or two ordinary cutters (geometry.js: shape.cut), grouped, so it can be moved,
// repeated, resized and saved like anything else.
//
// All sizes in mm. Screw holes: ISO 273 close fit; the extra room is added on top, because printed
// holes come out a little small. Heads: ISO 4762 (socket) and ISO 10642 (countersunk, 90°, its full
// width at the sharp edge). Nuts: ISO 4032. Inserts: the hole for common heat-set brass inserts,
// used as it is; makers differ, so the numbers can be changed.
import { METRIC, nominal, threadProblem, usualRoom } from './threads.js';
import { appState } from './appState.js';
import { addGroupOf } from './document.js';
import { isCutter, solidHit, solidSpan, tiltOf } from './geometry.js';
import { isShown, layerById } from './layers.js';
import { rootOf } from './together.js';

const SCREWS = {
  M2: { hole: 2.2, cap: 3.8, sunk: 4.4, nut: 4, nutHigh: 1.6, insert: 3.2, insertDeep: 5 },
  'M2.5': { hole: 2.7, cap: 4.5, sunk: 5.5, nut: 5, nutHigh: 2, insert: 4, insertDeep: 6.7 },
  M3: { hole: 3.2, cap: 5.5, sunk: 6.7, nut: 5.5, nutHigh: 2.4, insert: 4, insertDeep: 6.7 },
  M4: { hole: 4.3, cap: 7, sunk: 9, nut: 7, nutHigh: 3.2, insert: 5.6, insertDeep: 9.1 },
  M5: { hole: 5.3, cap: 8.5, sunk: 11.2, nut: 8, nutHigh: 4.7, insert: 6.4, insertDeep: 10.5 },
  M6: { hole: 6.4, cap: 10, sunk: 13.4, nut: 10, nutHigh: 5.2, insert: 8, insertDeep: 13.7 },
  M8: { hole: 8.4, cap: 13, sunk: 17.9, nut: 13, nutHigh: 6.8, insert: 9.7, insertDeep: 13.7 },
};
const THREADED = Object.keys(METRIC);
const MAGNETS = { '5 × 2': [5, 2], '6 × 2': [6, 2], '6 × 3': [6, 3], '8 × 2': [8, 2], '8 × 3': [8, 3], '10 × 2': [10, 2], '10 × 3': [10, 3], '12 × 3': [12, 3] };

// What each kind asks for. sizes: the ready-made ones; fields: the numbers that can be changed.
export const HOLE_KINDS = {
  plain: { label: 'Plain hole', sizes: null, fields: ['diameter', 'depth'] },
  screw: { label: 'Screw', sizes: Object.keys(SCREWS), fields: ['diameter', 'depth'] },
  counterbore: { label: 'Screw, head sunk in (socket head)', sizes: Object.keys(SCREWS), fields: ['diameter', 'head', 'headDeep', 'depth'] },
  countersink: { label: 'Screw, countersunk (flat head)', sizes: Object.keys(SCREWS), fields: ['diameter', 'head', 'depth'] },
  nut: { label: 'Screw with a nut pocket', sizes: Object.keys(SCREWS), fields: ['diameter', 'head', 'headDeep', 'depth'] },
  magnet: { label: 'Magnet pocket', sizes: Object.keys(MAGNETS), fields: ['diameter', 'depth'] },
  thread: { label: 'Threaded hole (printed thread)', sizes: THREADED, fields: ['diameter', 'pitch', 'room', 'depth'] },
  insert: { label: 'Heat-set insert', sizes: Object.keys(SCREWS), fields: ['diameter', 'depth'] },
};

const round = (v) => Math.round(v * 1000) / 1000;

// The numbers for a kind and size, `room` mm wider than the part that goes in. depth null: all the
// way through.
export function holeDefaults(kind, size, room = 0.2) {
  const r = (v) => round(v + room);
  if (kind === 'plain') return { diameter: 5, depth: null };
  if (kind === 'magnet') { const [d, h] = MAGNETS[size]; return { diameter: r(d), depth: r(h) }; }
  if (kind === 'thread') { const d = nominal(size), [pitch] = METRIC[size]; return { diameter: d, pitch, room: usualRoom(pitch), depth: null }; }
  const s = SCREWS[size];
  if (kind === 'insert') return { diameter: s.insert, depth: s.insertDeep };
  const d = { diameter: r(s.hole), depth: null };
  if (kind === 'counterbore') return { ...d, head: r(s.cap), headDeep: r(Number(size.slice(1))) }; // a socket head is as high as the screw is thick
  if (kind === 'countersink') return { ...d, head: r(s.sunk) };
  if (kind === 'nut') return { ...d, head: r(s.nut), headDeep: r(s.nutHigh) };
  return d;
}

// How deep the wide part goes (0: there is none).
export const headDepth = (kind, h) => (kind === 'countersink' ? round((h.head - h.diameter) / 2) : HOLE_KINDS[kind].fields.includes('headDeep') ? h.headDeep : 0);

// What is wrong with a hole, in words, or ''. room: how much material there is to go into.
export function holeProblem(kind, h, room = Infinity) {
  for (const f of HOLE_KINDS[kind].fields) {
    if (f === 'depth' && h.depth === null) continue;
    if (f !== 'room' && !(h[f] > 0)) return 'Every size must be more than 0 mm';
  }
  if (kind === 'thread') return threadProblem({ style: 'metric', pitch: h.pitch, room: h.room }, h.diameter, Math.min(h.depth ?? Infinity, room));
  const wide = headDepth(kind, h);
  if (HOLE_KINDS[kind].fields.includes('head')) {
    if (h.head <= h.diameter) return `The ${kind === 'nut' ? 'nut' : 'head'} must be wider than the hole`;
    if (h.depth !== null && wide >= h.depth) return 'The hole must be deeper than its wide part';
  }
  if (wide >= room - 1e-6) return `The ${kind === 'nut' ? 'nut pocket' : 'screw head'} needs ${wide} mm, but it is only ${round(room)} mm thick here`;
  return '';
}

// The cutters for a hole of `deep` mm from height z, down (or up, from an underside). over: going down,
// how far they stick out above z (a countersink keeps widening).
export function holeParts(kind, h, { x, y, z, down, deep, over = 0 }) {
  const part = (type, width, height, t, more = {}) => ({
    type, x: round(x), y: round(y), width: round(width), height: round(height), z: down ? z - t : z, thickness: t + over, cut: true, params: {}, ...more,
  });
  const parts = [part('ellipse', h.diameter, h.diameter, deep, { name: 'Hole' })];
  // Through: both ends open gently. Otherwise only the one it starts from.
  if (kind === 'thread') Object.assign(parts[0], { name: 'Thread', thread: { style: 'metric', pitch: h.pitch, room: h.room, lead: h.depth === null ? 'both' : down ? 'top' : 'bottom' } });
  const t = headDepth(kind, h);
  if (kind === 'counterbore') parts.push(part('ellipse', h.head, h.head, t, { name: 'Head' }));
  if (kind === 'countersink') {
    // A cone: its size is the one at the bottom, and it widens or narrows from there.
    const [low, high] = down ? [h.diameter, h.head + over * 2] : [h.head, h.diameter];
    parts.push(part('ellipse', low, low, t, { name: 'Countersink', form: { kind: 'taper', top: high / low } }));
  }
  if (kind === 'nut') parts.push(part('polygon', ...hexagon(h.head), t, { name: 'Nut', params: { sides: 6 } }));
  return parts;
}

// Width and height of a hexagon `flats` across its flat sides (it stands on a corner).
const hexagon = (flats) => [flats, flats / Math.cos(Math.PI / 6)];

// The material at a spot, where a face at height z is: { room, shape, model } or null. room: how
// far a hole can go before it is through everything there.
export function materialAt([x, y], z, down) {
  const here = appState.doc.shapes.filter((s) => isShown(s) && !isCutter(s) && solidHit(s, [x, y], 0.01));
  const spans = here.map((s) => ({ s, span: solidSpan(s) }));
  // An imported model can have flat faces at any height.
  const face = spans.filter(({ span }) => Math.abs(span[down ? 1 : 0] - z) < 0.02).at(-1)
    || spans.filter(({ s, span }) => s.type === 'mesh' && z > span[0] - 0.02 && z < span[1] + 0.02).at(-1);
  if (!face) return null;
  const far = down ? Math.min(...spans.map(({ span }) => span[0])) : Math.max(...spans.map(({ span }) => span[1]));
  return { shape: face.s, z: face.s.type === 'mesh' ? z : face.span[down ? 1 : 0], room: Math.abs(z - far), tilted: !!tiltOf(face.s) };
}

export const holeName = (kind, size) => ({
  plain: 'Hole', screw: `${size} screw hole`, counterbore: `${size} screw hole`, countersink: `${size} countersunk hole`,
  nut: `${size} nut pocket`, magnet: `${size} magnet pocket`, insert: `${size} insert hole`, thread: `${size} threaded hole`,
}[kind]);

// Cuts a hole at [x, y] into the face at height z, as one undo step. Returns a message, and
// whether it worked.
export function placeHole(kind, size, h, [x, y], z, down) {
  const at = materialAt([x, y], z, down);
  if (!at) return { ok: false, text: 'Click a flat top or underside to put a hole there' };
  const problem = holeProblem(kind, h, at.room);
  if (problem) return { ok: false, text: problem };
  const deep = Math.min(h.depth ?? Infinity, at.room);
  // On the layer of what was clicked, or the first one that isn't an inlay (those sink).
  const own = layerById(at.shape.layerId);
  const L = own && !own.inlay ? own : appState.doc.layers[0];
  const name = holeName(kind, size);
  addGroupOf(name, holeParts(kind, h, { x, y, z: at.z, down, deep }).map(({ z: base, thickness, ...p }) => ({
    ...p, thickness: round(thickness), ownThickness: round(thickness), layerId: L.id, lift: round(base - L.base), on: rootOf(at.shape).id,
  })));
  const through = h.depth === null || h.depth >= at.room - 1e-6;
  return { ok: true, text: `${name} at X ${round(x)}, Y ${round(y)}: ${through ? 'all the way through' : `${round(deep)} mm deep`} · Ctrl+Z undoes it` };
}
