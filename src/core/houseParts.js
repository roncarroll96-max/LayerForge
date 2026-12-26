// Ready-made hooks, shelf brackets and boxes with lids, for the same window as the threaded parts
// (threadParts.js). Like those they are groups of ordinary shapes and cutters. Hooks and brackets lie on
// their side, so the layers run along them and don't split under load.
import { regionFromWorldPieces } from './geometry.js';
import { headDepth, holeDefaults, holeParts } from './holes.js';
import { turnedParts } from './sideHoles.js';

const PAST = 0.1; // mm a hole sticks out of the faces it goes through
const round = (v) => Math.round(v * 1000) / 1000;
const up1 = (v) => Math.ceil(v * 10 - 1e-6) / 10;
export const LIDS = { click: 'Clicks shut', push: 'Pushes on' };
export const WOOD_SCREWS = ['M3', 'M4', 'M5', 'M6'];

export const HOUSE = {
  hook: { label: 'Hook for a wall', fields: ['gap', 'plate', 'broad', 'thick', 'screw'], start: { gap: 20, plate: 50, broad: 15, thick: 5, screw: 'M4' } },
  bracket: { label: 'Shelf bracket', fields: ['legA', 'legB', 'broad', 'thick', 'screw'], start: { legA: 60, legB: 60, broad: 25, thick: 4, screw: 'M4' } },
  box: { label: 'Box with a lid', fields: ['long', 'wide', 'deep', 'wall', 'corner', 'cols', 'rows', 'lid', 'bite', 'room'], start: { long: 80, wide: 50, deep: 30, wall: 2, corner: 5, cols: 1, rows: 1, lid: 'click', bite: 0.4, room: 0.15 } },
};

const screwHole = (o) => holeDefaults('countersink', o.screw);
// Room for the screw, whatever it goes through: '' or what is wrong.
function screwProblem(o, broad, what) {
  const h = screwHole(o), thick = up1(headDepth('countersink', h) + 1);
  if (o.thick < thick) return `For ${o.screw} screws it must be at least ${thick} mm thick`;
  return broad < h.head + 2 ? `For ${o.screw} screws the ${what} must be at least ${up1(o.broad - broad + h.head + 2)} mm` : '';
}

export function houseProblem(kind, o) {
  if (kind === 'hook') {
    const p = screwProblem(o, o.broad, 'width');
    if (p) return p;
    const [y0, y1] = hookHoles(o), least = Math.ceil(o.plate + screwHole(o).head + 2 - (y1 - y0));
    return o.plate < least ? `The back must be at least ${least} mm high for two screws` : '';
  }
  if (kind === 'bracket') {
    const p = screwProblem(o, o.broad - o.thick, 'width');
    if (p) return p;
    const least = Math.ceil(o.thick + screwHole(o).head + 5);
    return Math.min(o.legA, o.legB) < least ? `Both legs must be at least ${least} mm long` : '';
  }
  if (o.wall < 0.8) return 'The wall must be at least 0.8 mm';
  if (![o.cols, o.rows].every(Number.isInteger)) return 'The number of rooms must be a whole number';
  if (Math.min(...roomSize(o)) < 5) return 'The rooms must be at least 5 mm: make fewer, or the box bigger';
  if (o.deep < 5) return 'The inside must be at least 5 mm high';
  // (A room with less round corners than the box would come through its wall.)
  const most = round(Math.min(...roomSize(o)) / 2 + o.wall);
  if (o.corner > most) return `The corners can be at most ${most} mm round here`;
  return o.lid === 'click' ? clickProblem(o) : '';
}

export function houseParts(kind, o) {
  if (kind === 'hook') return [hook(o)];
  if (kind === 'bracket') return [bracket(o)];
  return box(o);
}

// A side view as a flat shape `t` high.
const profile = (name, outer, t) => ({ ...regionFromWorldPieces([{ outer, holes: [] }]), type: 'region', name, z: 0, thickness: t });
const middled = (parts, [cx, cy]) => parts.map((p) => ({ ...p, x: p.x - cx, y: p.y - cy }));
const screws = (o, places, normal, at) => places.flatMap((v) => turnedParts('countersink', screwHole(o), { point: at(v), normal, deep: o.thick + PAST, over: PAST }));

// ---------- hook ----------
// Seen from the side: a back against the wall (x 0 to thick), half a ring under it, and a tip.
const tipOf = (o) => o.gap / 2;
function hookHoles(o) {
  const { head } = screwHole(o);
  return [tipOf(o) + o.thick / 2 + head / 2 + 2, o.plate - head / 2 - 3]; // clear of the tip, for the screwdriver
}
function hook(o) {
  const { gap, plate, thick: t } = o, tip = tipOf(o), c = t + gap / 2, far = 2 * t + gap;
  const arc = (x, y, r, from, to) => {
    const n = Math.max(12, Math.ceil((Math.abs(to - from) * r) / 0.5));
    return Array.from({ length: n + 1 }, (_, i) => { const a = from + ((to - from) * i) / n; return [x + r * Math.cos(a), y + r * Math.sin(a)]; });
  };
  const line = [
    [0, plate], ...arc(c, 0, gap / 2 + t, Math.PI, 2 * Math.PI), ...arc(far - t / 2, tip, t / 2, 0, Math.PI),
    ...arc(c, 0, gap / 2, 2 * Math.PI, Math.PI), [t, plate],
  ];
  const parts = [profile('Hook', line, o.broad), ...screws(o, hookHoles(o), [1, 0, 0], (y) => [t, y, o.broad / 2])];
  return { name: 'Hook', x: 0, parts: middled(parts, [far / 2, (plate - gap / 2 - t) / 2]) };
}

// ---------- bracket ----------
// Two legs with a rib between them, flat on the plate at one side; the screws go next to it.
function legHoles(o, long) {
  const { head } = screwHole(o), from = o.thick + head / 2 + 2, to = long - head / 2 - 3;
  return to - from >= head + 4 ? [from + (to - from) * 0.15, to] : [(from + to) / 2];
}
function bracket(o) {
  const { legA: a, legB: b, thick: t, broad } = o, ga = (a - t) * 0.8, gb = (b - t) * 0.8, z = (t + broad) / 2, h = t / 2;
  const parts = [
    profile('Bracket', [[0, 0], [a, 0], [a, t], [t, t], [t, b], [0, b]], broad),
    profile('Rib', [[h, h], [t + ga, h], [t + ga, t], [t, t + gb], [h, t + gb]], t),
    ...screws(o, legHoles(o, a), [0, 1, 0], (x) => [x, t, z]),
    ...screws(o, legHoles(o, b), [1, 0, 0], (y) => [t, y, z]),
  ];
  return { name: 'Bracket', x: 0, parts: middled(parts, [a / 2, b / 2]) };
}

// ---------- box ----------
const lipOf = (o) => round(Math.min(4, o.deep * 0.4));
// A lid that clicks shut has a ridge along both long sides of its rim, and the box grooves for them. Both are
// square bars on their edge, so they slope at 45° and print without support. bite: how far the ridge
// reaches past the inside of the wall, which has to bend that much to let it by.
function click(o) {
  const ridge = o.bite + o.room; // half as high as the ridge, and how far it sticks out of the rim
  return { ridge, groove: ridge + o.room * Math.SQRT2, straight: Math.max(o.long, o.wide) - 2 * Math.max(0, o.corner - o.wall) };
}
function clickProblem(o) {
  const { groove, straight } = click(o), lip = 2 * (groove + 0.6);
  if (lip > 4) return 'The ridge gets too big: use less click or less extra room';
  if (lipOf(o) < lip) return `For a lid that clicks, the inside must be at least ${Math.ceil(lip / 0.4 - 1e-6)} mm high`;
  const wall = up1(groove - o.room + 0.8);
  if (o.wall < wall) return `For a lid that clicks, the wall must be at least ${wall} mm`;
  // Bending a wall stretches it by about 12 × thickness × bend / length²; plastic takes 2% well. (The rim gives too.)
  const least = Math.ceil(Math.max(15, Math.sqrt(600 * o.wall * o.bite)));
  return straight < least ? `For a lid that clicks, the longest side needs at least ${least} mm between its round corners, to be able to bend` : '';
}
// A square bar on its edge along a side: v from the middle, its middle at height z, h to its edges.
const bar = (name, along, length, v, z, h, more = {}) => {
  const s = h * Math.SQRT2;
  return { type: 'rect', params: {}, name, ...(along ? { x: 0, y: v, width: length, height: s, tilt: { x: 45, y: 0 } } : { x: v, y: 0, width: s, height: length, tilt: { x: 0, y: 45 } }), z: z - h, thickness: s, ...more };
};
const roomSize = ({ long, wide, cols, rows, wall }) => [(long - (cols - 1) * wall) / cols, (wide - (rows - 1) * wall) / rows];
function box(o) {
  const { long, wide, deep, wall, corner, cols, rows, room } = o, W = long + 2 * wall, D = wide + 2 * wall, H = deep + wall;
  const rect = (name, w, d, r, z, thickness, more = {}) => ({ type: 'rect', x: 0, y: 0, width: w, height: d, params: r > 0 ? { cornerRadius: Math.min(r, w / 2, d / 2) } : {}, name, z, thickness, ...more });
  const cut = { cut: true }, inner = Math.max(0, corner - wall), lip = lipOf(o), body = [rect('Box', W, D, corner, 0, H)];
  if (cols * rows === 1) body.push(rect('Inside', long, wide, inner, wall, deep + PAST, cut));
  else {
    // The walls between the rooms stop under the lid's rim.
    // Their sides are on round numbers, so that they line up exactly with the walls.
    const low = H - lip - 0.5, [w, d] = roomSize(o), even = (v) => Math.round(v * 100) / 100;
    const from = (i, size, whole) => even(-whole / 2 + i * (size + wall)), to = (i, size, whole, n) => (i === n - 1 ? whole / 2 : even(from(i, size, whole) + size));
    body.push(rect('Top', long, wide, inner, low, H - low + PAST, cut));
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const x0 = from(c, w, long), x1 = to(c, w, long, cols), y0 = from(rows - 1 - r, d, wide), y1 = to(rows - 1 - r, d, wide, rows);
      body.push(rect(`Room ${r * cols + c + 1}`, x1 - x0, y1 - y0, inner, wall, low - wall + PAST, { ...cut, x: (x0 + x1) / 2, y: (y0 + y1) / 2 }));
    }
  }
  // Upside down: its rim points up.
  const rw = long - 2 * room, rd = wide - 2 * room, rim = Math.max(1.2, wall), lid = [rect('Lid', W, D, corner, 0, wall), rect('Rim', rw, rd, Math.max(0, inner - room), wall, lip)];
  if (Math.min(rw, rd) - 2 * rim > 2) lid.push(rect('Hollow', rw - 2 * rim, rd - 2 * rim, Math.max(0, inner - room - rim), wall, lip + PAST, cut));
  // Next to each other the short way, to fit on the plate.
  const side = W <= D;
  if (o.lid === 'click') {
    const { ridge, groove, straight } = click(o), along = !side, length = round(straight * 0.6), v = (along ? wide : long) / 2 - room;
    for (const s of [1, -1]) {
      body.push(bar('Groove', along, length + 1, s * v, H - lip / 2, groove, cut));
      lid.push(bar('Ridge', along, length, s * v, wall + lip / 2, ridge));
    }
    // Something to open it with, at the side away from the box.
    const wideTab = Math.min(20, length), edge = (along ? D : W) / 2, reach = 4;
    const tab = rect('Tab', along ? wideTab : 2 * reach, along ? 2 * reach : wideTab, 2, 0, wall);
    lid.push({ ...tab, [along ? 'y' : 'x']: along ? -edge : edge });
  }
  const off = (side ? W : D) / 2 + 3;
  const at = (parts, v) => parts.map((p) => (side ? { ...p, x: p.x + v } : { ...p, y: p.y + v }));
  return [{ name: 'Box', x: 0, parts: at(body, side ? -off : off) }, { name: 'Lid', x: 0, parts: at(lid, side ? off : -off) }];
}
