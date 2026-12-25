// The Measure tool, with a real mouse. Places on the model are given in mm and turned into
// places on the screen with the 3D view's own camera.
import { builtIn3d, expect, inPage, show3d, state, test } from './helpers.js';

const at = (page, p) => page.evaluate(([x, y, z]) => {
  const { camera, dom, partsGroup } = window.layerforge.viewport.internals;
  const v = partsGroup.position.clone().set(x, y, z).project(camera), r = dom.getBoundingClientRect();
  return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
}, p);
const point = async (page, p) => page.mouse.move(...await at(page, p));
const click = async (page, p) => page.mouse.click(...await at(page, p));
const label = (page) => page.locator('.measure-label');
const start = async (page, view, ...shapes) => {
  await inPage(page, 'open', shapes);
  await show3d(page);
  await page.click(`[data-view3d="${view}"]`);
  await page.keyboard.press('m');
};

const hole = (id, x, size) => ({ id, type: 'ellipse', x, width: size, height: size, cut: true });

test('edge lengths, and corner to corner', async ({ app }) => {
  await start(app, 'top', { id: 'Plate', width: 40, height: 30, thickness: 2 });
  await point(app, [0, 15, 2]);
  await expect(label(app)).toHaveText('40 mm long');
  await click(app, [-20, -15, 2]);
  await click(app, [20, 15, 2]);
  await expect(label(app)).toHaveText('50 mmX 40 · Y 30 · Z 0');
  await app.keyboard.press('Escape');
  await expect(label(app)).toBeHidden();
  expect(await app.evaluate(() => window.layerforge.appState.tool3d)).toBe('measure');
  await app.keyboard.press('Escape');
  expect(await app.evaluate(() => window.layerforge.appState.tool3d)).toBe('select');
});

test('holes: diameter, and center to center', async ({ app }) => {
  await start(app, 'top', { id: 'Plate', width: 60, height: 30 }, hole('A', -15, 6), hole('B', 15, 8));
  await point(app, [-15, 3, 2]);
  await expect(label(app)).toHaveText('Ø 6 mm');
  await click(app, [-15, 3, 2]);
  await point(app, [15, -4, 2]);
  await click(app, [15, -4, 2]);
  await expect(label(app)).toHaveText('30 mmcenter to center');
});

test('parallel edges are measured straight across', async ({ app }) => {
  await start(app, 'top', { id: 'Plate', width: 40, height: 30 });
  await click(app, [-10, 15, 2]);
  await click(app, [7, -15, 2]);
  await expect(label(app)).toHaveText('30 mmbetween the edges');
});

test('height, across a layer lifted out of the way', async ({ app }) => {
  await start(app, 'front', { id: 'Plate', width: 40 }, { id: 'Top', layer: 1, width: 10, height: 20, thickness: 5, ownThickness: 5 });
  const height = async (lift) => { await click(app, [-20, -10, 0]); await click(app, [-5, -10, 7 + lift]); };
  await height(0);
  await expect(label(app)).toHaveText('16.55 mmX 15 · Y 0 · Z 7');
  await app.evaluate(() => window.layerforge.setState({ exploded: { on: true, gap: 10 } }));
  await expect(label(app)).toBeHidden(); // what was measured has moved
  await app.click('[data-view3d="front"]');
  await height(10);
  await expect(label(app)).toHaveText('16.55 mmX 15 · Y 0 · Z 7');
});

test('changes nothing: no selecting or dragging, and an edit clears it', async ({ app }) => {
  await start(app, 'top', { id: 'Plate', width: 40, height: 30 });
  const before = await state(app);
  await click(app, [0, 0, 2]);
  await click(app, [10, 0, 2]);
  await expect(label(app)).toContainText('10 mm');
  expect(await state(app)).toEqual(before);
  await inPage(app, 'change', 'Plate', { width: 50 });
  await expect(label(app)).toBeHidden();
  await builtIn3d(app);
  await point(app, [0, 15, 2]);
  await expect(label(app)).toHaveText('50 mm long');
  await app.keyboard.press('w');
  await expect(label(app)).toBeHidden();
});

test('an edge behind the model is not picked', async ({ app }) => {
  await start(app, 'top', { id: 'Under', width: 20, height: 20 }, { id: 'Over', layer: 1, width: 60, height: 60 });
  await click(app, [10, 0, 3]);
  await expect(label(app)).toBeHidden(); // a spot on the face, not Under's edge
});

test('a hollow box is one body, not a floor, walls and a ceiling', async ({ app }) => {
  await start(app, 'front', { id: 'Box', width: 40, height: 40, ownThickness: 20, shell: { wall: 3, open: 'none' } });
  await point(app, [-20, -20, 10]);
  await expect(label(app)).toHaveText('20 mm long');
});
