// Lay on face: the object turns as one solid thing and lands on the plate.
import { expect, inPage, show3d, state, test } from './helpers.js';

const norm = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
const L_SHAPE = [
  { id: 'base', width: 30, height: 16, x: 5, ownThickness: 5, lift: 2 },
  { id: 'post', width: 8, height: 12, x: -4, y: 1, ownThickness: 14, lift: 7 },
  { id: 'hole', type: 'ellipse', width: 5, height: 5, x: 13, ownThickness: 5, lift: 2, cut: true },
];
const IDS = L_SHAPE.map((s) => s.id);
const spread = Array.from({ length: 400 }, (_, i) => [0.7548776662, 0.5698402909, 0.3247179572].map((g, k) => [-10, -8, 2][k] + ((i * g + 0.0137) % 1) * [30, 16, 19][k]));

// Turning keeps distances: which of the points are solid must not change, wherever they end up.
async function checkRigid(model, ids, normal, flip = false) {
  const before = await model.solidAt(spread);
  const marks = await model.centers();
  expect(await model.lay(ids, normal)).toBe(true);
  const after = await model.centers();
  // Where the turn takes a point, from where it took the three objects' own axes.
  const at = (p) => after[0].at.map((c, r) => c + [0, 1, 2].reduce((n, k) => n + after[0].turn[r][k] * [0, 1, 2].reduce((q, j) => q + marks[0].turn[j][k] * (p[j] - marks[0].at[j]), 0), 0));
  const now = await model.solidAt(spread.map(at));
  expect(before.filter(Boolean).length).toBeGreaterThan(60);
  expect(before.filter((v, i) => v !== now[i]).length).toBeLessThanOrEqual(4);
  const boxes = await model.boxes();
  if (!flip) expect(Math.min(...['base', 'post'].map((id) => boxes[id][4]))).toBeCloseTo(0, 2);
}

for (const [name, n] of Object.entries({ side: [1, 0, 0], front: [0, -1, 0], top: [0, 0, 1], slanted: norm([1, 2, 1.5]) })) {
  test(`a part made of pieces, with a hole, on its ${name}`, async ({ model }) => {
    await model.open(L_SHAPE);
    await checkRigid(model, IDS, n);
    // And again from there: turns add up.
    await checkRigid(model, IDS, norm([-1, 1, 0.3]));
  });
}

test('imported models, with a drawn part on them', async ({ model }) => {
  await model.open([{ id: 'hook', model: 'hook', rotation: 20 }, { id: 'pin', x: -5, width: 4, height: 4, lift: 6, ownThickness: 8 }]);
  const one = (await model.build('export')).colors;
  expect(await model.lay(['hook', 'pin'], norm([0.3, 1, 0]))).toBe(true);
  const two = await model.build('export');
  for (const c of Object.keys(one)) expect(two.colors[c].volume).toBeCloseTo(one[c].volume, 0);
  expect(Math.min(...Object.values(two.colors).map((c) => c.box[2]))).toBeCloseTo(0, 2);
  expect(two.floating).toEqual([]); // the pin still touches it
});

test('holes that also go through something else stay', async ({ model }) => {
  await model.open([{ id: 'a', ownThickness: 10 }, { id: 'under', layer: 0, x: 18, ownThickness: 10 }, { id: 'mine', width: 4, height: 4, x: -5, ownThickness: 10, cut: true }, { id: 'shared', width: 6, height: 4, x: 9, ownThickness: 10, cut: true }]);
  expect(await model.cuttersOf(['a'])).toEqual(['mine']);
});

const at = (page, p) => page.evaluate(([x, y, z]) => {
  const { camera, dom, partsGroup } = window.layerforge.viewport.internals;
  const v = partsGroup.position.clone().set(x, y, z).project(camera), r = dom.getBoundingClientRect();
  return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
}, p);

for (const faceDown of [false, true]) {
  test(`with the mouse${faceDown ? ', face-down' : ''}: the clicked face ends up on the plate, one undo`, async ({ app }) => {
    await inPage(app, 'open', [{ id: 'Block', width: 30, height: 20, ownThickness: 12, lift: 4 }, { id: 'Hole', type: 'ellipse', width: 4, height: 4, x: 8, ownThickness: 12, lift: 4, cut: true }]);
    await inPage(app, 'faceDown', faceDown);
    await show3d(app);
    await app.click('[data-view3d="front"]');
    await app.keyboard.press('f');
    await app.mouse.click(...await at(app, [0, -10, faceDown ? 6 : 10]));
    await expect(app.locator('body')).toContainText('Block now lies on that face, holes and all');
    expect((await inPage(app, 'boxes')).Block.slice(4)).toEqual([0, 20]);
    const c = (await inPage(app, 'build', 'export')).colors.white;
    expect(c.box[2]).toBeCloseTo(0, 2);
    expect(c.volume).toBeCloseTo(30 * 20 * 12 - Math.PI * 4 * 12, -1);
    // The front of the block (y = -10, the 30 x 12 side) is what lies on the plate now.
    const z = await app.evaluate(() => window.layerforge.appState.doc.shapes[0].tilt);
    expect(Math.abs(z.x)).toBeCloseTo(90, 2);
    expect(await app.evaluate(() => window.layerforge.appState.tool3d)).toBe('select');
    await app.keyboard.press('Control+z');
    expect((await inPage(app, 'boxes')).Block.slice(4)).toEqual([4, 16]);
  });
}

test('already lying on it, and clicking nothing', async ({ app }) => {
  await inPage(app, 'open', [{ id: 'Block' }]);
  expect(await inPage(app, 'lay', ['Block'], [0, 0, -1])).toBe(false);
  await show3d(app);
  await app.click('[data-view3d="top"]');
  await app.keyboard.press('f');
  await app.mouse.click(...await at(app, [16, 0, 0]));
  await expect(app.locator('body')).toContainText('Click a flat face');
  await app.keyboard.press('Escape');
  expect(await app.evaluate(() => window.layerforge.appState.tool3d)).toBe('select');
  expect((await state(app)).shapes).toHaveLength(1);
});

test('colors that only touch give no overlap warning, real overlaps do', async ({ model }) => {
  const stack = (lift) => [{ id: 'Base', width: 50, height: 30, ownThickness: 6 }, { id: 'Badge', x: 8.123, type: 'ellipse', width: 14, height: 14, lift, colorId: 'red', ownThickness: 3 }];
  await model.open(stack(6));
  await model.lay(['Base', 'Badge'], [-1, 0, 0]);
  expect((await model.build()).problems).toEqual([]);
  await model.open(stack(5));
  await model.lay(['Base', 'Badge'], [-1, 0, 0]);
  expect((await model.build()).problems.join()).toContain('may overlap');
});
