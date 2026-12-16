// Text layout: turns text + font + settings into outline pieces in mm (Y up), centred on 0,0.
import { flattenNodes } from '../core/pathNodes.js';
import { piecesFromRings } from '../core/shapeOps.js';

// params: { text, size (mm, the font's em size), letterSpacing (mm), lineSpacing (× normal), align }
// options.letters: also return each letter on its own, letters: [{ char, pieces }] in the same
// frame as the whole outline (for ungrouping text into one path per letter).
export function layoutText(font, params, { letters = false } = {}) {
  const size = params.size || 10;
  const scale = size / font.unitsPerEm;
  const lineHeight = ((font.ascender - font.descender) * scale) * (params.lineSpacing || 1);
  const lines = String(params.text ?? '').split('\n');
  const spacing = params.letterSpacing || 0;

  // Lay out each line from x = 0; then shift for alignment once widths are known.
  const laid = lines.map((line, li) => {
    const glyphs = glyphsFor(font, line);
    const baseline = -li * lineHeight;
    let x = 0;
    const rings = [];
    const perGlyph = [];
    glyphs.forEach((g, gi) => {
      const own = glyphRings(g, x, baseline, size);
      rings.push(...own);
      if (letters && own.length) perGlyph.push({ char: glyphChar(g, line, gi), rings: own });
      x += (g.advanceWidth || 0) * scale + spacing;
      const next = glyphs[gi + 1];
      if (next && font.getKerningValue) x += font.getKerningValue(g, next) * scale;
    });
    const width = glyphs.length ? x - spacing : 0;
    return { rings, width, perGlyph };
  });

  const maxW = Math.max(0, ...laid.map((l) => l.width));
  const rings = [];
  const glyphList = [];
  for (const l of laid) {
    const dx = params.align === 'center' ? (maxW - l.width) / 2 : params.align === 'right' ? maxW - l.width : 0;
    for (const r of l.rings) rings.push(r.map(([x, y]) => [x + dx, y]));
    for (const g of l.perGlyph) glyphList.push({ char: g.char, rings: g.rings.map((r) => r.map(([x, y]) => [x + dx, y])) });
  }

  const pieces = piecesFromRings(rings);
  if (!pieces.length) return { pieces: [], width: 0, height: 0, anchor: [0, 0] };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const pc of pieces) for (const [x, y] of pc.outer) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const shift = (r) => r.map(([x, y]) => [x - cx, y - cy]);
  const shiftPieces = (list) => list.map((pc) => ({ outer: shift(pc.outer), holes: pc.holes.map(shift) }));
  return {
    pieces: shiftPieces(pieces),
    ...(letters ? {
      letters: glyphList.map((g) => ({ char: g.char, pieces: shiftPieces(piecesFromRings(g.rings)) })).filter((l) => l.pieces.length),
    } : {}),
    width: maxX - minX,
    height: maxY - minY,
    // Pinned point (first baseline: left end, middle or right end by alignment), relative to the centre.
    anchor: [(params.align === 'center' ? maxW / 2 : params.align === 'right' ? maxW : 0) - cx, -cy],
  };
}

// Glyphs for a line. Uses the font's own shaping when it works; some fonts use features the
// parser doesn't support, so fall back to one glyph per character.
function glyphsFor(font, line) {
  try {
    return font.stringToGlyphs(line);
  } catch {
    return [...line].map((ch) => font.charToGlyph(ch));
  }
}

// The character a glyph shows (ligatures and unknown glyphs: their name or the source letter).
function glyphChar(glyph, line, index) {
  const code = glyph.unicode ?? glyph.unicodes?.[0];
  if (code != null) return String.fromCodePoint(code);
  return glyph.name && glyph.name.length <= 3 ? glyph.name : [...line][index] || '?';
}

// Glyph outline -> closed rings in mm (font paths are Y-down; flip to Y-up).
function glyphRings(glyph, x, baseline, size) {
  const cmds = glyph.getPath(x, 0, size).commands;
  const rings = [];
  let nodes = [];
  const flush = () => {
    if (nodes.length >= 2) {
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (Math.hypot(first.p[0] - last.p[0], first.p[1] - last.p[1]) < 1e-6) { first.i = last.i; nodes.pop(); }
      if (nodes.length >= 2) rings.push(flattenNodes(nodes, true));
    }
    nodes = [];
  };
  const pt = (px, py) => [px, baseline - py];
  for (const c of cmds) {
    if (c.type === 'M') { flush(); nodes.push({ p: pt(c.x, c.y), i: null, o: null }); }
    else if (c.type === 'L') nodes.push({ p: pt(c.x, c.y), i: null, o: null });
    else if (c.type === 'C') {
      nodes[nodes.length - 1].o = pt(c.x1, c.y1);
      nodes.push({ p: pt(c.x, c.y), i: pt(c.x2, c.y2), o: null });
    } else if (c.type === 'Q') {
      // Quadratic -> cubic: control points two thirds of the way towards the quad control.
      const prev = nodes[nodes.length - 1].p, q = pt(c.x1, c.y1), end = pt(c.x, c.y);
      nodes[nodes.length - 1].o = [prev[0] + (2 / 3) * (q[0] - prev[0]), prev[1] + (2 / 3) * (q[1] - prev[1])];
      nodes.push({ p: end, i: [end[0] + (2 / 3) * (q[0] - end[0]), end[1] + (2 / 3) * (q[1] - end[1])], o: null });
    } else if (c.type === 'Z') flush();
  }
  flush();
  return rings;
}
