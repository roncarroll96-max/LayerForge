// CAD engine worker. Loads OpenCascade (via replicad) off the main thread so the UI never freezes,
// then answers build requests with triangle meshes ready for Three.js.
import opencascade from 'replicad-opencascadejs';
import wasmUrl from 'replicad-opencascadejs/wasm?url';
import { setOC, drawRoundedRectangle, makeCylinder, measureVolume } from 'replicad';

const log = (...a) => console.info('[LayerForge] cadWorker:', ...a);

let ready = null;

function loadEngine() {
  if (!ready) {
    const t0 = performance.now();
    ready = opencascade({ locateFile: () => wasmUrl }).then((oc) => {
      setOC(oc);
      const ms = Math.round(performance.now() - t0);
      log(`engine loaded in ${ms} ms`);
      return ms;
    });
  }
  return ready;
}

// Convert a replicad shape into transferable typed arrays.
function toMesh(shape, colorId) {
  const m = shape.mesh({ tolerance: 0.02, angularTolerance: 0.1 });
  return {
    colorId,
    vertices: new Float32Array(m.vertices),
    normals: new Float32Array(m.normals),
    triangles: new Uint32Array(m.triangles),
  };
}

// Sample part: rounded plate with a keychain hole and filleted top edges, plus a raised
// second-color layer sitting on top, the basic multi-color stack LayerForge is built around.
function buildTestPart() {
  const T = {};
  let t = performance.now();

  const plateThickness = 4;
  let plate = drawRoundedRectangle(60, 40, 8).sketchOnPlane('XY').extrude(plateThickness);
  plate = plate.cut(makeCylinder(3.5, plateThickness + 2, [-22, 0, -1]));
  plate = plate.fillet(1.2, (e) => e.inPlane('XY', plateThickness));

  const layer = drawRoundedRectangle(34, 22, 4)
    .translate([6, 0])
    .sketchOnPlane('XY', plateThickness)
    .extrude(1.6);
  T.buildMs = performance.now() - t;

  t = performance.now();
  const parts = [toMesh(plate, 'black'), toMesh(layer, 'orange')];
  T.meshMs = performance.now() - t;

  const volume = measureVolume(plate) + measureVolume(layer);
  const triangles = parts.reduce((n, p) => n + p.triangles.length / 3, 0);
  return { parts, stats: { buildMs: Math.round(T.buildMs), meshMs: Math.round(T.meshMs), volume, triangles } };
}

self.onmessage = async (ev) => {
  const { id, type } = ev.data;
  try {
    if (type === 'init') {
      const loadMs = await loadEngine();
      self.postMessage({ id, ok: true, result: { loadMs } });
    } else if (type === 'buildTest') {
      await loadEngine();
      const result = buildTestPart();
      const transfer = result.parts.flatMap((p) => [p.vertices.buffer, p.normals.buffer, p.triangles.buffer]);
      self.postMessage({ id, ok: true, result }, transfer);
    } else {
      throw new Error(`Unknown request: ${type}`);
    }
  } catch (err) {
    console.error('[LayerForge] cadWorker:', err);
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};
