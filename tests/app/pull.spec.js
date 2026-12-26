// Push/Pull: only the face that is pulled moves, by exactly that much.
import { builtIn3d, expect, inPage, show3d, test } from './helpers.js';

const PI = Math.PI;
const near = (a, b, by = 0.002) => expect(Math.abs(a - b), `${a} for ${b}`).toBeLessThan(Math.abs(b) * by + 0.02);
const built = async (model) => { const { colors, problems } = await model.build('export'); expect(problems).toEqual([]); expect(colors.white.openEdges).toBe(0); return colors.white; };
const box = { id: 'Box', width: 20, height: 12, ownThickness: 10, lift: 4 };
const nodes = (pts) => ({ closed: true, nodes: pts.map((p) => ({ p, i: null, o: null })) });
const L = { id: 'L', type: 'path', width: 20, height: 20, ownThickness: 10, params: nodes([[-0.5, -0.5], [0.5, -0.5], [0.5, 0], [0, 0], [0, 0.5], [-0.5, 0.5]]) };

test('a box: every side, the opposite one stays', async ({ model }) => {
  const sides = [[[10, 1, 9], [1, 0, 0]], [[-10, 1, 9], [-1, 0, 0]], [[1, 6, 9], [0, 1, 0]], [[1, -6, 9], [0, -1, 0]], [[1, 1, 14], [0, 0, 1]], [[1, 1, 4], [0, 0, -1]]];
  for (const [p, n] of sides) for (const by of [3, -2.5]) {
    await model.open([box]);
    expect((await model.pull(p, n, by)).went).toBeCloseTo(by, 6);
    const want = [-10, -6, 4, 10, 6, 14], k = n.findIndex(Boolean);
    want[n[k] > 0 ? k + 3 : k] += n[k] * by;
    (await built(model)).box.forEach((v, i) => expect(v).toBeCloseTo(want[i], 2));
  }
});

test('turned and tilted: the volume grows by the face, and nothing else moves', async ({ model }) => {
  for (const s of [{ ...box, rotation: 30 }, { ...box, rotation: 30, tilt: { x: 40, y: 25 }, lift: 12 }]) {
    for (const [side, area] of [[[1, 0, 0], 120], [[0, -1, 0], 200], [[0, 0, 1], 240], [[0, 0, -1], 240]]) {
      await model.open([s]);
      const [{ at, turn }] = await model.centers();
      const to = (v) => turn.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]), add = (p, v) => p.map((x, i) => x + v[i]);
      const half = [10, 6, 5], n = to(side), on = add(at, to(side.map((v, i) => v * half[i])));
      const r = await model.pull(on, n, 4);
      expect(r.went).toBeCloseTo(4, 6);
      near((await built(model)).volume, 2400 + area * 4);
      // Just inside the far side and the new face: solid. Just outside: not.
      const far = side.reduce((a, v, i) => a + Math.abs(v) * half[i] * 2, 0), move = (d) => add(on, n.map((v) => v * d));
      expect(await model.solidAt([move(3.9), move(4.1), move(0.1 - far), move(-0.1 - far)])).toEqual([true, false, true, false]);
    }
  }
});

test('round sides, tubes, polygons', async ({ model }) => {
  await model.open([{ id: 'c', type: 'ellipse', ownThickness: 10 }]);
  expect(await model.pull([10, 0, 5], [1, 0, 0], 2)).toMatchObject({ label: 'Diameter', size: 20 });
  near((await built(model)).volume, PI * 144 * 10, 0.005);
  const tube = { id: 't', type: 'ellipse', width: 18, height: 18, ownThickness: 10, sweep: { profile: 'square', width: 2 } };
  await model.open([tube]);
  await model.pull([10, 0, 5], [1, 0, 0], 3);
  near((await built(model)).volume, PI * (169 - 64) * 10, 0.005);
  await model.open([tube]);
  await model.pull([-8, 0, 5], [1, 0, 0], 3);
  near((await built(model)).volume, PI * (100 - 25) * 10, 0.005);
  await model.open([{ id: 'h', type: 'polygon', params: { sides: 4 }, width: 20, height: 20, ownThickness: 10 }]);
  const before = (await built(model)).box;
  const [r] = [await model.pull([before[3] === 10 ? 5 : 10, 5, 5], [Math.SQRT1_2, Math.SQRT1_2, 0], 1)];
  if (r?.went) near((await built(model)).volume, 200 * (1 + Math.SQRT2 / 10) ** 2 * 10, 0.005);
});

test('sides of drawn shapes keep the sides next to them straight', async ({ model }) => {
  await model.open([L]);
  await model.pull([10, -5, 5], [1, 0, 0], 5); // the foot gets longer
  near((await built(model)).volume, (300 + 50) * 10);
  await model.open([{ ...L, rotation: 90 }]);
  await model.pull([5, 10, 5], [0, 1, 0], 5); // the same one, turned
  near((await built(model)).volume, 3500);
  await model.open([L]);
  await model.pull([5, 0, 5], [0, 1, 0], -4);
  near((await built(model)).volume, (300 - 40) * 10);
  // A sloping neighbour carries on in its own direction: a triangle stays that triangle.
  await model.open([{ id: 'T', type: 'path', width: 20, height: 20, ownThickness: 10, params: nodes([[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5]]) }]);
  await model.pull([0, -10, 5], [0, -1, 0], 10);
  near((await built(model)).volume, (30 * 30) / 2 * 10);
  // A side that is part of a longer one: pulled out as a block of its own.
  await model.open([{ id: 'S', type: 'path', width: 20, height: 20, ownThickness: 10, params: nodes([[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [0.2, 0.5], [-0.2, 0.5], [-0.5, 0.5]]) }]);
  await model.pull([0, 10, 5], [0, 1, 0], 6);
  near((await built(model)).volume, (400 + 8 * 6) * 10);
  // The result of a cut or a combine, with a hole.
  await model.open([{ id: 'R', type: 'region', width: 20, height: 20, ownThickness: 10, params: { pieces: [{ outer: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]], holes: [[[-0.2, -0.2], [-0.2, 0.2], [0.2, 0.2], [0.2, -0.2]]] }] } }]);
  await model.pull([-10, 0, 5], [-1, 0, 0], 5);
  near((await built(model)).volume, (500 - 64) * 10);
  await model.pull([4, 0, 5], [-1, 0, 0], 2); // the hole gets smaller
  near((await built(model)).volume, (500 - 48) * 10);
});

test('holes: pulling the wall out makes it smaller, pushing the floor makes it deeper', async ({ model }) => {
  const parts = [{ id: 'b', ownThickness: 10 }, { id: 'c', type: 'ellipse', width: 8, height: 8, ownThickness: 4, lift: 6, cut: true }];
  await model.open(parts);
  await model.pull([4, 0, 8], [-1, 0, 0], 1);
  near((await built(model)).volume, 4000 - PI * 9 * 4);
  await model.open(parts);
  expect(await model.pull([0, 0, 6], [0, 0, 1], -3)).toMatchObject({ name: 'c' });
  near((await built(model)).volume, 4000 - PI * 16 * 7);
});

test('limits, and faces that can\'t be pulled', async ({ model }) => {
  await model.open([box]);
  expect((await model.pull([1, 1, 14], [0, 0, 1], -50)).went).toBeCloseTo(-9.8, 6);
  await model.open([box]);
  expect((await model.pull([1, 1, 4], [0, 0, -1], 9)).went).toBeCloseTo(4, 6); // stops at the plate
  await model.open([L]);
  expect((await model.pull([10, -5, 5], [1, 0, 0], -50)).went).toBeGreaterThan(-10);
  await built(model);
  await model.open([{ id: 'k', type: 'ellipse', ownThickness: 20, form: { kind: 'taper', top: 0 } }]);
  expect(await model.pull([5, 0, 10], [0.894, 0, 0.447], 1)).toContain('can\'t be pushed or pulled');
});

test('face-down, the free side can be pulled past the rest of the design', async ({ model }) => {
  await model.open([{ id: 'a', ownThickness: 6 }, { id: 'b', x: 40, ownThickness: 6 }]);
  await model.faceDown(true);
  expect((await model.pull([1, 1, 0], [0, 0, -1], 5)).went).toBeCloseTo(5, 6);
  expect(await model.boxes()).toMatchObject({ a: [-10, 10, -10, 10, 0, 11], b: [30, 50, -10, 10, 5, 11] });
  expect((await model.build()).floating).toEqual([]);
});

const at = (page, p) => page.evaluate(([x, y, z]) => {
  const { camera, dom, partsGroup } = window.layerforge.viewport.internals;
  const v = partsGroup.position.clone().set(x, y, z).project(camera), r = dom.getBoundingClientRect();
  return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
}, p);

for (const flip of [false, true]) {
  test(`with the mouse${flip ? ', face-down' : ''}: drag, one undo, then type`, async ({ app }) => {
    await inPage(app, 'open', [{ ...box, lift: 0 }]);
    await inPage(app, 'faceDown', flip);
    await show3d(app);
    await app.click('[data-view3d="iso"]');
    await app.keyboard.press('p');
    await app.mouse.move(...await at(app, [0, 0, 10]));
    await app.mouse.down();
    await app.mouse.move(...await at(app, [0, 0, 14]), { steps: 5 });
    await app.mouse.move(...await at(app, [0, 0, 18]), { steps: 5 });
    await app.mouse.up();
    await expect(app.locator('body')).toContainText('Box: thickness 18 mm (+8)');
    expect((await inPage(app, 'shapesNow'))[0].thickness).toBeCloseTo(18, 5);
    await app.keyboard.press('Control+z');
    expect((await inPage(app, 'shapesNow'))[0].thickness).toBe(10);
    await builtIn3d(app);
    await app.mouse.click(...await at(app, [0, -6, 5]));
    const depth = app.locator('#sel3d').getByLabel('Depth');
    await expect(depth).toHaveValue('12');
    for (const v of ['15', '20']) { await depth.fill(v); await depth.press('Enter'); }
    const [s] = await inPage(app, 'shapesNow');
    expect([s.height, s.y]).toEqual([20, -4]); // the back stays where it was
    await app.locator('#sel3d').getByLabel('Move by').fill('-5');
    await app.locator('#sel3d').getByLabel('Move by').press('Enter');
    expect((await inPage(app, 'shapesNow'))[0].height).toBe(15);
    await app.keyboard.press('Tab');
    expect((await inPage(app, 'shapesNow'))).toHaveLength(1);
  });
}

// ---------- imported models ----------
const sizes = (model) => model.shapesNow().then(([s]) => [s.width, s.height, s.thickness, s.x, s.y, s.z]);

test('imported models: turned and resized, only that face moves', async ({ model }) => {
  const s = { id: 'm', model: 'hollow', rotation: 90, width: 60, lift: 3 }; // seen from above 30 × 60, walls 5 and 10 mm
  await model.open([s]);
  const v0 = (await model.build('export')).colors.white.volume;
  for (const [p, n, by, area, box] of [
    [[1, 1, 23], [0, 0, 1], 5, 1800, [-15, -30, 3, 15, 30, 28]], [[1, 30, 9], [0, 1, 0], 6, 600, [-15, -30, 3, 15, 36, 23]],
    [[-15, 1, 9], [-1, 0, 0], -2, 1200, [-13, -30, 3, 15, 30, 23]], [[1, 1, 3], [0, 0, -1], 9, 1800, [-15, -30, 0, 15, 30, 23]],
  ]) {
    await model.open([s]);
    const r = await model.pull(p, n, by), went = n[2] < 0 ? 3 : by; // it stops at the plate
    expect(r.went).toBeCloseTo(went, 3);
    expect(r.label).toBe('Length');
    const c = await built(model);
    near(c.volume, v0 + area * went);
    c.box.forEach((v, i) => expect(v).toBeCloseTo(box[i], 2));
    const [now] = await model.shapesNow();
    expect(now.rotation).toBe(90);
    expect(now.pulled).toBeUndefined();
    await model.undo();
    near((await built(model)).volume, v0);
  }
  await model.open([s]);
  expect((await model.pull([1, 1, 23], [0, 0, 1], -50)).went).toBeCloseTo(-4.8, 2); // the hollow is 5 mm down
});

test('imported models: holes and text on the pulled face go along, others stay', async ({ model }) => {
  for (const flip of [false, true]) {
    await model.open([{ id: 'm', model: 'hollow', rotation: 30 }]);
    await model.faceDown(flip);
    await model.hole('screw', 'M3', [9, 2, 20], [0, 0, 1], { diameter: 3, depth: 4 }); // from the top
    await model.hole('screw', 'M3', [-9, 2, 0], [0, 0, -1], { diameter: 3, depth: 2 }); // from below
    const before = await model.centers(), v0 = (await model.build('export')).colors.white.volume;
    expect((await model.pull([1, 1, 20], [0, 0, 1], 7)).went).toBeCloseTo(7, 4);
    const after = await model.centers();
    expect(after).toHaveLength(3);
    after[1].at.forEach((v, k) => expect(v).toBeCloseTo(before[1].at[k] + (k === 2 ? 7 : 0), 2));
    after[2].at.forEach((v, k) => expect(v).toBeCloseTo(before[2].at[k], 2));
    near((await built(model)).volume, v0 + 900 * 7);
    // Through and through: it still is.
    await model.open([{ id: 'm', model: 'hollow' }]);
    await model.faceDown(flip);
    await model.hole('screw', 'M3', [12.5, 2, 20], [0, 0, 1], { diameter: 3 });
    const v1 = (await built(model)).volume, slab = 900 - (9 * PI) / 4;
    await model.pull([1, 1, 20], [0, 0, 1], 7);
    near((await built(model)).volume, v1 + slab * 7, 0.003);
  }
});

for (const flip of [false, true]) {
  test(`imported models with the mouse${flip ? ', face-down' : ''}: changes on letting go, one undo, then type, saved`, async ({ app }) => {
    await inPage(app, 'open', [{ id: 'Model', model: 'hollow' }]);
    await inPage(app, 'faceDown', flip);
    await show3d(app);
    await app.click('[data-view3d="iso"]');
    await app.keyboard.press('p');
    await app.mouse.move(...await at(app, [3, 3, 20]));
    await app.mouse.down();
    await app.mouse.move(...await at(app, [3, 3, 24]), { steps: 5 });
    await app.mouse.move(...await at(app, [3, 3, 28]), { steps: 5 });
    await expect(app.locator('body')).toContainText('length 28 mm');
    expect((await sizes({ shapesNow: () => inPage(app, 'shapesNow') }))[2]).toBe(20);
    await app.mouse.up();
    await expect(app.locator('body')).toContainText('Model: length 28 mm (+8)');
    expect((await inPage(app, 'shapesNow'))[0].thickness).toBeCloseTo(28, 3);
    await app.keyboard.press('Control+z');
    expect((await inPage(app, 'shapesNow'))[0].thickness).toBe(20);
    await builtIn3d(app);
    await app.mouse.click(...await at(app, [3, -15, 5]));
    const length = app.locator('#sel3d').getByLabel('Length');
    await expect(length).toHaveValue('30');
    for (const v of ['35', '40']) { await length.fill(v); await length.press('Enter'); await expect(length).toHaveValue(v); }
    const [s] = await inPage(app, 'shapesNow');
    expect(s.height).toBeCloseTo(40, 3); expect(s.y).toBeCloseTo(-5, 3); // the back stays where it was
    await inPage(app, 'reopen');
    const c = (await inPage(app, 'build', 'export')).colors.white;
    expect(c.openEdges).toBe(0);
    expect(c.box[4] - c.box[1]).toBeCloseTo(40, 2);
  });
}
