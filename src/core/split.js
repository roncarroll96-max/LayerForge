// Split: cuts objects in two where the section view cuts, for prints bigger than the plate. The two
// pieces are models like imported ones (they no longer follow the shapes they came from), set down
// apart from each other, with pegs and matching holes to line them up again.
import { appState } from './appState.js';
import { changeDoc, groupChain, newId, pruneGroups, setSelection, withGroups } from './document.js';
import { isCutter, solidBBox, solidSpan } from './geometry.js';
import { isLocked, isShown } from './layers.js';
import { cuttersOf } from './transform3d.js';
import { modelShapes, printFrame } from '../cad/modelBuilder.js';
import { cad } from '../cad/cadClient.js';
import { meshShapeFromTriangles } from '../io/meshShapes.js';

const GAP = 8;     // mm between the pieces
const PEG_GAP = 4; // mm between loose pegs
const AXIS = { x: 0, y: 1, z: 2 };
const round = (v) => Math.round(v * 1000) / 1000;

const boxOf = (s) => { const b = solidBBox([s]), [z0, z1] = solidSpan(s); return b && [b.minX, b.maxX, b.minY, b.maxY, z0, z1]; };
const touch = (a, b) => [0, 2, 4].every((k) => a[k] <= b[k + 1] + 0.01 && b[k] <= a[k + 1] + 0.01);

// What a cut would split: what is selected (whole groups), or everything shown when nothing is;
// of that, whatever the cut goes through and everything touching it. cut: { axis, at } as shown.
export function splitTargets({ axis, at }) {
  const { map } = printFrame();
  const k = AXIS[axis], pos = map([at, at, at])[k];
  const picked = appState.selection.length ? new Set(withGroups(appState.selection)) : null;
  const all = appState.doc.shapes.filter((s) => isShown(s) && !isLocked(s) && !isCutter(s) && (!picked || picked.has(s.id)))
    .map((s) => ({ s, box: boxOf(s) })).filter((o) => o.box);
  const found = new Set(all.filter(({ box }) => box[k * 2] < pos - 0.01 && box[k * 2 + 1] > pos + 0.01));
  for (const o of found) for (const other of all) if (!found.has(other) && touch(o.box, other.box)) found.add(other);
  return all.filter((o) => found.has(o)).map((o) => o.s);
}

export function splitName(shapes) {
  if (shapes.length === 1) return shapes[0].name;
  const chains = shapes.map((s) => groupChain(s.groupId));
  const shared = chains[0]?.filter((g) => chains.every((c) => c.includes(g))).at(-1);
  return shared ? appState.doc.groups[shared].name : 'Design';
}

export function splitProblem({ kind, count, width, depth, room }) {
  if (kind === 'none') return '';
  if (!(Number.isInteger(count) && count >= 1 && count <= 10)) return 'Pegs per cut face must be a whole number from 1 to 10';
  if (width !== null && !(width >= 1)) return 'Pegs must be at least 1 mm wide (leave it empty for the best fit)';
  if (depth !== null && !(depth >= 1)) return 'Pegs must go in at least 1 mm (leave it empty for the best fit)';
  if (!(room >= 0 && room <= 2)) return 'The extra room must be from 0 to 2 mm';
  return '';
}

// Splits them, as one undo step. pegs: as in cad/split.js. Returns { ok, text }.
export async function splitAt(cut, pegs, { keepOriginal = true } = {}) {
  const problem = splitProblem(pegs);
  if (problem) return { ok: false, text: problem };
  const shapes = splitTargets(cut);
  if (!shapes.length) return { ok: false, text: 'The cut doesn\'t go through anything here: move the cut, or select something else' };
  const version = appState.docVersion;
  const ids = new Set(shapes.map((s) => s.id));
  const frame = printFrame();
  const wanted = modelShapes().filter((s) => ids.has(s.id) || isCutter(s));
  const r = await cad.split(wanted, AXIS[cut.axis], cut.at, pegs);
  if (r.error) return { ok: false, text: r.error };
  if (appState.docVersion !== version) return { ok: false, text: 'The design changed meanwhile: try again' };

  const name = splitName(shapes);
  const gone = new Set([...ids, ...cuttersOf([...ids])]);
  const others = appState.doc.shapes.filter((s) => isShown(s) && !isCutter(s) && !gone.has(s.id)).map(boxOf).filter(Boolean)
    .map(([x0, x1, y0, y1]) => (frame.flip ? [-x1, -x0, y0, y1] : [x0, x1, y0, y1]));
  const boxes = r.pieces.map(extent);
  // Both stand as low as the whole did, also where only one of them reached down.
  const moves = placePieces(boxes, AXIS[cut.axis], others);
  const landed = boxes.map((b, i) => moved(b, moves[i]));
  const loose = pegs.kind === 'loose' && r.pegs ? r.pegs : null;
  const spots = loose ? placeRow(r.pegs.centers.length, loose.width, landed, others) : null;
  const plate = appState.plate;
  const off = !fits([...landed, ...(spots?.boxes || [])], plate);

  // New shapes, in design coordinates.
  const made = [], groups = {};
  const first = shapes[0], main = r.pieces.flat().reduce((a, b) => (b.volume > a.volume ? b : a)).colorId;
  const height = (z0, z1) => (frame.flip ? frame.total - z1 : z0);
  r.pieces.forEach((piece, i) => {
    const title = `${name} part ${i + 1}`;
    const groupId = piece.length > 1 ? newId('g') : null;
    if (groupId) groups[groupId] = { name: title, parentId: null };
    piece.forEach((p, n) => {
      const pos = p.positions, [dx, dy, dz] = moves[i];
      for (let j = 0; j < pos.length; j += 3) {
        const x = pos[j] + dx, z = pos[j + 2] + dz;
        pos[j] = frame.flip ? -x : x;
        pos[j + 1] += dy;
        pos[j + 2] = frame.flip ? frame.total - z : z;
      }
      const s = meshShapeFromTriangles(pos, p.triangles, { name: groupId ? `${title}, color ${n + 1}` : title, colorId: p.colorId });
      if (!s) return;
      // Colors cut from one design fit together: no overlap warnings between them (cadWorker.js).
      if (groupId) s.params.fitId = groupId;
      made.push({ ...s, groupId, ownThickness: s.thickness });
    });
  });
  if (spots) {
    const groupId = spots.centers.length > 1 ? newId('g') : null;
    const long = round(loose.depth * 2);
    if (groupId) groups[groupId] = { name: `${name} pegs`, parentId: null };
    spots.centers.forEach(([x, y], n) => made.push({
      id: newId(), name: `Peg ${n + 1}`, type: 'ellipse', x: round(frame.flip ? -x : x), y: round(y), width: loose.width, height: loose.width, rotation: 0,
      colorId: main, visible: true, z: height(0, long), thickness: long, ownThickness: long, restsOn: null, groupId, params: {},
      edge: { kind: 'chamfer', size: Math.min(0.5, loose.width / 4), where: 'both' },
    }));
  }
  changeDoc((doc) => {
    // Face-down, pegs taller than the design would start below 0: raise everything.
    const up = Math.max(0, -Math.min(...made.map((s) => s.z)));
    if (up > 1e-6) for (const s of doc.shapes) s.lift = round((s.lift || 0) + up);
    if (keepOriginal) for (const s of doc.shapes) { if (gone.has(s.id)) s.visible = false; }
    else doc.shapes = doc.shapes.filter((s) => !gone.has(s.id));
    const layer = doc.layers.find((l) => l.id === first.layerId) || doc.layers[0];
    Object.assign(doc.groups, groups);
    for (const s of made) doc.shapes.push({ ...s, layerId: layer.id, lift: round(s.z + up - layer.base) });
    pruneGroups(doc);
  });
  setSelection(made.map((s) => s.id));

  const n = r.pegs?.centers.length || 0;
  const withPegs = n ? ` with ${n} ${n === 1 ? 'peg' : 'pegs'} (${r.pegs.width} mm wide, ${r.pegs.depth} mm into each part)` : '';
  const notes = [r.pegs?.skipped ? `${r.pegs.skipped} small cut ${r.pegs.skipped === 1 ? 'face has' : 'faces have'} no peg` : '', off ? 'they don\'t all fit on the plate: move them, or print them one at a time' : ''].filter(Boolean);
  return { ok: true, warn: off, text: `${name} is split in two${withPegs}${notes.map((t) => ` · ${t}`).join('')} · Ctrl+Z undoes it` };
}

// ---------- setting the pieces down (boxes: [x0, x1, y0, y1, z0, z1], as shown) ----------
function extent(piece) {
  const b = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
  for (const { positions } of piece) for (let i = 0; i < positions.length; i++) {
    const k = (i % 3) * 2, v = positions[i];
    if (v < b[k]) b[k] = v;
    if (v > b[k + 1]) b[k + 1] = v;
  }
  return b;
}
const moved = (b, [dx, dy, dz = 0]) => [b[0] + dx, b[1] + dx, b[2] + dy, b[3] + dy, b[4] + dz, b[5] + dz];
const fits = (boxes, { width, depth }) => boxes.every((b) => b[0] >= -width / 2 - 0.01 && b[1] <= width / 2 + 0.01 && b[2] >= -depth / 2 - 0.01 && b[3] <= depth / 2 + 0.01);
const clear = (boxes, others) => !boxes.some((b) => others.some((o) => b[0] < o[1] && o[0] < b[1] && b[2] < o[3] && o[2] < b[3]));

// The first of these that is on the plate and free, or else on the plate, or else free.
function choose(options, others) {
  const score = ({ boxes }) => (fits(boxes, appState.plate) ? 0 : 2) + (clear(boxes, others) ? 0 : 1);
  return options.reduce((best, o) => (score(o) < score(best) ? o : best));
}

// How far each of the two pieces moves: apart from each other, and down onto the plate for a piece
// that doesn't reach as low as the other.
export function placePieces([a, b], axis, others) {
  const size = (box, k) => box[k * 2 + 1] - box[k * 2], mid = (box, k) => (box[k * 2] + box[k * 2 + 1]) / 2;
  const options = [];
  const add = (ma, mb) => options.push({ moves: [ma, mb], boxes: [moved(a, ma), moved(b, mb)] });
  const low = axis === 2 ? 0 : Math.min(a[4], b[4]);
  const da = axis === 2 ? 0 : low - a[4], db = low - b[4];
  // Beside each other along k, around `at` (the middle of both), in line with `line` the other way.
  const beside = (k, at, line) => {
    const o = 1 - k, from = at - (size(a, k) + GAP + size(b, k)) / 2;
    const ma = [0, 0, da], mb = [0, 0, db];
    ma[k] = from - a[k * 2]; mb[k] = from + size(a, k) + GAP - b[k * 2];
    ma[o] = line - mid(a, o); mb[o] = line - mid(b, o);
    add(ma, mb);
  };
  if (axis === 2) {
    for (const [k, dir] of [[0, 1], [0, -1], [1, -1], [1, 1]]) {
      const mb = [0, 0, db];
      mb[k] = dir > 0 ? a[k * 2 + 1] + GAP - b[k * 2] : a[k * 2] - GAP - b[k * 2 + 1];
      add([0, 0, 0], mb);
    }
  } else {
    const ma = [0, 0, da], mb = [0, 0, db];
    ma[axis] = -GAP / 2; mb[axis] = GAP / 2;
    add(ma, mb);
    const o = 1 - axis;
    beside(o, (mid(a, o) + mid(b, o)) / 2, (a[axis * 2] + b[axis * 2 + 1]) / 2);
  }
  beside(0, 0, 0);
  beside(1, 0, 0);
  return choose(options, others).moves;
}

// Loose pegs, standing in rows next to the pieces.
function placeRow(n, width, landed, others) {
  const step = width + PEG_GAP;
  const [x0, x1, y0, y1] = [0, 1, 2, 3].map((k) => Math[k % 2 ? 'max' : 'min'](...landed.map((b) => b[k])));
  const perRow = Math.max(1, Math.floor((appState.plate.width - width) / step) + 1);
  const rows = Math.ceil(n / perRow), cols = Math.min(n, perRow);
  const w = (cols - 1) * step + width, d = (rows - 1) * step + width;
  const options = [
    [(x0 + x1 - w) / 2, y0 - PEG_GAP - d], [(x0 + x1 - w) / 2, y1 + PEG_GAP], [x1 + PEG_GAP, (y0 + y1 - d) / 2], [x0 - PEG_GAP - w, (y0 + y1 - d) / 2],
  ].map(([x, y]) => {
    const centers = Array.from({ length: n }, (_, i) => [x + width / 2 + (i % cols) * step, y + width / 2 + Math.floor(i / cols) * step]);
    return { centers, boxes: centers.map(([cx, cy]) => [cx - width / 2, cx + width / 2, cy - width / 2, cy + width / 2]) };
  });
  return choose(options, [...others, ...landed]);
}
