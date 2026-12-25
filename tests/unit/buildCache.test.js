import { expect, test, vi } from 'vitest';
import { createIds, createMemo } from '../../src/cad/buildCache.js';

test('a result is made once and kept while builds use it', () => {
  const { memo, endBuild } = createMemo();
  const make = vi.fn(() => ({}));
  const first = memo('k', make, 2);
  endBuild();
  expect(memo('k', make, 2)).toBe(first);
  endBuild(); endBuild(); endBuild(); endBuild(); // unused for a while
  memo('k', make, 2);
  expect(make).toHaveBeenCalledTimes(2);
});

test('a failure is remembered too', () => {
  const { memo } = createMemo();
  const make = vi.fn(() => { throw new Error('no fillet'); });
  expect(() => memo('k', make)).toThrow('no fillet');
  expect(() => memo('k', make)).toThrow('no fillet');
  expect(make).toHaveBeenCalledTimes(1);
});

test('CAD solids are freed when they are dropped', () => {
  const { memo, endBuild } = createMemo();
  const solid = { delete: vi.fn() };
  memo('one', () => ({ solid }), 1);
  endBuild(); expect(solid.delete).not.toHaveBeenCalled();
  endBuild(); expect(solid.delete).toHaveBeenCalledTimes(1);
});

test('ids go by object, not by contents', () => {
  const id = createIds();
  const a = [1], b = [1];
  expect(id(a)).toBe(id(a));
  expect(id(a)).not.toBe(id(b));
});
