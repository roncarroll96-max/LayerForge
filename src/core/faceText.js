// Text on a face: which way it faces, and putting it there. The shape is an ordinary editable text with
// onFace (see geometry.js); cad/faceText.js bends and builds it.
import { appState } from './appState.js';
import { addShape, setSelection, updateShapes } from './document.js';
import { DEG, faceLevel, faceTextOf, faceTextProblem, fullTurn, matMul, rotZ, turnAngles } from './geometry.js';
import { layerById } from './layers.js';
import { turnInto } from './sideHoles.js';
import { middleOf } from './transform3d.js';

const round = (v) => Math.round(v * 1000) / 1000 + 0; // (+ 0: never "-0")
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const column = (m, k) => m.map((row) => row[k]);

export const FACE_STYLES = { raised: 'Raised', cut: 'Cut in', flush: 'Level, in its own color' };
const EXTRA = { raised: 0.2, cut: 0.3, flush: 0 }; // mm of its thickness on the other side of the face (see faceLevel)
export const depthOf = (s) => round(s.thickness - EXTRA[s.onFace.style]);

// The way text stands on a face: its right, up and outward directions as columns. Up is as far up as can
// be in the print (the design is upside down when printing face-down), then turned by `angle` degrees.
export function textTurn(normal, angle = 0) {
  const over = appState.doc.faceDown && Math.hypot(normal[0], normal[1]) > 1e-6 ? 180 : 0;
  return matMul(turnInto(normal), rotZ(angle + over));
}
// The angle a text was given.
export function angleOf(s) {
  const m = fullTurn(s), m0 = textTurn(column(m, 2)), right = column(m, 0);
  const a = Math.round((Math.atan2(dot(right, column(m0, 1)), dot(right, column(m0, 0))) / DEG) * 100) / 100;
  return a === -180 ? 180 : a || 0;
}

// Where a text is now: the point of the face at its middle, and its turn. Together with putOnFace this
// changes a text's size or depth without moving it off its face.
export function frameOf(s) {
  const m = fullTurn(s), n = column(m, 2), mid = middleOf(s), level = faceLevel(s);
  return { point: mid.map((v, i) => v + n[i] * level), m };
}
export function putOnFace(s, { point, m }) {
  const n = column(m, 2), { spin, x, y } = turnAngles(m), base = layerById(s.layerId)?.base || 0;
  s.rotation = spin;
  if (Math.abs(x) < 1e-6 && Math.abs(y) < 1e-6) delete s.tilt; else s.tilt = { x, y };
  s.ownThickness = s.thickness;
  const c = point.map((v, i) => v - n[i] * faceLevel(s));
  s.x = round(c[0]); s.y = round(c[1]);
  s.lift = round(c[2] - middleOf({ ...s, z: 0 })[2] - base);
}

// Writes the settings into a text shape. spot: { point, normal, curve } or null to stay on its face.
function apply(s, { style, depth, angle, props }, spot) {
  const old = s.onFace ? frameOf(s) : null;
  const normal = spot?.normal || column(old.m, 2), m = textTurn(normal, angle);
  let bend = { r: 0, slope: 0, turn: 0 };
  // The axis the face goes around, seen from the text.
  let axis = null, r = 0;
  if (spot?.curve) ({ axis, r } = spot.curve);
  else if (!spot && s.onFace.r) {
    r = s.onFace.r;
    const a = s.onFace.turn * DEG, sl = s.onFace.slope * DEG;
    axis = [0, 1, 2].map((i) => Math.cos(sl) * (Math.cos(a) * old.m[i][1] - Math.sin(a) * old.m[i][0]) + Math.sin(sl) * old.m[i][2]);
  }
  if (axis) {
    bend = {
      r: round(r), slope: round(Math.asin(Math.max(-1, Math.min(1, dot(axis, normal)))) / DEG),
      turn: round(Math.atan2(-dot(axis, column(m, 0)), dot(axis, column(m, 1))) / DEG),
    };
  }
  if (props) { s.width = props.width; s.height = props.height; s.params = structuredClone(props.params); }
  s.thickness = round(depth + EXTRA[style]);
  s.onFace = { style, ...bend };
  if (style === 'cut') s.cut = true; else delete s.cut;
  if (spot?.layerId && layerById(spot.layerId)) s.layerId = spot.layerId;
  if (spot) { if (spot.host && spot.host !== s.id) s.on = spot.host; else delete s.on; }
  putOnFace(s, { point: spot?.point || old.point, m });
}

// What is wrong, in words, or ''; and `up`: how far the design has to rise to make room (face-down).
function check(s, room) {
  const base = layerById(s.layerId)?.base || 0;
  const wrong = faceTextProblem(s.onFace, s.width, s.height);
  if (wrong) return { wrong };
  if (s.onFace.style === 'flush' && depthOf(s) > room + 1e-6) return { wrong: `It is only ${round(room)} mm thick here: make the text less deep` };
  const under = -Math.min(0, s.cut ? 0 : s.lift + base);
  if (under > 0.005 && !appState.doc.faceDown) return { wrong: column(fullTurn(s), 2)[2] < -0.5 ? 'The text would stick out under the build plate: cut it in, or make it level' : 'The text would reach below the build plate: move it up or make it smaller' };
  return { wrong: '', up: under > 0.005 ? under : 0 };
}

// Part of the step that placed the text.
const raise = (up, keep) => { if (up) updateShapes(appState.doc.shapes.filter((o) => o.id !== keep).map((o) => o.id), (o) => { o.lift = round((o.lift || 0) + up); }, { undo: false, own: true }); };

// Puts new text at a spot, or moves and changes an existing one (id). settings: { style, depth, angle,
// props } with props from textShapeProps. Returns { ok, text, id }.
export function placeFaceText(settings, spot, id = null) {
  if (!(settings.depth > 0)) return { ok: false, text: 'The depth must be more than 0 mm' };
  if (!settings.props && !id) return { ok: false, text: 'Type some text first' };
  const now = id && appState.doc.shapes.find((s) => s.id === id);
  const trial = now ? structuredClone(now) : {
    type: 'text', rotation: 0, z: 0, layerId: spot.layerId || appState.doc.layers[0].id, ...structuredClone(settings.props),
  };
  apply(trial, settings, spot);
  const { wrong, up } = check(trial, spot?.room ?? Infinity);
  if (wrong) return { ok: false, text: wrong };
  if (up) trial.lift = round(trial.lift + up);
  const made = { ...trial, ownThickness: trial.thickness };
  let shape = now;
  if (now) {
    updateShapes([id], (s) => {
      for (const k of ['x', 'y', 'width', 'height', 'rotation', 'lift', 'layerId', 'ownThickness', 'params', 'onFace']) s[k] = made[k];
      if (made.tilt) s.tilt = made.tilt; else delete s.tilt;
      if (made.cut) s.cut = true; else delete s.cut;
      if (made.on) s.on = made.on; else delete s.on;
    }, spot ? {} : { coalesce: `face-text-${id}` });
  } else {
    const { z: _z, ...rest } = made;
    shape = addShape({ ...rest, nameKind: 'text' });
  }
  raise(up, shape.id);
  setSelection([shape.id]);
  return { ok: true, id: shape.id, text: `${now ? 'Changed' : 'Added'} “${made.params.text.split('\n')[0].slice(0, 24)}” · Ctrl+Z undoes it` };
}
export const isFaceText = (s) => !!s && s.type === 'text' && !!faceTextOf(s);
