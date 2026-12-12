// Multi-color 3MF writer.
// One object with one part per filament color:
//   - core 3MF: each part's mesh, plus a base material carrying its display color
//   - Metadata/model_settings.config: part names and filament (extruder) numbers in the layout
//     Bambu Studio, OrcaSlicer and ElegooSlicer read, so parts land on the right filament slots.
import { zipSync, strToU8 } from 'fflate';

const xmlEscape = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const n = (v) => {
  const s = v.toFixed(4);
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
};

// parts: [{ name, hex, positions: Float32Array, triangles: Uint32Array }] (filament order = array order)
// options: { title, appName, offset: [x, y] } — offset moves plate-centred coordinates onto the bed.
export function build3MF(parts, { title = 'LayerForge design', appName = 'LayerForge', offset = [0, 0] } = {}) {
  const materialsId = 1;
  const firstPartId = 2;
  const assemblyId = firstPartId + parts.length;

  const model = [];
  model.push('<?xml version="1.0" encoding="UTF-8"?>');
  model.push('<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">');
  model.push(`<metadata name="Application">${xmlEscape(appName)}</metadata>`);
  model.push(`<metadata name="Title">${xmlEscape(title)}</metadata>`);
  model.push(`<metadata name="CreationDate">${new Date().toISOString().slice(0, 10)}</metadata>`);
  model.push('<resources>');
  model.push(`<basematerials id="${materialsId}">`);
  for (const p of parts) model.push(`<base name="${xmlEscape(p.name)}" displaycolor="${p.hex.toUpperCase()}FF"/>`);
  model.push('</basematerials>');

  parts.forEach((p, i) => {
    model.push(`<object id="${firstPartId + i}" type="model" name="${xmlEscape(p.name)}" pid="${materialsId}" pindex="${i}">`);
    model.push('<mesh><vertices>');
    const v = p.positions;
    const verts = new Array(v.length / 3);
    for (let k = 0; k < verts.length; k++) verts[k] = `<vertex x="${n(v[k * 3])}" y="${n(v[k * 3 + 1])}" z="${n(v[k * 3 + 2])}"/>`;
    model.push(verts.join(''));
    model.push('</vertices><triangles>');
    const t = p.triangles;
    const tris = new Array(t.length / 3);
    for (let k = 0; k < tris.length; k++) tris[k] = `<triangle v1="${t[k * 3]}" v2="${t[k * 3 + 1]}" v3="${t[k * 3 + 2]}"/>`;
    model.push(tris.join(''));
    model.push('</triangles></mesh></object>');
  });

  model.push(`<object id="${assemblyId}" type="model" name="${xmlEscape(title)}"><components>`);
  parts.forEach((p, i) => model.push(`<component objectid="${firstPartId + i}"/>`));
  model.push('</components></object>');
  model.push('</resources>');
  model.push(`<build><item objectid="${assemblyId}" transform="1 0 0 0 1 0 0 0 1 ${n(offset[0])} ${n(offset[1])} 0" printable="1"/></build>`);
  model.push('</model>');

  const settings = [];
  settings.push('<?xml version="1.0" encoding="UTF-8"?>');
  settings.push('<config>');
  settings.push(`  <object id="${assemblyId}">`);
  settings.push(`    <metadata key="name" value="${xmlEscape(title)}"/>`);
  settings.push('    <metadata key="extruder" value="1"/>');
  parts.forEach((p, i) => {
    settings.push(`    <part id="${firstPartId + i}" subtype="normal_part">`);
    settings.push(`      <metadata key="name" value="${xmlEscape(p.name)}"/>`);
    settings.push(`      <metadata key="extruder" value="${i + 1}"/>`);
    settings.push('    </part>');
  });
  settings.push('  </object>');
  settings.push('</config>');

  const contentTypes = '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>'
    + '<Default Extension="config" ContentType="text/xml"/>'
    + '</Types>';
  const rels = '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>'
    + '</Relationships>';

  return zipSync({
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rels),
    '3D/3dmodel.model': strToU8(model.join('\n')),
    'Metadata/model_settings.config': strToU8(settings.join('\n')),
  }, { level: 6 });
}
