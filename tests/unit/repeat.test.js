import { describe, expect, test } from 'vitest';
import { appState } from '../../src/core/appState.js';
import { getShape, selectAll, setSelection, undo } from '../../src/core/document.js';
import { repeatProblem, repeatSelected } from '../../src/core/repeat.js';
import { openDoc, shape } from './helpers.js';

const grid = (more) => ({ kind: 'grid', across: 3, down: 1, stepX: 25, stepY: 25, ...more });
const circle = (more) => ({ kind: 'circle', count: 4, center: [0, 0], radius: 30, angle: 360, turn: true, ...more });
const spots = () => appState.doc.shapes.map((s) => [s.x, s.y, s.rotation].map((v) => Math.round(v * 100) / 100 + 0));

describe('rows and grids', () => {
  test('a row', () => {
    openDoc([shape('a')]); selectAll();
    expect(repeatSelected(grid())).toMatch(/3 in total/);
    expect(spots()).toEqual([[0, 0, 0], [25, 0, 0], [50, 0, 0]]);
    expect(appState.selection).toHaveLength(3);
  });

  test('a grid, running left and up', () => {
    openDoc([shape('a')]); selectAll();
    repeatSelected(grid({ across: 2, down: 2, stepX: -30, stepY: 10 }));
    expect(spots()).toEqual([[0, 0, 0], [-30, 0, 0], [0, 10, 0], [-30, 10, 0]]);
  });
});

describe('circles', () => {
  test('all the way round, turning along', () => {
    openDoc([shape('a', { x: 30 })]); selectAll();
    repeatSelected(circle());
    expect(spots()).toEqual([[30, 0, 0], [0, 30, 90], [-30, 0, 180], [0, -30, -90]]);
  });

  test('part of the way includes both ends; copies can stay upright', () => {
    openDoc([shape('a', { x: 30 })]); selectAll();
    repeatSelected(circle({ count: 3, angle: 180, turn: false }));
    expect(spots()).toEqual([[30, 0, 0], [0, 30, 0], [-30, 0, 0]]);
  });

  test('a new radius moves the original too, and from the middle it goes right', () => {
    openDoc([shape('a')]); selectAll();
    repeatSelected(circle({ count: 2, radius: 12 }));
    expect(spots()).toEqual([[12, 0, 0], [-12, 0, 180]]);
    undo();
    expect(spots()).toEqual([[0, 0, 0]]);
  });

  test('several shapes turn as one', () => {
    openDoc([shape('a', { x: 30, y: 0, width: 10, height: 10 }), shape('b', { x: 40, y: 0, width: 10, height: 10 })]); selectAll();
    repeatSelected(circle({ count: 2, radius: 35 }));
    expect(spots().slice(2)).toEqual([[-30, 0, 180], [-40, 0, 180]]);
  });
});

test('one undo takes all the copies away, and heights and cutters are kept', () => {
  openDoc([shape('a', { layer: 1, lift: 2, cut: true }), shape('other')], { layers: [[2], [1]] });
  setSelection(['a']);
  repeatSelected(grid({ across: 5 }));
  const copies = appState.doc.shapes.filter((s) => s.id !== 'other');
  expect(copies).toHaveLength(5);
  for (const s of copies) expect([s.lift, s.cut, s.layerId, s.z]).toEqual([2, true, getShape('a').layerId, 4]);
  undo();
  expect(appState.doc.shapes.map((s) => s.id).sort()).toEqual(['a', 'other']);
});

test('each copy of a group is a group of its own', () => {
  openDoc([shape('a', { groupId: 'g' }), shape('b', { groupId: 'g' })], { groups: { g: { name: 'Pair', parentId: null } } });
  selectAll();
  repeatSelected(grid());
  expect(Object.keys(appState.doc.groups)).toHaveLength(3);
  expect(new Set(appState.doc.shapes.map((s) => s.groupId)).size).toBe(3);
  expect(new Set(Object.values(appState.doc.groups).map((g) => g.name)).size).toBe(3);
});

test('settings that make no sense are explained and change nothing', () => {
  openDoc([shape('a')]); selectAll();
  for (const [bad, why] of [
    [grid({ across: 1 }), /at least 2/], [grid({ across: 2.5 }), /whole number/], [grid({ stepX: 0 }), /same place/], [grid({ stepX: NaN }), /every number/],
    [grid({ across: 100, down: 100 }), /10000 shapes/], [circle({ radius: 0 }), /radius/], [circle({ angle: 0 }), /angle/],
  ]) {
    expect(repeatProblem(bad, 1)).toMatch(why);
    expect(repeatSelected(bad)).toMatch(why);
  }
  expect(appState.doc.shapes).toHaveLength(1);
});
