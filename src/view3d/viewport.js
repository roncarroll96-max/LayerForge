// 3D view: build plate, axes, lighting and the current parts. Z is up, units are mm.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createSection } from './section.js';
import { createLogger } from '../core/log.js';

const log = createLogger('view3d');
// The worker's color id for cutters (see cadWorker.js: CUT_ID).
const CUT_ID = '__cut';

export function createViewport(container, plate) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, stencil: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setClearColor(0x15171c);
  renderer.localClippingEnabled = true; // for the section view
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.5, 5000);
  camera.up.set(0, 0, 1);
  camera.position.set(-120, -180, 150);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0, 0);
  controls.enableDamping = true;
  controls.addEventListener('change', requestRender);

  scene.add(new THREE.HemisphereLight(0xffffff, 0x30343c, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  sun.position.set(-150, -250, 400);
  scene.add(sun);

  let plateObj = makeBuildPlate(plate);
  scene.add(plateObj);
  scene.add(makeAxes(30));
  let currentPlate = plate;
  let xray = false;
  let lifts = new Map(); // exploded view: layerId -> mm to lift

  let renderQueued = false;
  const partsGroup = new THREE.Group();
  scene.add(partsGroup);
  const section = createSection({ scene, renderer, partsGroup, requestRender });

  function requestRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      if (!container.clientWidth) return; // not showing; fit() draws it when it comes back
      if (controls.update()) requestRender(); // keep going while damping settles
      section.prepare();
      renderer.render(scene, camera);
    });
  }

  // Fill the container at the screen's current scale. The canvas is stretched to the container
  // by CSS, so it always covers the whole view; the scale is read again on every resize and
  // whenever it changes (browser zoom, Windows display scaling, moving to another monitor), so
  // the picture stays sharp and the right size.
  function fit() {
    const w = container.clientWidth, h = container.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(window.devicePixelRatio || 1);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    requestRender();
  }
  new ResizeObserver(fit).observe(container);
  (function watchScale() {
    const mq = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    mq.addEventListener('change', () => { fit(); watchScale(); }, { once: true });
  })();

  function setParts(parts, colorLookup) {
    for (const child of partsGroup.children) {
      child.geometry.dispose();
      child.material.dispose();
    }
    partsGroup.clear();
    for (const p of parts) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(p.vertices, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(p.normals, 3));
      g.setIndex(new THREE.BufferAttribute(p.triangles, 1));
      // Cutters print nothing: they show as see-through red ghosts of what they take away.
      const ghost = p.colorId === CUT_ID;
      const color = ghost ? '#ef5b5b' : colorLookup(p.colorId) || '#cccccc';
      const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05 });
      if (ghost) Object.assign(mat, { transparent: true, opacity: 0.22, depthWrite: false });
      else applyXray(mat);
      const mesh = new THREE.Mesh(g, mat);
      mesh.userData.ghost = ghost;
      if (ghost) mesh.renderOrder = 5;
      mesh.userData.layerId = p.layerId ?? null;
      mesh.userData.body = `${p.colorId}|${p.layerId ?? ''}`; // see edges.js: joined
      mesh.position.z = lifts.get(mesh.userData.layerId) || 0;
      partsGroup.add(mesh);
    }
    log.info(`showing ${parts.length} part(s)`);
    section.update();
  }

  // X-ray: see-through parts, so hidden layers inside the model are visible.
  function applyXray(mat) {
    mat.transparent = xray;
    mat.opacity = xray ? 0.35 : 1;
    mat.depthWrite = !xray;
    mat.needsUpdate = true;
  }
  function setXray(on) {
    xray = on;
    for (const child of partsGroup.children) if (!child.userData.ghost) applyXray(child.material);
    requestRender();
  }

  // Exploded view: lift each layer's parts (an empty map puts everything back).
  function setLift(map) {
    lifts = map;
    for (const child of partsGroup.children) child.position.z = lifts.get(child.userData.layerId) || 0;
    section.update();
  }

  function setPlate(p) {
    scene.remove(plateObj);
    plateObj.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
    plateObj = makeBuildPlate(p);
    scene.add(plateObj);
    currentPlate = p;
    requestRender();
  }

  // How far what prints reaches along an axis (0 x, 1 y, 2 z): [from, to], or null when empty.
  function extent(axis) {
    const box = new THREE.Box3();
    for (const child of partsGroup.children) if (!child.userData.ghost) box.expandByObject(child);
    return box.isEmpty() ? null : [box.min.getComponent(axis), box.max.getComponent(axis)];
  }

  // Standard views, framed on the parts (or the whole plate when empty).
  function setView(name) {
    const box = new THREE.Box3().setFromObject(partsGroup);
    if (box.isEmpty()) box.set(new THREE.Vector3(-currentPlate.width / 2, -currentPlate.depth / 2, 0), new THREE.Vector3(currentPlate.width / 2, currentPlate.depth / 2, 1));
    const center = box.getCenter(new THREE.Vector3());
    const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 10);
    const dist = radius / Math.sin((camera.fov * Math.PI) / 360) * 1.1;
    const dirs = {
      top: [0, -0.001, 1], front: [0, -1, 0.001], right: [1, 0, 0.001], iso: [-0.55, -0.8, 0.65],
    };
    const d = new THREE.Vector3(...(dirs[name] || dirs.iso)).normalize();
    controls.target.copy(center);
    camera.position.copy(center).addScaledVector(d, dist);
    camera.lookAt(center);
    controls.update();
    requestRender();
  }

  requestRender();
  // For the 3D editing handles (view3d/edit3d.js).
  const internals = { scene, camera, dom: renderer.domElement, orbit: controls, partsGroup, section };
  return { setParts, requestRender, setXray, setLift, setPlate, setView, extent, section, internals };
}

function makeBuildPlate({ width, depth }) {
  const group = new THREE.Group();
  const base = new THREE.Mesh(
    new THREE.PlaneGeometry(width, depth),
    new THREE.MeshStandardMaterial({ color: 0x24282f, roughness: 0.9 }),
  );
  base.position.z = -0.05;
  group.add(base);

  // 10 mm grid lines, brighter every 50 mm.
  const minor = [], major = [];
  for (let x = -width / 2; x <= width / 2 + 0.001; x += 10) (Math.abs(x % 50) < 0.001 ? major : minor).push(x, -depth / 2, 0, x, depth / 2, 0);
  for (let y = -depth / 2; y <= depth / 2 + 0.001; y += 10) (Math.abs(y % 50) < 0.001 ? major : minor).push(-width / 2, y, 0, width / 2, y, 0);
  group.add(lines(minor, 0x343a45));
  group.add(lines(major, 0x4a5262));
  return group;
}

function makeAxes(len) {
  const g = new THREE.Group();
  g.add(lines([0, 0, 0.05, len, 0, 0.05], 0xef5b5b));
  g.add(lines([0, 0, 0.05, 0, len, 0.05], 0x4cc38a));
  g.add(lines([0, 0, 0, 0, 0, len], 0x3aa0ff));
  return g;
}

function lines(points, color) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color }));
}
