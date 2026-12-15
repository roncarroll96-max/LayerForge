// SVG import: reads shapes, transforms, fills and strokes, keeping the file's real size in mm.
// readSVG() turns the file into filled areas in mm (Y up); buildSVGShapes() turns those into
// LayerForge shapes, either one per color (exactly what you see, overlaps resolved) or one per
// SVG element (painting order becomes stacking order).
import { parsePathData, multiply, IDENTITY } from './svgPath.js';
import { piecesFromRings, strokePieces, mergePieces, subtractPieces } from '../core/shapeOps.js';
import { importColor, regionShape, piecesBox, transformPieces, normalizeHex } from './importCommon.js';
import { findColor } from '../core/colors.js';
import { createLogger } from '../core/log.js';

const log = createLogger('svgImport');
const UNIT_MM = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: 25.4 / 96, '': 25.4 / 96 };
const SKIP = new Set(['defs', 'clipPath', 'mask', 'symbol', 'pattern', 'marker', 'style', 'title', 'desc', 'metadata', 'linearGradient', 'radialGradient', 'filter', 'script']);
const INHERITED = ['fill', 'fill-rule', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-linejoin', 'stroke-linecap', 'stroke-opacity', 'visibility', 'color'];
const TOLERANCE_MM = 0.01;

function lengthMm(value) {
  const m = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*([a-z%]*)\s*$/i.exec(value || '');
  if (!m || m[2] === '%') return null;
  const k = UNIT_MM[m[2].toLowerCase()];
  return k ? parseFloat(m[1]) * k : null;
}

export function parseTransform(text) {
  let m = IDENTITY;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let t;
  while ((t = re.exec(text || ''))) {
    const a = t[2].split(/[\s,]+/).filter(Boolean).map(Number);
    let n = IDENTITY;
    switch (t[1]) {
      case 'matrix': if (a.length === 6) n = a; break;
      case 'translate': n = [1, 0, 0, 1, a[0] || 0, a[1] || 0]; break;
      case 'scale': n = [a[0], 0, 0, a.length > 1 ? a[1] : a[0], 0, 0]; break;
      case 'rotate': {
        const r = ((a[0] || 0) * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
        n = [c, s, -s, c, 0, 0];
        if (a.length === 3) n = multiply(multiply([1, 0, 0, 1, a[1], a[2]], n), [1, 0, 0, 1, -a[1], -a[2]]);
        break;
      }
      case 'skewX': n = [1, 0, Math.tan(((a[0] || 0) * Math.PI) / 180), 1, 0, 0]; break;
      case 'skewY': n = [1, Math.tan(((a[0] || 0) * Math.PI) / 180), 0, 1, 0, 0]; break;
      default: break;
    }
    m = multiply(m, n);
  }
  return m;
}

// Very small CSS reader: rules with simple selectors (tag, .class, #id, and lists of those).
function readCSS(svg) {
  const rules = [];
  for (const el of svg.querySelectorAll('style')) {
    const css = el.textContent.replace(/\/\*[\s\S]*?\*\//g, '');
    const re = /([^{}]+)\{([^}]*)\}/g;
    let m;
    while ((m = re.exec(css))) {
      const decl = parseDecl(m[2]);
      for (const sel of m[1].split(',').map((s) => s.trim()).filter(Boolean)) rules.push({ sel, decl });
    }
  }
  return rules;
}

function parseDecl(text) {
  const out = {};
  for (const part of String(text || '').split(';')) {
    const i = part.indexOf(':');
    if (i > 0) out[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim().replace(/\s*!important$/, '');
  }
  return out;
}

function cssFor(el, rules) {
  const out = {};
  for (const { sel, decl } of rules) {
    let ok = false;
    if (/^[a-zA-Z][\w-]*$/.test(sel)) ok = el.localName === sel;
    else if (/^\.[\w-]+$/.test(sel)) ok = el.classList?.contains(sel.slice(1));
    else if (/^#[\w-]+$/.test(sel)) ok = el.id === sel.slice(1);
    else if (/^[a-zA-Z][\w-]*\.[\w-]+$/.test(sel)) { const [tag, cls] = sel.split('.'); ok = el.localName === tag && el.classList?.contains(cls); }
    if (ok) Object.assign(out, decl);
  }
  return out;
}

// Any CSS color -> #rrggbb, using the browser's own color parser.
let colorCtx = null;
function cssColor(value) {
  if (!value) return null;
  const v = value.trim();
  if (/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(v)) return normalizeHex(v);
  colorCtx ||= document.createElement('canvas').getContext('2d');
  colorCtx.fillStyle = '#010203';
  colorCtx.fillStyle = v;
  const out = colorCtx.fillStyle;
  if (out === '#010203' && v.toLowerCase() !== '#010203') return null;
  if (out.startsWith('#')) return out;
  const m = /rgba?\(([^)]+)\)/.exec(out);
  if (!m) return null;
  const [r, g, b, a] = m[1].split(',').map(Number);
  if (a === 0) return null;
  return normalizeHex(`#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`);
}

// Returns { items: [{ pieces, hex, name }] (painting order, mm, Y up, top-left of the page at 0,0),
//           widthMm, heightMm, warnings, sizeFromFile }.
export function readSVG(text) {
  const docXml = new DOMParser().parseFromString(text, 'image/svg+xml');
  const svg = docXml.documentElement;
  if (!svg || svg.localName !== 'svg' || docXml.querySelector('parsererror')) {
    throw new Error('This file is not a readable SVG drawing.');
  }
  const rules = readCSS(svg);
  const warnings = new Set();

  // Page size: viewBox in user units, width/height in real units.
  const vb = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).filter(Boolean).map(Number);
  let wMm = lengthMm(svg.getAttribute('width'));
  let hMm = lengthMm(svg.getAttribute('height'));
  const hasVB = vb.length === 4 && vb[2] > 0 && vb[3] > 0;
  const sizeFromFile = /(mm|cm|in|pt|pc)\s*$/i.test(svg.getAttribute('width') || '');
  let unit = 25.4 / 96;
  let vx = 0, vy = 0;
  if (hasVB) {
    [vx, vy] = vb;
    if (wMm && hMm) unit = Math.min(wMm / vb[2], hMm / vb[3]);
    else if (wMm) unit = wMm / vb[2];
    else if (hMm) unit = hMm / vb[3];
    wMm = vb[2] * unit; hMm = vb[3] * unit;
  }
  // user units -> mm with Y flipped (SVG Y points down, LayerForge Y points up)
  const root = [unit, 0, 0, -unit, -vx * unit, vy * unit];

  const items = [];
  const gradients = new Map();
  for (const g of svg.querySelectorAll('linearGradient, radialGradient')) gradients.set(g.id, g);
  const gradientColor = (id, depth = 0) => {
    const g = gradients.get(id);
    if (!g || depth > 4) return null;
    const stop = g.querySelector('stop');
    if (stop) {
      const st = { ...parseDecl(stop.getAttribute('style')) };
      return cssColor(st['stop-color'] || stop.getAttribute('stop-color') || 'black');
    }
    const href = g.getAttribute('href') || g.getAttribute('xlink:href');
    return href ? gradientColor(href.replace(/^#/, ''), depth + 1) : null;
  };
  const paint = (value, style) => {
    if (!value || value === 'none' || value === 'transparent') return null;
    if (value === 'currentColor') return cssColor(style.color || 'black');
    const url = /url\(\s*['"]?#([^'")]+)['"]?\s*\)/.exec(value);
    if (url) { warnings.add('Gradients were replaced by their first color.'); return gradientColor(url[1]); }
    return cssColor(value);
  };

  function styleOf(el, parent) {
    const own = {};
    for (const k of [...INHERITED, 'display', 'opacity']) {
      const v = el.getAttribute(k);
      if (v != null) own[k] = v.trim();
    }
    Object.assign(own, cssFor(el, rules), parseDecl(el.getAttribute('style')));
    const out = {};
    for (const k of INHERITED) out[k] = own[k] ?? parent[k];
    out.display = own.display;
    out.opacity = own.opacity;
    return out;
  }

  function ringsOf(el, m) {
    const opt = { transform: m, tolerance: TOLERANCE_MM };
    const n = (a) => parseFloat(el.getAttribute(a)) || 0;
    switch (el.localName) {
      case 'path': return parsePathData(el.getAttribute('d'), opt);
      case 'rect': {
        const x = n('x'), y = n('y'), w = n('width'), h = n('height');
        if (w <= 0 || h <= 0) return { rings: [], openFlags: [] };
        let rx = el.hasAttribute('rx') ? n('rx') : NaN, ry = el.hasAttribute('ry') ? n('ry') : NaN;
        if (Number.isNaN(rx)) rx = Number.isNaN(ry) ? 0 : ry;
        if (Number.isNaN(ry)) ry = rx;
        rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
        const d = rx > 0 && ry > 0
          ? `M${x + rx},${y}H${x + w - rx}A${rx},${ry} 0 0 1 ${x + w},${y + ry}V${y + h - ry}A${rx},${ry} 0 0 1 ${x + w - rx},${y + h}H${x + rx}A${rx},${ry} 0 0 1 ${x},${y + h - ry}V${y + ry}A${rx},${ry} 0 0 1 ${x + rx},${y}Z`
          : `M${x},${y}H${x + w}V${y + h}H${x}Z`;
        return parsePathData(d, opt);
      }
      case 'circle':
      case 'ellipse': {
        const cx = n('cx'), cy = n('cy');
        const rx = el.localName === 'circle' ? n('r') : n('rx'), ry = el.localName === 'circle' ? n('r') : n('ry');
        if (rx <= 0 || ry <= 0) return { rings: [], openFlags: [] };
        return parsePathData(`M${cx + rx},${cy}A${rx},${ry} 0 1 1 ${cx - rx},${cy}A${rx},${ry} 0 1 1 ${cx + rx},${cy}Z`, opt);
      }
      case 'line':
        return parsePathData(`M${n('x1')},${n('y1')}L${n('x2')},${n('y2')}`, opt);
      case 'polyline':
      case 'polygon': {
        const nums = (el.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number);
        if (nums.length < 4) return { rings: [], openFlags: [] };
        let d = `M${nums[0]},${nums[1]}`;
        for (let i = 2; i + 1 < nums.length; i += 2) d += `L${nums[i]},${nums[i + 1]}`;
        return parsePathData(el.localName === 'polygon' ? `${d}Z` : d, opt);
      }
      default: return { rings: [], openFlags: [] };
    }
  }

  // Stroke widths scale with the transform (average scale; skewed strokes are approximate).
  const strokeScale = (m) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));

  function visit(el, m, parentStyle, depth) {
    if (depth > 64 || SKIP.has(el.localName)) return;
    const style = styleOf(el, parentStyle);
    if (style.display === 'none' || parseFloat(style.opacity) === 0) return;
    let mm = multiply(m, parseTransform(el.getAttribute('transform')));
    const tag = el.localName;
    if (tag === 'g' || tag === 'a' || tag === 'switch' || (tag === 'svg' && depth > 0)) {
      if (tag === 'svg') mm = multiply(mm, [1, 0, 0, 1, parseFloat(el.getAttribute('x')) || 0, parseFloat(el.getAttribute('y')) || 0]);
      for (const child of el.children) visit(child, mm, style, depth + 1);
      return;
    }
    if (tag === 'use') {
      const href = (el.getAttribute('href') || el.getAttribute('xlink:href') || '').replace(/^#/, '');
      const target = href && docXml.getElementById(href);
      if (!target) return;
      mm = multiply(mm, [1, 0, 0, 1, parseFloat(el.getAttribute('x')) || 0, parseFloat(el.getAttribute('y')) || 0]);
      if (target.localName === 'symbol') { for (const child of target.children) visit(child, mm, style, depth + 1); } else visit(target, mm, style, depth + 1);
      return;
    }
    if (tag === 'text' || tag === 'tspan') { warnings.add('Text was skipped: convert text to paths in your drawing program first.'); return; }
    if (tag === 'image') { warnings.add('Pictures inside the SVG were skipped (use Import for PNG/JPG).'); return; }
    if (!['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon'].includes(tag)) return;
    if (style.visibility === 'hidden') return;

    const { rings, openFlags } = ringsOf(el, mm);
    if (!rings.length && tag !== 'line' && tag !== 'polyline' && tag !== 'path') return;
    const fillHex = parseFloat(style['fill-opacity']) === 0 ? null : paint(style.fill ?? 'black', style);
    const strokeHex = parseFloat(style['stroke-opacity']) === 0 ? null : paint(style.stroke, style);
    const name = el.id || el.getAttribute('inkscape:label') || '';

    let fillItem = null;
    if (fillHex && tag !== 'line') {
      const closedRings = rings.filter((r) => r.length >= 3);
      const pieces = piecesFromRings(closedRings, style['fill-rule'] === 'evenodd' ? 'evenodd' : 'nonzero');
      if (pieces.length) items.push(fillItem = { pieces, hex: fillHex, name });
    }
    if (strokeHex) {
      const width = (parseFloat(style['stroke-width'] ?? '1') || 0) * strokeScale(mm);
      if (width > 0) {
        // A line element is one open segment: re-read it as 2 points (parsePathData needs 3 for a ring).
        let sr = rings, so = openFlags;
        if (tag === 'line') {
          const p = (a, b) => [mm[0] * a + mm[2] * b + mm[4], mm[1] * a + mm[3] * b + mm[5]];
          const g = (k) => parseFloat(el.getAttribute(k)) || 0;
          sr = [[p(g('x1'), g('y1')), p(g('x2'), g('y2'))]]; so = [true];
        }
        const pieces = strokePieces(sr, so, width, { join: style['stroke-linejoin'], cap: style['stroke-linecap'] });
        // Outlines made only of closed rings can stay a live line on their shape (see
        // buildSVGShapes, one shape per element): the area they go round, plus the line settings.
        const closedOnly = tag !== 'line' && rings.length && rings.every((r, i) => !openFlags?.[i] && r.length >= 3);
        const line = closedOnly ? {
          outline: fillItem?.pieces || piecesFromRings(rings, style['fill-rule'] === 'evenodd' ? 'evenodd' : 'nonzero'),
          width, join: style['stroke-linejoin'] === 'round' ? 'round' : 'sharp', fill: fillItem,
        } : null;
        if (pieces.length) items.push({ pieces, hex: strokeHex, name: name ? `${name} outline` : '', line });
      }
    }
  }

  const rootStyle = styleOf(svg, { fill: 'black' });
  for (const child of svg.children) visit(child, root, rootStyle, 1);

  // Size of the drawing itself (what gets imported), not of the page around it.
  const box = piecesBox(items.map((it) => it.pieces));
  const contentW = box ? box.maxX - box.minX : 0;
  const contentH = box ? box.maxY - box.minY : 0;
  if (!hasVB || !wMm) { wMm = contentW; hMm = contentH; }
  log.info(`read SVG: ${items.length} filled area(s), drawing ${contentW.toFixed(1)} × ${contentH.toFixed(1)} mm on a ${wMm.toFixed(1)} × ${hMm.toFixed(1)} mm page`);
  return { items, widthMm: contentW, heightMm: contentH, pageWidthMm: wMm, pageHeightMm: hMm, warnings: [...warnings], sizeFromFile };
}

// options: { widthMm, thickness, perColor: boolean }
// Returns shapes bottom-first, centred on the plate (0, 0).
export function buildSVGShapes(svgData, { widthMm, thickness, perColor = true }) {
  const box = piecesBox(svgData.items.map((it) => it.pieces));
  if (!box) return [];
  const k = widthMm > 0 && box.maxX > box.minX ? widthMm / (box.maxX - box.minX) : 1;
  const center = [(box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2];
  const place = (pieces) => transformPieces(pieces, { from: center, k });
  const colorIds = new Map();
  const colorOf = (hex) => {
    if (!colorIds.has(hex)) colorIds.set(hex, importColor(hex));
    return colorIds.get(hex);
  };

  if (!perColor) {
    // One shape per element. A closed outline stays a line you can edit: on its filled shape
    // (which then isn't made again on its own), or on an unfilled one.
    const merged = new Set(svgData.items.filter((it) => it.line?.fill).map((it) => it.line.fill));
    return svgData.items.map((it, i) => {
      if (merged.has(it)) return null;
      if (!it.line) return regionShape(place(it.pieces), { name: it.name || `Shape ${i + 1}`, colorId: colorOf(it.hex), thickness });
      const fill = it.line.fill;
      const s = regionShape(place(it.line.outline), {
        name: fill?.name || it.name.replace(/ outline$/, '') || `Shape ${i + 1}`, colorId: colorOf(fill ? fill.hex : it.hex), thickness,
      });
      if (!s) return null;
      if (!fill) s.noFill = true;
      s.stroke = { width: it.line.width * k, colorId: fill && fill.hex !== it.hex ? colorOf(it.hex) : null, align: 'center', join: it.line.join };
      return s;
    }).filter(Boolean);
  }

  // What you see: walk from the top of the painting order down, keeping only the parts not
  // covered by anything painted later, then merge by color.
  const visible = new Map();
  let above = [];
  for (let i = svgData.items.length - 1; i >= 0; i--) {
    const it = svgData.items[i];
    const vis = subtractPieces(it.pieces, above);
    if (vis.length) visible.set(it.hex, [...(visible.get(it.hex) || []), ...vis]);
    above = mergePieces(above, it.pieces);
  }
  // Bottom-first: colors in the order they first appear when painting.
  const order = [...new Set(svgData.items.map((it) => it.hex))].filter((h) => visible.has(h));
  return order.map((hex) => {
    const colorId = colorOf(hex);
    return regionShape(place(mergePieces(visible.get(hex))), { name: findColor(colorId)?.name || hex.toUpperCase(), colorId, thickness });
  }).filter(Boolean);
}
