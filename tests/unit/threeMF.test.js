import { expect, test } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { build3MF } from '../../src/io/threeMF.js';

const part = (name, hex) => ({ name, hex, positions: new Float32Array([0, 0, 0, 1e-7, 0.12345, 0, 10.5, 0, 0, 0, 0, 1]), triangles: new Uint32Array([0, 1, 2, 0, 3, 1, 1, 3, 2, 0, 2, 3]) });
const files = unzipSync(build3MF([part('Red & "Bold" <1>', '#d32f2f'), part('White', '#ffffff')], { title: 'A & B' }));
const model = strFromU8(files['3D/3dmodel.model']);

test('has the files a slicer looks for', () => {
  expect(Object.keys(files)).toEqual(expect.arrayContaining(['[Content_Types].xml', '_rels/.rels', '3D/3dmodel.model', 'Metadata/model_settings.config']));
});

test('one part per filament, with its color', () => {
  expect(model.match(/<mesh>/g)).toHaveLength(2);
  expect(model.match(/<triangle /g)).toHaveLength(8);
  expect(model).toContain('displaycolor="#D32F2FFF"');
});

test('names are escaped and numbers plain', () => {
  expect(model).toContain('Red &amp; &quot;Bold&quot; &lt;1&gt;');
  expect(model).not.toMatch(/="-?[\d.]+e[-+]?\d+"/); // slicers may not read 1e-7
  expect(model).toMatch(/="0\.123[45]"/);
});
