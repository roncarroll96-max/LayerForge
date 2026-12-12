// Near-circles to perfect circles. An outline (or hole) whose points all lie close to one circle
// is replaced by that circle, drawn finely enough to be within 5 µm of the true curve.
// Works in world or local mm on plain rings ([[x, y], …]).

// Least-squares circle through points (Kåsa fit). Returns { cx, cy, r, maxDev } or null.
export function fitCircle(pts) {
  const n = pts.length;
  if (n < 3) return null;
  let mx = 0, my = 0;
  for (const [x, y] of pts) { mx += x; my += y; }
  mx /= n; my /= n;
  let suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const [x, y] of pts) {
    const u = x - mx, v = y - my;
    suu += u * u; svv += v * v; suv += u * v;
    suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u;
  }
  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1e-12) return null;
  const bu = (suuu + suvv) / 2, bv = (svvv + svuu) / 2;
  const uc = (bu * svv - bv * suv) / det, vc = (bv * suu - bu * suv) / det;
  const cx = uc + mx, cy = vc + my;
  const r = Math.sqrt(uc * uc + vc * vc + (suu + svv) / n);
  let maxDev = 0;
  for (const [x, y] of pts) maxDev = Math.max(maxDev, Math.abs(Math.hypot(x - cx, y - cy) - r));
  return { cx, cy, r, maxDev };
}

// Points spread evenly along a ring (so long straight edges count as much as busy curves).
function resample(ring, count = 96) {
  const segs = [];
  let total = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    segs.push([a, b, l]);
    total += l;
  }
  if (!total) return ring;
  const out = [];
  let i = 0, acc = 0;
  for (let k = 0; k < count; k++) {
    const d = (k / count) * total;
    while (i < segs.length - 1 && acc + segs[i][2] < d) { acc += segs[i][2]; i++; }
    const [a, b, l] = segs[i];
    const t = l ? (d - acc) / l : 0;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

// Best circle for a ring, fitted to evenly spread points.
export const bestCircle = (ring) => fitCircle(resample(ring));

const signedArea = (ring) => {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
};

// A circle as a ring, turning the same way as `like` (counter-clockwise when like > 0).
export function circleRing(cx, cy, r, like = 1) {
  const n = Math.max(48, Math.min(1440, Math.ceil(Math.PI / Math.acos(Math.max(-1, 1 - 0.005 / r)))));
  const out = [];
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2 * (like < 0 ? -1 : 1);
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return out;
}

// The circle a ring is close to, or null. tol: largest allowed wobble as a share of the radius.
export function nearCircle(ring, tol) {
  if (ring.length < 8) return null;
  const fc = fitCircle(resample(ring));
  if (!fc || fc.r < 0.25) return null;
  const area = Math.abs(signedArea(ring));
  if (Math.abs(area / (Math.PI * fc.r * fc.r) - 1) > tol * 2.2) return null;
  if (fc.maxDev > tol * fc.r + 0.02) return null;
  return fc;
}

// Replaces every outline and hole that is nearly a circle. Returns { pieces, count }.
export function roundNearCircles(pieces, tol) {
  let count = 0;
  const fix = (ring) => {
    const fc = nearCircle(ring, tol);
    if (!fc) return ring;
    count++;
    return circleRing(fc.cx, fc.cy, fc.r, signedArea(ring));
  };
  const out = pieces.map((pc) => ({ outer: fix(pc.outer), holes: pc.holes.map(fix) }));
  return { pieces: out, count };
}

// How much wobble each "Perfect circles" setting accepts (share of the radius), and the matching
// setting for the tracing engine's own circle detection.
export const CIRCLE_LEVELS = {
  off: { label: 'Off', tol: 0, engine: 0 },
  exact: { label: 'Only near-exact circles', tol: 0.015, engine: 0.35 },
  near: { label: 'Slightly off circles too', tol: 0.04, engine: 0.8 },
  loose: { label: 'Anything roughly round', tol: 0.08, engine: 1.2 },
};
