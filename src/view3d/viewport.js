// 3D view: build plate, axes, lighting and the current parts. Z is up, units are mm.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createLogger } from '../core/log.js';

const log = createLogger('view3d');

export function createViewport(container, plate) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setClearColor(0x15171c);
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

  scene.add(makeBuildPlate(plate));
  scene.add(makeAxes(30));

  const partsGroup = new THREE.Group();
  scene.add(partsGroup);

  let renderQueued = false;
  function requestRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      if (controls.update()) requestRender(); // keep going while damping settles
      renderer.render(scene, camera);
    });
  }

  new ResizeObserver(() => {
    const w = container.clientWidth, h = container.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    requestRender();
  }).observe(container);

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
      const color = colorLookup(p.colorId) || '#cccccc';
      const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05 });
      partsGroup.add(new THREE.Mesh(g, mat));
    }
    log.info(`showing ${parts.length} part(s)`);
    requestRender();
  }

  requestRender();
  return { setParts, requestRender };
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
