import { expect, test } from 'vitest';
import { changeDoc, getShape, undo, updateShapes } from '../../src/core/document.js';
import { openDoc, shape } from './helpers.js';

const span = (id) => { const s = getShape(id); return [s.z, s.z + s.thickness]; };

test('layers stack, and shapes take their layer\'s height', () => {
  openDoc([shape('a'), shape('b', { layer: 1 }), shape('c', { layer: 2 })], { layers: [[2], [1], [0.6]] });
  expect(span('a')).toEqual([0, 2]);
  expect(span('b')).toEqual([2, 3]);
  expect(span('c')).toEqual([3, 3.6]);
});

test('an inlay sinks into the layer below, and the next layer rests on top of both', () => {
  openDoc([shape('a'), shape('b', { layer: 1 }), shape('c', { layer: 2 })], { layers: [[3], [1, { inlay: true }], [1]] });
  expect(span('b')).toEqual([2, 3]);
  expect(span('c')).toEqual([3, 4]);
});

test('own thickness and lift', () => {
  openDoc([shape('a', { ownThickness: 5 }), shape('b', { layer: 1, lift: 1.5 })], { layers: [[2], [1]] });
  expect(span('a')).toEqual([0, 5]);
  expect(span('b')).toEqual([3.5, 4.5]);
});

test('heights follow every edit, and undo', () => {
  openDoc([shape('a'), shape('b', { layer: 1 })], { layers: [[2], [1]] });
  changeDoc((doc) => { doc.layers[0].thickness = 5; });
  expect(span('a')).toEqual([0, 5]);
  expect(span('b')).toEqual([5, 6]);
  updateShapes(['b'], (s) => { s.lift = 2; });
  expect(span('b')).toEqual([7, 8]);
  undo(); undo();
  expect(span('b')).toEqual([2, 3]);
});

test('only a cutter may go below the plate', () => {
  openDoc([shape('a', { lift: -4 }), shape('b', { lift: -4, cut: true })]);
  expect(getShape('a').z).toBe(0);
  expect(getShape('b').z).toBe(-4);
});
