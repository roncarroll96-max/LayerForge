import { expect, test } from 'vitest';
import { appState } from '../../src/core/appState.js';
import { parseProject, serializeProject } from '../../src/io/projectFile.js';
import { addMesh, getMesh } from '../../src/core/meshStore.js';
import { openDoc, shape } from './helpers.js';

const saved = () => JSON.parse(serializeProject(appState.doc));

test('a saved project opens the same', () => {
  const square = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
  openDoc([
    shape('a', { params: { cornerRadius: 3 }, edge: { kind: 'fillet', size: 0.5, where: 'top' }, rotation: 15 }),
    shape('b', { layer: 1, lift: 1, ownThickness: 4, tilt: { x: 10, y: 0 }, groupId: 'g', colorId: 'red' }),
    shape('c', { layer: 1, type: 'region', params: { pieces: [{ outer: square, holes: [square.map(([x, y]) => [x / 2, y / 2])] }] } }),
    shape('grip', { type: 'ellipse', params: { grip: { kind: 'dents', count: 8, depth: 1.5 } } }),
    shape('w', { on: 't', type: 'region', params: { pieces: [{ outer: square, holes: [] }] }, tilt: { x: 90, y: 0 }, onFace: { style: 'flush', r: -12.5, slope: 5, turn: -90 } }),
    shape('t', { type: 'ellipse', cut: true, thread: { style: 'jar', pitch: 3, room: 0.2, lead: 'top' } }),
    shape('d', { cut: true, groupId: 'g', stroke: { width: 1, colorId: 'black', align: 'inside', join: 'round' } }),
  ], { layers: [[2], [1, { inlay: true }]], groups: { g: { name: 'G', parentId: null } } });
  appState.doc.faceDown = true;
  const before = structuredClone(appState.doc);
  for (const indent of [2, 0]) { // the project file, and the recovery copy
    const { doc, skipped } = parseProject(serializeProject(appState.doc, indent), 'x.lfp');
    expect(skipped).toEqual([]);
    expect(doc.shapes).toMatchObject(before.shapes);
    expect(doc.layers.map((l) => [l.id, l.thickness, l.inlay])).toEqual(before.layers.map((l) => [l.id, l.thickness, l.inlay]));
    expect(doc.groups).toEqual(before.groups);
    expect(doc.faceDown).toBe(true);
  }
});

test('imported models are saved with the project', () => {
  const meshId = addMesh(new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10]), new Uint32Array([0, 2, 1, 0, 1, 3, 1, 2, 3, 0, 3, 2]));
  const outer = [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5]];
  openDoc([shape('m', { type: 'mesh', params: { meshId, natural: { w: 10, h: 10, d: 10 }, pieces: [{ outer, holes: [] }] } })]);
  const { doc, skipped } = parseProject(serializeProject(appState.doc));
  expect(skipped).toEqual([]);
  expect([...getMesh(doc.shapes[0].params.meshId).positions]).toEqual([0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10]);
});

test('a damaged shape is skipped and named; the rest opens', () => {
  openDoc([shape('good'), shape('bad')]);
  const data = saved();
  data.shapes[1].width = null;
  const { doc, skipped } = parseProject(JSON.stringify(data));
  expect(doc.shapes.map((s) => s.id)).toEqual(['good']);
  expect(skipped).toEqual(['bad']);
});

test('files that can\'t be opened say why', () => {
  openDoc([]);
  expect(() => parseProject('hello')).toThrow(/not a LayerForge project/);
  expect(() => parseProject('{"format":"other"}')).toThrow(/not a LayerForge project/);
  expect(() => parseProject(JSON.stringify({ ...saved(), formatVersion: 999 }))).toThrow(/newer LayerForge/);
});
