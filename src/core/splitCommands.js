// Split: cut shapes into separate shapes along a line drawn across them (straight or freehand).
// Works on the area a closed shape's outline encloses; every part keeps the shape's color, layer,
// height, fill and line. One undo step.
import { appState } from './appState.js';
import { replaceShapes, setSelection, beginGesture, endGesture } from './document.js';
import { isClosed, copyStyle, tiltOf } from './geometry.js';
import { outlinePieces, splitPieces } from './shapeOps.js';
import { regionFrom } from './shapeCommands.js';
import { isShown, isLocked } from './layers.js';
import { createLogger } from './log.js';

const log = createLogger('split');

const bboxOf = (pts) => pts.reduce((b, [x, y]) => ({
  minX: Math.min(b.minX, x), minY: Math.min(b.minY, y), maxX: Math.max(b.maxX, x), maxY: Math.max(b.maxY, y),
}), { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
const overlaps = (a, b) => a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY;

// The shapes (passing `pick`) the line divides: { jobs: [{ s, parts }], skipped: [reason] }.
function findCuts(cutLine, pick) {
  const lineBox = bboxOf(cutLine);
  const skipped = [];
  const jobs = [];
  for (const s of appState.doc.shapes) {
    if (!pick(s) || !isShown(s) || isLocked(s)) continue;
    if (s.type === 'mesh' || !isClosed(s)) continue; // imported models and open lines
    const pieces = outlinePieces(s);
    if (!pieces.length || !overlaps(bboxOf(pieces.flatMap((pc) => pc.outer)), lineBox)) continue;
    const parts = splitPieces(pieces, cutLine);
    if (!parts) continue;
    if (tiltOf(s)) { skipped.push(`${s.name} (tilted: stand it upright first)`); continue; }
    jobs.push({ s, parts });
  }
  return { jobs, skipped };
}

// Cut along `cutLine` (world mm). With shapes selected, the selected ones the line cuts across;
// when it cuts none of them (or nothing is selected), every visible, unlocked shape it cuts across.
// Returns a status message.
export function splitAlong(cutLine) {
  if (cutLine.length < 2) return '';
  const selected = new Set(appState.selection);
  const all = () => true;
  let { jobs, skipped } = findCuts(cutLine, selected.size ? (s) => selected.has(s.id) : all);
  if (!jobs.length && selected.size) ({ jobs, skipped } = findCuts(cutLine, all));
  if (!jobs.length) {
    const why = skipped.length ? ` · skipped ${skipped.join(', ')}` : '';
    return `The line doesn't cut all the way across any shape: start and end it outside the shape${why}`;
  }
  const made = [];
  beginGesture(); // one undo step for every shape cut
  for (const { s, parts } of jobs) {
    const results = parts.map((part, i) => {
      const r = copyStyle(s, regionFrom(s, part.pieces, 'region'));
      r.name = `${s.name} ${part.touched ? `part ${i + 1}` : 'rest'}`;
      r.groupId = s.groupId || null;
      r.restsOn = s.restsOn ?? null;
      if (s.z != null) r.z = s.z;
      return r;
    });
    replaceShapes([s.id], results);
    made.push(...results);
  }
  endGesture();
  setSelection(made.map((r) => r.id));
  log.info(`split ${jobs.length} shape(s) into ${made.length}`);
  const names = jobs.map((j) => j.s.name).join(', ');
  const why = skipped.length ? ` · skipped ${skipped.join(', ')}` : '';
  return `Split ${names} into ${made.length} shapes (Ctrl+Z to undo)${why}`;
}
