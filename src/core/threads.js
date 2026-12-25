// Screw threads. shape.thread = { style, pitch, room, lead } on a round upright shape (a plain circle,
// see threadOf) puts a real thread on its side: a circle that prints becomes a bolt's shank, a cutter
// a threaded hole. The shape's width is the thread's nominal size (its outside).
//   style  'metric' (60° like bought screws) or 'jar' (45°, coarse and shallow: caps, lids)
//   pitch  mm from one turn to the next
//   room   cutters only: mm the hole is wider than the thread on every side, so printed parts turn
//   lead   where the thread starts gently: 'both' ends, 'top', 'bottom' or 'none'
// cad/thread.js makes the solid, threadParts.js bolts, nuts and jars.
import { threadOf } from './geometry.js';

const round = (v) => Math.round(v * 1000) / 1000;

// Standard coarse threads: pitch, nut and head width across the flats, nut height, head height.
export const METRIC = {
  M5: [0.8, 8, 4.7, 3.5], M6: [1, 10, 5.2, 4], M8: [1.25, 13, 6.8, 5.3], M10: [1.5, 16, 8.4, 6.4],
  M12: [1.75, 18, 10.8, 7.5], M16: [2, 24, 14.8, 10], M20: [2.5, 30, 18, 12.5], M24: [3, 36, 21.5, 15],
};
export const THREAD_STYLES = { metric: 'Metric (screws, nuts)', jar: 'Jar (coarse, for lids)' };
export const THREAD_LEADS = ['both', 'top', 'bottom', 'none'];
export const nominal = (size) => Number(size.slice(1));

// The profile, as shares of the pitch: how deep, how wide the flat crest is, and the slope of the
// flanks from level (degrees). What is left is the flat at the root.
export const PROFILE = { metric: { depth: 0.5413, crest: 0.125, slope: 30 }, jar: { depth: 0.3, crest: 0.2, slope: 45 } };
const RAD = Math.PI / 180;

// The size of one ridge in mm: { r (outside), root (radius between the ridges), crest (flat width),
// flank (its height), pitch, room }. A cutter's is `room` bigger on every side.
export function threadProfile(s) {
  const { style, pitch, room = 0 } = threadOf(s), p = PROFILE[style];
  const slope = Math.tan(p.slope * RAD), depth = p.depth * pitch, flank = depth * slope;
  const widen = 2 * (1 / Math.cos(p.slope * RAD) - slope); // of the ridge, per mm of room
  const rootFlat = pitch * (1 - p.crest) - 2 * flank;
  const g = s.cut ? Math.min(room, (0.9 * rootFlat) / widen) : 0;
  return { r: s.width / 2 + g, root: s.width / 2 - depth + g, crest: p.crest * pitch + widen * g, flank, pitch, room: g };
}

// Pitches to start from. metric: that of the standard size closest by.
export function usualPitch(style, d) {
  if (style === 'jar') return d < 20 ? 2 : d < 40 ? 3 : 4;
  return Object.entries(METRIC).reduce((best, [size, [p]]) => (Math.abs(nominal(size) - d) < Math.abs(best[0] - d) ? [nominal(size), p] : best), [5, 0.8])[1];
}
export const usualRoom = (pitch) => Math.min(0.2, round(pitch * 0.15));
export const threadFor = (style, d, more = {}) => { const pitch = usualPitch(style, d); return { style, pitch, room: usualRoom(pitch), lead: 'both', ...more }; };

// What is wrong with a thread, in words, or ''.
export function threadProblem({ style, pitch, room }, d, height = Infinity) {
  if (!(d > 0)) return 'Every size must be more than 0 mm';
  if (!(pitch >= 0.3)) return 'The pitch must be at least 0.3 mm';
  if (!(room >= 0)) return 'The extra room can\'t be less than 0 mm';
  if (d / 2 - PROFILE[style].depth * pitch < 0.5) return `A ${pitch} mm pitch is too coarse for a ${round(d)} mm thread`;
  if (Number.isFinite(height) && height / pitch > 300) return 'That is more than 300 turns: use a coarser pitch';
  return '';
}
export const FINE = 0.8; // mm: threads finer than this seldom print well
