// 2D shape operations (booleans, offset) using Clipper, a proven polygon-clipping library.
// Works in world millimetres; Clipper wants integers, so coordinates are scaled to micrometres.
import ClipperLib from 'clipper-lib';
import { worldPieces, worldOutline, isClosed, isFilled, hasLine, lineColorId } from './geometry.js';

const SCALE = 1000;              // 1 unit = 1 µm
const ARC_TOLERANCE = 0.01;      // mm: how closely rounded offset corners follow a true arc
const MITER_LIMIT = 4;

const toPath = (ring) => ring.map(([x, y]) => ({ X: Math.round(x * SCALE), Y: Math.round(y * SCALE) }));
const fromPath = (path) => path.map((p) => [p.X / SCALE, p.Y / SCALE]);

function oriented(path, positive) {
  return ClipperLib.Clipper.Orientation(path) === positive ? path : path.slice().reverse();
}

// A shape's area as Clipper paths: outers counter-clockwise, holes clockwise, so the non-zero
// fill rule gives the right area even when pieces overlap. For a closed shape this is the area
// its outline encloses, whether or not it is filled.
function shapeToPaths(shape) {
  if (!isClosed(shape)) {
    // Open line: its printed area is the centre line grown by half the line width with round ends.
    const co = new ClipperLib.ClipperOffset(2, ARC_TOLERANCE * SCALE);
    co.AddPath(toPath(worldOutline(shape)), ClipperLib.JoinType.jtRound, ClipperLib.EndType.etOpenRound);
    const out = new ClipperLib.Paths();
    co.Execute(out, ((shape.params.strokeWidth || 1) / 2) * SCALE);
    return out;
  }
  const paths = [];
  for (const pc of worldPieces(shape)) {
    paths.push(oriented(toPath(pc.outer), true));
    for (const hole of pc.holes) paths.push(oriented(toPath(hole), false));
  }
  return paths;
}

function clip(type, subject, clipPaths, fill = ClipperLib.PolyFillType.pftNonZero) {
  const c = new ClipperLib.Clipper();
  c.AddPaths(subject, ClipperLib.PolyType.ptSubject, true);
  if (clipPaths) c.AddPaths(clipPaths, ClipperLib.PolyType.ptClip, true);
  const tree = new ClipperLib.PolyTree();
  c.Execute(type, tree, fill, fill);
  return tree;
}

// PolyTree -> [{ outer, holes }] in mm; islands inside holes become their own pieces.
function treeToPieces(tree) {
  const pieces = [];
  const visitOuter = (node) => {
    const outer = fromPath(ClipperLib.Clipper.CleanPolygon(node.Contour(), 1));
    const holes = [];
    for (const hole of node.Childs()) {
      const ring = fromPath(ClipperLib.Clipper.CleanPolygon(hole.Contour(), 1));
      if (ring.length >= 3) holes.push(ring);
      for (const island of hole.Childs()) visitOuter(island);
    }
    if (outer.length >= 3) pieces.push({ outer, holes });
  };
  for (const node of tree.Childs()) visitOuter(node);
  return pieces;
}

const piecesToPaths = (pieces) => pieces.flatMap((pc) => [oriented(toPath(pc.outer), true), ...pc.holes.map((h) => oriented(toPath(h), false))]);

// The area a shape's outline encloses, as clean pieces, whatever its fill and line settings
// (open lines: the area of the line). Commands that reshape a shape and keep its fill and line
// work on this.
export function outlinePieces(shape) {
  return treeToPieces(clip(ClipperLib.ClipType.ctUnion, shapeToPaths(shape)));
}

// The area a closed shape's line covers (see geometry.js: shape.stroke); [] without one.
export function linePieces(shape) {
  if (!isClosed(shape)) return outlinePieces(shape);
  if (!hasLine(shape)) return [];
  const { width, align = 'center', join = 'sharp' } = shape.stroke;
  const region = outlinePieces(shape);
  const corners = join === 'round' ? 'round' : 'sharp';
  if (align === 'outside') return subtractPieces(growPieces(region, width, corners), region);
  if (align === 'inside') return subtractPieces(region, growPieces(region, -width, corners));
  const rings = region.flatMap((pc) => [pc.outer, ...pc.holes]);
  return strokePieces(rings, null, width, { join: join === 'round' ? 'round' : 'miter' });
}

// Everything a shape prints, as clean pieces: its fill and its line together (an unfilled
// shape: only its line, a thin wall; a guide: nothing).
export function shapePieces(shape) {
  if (!isClosed(shape)) return outlinePieces(shape);
  const fill = isFilled(shape) ? outlinePieces(shape) : [];
  if (!hasLine(shape)) return fill;
  const line = linePieces(shape);
  return fill.length ? mergePieces(fill, line) : line;
}

// What a shape prints, color by color, bottom first: [{ colorId, pieces }]. The line lies on
// top of the fill, so where they overlap the line's color shows.
export function shapeParts(shape) {
  if (!isClosed(shape) || !hasLine(shape) || lineColorId(shape) === shape.colorId) {
    const pieces = shapePieces(shape);
    return pieces.length ? [{ colorId: shape.colorId, pieces }] : [];
  }
  const line = linePieces(shape);
  const fill = isFilled(shape) ? subtractPieces(outlinePieces(shape), line) : [];
  return [
    ...(fill.length ? [{ colorId: shape.colorId, pieces: fill }] : []),
    ...(line.length ? [{ colorId: lineColorId(shape), pieces: line }] : []),
  ];
}

// Grow (distance > 0) or shrink (< 0) the area a shape's outline encloses. corners: 'round' | 'sharp'.
export function offsetPieces(shape, distance, corners = 'round') {
  const join = corners === 'sharp' ? ClipperLib.JoinType.jtMiter : ClipperLib.JoinType.jtRound;
  const co = new ClipperLib.ClipperOffset(MITER_LIMIT, ARC_TOLERANCE * SCALE);
  co.AddPaths(piecesToPaths(outlinePieces(shape)), join, ClipperLib.EndType.etClosedPolygon);
  const tree = new ClipperLib.PolyTree();
  co.Execute(tree, distance * SCALE);
  return treeToPieces(tree);
}

export function piecesArea(pieces) {
  const area = (r) => Math.abs(ClipperLib.Clipper.Area(toPath(r))) / (SCALE * SCALE);
  return pieces.reduce((sum, pc) => sum + area(pc.outer) - pc.holes.reduce((h, r) => h + area(r), 0), 0);
}

// Raw outlines (e.g. font glyphs) -> clean pieces, using the non-zero rule so letters keep
// their holes whichever direction the font draws them.
// rule: 'nonzero' | 'evenodd' (SVG fill rules).
export function piecesFromRings(rings, rule = 'nonzero') {
  const paths = rings.filter((r) => r.length >= 3).map(toPath);
  const fill = rule === 'evenodd' ? ClipperLib.PolyFillType.pftEvenOdd : ClipperLib.PolyFillType.pftNonZero;
  return treeToPieces(clip(ClipperLib.ClipType.ctUnion, paths, null, fill));
}

// Area covered by a stroked outline (an SVG stroke): rings grown by half the width on both sides.
// openFlags[i] = true leaves ring i open (stroke ends are not joined). cap/join follow SVG names.
export function strokePieces(rings, openFlags, width, { join = 'miter', cap = 'butt' } = {}) {
  const jt = join === 'round' ? ClipperLib.JoinType.jtRound : join === 'bevel' ? ClipperLib.JoinType.jtSquare : ClipperLib.JoinType.jtMiter;
  const openEnd = cap === 'round' ? ClipperLib.EndType.etOpenRound : cap === 'square' ? ClipperLib.EndType.etOpenSquare : ClipperLib.EndType.etOpenButt;
  const co = new ClipperLib.ClipperOffset(MITER_LIMIT, ARC_TOLERANCE * SCALE);
  rings.forEach((r, i) => {
    if (r.length < 2) return;
    co.AddPath(toPath(r), jt, openFlags?.[i] ? openEnd : ClipperLib.EndType.etClosedLine);
  });
  const out = new ClipperLib.Paths();
  co.Execute(out, (width / 2) * SCALE);
  return treeToPieces(clip(ClipperLib.ClipType.ctUnion, out));
}

// Union of several piece lists into one clean list.
export function mergePieces(...lists) {
  return treeToPieces(clip(ClipperLib.ClipType.ctUnion, lists.flat().length ? piecesToPaths(lists.flat()) : []));
}

// Pieces minus other pieces.
export function subtractPieces(pieces, cutters) {
  if (!cutters.length) return pieces;
  return treeToPieces(clip(ClipperLib.ClipType.ctDifference, piecesToPaths(pieces), piecesToPaths(cutters)));
}

// Area shared by two piece lists.
export function intersectPieces(a, b) {
  if (!a.length || !b.length) return [];
  return treeToPieces(clip(ClipperLib.ClipType.ctIntersection, piecesToPaths(a), piecesToPaths(b)));
}

// Grow (> 0) or shrink (< 0) a list of pieces.
export function growPieces(pieces, distance, corners = 'round') {
  if (!distance || !pieces.length) return pieces;
  const join = corners === 'sharp' ? ClipperLib.JoinType.jtMiter : ClipperLib.JoinType.jtRound;
  const co = new ClipperLib.ClipperOffset(MITER_LIMIT, ARC_TOLERANCE * SCALE);
  co.AddPaths(piecesToPaths(pieces), join, ClipperLib.EndType.etClosedPolygon);
  const tree = new ClipperLib.PolyTree();
  co.Execute(tree, distance * SCALE);
  return treeToPieces(tree);
}

// The pieces with every hole filled in (islands inside holes disappear into the fill).
export function fillHoles(pieces) {
  if (!pieces.length) return pieces;
  const outers = pieces.map((pc) => oriented(toPath(pc.outer), true));
  return treeToPieces(clip(ClipperLib.ClipType.ctUnion, outers)).map((pc) => ({ outer: pc.outer, holes: [] }));
}

// One outline around a set of piece lists: their union, grown by `border`. Parts closer than about
// `joinGaps` join into one piece: everything grows by joinGaps (plus the border) and then shrinks
// back by joinGaps, which leaves solid bridges even between round parts. Holes are filled unless
// keepHoles is set.
export function silhouettePieces(pieces, { border = 0, joinGaps = 0, keepHoles = false } = {}) {
  let out = mergePieces(pieces);
  if (!keepHoles) out = fillHoles(out);
  if (joinGaps > 0) {
    out = growPieces(out, joinGaps + Math.max(0, border));
    if (!keepHoles) out = fillHoles(out); // gaps closed into rings stay filled
    out = growPieces(out, -joinGaps + Math.min(0, border));
  } else if (border) {
    out = growPieces(out, border);
  }
  if (!keepHoles) out = fillHoles(out); // shrinking can open new holes; growing can't
  return out;
}

// Outline of a triangle mesh seen from above: the union of its triangles projected onto the
// plate. upOnly (for closed meshes) uses only the triangles facing up, which is twice as fast.
// Unions in batches to stay fast.
export function meshSilhouette(positions, triangles, { upOnly = false } = {}) {
  const batches = [];
  let batch = [];
  const flush = () => {
    if (!batch.length) return;
    batches.push(clipPaths(batch));
    batch = [];
  };
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i] * 3, b = triangles[i + 1] * 3, c = triangles[i + 2] * 3;
    const ax = positions[a], ay = positions[a + 1], bx = positions[b], by = positions[b + 1], cx = positions[c], cy = positions[c + 1];
    const cross = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    // For a closed mesh, the triangles facing up cover the whole footprint (and so do the ones
    // facing down, which is what "up" means if a file's triangles face the wrong way).
    if ((upOnly && cross <= 1e-9) || Math.abs(cross) <= 1e-9) continue;
    const A = { X: Math.round(ax * SCALE), Y: Math.round(ay * SCALE) };
    const B = { X: Math.round(bx * SCALE), Y: Math.round(by * SCALE) };
    const C = { X: Math.round(cx * SCALE), Y: Math.round(cy * SCALE) };
    batch.push(cross > 0 ? [A, B, C] : [A, C, B]);
    if (batch.length >= 4000) flush();
  }
  flush();
  // Merge the batches pairwise until one is left.
  let level = batches;
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) next.push(i + 1 < level.length ? clipPaths([...level[i], ...level[i + 1]]) : level[i]);
    level = next;
  }
  const merged = level[0] || [];
  const tree = clip(ClipperLib.ClipType.ctUnion, ClipperLib.Clipper.CleanPolygons(merged, 0.01 * SCALE));
  return treeToPieces(tree);
}

function clipPaths(paths) {
  const c = new ClipperLib.Clipper();
  c.AddPaths(paths, ClipperLib.PolyType.ptSubject, true);
  const out = new ClipperLib.Paths();
  c.Execute(ClipperLib.ClipType.ctUnion, out, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  return out;
}

// A group's area for the Boolean tools: every outline of every member, filled with the even-odd
// rule, so a circle grouped with a smaller circle inside it acts as one donut.
export function evenOddPieces(shapes) {
  const rings = shapes.flatMap((s) => shapePieces(s).flatMap((pc) => [pc.outer, ...pc.holes]));
  return piecesFromRings(rings, 'evenodd');
}

// Split pieces along an open cut line (world mm, at least two points). Returns the parts as
// [{ pieces, touched }]: every piece the line cuts through, or that it touches, is its own part;
// pieces the line misses stay together as one part (touched: false). The cut has no width: each
// side is cut back by a hair (KERF) and then grown back to the centre of the cut, so the parts
// meet exactly along the line. Returns null when the line doesn't divide anything.
const KERF = 0.01; // mm
export function splitPieces(pieces, cutLine) {
  if (!pieces.length || cutLine.length < 2) return null;
  const strip = strokePieces([cutLine], [true], KERF, { join: 'miter', cap: 'square' });
  if (!strip.length) return null;
  const apart = subtractPieces(pieces, strip);
  if (apart.length <= pieces.length) return null; // the line ends inside, or misses
  const near = growPieces(strip, KERF, 'sharp');
  const parts = [];
  const untouched = [];
  for (const pc of apart) {
    if (!intersectPieces([pc], near).length) { untouched.push(pc); continue; }
    const back = intersectPieces(growPieces([pc], KERF / 2, 'sharp'), pieces);
    parts.push({ pieces: back.length ? back : [pc], touched: true });
  }
  if (untouched.length) parts.push({ pieces: untouched, touched: false });
  return parts.length > 1 ? parts : null;
}
