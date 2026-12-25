// Repeat: evenly spaced copies of the selection, in rows or around a circle.
//
// settings: { kind: 'grid', across, down, stepX, stepY }  counts, and mm from one to the next
//             (measured between the same point of each; negative runs left or towards the front)
//           { kind: 'circle', count, center: [x, y], radius, angle, turn }  angle: how much of the
//             circle to fill, in degrees; turn: the copies turn along with it
import { addCopySets, selectedShapes, setSelection, updateShapes, beginGesture, endGesture, wholeGroups } from './document.js';
import { appState } from './appState.js';
import { withFollowers } from './together.js';
import { solidBBox } from './geometry.js';

export const MAX_SHAPES = 1000; // made at once: more would bring the app to a crawl
const DEG = Math.PI / 180;
const round = (v) => Math.round(v * 1e4) / 1e4;

export function centerOf(shapes) {
  const b = solidBBox(shapes);
  return b ? [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2] : null;
}

// Where each one goes, the original first: [{ dx, dy, angle, around }] (turned by `angle` degrees
// about `around`, then moved). middle: the middle of what is repeated.
export function placements(settings, middle) {
  const out = [];
  if (settings.kind === 'grid') {
    const { across, down, stepX, stepY } = settings;
    for (let r = 0; r < down; r++) for (let c = 0; c < across; c++) out.push({ dx: c * stepX, dy: r * stepY, angle: 0, around: middle });
    return out;
  }
  const { count, center, radius, angle, turn } = settings;
  let [ox, oy] = [middle[0] - center[0], middle[1] - center[1]];
  const now = Math.hypot(ox, oy);
  if (now < 1e-6) { ox = radius; oy = 0; } else { ox *= radius / now; oy *= radius / now; }
  // All the way round, the last one mustn't land on the first.
  const full = Math.abs(angle) >= 360 - 1e-9;
  const step = count > 1 ? (full ? Math.sign(angle) * 360 : angle) / (full ? count : count - 1) : 0;
  for (let i = 0; i < count; i++) {
    const a = i * step * DEG;
    const x = center[0] + ox * Math.cos(a) - oy * Math.sin(a), y = center[1] + ox * Math.sin(a) + oy * Math.cos(a);
    out.push({ dx: x - middle[0], dy: y - middle[1], angle: turn ? i * step : 0, around: middle });
  }
  return out;
}

export function placed(s, { dx, dy, angle, around: [cx, cy] }) {
  const c = Math.cos(angle * DEG), sn = Math.sin(angle * DEG);
  const x = s.x - cx, y = s.y - cy;
  let rotation = ((s.rotation || 0) + angle) % 360;
  if (rotation > 180) rotation -= 360;
  if (rotation <= -180) rotation += 360;
  return { x: round(cx + x * c - y * sn + dx), y: round(cy + x * sn + y * c + dy), rotation: round(rotation) };
}

// What is wrong with these settings, in words, or ''.
export function repeatProblem(settings, shapeCount) {
  const { kind } = settings;
  const numbers = kind === 'grid' ? [settings.across, settings.down, settings.stepX, settings.stepY] : [settings.count, settings.radius, settings.angle, ...settings.center];
  if (!numbers.every(Number.isFinite)) return 'Fill in every number';
  const counts = kind === 'grid' ? [settings.across, settings.down] : [settings.count];
  if (counts.some((n) => n < 1 || !Number.isInteger(n))) return 'The number of copies must be a whole number, 1 or more';
  const total = counts.reduce((a, b) => a * b, 1);
  if (total < 2) return 'Ask for at least 2 in total';
  if (total * shapeCount > MAX_SHAPES) return `That makes ${total * shapeCount} shapes; the most at once is ${MAX_SHAPES}`;
  if (kind === 'grid') {
    if ((settings.across > 1 && !settings.stepX) || (settings.down > 1 && !settings.stepY)) return 'With 0 mm between them they would all be in the same place';
  } else {
    if (!(settings.radius > 0)) return 'The radius must be more than 0 mm';
    if (!settings.angle) return 'The angle can\'t be 0°';
  }
  return '';
}

// Makes the copies as one undo step and selects them with the original. Returns a message.
export function repeatSelected(settings) {
  const picked = selectedShapes(), src = withFollowers(picked);
  if (!src.length) return 'Select what to repeat first';
  const problem = repeatProblem(settings, src.length);
  if (problem) return problem;
  const places = placements(settings, centerOf(picked));
  const ids = picked.map((s) => s.id);
  const groups = Object.fromEntries(wholeGroups(src).map((g) => [g, appState.doc.groups[g]]));
  const sets = places.slice(1).map((p) => src.map((s) => ({ ...s, ...placed(s, p) })));
  beginGesture(); // one undo step
  try {
    // A new radius moves the original too.
    const [{ dx, dy }] = places;
    if (Math.hypot(dx, dy) > 1e-4) updateShapes(ids, (s) => { Object.assign(s, placed(s, places[0])); });
    const copies = addCopySets(sets, groups);
    setSelection([...ids, ...appState.selection]);
  } finally {
    endGesture();
  }
  return `Repeated: ${places.length} in total, all selected · Ctrl+G groups them, Ctrl+Z undoes it`;
}
