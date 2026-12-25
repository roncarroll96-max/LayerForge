// Makes text on a face (see core/faceText.js) as a solid with the Manifold library: the letters are
// extruded, cut fine enough to bend, and bent around the face.
import { bendPoint, faceLevel, faceTextOf, faceTextProblem, localPieces } from '../core/geometry.js';
import { meshLibrary } from './meshCut.js';

const FINENESS = { export: 0.01, preview: 0.04 }; // mm the flats of a bent letter may be off

// Around the origin, before it is turned into place. past: mm its top goes on beyond its height.
export function faceTextSolid(s, quality, past = 0) {
  const lib = meshLibrary(), face = faceTextOf(s), t = s.thickness;
  const pieces = localPieces(s);
  if (!pieces.length) throw new Error('it has no text');
  const problem = faceTextProblem(face, s.width, s.height);
  if (problem) throw new Error(problem.charAt(0).toLowerCase() + problem.slice(1));
  const made = [], keep = (m) => { made.push(m); return m; };
  try {
    const outline = keep(lib.CrossSection.union(pieces.map((pc) => keep(new lib.CrossSection([pc.outer, ...pc.holes], 'EvenOdd')))));
    let solid = keep(keep(lib.Manifold.extrude(outline, t + past)).translate([0, 0, -t / 2]));
    if (face.r) {
      solid = keep(solid.refineToLength(Math.max(0.4, 2 * Math.sqrt(2 * Math.abs(face.r) * FINENESS[quality]))));
      const level = faceLevel(s);
      solid = keep(solid.warp((v) => { [v[0], v[1], v[2]] = bendPoint(face, level, v); }));
    }
    if (solid.status() !== 'NoError' || solid.isEmpty()) throw new Error('its letters could not be made solid');
    made.splice(made.indexOf(solid), 1);
    return solid;
  } finally { for (const m of made) m.delete(); }
}
