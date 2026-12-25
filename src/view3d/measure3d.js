// The Measure tool of the 3D view (M): point at an edge to see its length (a circle: its diameter),
// click two points for the distance between them. Points catch on corners and edges. Two circles
// are measured from center to center, two parallel edges straight across.
import * as THREE from 'three';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { distance, edgeAt, findEdges, joined } from './edges.js';

const CATCH = 9; // px: how near the pointer a corner or edge catches
const fmt = (v) => String(Math.round(v * 100) / 100);
const mm = (v) => `${fmt(v)} mm`;

export function describeEdge(e) {
  if (e.kind === 'circle') return `Ø ${mm(e.radius * 2)}`;
  if (e.kind === 'arc') return `radius ${mm(e.radius)} · ${mm(e.length)} long`;
  return `${mm(e.length)} long`;
}

// From one picked spot to another: { from, to, distance, title }. A pick: { point, edge }.
export function between(a, b) {
  const circles = [a, b].map((p) => p.edge?.kind === 'circle');
  if (circles[0] && circles[1] && distance(a.edge.center, b.edge.center) > 1e-3) {
    return result(a.edge.center, b.edge.center, 'center to center');
  }
  if (a.edge?.kind === 'line' && b.edge?.kind === 'line') {
    const [p, q] = a.edge.points, d = q.map((v, i) => (v - p[i]) / a.edge.length);
    const [r, s] = b.edge.points, e = s.map((v, i) => (v - r[i]) / b.edge.length);
    if (Math.abs(d[0] * e[0] + d[1] * e[1] + d[2] * e[2]) > 0.99999) {
      // The foot of b's spot on a's line: straight across from it.
      const t = b.point.reduce((n, v, i) => n + (v - p[i]) * d[i], 0);
      const foot = p.map((v, i) => v + d[i] * t);
      if (distance(foot, b.point) > 1e-3) return result(foot, b.point, 'between the edges');
    }
  }
  return result(a.point, b.point, '');
}
const result = (from, to, title) => ({ from, to, title, distance: distance(from, to) });

export function initMeasure(viewport, { rayFrom, onText }) {
  const { scene, camera, dom, partsGroup, section } = viewport.internals;
  let first = null, second = null; // picks: { point, edge, lift, kind }
  let hover = null, queued = null;

  // Drawn over the model: thick lines and round marks that keep their size on screen.
  const group = new THREE.Group();
  group.visible = false;
  scene.add(group);
  const lineOf = (color, linewidth) => {
    const line = new LineSegments2(new LineSegmentsGeometry(), new LineMaterial({ color, linewidth, depthTest: false, transparent: true }));
    line.renderOrder = 20;
    line.frustumCulled = false;
    line.raycast = () => {};
    group.add(line);
    return line;
  };
  const edgeLine = lineOf(0x4cc9f0, 4), distLine = lineOf(0xffffff, 2.5);
  const dots = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color: 0xffffff, size: 9, sizeAttenuation: false, depthTest: false, transparent: true, map: disc(), alphaTest: 0.3 }));
  dots.renderOrder = 21;
  dots.frustumCulled = false;
  group.add(dots);

  const label = document.createElement('div');
  label.className = 'measure-label';
  label.hidden = true;
  dom.parentElement.appendChild(label);
  let labelAt = null;
  scene.onAfterRender = () => {
    if (!labelAt || !group.visible) { label.hidden = true; return; }
    const v = new THREE.Vector3(...labelAt).project(camera);
    label.hidden = v.z > 1;
    label.style.left = `${((v.x + 1) / 2) * dom.clientWidth}px`;
    label.style.top = `${((1 - v.y) / 2) * dom.clientHeight}px`;
  };

  const shown = (p, lift) => [p[0], p[1], p[2] + lift]; // where a point is with layers pulled apart
  const setLine = (line, pts) => {
    line.geometry.dispose();
    line.geometry = new LineSegmentsGeometry();
    line.visible = pts.length > 0;
    if (pts.length) line.geometry.setPositions(pts.flat());
  };

  function draw() {
    const pick = second || hover;
    const edges = [first, second, second ? null : hover].filter((p) => p?.edge);
    setLine(edgeLine, edges.flatMap(({ edge, lift }) => {
      const pts = edge.kind === 'circle' ? [...edge.points, edge.points[0]] : edge.points;
      return pts.slice(1).flatMap((p, i) => [shown(pts[i], lift), shown(p, lift)]);
    }));
    const m = first && pick ? between(first, pick) : null;
    // Seen from a's end and b's end, each on its own (maybe lifted) layer.
    const ends = m ? [shown(m.from, first.lift), shown(m.to, pick.lift)] : [];
    setLine(distLine, m && m.distance > 1e-6 ? ends : []);
    const marks = m ? ends : [first, hover].filter(Boolean).map((p) => shown(p.edge?.kind === 'circle' ? p.edge.center : p.point, p.lift));
    dots.geometry.dispose();
    dots.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(marks.flat(), 3));

    let main = '', more = '';
    if (m && m.distance > 1e-6) {
      const d = m.to.map((v, i) => Math.abs(v - m.from[i]));
      main = mm(m.distance);
      more = [m.title, d.filter((v) => v > 0.005).length > 1 ? `X ${fmt(d[0])} · Y ${fmt(d[1])} · Z ${fmt(d[2])}` : ''].filter(Boolean).join(' · ');
      labelAt = ends[0].map((v, i) => (v + ends[1][i]) / 2);
    } else if (pick?.edge || first?.edge) {
      const p = pick?.edge ? pick : first;
      main = describeEdge(p.edge);
      labelAt = shown(p.point, p.lift);
    } else labelAt = null;
    label.replaceChildren(Object.assign(document.createElement('strong'), { textContent: main }));
    if (more) label.append(Object.assign(document.createElement('span'), { textContent: more }));
    viewport.requestRender();
    return [main, more].filter(Boolean).join(' · ');
  }

  // ---------- what is under the pointer ----------
  // Edges are found the first time a part is pointed at, and kept with it.
  function edgesOf(mesh) {
    if (!mesh.userData.edges) {
      const { list, positions, triangles } = joined(mesh);
      const edges = findEdges(positions, triangles);
      for (const m of list) m.userData.edges = edges;
    }
    return mesh.userData.edges;
  }

  function pickAt(e) {
    const parts = partsGroup.children.filter((m) => !m.userData.ghost); // cutters print nothing
    const hit = section.firstHit(rayFrom(e), parts);
    const r = dom.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    const m4 = new THREE.Matrix4(), w = r.width / 2, h = r.height / 2;
    const found = [], looked = new Set();
    for (const mesh of parts) {
      if (!nearPointer(mesh, e)) continue;
      mesh.updateMatrixWorld();
      // The part's own edges, and where the section view cuts through it.
      for (const edges of [edgesOf(mesh), section.edgesOf(mesh)]) if (edges && !looked.has(edges)) { looked.add(edges); look(mesh, edges); }
    }
    function look(mesh, edges) {
      const lift = mesh.position.z;
      const there = (p) => section.shows(spot.set(...shown(p, lift)), 0.005);
      const k = m4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(mesh.matrixWorld).elements;
      const n = edges.points.length;
      const xs = new Float32Array(n), ys = new Float32Array(n), ws = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const [x, y, z] = edges.points[i];
        const d = k[3] * x + k[7] * y + k[11] * z + k[15];
        ws[i] = d;
        xs[i] = ((k[0] * x + k[4] * y + k[8] * z + k[12]) / d + 1) * w;
        ys[i] = (1 - (k[1] * x + k[5] * y + k[9] * z + k[13]) / d) * h;
      }
      for (const i of edges.corners) {
        const d = Math.hypot(xs[i] - px, ys[i] - py);
        if (ws[i] > 0 && d < CATCH && there(edges.points[i])) found.push({ kind: 'corner', score: d - CATCH, point: edges.points[i], lift });
      }
      for (let s = 0; s < edges.segments.length; s++) {
        const [a, b] = edges.segments[s];
        if (ws[a] <= 0 || ws[b] <= 0) continue;
        const dx = xs[b] - xs[a], dy = ys[b] - ys[a];
        const t = Math.max(0, Math.min(1, ((px - xs[a]) * dx + (py - ys[a]) * dy) / (dx * dx + dy * dy || 1)));
        const d = Math.hypot(xs[a] + dx * t - px, ys[a] + dy * t - py);
        if (d >= CATCH) continue;
        const u = (t / ws[b]) / ((1 - t) / ws[a] + t / ws[b]); // along the edge itself, not the screen
        const A = edges.points[a], B = edges.points[b];
        const point = A.map((v, i) => v + (B[i] - v) * u);
        if (there(point)) found.push({ kind: 'edge', score: d, point, lift, edges, seg: s });
      }
    }
    found.sort((a, b) => a.score - b.score);
    for (const f of found.slice(0, 12)) {
      if (!inSight(f, parts)) continue;
      return { kind: f.kind, point: f.point, lift: f.lift, edge: f.kind === 'edge' ? edgeAt(f.edges, f.seg) : null };
    }
    if (!hit) return null;
    const lift = hit.object.position.z;
    return { kind: 'face', point: [hit.point.x, hit.point.y, hit.point.z - lift], lift, edge: null };
  }

  // Skips parts whose box isn't near the pointer.
  const box = new THREE.Box3(), spot = new THREE.Vector3();
  function nearPointer(mesh, e) {
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    box.copy(mesh.geometry.boundingBox).translate(mesh.position);
    const far = camera.position.distanceTo(box.getCenter(spot)) + box.getSize(spot).length() / 2;
    box.expandByScalar((CATCH * 2 * far * Math.tan((camera.fov * Math.PI) / 360)) / dom.clientHeight);
    return rayFrom(e).ray.intersectsBox(box);
  }

  // Not hidden behind the model (in X-ray everything can be picked).
  const eye = new THREE.Raycaster();
  function inSight({ point, lift }, parts) {
    const target = new THREE.Vector3(...shown(point, lift));
    const far = camera.position.distanceTo(target);
    eye.set(camera.position, target.sub(camera.position).normalize());
    const hit = section.firstHit(eye, parts.filter((m) => !m.material.transparent));
    return !hit || hit.distance > far - Math.max(0.02, far * 5e-4);
  }

  // ---------- the tool ----------
  const HINTS = [
    'Point at an edge for its length · click two points for the distance · Esc leaves',
    'Click the second point · Esc starts over',
    'Click to measure something else · Esc clears it',
  ];
  const hint = () => HINTS[second ? 2 : first ? 1 : 0];

  function move(e) {
    // Once a frame is enough.
    if (queued) { queued = e; return; }
    queued = e;
    requestAnimationFrame(() => {
      const at = queued;
      queued = null;
      if (!group.visible || second || !at) return;
      hover = pickAt(at);
      draw();
    });
  }
  function click(e) {
    const p = pickAt(e);
    if (!p) return;
    if (!first || second) { first = p; second = null; hover = null; } else { second = p; hover = null; }
    const text = draw();
    onText(hint(), second ? `Measured: ${text}` : text);
  }
  // Clears what was measured. True if there was something.
  function clear() {
    const had = !!first;
    first = second = hover = null;
    draw();
    return had;
  }
  function show(on) {
    if (group.visible === on) return;
    group.visible = on;
    clear();
  }
  dom.addEventListener('pointerleave', () => { if (group.visible && hover) { hover = null; draw(); } });
  return { move, click, clear, show, hint };
}

function disc() {
  const c = Object.assign(document.createElement('canvas'), { width: 32, height: 32 }), g = c.getContext('2d');
  g.fillStyle = '#15171c'; g.beginPath(); g.arc(16, 16, 15, 0, 7); g.fill();
  g.fillStyle = '#fff'; g.beginPath(); g.arc(16, 16, 11, 0, 7); g.fill();
  return new THREE.CanvasTexture(c);
}
