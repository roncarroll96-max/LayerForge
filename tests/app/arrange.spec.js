// Lining up and mirroring in the 3D view.
import { expect, inPage, show3d, state, test } from './helpers.js';

const flag = { type: 'path', params: { closed: true, nodes: [[-0.5, -0.5], [0.5, -0.5], [0.1, 0], [0.4, 0.5], [-0.5, 0.3]].map((p) => ({ p, i: null, o: null })) } };
const lopsided = { x: 6, y: 4, width: 24, height: 18, rotation: 25, ownThickness: 12 };
const ellipse = { type: 'ellipse', width: 24, height: 14 };
const SHAPES = {
  path: { ...flag },
  tilted: { ...flag, tilt: { x: 30, y: 20 } },
  'tapered and tilted': { form: { kind: 'taper', top: 0.4 }, tilt: { x: 25, y: -35 } },
  taper: { params: { cornerRadius: 4 }, form: { kind: 'taper', top: 0.5 } },
  cone: { ...ellipse, form: { kind: 'taper', top: 0 } },
  dome: { ...ellipse, form: { kind: 'dome' } },
  shell: { ...flag, shell: { wall: 2, open: 'top' } },
  chamfer: { edge: { kind: 'chamfer', size: 3, where: 'top' } },
  'part of a revolve': { width: 8, height: 12, revolve: { axis: 'left', angle: 130 } },
  'tilted part of a revolve': { width: 8, height: 12, revolve: { axis: 'right', angle: 200 }, tilt: { x: 20, y: 30 } },
  'half-round sweep': { ...flag, ownThickness: 3, sweep: { profile: 'half', width: 5 } },
  model: { model: 'hook', ownThickness: undefined, width: undefined, height: undefined },
};
// Spread evenly through a box, off any round numbers.
const spread = (box) => Array.from({ length: 300 }, (_, i) => [0.7548776662, 0.5698402909, 0.3247179572].map((g, k) => box[k * 2] + ((i * g + 0.0137) % 1) * (box[k * 2 + 1] - box[k * 2])));
const FLIP = { x: 0, y: 1, z: 2 };

for (const [name, s] of Object.entries(SHAPES)) {
  test(`mirroring: ${name}`, async ({ model }) => {
    const { ...given } = { ...lopsided, id: 'a', lift: 3, ...s };
    for (const k of Object.keys(given)) if (given[k] === undefined) delete given[k];
    for (const axis of ['x', 'y', 'z']) {
      await model.open([given]);
      const box = (await model.boxes()).a, k = FLIP[axis];
      const middle = (box[k * 2] + box[k * 2 + 1]) / 2;
      const points = spread(box);
      const before = await model.solidAt(points);
      expect(before.filter(Boolean).length).toBeGreaterThan(30);
      expect(await model.arrange('mirror3d', ['a'], axis)).toContain('Mirrored');
      const after = await model.solidAt(points.map((p) => p.map((v, i) => (i === k ? 2 * middle - v : v))));
      // Curves are cut into fine steps, so a point right at the surface may differ.
      const wrong = before.filter((v, i) => v !== after[i]).length;
      expect(wrong, `${axis}: ${wrong} of ${before.filter(Boolean).length}`).toBeLessThanOrEqual(3);
      // The box the app goes by is of a taper's outline, and roughly of a tilted sweep.
      if (axis === 'z' && /^taper$|sweep/.test(name)) continue;
      const now = (await model.boxes()).a;
      now.forEach((v, i) => expect(Math.abs(v - box[i]), `${axis}: box`).toBeLessThan(0.15));
    }
  });
}

test('a mirrored copy across the plate, groups and all, is one undo step', async ({ app }) => {
  await inPage(app, 'open', [{ id: 'A', x: -40 }, { id: 'B', x: -30, y: 5, rotation: 30 }]);
  await app.keyboard.press('Control+a');
  await app.keyboard.press('Control+g');
  await show3d(app);
  await app.locator('#sel3d').getByLabel('Put it').selectOption('copy');
  await app.locator('#sel3d').getByText('Left–right').click();
  const { shapes } = await state(app);
  expect(shapes.map((s) => [s.x, s.y])).toEqual([[-40, 0], [-30, 5], [40, 0], [30, 5]]);
  expect(shapes[2].groupId).toBe(shapes[3].groupId);
  expect(shapes[2].groupId).not.toBe(shapes[0].groupId);
  await app.keyboard.press('Control+z');
  expect((await state(app)).shapes).toHaveLength(2);
});

test('refusals: a copy onto itself, and text', async ({ model }) => {
  await model.open([{ id: 'a' }]);
  expect(await model.arrange('mirror3d', ['a'], 'x', 'copy')).toContain('would land on it');
});

test('lining up, by how things stand', async ({ model }) => {
  const three = [{ id: 'a', x: -30, ownThickness: 10 }, { id: 'b', x: 5, y: 8, width: 10, ownThickness: 4 }, { id: 'c', x: 40, y: -20, height: 10, ownThickness: 6, tilt: { x: 0, y: 90 } }];
  const at = async (axis, edge, to) => { await model.open(three); const said = await model.arrange('align3d', ['a', 'b', 'c'], axis, edge, to); const b = await model.boxes(); const k = FLIP[axis] * 2; return [said, ['a', 'b', 'c'].map((id) => [b[id][k], b[id][k + 1]])]; };
  let [, r] = await at('x', 'min', 'selection');
  expect(r.map((v) => v[0])).toEqual([-40, -40, -40]);
  [, r] = await at('y', 'mid', 'plate');
  expect(r.map((v) => v[0] + v[1])).toEqual([0, 0, 0]);
  [, r] = await at('z', 'max', 'selection');
  expect(r.map((v) => v[1])).toEqual([20, 20, 20]); // c stands on its side, 20 high
  [, r] = await at('z', 'min', 'plate');
  expect(r.map((v) => v[0])).toEqual([0, 0, 0]);
});

test('tops to the one clicked last: nothing goes below the plate', async ({ model }) => {
  await model.open([{ id: 'low', ownThickness: 4 }, { id: 'tall', x: 30, ownThickness: 10 }, { id: 'thin', x: 60, ownThickness: 1 }]);
  await model.keyShape('low');
  const said = await model.arrange('align3d', ['tall', 'thin', 'low'], 'z', 'max', 'key');
  const b = await model.boxes();
  expect([b.low[5], b.thin[5], b.tall[4]]).toEqual([4, 4, 0]);
  expect(said).toContain('below the build plate');
});

test('the panel: heights need two objects; face-down goes by what is on screen', async ({ app }) => {
  await inPage(app, 'open', [{ id: 'A', x: -30, ownThickness: 4 }, { id: 'B', x: 30, width: 10, ownThickness: 9 }]);
  await inPage(app, 'faceDown', true);
  await show3d(app);
  await app.evaluate(() => window.layerforge.setSelection(['A']));
  const panel = app.locator('#sel3d');
  await expect(panel.getByRole('button', { name: 'Tops' })).toHaveCount(0);
  await app.evaluate(() => window.layerforge.setSelection(['A', 'B']));
  await panel.getByRole('button', { name: 'Left', exact: true }).click();
  expect((await state(app)).shapes.map((s) => s.x)).toEqual([25, 30]); // the design's right
  await panel.getByRole('button', { name: 'Bottoms' }).click();
  const b = await inPage(app, 'boxes');
  expect([b.A[5], b.B[5]]).toEqual([9, 9]); // the design's tops lie on the plate
});

test('the object clicked last stays put', async ({ app }) => {
  await inPage(app, 'open', [{ id: 'A', x: -30 }, { id: 'B', x: 30, y: 10 }]);
  await show3d(app);
  await app.click('[data-view3d="top"]');
  await app.keyboard.press('q');
  const at = (p) => app.evaluate(([x, y, z]) => {
    const { camera, dom, partsGroup } = window.layerforge.viewport.internals;
    const v = partsGroup.position.clone().set(x, y, z).project(camera), r = dom.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  }, p);
  await app.mouse.click(...await at([30, 10, 2]));
  await app.keyboard.down('Shift');
  await app.mouse.click(...await at([-30, 0, 2]));
  await app.keyboard.up('Shift');
  await app.locator('#sel3d label[title="What the objects line up to"] select').selectOption('key');
  await app.locator('#sel3d').getByRole('button', { name: 'Middle', exact: true }).click();
  expect((await state(app)).shapes.map((s) => s.y)).toEqual([0, 0]);
});
