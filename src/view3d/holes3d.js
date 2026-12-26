// The Hole tool of the 3D view (H): choose a hole in the side panel, click a face to cut it straight
// into it. core/holes.js knows the sizes and makes the cutters, core/sideHoles.js turns them for sides
// and slopes.
import * as THREE from 'three';
import { createFaceSpots } from './faceSpot.js';
import { bodyAt, placeSideHole, turnInto } from '../core/sideHoles.js';
import { FINE } from '../core/threads.js';
import { HOLE_KINDS, holeDefaults, holeProblem, materialAt, placeHole } from '../core/holes.js';

const fmt = (v) => String(Math.round(v * 100) / 100);

export function initHoles(viewport, { rayFrom, frame, onText }) {
  const { scene, dom } = viewport.internals;
  const faces = createFaceSpots(viewport, { rayFrom, frame });
  let kind = 'counterbore', size = 'M3', room = 0.2;
  let hole = holeDefaults(kind, size, room);
  let blind = 5; // the depth to go back to when "all the way through" is turned off

  // Where the hole would go: its outlines, drawn over the model.
  const ghost = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x4cc9f0, depthTest: false, transparent: true }));
  ghost.renderOrder = 20;
  ghost.frustumCulled = false;
  ghost.raycast = () => {};
  ghost.visible = false;
  scene.add(ghost);
  let on = false, queued = null;

  // What there is to cut at a side spot: { room, far, over, layerId } (see placeSideHole), or null.
  function sideMaterial(spot, all) {
    const p = [spot.x, spot.y, spot.z], n = spot.normal, inward = n.map((v) => -v);
    const body = bodyAt(p, n);
    if (!body) return null;
    const behind = (q) => faces.behind(q, n, spot.lift, body);
    const room = behind(p);
    if (!(room > 0.05)) return null;
    let far = room, over = 0;
    if (all) {
      const m = turnInto(n);
      for (const wide of [hole.diameter, HOLE_KINDS[kind].fields.includes('head') ? hole.head : hole.diameter]) {
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2, q = p.map((v, j) => v + (m[j][0] * Math.cos(a) + m[j][1] * Math.sin(a)) * wide * 0.49);
          if (wide === hole.diameter) far = Math.max(far, behind(q));
          // Inside a round hollow the material rises around the middle.
          const first = spot.round && faces.exits(q.map((v, k) => v + inward[k] * 0.05), n, spot.lift)[0];
          if (first?.out) over = Math.max(over, Math.min(first.at - 0.05, Math.max(wide / 2, spot.grip + 0.1)));
        }
      }
    }
    return { room, far, over, layerId: body.layerId, host: body.host };
  }

  function draw(spot) {
    ghost.visible = !!spot;
    if (spot) {
      const f = frame(), pts = [], m = spot.side ? turnInto(spot.normal) : [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
      const loop = (radius, sides, turn = 0) => {
        const at = (i) => { const a = (i / sides) * Math.PI * 2 + turn; const c = radius * Math.cos(a), n = radius * Math.sin(a), [x, y, z] = f.map([spot.x, spot.y, spot.z].map((v, j) => v + m[j][0] * c + m[j][1] * n)); return [x, y, z + spot.lift]; };
        for (let i = 0; i < sides; i++) pts.push(...at(i), ...at(i + 1));
      };
      loop(hole.diameter / 2, 48);
      if (HOLE_KINDS[kind].fields.includes('head')) kind === 'nut' ? loop(hole.head / 2 / Math.cos(Math.PI / 6), 6, Math.PI / 2) : loop(hole.head / 2, 48);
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
      const spot = faces.spotAt(at);
      const material = spot && (spot.side ? sideMaterial(spot) : materialAt([spot.x, spot.y], spot.z, spot.down));
      const why = !spot ? '' : !material ? 'There is nothing to cut here' : holeProblem(kind, hole, material.room);
      draw(why || !material ? null : spot);
      onText(why || (spot ? `X ${fmt(spot.x)} · Y ${fmt(spot.y)}${spot.side ? ` · ${fmt(frame().map([spot.x, spot.y, spot.z])[2])} mm up` : ''}${spot.middle ? ' · the middle' : ''} · Shift: whole mm` : hint()));
    });
  }
  function click(e) {
    const spot = faces.spotAt(e);
    if (!spot) { onText(hint(), 'Click a face of the model to put a hole there', true); return; }
    const material = spot.side ? sideMaterial(spot, true) : null;
    const r = spot.side ? (material ? placeSideHole(kind, size, hole, { point: [spot.x, spot.y, spot.z], normal: spot.normal, ...material }) : { ok: false, text: 'There is nothing to cut here' }) : placeHole(kind, size, hole, [spot.x, spot.y], spot.z, spot.down);
    draw(null);
    onText(hint(), r.text, !r.ok);
  }
  const hint = () => 'Click a face to cut the hole straight into it · Shift: whole mm · Esc leaves';

  function show(v) {
    on = v;
    if (!on) draw(null);
  }
  dom.addEventListener('pointerleave', () => { if (on) draw(null); });

  // ---------- the settings, in the side panel ----------
  const FIELDS = {
    diameter: ['Hole Ø', 'How wide the hole is'],
    head: ['Head Ø', 'How wide the part for the head is'],
    headDeep: ['Head depth', 'How deep the head goes in'],
    depth: ['Depth', 'How deep the hole goes'],
    pitch: ['Pitch', 'From one turn of the thread to the next. The bolt must have the same'],
    room: ['Extra room', 'How much wider the hole is than the bolt, on every side. More if it turns too stiffly, less if it wobbles'],
  };
  function render(panel, { sectionHead, note, pickRow, numRow, again }) {
    sectionHead('Hole');
    const reset = () => { hole = holeDefaults(kind, size, room); again(); };
    panel.append(pickRow('For', 'What goes in the hole', Object.fromEntries(Object.entries(HOLE_KINDS).map(([k, v]) => [k, v.label])), kind, (v) => {
      kind = v;
      const sizes = HOLE_KINDS[kind].sizes;
      if (sizes && !sizes.includes(size)) size = kind === 'magnet' ? '6 × 2' : kind === 'thread' ? 'M8' : 'M3';
      reset();
    }));
    const { sizes, fields } = HOLE_KINDS[kind];
    if (sizes) {
      panel.append(pickRow('Size', kind === 'magnet' ? 'The magnet: width × height in mm' : 'The screw\'s thread', Object.fromEntries(sizes.map((s) => [s, kind === 'magnet' ? `${s} mm` : s])), size, (v) => { size = v; reset(); }));
      if (!fields.includes('room') && kind !== 'insert') {
        panel.append(numRow('Extra room', 'Added to every size, because printed holes come out a little small. More for a looser fit.', room, 'mm', (v) => { room = Math.max(0, v); reset(); }, { step: '0.05' }));
      }
    }
    for (const f of fields) {
      if (f === 'depth') continue;
      const [label, title] = kind === 'nut' && f === 'head' ? ['Nut width', 'Across its flat sides'] : kind === 'nut' && f === 'headDeep' ? ['Nut depth', 'How deep the nut goes in'] : FIELDS[f];
      panel.append(numRow(label, title, hole[f], 'mm', (v) => { hole[f] = v; again(); }, { step: f === 'room' ? '0.05' : '0.1' }));
    }
    const through = Object.assign(document.createElement('input'), { type: 'checkbox', checked: hole.depth === null });
    through.addEventListener('change', () => {
      if (through.checked) { blind = hole.depth; hole.depth = null; } else hole.depth = blind;
      again();
    });
    const label = Object.assign(document.createElement('label'), { className: 'mini-check', title: 'Through the whole object, in every color' });
    label.append(through, document.createTextNode(' All the way through'));
    panel.append(label);
    if (hole.depth !== null) panel.append(numRow(...FIELDS.depth, hole.depth, 'mm', (v) => { hole.depth = v; again(); }, { step: '0.5' }));
    const problem = holeProblem(kind, hole);
    if (problem) note(problem, true);
    else {
      note('Click any face to cut it straight in: tops, sides, slopes or round sides. It goes along with the object. A hole is made of cutters: use Select (Q) to move, repeat or delete it.');
      if (kind === 'thread') note(hole.pitch < FINE ? 'A thread this fine seldom prints well: a heat-set insert holds better.' : 'For a printed bolt (Add: Ready-made…) or a bought one. Print the hole standing up.');
      if (kind === 'insert') note('Inserts differ between makers: check the hole size yours asks for.');
    }
  }
  return { move, click, show, hint, render };
}
