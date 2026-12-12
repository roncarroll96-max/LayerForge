// easyCAD3D project (.e3d) import. An .e3d file is a zip holding document.json (parts with their
// 2D outlines as SVG path data in plate millimetres, colors, filament names and groups) and one
// triangle mesh per part. Flat parts come in as editable LayerForge shapes at their exact heights;
// other parts come in as meshes. Nothing is written back to the .e3d file.
import { unzipSync, strFromU8 } from 'fflate';
import { parsePathData } from './svgPath.js';
import { piecesFromRings } from '../core/shapeOps.js';
import { newId } from '../core/document.js';
import { importColor, regionShape, transformPieces } from './importCommon.js';
import { meshShapeFromTriangles } from './meshShapes.js';
import { createLogger } from '../core/log.js';

const log = createLogger('e3dImport');

function plateCenter(settings) {
  const pts = (settings?.printable_area || []).map((s) => String(s).split('x').map(Number)).filter((p) => p.length === 2 && p.every(Number.isFinite));
  if (pts.length < 3) return [128, 128];
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

function readMesh(files, base) {
  const v = files[`${base}.vertices`], t = files[`${base}.triangles`];
  if (!v || !t) return null;
  // float64 little-endian vertices, uint32 little-endian triangle indices (copy for alignment)
  const positions = new Float64Array(v.slice().buffer, 0, Math.floor(v.length / 8));
  const triangles = new Uint32Array(t.slice().buffer, 0, Math.floor(t.length / 4));
  return { positions, triangles };
}

function zLevels(positions) {
  let z0 = Infinity, z1 = -Infinity;
  const levels = new Set();
  for (let i = 2; i < positions.length; i += 3) {
    const z = positions[i];
    if (z < z0) z0 = z;
    if (z > z1) z1 = z;
    if (levels.size < 3) levels.add(Math.round(z * 1e4));
  }
  return { z0, z1, flat: levels.size === 2 };
}

// Returns { shapes, groups, warnings, title }.
export function readE3D(bytes, fileName = 'project.e3d') {
  let files;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error('This file is not a readable easyCAD3D project.');
  }
  const docEntry = files['document.json'];
  if (!docEntry) throw new Error('This easyCAD3D project has no document inside it.');
  let d;
  try {
    d = JSON.parse(strFromU8(docEntry));
  } catch {
    throw new Error('The project document inside this .e3d file is damaged.');
  }
  const parts = Array.isArray(d.parts) ? d.parts.slice() : [];
  if (!parts.length) throw new Error('This easyCAD3D project has no parts.');
  parts.sort((a, b) => (a._order ?? 0) - (b._order ?? 0));

  const [cx, cy] = plateCenter(d.project_settings);
  const names = Array.isArray(d.filament_names) ? d.filament_names : [];
  const hidden = new Set((d.visibility?.hidden || []).map(String));
  const warnings = [];
  const groups = {};
  const groupIds = new Map();
  const shapes = [];
  const colorIds = new Map();
  let skippedRole = 0, meshes = 0;

  for (const p of parts) {
    if (p.subtype && p.subtype !== 'normal_part') { skippedRole++; continue; }
    const mesh = p.mesh ? readMesh(files, p.mesh) : null;
    const filament = names[(parseInt(p.extruder, 10) || 1) - 1];
    const key = `${p.color}|${filament}`;
    if (!colorIds.has(key)) colorIds.set(key, importColor(p.color || '#808080', filament));
    const colorId = colorIds.get(key);
    const name = String(p.name || 'Part');

    let shape = null;
    const svgPaths = p._svg?.paths;
    const lv = mesh ? zLevels(mesh.positions) : null;
    if (Array.isArray(svgPaths) && svgPaths.length && lv?.flat) {
      const rings = svgPaths.flatMap((dd) => parsePathData(dd, { tolerance: 0.005 }).rings);
      const pieces = piecesFromRings(rings, p._svg.fill_rule === 'evenodd' ? 'evenodd' : 'nonzero');
      shape = regionShape(transformPieces(pieces, { from: [cx, cy] }), { name, colorId, z: lv.z0, thickness: lv.z1 - lv.z0 });
    }
    if (!shape && mesh && mesh.triangles.length) {
      shape = meshShapeFromTriangles(mesh.positions, mesh.triangles, { name, colorId, offset: [-cx, -cy, 0] });
      if (shape) meshes++;
    }
    if (!shape) { warnings.push(`${name} could not be read`); continue; }
    if (hidden.has(String(p.id))) shape.visible = false;
    if (p._group?.id) {
      if (!groupIds.has(p._group.id)) {
        const gid = newId('g');
        groupIds.set(p._group.id, gid);
        groups[gid] = { name: String(p._group.name || 'Group') };
      }
      shape.groupId = groupIds.get(p._group.id);
    }
    shapes.push(shape);
  }
  // Stack order: lowest parts first (so the 2D view draws upper parts on top), then the file's order.
  shapes.sort((a, b) => a.z - b.z || (a.z + a.thickness) - (b.z + b.thickness));
  if (skippedRole) warnings.push(`${skippedRole} negative or modifier part(s) were skipped (LayerForge doesn't have those yet)`);
  if (meshes) warnings.push(`${meshes} part(s) that aren't flat came in as meshes`);
  log.info(`read ${fileName}: ${shapes.length} shape(s), ${Object.keys(groups).length} group(s)`, warnings);
  return { shapes, groups, warnings, title: fileName.replace(/\.e3d$/i, '') };
}
