import { describe, expect, test } from 'vitest';
import { appState } from '../../src/core/appState.js';
import { selectAll, undo } from '../../src/core/document.js';
import { HOLE_KINDS, headDepth, holeDefaults, holeProblem, placeHole } from '../../src/core/holes.js';
import { repeatSelected } from '../../src/core/repeat.js';
import { openDoc, shape } from './helpers.js';

const block = (more) => openDoc([shape('Block', { width: 40, height: 40, ownThickness: 10, ...more })], { layers: [[2], [1]] });
const cutters = () => appState.doc.shapes.filter((s) => s.cut);
const spans = () => cutters().map((s) => [s.width, s.z, s.z + s.thickness].map((v) => Math.round(v * 100) / 100));

test('every kind and size makes sense by itself', () => {
  for (const [kind, { sizes, fields }] of Object.entries(HOLE_KINDS)) {
    for (const size of sizes || ['']) {
      const h = holeDefaults(kind, size);
      expect(holeProblem(kind, h), `${kind} ${size}`).toBe('');
      expect(Object.keys(h).sort()).toEqual([...fields].sort());
    }
  }
});

test('extra room widens the hole, but not for inserts', () => {
  expect(holeDefaults('screw', 'M3', 0.2).diameter).toBe(3.4);
  expect(holeDefaults('screw', 'M3', 0).diameter).toBe(3.2);
  expect(holeDefaults('insert', 'M3', 0.5)).toEqual(holeDefaults('insert', 'M3', 0));
});

describe('placing', () => {
  test('from the top: the head at the top, the hole all the way through', () => {
    block();
    expect(placeHole('counterbore', 'M3', holeDefaults('counterbore', 'M3'), [5, 6], 10, true)).toMatchObject({ ok: true });
    expect(spans()).toEqual([[3.4, 0, 10], [5.7, 6.8, 10]]);
    expect(cutters().every((s) => s.x === 5 && s.y === 6 && s.groupId === cutters()[0].groupId)).toBe(true);
    expect(Object.values(appState.doc.groups).map((g) => g.name)).toEqual(['M3 screw hole']);
    undo();
    expect(cutters()).toHaveLength(0);
    expect(appState.doc.groups).toEqual({});
  });

  test('from below: turned over', () => {
    block();
    placeHole('countersink', 'M3', holeDefaults('countersink', 'M3'), [0, 0], 0, false);
    const deep = headDepth('countersink', holeDefaults('countersink', 'M3'));
    expect(spans()).toEqual([[3.4, 0, 10], [6.9, 0, deep]]);
    expect(cutters()[1].form.top).toBeCloseTo(3.4 / 6.9);
  });

  test('a pocket has its own depth, on a higher layer too, and goes through at most', () => {
    openDoc([shape('Base', { width: 40, height: 40 }), shape('Lid', { layer: 1, width: 20, height: 20, ownThickness: 4 })], { layers: [[2], [1]] });
    placeHole('magnet', '6 × 2', holeDefaults('magnet', '6 × 2'), [0, 0], 6, true);
    expect(spans()).toEqual([[6.2, 3.8, 6]]);
    placeHole('plain', '', { diameter: 4, depth: 50 }, [0, 0], 6, true);
    expect(spans()[1]).toEqual([4, 0, 6]); // through both, and not below the plate
    placeHole('plain', '', { diameter: 4, depth: null }, [15, 0], 2, true);
    const beside = cutters().find((s) => s.x === 15); // the list is kept in layer order
    expect([beside.z, beside.thickness]).toEqual([0, 2]);
  });

  test('a second one gets a name of its own, and holes repeat', () => {
    block();
    for (const x of [-10, 10]) placeHole('plain', '', { diameter: 4, depth: null }, [x, 0], 10, true);
    expect(cutters().map((s) => s.name)).toEqual(['Hole', 'Hole 2']);
    repeatSelected({ kind: 'grid', across: 1, down: 3, stepX: 1, stepY: 5 });
    expect(cutters()).toHaveLength(4);
  });

  test('says why not', () => {
    block({ ownThickness: 2 });
    const cap = holeDefaults('counterbore', 'M3');
    expect(placeHole('counterbore', 'M3', cap, [0, 0], 2, true)).toEqual({ ok: false, text: 'The screw head needs 3.2 mm, but it is only 2 mm thick here' });
    expect(placeHole('plain', '', { diameter: 0, depth: null }, [0, 0], 2, true).text).toMatch(/more than 0/);
    expect(placeHole('plain', '', { diameter: 2, depth: null }, [0, 0], 1, true).text).toMatch(/flat top or underside/);
    expect(holeProblem('nut', { ...holeDefaults('nut', 'M3'), head: 3 })).toMatch(/nut must be wider/);
    expect(holeProblem('counterbore', { ...cap, depth: 3 })).toMatch(/deeper/);
    selectAll();
    expect(cutters()).toHaveLength(0);
  });
});
