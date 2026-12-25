// 2D design view: camera (zoom/pan), rulers, grid, shapes, and pointer routing to the active tool.
import { appState, subscribe, is2dMode } from '../core/appState.js';
import { localPieces, localRings, localOutline, outlineToken, shapesBBox, DEG, isClosed, hasPieces, isFilled, hasLine, lineColorId, isCutter, sweepOf, sweepData, revolveOf, toWorld, faceTextOf, tiltData } from '../core/geometry.js';
import { colorHex } from '../core/colors.js';
import { isShown } from '../core/layers.js';
import { createTools } from './tools2d.js';
import { createLogger } from '../core/log.js';

const log = createLogger('view2d');
const RULER = 20; // px

export function createCanvas2D(canvas, { onCursor, onHint } = {}) {
  const ctx = canvas.getContext('2d');
  const cam = { scale: 2, ox: 0, oy: 0, fitted: false };
  let size = { w: 0, h: 0 };
  let renderQueued = false;
  let spaceHeld = false;
  let pan = null;

  const view = {
    toScreen: ([x, y]) => [x * cam.scale + cam.ox, -y * cam.scale + cam.oy],
    toWorld: ([sx, sy]) => [(sx - cam.ox) / cam.scale, -(sy - cam.oy) / cam.scale],
    get scale() { return cam.scale; },
    // Snapping is on while Alt is held (or, with "Snap to grid" turned on, unless Alt is held).
    snapping: (e) => appState.snap.enabled !== !!e?.altKey,
    snapPoint(pt, e) {
      if (!view.snapping(e)) return pt;
      const st = appState.snap.step;
      return [Math.round(pt[0] / st) * st, Math.round(pt[1] / st) * st];
    },
    snapDelta(d, e) {
      if (!view.snapping(e)) return d;
      const st = appState.snap.step;
      return Math.round(d / st) * st;
    },
    requestRender,
    setCursor: (c) => { canvas.style.cursor = c; },
    setHint: (t) => onHint?.(t),
  };

  const tools = createTools(view);

  // ---------- camera ----------
  function fitPlate() {
    const aw = size.w - RULER, ah = size.h - RULER;
    if (aw <= 0 || ah <= 0) return;
    cam.scale = Math.max(0.3, Math.min((aw - 60) / appState.plate.width, (ah - 60) / appState.plate.depth));
    cam.ox = RULER + aw / 2;
    cam.oy = RULER + ah / 2;
    cam.fitted = true;
    requestRender();
  }

  // Zoom and pan so a box of the design (world mm) fills the view, with a margin in pixels.
  function fitBox(b, margin = 90) {
    const aw = size.w - RULER, ah = size.h - RULER;
    if (!b || aw <= 0 || ah <= 0) return;
    const w = Math.max(b.maxX - b.minX, 1), h = Math.max(b.maxY - b.minY, 1);
    cam.scale = Math.max(0.3, Math.min(300, (aw - margin * 2) / w, (ah - margin * 2) / h));
    cam.ox = RULER + aw / 2 - ((b.minX + b.maxX) / 2) * cam.scale;
    cam.oy = RULER + ah / 2 + ((b.minY + b.maxY) / 2) * cam.scale;
    cam.fitted = false;
    requestRender();
  }

  function zoomAt(sx, sy, factor) {
    const [wx, wy] = view.toWorld([sx, sy]);
    cam.scale = Math.max(0.3, Math.min(300, cam.scale * factor));
    cam.ox = sx - wx * cam.scale;
    cam.oy = sy + wy * cam.scale;
    requestRender();
  }

  new ResizeObserver(() => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    if (size.w && cam.fitted) { cam.ox += (w - size.w) / 2; cam.oy += (h - size.h) / 2; }
    size = { w, h };
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    if (!cam.fitted) fitPlate();
    requestRender();
  }).observe(canvas);

  // ---------- input ----------
  const local = (e) => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };

  canvas.addEventListener('pointerdown', (e) => {
    canvas.focus();
    try { canvas.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    const s = local(e);
    if (e.button === 1 || (e.button === 0 && spaceHeld)) {
      pan = { sx: s[0], sy: s[1], ox: cam.ox, oy: cam.oy };
      view.setCursor('grabbing');
      e.preventDefault();
      return;
    }
    if (e.button !== 0) return;
    tools.down({ e, screen: s, world: view.toWorld(s) });
  });

  canvas.addEventListener('pointermove', (e) => {
    const s = local(e);
    const w = view.toWorld(s);
    onCursor?.(w);
    if (pan) {
      cam.ox = pan.ox + (s[0] - pan.sx);
      cam.oy = pan.oy + (s[1] - pan.sy);
      requestRender();
      return;
    }
    tools.move({ e, screen: s, world: w });
  });

  canvas.addEventListener('pointerup', (e) => {
    if (pan) { pan = null; view.setCursor(spaceHeld ? 'grab' : 'default'); return; }
    const s = local(e);
    tools.up({ e, screen: s, world: view.toWorld(s) });
  });

  canvas.addEventListener('dblclick', (e) => {
    const s = local(e);
    tools.dblclick({ e, screen: s, world: view.toWorld(s) });
  });

  canvas.addEventListener('pointerleave', () => { onCursor?.(null); tools.leave?.(); });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const [sx, sy] = local(e);
    zoomAt(sx, sy, Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });

  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const s = local(e);
    tools.contextmenu?.({ e, screen: s, world: view.toWorld(s) });
  });

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && is2dMode() && !isTyping(e)) {
      if (!spaceHeld) { spaceHeld = true; view.setCursor('grab'); }
      e.preventDefault();
    }
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') { spaceHeld = false; if (!pan) view.setCursor('default'); }
  });

  subscribe((state, patch) => {
    if ('docVersion' in patch || 'selection' in patch || 'colorsVersion' in patch || 'tool' in patch
      || 'alignTo' in patch || 'keyId' in patch || 'booleanPreview' in patch || 'soloLayerId' in patch || 'dimOtherLayers' in patch) requestRender();
    if ('plate' in patch) fitPlate();
    if ('mode' in patch && is2dMode(state.mode)) requestRender();
  });

  // ---------- drawing ----------
  function requestRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => { renderQueued = false; draw(); });
  }

  function draw() {
    if (!size.w) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#15171c';
    ctx.fillRect(0, 0, size.w, size.h);

    drawPlate();
    drawShapes();
    tools.drawOverlay(ctx);
    drawRulers();
    if (appState.doc.faceDown) drawBadge('FACE-DOWN: 3D and export are flipped and mirrored');
  }

  function drawPlate() {
    const { width: pw, depth: pd } = appState.plate;
    const [x0, y0] = view.toScreen([-pw / 2, pd / 2]);
    ctx.fillStyle = '#24282f';
    ctx.fillRect(x0, y0, pw * cam.scale, pd * cam.scale);

    const minor = cam.scale >= 8 ? 1 : cam.scale >= 1.6 ? 5 : 10;
    const major = minor === 1 ? 10 : 50;
    for (const [step, color] of [[minor, '#2d323b'], [major, '#454c5a']]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let mm = -pw / 2; mm <= pw / 2 + 1e-6; mm += step) {
        if (step === minor && Math.abs(mm % major) < 1e-6) continue;
        const [sx] = view.toScreen([mm, 0]);
        ctx.moveTo(Math.round(sx) + 0.5, y0); ctx.lineTo(Math.round(sx) + 0.5, y0 + pd * cam.scale);
      }
      for (let mm = -pd / 2; mm <= pd / 2 + 1e-6; mm += step) {
        if (step === minor && Math.abs(mm % major) < 1e-6) continue;
        const [, sy] = view.toScreen([0, mm]);
        ctx.moveTo(x0, Math.round(sy) + 0.5); ctx.lineTo(x0 + pw * cam.scale, Math.round(sy) + 0.5);
      }
      ctx.stroke();
    }

    const [cx, cy] = view.toScreen([0, 0]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ef5b5b';
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + 24, cy); ctx.stroke();
    ctx.strokeStyle = '#4cc38a';
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx, cy - 24); ctx.stroke();
    ctx.lineWidth = 1;
  }

  // ---------- outlines as canvas paths ----------
  // Each shape's outline is kept as a path in its own mm and only moved into place per frame, so
  // panning, zooming and dragging don't go through its points again.
  function addRings(path, rings, close) {
    for (const ring of rings) {
      ring.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
      if (close) path.closePath();
    }
    return path;
  }

  // From a shape's own mm (or, without one, design mm) to the screen.
  function toScreenMatrix(shape) {
    const k = cam.scale;
    if (!shape) return new DOMMatrix([k, 0, 0, -k, cam.ox, cam.oy]);
    const a = (shape.rotation || 0) * DEG, c = Math.cos(a) * k, n = Math.sin(a) * k;
    return new DOMMatrix([c, -n, -n, -c, shape.x * k + cam.ox, -shape.y * k + cam.oy]);
  }
  function onScreen(path, shape) {
    const p = new Path2D();
    p.addPath(path, toScreenMatrix(shape));
    return p;
  }

  // The outline: one sub-path per ring.
  function outlinePath(shape) {
    const kept = outlineToken(shape);
    kept.canvasPath ??= addRings(new Path2D(), hasPieces(shape) ? localRings(shape) : [localOutline(shape)], isClosed(shape));
    return onScreen(kept.canvasPath, shape);
  }

  // Fill a closed shape piece by piece (pieces of a combined shape may overlap without cancelling
  // out), with the even-odd rule so holes stay open.
  function fillPieces(shape, outline) {
    const kept = outlineToken(shape);
    kept.canvasPieces ??= localPieces(shape).map((pc) => addRings(new Path2D(), [pc.outer, ...pc.holes], true));
    if (kept.canvasPieces.length === 1) { ctx.fill(outline, 'evenodd'); return; }
    for (const p of kept.canvasPieces) ctx.fill(onScreen(p, shape), 'evenodd');
  }

  // Is any of the shape in view? (margin: px, for outlines drawn around it)
  function inView(shape, margin = 4) {
    const b = shapesBBox([shape]);
    if (!b) return false;
    const [x0, y0] = view.toScreen([b.minX, b.maxY]), [x1, y1] = view.toScreen([b.maxX, b.minY]);
    // A sharp corner of a thick line can reach further than half its width.
    const pad = margin + 4 * cam.scale * Math.max(shape.stroke?.width || 0, isClosed(shape) ? 0 : shape.params.strokeWidth || 1);
    return x1 + pad >= 0 && x0 - pad <= size.w && y1 + pad >= 0 && y0 - pad <= size.h;
  }

  // A closed shape with its own fill and line settings. The line is drawn with the canvas: an
  // inside line is a double-width line clipped to the area, an outside one clipped to everything
  // but the area. A guide (no fill, no line) shows as a thin dashed outline.
  function drawStyled(shape, hex) {
    const area = outlinePath(shape);
    if (isFilled(shape)) {
      ctx.fillStyle = hex;
      fillPieces(shape, area);
    }
    if (!hasLine(shape)) {
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = hex;
      ctx.lineWidth = 1.25;
      ctx.stroke(area);
      ctx.setLineDash([]);
      return;
    }
    const { width, align = 'center', join = 'sharp' } = shape.stroke;
    ctx.save();
    if (align !== 'center') {
      const clip = new Path2D(area);
      if (align === 'outside') clip.rect(-1e5, -1e5, 2e5, 2e5); // everything but the area
      ctx.clip(clip, 'evenodd');
    }
    ctx.strokeStyle = colorHex(lineColorId(shape));
    ctx.lineWidth = Math.max(1, width * cam.scale * (align === 'center' ? 1 : 2));
    ctx.lineJoin = join === 'round' ? 'round' : 'miter';
    ctx.miterLimit = 4;
    ctx.stroke(area);
    ctx.restore();
  }

  // Cutters print nothing: a red dashed outline over a light hatch.
  function drawCutter(shape) {
    const area = outlinePath(shape);
    ctx.save();
    ctx.clip(area, 'evenodd');
    ctx.strokeStyle = 'rgba(239, 91, 91, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let k = -size.h; k < size.w; k += 8) { ctx.moveTo(k, size.h); ctx.lineTo(k + size.h, 0); }
    ctx.stroke();
    ctx.restore();
    ctx.setLineDash([5, 3]);
    ctx.strokeStyle = '#ef5b5b';
    ctx.lineWidth = 1.5;
    ctx.stroke(area);
    ctx.setLineDash([]);
  }

  // A tilted shape: where it stands seen from above (filled, light), and its outline as drawn
  // (dashed), which is what the handles and the node tool change.
  function drawTilted(shape, hex) {
    const td = tiltData(shape);
    ctx.beginPath();
    td.rings[0].map(view.toScreen).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.save();
    ctx.globalAlpha *= isCutter(shape) ? 0.15 : 0.45;
    ctx.fillStyle = isCutter(shape) ? '#ef5b5b' : hex;
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = isCutter(shape) ? '#ef5b5b' : hex;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
    ctx.lineWidth = 1;
    ctx.stroke(outlinePath(shape));
    ctx.setLineDash([]);
    const b = td.rings[0].map(view.toScreen);
    const top = b.reduce((p, q) => (q[1] < p[1] ? q : p));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
    ctx.font = '600 11px Segoe UI, sans-serif';
    ctx.fillText(faceTextOf(shape) ? 'on a face' : `tilted ${Math.round(shape.tilt.x || 0)}°, ${Math.round(shape.tilt.y || 0)}°`, top[0] + 4, top[1] - 4);
  }

  // A swept shape seen from above: the bar's band along its outline, the path dashed inside it.
  function drawSweep(shape, hex) {
    const sd = sweepData(shape);
    ctx.lineJoin = 'round';
    ctx.lineCap = sd.profile === 'square' ? 'butt' : 'round';
    ctx.strokeStyle = hex;
    ctx.lineWidth = Math.max(1, sd.width * cam.scale);
    const path = outlinePath(shape);
    ctx.stroke(path);
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.lineWidth = 1;
    ctx.stroke(path);
    ctx.setLineDash([]);
  }

  // A revolved shape is drawn as its profile; its axis shows as a dashed line with a turn mark.
  function drawRevolveAxis(shape) {
    const rv = revolveOf(shape);
    const w = shape.width, h = shape.height;
    const ax = rv.axis === 'left' ? -w / 2 : rv.axis === 'right' ? w / 2 : 0;
    const [x0, y0] = view.toScreen(toWorld(shape, [ax, -h / 2 - 4]));
    const [x1, y1] = view.toScreen(toWorld(shape, [ax, h / 2 + 4]));
    ctx.setLineDash([7, 4]);
    ctx.strokeStyle = '#2ec4b6';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#2ec4b6';
    ctx.font = '600 12px Segoe UI, sans-serif';
    ctx.fillText(`↻ ${rv.angle && rv.angle < 360 ? `${rv.angle}°` : ''}`, x1 + 4, y1 + 4);
  }

  function drawShapes() {
    const sel = new Set(appState.selection);
    const preview = appState.booleanPreview; // Boolean Assistant: the shapes it would replace fade
    const replaced = new Set(preview?.ids || []);
    const dim = appState.dimOtherLayers ? appState.doc.activeLayerId : null; // fade other layers
    const revolved = [];
    for (const shape of appState.doc.shapes) {
      if (!isShown(shape)) continue;
      ctx.globalAlpha = replaced.has(shape.id) ? 0.22 : dim && shape.layerId !== dim ? 0.25 : 1;
      const hex = colorHex(shape.colorId);
      if (tiltData(shape)) { drawTilted(shape, hex); continue; }
      if (isCutter(shape)) { drawCutter(shape); continue; }
      if (sweepOf(shape)) { drawSweep(shape, hex); continue; }
      if (revolveOf(shape)) revolved.push(shape);
      if (!inView(shape)) continue;
      if (isClosed(shape) && (!isFilled(shape) || hasLine(shape))) { drawStyled(shape, hex); continue; }
      const outline = outlinePath(shape);
      if (isClosed(shape)) {
        ctx.fillStyle = hex;
        if (hasPieces(shape)) fillPieces(shape, outline); else ctx.fill(outline);
        ctx.strokeStyle = 'rgba(0,0,0,0.45)';
        ctx.lineWidth = 1;
      } else {
        ctx.strokeStyle = hex;
        // A filled shape broken open shows as a hairline until it's closed again.
        ctx.lineWidth = shape.params.hairline ? 1.5 : Math.max(1, (shape.params.strokeWidth || 1) * cam.scale);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
      }
      ctx.stroke(outline);
    }
    ctx.globalAlpha = 1;
    for (const shape of revolved) drawRevolveAxis(shape);
    if (preview) drawBooleanPreview(preview);
    // Selected outlines on top so they stay visible under overlapping shapes.
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = '#f08a24';
    ctx.lineWidth = 1.5;
    for (const shape of appState.doc.shapes) {
      if (!sel.has(shape.id) || !isShown(shape) || !inView(shape)) continue;
      ctx.stroke(outlinePath(shape));
    }
    ctx.setLineDash([]);
  }

  // A note in the top-right corner of the view.
  function drawBadge(text) {
    ctx.font = '600 11px Segoe UI, sans-serif';
    const w = ctx.measureText(text).width + 16;
    const x = size.w - w - 10, y = RULER + 8;
    ctx.fillStyle = 'rgba(46, 196, 182, 0.18)';
    ctx.strokeStyle = '#2ec4b6';
    ctx.beginPath();
    ctx.roundRect(x, y, w, 22, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#7fe3d8';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + 8, y + 11);
  }

  // The result the Boolean Assistant would make, in its color with a bright outline.
  function drawBooleanPreview({ pieces, colorId }) {
    const path = onScreen(addRings(new Path2D(), pieces.flatMap((pc) => [pc.outer, ...pc.holes]), true));
    ctx.fillStyle = colorHex(colorId);
    ctx.fill(path, 'evenodd');
    ctx.strokeStyle = '#2ec4b6';
    ctx.lineWidth = 2;
    ctx.stroke(path);
  }

  function niceStep(minPx) {
    for (const s of [1, 2, 5, 10, 20, 50, 100, 200, 500]) if (s * cam.scale >= minPx) return s;
    return 1000;
  }

  function drawRulers() {
    ctx.fillStyle = '#1d2027';
    ctx.fillRect(0, 0, size.w, RULER);
    ctx.fillRect(0, 0, RULER, size.h);
    ctx.strokeStyle = '#323743';
    ctx.beginPath();
    ctx.moveTo(0, RULER + 0.5); ctx.lineTo(size.w, RULER + 0.5);
    ctx.moveTo(RULER + 0.5, 0); ctx.lineTo(RULER + 0.5, size.h);
    ctx.stroke();

    const label = niceStep(55);
    const minor = label / (label % 5 === 0 ? 5 : 2);
    ctx.fillStyle = '#9aa1b0';
    ctx.strokeStyle = '#5b6372';
    ctx.font = '10px Segoe UI, sans-serif';
    ctx.textBaseline = 'top';

    const [wx0] = view.toWorld([RULER, 0]);
    const [wx1] = view.toWorld([size.w, 0]);
    ctx.beginPath();
    for (let mm = Math.floor(wx0 / minor) * minor; mm <= wx1; mm += minor) {
      const [sx] = view.toScreen([mm, 0]);
      if (sx < RULER) continue;
      const isLabel = Math.abs(mm / label - Math.round(mm / label)) < 1e-6;
      ctx.moveTo(Math.round(sx) + 0.5, RULER); ctx.lineTo(Math.round(sx) + 0.5, isLabel ? 6 : 14);
      if (isLabel) ctx.fillText(String(Math.round(mm)), sx + 3, 2);
    }
    const [, wyTop] = view.toWorld([0, RULER]);
    const [, wyBot] = view.toWorld([0, size.h]);
    for (let mm = Math.floor(wyBot / minor) * minor; mm <= wyTop; mm += minor) {
      const [, sy] = view.toScreen([0, mm]);
      if (sy < RULER) continue;
      const isLabel = Math.abs(mm / label - Math.round(mm / label)) < 1e-6;
      ctx.moveTo(RULER, Math.round(sy) + 0.5); ctx.lineTo(isLabel ? 6 : 14, Math.round(sy) + 0.5);
      if (isLabel) {
        ctx.save();
        ctx.translate(2, sy - 3);
        ctx.rotate(-Math.PI / 2);
        ctx.fillText(String(Math.round(mm)), 0, 0);
        ctx.restore();
      }
    }
    ctx.stroke();
    ctx.fillStyle = '#1d2027';
    ctx.fillRect(0, 0, RULER, RULER);
    ctx.fillStyle = '#5b6372';
    ctx.fillText('mm', 2, 5);
  }

  canvas.tabIndex = 0;
  log.info('2D view ready');
  return { fitPlate, fitBox, requestRender, tools, view, zoomBy: (f) => zoomAt(size.w / 2, size.h / 2, f) };
}

export function isTyping(e) {
  const t = e.target;
  // Ticking a box or dragging a slider leaves it focused: shortcuts still work then.
  if (t?.tagName === 'INPUT' && /^(checkbox|range|radio|button)$/.test(t.type)) {
    return t.type === 'range' && /^(Arrow|Page|Home|End)/.test(e.key) || t.type !== 'range' && e.key === ' ';
  }
  return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
}
