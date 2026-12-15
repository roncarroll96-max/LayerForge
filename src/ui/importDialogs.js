// Import dialogs: SVG (size, thickness, one shape per color / per piece / per element, optional
// silhouette backing) and PNG/JPG (the vectorizer's settings with a live traced preview). Each
// returns a promise of { shapes, groups } to add, or null when cancelled.
import { readSVG, buildSVGShapes } from '../io/svgImport.js';
import { parsePathData } from '../io/svgPath.js';
import {
  piecesFromRings, mergePieces, subtractPieces, intersectPieces, growPieces, piecesArea, shapePieces, outlinePieces,
} from '../core/shapeOps.js';
import {
  importColor, regionShape, fitScale, splitIntoPieces, backingFor, readingOrder, pieceGroup,
} from '../io/importCommon.js';
import { findColor, customColors } from '../core/colors.js';
import { copyStyle } from '../core/geometry.js';
import { PALETTES } from '../core/palettes.js';
import { appState } from '../core/appState.js';
import { DEFAULT_BASE_THICKNESS } from '../core/document.js';
import { traceImage } from '../vectorize/vectorizeClient.js';
import { CIRCLE_LEVELS, roundNearCircles } from '../core/circles.js';
import { createLogger } from '../core/log.js';

const log = createLogger('importDialog');

// ---------- small form helpers ----------
function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  for (const c of children) if (c != null) e.append(c);
  return e;
}

function numInput(label, value, { min, max, step = 0.1, unit = 'mm', title } = {}) {
  const input = el('input', { type: 'number', value: String(value), step: String(step) });
  if (min != null) input.min = String(min);
  if (max != null) input.max = String(max);
  const wrap = el('label', { className: 'imp-field', title: title || '' }, el('span', { textContent: label }), input, el('em', { textContent: unit }));
  const read = (fallback) => {
    const v = parseFloat(input.value);
    if (!Number.isFinite(v)) return fallback;
    return Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));
  };
  return { wrap, input, read };
}

function check(label, checked, title) {
  const input = el('input', { type: 'checkbox', checked });
  return { wrap: el('label', { className: 'imp-check', title: title || '' }, input, ` ${label}`), input };
}

function select(label, options, value, title) {
  const s = el('select', { className: 'palette-select' });
  for (const [v, t] of options) s.add(new Option(t, v));
  s.value = String(value);
  return { wrap: el('label', { className: 'imp-field', title: title || '' }, el('span', { textContent: label }), s, el('em')), input: s };
}

// Filament picker: the active palette plus My colors, starting on the current filament.
function colorSelect(label, title) {
  const pal = PALETTES.find((p) => p.id === appState.activePalette) || PALETTES[0];
  const opts = [...pal.colors, ...customColors()].map((c) => [c.id, c.name]);
  const start = opts.some(([id]) => id === appState.currentFilament) ? appState.currentFilament : opts[0][0];
  return select(label, opts, start, title);
}

const MODE_TITLE = 'One per color: each color is exactly the area you see. One per piece: every separate island of color is its own shape, grouped by color. ';

function openDialog(title, wide) {
  const dlg = el('dialog', { className: `dialog import-dialog${wide ? ' wide' : ''}` });
  const body = el('div', { className: 'imp-body' });
  const note = el('p', { className: 'hint small imp-note' });
  const cancel = el('button', { type: 'button', className: 'action-btn', textContent: 'Cancel' });
  const ok = el('button', { type: 'button', className: 'action-btn primary', textContent: 'Import' });
  dlg.append(el('h3', { textContent: title }), body, note, el('div', { className: 'dialog-actions' }, cancel, ok));
  document.body.appendChild(dlg);
  dlg.showModal();
  const result = new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; dlg.close(); dlg.remove(); resolve(v); };
    cancel.addEventListener('click', () => finish(null));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); finish(null); });
    dlg.finish = finish;
  });
  return { dlg, body, note, ok, result };
}

// A square preview canvas with zoom and pan: scroll zooms at the mouse, drag moves, double-click
// or Fit shows everything. paint(g, view, zoom) draws the content fitted to the canvas; it calls
// view() to switch to the zoomed frame (anything drawn before that, like a backdrop, fills the box).
// Returns { bar, draw }: the zoom controls to place under the canvas, and a redraw function.
function zoomablePreview(canvas, paint) {
  const zv = { zoom: 1, px: 0, py: 0 }; // screen = (fit - c) * zoom + c + pan, in canvas pixels
  const ZMIN = 1, ZMAX = 64;
  const button = (text, title) => el('button', { type: 'button', className: 'mini-btn', textContent: text, title });
  const zOut = button('−', 'Zoom out'), zIn = button('+', 'Zoom in'), zFit = button('Fit', 'Show everything (or double-click the preview)');
  const label = el('span', { className: 'hint small imp-zoom-label' });
  const bar = el('div', { className: 'imp-zoombar' }, zOut, zIn, zFit, label,
    el('span', { className: 'hint small', textContent: 'Scroll to zoom · drag to move' }));

  const toCanvas = (e) => {
    const r = canvas.getBoundingClientRect();
    return [(e.clientX - r.left) * (canvas.width / r.width), (e.clientY - r.top) * (canvas.height / r.height)];
  };
  function zoomAt(mx, my, factor) {
    const z = Math.max(ZMIN, Math.min(ZMAX, zv.zoom * factor));
    const c = canvas.width / 2;
    const bx = (mx - c - zv.px) / zv.zoom, by = (my - c - zv.py) / zv.zoom; // fitted point under the mouse
    zv.zoom = z;
    zv.px = mx - c - bx * z;
    zv.py = my - c - by * z;
    if (z === ZMIN) zv.px = zv.py = 0;
    draw();
  }
  const zoomCenter = (f) => zoomAt(canvas.width / 2, canvas.height / 2, f);
  zIn.addEventListener('click', () => zoomCenter(1.5));
  zOut.addEventListener('click', () => zoomCenter(1 / 1.5));
  zFit.addEventListener('click', () => { zv.zoom = 1; zv.px = zv.py = 0; draw(); });
  canvas.addEventListener('dblclick', () => zFit.click());
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const [mx, my] = toCanvas(e);
    zoomAt(mx, my, Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });
  let panning = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.button !== 1) return;
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch { /* no live pointer (synthetic event) */ }
    panning = { at: toCanvas(e), px: zv.px, py: zv.py };
    canvas.style.cursor = 'grabbing';
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!panning) return;
    const [mx, my] = toCanvas(e);
    zv.px = panning.px + mx - panning.at[0];
    zv.py = panning.py + my - panning.at[1];
    draw();
  });
  const endPan = () => { panning = null; canvas.style.cursor = 'grab'; };
  canvas.addEventListener('pointerup', endPan);
  canvas.addEventListener('pointercancel', endPan);
  canvas.style.cursor = 'grab';

  function draw() {
    // Match the canvas to its on-screen size so zoomed views stay sharp.
    const side = Math.round((canvas.clientWidth || 480) * (window.devicePixelRatio || 1));
    if (side > 0 && canvas.width !== side) {
      const k = side / canvas.width;
      zv.px *= k; zv.py *= k;
      canvas.width = canvas.height = side;
    }
    label.textContent = `${Math.round(zv.zoom * 100)}%`;
    zOut.disabled = zv.zoom <= ZMIN;
    zIn.disabled = zv.zoom >= ZMAX;
    const g = canvas.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    const c = canvas.width / 2;
    paint(g, () => g.setTransform(zv.zoom, 0, 0, zv.zoom, c + zv.px - c * zv.zoom, c + zv.py - c * zv.zoom), zv.zoom);
  }
  return { bar, draw };
}

// ---------- SVG ----------
export async function svgImportDialog(text, fileName) {
  const data = readSVG(text);
  if (!data.items.length) throw new Error(`${fileName} has no filled shapes or outlines LayerForge can use.`);
  const k = fitScale(data.widthMm, data.heightMm);
  const ratio = data.heightMm / data.widthMm;
  const colors = new Set(data.items.map((it) => it.hex)).size;

  const { body, note, ok, result, dlg } = openDialog(`Import ${fileName}`, true);
  const canvas = el('canvas', { className: 'imp-preview', width: 480, height: 480 });
  const preview = zoomablePreview(canvas, (g, view) => paintSVG(g, view, canvas, data.items));
  const width = numInput('Width', +(data.widthMm * k).toFixed(2), { min: 0.5, max: 2000, title: 'The height follows, keeping the drawing\'s proportions' });
  const heightOut = el('p', { className: 'hint small' });
  const thick = numInput('Thickness', DEFAULT_BASE_THICKNESS, { min: 0.05, max: 500, title: 'Height of every imported shape in 3D' });
  const mode = select('Shapes', [['color', 'One per color (what you see)'], ['piece', 'One per separate piece'], ['each', 'One per SVG element']], 'color',
    `${MODE_TITLE}One per element: every SVG shape stays separate, stacked in drawing order.`);
  const svgCircles = select('Perfect circles', Object.entries(CIRCLE_LEVELS).map(([id, l]) => [id, l.label]), 'off',
    'Outlines and holes this close to a circle become perfect circles (useful for SVGs made by tracing a picture)');
  const backing = check('Add a silhouette backing', false, 'One outline around the whole drawing, under it, so separate parts print as one piece');
  const bBorder = numInput('Border', 2, { min: 0, max: 100, step: 0.5, title: 'How far the backing reaches past the drawing' });
  const bGaps = numInput('Join gaps', 0, { min: 0, max: 100, step: 0.5, title: 'Separate parts closer than about this share one backing piece (bigger values also round off deep notches)' });
  const bThick = numInput('Backing thickness', 2, { min: 0.05, max: 500 });
  const bColor = colorSelect('Backing color');
  const showHeight = () => { heightOut.textContent = `Height ${(width.read(1) * ratio).toFixed(1)} mm`; };
  const showRows = () => { for (const r of [bBorder, bGaps, bThick, bColor]) r.wrap.hidden = !backing.input.checked; };
  width.input.addEventListener('input', showHeight);
  backing.input.addEventListener('change', showRows);
  showHeight();
  showRows();
  const settings = [
    el('p', { className: 'hint small', textContent: `${data.items.length} filled area(s) in ${colors} color(s). ${data.sizeFromFile ? `Drawing size from the file: ${data.widthMm.toFixed(1)} × ${data.heightMm.toFixed(1)} mm.` : `The file has no real-world size, so 96 px = 1 inch was used (${data.widthMm.toFixed(1)} × ${data.heightMm.toFixed(1)} mm).`}${k < 1 ? ' Scaled down to fit the plate.' : ''}` }),
    width.wrap, heightOut, thick.wrap, mode.wrap, svgCircles.wrap, backing.wrap, bBorder.wrap, bGaps.wrap, bThick.wrap, bColor.wrap,
  ];
  body.append(el('div', { className: 'imp-grid' },
    el('div', { className: 'imp-left' }, canvas, preview.bar),
    el('div', { className: 'imp-right' }, ...settings)));
  requestAnimationFrame(preview.draw); // after layout, so the canvas knows its size
  note.textContent = data.warnings.join(' ');
  ok.addEventListener('click', () => {
    const m = mode.input.value;
    let shapes = buildSVGShapes(data, { widthMm: width.read(data.widthMm), thickness: thick.read(DEFAULT_BASE_THICKNESS), perColor: m !== 'each' });
    let groups = {};
    const tol = CIRCLE_LEVELS[svgCircles.input.value].tol;
    if (tol > 0) {
      shapes = shapes.map((sh) => {
        const { pieces, count } = roundNearCircles(outlinePieces(sh), tol);
        return count ? copyStyle(sh, regionShape(pieces, { name: sh.name, colorId: sh.colorId, z: sh.z, thickness: sh.thickness })) : sh;
      });
    }
    if (m === 'piece') ({ shapes, groups } = splitIntoPieces(shapes));
    if (backing.input.checked) {
      const back = backingFor(shapes, { border: bBorder.read(2), joinGaps: bGaps.read(0), thickness: bThick.read(2), colorId: bColor.input.value });
      if (back) shapes = [back, ...shapes];
    }
    dlg.finish({ shapes, groups });
  });
  return result;
}

// The SVG's filled areas (in mm, Y up), fitted to the preview with Y flipped back for the screen.
function paintSVG(g, view, canvas, items) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const it of items) for (const pc of it.pieces) for (const [x, y] of pc.outer) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  if (!(x1 > x0) && !(y1 > y0)) return;
  const s = Math.min(canvas.width / Math.max(x1 - x0, 1e-6), canvas.height / Math.max(y1 - y0, 1e-6)) * 0.96;
  const ox = (canvas.width - (x1 - x0) * s) / 2, oy = (canvas.height - (y1 - y0) * s) / 2;
  // A light backdrop so dark drawings stay visible.
  g.fillStyle = '#e4e6ea';
  g.fillRect(0, 0, canvas.width, canvas.height);
  view();
  g.translate(ox - x0 * s, oy + y1 * s);
  g.scale(s, -s);
  for (const it of items) {
    const path = new Path2D();
    for (const pc of it.pieces) {
      for (const ring of [pc.outer, ...pc.holes]) {
        ring.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
        path.closePath();
      }
    }
    g.fillStyle = it.hex || '#888';
    g.fill(path, 'evenodd');
  }
}

// ---------- PNG / JPG ----------
function loadImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This picture could not be read.')); };
    img.src = url;
  });
}

// Resample to the trace size (halving steps keep downscaling smooth).
function pixels(img, maxSide) {
  const W = img.naturalWidth, H = img.naturalHeight;
  const s = Math.min(1, maxSide / Math.max(W, H));
  const w = Math.max(1, Math.round(W * s)), h = Math.max(1, Math.round(H * s));
  const c = el('canvas', { width: w, height: h });
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  let cur = img, cw = W, ch = H;
  while (cw / 2 > w) {
    const t = el('canvas', { width: Math.round(cw / 2), height: Math.round(ch / 2) });
    const tg = t.getContext('2d');
    tg.imageSmoothingQuality = 'high';
    tg.drawImage(cur, 0, 0, t.width, t.height);
    cur = t; cw = t.width; ch = t.height;
  }
  g.drawImage(cur, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h);
  return { img: { data: d.data, width: w, height: h }, scaleBack: W / w };
}

// Black and white uses the darkest (or lightest) filament of the active palette, so the shape
// comes in as your own black or white.
function inkColor(keep) {
  const pal = PALETTES.find((p) => p.id === appState.activePalette) || PALETTES[0];
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const l = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const sorted = pal.colors.map((c) => rgb(c.hex)).sort((a, b) => l(a) - l(b));
  return keep === 'dark' ? sorted[0] : sorted.at(-1);
}

// Brightness 0..255 of each pixel (how light it looks to the eye).
const lum = (d, o) => 0.2126 * d[o] + 0.7152 * d[o + 1] + 0.0722 * d[o + 2];

// The brightness that best splits the picture into dark and light (Otsu's method).
function autoThreshold(img) {
  const hist = new Array(256).fill(0);
  let n = 0;
  for (let o = 0; o < img.data.length; o += 4) {
    if (img.data[o + 3] < 128) continue;
    hist[Math.round(lum(img.data, o))]++; n++;
  }
  if (!n) return 128;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, bestT = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = n - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; bestT = t; }
  }
  return bestT;
}

// Black and white: the kept side becomes solid black (or white); the rest becomes see-through,
// so only the kept parts are traced. Grayscale: every pixel turns gray.
function prepare(img, mode, threshold, keep) {
  if (mode === 'color') return img;
  const d = new Uint8ClampedArray(img.data);
  for (let o = 0; o < d.length; o += 4) {
    const v = lum(d, o);
    if (mode === 'gray') { d[o] = d[o + 1] = d[o + 2] = Math.round(v); continue; }
    const dark = d[o + 3] >= 128 && v < threshold;
    const kept = keep === 'dark' ? dark : d[o + 3] >= 128 && !dark;
    const c = keep === 'dark' ? 0 : 255;
    d[o] = d[o + 1] = d[o + 2] = c;
    d[o + 3] = kept ? 255 : 0;
  }
  return { data: d, width: img.width, height: img.height };
}

export async function imageImportDialog(blob, fileName) {
  const { img, url } = await loadImage(blob);
  const W = img.naturalWidth, H = img.naturalHeight;
  const startWidth = Math.round(Math.min(100, 100 * fitScale(100, (100 * H) / W)));

  const { body, note, ok, result, dlg } = openDialog(`Import ${fileName}`, true);
  const canvas = el('canvas', { className: 'imp-preview', width: 480, height: 480 });
  const viewSel = select('Show', [['traced', 'Traced shapes'], ['original', 'Original picture']], 'traced');
  const palette = el('div', { className: 'imp-palette' });
  const preview = zoomablePreview(canvas, paint);
  const draw = preview.draw;
  const left = el('div', { className: 'imp-left' }, canvas, preview.bar, viewSel.wrap, palette);

  const width = numInput('Width', startWidth, { min: 1, max: 2000, step: 1, title: 'Print width; the height follows the picture' });
  const heightOut = el('p', { className: 'hint small' });
  const startThreshold = autoThreshold(pixels(img, 600).img);
  const tmode = select('Mode', [['color', 'Color'], ['bw', 'Black and white'], ['gray', 'Grayscale']], 'color',
    'Color: trace the picture\'s colors. Black and white: one color, split by brightness. Grayscale: shades of gray.');
  const threshold = numInput('Threshold', Math.round((startThreshold / 255) * 100), { min: 1, max: 99, step: 1, unit: '%', title: 'Pixels darker than this count as dark. The starting value is worked out from the picture.' });
  const keep = select('Keep', [['dark', 'Dark parts'], ['light', 'Light parts']], 'dark', 'Which side becomes shapes; the other side is left empty');
  const circles = select('Perfect circles', Object.entries(CIRCLE_LEVELS).map(([id, l]) => [id, l.label]), 'near',
    'Outlines and holes this close to a circle become perfect circles');
  const pmode = select('Shapes', [['color', 'One per color'], ['piece', 'One per separate piece']], 'color', MODE_TITLE);
  const colors = select('Colors', [['0', 'Auto'], ...Array.from({ length: 15 }, (_, i) => [String(i + 2), String(i + 2)])], '0', 'How many colors to trace');
  const groupIt = check('Group the result', false, 'Off: every traced shape comes in on its own, ready to sort onto your layers. On: the whole trace is one group (and pieces of one color are grouped too).');
  const dropBg = check('Remove background color', false, 'Leave out the color touching the picture\'s edges most');
  const cleanBlur = check('Clean blurred color edges', true, 'Stop soft edges from turning into thin extra color bands');
  const backplate = check('Add a backplate', false, 'A solid plate under the whole design, with a border');
  const bpBorder = numInput('Border', 2, { min: 0, max: 100, step: 0.5 });
  const curveTol = numInput('Curve tolerance', 0.2, { min: 0.01, max: 5, step: 0.05, title: 'How far a smooth curve may stray from the pixel outline' });
  const speck = numInput('Tiny specks under', 0.2, { min: 0, max: 100, step: 0.05, unit: 'mm²', title: 'Islands smaller than this merge into the color around them' });
  const straighten = check('Straighten near-straight edges', true);
  const snapEdges = check('Snap to color edges', true, 'Move outlines onto the real color edges in the picture');
  const quality = select('Detail', [['1200', 'Fast (1200 px)'], ['2000', 'High (2000 px)'], ['3000', 'Max (3000 px)']], '2000');
  const thick = numInput('Thickness', DEFAULT_BASE_THICKNESS, { min: 0.05, max: 500, title: 'Height of each color in 3D' });
  const raise = numInput('Raise each color', 0, { min: 0, max: 100, title: '0 makes a flat piece; more makes each color stand higher than the one below it' });
  const bpThick = numInput('Backplate thickness', 2, { min: 0.05, max: 500 });
  const status = el('p', { className: 'hint small imp-status' });
  const right = el('div', { className: 'imp-right' },
    width.wrap, heightOut, tmode.wrap, threshold.wrap, keep.wrap, colors.wrap, pmode.wrap, groupIt.wrap, dropBg.wrap, cleanBlur.wrap, backplate.wrap, bpBorder.wrap,
    el('h4', { textContent: 'Outlines' }), curveTol.wrap, speck.wrap, straighten.wrap, circles.wrap, snapEdges.wrap, quality.wrap,
    el('h4', { textContent: '3D' }), thick.wrap, raise.wrap, bpThick.wrap, status);
  body.append(el('div', { className: 'imp-grid' }, left, right));
  const showNote = () => {
    note.textContent = pmode.input.value === 'piece'
      ? 'Each separate island of color becomes its own shape, grouped by color. Colors overlap slightly under the color above, so no gaps show.'
      : 'Each color becomes one shape. Colors are stacked so they overlap slightly under the color above, so no gaps show between colors.';
  };
  pmode.input.addEventListener('change', showNote);
  showNote();

  let traced = null, busy = false, timer = 0;
  const showRows = () => {
    const m = tmode.input.value;
    threshold.wrap.hidden = keep.wrap.hidden = m !== 'bw';
    colors.wrap.hidden = m === 'bw';
    colors.wrap.querySelector('span').textContent = m === 'gray' ? 'Gray levels' : 'Colors';
    dropBg.wrap.hidden = cleanBlur.wrap.hidden = m === 'bw';
    bpBorder.wrap.hidden = !backplate.input.checked;
    bpThick.wrap.hidden = !backplate.input.checked;
    heightOut.textContent = `Height ${((width.read(100) * H) / W).toFixed(1)} mm`;
  };

  function paint(g, view, zoom) {
    const s = Math.min(canvas.width / W, canvas.height / H) * 0.96;
    const ox = (canvas.width - W * s) / 2, oy = (canvas.height - H * s) / 2;
    if (viewSel.input.value === 'original' || !traced) {
      view();
      // Zoomed far in, show the real pixels rather than a blur.
      g.imageSmoothingEnabled = zoom * s < 3;
      g.drawImage(img, ox, oy, W * s, H * s);
      return;
    }
    const [ex0, ey0, ex1, ey1] = traced.extent;
    const s2 = Math.min(canvas.width / (ex1 - ex0), canvas.height / (ey1 - ey0)) * 0.96;
    // A light backdrop so dark (and black-and-white) results stay visible.
    g.fillStyle = '#e4e6ea';
    g.fillRect(0, 0, canvas.width, canvas.height);
    view();
    g.save();
    g.translate((canvas.width - (ex1 - ex0) * s2) / 2 - ex0 * s2, (canvas.height - (ey1 - ey0) * s2) / 2 - ey0 * s2);
    g.scale(s2, s2);
    for (const l of traced.layers) {
      g.fillStyle = l.color;
      g.fill(new Path2D(l.d), 'evenodd');
    }
    g.restore();
  }

  function showPalette() {
    palette.replaceChildren(...(traced?.layers || []).map((l, i) => el('span', {
      className: 'imp-swatch', title: l.backplate ? 'Backplate' : `Color ${i + 1}: ${l.color}`, style: `background:${l.color}`,
    })));
  }

  function opts() {
    const widthMm = width.read(100);
    const bw = tmode.input.value === 'bw';
    return {
      colors: bw ? 1 : +colors.input.value,
      palette: bw ? [inkColor(keep.input.value)] : null,
      circleTol: CIRCLE_LEVELS[circles.input.value].engine, smooth: 0.5, corners: 0.5, pointy: 0.5, circleTol: 0.35,
      dropBackground: !bw && dropBg.input.checked, mode: 'stack', autoCorners: true,
      widthMm, curveTolMm: curveTol.read(0.2), speckMm2: speck.read(0.2), straighten: straighten.input.checked,
      snapEdges: snapEdges.input.checked, cleanBlur: !bw && cleanBlur.input.checked, pieces: false,
      backplate: backplate.input.checked, backplateBorderMm: bpBorder.read(2), backplateColor: '#1b1b1d',
    };
  }

  async function run() {
    const t = pixels(img, +quality.input.value);
    t.img = prepare(t.img, tmode.input.value, (threshold.read(50) / 100) * 255, keep.input.value);
    const o = opts();
    o.scaleBack = t.scaleBack;
    o.mmPerPx = o.widthMm / t.img.width;
    busy = true;
    ok.disabled = true;
    status.textContent = 'Analyzing colors…';
    try {
      const r = await traceImage(t.img, o, (m) => { status.textContent = m; });
      if (r.stale) return;
      traced = { ...r, widthMm: o.widthMm };
      status.textContent = `${r.layers.length} layer(s) · ${r.stats.curves} curves, ${r.stats.corners} corners · ${(r.stats.ms / 1000).toFixed(1)} s`;
      showPalette();
      draw();
      busy = false;
      ok.disabled = false;
    } catch (err) {
      log.error(err);
      status.textContent = `Tracing failed: ${err.message}`;
      busy = false;
    }
  }
  const schedule = () => { clearTimeout(timer); ok.disabled = true; timer = setTimeout(run, 300); };
  for (const c of [width, tmode, threshold, keep, circles, colors, dropBg, cleanBlur, backplate, bpBorder, curveTol, speck, straighten, snapEdges, quality]) {
    c.input.addEventListener(c.input.type === 'checkbox' || c.input.tagName === 'SELECT' ? 'change' : 'input', () => { showRows(); schedule(); });
  }
  viewSel.input.addEventListener('change', draw);
  showRows();
  draw();
  run();

  ok.addEventListener('click', () => {
    if (!traced || busy) return;
    const out = tracedShapes(traced, {
      W, thickness: thick.read(2), raise: raise.read(0), bpThickness: bpThick.read(2), perPiece: pmode.input.value === 'piece',
      circleTol: CIRCLE_LEVELS[circles.input.value].tol,
    });
    out.grouped = groupIt.input.checked;
    if (!out.grouped) {
      for (const s of out.shapes) s.groupId = null;
      out.groups = {};
    }
    dlg.finish(out);
  });
  const shapes = await result;
  URL.revokeObjectURL(url);
  return shapes;
}

// Traced layers (image pixels, Y down) -> region shapes in mm, centred on the plate, bottom first.
// Returns { shapes, groups }. In the tracer's stack mode each color also reaches under the colors
// above it (so no gaps show); with perPiece, only the part you can see is split into pieces, and
// each piece keeps that hidden overlap just along its own edges.
const UNDERLAP = 0.4; // mm
const MIN_PIECE = 0.05; // mm²
function tracedShapes(traced, { W, thickness, raise, bpThickness, perPiece, circleTol }) {
  const k = traced.widthMm / W;
  const [ex0, ey0, ex1, ey1] = traced.extent;
  const cx = (ex0 + ex1) / 2, cy = (ey0 + ey1) / 2;
  const transform = [k, 0, 0, -k, -cx * k, cy * k];
  const hasPlate = traced.layers.some((l) => l.backplate);
  const layers = [];
  for (const l of traced.layers) {
    let pieces = piecesFromRings(parsePathData(l.d, { transform, tolerance: 0.01 }).rings, 'evenodd');
    if (circleTol > 0 && !l.backplate) pieces = roundNearCircles(pieces, circleTol).pieces;
    if (pieces.length) layers.push({ l, pieces, colorId: importColor(l.color) });
  }
  const shapes = [];
  const groups = {};
  let level = 0;
  layers.forEach(({ l, pieces, colorId }, i) => {
    if (l.backplate) {
      shapes.push(regionShape(pieces, { name: 'Backplate', colorId, z: 0, thickness: bpThickness }));
      return;
    }
    const z = (hasPlate ? bpThickness : 0) + level * raise;
    level++;
    const name = findColor(colorId)?.name || l.color;
    if (!perPiece) {
      shapes.push(regionShape(pieces, { name, colorId, z, thickness }));
      return;
    }
    const above = mergePieces(...layers.slice(i + 1).map((x) => x.pieces));
    // Slivers where colors meet are too small to print as their own piece.
    const visible = readingOrder(subtractPieces(pieces, above).filter((v) => piecesArea([v]) >= MIN_PIECE));
    const parts = visible.map((v) => intersectPieces(pieces, growPieces([v], UNDERLAP))).filter((p) => p.length);
    shapes.push(...pieceGroup(parts, { name, colorId, z, thickness }, groups));
  });
  return { shapes: shapes.filter(Boolean), groups };
}

export const IMAGE_TYPES = /\.(png|jpe?g|webp|bmp|gif)$/i;
