import { beforeEach, describe, expect, test, vi } from 'vitest';
import { appState } from '../../src/core/appState.js';
import {
  canRedo, canUndo, deleteSelected, duplicateSelected, getShape, moveSelectedBy, redo, selectAll, setSelection, undo, updateShapes,
} from '../../src/core/document.js';
import { copySelected, cutSelected, pasteShapes } from '../../src/core/clipboard.js';
import { openDoc, shape } from './helpers.js';

const ids = () => appState.doc.shapes.map((s) => s.id);
const xy = (id) => [getShape(id).x, getShape(id).y];

describe('undo and redo', () => {
  beforeEach(() => openDoc([shape('a'), shape('b', { x: 50 })]));

  test('go back and forth one step at a time', () => {
    updateShapes(['a'], (s) => { s.x = 10; });
    updateShapes(['a'], (s) => { s.x = 20; });
    undo(); expect(getShape('a').x).toBe(10);
    undo(); expect(getShape('a').x).toBe(0);
    expect(canUndo()).toBe(false);
    redo(); redo(); expect(getShape('a').x).toBe(20);
    expect(canRedo()).toBe(false);
  });

  test('a new change clears redo', () => {
    updateShapes(['a'], (s) => { s.x = 10; });
    undo();
    updateShapes(['b'], (s) => { s.x = 60; });
    expect(canRedo()).toBe(false);
  });

  test('bring back settings inside a shape, not only its position', () => {
    updateShapes(['a'], (s) => { s.params.cornerRadius = 3; s.stroke = { width: 1, colorId: 'red' }; });
    updateShapes(['a'], (s) => { s.params.cornerRadius = 5; s.stroke.width = 2; });
    undo();
    expect(getShape('a').params.cornerRadius).toBe(3);
    expect(getShape('a').stroke.width).toBe(1);
    undo();
    expect(getShape('a').params).toEqual({});
    expect(getShape('a').stroke).toBeUndefined();
  });

  test('quick repeated nudges are one step', () => {
    setSelection(['a']);
    vi.useFakeTimers();
    for (let i = 0; i < 5; i++) { moveSelectedBy(1, 0); vi.advanceTimersByTime(100); }
    vi.useRealTimers();
    expect(xy('a')).toEqual([5, 0]);
    undo();
    expect(xy('a')).toEqual([0, 0]);
  });

  test('a deleted shape comes back in its place', () => {
    setSelection(['a']);
    deleteSelected();
    expect(ids()).toEqual(['b']);
    undo();
    expect(ids()).toEqual(['a', 'b']);
  });
});

describe('copy, cut and paste', () => {
  test('a paste lands beside the original, the next one further on', () => {
    openDoc([shape('a')]);
    selectAll(); copySelected();
    pasteShapes(); pasteShapes();
    expect(appState.doc.shapes.map((s) => [s.x, s.y])).toEqual([[0, 0], [5, -5], [10, -10]]);
    expect(new Set(ids()).size).toBe(3);
    expect(appState.selection).toEqual([ids()[2]]);
  });

  test('a cut shape is pasted back where it was', () => {
    openDoc([shape('a', { x: 12 })]);
    selectAll(); cutSelected();
    expect(ids()).toEqual([]);
    pasteShapes();
    expect(appState.doc.shapes.map((s) => s.x)).toEqual([12]);
  });

  test('changing the copy leaves the original alone', () => {
    openDoc([shape('a', { params: { cornerRadius: 1 } })]);
    selectAll(); copySelected(); pasteShapes();
    updateShapes([ids()[1]], (s) => { s.params.cornerRadius = 4; });
    expect(getShape('a').params.cornerRadius).toBe(1);
  });

  test('a copied group becomes a group of its own', () => {
    openDoc([shape('a', { groupId: 'g' }), shape('b', { groupId: 'g' })], { groups: { g: { name: 'Pair', parentId: null } } });
    selectAll(); copySelected(); pasteShapes();
    const [, , c, d] = appState.doc.shapes;
    expect(c.groupId).toBe(d.groupId);
    expect(c.groupId).not.toBe('g');
    expect(Object.keys(appState.doc.groups)).toHaveLength(2);
  });

  test('pasting into another project uses a layer that exists there', () => {
    openDoc([shape('a')]);
    selectAll(); copySelected();
    openDoc([]);
    pasteShapes();
    expect(appState.doc.shapes[0].layerId).toBe(appState.doc.layers[0].id);
  });

  test('duplicate stays in place', () => {
    openDoc([shape('a', { x: 7 })]);
    selectAll(); duplicateSelected();
    expect(appState.doc.shapes.map((s) => s.x)).toEqual([7, 7]);
  });
});

test('shapes on a locked layer can\'t be selected', () => {
  openDoc([shape('a'), shape('b', { layer: 1 })], { layers: [[2], [1, { locked: true }]] });
  setSelection(['a', 'b']);
  expect(appState.selection).toEqual(['a']);
});
