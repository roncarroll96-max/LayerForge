// 2D shape operations (booleans, offset) using Clipper, a proven polygon-clipping library.
// Works in world millimetres; Clipper wants integers, so coordinates are scaled to micrometres.
import ClipperLib from 'clipper-lib';
import { worldPieces, worldOutline, isClosed } from './geometry.js';

const SCALE = 1000;              // 1 unit = 1 µm
const ARC_TOLERANCE = 0.01;      // mm: how closely rounded offset corners follow a true arc
const MITER_LIMIT = 4;

const toPath = (ring) => ring.map(([x, y]) => ({ X: Math.round(x * SCALE), Y: Math.round(y * SCALE) }));
const fromPath = (path) => path.map((p) => [p.X / SCALE, p.Y / SCALE]);

function oriented(path, positive) {
  return ClipperLib.Clipper.Orientation(path) === positive ? path : path.slice().reverse();
}

// A shape's filled area as Clipper paths: outers counter-clockwise, holes clockwise, so the
// non-zero fill rule gives the right area even when pieces overlap.
export function shapeToPaths(shape) {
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

function clip(type, subject, clipPaths) {
  const c = new ClipperLib.Clipper();
  c.AddPaths(subject, ClipperLib.PolyType.ptSubject, true);
  if (clipPaths) c.AddPaths(clipPaths, ClipperLib.PolyType.ptClip, true);
  const tree = new ClipperLib.PolyTree();
  const nz = ClipperLib.PolyFillType.pftNonZero;
  c.Execute(type, tree, nz, nz);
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

// Cleaned area of one shape as pieces (resolves overlaps inside combined shapes).
export function shapePieces(shape) {
  return treeToPieces(clip(ClipperLib.ClipType.ctUnion, shapeToPaths(shape)));
}

export function unionPieces(shapes) {
  return treeToPieces(clip(ClipperLib.ClipType.ctUnion, shapes.flatMap(shapeToPaths)));
}

// First shape minus all the others.
export function differencePieces([base, ...cutters]) {
  return treeToPieces(clip(ClipperLib.ClipType.ctDifference, shapeToPaths(base), cutters.flatMap(shapeToPaths)));
}

// Area shared by every shape.
export function intersectionPieces([first, ...rest]) {
  let pieces = shapePieces(first);
  for (const s of rest) {
    if (!pieces.length) break;
    pieces = treeToPieces(clip(ClipperLib.ClipType.ctIntersection, piecesToPaths(pieces), shapeToPaths(s)));
  }
  return pieces;
}

// Grow (distance > 0) or shrink (< 0) a shape's area. corners: 'round' | 'sharp'.
export function offsetPieces(shape, distance, corners = 'round') {
  const join = corners === 'sharp' ? ClipperLib.JoinType.jtMiter : ClipperLib.JoinType.jtRound;
  const co = new ClipperLib.ClipperOffset(MITER_LIMIT, ARC_TOLERANCE * SCALE);
  co.AddPaths(piecesToPaths(shapePieces(shape)), join, ClipperLib.EndType.etClosedPolygon);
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
export function piecesFromRings(rings) {
  const paths = rings.filter((r) => r.length >= 3).map(toPath);
  return treeToPieces(clip(ClipperLib.ClipType.ctUnion, paths));
}
