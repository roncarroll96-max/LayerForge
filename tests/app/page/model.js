// Runs inside the page (the dev server hands it over): builds models with the app's own code and
// boils them down to numbers a test can check.
import { blankDocument, setState } from '/src/core/appState.js';
import { makeLayer, setFaceDown } from '/src/core/layers.js';
import { replaceDocument, updateShapes } from '/src/core/document.js';
import { modelShapes } from '/src/cad/modelBuilder.js';
import { cad } from '/src/cad/cadClient.js';
import { meshShapeFromTriangles } from '/src/io/meshShapes.js';
import { TEMPLATES } from '/src/io/templates.js';

const shape = ({ layer: _layer, model, ...s }) => ({
  name: s.id, type: 'rect', x: 0, y: 0, width: 20, height: 20, rotation: 0, colorId: 'white', visible: true, z: 0,
  thickness: 2, ownThickness: null, lift: 0, restsOn: null, groupId: null, params: {}, ...(model ? MODELS[model]() : {}), ...s,
});

// ---------- models to import ----------
const box = (x, y, z, w, d, h) => ({
  v: [0, 1].flatMap((k) => [0, 1].flatMap((j) => [0, 1].flatMap((i) => [x + (i - 0.5) * w, y + (j - 0.5) * d, z + k * h]))),
  t: [0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5],
});
function imported(...parts) {
  const v = [], t = [];
  for (const p of parts) { const from = v.length / 3; v.push(...p.v); t.push(...p.t.map((i) => i + from)); }
  const s = meshShapeFromTriangles(v, t, { name: 'model', colorId: 'gray' });
  return { type: 'mesh', width: s.width, height: s.height, ownThickness: s.thickness, params: s.params };
}
const MODELS = {
  tee: () => imported(box(0, 0, 0, 6, 6, 20), box(0, 0, 18, 40, 6, 4)), // a post with a crossbar, 22 mm high
  hook: () => imported(box(0, 0, 0, 24, 10, 6), box(-8, 9, 0, 8, 8, 6), box(9, 0, 6, 6, 10, 10)), // different every way round
  hollow: () => { const o = box(0, 0, 0, 30, 30, 20), i = box(0, 0, 5, 20, 20, 10); return imported(o, { v: i.v, t: i.t.map((_, k) => i.t[k - (k % 3) + 2 - (k % 3)]) }, box(0, 0, 7, 4, 4, 4)); }, // a closed box, 5 mm walls, with a loose block inside
  damaged: () => { const b = box(0, 0, 0, 20, 20, 20); return imported({ v: b.v, t: b.t.filter((_, i) => i % 9 > 2) }); }, // triangles missing
};

// ---------- opening and building ----------
// Shapes name their layer by number (from 0); layers: thickness of each, bottom first.
export function open(shapes, layers = [2, 1, 1, 1]) {
  const doc = blankDocument();
  doc.layers = layers.map((t, i) => makeLayer(`Layer ${i + 1}`, t));
  doc.shapes = shapes.map((s) => ({ ...shape(s), layerId: doc.layers[s.layer || 0].id }));
  replaceDocument(doc);
}

export const templates = () => TEMPLATES.map((t) => t.id);
export async function openTemplate(id) {
  const made = await TEMPLATES.find((t) => t.id === id).build();
  replaceDocument(made.doc || made);
}

export const change = (id, patch) => updateShapes([id], (s) => { Object.assign(s, patch); });
export const faceDown = (on) => setFaceDown(on);
export const show3d = () => setState({ mode: 'view3d' });

// How long a build takes, in ms.
export async function time(quality = 'preview') {
  const shapes = modelShapes();
  const t0 = performance.now();
  await cad.buildModel(shapes, quality);
  return performance.now() - t0;
}

// Builds and sums up: per color its volume (mm³), box and open edges (0 for a watertight mesh).
export async function build(quality = 'preview') {
  const r = await cad.buildModel(modelShapes({ forExport: quality === 'export' }), quality);
  return {
    problems: r.problems.filter((p) => !p.floating).map((p) => `${p.name} ${p.message}`),
    floating: r.problems.filter((p) => p.floating).map((p) => (p.message.startsWith('has') ? `part of ${p.name}` : p.name)),
    colors: Object.fromEntries([...Map.groupBy(r.parts, (p) => p.colorId)].map(([id, parts]) => [id, measure(parts)])),
  };
}

function measure(parts) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  let volume = 0, openEdges = 0;
  for (const { positions, vertices, triangles } of parts) {
    const pos = positions || vertices;
    const ids = new Map(), edges = new Map();
    const at = (i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
    const corner = (p) => { const k = p.map((v) => Math.round(v * 1e3)).join(); if (!ids.has(k)) ids.set(k, ids.size); return ids.get(k); };
    for (let t = 0; t < triangles.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => at(triangles[t + k]));
      volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
      for (const p of [a, b, c]) p.forEach((v, d) => { lo[d] = Math.min(lo[d], v); hi[d] = Math.max(hi[d], v); });
      const n = [a, b, c].map(corner);
      for (const [i, j] of [[0, 1], [1, 2], [2, 0]]) {
        if (n[i] === n[j]) continue;
        const [p, q] = n[i] < n[j] ? [n[i], n[j]] : [n[j], n[i]];
        edges.set(`${p},${q}`, (edges.get(`${p},${q}`) || 0) + (n[i] < n[j] ? 1 : -1));
      }
    }
    for (const v of edges.values()) if (v) openEdges++;
  }
  const round = (v) => Math.round(v * 1e3) / 1e3;
  return { volume: round(volume), box: [...lo, ...hi].map(round), openEdges };
}

// ---------- floating parts, worked out another way ----------
// Fills the exported meshes with 0.5 mm cubes and floods them from the lowest ones up. Returns the
// volume the flood doesn't reach (mm³). Good for designs within 45 mm of the middle and 45 mm high.
export async function floodFill() {
  const { parts } = await cad.buildModel(modelShapes({ forExport: true }), 'export');
  const h = 0.5, N = 180, Z = 90, from = -45 + 0.137; // off the grid the shapes sit on
  const cells = new Uint8Array(N * N * Z);
  for (const { positions: pos, triangles } of parts) {
    const columns = new Map(); // column -> [height, up or down] of every surface it crosses
    for (let t = 0; t < triangles.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => { const i = triangles[t + k] * 3; return [pos[i], pos[i + 1], pos[i + 2]]; });
      const det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      if (Math.abs(det) < 1e-9) continue;
      const first = (d) => Math.max(0, Math.ceil((Math.min(a[d], b[d], c[d]) - from) / h));
      const last = (d) => Math.min(N - 1, Math.floor((Math.max(a[d], b[d], c[d]) - from) / h));
      for (let i = first(0); i <= last(0); i++) for (let j = first(1); j <= last(1); j++) {
        const x = from + i * h - a[0], y = from + j * h - a[1];
        const u = (x * (c[1] - a[1]) - (c[0] - a[0]) * y) / det, v = ((b[0] - a[0]) * y - x * (b[1] - a[1])) / det;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const k = i * N + j;
        if (!columns.has(k)) columns.set(k, []);
        columns.get(k).push([a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]), Math.sign(det)]);
      }
    }
    for (const [k, list] of columns) {
      list.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
      let inside = 0;
      for (let m = 0; m + 1 < list.length; m++) {
        inside -= list[m][1];
        if (inside <= 0) continue;
        for (let z = Math.max(0, Math.ceil((list[m][0] - h / 2) / h)); z * h + h / 2 < list[m + 1][0] && z < Z; z++) cells[k * Z + z] = 1;
      }
    }
  }
  let lowest = Z;
  cells.forEach((v, i) => { if (v) lowest = Math.min(lowest, i % Z); });
  const queue = [];
  cells.forEach((v, i) => { if (v && i % Z === lowest) { cells[i] = 2; queue.push(i); } });
  while (queue.length) {
    const i = queue.pop(), z = i % Z, col = (i - z) / Z;
    for (const [next, exists] of [
      [i - 1, z > 0], [i + 1, z < Z - 1], [i - Z, col % N > 0], [i + Z, col % N < N - 1], [i - N * Z, col >= N], [i + N * Z, col < N * (N - 1)],
    ]) if (exists && cells[next] === 1) { cells[next] = 2; queue.push(next); }
  }
  return cells.reduce((n, v) => n + (v === 1), 0) * h ** 3;
}

// Which of these points ([x, y, z]) are inside the finished model, any color.
export async function solidAt(points) {
  const { parts, problems } = await cad.buildModel(modelShapes({ forExport: true }), 'export');
  if (problems.some((p) => !p.floating)) throw new Error(problems.map((p) => p.message).join());
  const inside = points.map(() => 0);
  for (const { positions: pos, triangles } of parts) {
    for (let t = 0; t < triangles.length; t += 3) {
      const a = triangles[t] * 3, b = triangles[t + 1] * 3, c = triangles[t + 2] * 3;
      const ax = pos[a], ay = pos[a + 1], ux = pos[b] - ax, uy = pos[b + 1] - ay, vx = pos[c] - ax, vy = pos[c + 1] - ay;
      const det = ux * vy - uy * vx;
      if (Math.abs(det) < 1e-9) continue;
      for (let i = 0; i < points.length; i++) {
        const px = points[i][0] - ax, py = points[i][1] - ay;
        const u = (px * vy - py * vx) / det, v = (ux * py - uy * px) / det;
        if (u < 0 || v < 0 || u + v > 1) continue;
        if (pos[a + 2] + u * (pos[b + 2] - pos[a + 2]) + v * (pos[c + 2] - pos[a + 2]) > points[i][2]) inside[i] += Math.sign(det);
      }
    }
  }
  return inside.map((n) => n > 0);
}

// The 3D panel's commands.
export async function arrange(name, ids, ...args) {
  const { setSelection } = await import('/src/core/document.js');
  setSelection(ids);
  return (await import('/src/core/arrange3d.js'))[name](...args);
}
export const boxes = async () => {
  const { solidBBox, solidSpan } = await import('/src/core/geometry.js');
  const { appState } = await import('/src/core/appState.js');
  return Object.fromEntries(appState.doc.shapes.map((s) => { const b = solidBBox([s]); return [s.name, [b.minX, b.maxX, b.minY, b.maxY, ...solidSpan(s)].map((v) => Math.round(v * 100) / 100 + 0)]; }));
};
export const keyShape = (id) => setState({ keyId: id });
export const lay = async (ids, normal) => (await import('/src/core/transform3d.js')).layOnFace(ids, normal);
export const cuttersOf = async (ids) => (await import('/src/core/transform3d.js')).cuttersOf(ids);
// The middle and whole turn of every drawn object.
export const centers = async () => {
  const { fullTurn, tiltData } = await import('/src/core/geometry.js');
  const { appState } = await import('/src/core/appState.js');
  return appState.doc.shapes.map((s) => { const td = tiltData(s); return { at: td ? [td.center[0], td.center[1], td.center[2] + td.dz] : [s.x, s.y, s.z + s.thickness / 2], turn: fullTurn(s) }; });
};

// Split, with what came out of it measured piece by piece.
export async function split(cut, pegs = {}, options = {}, selected = []) {
  const { setSelection } = await import('/src/core/document.js');
  const { appState } = await import('/src/core/appState.js');
  const { splitAt } = await import('/src/core/split.js');
  setSelection(selected);
  const before = new Set(appState.doc.shapes.map((s) => s.id));
  const r = await splitAt(cut, { kind: 'loose', count: 2, width: null, depth: null, room: 0.2, ...pegs }, options);
  const all = modelShapes({ forExport: true }), made = all.filter((s) => !before.has(s.id));
  const pieces = {};
  for (const s of made) pieces[s.name] = { color: s.colorId, ...measure((await cad.buildModel([s], 'export')).parts) };
  return { ...r, pieces, shown: all.map((s) => s.name), hidden: appState.doc.shapes.filter((s) => !s.visible).map((s) => s.name) };
}
export const undo = async () => (await import('/src/core/document.js')).undo();

// Push/Pull: moves the face at a point and returns what was found and how far it went.
export async function pull(point, normal, by) {
  const { faceAt, pushPull } = await import('/src/core/pushPull.js');
  const face = faceAt(point, normal);
  if (!face || face.why) return face?.why || null;
  return { name: face.name, label: face.label, size: face.size, went: pushPull(face, by) };
}
export const shapesNow = async () => (await import('/src/core/appState.js')).appState.doc.shapes.map((s) => structuredClone(s));
export const addThreaded = async (kind, sizes) => (await import('/src/core/threadParts.js')).addThreaded(kind, sizes);
export const threadFor = async (...a) => (await import('/src/core/threads.js')).threadFor(...a);

// Puts text on a face, as the Text tool does. curve: { r, axis } for a round face.
export async function faceText(words, { size = 8, font, ...settings }, spot) {
  const { textShapeProps } = await import('/src/text/textCommands.js');
  const { placeFaceText } = await import('/src/core/faceText.js');
  const props = await textShapeProps(words, [0, 0], { size });
  return placeFaceText({ style: 'raised', depth: 1, angle: 0, props, ...settings }, { room: 50, ...spot });
}
export async function roundFace(point, normal) { return (await import('/src/core/sideHoles.js')).roundSurface(point, normal); }
export const updateText = async (id, patch) => (await import('/src/text/textCommands.js')).updateText(id, patch);
export async function vertices(colorId) {
  const { parts } = await cad.buildModel(modelShapes({ forExport: true }), 'export');
  return parts.filter((p) => p.colorId === colorId).flatMap(({ positions: p }) => Array.from({ length: p.length / 3 }, (_, i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]));
}

// ---------- holes and text on an object ----------
// A hole as the Hole tool cuts it, straight into the face at `point`.
export async function hole(kind, size, point, normal, h) {
  const { holeDefaults, materialAt, placeHole } = await import('/src/core/holes.js');
  const { bodyAt, placeSideHole } = await import('/src/core/sideHoles.js');
  const all = { ...holeDefaults(kind, size, 0), ...h };
  if (normal[2] > 0.999 && materialAt(point, point[2], true)?.shape.type !== 'mesh') return placeHole(kind, size, all, point, point[2], true);
  const { layerId, host } = bodyAt(point, normal);
  const room = all.depth === null ? 40 : 60;
  return placeSideHole(kind, size, all, { point, normal, room, layerId, host });
}
export async function transform(name, ids, ...args) {
  const t = await import('/src/core/transform3d.js');
  if (name === 'layOnFace') { const { followersOf } = await import('/src/core/together.js'); return t.layOnFace([...ids, ...followersOf(ids).map((s) => s.id)], ...args); }
  if (name === 'tilt') return t.tiltShapes3d(ids, args[0], ids.length > 1 ? [0, 0, 10] : null) + t.tiltModels(ids, args[0], null);
  return t[name](ids, ...args);
}
// Where everything else is, seen from one object: distances to three of the other things' points tell
// whether they are still arranged in the same way, however they were turned.
export async function relative() {
  const { appState } = await import('/src/core/appState.js');
  const { fullTurn } = await import('/src/core/geometry.js');
  const { middleOf } = await import('/src/core/transform3d.js');
  const list = appState.doc.shapes.filter((s) => s.on).map((s) => { const m = middleOf(s), R = fullTurn(s); return [m, m.map((v, i) => v + R[i][2] * 10)]; }).flat();
  return list.map((p) => list.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])));
}
export async function command(name, ids) {
  const doc = await import('/src/core/document.js'), more = await import('/src/core/shapeCommands.js');
  doc.setSelection(ids);
  return void (doc[name] || more[name])();
}
export async function repeat(ids, settings) {
  (await import('/src/core/document.js')).setSelection(ids);
  return (await import('/src/core/repeat.js')).repeatSelected(settings);
}
// Saves the design and reads it again.
export async function reopen() {
  const { serializeProject, parseProject } = await import('/src/io/projectFile.js');
  const { appState } = await import('/src/core/appState.js');
  const saved = serializeProject(appState.doc);
  return parseProject(typeof saved === 'string' ? saved : JSON.stringify(saved)).doc.shapes.map((s) => structuredClone(s));
}
export const makeProblem = async (...a) => (await import('/src/core/threadParts.js')).makeProblem(...a);
export async function thinWalls() {
  const { appState } = await import('/src/core/appState.js'), { thinWall } = await import('/src/core/grips.js');
  return appState.doc.shapes.map(thinWall).filter((v) => v !== null);
}
export async function toPath(ids) {
  (await import('/src/core/document.js')).setSelection(ids);
  return (await import('/src/core/nodeCommands.js')).convertSelectedToPath();
}
