// Printing check: floating parts, the ones with no way down to the plate. Everything standing on
// the plate is held, then whatever touches something held, and so on; what's left floats. Colors
// don't matter here (whichever color wins an overlap, the plastic is there), but cutters do.
//
// Works on height slabs, { z0, z1, pieces } (the area covered between two heights), so it needs
// no CAD engine. A "solid" is what one shape prints:
//   { s, z0, z1, box, whole, slabs(lo, hi) }
// whole: it is one connected body, so a single touch holds all of it, and its slabs are only
// asked for when something else is near. slabs() gives at least the slabs between two heights.
import { intersectPieces, subtractPieces, growPieces, piecesArea, piecesFromRings } from '../core/shapeOps.js';
import { ShapeUtils, Vector2 } from 'three';

const EPS = 1e-4;
const GAP = 0.05; // mm: closer than this in height counts as touching (less than any print layer)
const SIDE = 0.02; // mm: the same for sides
const MIN_TOUCH = 0.002; // mm²
const MIN_VOLUME = 0.1; // mm³: crumbs smaller than this aren't worth a warning

const boxesNear = (a, b) => a.minX <= b.maxX + SIDE && b.minX <= a.maxX + SIDE && a.minY <= b.maxY + SIDE && b.minY <= a.maxY + SIDE;
const overlapZ = (a, b) => Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0);

function boxOfPieces(pieces) {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const pc of pieces) for (const [x, y] of pc.outer) {
    if (x < b.minX) b.minX = x; if (x > b.maxX) b.maxX = x;
    if (y < b.minY) b.minY = y; if (y > b.maxY) b.maxY = y;
  }
  return b;
}

function inPiece([x, y], pc) {
  let inside = false;
  for (const ring of [pc.outer, ...pc.holes]) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x1, y1] = ring[i], [x2, y2] = ring[j];
      if ((y1 > y) !== (y2 > y) && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) inside = !inside;
    }
  }
  return inside;
}

// A point well inside a piece: the middle of its biggest triangle.
function pointInside(pc) {
  const v = (r) => r.map(([x, y]) => new Vector2(x, y));
  const pts = [pc.outer, ...pc.holes].flat();
  let best = pts[0], size = 0;
  for (const f of ShapeUtils.triangulateShape(v(pc.outer), pc.holes.map(v))) {
    const [a, b, c] = f.map((i) => pts[i]);
    const area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]));
    if (area > size) { size = area; best = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3]; }
  }
  return best;
}

// Returns [{ s, all }] for the shapes that float: all of it, or only a part.
// cutters: [{ z0, z1, box, slabs }]. memo and listId: see buildCache.js.
export function findFloating(solids, cutters, { memo, listId }) {
  // Which piece of `a` touches which piece of `b`: [[i, j]]. beside: touching sides count too.
  const contacts = (a, b, beside) => memo(`touch|${listId(a)}|${listId(b)}|${beside}`, () => {
    const from = beside ? a.map((pc) => growPieces([pc], SIDE)) : a.map((pc) => [pc]);
    const out = [];
    for (const shared of intersectPieces(from.flat(), b)) {
      if (piecesArea([shared]) < MIN_TOUCH) continue;
      if (a.length === 1 && b.length === 1) return [[0, 0]];
      const p = pointInside(shared);
      const i = from.findIndex((list) => list.some((pc) => inPiece(p, pc))), j = b.findIndex((pc) => inPiece(p, pc));
      if (i >= 0 && j >= 0) out.push([i, j]);
    }
    return out;
  });

  // Units: a whole solid, or one slab of a solid that may be in several parts.
  const units = [];
  for (const solid of solids) {
    const slabs = cutSlabs(solid, cutters, { memo, listId });
    if (!slabs && solid.whole) { units.push({ ...solid, held: [false] }); continue; }
    for (const sl of slabs || solid.slabs(solid.z0, solid.z1)) {
      if (sl.pieces.length) units.push({ s: solid.s, z0: sl.z0, z1: sl.z1, box: boxOfPieces(sl.pieces), slabs: () => [sl], pieces: sl.pieces, held: sl.pieces.map(() => false) });
    }
  }
  // The lowest point is the plate: slicers set the whole print down on it.
  const plate = Math.min(...units.map((u) => u.z0));
  for (const u of units) if (u.z0 <= plate + GAP) u.held.fill(true);

  // Spread from what is held. Shared area settles most of it; touching sides need more work, so
  // they are only looked at for what is still loose after that.
  for (const beside of [false, true]) {
    const loose = new Set(units.filter((u) => u.held.includes(false)));
    const queue = units.filter((u) => u.held.includes(true));
    while (queue.length && loose.size) {
      const u = queue.pop();
      for (const v of loose) {
        if (u === v || overlapZ(u, v) < -GAP || !boxesNear(u.box, v.box)) continue;
        if (spread(u, v, beside)) {
          if (!v.held.includes(false)) loose.delete(v);
          queue.push(v);
        }
      }
    }
  }

  function spread(u, v, beside) {
    const lo = Math.max(u.z0, v.z0) - GAP, hi = Math.min(u.z1, v.z1) + GAP;
    let changed = false;
    const others = v.slabs(lo, hi);
    for (const a of u.slabs(lo, hi)) {
      for (const b of others) {
        const z = overlapZ(a, b);
        if (z < -GAP || !a.pieces.length || !b.pieces.length) continue;
        for (const [i, j] of contacts(a.pieces, b.pieces, beside && z > GAP)) {
          if (!u.held[u.pieces ? i : 0] || v.held[v.pieces ? j : 0]) continue;
          v.held[v.pieces ? j : 0] = true;
          changed = true;
        }
        if (!v.held.includes(false)) return changed;
      }
    }
    return changed;
  }

  const found = new Map(); // shape -> { all, volume }
  for (const u of units) {
    const f = found.get(u.s) || { all: true, volume: 0 };
    u.held.forEach((held, i) => {
      if (held) f.all = false;
      else f.volume += u.pieces ? piecesArea([u.pieces[i]]) * (u.z1 - u.z0) : Infinity;
    });
    found.set(u.s, f);
  }
  return [...found].filter(([, f]) => f.volume > MIN_VOLUME).map(([s, f]) => ({ s, all: f.all }));
}

// A solid's slabs with the cutters' area taken out, or null when no cutter touches it.
function cutSlabs(solid, cutters, { memo, listId }) {
  if (solid.cut) return null; // its slabs were made after cutting
  const near = cutters.filter((c) => overlapZ(c, solid) > EPS && boxesNear(c.box, solid.box));
  if (!near.length) return null;
  const cuts = near.flatMap((c) => c.slabs(solid.z0, solid.z1)).filter((c) => c.pieces.length);
  const out = [];
  let touched = false;
  for (const sl of solid.slabs(solid.z0, solid.z1)) {
    if (!sl.pieces.length) continue;
    const by = cuts.filter((c) => overlapZ(c, sl) > EPS
      && memo(`shared|${listId(c.pieces)}|${listId(sl.pieces)}`, () => piecesArea(intersectPieces(c.pieces, sl.pieces)) > 0.01));
    if (!by.length) { out.push(sl); continue; }
    touched = true;
    const zs = [...new Set([sl.z0, sl.z1, ...by.flatMap((c) => [c.z0, c.z1])])].filter((z) => z >= sl.z0 && z <= sl.z1).sort((a, b) => a - b);
    for (let i = 0; i + 1 < zs.length; i++) {
      const z0 = zs[i], z1 = zs[i + 1];
      if (z1 - z0 <= EPS) continue;
      const here = by.filter((c) => overlapZ(c, { z0, z1 }) > EPS).map((c) => c.pieces);
      out.push({ z0, z1, pieces: here.length ? memo(`trim|${listId(sl.pieces)}|${here.map(listId)}`, () => subtractPieces(sl.pieces, here.flat())) : sl.pieces });
    }
  }
  return touched ? out : null;
}

// slabs() for a closed triangle mesh: its cross-section at the middle of each step, about `count` of
// them. A step ends wherever the mesh has a flat face, so what rests on one touches it.
// They are worked out when first asked for, and kept in `made` (step -> pieces).
export function meshSlabs({ positions, triangles }, z0, z1, count, made = new Map()) {
  if (!made.has('ends')) made.set('ends', stepEnds(positions, triangles, z0, z1, count));
  const ends = made.get('ends'), steps = ends.length - 1;
  const at = (z) => { let lo = 0, hi = steps - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ends[m] <= z) lo = m; else hi = m - 1; } return lo; };
  return (lo, hi) => {
    const first = at(lo), last = at(hi);
    let missing = false;
    for (let k = first; k <= last; k++) if (!made.has(k)) missing = true;
    if (missing) {
      const mids = [];
      for (let k = first; k <= last; k++) mids.push((ends[k] + ends[k + 1]) / 2);
      sectionSegments(positions, triangles, mids).forEach((segments, i) => { if (!made.has(first + i)) made.set(first + i, piecesFromRings(joinSegments(segments))); });
    }
    const out = [];
    for (let k = first; k <= last; k++) out.push({ z0: ends[k], z1: ends[k + 1], pieces: made.get(k) });
    return out;
  };
}

// Heights from z0 to z1 with every flat face among them (the largest ones, if there are very many)
// and no step higher than 1/count of the whole.
function stepEnds(pos, tris, z0, z1, count) {
  const flat = new Map(); // height (0.01 mm) -> [height, area]
  for (let t = 0; t < tris.length; t += 3) {
    const [a, b, c] = [tris[t] * 3, tris[t + 1] * 3, tris[t + 2] * 3], z = pos[a + 2];
    if (Math.abs(pos[b + 2] - z) > 1e-4 || Math.abs(pos[c + 2] - z) > 1e-4) continue;
    const area = Math.abs((pos[b] - pos[a]) * (pos[c + 1] - pos[a + 1]) - (pos[b + 1] - pos[a + 1]) * (pos[c] - pos[a]));
    const key = Math.round(z * 100), f = flat.get(key);
    if (f) f[1] += area; else flat.set(key, [z, area]);
  }
  const levels = [...flat.values()].filter(([z]) => z > z0 + 0.01 && z < z1 - 0.01).sort((a, b) => b[1] - a[1]).slice(0, count * 2).map(([z]) => z).sort((a, b) => a - b);
  const ends = [z0], h = (z1 - z0) / count;
  for (const z of [...levels, z1]) {
    const from = ends.at(-1), n = Math.max(1, Math.ceil((z - from) / h - 1e-6));
    for (let i = 1; i < n; i++) ends.push(from + ((z - from) * i) / n);
    ends.push(z);
  }
  return ends;
}

// Where the triangles cross each of these heights (rising): per height, segments with the inside on
// their left.
function sectionSegments(pos, tris, heights) {
  const out = heights.map(() => []);
  const firstFrom = (z) => { let lo = 0, hi = heights.length; while (lo < hi) { const m = (lo + hi) >> 1; if (heights[m] < z) lo = m + 1; else hi = m; } return lo; };
  for (let t = 0; t < tris.length; t += 3) {
    const v = [tris[t] * 3, tris[t + 1] * 3, tris[t + 2] * 3];
    const za = pos[v[0] + 2], zb = pos[v[1] + 2], zc = pos[v[2] + 2];
    const top = Math.max(za, zb, zc);
    for (let k = firstFrom(Math.min(za, zb, zc)); k < heights.length && heights[k] <= top; k++) {
      const z = heights[k];
      let up = null, down = null;
      for (let e = 0; e < 3; e++) {
        const a = v[e], b = v[(e + 1) % 3];
        const over = pos[b + 2] > z;
        if ((pos[a + 2] > z) === over) continue;
        // Always worked out from the lower corner, so neighbouring triangles get the same point.
        const [p, q] = over ? [a, b] : [b, a];
        const f = (z - pos[p + 2]) / (pos[q + 2] - pos[p + 2]);
        const at = [pos[p] + (pos[q] - pos[p]) * f, pos[p + 1] + (pos[q + 1] - pos[p + 1]) * f];
        if (over) up = at; else down = at;
      }
      if (up && down) out[k].push([down, up]);
    }
  }
  return out;
}

function joinSegments(segments) {
  const key = ([x, y]) => `${Math.round(x * 1e3)},${Math.round(y * 1e3)}`;
  const from = new Map();
  for (const seg of segments) {
    const k = key(seg[0]);
    if (k === key(seg[1])) continue;
    if (from.has(k)) from.get(k).push(seg); else from.set(k, [seg]);
  }
  const rings = [];
  for (const list of from.values()) {
    while (list.length) {
      const ring = [];
      for (let next = list; next?.length;) {
        const seg = next.pop();
        ring.push(seg[0]);
        next = from.get(key(seg[1]));
      }
      if (ring.length > 2) rings.push(ring);
    }
  }
  return rings;
}
