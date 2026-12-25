// The Hole tool of the 3D view (H): choose a hole in the side panel, click a flat face to cut it
// there. core/holes.js knows the sizes and makes the cutters.
import * as THREE from 'three';
import { appState } from '../core/appState.js';
import { isShown } from '../core/layers.js';
import { isCutter, solidBBox } from '../core/geometry.js';
import { HOLE_KINDS, holeDefaults, holeProblem, materialAt, placeHole } from '../core/holes.js';

const CATCH = 9; // px: how near the middle of an object catches
const fmt = (v) => String(Math.round(v * 100) / 100);

export function initHoles(viewport, { rayFrom, frame, onText }) {
  const { scene, camera, dom, partsGroup, section } = viewport.internals;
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

  // The spot under the pointer: { x, y, z, down, lift, middle } in the design, or null.
  function spotAt(e) {
    const hit = section.firstHit(rayFrom(e), partsGroup.children.filter((m) => !m.userData.ghost));
    if (!hit || hit.cut || Math.abs(hit.normal.z) < 0.999) return null;
    const f = frame(), lift = hit.object.position.z;
    const [x, y, z] = f.map([hit.point.x, hit.point.y, hit.point.z - lift]);
    const spot = { x, y, z, down: hit.normal.z > 0 !== f.flip, lift, middle: false };
    if (e.shiftKey) return { ...spot, x: Math.round(x), y: Math.round(y) };
    const at = e.altKey ? null : middleNear(spot, e, f);
    return at ? { ...spot, x: at[0], y: at[1], middle: true } : { ...spot, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
  }
  // The middle of an object close by (also of another hole, to put one over it).
  function middleNear(spot, e, f) {
    const r = dom.getBoundingClientRect();
    let best = null, near = CATCH;
    for (const s of appState.doc.shapes) {
      if (!isShown(s) || isCutter(s)) continue;
      const b = solidBBox([s]);
      if (!b) continue;
      const c = [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];
      const [wx, wy, wz] = f.map([...c, spot.z]);
      const v = new THREE.Vector3(wx, wy, wz + spot.lift).project(camera);
      const d = Math.hypot(((v.x + 1) / 2) * r.width - (e.clientX - r.left), ((1 - v.y) / 2) * r.height - (e.clientY - r.top));
      if (d < near) { near = d; best = c; }
    }
    return best;
  }

  function draw(spot) {
    ghost.visible = !!spot;
    if (spot) {
      const f = frame(), pts = [];
      const loop = (radius, sides, turn = 0) => {
        const at = (i) => { const a = (i / sides) * Math.PI * 2 + turn; const [x, y, z] = f.map([spot.x + radius * Math.cos(a), spot.y + radius * Math.sin(a), spot.z]); return [x, y, z + spot.lift]; };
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
      const spot = spotAt(at);
      const material = spot && materialAt([spot.x, spot.y], spot.z, spot.down);
      const why = !spot ? '' : !material ? 'Click a flat face' : material.model ? 'Imported models can\'t be cut yet' : holeProblem(kind, hole, material.room);
      draw(why || !material ? null : spot);
      onText(why || (spot ? `X ${fmt(spot.x)} · Y ${fmt(spot.y)}${spot.middle ? ' · the middle' : ''} · Shift: whole mm` : hint()));
    });
  }
  function click(e) {
    const spot = spotAt(e);
    if (!spot) { onText(hint(), 'Click a flat top or underside to put a hole there', true); return; }
    const r = placeHole(kind, size, hole, [spot.x, spot.y], spot.z, spot.down);
    draw(null);
    onText(hint(), r.text, !r.ok);
  }
  const hint = () => 'Click a flat face to cut the hole there · Shift: whole mm · Esc leaves';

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
  };
  function render(panel, { sectionHead, note, pickRow, numRow, again }) {
    sectionHead('Hole');
    const reset = () => { hole = holeDefaults(kind, size, room); again(); };
    panel.append(pickRow('For', 'What goes in the hole', Object.fromEntries(Object.entries(HOLE_KINDS).map(([k, v]) => [k, v.label])), kind, (v) => {
      kind = v;
      const sizes = HOLE_KINDS[kind].sizes;
      if (sizes && !sizes.includes(size)) size = kind === 'magnet' ? '6 × 2' : 'M3';
      reset();
    }));
    const { sizes, fields } = HOLE_KINDS[kind];
    if (sizes) {
      panel.append(pickRow('Size', kind === 'magnet' ? 'The magnet: width × height in mm' : 'The screw\'s thread', Object.fromEntries(sizes.map((s) => [s, kind === 'magnet' ? `${s} mm` : s])), size, (v) => { size = v; reset(); }));
      if (kind !== 'insert') {
        panel.append(numRow('Extra room', 'Added to every size, because printed holes come out a little small. More for a looser fit.', room, 'mm', (v) => { room = Math.max(0, v); reset(); }, { step: '0.05' }));
      }
    }
    for (const f of fields) {
      if (f === 'depth') continue;
      const [label, title] = kind === 'nut' && f === 'head' ? ['Nut width', 'Across its flat sides'] : kind === 'nut' && f === 'headDeep' ? ['Nut depth', 'How deep the nut goes in'] : FIELDS[f];
      panel.append(numRow(label, title, hole[f], 'mm', (v) => { hole[f] = v; again(); }, { step: '0.1' }));
    }
    const through = Object.assign(document.createElement('input'), { type: 'checkbox', checked: hole.depth === null });
    through.addEventListener('change', () => {
      if (through.checked) { blind = hole.depth; hole.depth = null; } else hole.depth = blind;
      again();
    });
    const label = Object.assign(document.createElement('label'), { className: 'mini-check', title: 'Through everything that is there, in every color' });
    label.append(through, document.createTextNode(' All the way through'));
    panel.append(label);
    if (hole.depth !== null) panel.append(numRow(...FIELDS.depth, hole.depth, 'mm', (v) => { hole.depth = v; again(); }, { step: '0.5' }));
    const problem = holeProblem(kind, hole);
    if (problem) note(problem, true);
    else {
      note('Click a flat top or underside to cut it there. A hole is made of cutters: use Select (Q) to move, repeat or delete it.');
      if (kind === 'insert') note('Inserts differ between makers: check the hole size yours asks for.');
    }
  }
  return { move, click, show, hint, render };
}
