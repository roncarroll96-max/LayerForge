// Cutters in imported models: the right amount out, watertight, and warnings only when they're due.
import { builtIn3d, expect, inPage, show3d, test } from './helpers.js';

const disc = (d, h) => (Math.PI / 4) * d * d * h;
const near = (a, b, by = 0.003) => expect(Math.abs(a - b), `${a} for ${b}`).toBeLessThan(Math.abs(b) * by);
const HOOK = 24 * 10 * 6 + 8 * 8 * 6 + 6 * 10 * 10;
const hook = { id: 'hook', model: 'hook' }; // base y -9..1, x -12..12; block on it at x 6..12, up to 16
const round = { type: 'ellipse', width: 4, height: 4, cut: true };
const NAMED = {
  'straight through': [{ id: 'c', ...round, y: -4, ownThickness: 6 }, disc(4, 6)],
  'a pocket': [{ id: 'c', ...round, y: -4, lift: 4, ownThickness: 2 }, disc(4, 2)],
  'reaching past it': [{ id: 'c', ...round, y: -4, lift: -3, ownThickness: 30 }, disc(4, 6)],
  'on its side': [{ id: 'c', ...round, x: 9, y: -4, lift: 11 - 6, ownThickness: 12, tilt: { x: 90, y: 0 } }, disc(4, 10)],
  'a cone': [{ id: 'c', ...round, y: -4, ownThickness: 6, form: { kind: 'taper', top: 2 } }, (Math.PI * 6 * (4 + 8 + 16)) / 3],
};
for (const [name, [cutter, out]] of Object.entries(NAMED)) {
  test(`${name}`, async ({ model }) => {
    for (const flip of [false, true]) {
      await model.open([hook, cutter]);
      await model.faceDown(flip);
      for (const quality of ['preview', 'export']) {
        const { problems, floating, colors } = await model.build(quality);
        expect([problems, floating]).toEqual([[], []]);
        near(HOOK - colors.white.volume, out, 0.015);
        expect(colors.white.openEdges).toBe(0);
      }
    }
  });
}

test('turned, resized, and moved together by laying it on its side', async ({ model }) => {
  await model.open([{ ...hook, rotation: 30, width: 48, height: 36 }, { id: 'c', ...round, x: -1, y: -6, ownThickness: 6 }]);
  const cut = (await model.build('export')).colors.white.volume;
  near(cut, HOOK * 4 - disc(4, 6));
  await model.lay(['hook', 'c'], [0, -1, 0]);
  const after = await model.build('export');
  expect(after.problems).toEqual([]);
  near(after.colors.white.volume, cut, 0.0005);
  expect(after.colors.white.openEdges).toBe(0);
});

test('hollow, cut to pieces, and cut away', async ({ model }) => {
  await model.open([{ id: 'hollow', model: 'hollow' }, { id: 'c', ...round, x: 6, ownThickness: 20 }]);
  near((await model.build('export')).colors.white.volume, 18000 - 4000 + 64 - disc(4, 10));
  // A slot right through the post leaves the crossbar in the air.
  await model.open([{ id: 'tee', model: 'tee' }, { id: 'c', width: 10, height: 10, lift: 8, ownThickness: 3, cut: true }]);
  expect((await model.build()).floating).toEqual(['part of tee']);
  await model.open([hook, { id: 'b', x: 40, colorId: 'red' }, { id: 'c', width: 60, height: 60, ownThickness: 30, lift: -2, cut: true }]);
  expect(Object.keys((await model.build('export')).colors)).toEqual(['red']);
});

test('a model with holes in its surface stays whole, with a warning', async ({ model }) => {
  await model.open([{ id: 'm', model: 'damaged' }, { id: 'c', ...round, ownThickness: 20 }]);
  expect((await model.build()).problems).toEqual(['m can\'t be cut: its surface has holes']);
});

test('a hole with the mouse, on a step of a model, then split', async ({ app }) => {
  await inPage(app, 'open', [hook]);
  await show3d(app);
  await app.click('[data-view3d="top"]');
  await app.keyboard.press('h');
  await app.locator('#sel3d').getByLabel('For').selectOption('magnet');
  const [x, y] = await app.evaluate(() => {
    const { camera, dom, partsGroup } = window.layerforge.viewport.internals;
    const v = partsGroup.position.clone().set(-2, -5, 6).project(camera), r = dom.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  });
  await app.mouse.click(x, y);
  await expect(app.locator('body')).toContainText('magnet pocket at X');
  await builtIn3d(app);
  const { colors, problems } = await inPage(app, 'build', 'export');
  expect(problems).toEqual([]);
  near(HOOK - colors.white.volume, disc(6.2, 2.2), 0.015);
  expect(await app.evaluate(() => window.layerforge.appState.doc.shapes[1])).toMatchObject({ cut: true, lift: 3.8 });
  const r = await inPage(app, 'split', { axis: 'x', at: -2 }, { kind: 'none' });
  near(Object.values(r.pieces).reduce((n, p) => n + p.volume, 0), colors.white.volume, 0.0005);
});
