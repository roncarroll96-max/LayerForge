// Holes and text stay on their object whatever happens to it. The check: change the object with them on
// it, and the finished model must be the same one, moved (same volumes, and solid in the same places).
import { builtIn3d, expect, inPage, show3d, state, test } from './helpers.js';

const block = { id: 'Block', width: 40, height: 30, ownThickness: 20, x: 5, y: -3 };
const can = { id: 'Can', type: 'ellipse', width: 40, height: 40, ownThickness: 24 };
const hook = { id: 'Block', model: 'hook', width: 48, height: 36, ownThickness: 32 };
const disc = (d, h) => (Math.PI / 4) * d * d * h;
const close = (a, b, by = 0.004) => expect(Math.abs(a - b), `${a} for ${b}`).toBeLessThan(Math.abs(b) * by + 0.05);

// A block with text on its front, a screw hole in its top and a hole in its side.
async function dressed(model, host = block, { front = [5, -18, 10], top = [12, 2, 20], side = [25, -3, 12] } = {}) {
  await model.open([host]);
  await model.faceText('Lg', { size: 7, depth: 1 }, { point: front, normal: [0, -1, 0], host: 'Block' });
  const text = (await model.shapesNow()).find((s) => s.type === 'text');
  await model.change(text.id, { colorId: 'red' });
  expect((await model.hole('counterbore', 'M3', top, [0, 0, 1])).ok).toBe(true);
  expect((await model.hole('plain', null, side, [1, 0, 0], { diameter: 4, depth: 8 })).ok).toBe(true);
  expect((await model.shapesNow()).filter((s) => s.on === 'Block')).toHaveLength(4);
  return model.build('export');
}
const same = (a, b) => { for (const c of ['white', 'red', 'gray']) if (a.colors[c]) { close(b.colors[c].volume, a.colors[c].volume); expect(b.colors[c].openEdges).toBe(0); } expect(b.problems).toEqual([]); expect(b.floating).toEqual([]); };

for (const host of [block, hook]) {
  const spots = host === hook ? { front: [-4, -18, 6], top: [-8, -8, 12], side: [24, -8, 22] } : undefined;
  test(`moved, turned, tilted, laid down: ${host.model || 'drawn'}`, async ({ model }) => {
    for (const [name, ...args] of [
      ['moveShapes3d', { dx: 7, dy: -4, dz: 3 }], ['spinShapes3d', 35, [10, 10]], ['setLift', 4],
      ['tilt', [[1, 0, 0], [0, 0, -1], [0, 1, 0]]], ['tilt', [[0.8, 0, 0.6], [0, 1, 0], [-0.6, 0, 0.8]]],
      ['layOnFace', [1, 0, 0]], ['layOnFace', [0, -1, 0]],
    ]) {
      const before = await dressed(model, host, spots), was = await model.relative('Block');
      await model.transform(name, ['Block'], ...args);
      const now = await model.relative('Block');
      now.forEach((v, i) => v.forEach((x, k) => expect(Math.abs(x - was[i][k]), `${name}: ${now} for ${was}`).toBeLessThan(host === hook ? 0.02 : 0.01)));
      const after = await model.build('export');
      same(before, after);
      expect(Math.min(after.colors['white'].box[2], after.colors.red.box[2])).toBeGreaterThan(-0.002);
      await model.undo();
      same(before, await model.build('export'));
    }
  });
}

test('selecting them along changes nothing', async ({ model }) => {
  for (const [name, ...args] of [['moveShapes3d', { dx: 7, dy: -4 }], ['spinShapes3d', 35, [10, 10]], ['tilt', [[1, 0, 0], [0, 0, -1], [0, 1, 0]]]]) {
    const before = await dressed(model), ids = (await model.shapesNow()).map((s) => s.id), was = await model.relative('Block');
    await model.transform(name, ids, ...args);
    const now = await model.relative('Block');
    now.forEach((v, i) => v.forEach((x, k) => expect(x).toBeCloseTo(was[i][k], 1)));
    same(before, await model.build('export'));
  }
  // One item to line up, not five.
  await dressed(model);
  const ids = (await model.shapesNow()).map((s) => s.id), was = await model.relative('Block');
  expect(await model.arrange('align3d', ids, 'x', 'min')).toContain('build plate');
  (await model.relative('Block')).forEach((v, i) => v.forEach((x, k) => expect(x).toBeCloseTo(was[i][k], 2)));
});

test('mirrored, with the letters still readable', async ({ model }) => {
  for (const axis of ['x', 'y', 'z']) for (const where of ['own', 'copy']) {
    // Off to one side, so a copy lands beside it.
    await dressed(model);
    await model.transform('moveShapes3d', ['Block'], { dx: 40, dy: 40 });
    const before = await model.build('export');
    const [text] = (await model.shapesNow()).filter((s) => s.type === 'text');
    await model.arrange('mirror3d', ['Block'], axis, where);
    const after = await model.build('export'), n = where === 'copy' && axis !== 'z' ? 2 : 1;
    expect(after.problems).toEqual([]);
    for (const c of ['white', 'red']) close(after.colors[c].volume, before.colors[c].volume * n);
    const [now] = (await model.shapesNow()).filter((s) => s.type === 'text').slice(-1);
    expect(now.params.text).toBe(text.params.text);
    expect(now.on === 'Block').toBe(n === 1);
    const up = (await model.centers())[(await model.shapesNow()).findIndex((o) => o.id === now.id)].turn.map((r) => r[1]);
    expect(up[2]).toBeCloseTo(1, 5);
  }
});

test('copied, repeated, deleted, hidden and split', async ({ model }) => {
  const before = await dressed(model);
  await model.command('duplicateSelected', ['Block']);
  let all = await model.shapesNow();
  expect(all).toHaveLength(10);
  const copy = all.find((s) => s.type === 'rect' && s.id !== 'Block');
  expect(all.filter((s) => s.on === copy.id)).toHaveLength(4);
  await model.transform('moveShapes3d', [copy.id], { dx: 60 });
  const two = await model.build('export');
  for (const c of ['white', 'red']) close(two.colors[c].volume, 2 * before.colors[c].volume);
  await model.command('deleteSelected', [copy.id]);
  expect(await model.shapesNow()).toHaveLength(5);

  await model.repeat(['Block'], { kind: 'circle', count: 4, center: [0, 80], radius: 83, angle: 360, turn: true });
  const four = await model.build('export');
  for (const c of ['white', 'red']) close(four.colors[c].volume, 4 * before.colors[c].volume);

  await dressed(model);
  await model.change('Block', { visible: false });
  expect((await model.build('export')).colors).toEqual({});

  await dressed(model);
  const r = await model.split({ axis: 'x', at: 1 }, { kind: 'none' }, { keepOriginal: false }, ['Block']);
  expect(r.ok, r.text).toBe(true);
  close(Object.values(r.pieces).filter((p) => p.color === 'red').reduce((n, p) => n + p.volume, 0), before.colors.red.volume);
  expect((await model.shapesNow()).filter((s) => s.type !== 'mesh')).toEqual([]);
});

test('resized: they stay on their face, and a hole through stays one', async ({ model }) => {
  const holes = disc(3.4, 1) ;
  const plain = async (w, d, h, side) => w * d * h - disc(4, 8) - holes * (h - 3.2) - disc(5.7, 3.2) + side;
  const letters = async () => { const b = await dressed(model); return -(24000 - b.colors.white.volume - disc(4, 8) - holes * 16.8 - disc(5.7, 3.2)); };
  const bite = await letters(); // what the text takes out of the block (0.2 mm deep)
  for (const [face, n, by, size] of [
    [[25, 5, 5], [1, 0, 0], 6, [46, 30, 20]], [[25, 5, 5], [1, 0, 0], -4, [36, 30, 20]], [[-15, 5, 5], [-1, 0, 0], 6, [46, 30, 20]],
    [[-5, -5, 20], [0, 0, 1], 9, [40, 30, 29]], [[-5, -5, 20], [0, 0, 1], -4, [40, 30, 16]], [[-10, -18, 3], [0, -1, 0], 5, [40, 35, 20]],
  ]) {
    await dressed(model);
    expect(Math.abs((await model.pull(face, n, by)).went)).toBeCloseTo(Math.abs(by), 3);
    const b = await model.build('export');
    expect(b.problems).toEqual([]);
    expect(b.floating).toEqual([]);
    close(b.colors.white.volume, await plain(...size, bite), 0.001);
  }
  // Round: the hole goes on through both sides, and the text bends along the new size.
  await model.open([{ ...can, id: 'Block' }]);
  const spot = await model.roundFace([0, -20, 12], [0, -1, 0]);
  await model.faceText('HELLO', { size: 7, depth: 1 }, { ...spot, host: 'Block' });
  await model.hole('plain', null, [20, 0, 12], [1, 0, 0], { diameter: 4, depth: null });
  const text = (await model.shapesNow()).find((s) => s.type === 'text');
  await model.change(text.id, { colorId: 'red' });
  await model.pull([0, 20, 5], [0, 1, 0], 5);
  const out = (await model.vertices('red')).map(([x, y]) => Math.hypot(x, y));
  expect(Math.max(...out)).toBeCloseTo(26, 1);
  expect(Math.min(...out)).toBeCloseTo(24.8, 1);
  expect(await model.solidAt([[24, 0, 12.1], [-24, 0, 12.1], [0, 0.1, 12.1], [24, 5, 12.1]])).toEqual([false, false, false, true]);
});

test('kept on the shape a command makes of it, and saved', async ({ model }) => {
  await dressed(model);
  await model.command('makeCircleSelected', ['Block']);
  expect((await model.shapesNow()).filter((s) => s.on)).toHaveLength(4);
  const again = await model.reopen();
  expect(again.filter((s) => s.on)).toHaveLength(4);
  expect(new Set(again.filter((s) => s.on).map((s) => again.some((o) => o.id === s.on)))).toEqual(new Set([true]));
});

test('dragged with the mouse, in 3D and in 2D, and let go', async ({ app }) => {
  await inPage(app, 'open', [{ ...block, x: 0, y: 0 }]);
  await inPage(app, 'hole', 'plain', null, [5, 5, 20], [0, 0, 1], { diameter: 6, depth: null });
  await show3d(app);
  const at = async () => (await state(app)).shapes.map((s) => [s.x, s.y]);
  const screen = (p) => app.evaluate((p) => {
    const { camera, dom, partsGroup } = window.layerforge.viewport.internals;
    const v = partsGroup.position.clone().set(...p).project(camera), r = dom.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  }, p);
  await app.keyboard.press('q'); // no handles in the way
  const from = await screen([-8, -8, 20]), to = await screen([12, 2, 20]);
  await app.mouse.click(...from);
  const panel = app.locator('#sel3d');
  await expect(panel).toContainText('With 1 hole on it, which goes along');
  await app.mouse.move(...from); await app.mouse.down(); await app.mouse.move(...to, { steps: 12 }); await app.mouse.up();
  const [box, hole] = await at();
  expect(box[0]).toBeGreaterThan(5);
  expect(hole[0] - box[0]).toBeCloseTo(5, 2);
  expect(hole[1] - box[1]).toBeCloseTo(5, 2);
  await app.keyboard.press('Control+z');
  expect(await at()).toEqual([[0, 0], [5, 5]]);

  const id = (await state(app)).shapes[1].id;
  await app.evaluate(async (i) => (await import('/src/core/document.js')).setSelection([i]), id);
  await panel.getByRole('button', { name: 'Let go of Block' }).click();
  await inPage(app, 'transform', 'moveShapes3d', ['Block'], { dx: 3 });
  expect(await at()).toEqual([[3, 0], [5, 5]]);
  await app.evaluate(async (i) => (await import('/src/core/document.js')).setSelection([i]), id);
  await panel.getByRole('button', { name: 'Keep on Block' }).click();

  await app.click('[data-mode="design2d"]');
  await app.evaluate(async () => (await import('/src/core/document.js')).setSelection(['Block']));
  await app.keyboard.press('ArrowRight');
  const [b2, h2] = await at();
  expect(b2[0]).toBeGreaterThan(3);
  expect(h2[0] - b2[0]).toBeCloseTo(2, 3);
  await app.keyboard.press('Delete');
  expect(await at()).toEqual([]);
});

test('the tools put things on what was clicked', async ({ app }) => {
  await inPage(app, 'open', [{ ...can, id: 'Can' }]);
  await show3d(app);
  const look = (p, n) => app.evaluate(([p, n]) => {
    const { camera, orbit, dom, partsGroup } = window.layerforge.viewport.internals, V = partsGroup.position.clone(), at = V.clone().set(...p);
    camera.position.copy(at).add(V.clone().set(n[0] + 0.1, n[1] - 0.05, n[2] + 0.2).multiplyScalar(120));
    orbit.target.copy(at); orbit.update(); camera.updateMatrixWorld();
    const v = at.clone().project(camera), r = dom.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  }, [p, n]);
  await app.keyboard.press('h');
  await app.mouse.click(...await look([0, -20, 6], [0, -1, 0])); // a round side
  await builtIn3d(app);
  await app.mouse.click(...await look([10, 0, 24], [0, 0, 1])); // the top
  await builtIn3d(app);
  await app.keyboard.press('Escape');
  await app.keyboard.press('t');
  await app.locator('#sel3d').getByLabel('Words').fill('JAM');
  await app.mouse.click(...await look([0, -20, 16], [0, -1, 0]));
  await expect(app.locator('body')).toContainText('Added “JAM”');
  const all = await inPage(app, 'shapesNow');
  expect(all.map((s) => s.on)).toEqual([undefined, 'Can', 'Can', 'Can', 'Can', 'Can']); // (screw holes: two parts each)

  // Tipped over, letters underneath and all.
  await app.keyboard.press('Escape');
  await inPage(app, 'transform', 'tilt', ['Can'], [[1, 0, 0], [0, 0, -1], [0, 1, 0]]);
  await builtIn3d(app);
  const { problems, floating, colors } = await inPage(app, 'build', 'export');
  expect([problems, floating]).toEqual([[], []]);
  expect(Object.values(colors).every((c) => c.openEdges === 0)).toBe(true);
});

test('face-down, pulling the free side, there and back', async ({ model }) => {
  const before = await dressed(model);
  await model.faceDown(true);
  const flipped = await model.build('export');
  same(before, flipped);
  // The free side is the design's underside: the whole design rises, and the hole through goes on through.
  for (const by of [6, -6]) {
    const z = (await model.boxes()).Block[4];
    expect((await model.pull([-5, -5, z], [0, 0, -1], by)).went).toBeCloseTo(by, 3);
    const b = await model.build('export');
    close(b.colors.white.volume, before.colors.white.volume + (by > 0 ? 6 * (1200 - disc(3.4, 1)) : 0), 0.001);
    close(b.colors.red.volume, before.colors.red.volume);
    expect(b.problems).toEqual([]);
  }
});
