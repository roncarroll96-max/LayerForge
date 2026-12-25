// Text shapes. A text shape stores its settings and also its outline (pieces), so it keeps its
// shape in 3D, in exports and on computers that don't have its font.
//   params: { text, font, size, letterSpacing, lineSpacing, align, pieces, natural: {w, h}, anchor: [x, y] }
// natural = outline size at params.size; anchor = where the text is pinned (start of the first
// baseline for left-aligned text), relative to the outline's centre, in natural mm. Typing keeps
// the anchor still, so text grows from where you put it.
import { appState, setState } from '../core/appState.js';
import {
  addShape, updateShapes, selectedShapes, getShape, replaceShapes, setSelection, beginGesture, endGesture,
  ungroupSelected,
} from '../core/document.js';
import { toWorld, DEG, copyStyle, faceTextOf, tiltOf } from '../core/geometry.js';
import { regionFrom } from '../core/shapeCommands.js';
import { convertToPath } from '../core/nodeCommands.js';
import { frameOf, putOnFace } from '../core/faceText.js';
import { getFont, DEFAULT_FONT } from './fonts.js';
import { layoutText } from './textLayout.js';
import { createLogger } from '../core/log.js';

const log = createLogger('text');
const TEXT_DEFAULTS = { size: 10, letterSpacing: 0, lineSpacing: 1, align: 'left' };

async function layout(params, options) {
  const font = await getFont(params.font);
  return layoutText(font, params, options);
}

const normalise = (pieces, w, h) => {
  const nw = Math.max(w, 1e-6), nh = Math.max(h, 1e-6);
  const n = (ring) => ring.map(([x, y]) => [x / nw, y / nh]);
  return pieces.map((pc) => ({ outer: n(pc.outer), holes: pc.holes.map(n) }));
};

// A text shape's properties (not added to the document), centred on `at`: for templates.
export async function textShapeProps(text, at, { size = TEXT_DEFAULTS.size, font = DEFAULT_FONT, align = 'center' } = {}) {
  const params = { text, font, size, letterSpacing: 0, lineSpacing: 1, align };
  const r = await layout(params);
  return {
    type: 'text', x: at[0], y: at[1], width: r.width, height: r.height,
    params: { ...params, pieces: normalise(r.pieces, r.width, r.height), natural: { w: r.width, h: r.height }, anchor: r.anchor },
  };
}

export async function createText(at) {
  const base = appState.textDefaults || {};
  const params = {
    text: 'Text',
    font: base.font || DEFAULT_FONT,
    size: base.size ?? TEXT_DEFAULTS.size,
    letterSpacing: base.letterSpacing ?? TEXT_DEFAULTS.letterSpacing,
    lineSpacing: base.lineSpacing ?? TEXT_DEFAULTS.lineSpacing,
    align: base.align || TEXT_DEFAULTS.align,
  };
  const r = await layout(params);
  const shape = addShape({
    type: 'text',
    // The click is where the first line starts (its baseline), like in a word processor.
    x: at[0] - r.anchor[0], y: at[1] - r.anchor[1], width: r.width, height: r.height,
    params: { ...params, pieces: normalise(r.pieces, r.width, r.height), natural: { w: r.width, h: r.height }, anchor: r.anchor },
    nameKind: 'text',
  });
  log.info(`created ${shape.name}`);
  return shape;
}

const pending = new Map(); // shape id -> latest request number (drop out-of-date results)

// Change text settings and rebuild the outline. Returns a promise; rejects if the font is missing.
export async function updateText(id, patch) {
  const s0 = getShape(id);
  if (!s0) return;
  const seq = (pending.get(id) || 0) + 1;
  pending.set(id, seq);
  const params = { ...s0.params, ...patch };
  const r = await layout(params);
  if (pending.get(id) !== seq) return;
  const s = getShape(id);
  if (!s) return;
  const nat = s.params.natural || { w: s.width, h: s.height };
  const sx = nat.w ? s.width / nat.w : 1, sy = nat.h ? s.height / nat.h : 1;
  const done = (sh) => {
    sh.params.pieces = normalise(r.pieces, r.width, r.height);
    sh.params.natural = { w: r.width, h: r.height };
    sh.params.anchor = r.anchor;
  };
  updateShapes([id], (sh) => {
    Object.assign(sh.params, patch);
    if (!r.pieces.length) { sh.params.pieces = []; return; } // empty text keeps its box for now
    const oldAnchor = s.params.anchor || [0, 0];
    const pin = toWorld(s, [oldAnchor[0] * sx, oldAnchor[1] * sy]);
    const w = r.width * sx, h = r.height * sy;
    const a = s.rotation * DEG, c = Math.cos(a), sn = Math.sin(a);
    const ox = r.anchor[0] * sx, oy = r.anchor[1] * sy;
    if (faceTextOf(s)) { // its middle stays where it is on the face
      const place = frameOf(s);
      sh.width = w; sh.height = h;
      done(sh);
      putOnFace(sh, place);
      return;
    }
    if (!('align' in patch)) { // a new alignment re-flows the lines inside the same spot
      sh.x = pin[0] - (ox * c - oy * sn);
      sh.y = pin[1] - (ox * sn + oy * c);
    }
    sh.width = w; sh.height = h;
    done(sh);
  }, { coalesce: `text-${id}` });
  // New text uses the latest settings.
  const { font, size, letterSpacing, lineSpacing, align } = { ...s.params, ...patch };
  setState({ textDefaults: { font, size, letterSpacing, lineSpacing, align } });
}

// Size shown in the panel: the font size after any stretching with the handles.
export function effectiveSize(s) {
  const nat = s.params.natural;
  return nat?.h ? s.params.size * (s.height / nat.h) : s.params.size;
}

export function setEffectiveSize(s, size) {
  const f = size / effectiveSize(s);
  if (!Number.isFinite(f) || f <= 0) return;
  updateShapes([s.id], (sh) => {
    const place = faceTextOf(sh) && frameOf(sh);
    sh.width *= f; sh.height *= f;
    if (place) putOnFace(sh, place);
  });
}

// Text becomes a plain shape (its letters keep their outlines; the text is no longer editable).
export function convertSelectedTextToShape() {
  const texts = selectedShapes().filter((s) => s.type === 'text' && s.params.pieces?.length);
  if (!texts.length) return 'Select a text first';
  updateShapes(texts.map((s) => s.id), (s) => {
    s.type = 'region';
    s.params = { pieces: s.params.pieces };
  });
  return `Converted ${texts.length} text(s) to shapes: booleans, offset and Separate pieces now work on the letters`;
}

// ---------- ungrouping text ----------
// A text acts as a group of letters: Ungroup replaces it with one editable path per letter (holes
// such as the middle of an O stay with their letter; spaces are dropped). Each letter keeps the
// text's color, layer, height, fill and line, and stays in the text's group if it was in one.
// The letters are no longer editable as text. One undo step.
export async function ungroupTextIntoLetters(texts) {
  const done = [];
  const skipped = [];
  const jobs = [];
  for (const s of texts) {
    if (tiltOf(s) || faceTextOf(s)?.r) { skipped.push(`${s.name} (${faceTextOf(s) ? 'it is on the side of something' : 'tilted: stand it upright first'})`); continue; }
    const r = await layout(s.params, { letters: true });
    if (!r.letters?.length) { skipped.push(`${s.name} (no letters)`); continue; }
    jobs.push({ s, r });
  }
  if (!jobs.length) return skipped.length ? `Nothing to ungroup · skipped ${skipped.join(', ')}` : 'Nothing to ungroup';
  beginGesture(); // the whole ungroup is one undo step
  for (const { s: s0, r } of jobs) {
    const s = getShape(s0.id);
    if (!s) continue;
    // The layout is at the font's own size; the shape may have been stretched with the handles.
    const sx = r.width ? s.width / r.width : 1, sy = r.height ? s.height / r.height : 1;
    const place = (ring) => ring.map(([x, y]) => toWorld(s, [x * sx, y * sy]));
    const letters = r.letters.map((l) => {
      const pieces = l.pieces.map((pc) => ({ outer: place(pc.outer), holes: pc.holes.map(place) }));
      const shape = copyStyle(s, regionFrom(s, pieces, 'path'));
      shape.name = `${s.name} "${l.char}"`;
      shape.groupId = s.groupId || null;
      shape.restsOn = s.restsOn ?? null;
      return shape;
    });
    replaceShapes([s.id], letters);
    convertToPath(letters.map((l) => getShape(l.id)).filter(Boolean));
    done.push({ name: s.name, ids: letters.map((l) => l.id) });
  }
  endGesture();
  setSelection(done.flatMap((d) => d.ids));
  const count = done.reduce((n, d) => n + d.ids.length, 0);
  const why = skipped.length ? ` · skipped ${skipped.join(', ')}` : '';
  return `Ungrouped ${done.map((d) => d.name).join(', ')} into ${count} letter path${count === 1 ? '' : 's'}: each letter can now be moved and node-edited on its own (Ctrl+Z to undo)${why}`;
}

// Ungroup for the menu, the Layers panel and Ctrl+Shift+G: selected texts split into their
// letters; otherwise selected groups open up one level.
export const canUngroup = (shapes) => shapes.some((s) => s.groupId || isText(s));
const isText = (s) => s.type === 'text' && s.params.pieces?.length;

export async function ungroupSelection() {
  const texts = selectedShapes().filter(isText);
  if (texts.length) return ungroupTextIntoLetters(texts);
  ungroupSelected();
  return '';
}

export function focusTextEditor() {
  setTimeout(() => window.dispatchEvent(new CustomEvent('layerforge:edit-text')), 0);
}
