// SVG export: the design as seen from above, in real millimetres (1 SVG unit = 1 mm, Y pointing
// down as SVG expects). Each layer becomes a group (an Inkscape layer). Shapes are painted like the
// 2D view: fills with their holes, lines (centre, inside or outside), open lines, swept bars and
// the footprint of tilted shapes. Cutters and guides (no fill, no line) print nothing and are left
// out, as are hidden shapes and layers.
import { appState } from '../core/appState.js';
import { isShown } from '../core/layers.js';
import { colorHex, findColor } from '../core/colors.js';
import {
  worldRings, worldPieces, isClosed, hasPieces, isFilled, hasLine, isGuide, lineColorId, lineReach,
  isCutter, sweepData, tiltData, bboxOfPoints,
} from '../core/geometry.js';

const n = (v) => {
  const s = (Math.round(v * 1000) / 1000).toFixed(3).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
};
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Path data for rings in world mm (Y flipped for SVG).
function ringsD(rings, closed = true) {
  return rings.filter((r) => r.length > 1)
    .map((r) => `M${r.map(([x, y]) => `${n(x)} ${n(-y)}`).join(' L')}${closed ? ' Z' : ''}`).join(' ');
}

// The area a closed shape encloses, as rings (holes included).
const areaRings = (s) => (hasPieces(s) ? worldPieces(s).flatMap((pc) => [pc.outer, ...pc.holes]) : worldRings(s));

// Shapes that end up in the SVG.
export function svgShapes(doc = appState.doc) {
  return doc.shapes.filter((s) => isShown(s) && !isCutter(s) && !isGuide(s));
}

export function buildSVG(doc = appState.doc) {
  const shapes = svgShapes(doc);
  if (!shapes.length) return null;
  const defs = [];
  let uid = 0;

  // Everything one shape paints, as SVG elements.
  function paint(s) {
    const hex = colorHex(s.colorId);
    const name = esc(s.name || s.type);
    const td = tiltData(s);
    if (td) return [`<path d="${ringsD([td.rings[0]])}" fill="${hex}"><title>${name}</title></path>`];
    const sd = sweepData(s);
    if (sd) {
      const cap = sd.profile === 'square' ? 'butt' : 'round';
      return [`<path d="${ringsD(sd.rings, !sd.open[0])}" fill="none" stroke="${hex}" stroke-width="${n(sd.width)}" stroke-linejoin="round" stroke-linecap="${cap}"><title>${name}</title></path>`];
    }
    if (!isClosed(s)) {
      const w = s.params.hairline ? 0.2 : s.params.strokeWidth || 1;
      return [`<path d="${ringsD(worldRings(s), false)}" fill="none" stroke="${hex}" stroke-width="${n(w)}" stroke-linejoin="round" stroke-linecap="round"><title>${name}</title></path>`];
    }
    const out = [];
    if (isFilled(s)) {
      // Pieces fill one by one: pieces of a combined shape may overlap without cancelling out.
      const pieces = hasPieces(s) ? worldPieces(s).map((pc) => [pc.outer, ...pc.holes]) : [worldRings(s)];
      const paths = pieces.map((rs) => `<path d="${ringsD(rs)}"/>`);
      out.push(paths.length === 1
        ? `<path d="${ringsD(pieces[0])}" fill="${hex}" fill-rule="evenodd"><title>${name}</title></path>`
        : `<g fill="${hex}" fill-rule="evenodd"><title>${name}</title>${paths.join('')}</g>`);
    }
    if (hasLine(s)) {
      const { width, align = 'center', join = 'sharp' } = s.stroke;
      const area = ringsD(areaRings(s));
      const joinAttr = join === 'round' ? 'round' : 'miter';
      let attrs = `stroke-width="${n(align === 'center' ? width : width * 2)}"`;
      if (align === 'inside') {
        const id = `clip${++uid}`;
        defs.push(`<clipPath id="${id}"><path d="${area}" clip-rule="evenodd"/></clipPath>`);
        attrs += ` clip-path="url(#${id})"`;
      } else if (align === 'outside') {
        const id = `mask${++uid}`;
        defs.push(`<mask id="${id}" maskUnits="userSpaceOnUse" x="-100000" y="-100000" width="200000" height="200000"><rect x="-100000" y="-100000" width="200000" height="200000" fill="#fff"/><path d="${area}" fill="#000" fill-rule="evenodd"/></mask>`);
        attrs += ` mask="url(#${id})"`;
      }
      out.push(`<path d="${area}" fill="none" stroke="${colorHex(lineColorId(s))}" ${attrs} stroke-linejoin="${joinAttr}" stroke-miterlimit="4"><title>${name} line</title></path>`);
    }
    return out;
  }

  // Bounds: every painted point, plus how far lines reach past the outlines.
  const pts = [];
  for (const s of shapes) {
    const td = tiltData(s);
    const rings = td ? [td.rings[0]] : worldRings(s);
    const sd = sweepData(s);
    const pad = sd ? sd.width / 2 : lineReach(s);
    for (const r of rings) for (const [x, y] of r) pts.push([x - pad, y - pad], [x + pad, y + pad]);
  }
  const b = bboxOfPoints(pts);
  const w = Math.max(b.maxX - b.minX, 0.001), h = Math.max(b.maxY - b.minY, 0.001);

  // One group per run of shapes on the same layer (drawn in the same order as the 2D view).
  const layerName = (id) => doc.layers.find((l) => l.id === id)?.name || 'Layer';
  const body = [];
  let run = null;
  let groups = 0;
  for (const s of shapes) {
    if (!run || run.layerId !== s.layerId) {
      if (run) body.push('</g>');
      run = { layerId: s.layerId };
      body.push(`<g id="layer${++groups}" inkscape:groupmode="layer" inkscape:label="${esc(layerName(s.layerId))}">`);
    }
    body.push(...paint(s));
  }
  if (run) body.push('</g>');

  const colors = [...new Set(shapes.map((s) => findColor(s.colorId)?.name).filter(Boolean))];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<!-- ${esc(doc.name || 'Untitled')} · made with LayerForge ${esc(appState.version)}${colors.length ? ` · colors: ${esc(colors.join(', '))}` : ''} -->`,
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${n(w)}mm" height="${n(h)}mm" viewBox="${n(b.minX)} ${n(-b.maxY)} ${n(w)} ${n(h)}">`,
    `<title>${esc(doc.name || 'Untitled')}</title>`,
    defs.length ? `<defs>${defs.join('')}</defs>` : '',
    ...body,
    '</svg>',
    '',
  ].filter((l) => l !== '').join('\n');
}
