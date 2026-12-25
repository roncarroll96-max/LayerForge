// The Text tool of the 3D view (T): type the text in the side panel, click a face to put it there. While a
// text is selected, the panel changes it and a click moves it. core/faceText.js does the placing.
import * as THREE from 'three';
import { appState, subscribe } from '../core/appState.js';
import { selectedShapes, setSelection } from '../core/document.js';
import { bendPoint, faceLevel, isCutter, localPieces, matMulVec, solidHit, solidSpan, unbendPoint } from '../core/geometry.js';
import { FACE_STYLES, angleOf, depthOf, frameOf, isFaceText, placeFaceText, textTurn } from '../core/faceText.js';
import { materialAt } from '../core/holes.js';
import { isLocked, isShown } from '../core/layers.js';
import { bodyAt } from '../core/sideHoles.js';
import { DEFAULT_FONT, fontAvailable, fontRefFor, listFamilies } from '../text/fonts.js';
import { effectiveSize, textShapeProps } from '../text/textCommands.js';
import { createFaceSpots } from './faceSpot.js';
import { rootOf } from '../core/together.js';

const fmt = (v) => String(Math.round(v * 100) / 100);

export function initText(viewport, { rayFrom, frame, onText, shapeAt, again }) {
  const { scene, dom } = viewport.internals;
  const faces = createFaceSpots(viewport, { rayFrom, frame });
  const set = { words: 'Text', font: DEFAULT_FONT, size: 8, style: 'raised', depth: 0.8, angle: 0 };
  let made = null, wanted = 0, laying = Promise.resolve(); // the letters for the settings, and the latest request
  let area = null, loaded = null; // the box for the words; which text (and version of it) the settings came from

  const ghost = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x4cc9f0, depthTest: false, transparent: true }));
  ghost.renderOrder = 20;
  ghost.frustumCulled = false;
  ghost.raycast = () => {};
  ghost.visible = false;
  scene.add(ghost);
  let on = false, queued = null;
  let timer = null; // waiting for a pause in the typing

  const target = () => { const s = selectedShapes(); return s.length === 1 && isFaceText(s[0]) && !isLocked(s[0]) ? s[0] : null; };

  // Lays the letters out again; resolves when done (null: no letters).
  function layOut() {
    const seq = ++wanted;
    const { words, font, size } = set;
    laying = textShapeProps(words, [0, 0], { size, font }).then((p) => { if (seq === wanted) made = p.params.pieces.length ? p : null; })
      .catch((err) => { if (seq === wanted) { made = null; onText(hint(), err.message, true); } });
    return laying.then(() => seq === wanted);
  }
  const settings = () => ({ style: set.style, depth: set.depth, angle: set.angle, props: made && { width: made.width, height: made.height, params: made.params } });

  // The spot under the pointer with what there is to put text on, or { why }, or null.
  function spotAt(e) {
    const own = target();
    // The text being moved doesn't count: its place on the face does.
    const through = (hit, point, normal) => {
      if (!own || shapeAt(hit) !== own) return null;
      const { point: at, m } = frameOf(own), level = faceLevel(own), d = point.map((v, i) => v - at[i]);
      const local = [0, 1, 2].map((k) => d[0] * m[0][k] + d[1] * m[1][k] + d[2] * m[2][k]);
      const flat = unbendPoint(own.onFace, level, [local[0], local[1], local[2] + level]);
      const back = bendPoint(own.onFace, level, [flat.x, flat.y, level]);
      return [matMulVec(m, [back[0], back[1], back[2] - level]).map((v, i) => v + at[i]), own.onFace.r ? matMulVec(m, flat.normal) : normal[0] * m[0][2] + normal[1] * m[1][2] + normal[2] * m[2][2] > 0.99 ? normal : m.map((row) => row[2])];
    };
    const spot = faces.spotAt(e, through);
    if (!spot) return null;
    if (spot.grip) return { why: 'Text can\'t go on a grip: use the flat top, or take the grip off' };
    if (spot.ball) return { why: 'Text can\'t follow balls and ovals: use a flat, round or sloping face' };
    const point = [spot.x, spot.y, spot.z], normal = spot.side ? spot.normal : [0, 0, spot.down ? 1 : -1];
    let room, layerId, host;
    if (spot.side) {
      const body = bodyAt(point, normal);
      room = body ? faces.behind(point, normal, spot.lift, body) : 0;
      layerId = body?.layerId;
      host = body?.host;
    } else {
      const at = materialAt([spot.x, spot.y], spot.z, spot.down);
      ({ room, shape: { layerId } } = at);
      host = rootOf(at.shape).id;
    }
    if (!(room > 0.05)) return { why: 'There is nothing to put text on here' };
    return { point, normal, curve: spot.side ? spot.curve : null, room, layerId, host, lift: spot.lift, middle: spot.middle };
  }

  // Does the face go on under all of the text? Looks at its edges.
  function fits(s, lift) {
    const { point, m } = frameOf(s), level = faceLevel(s), n = [m[0][2], m[1][2], m[2][2]], w = s.width / 2 - 0.05, h = s.height / 2 - 0.05;
    return [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]].every(([a, b]) => {
      const local = bendPoint(s.onFace, level, [a * w, b * h, level]);
      const dir = s.onFace.r ? matMulVec(m, unbendPoint(s.onFace, level, local).normal) : n;
      const at = matMulVec(m, [local[0], local[1], local[2] - level]).map((v, i) => v + point[i] + dir[i] * 0.6);
      return faces.exits(at, dir.map((v) => -v), lift).some((x) => Math.abs(x.at - 0.6) < 0.35);
    });
  }

  function draw(spot) {
    ghost.visible = !!(spot && made);
    if (ghost.visible) {
      const f = frame(), m = textTurn(spot.normal, set.angle), pts = [], k = spot.curve;
      const dot = (a, c) => a[0] * m[0][c] + a[1] * m[1][c] + a[2] * m[2][c];
      const bend = k ? { r: k.r, slope: Math.asin(Math.max(-1, Math.min(1, dot(k.axis, 2)))) * 180 / Math.PI, turn: Math.atan2(-dot(k.axis, 0), dot(k.axis, 1)) * 180 / Math.PI } : { r: 0 };
      const to = (x, y) => { const b = matMulVec(m, bendPoint(bend, 0, [x, y, 0])), [px, py, pz] = f.map(b.map((v, i) => v + spot.point[i])); return [px, py, pz + spot.lift]; };
      for (const pc of localPieces({ type: 'text', width: made.width, height: made.height, params: made.params })) {
        for (const ring of [pc.outer, ...pc.holes]) {
          ring.forEach((a, i) => {
            const b = ring[(i + 1) % ring.length], steps = bend.r ? Math.ceil(Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1])) || 1 : 1;
            for (let j = 0; j < steps; j++) for (const u of [j / steps, (j + 1) / steps]) pts.push(...to(a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u));
          });
        }
      }
      ghost.geometry.dispose();
      ghost.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    }
    viewport.requestRender();
  }

  function move(e) {
    if (queued) { queued = e; return; }
    queued = e;
    requestAnimationFrame(() => {
      const at = queued;
      queued = null;
      if (!on) return;
      const spot = spotAt(at);
      draw(spot && !spot.why ? spot : null);
      if (!spot || spot.why) { onText(spot?.why || hint()); return; }
      const [x, y, z] = frame().map(spot.point);
      onText(`X ${fmt(x)} · Y ${fmt(y)} · ${fmt(z)} mm up${spot.middle ? ' · the middle' : ''} · Shift: whole mm`);
    });
  }
  async function click(e) {
    const own = target(), spot = spotAt(e);
    if (!spot || spot.why) { onText(hint(), spot?.why || 'Click a face of the model to put the text there', true); return; }
    // Clicked right after typing: with the words as they are now.
    if (timer) { clearTimeout(timer); timer = null; layOut(); }
    await laying;
    if (!made) { onText(hint(), 'Type some text first', true); return; }
    const r = placeFaceText(settings(), spot, own?.id);
    if (r.ok) draw(null);
    const s = r.ok && target();
    const warn = s && !fits(s, spot.lift) ? 'Part of the text hangs over the edge of the face: make it smaller or move it' : s && s.onFace.style === 'flush' && sameColor(s) ? 'It has the color of what it is on, so it won\'t show: pick another filament below' : '';
    onText(hint(), warn || r.text, !r.ok || !!warn);
  }
  // Is what is under the text the same color as the text?
  function sameColor(s) {
    const { point: [x, y, z] } = frameOf(s);
    const under = appState.doc.shapes.filter((o) => o !== s && isShown(o) && !isCutter(o) && !isFaceText(o) && solidHit(o, [x, y], 0.1) && z > solidSpan(o)[0] - 0.1 && z < solidSpan(o)[1] + 0.1);
    return under.length > 0 && under.every((o) => o.colorId === s.colorId);
  }
  const hint = () => (target() ? 'Click another place to move the text there · Esc: done with it' : 'Click a face to put the text there · Shift: whole mm · Esc leaves');

  // A setting was changed: the text that is selected follows.
  async function changed(patch, letters) {
    Object.assign(set, patch);
    const id = target()?.id;
    if (letters && !(await layOut())) return;
    if (!id || target()?.id !== id) return;
    if (!made) { onText(hint(), 'The text is empty: it stays as it was', true); return; }
    const s = target(), all = settings();
    // Only new letters replace the old ones (they may have been stretched, or use a font that isn't here).
    if (!letters) all.props = null;
    const r = placeFaceText(all, null, id);
    if (!r.ok) { onText(hint(), r.text, true); if (!letters) load(s); again(); } else loaded = target();
  }
  // Takes the settings over from a text.
  function load(s) {
    loaded = s;
    Object.assign(set, { words: s.params.text, font: s.params.font, size: Math.round(effectiveSize(s) * 100) / 100, style: s.onFace.style, depth: depthOf(s), angle: angleOf(s) });
    if (fontAvailable(set.font)) layOut(); else { wanted++; made = { width: s.width, height: s.height, params: structuredClone(s.params) }; }
  }

  function show(v) {
    if (v && !on && !made) layOut();
    on = v;
    if (!on) draw(null);
  }
  dom.addEventListener('pointerleave', () => { if (on) draw(null); });
  subscribe((s, patch) => { if (on && 'fontsVersion' in patch) again(); });

  // Esc: first lets go of the text, then of the tool.
  function clear() {
    if (!target()) return false;
    setSelection([]);
    onText(hint());
    return true;
  }

  // ---------- the settings, in the side panel ----------
  const typing = () => !!area && document.activeElement === area && area.isConnected && loaded?.id === target()?.id;
  function render(panel, { sectionHead, note, pickRow, numRow }) {
    const s = target();
    if (s) load(s); else loaded = null;
    sectionHead(s ? `Text: ${s.name}` : 'Text');
    area = Object.assign(document.createElement('textarea'), { className: 'text-input', rows: Math.min(5, Math.max(2, set.words.split('\n').length)), value: set.words, title: 'Type the text; Enter starts a new line' });
    area.setAttribute('aria-label', 'Words');
    area.addEventListener('input', () => { set.words = area.value; clearTimeout(timer); timer = setTimeout(() => { timer = null; changed({}, true); }, 200); });
    area.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') area.blur(); });
    panel.append(area);

    const fonts = Object.fromEntries(listFamilies().flatMap((f) => f.styles.map((st) => [st.key, `${f.family} ${st.style}`])));
    if (!fontAvailable(set.font)) fonts[set.font.key] = `${set.font.family} (not on this computer)`;
    panel.append(
      pickRow('Font', 'More fonts: select a text in 2D Design, then Use my installed fonts or Load font file', fonts, set.font.key, (v) => { const font = fontRefFor(v); if (font) changed({ font }, true); }),
      numRow('Size', 'Font size in mm: capital letters are about 70 % of this', set.size, 'mm', (v) => { if (v > 0) changed({ size: v }, true); else again(); }, { step: '0.5' }),
      pickRow('Style', 'Raised letters stand out, cut in ones go into the face, level ones are flush with it in another color', FACE_STYLES, set.style, (v) => { changed({ style: v }).then(again); }),
      numRow(set.style === 'raised' ? 'Height' : 'Depth', set.style === 'raised' ? 'How far the letters stand out' : 'How far the letters go in', set.depth, 'mm', (v) => { if (v > 0) changed({ depth: v }); else again(); }, { step: '0.2' }),
      numRow('Angle', 'Turns the text on the face, against the clock', set.angle, '°', (v) => changed({ angle: v }), { step: '15', min: '-360' }),
    );
    if (s) {
      const more = Object.assign(document.createElement('button'), { type: 'button', className: 'action-btn', textContent: 'New text', title: 'Keep this one and add another' });
      more.addEventListener('click', () => { clear(); again(); });
      panel.append(more);
      note('Changes show at once. Click another place on the model to move it there.');
    } else note('Click any face to put it there. On a round side it bends along, and it goes where the object goes.');
    if (set.style === 'flush') note('It prints in the filament chosen below. Pick another color than the object has.');
    if (set.size < 5) note('Letters this small may not print clearly.', true);
  }
  return { move, click, show, hint, render, typing, clear };
}
