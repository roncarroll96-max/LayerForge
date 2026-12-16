// SVG path data ("d" attribute) -> closed rings of points. Curves and arcs are flattened finely
// enough that the outline stays within `tolerance` of the true curve, after `transform`
// (a 2×3 matrix [a, b, c, d, e, f], as in SVG) is applied.
import { createLogger } from '../core/log.js';

const log = createLogger('svgPath');

export const IDENTITY = [1, 0, 0, 1, 0, 0];

export function multiply(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

export const apply = (m, [x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

// How much the matrix stretches lengths at most (used to pick curve detail).
export function maxScale(m) {
  return Math.max(Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3])) || 1;
}

function tokenize(d) {
  const out = [];
  const re = /([MmLlHhVvCcSsQqTtAaZz])|([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/g;
  let m;
  while ((m = re.exec(d))) out.push(m[1] ? m[1] : parseFloat(m[2]));
  return out;
}

// Arc flags may be written without separators ("a1 1 0 011 1"), so read them digit by digit.
function readFlag(tokens, i) {
  const t = tokens[i];
  if (t === 0 || t === 1) return [t, i + 1];
  return [Number(t) ? 1 : 0, i + 1];
}

// Returns rings (arrays of [x, y], already transformed). Open subpaths are returned closed too,
// because SVG fills them as if closed; `openFlags[i]` says whether ring i was left open.
// With `segments`, a subpath of only 2 points (one straight segment) is kept as an open
// ring too, for stroking; without it such subpaths are dropped (they enclose no area).
export function parsePathData(d, { transform = IDENTITY, tolerance = 0.02, segments = false } = {}) {
  const tokens = tokenize(d || '');
  const rings = [];
  const openFlags = [];
  const scale = maxScale(transform);
  let ring = null;
  let closedRing = false;
  let cx = 0, cy = 0, sx = 0, sy = 0;   // current point, subpath start
  let lastCtrl = null, lastCmd = '';
  let i = 0;
  let cmd = '';

  const emit = (x, y) => ring.push(apply(transform, [x, y]));
  const finishRing = () => {
    if (ring && ring.length >= 2) { rings.push(ring); openFlags.push(!closedRing); }
    ring = null;
    closedRing = false;
  };
  const steps = (len) => Math.min(256, Math.max(2, Math.ceil(Math.sqrt((len * scale) / (tolerance * 8)) * 2)));
  const num = () => {
    const v = tokens[i++];
    if (typeof v !== 'number') throw new Error('bad number');
    return v;
  };

  const cubic = (x1, y1, x2, y2, x, y) => {
    const len = Math.hypot(x1 - cx, y1 - cy) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(x - x2, y - y2);
    const n = steps(len);
    for (let k = 1; k <= n; k++) {
      const t = k / n, u = 1 - t;
      emit(u * u * u * cx + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x,
        u * u * u * cy + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y);
    }
    lastCtrl = [x2, y2];
    cx = x; cy = y;
  };
  const quad = (x1, y1, x, y) => {
    const len = Math.hypot(x1 - cx, y1 - cy) + Math.hypot(x - x1, y - y1);
    const n = steps(len);
    for (let k = 1; k <= n; k++) {
      const t = k / n, u = 1 - t;
      emit(u * u * cx + 2 * u * t * x1 + t * t * x, u * u * cy + 2 * u * t * y1 + t * t * y);
    }
    lastCtrl = [x1, y1];
    cx = x; cy = y;
  };
  const arc = (rx, ry, phiDeg, large, sweep, x, y) => {
    if (rx === 0 || ry === 0 || (x === cx && y === cy)) { emit(x, y); cx = x; cy = y; return; }
    rx = Math.abs(rx); ry = Math.abs(ry);
    const phi = (phiDeg * Math.PI) / 180, cos = Math.cos(phi), sin = Math.sin(phi);
    const dx = (cx - x) / 2, dy = (cy - y) / 2;
    const x1p = cos * dx + sin * dy, y1p = -sin * dx + cos * dy;
    const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
    const sign = large === sweep ? -1 : 1;
    const num2 = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
    const co = sign * Math.sqrt(Math.max(0, num2 / (rx * rx * y1p * y1p + ry * ry * x1p * x1p)));
    const cxp = (co * rx * y1p) / ry, cyp = (-co * ry * x1p) / rx;
    const ccx = cos * cxp - sin * cyp + (cx + x) / 2, ccy = sin * cxp + cos * cyp + (cy + y) / 2;
    const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
    let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
    if (!sweep && dt > 0) dt -= 2 * Math.PI;
    if (sweep && dt < 0) dt += 2 * Math.PI;
    const n = Math.min(512, Math.max(4, Math.ceil((Math.abs(dt) / (Math.PI * 2)) * steps(2 * Math.PI * Math.max(rx, ry)) * 2)));
    for (let k = 1; k <= n; k++) {
      const t = t1 + (dt * k) / n;
      const ex = rx * Math.cos(t), ey = ry * Math.sin(t);
      emit(k === n ? x : cos * ex - sin * ey + ccx, k === n ? y : sin * ex + cos * ey + ccy);
    }
    cx = x; cy = y;
  };

  try {
    while (i < tokens.length) {
      if (typeof tokens[i] === 'string') cmd = tokens[i++];
      else if (!cmd) throw new Error('path data must start with a command');
      // After M, extra coordinate pairs are line-tos.
      const rel = cmd === cmd.toLowerCase();
      const C = cmd.toUpperCase();
      if (C !== 'C' && C !== 'S' && C !== 'Q' && C !== 'T') lastCtrl = null;
      switch (C) {
        case 'M': {
          finishRing();
          let x = num(), y = num();
          if (rel) { x += cx; y += cy; }
          ring = [];
          cx = sx = x; cy = sy = y;
          emit(x, y);
          cmd = rel ? 'l' : 'L';
          break;
        }
        case 'Z':
          closedRing = true;
          cx = sx; cy = sy;
          finishRing();
          // A command after Z without M starts a new subpath at the same point.
          ring = [];
          emit(cx, cy);
          break;
        case 'L': {
          let x = num(), y = num();
          if (rel) { x += cx; y += cy; }
          emit(x, y); cx = x; cy = y;
          break;
        }
        case 'H': {
          let x = num();
          if (rel) x += cx;
          emit(x, cy); cx = x;
          break;
        }
        case 'V': {
          let y = num();
          if (rel) y += cy;
          emit(cx, y); cy = y;
          break;
        }
        case 'C': {
          let [x1, y1, x2, y2, x, y] = [num(), num(), num(), num(), num(), num()];
          if (rel) { x1 += cx; y1 += cy; x2 += cx; y2 += cy; x += cx; y += cy; }
          cubic(x1, y1, x2, y2, x, y);
          break;
        }
        case 'S': {
          let [x2, y2, x, y] = [num(), num(), num(), num()];
          if (rel) { x2 += cx; y2 += cy; x += cx; y += cy; }
          const r = lastCtrl && /[CS]/i.test(lastCmd) ? [2 * cx - lastCtrl[0], 2 * cy - lastCtrl[1]] : [cx, cy];
          cubic(r[0], r[1], x2, y2, x, y);
          break;
        }
        case 'Q': {
          let [x1, y1, x, y] = [num(), num(), num(), num()];
          if (rel) { x1 += cx; y1 += cy; x += cx; y += cy; }
          quad(x1, y1, x, y);
          break;
        }
        case 'T': {
          let [x, y] = [num(), num()];
          if (rel) { x += cx; y += cy; }
          const r = lastCtrl && /[QT]/i.test(lastCmd) ? [2 * cx - lastCtrl[0], 2 * cy - lastCtrl[1]] : [cx, cy];
          quad(r[0], r[1], x, y);
          break;
        }
        case 'A': {
          const rx = num(), ry = num(), phi = num();
          let large, sweep;
          [large, i] = readFlag(tokens, i);
          [sweep, i] = readFlag(tokens, i);
          let x = num(), y = num();
          if (rel) { x += cx; y += cy; }
          arc(rx, ry, phi, large, sweep, x, y);
          break;
        }
        default:
          throw new Error(`unknown command ${cmd}`);
      }
      lastCmd = C;
      if (!ring) { ring = []; emit(cx, cy); }
    }
  } catch (err) {
    log.warn(`path data stopped early: ${err.message}`);
  }
  finishRing();
  const keep = rings.map(dedupe).map((r, k) => ({ r, open: openFlags[k] }))
    .filter((x) => x.r.length >= 3 || (segments && x.r.length === 2))
    .map((x) => (x.r.length === 2 ? { r: x.r, open: true } : x));
  return { rings: keep.map((x) => x.r), openFlags: keep.map((x) => x.open) };
}

function dedupe(ring) {
  const out = [];
  for (const p of ring) {
    const last = out[out.length - 1];
    if (!last || Math.abs(p[0] - last[0]) > 1e-7 || Math.abs(p[1] - last[1]) > 1e-7) out.push(p);
  }
  if (out.length > 1) {
    const a = out[0], b = out[out.length - 1];
    if (Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7) out.pop();
  }
  return out;
}
