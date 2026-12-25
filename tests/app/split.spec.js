// Split: two watertight parts that together are the original, with pegs that fit.
import { builtIn3d, expect, inPage, show3d, state, test } from './helpers.js';

const PI = Math.PI;
const near = (a, b, by = 0.005) => expect(Math.abs(a - b), `${a} for ${b}`).toBeLessThan(Math.abs(b) * by + 0.05);
const parts = (r) => Object.entries(r.pieces).filter(([n]) => !n.startsWith('Peg')).map(([, p]) => p);
const pegsOf = (r) => Object.entries(r.pieces).filter(([n]) => n.startsWith('Peg')).map(([, p]) => p);
const sum = (list) => list.reduce((n, p) => n + p.volume, 0);
const apart = (a, b) => [0, 1, 2].some((k) => a.box[k] >= b.box[k + 3] - 0.01 || b.box[k] >= a.box[k + 3] - 0.01);
const NAIL = { id: 'Bar', width: 60, height: 20, ownThickness: 16 };

for (const axis of ['x', 'y', 'z']) for (const flip of [false, true]) {
  test(`without pegs, along ${axis}${flip ? ', face-down' : ''}: nothing gained or lost`, async ({ model }) => {
    await model.open([{ id: 'hook', model: 'hook', x: 5 }, { id: 'hat', x: 1, y: -3, width: 8, height: 8, lift: 6, ownThickness: 3.5, colorId: 'red' }]);
    await model.faceDown(flip);
    const whole = Object.values((await model.build('export')).colors);
    const r = await model.split({ axis, at: { x: flip ? -3.3 : 3.3, y: -2.2, z: flip ? 5.3 : 7.7 }[axis] }, { kind: 'none' });
    expect(r.ok, r.text).toBe(true);
    near(sum(parts(r)), whole.reduce((n, c) => n + c.volume, 0));
    for (const p of parts(r)) { expect(p.openEdges).toBe(0); expect(p.box[2]).toBeGreaterThan(-0.01); }
    expect(r.hidden.sort()).toEqual(['hat', 'hook']);
    const now = await model.build('export');
    expect(now.problems).toEqual([]);
    expect(now.floating).toEqual([]);
  });
}

test('loose pegs: holes in both parts, a little wider and deeper than the pegs', async ({ model }) => {
  await model.open([NAIL]);
  const r = await model.split({ axis: 'x', at: 4 });
  expect(r.text).toContain('with 2 pegs (5 mm wide, 6 mm into each part)');
  const [a, b] = parts(r);
  const holes = 2 * PI * 2.6 ** 2 * 6.5;
  near(a.volume, 34 * 20 * 16 - holes);
  near(b.volume, 26 * 20 * 16 - holes);
  expect(pegsOf(r)).toHaveLength(2);
  for (const p of pegsOf(r)) { near(p.volume, PI * 2.5 ** 2 * 12, 0.03); expect(p.box[2]).toBeCloseTo(0, 2); expect(p.box[5]).toBeCloseTo(12, 2); }
  const all = Object.values(r.pieces);
  all.forEach((p, i) => { expect(p.openEdges).toBe(0); for (const q of all.slice(i + 1)) expect(apart(p, q)).toBe(true); });
});

test('fixed pegs go straight into the holes of the other part', async ({ model }) => {
  await model.open([NAIL]);
  const r = await model.split({ axis: 'x', at: 4 }, { kind: 'fixed', width: 4, depth: 5 });
  const [a, b] = parts(r);
  near(a.volume, 34 * 20 * 16 + 2 * PI * 4 * 5, 0.002);
  near(b.volume, 26 * 20 * 16 - 2 * PI * 2.1 ** 2 * 5.5, 0.002);
  expect(a.box[3] - a.box[0]).toBeCloseTo(39, 2);
  expect(a.openEdges + b.openEdges).toBe(0);
});

test('top to bottom: the top part comes down beside the other, face-down too', async ({ model }) => {
  for (const flip of [false, true]) {
    await model.open([NAIL]);
    await model.faceDown(flip);
    const r = await model.split({ axis: 'z', at: 9 }, { kind: 'fixed' });
    const [a, b] = parts(r);
    expect(a.box[2]).toBeCloseTo(0, 2);
    expect(b.box[2]).toBeCloseTo(0, 2);
    expect(b.box[5]).toBeCloseTo(7, 2);
    expect(apart(a, b)).toBe(true);
  }
});

test('pegs stay inside: off holes, walls and hollows', async ({ model }) => {
  // A tube, cut across: the wall is 6 mm, so pegs must be thinner than 5 mm.
  await model.open([{ id: 'Tube', type: 'ellipse', width: 40, height: 40, ownThickness: 30 }, { id: 'Bore', type: 'ellipse', width: 28, height: 28, ownThickness: 32, lift: -1, cut: true }]);
  const whole = (await model.build('export')).colors.white.volume;
  const r = await model.split({ axis: 'z', at: 15 }, { count: 3 });
  expect(r.ok, r.text).toBe(true);
  expect(pegsOf(r)).toHaveLength(3);
  const d = pegsOf(r)[0].box[3] - pegsOf(r)[0].box[0];
  expect(d).toBeGreaterThan(3); expect(d).toBeLessThanOrEqual(3.85);
  // Holes that broke through a wall would take less than their full volume.
  near(sum(parts(r)), whole - 6 * PI * ((d + 0.2) / 2) ** 2 * 6.5, 0.002);
  for (const p of parts(r)) expect(p.openEdges).toBe(0);
  expect(r.hidden.sort()).toEqual(['Bore', 'Tube']);
  // Asked for more than fits: says what does, and changes nothing.
  await model.open([{ id: 'Plate', width: 80, height: 30, ownThickness: 6 }]);
  const no = await model.split({ axis: 'x', at: 0 }, { width: 5 });
  expect(no).toMatchObject({ ok: false, shown: ['Plate'], hidden: [] });
  expect(no.text).toContain('The widest that fits is 3.7 mm');
  await model.open([{ id: 'Sheet', width: 80, height: 30, ownThickness: 2 }]);
  expect((await model.split({ axis: 'x', at: 0 })).text).toContain('no room for pegs');
});

test('every separate cut face gets its pegs', async ({ model }) => {
  await model.open([{ id: 'Top', width: 60, height: 20, lift: 20, ownThickness: 10 }, { id: 'L', x: -22, width: 16, height: 20, ownThickness: 20 }, { id: 'R', x: 22, width: 16, height: 20, ownThickness: 20 }]);
  const r = await model.split({ axis: 'z', at: 10 }, { count: 1 });
  expect(pegsOf(r)).toHaveLength(2);
  const [a, b] = parts(r);
  near(a.volume, 2 * 16 * 20 * 10 - 2 * PI * 2.6 ** 2 * 6.5);
  near(b.volume, 12000 + 2 * 16 * 20 * 10 - 2 * PI * 2.6 ** 2 * 6.5);
});

test('tilted, shelled and colored shapes', async ({ model }) => {
  await model.open([
    { id: 'Tilted', width: 40, height: 20, ownThickness: 14, tilt: { x: 20, y: 30 }, x: -40 },
    { id: 'Cup', width: 40, height: 40, ownThickness: 20, x: 30, shell: { wall: 5, open: 'top' } },
    { id: 'Dot', width: 10, height: 10, ownThickness: 3, lift: 2, x: 30, colorId: 'red' },
  ]);
  for (const id of ['Tilted', 'Cup', 'Dot']) {
    const own = id === 'Dot' ? ['Cup', 'Dot'] : [id];
    const at = id === 'Tilted' ? -40 : 28;
    const r = await model.split({ axis: 'x', at }, {}, { keepOriginal: true }, own);
    expect(r.ok, r.text).toBe(true);
    for (const p of parts(r)) expect(p.openEdges).toBe(0);
    expect(r.hidden.length).toBeGreaterThan(0);
    await model.undo();
  }
});

test('a hollow model stays hollow', async ({ model }) => {
  await model.open([{ id: 'hollow', model: 'hollow' }]);
  const r = await model.split({ axis: 'x', at: 1 }, { kind: 'none' });
  near(sum(parts(r)), 30 * 30 * 20 - 20 * 20 * 10 + 64, 0.001);
  expect(parts(r)[0].openEdges).toBe(0);
});

test('only what the cut goes through, and what touches it', async ({ model }) => {
  const two = [{ id: 'A', x: -30 }, { id: 'OnA', x: -34, width: 4, height: 4, lift: 2 }, { id: 'B', x: 30 }].map((s) => ({ ...s, ownThickness: s.ownThickness || 8, ...(s.id === 'OnA' ? { lift: 8 } : {}) }));
  await model.open(two);
  const r = await model.split({ axis: 'x', at: -28 }, { kind: 'none' }, { keepOriginal: false });
  expect(r.shown.sort()).toEqual(['B', 'Design part 1', 'Design part 2']);
  expect(r.hidden).toEqual([]);
  await model.open(two);
  expect((await model.split({ axis: 'x', at: -28 }, {}, {}, ['B'])).ok).toBe(false);
  await model.open([{ id: 'broken', model: 'damaged' }]);
  expect((await model.split({ axis: 'x', at: 1 })).text).toContain('holes in its surface');
});

test('too long for the plate: the parts go side by side', async ({ model }) => {
  await model.open([{ id: 'Long', width: 400, height: 40, ownThickness: 12 }]);
  const r = await model.split({ axis: 'x', at: 0 });
  expect(r.warn).toBe(false);
  for (const p of Object.values(r.pieces)) for (const k of [0, 1, 3, 4]) expect(Math.abs(p.box[k])).toBeLessThanOrEqual(128.01);
});

test('from the toolbar, and one undo', async ({ app }) => {
  await inPage(app, 'open', [NAIL]);
  await show3d(app);
  await app.click('#splitBtn');
  await expect(app.locator('#sectionBar')).toBeVisible();
  await app.locator('#sectionBar select').selectOption('x');
  await app.getByLabel('Where to cut, in mm').fill('10');
  await app.getByLabel('Where to cut, in mm').press('Tab');
  await app.getByRole('button', { name: 'Split here…' }).click();
  const dlg = app.locator('.split-dialog');
  await expect(dlg).toContainText('Split Bar in two');
  await dlg.getByLabel('Peg width').fill('40');
  await dlg.getByRole('button', { name: 'Split', exact: true }).click();
  await expect(dlg).toContainText('The widest that fits is');
  await dlg.getByLabel('Peg width').fill('');
  await dlg.getByRole('button', { name: 'Split', exact: true }).click();
  await expect(dlg).toHaveCount(0);
  await expect(app.locator('body')).toContainText('Bar is split in two with 2 pegs');
  await expect(app.locator('#sectionBar')).toBeHidden();
  await builtIn3d(app);
  expect((await state(app)).shapes.map((s) => s.name)).toEqual(['Bar', 'Bar part 1', 'Bar part 2', 'Peg 1', 'Peg 2']);
  await app.keyboard.press('Control+z');
  expect((await state(app)).shapes.map((s) => s.name)).toEqual(['Bar']);
});
