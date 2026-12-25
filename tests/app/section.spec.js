// The section view: what is hidden, what the cut faces look like and that they can be measured.
import { builtIn3d, expect, inPage, show3d, state, test } from './helpers.js';

const at = (page, p) => page.evaluate(([x, y, z]) => {
  const { camera, dom, partsGroup } = window.layerforge.viewport.internals;
  const v = partsGroup.position.clone().set(x, y, z).project(camera), r = dom.getBoundingClientRect();
  return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
}, p);
const click = async (page, p) => page.mouse.click(...await at(page, p));
const bar = (page) => page.locator('#sectionBar');
const label = (page) => page.locator('.measure-label');
// The color on screen at a place on the model: 'red', 'blue', ... by its strongest part, or 'dark'.
const colorAt = async (page, p) => {
  const [x, y] = await at(page, p);
  const shot = (await page.screenshot({ clip: { x: Math.round(x), y: Math.round(y), width: 1, height: 1 } })).toString('base64');
  const [r, g, b] = await page.evaluate(async (data) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const c = new OffscreenCanvas(1, 1).getContext('2d');
    c.drawImage(img, 0, 0);
    return [...c.getImageData(0, 0, 1, 1).data];
  }, shot);
  return Math.max(r, g, b) < 75 ? 'dark' : Math.min(r, g, b) > 0.75 * Math.max(r, g, b) ? 'white' : r > b * 1.5 ? 'red' : 'blue';
};
const start = async (page, view, ...shapes) => {
  await inPage(page, 'open', shapes);
  await show3d(page);
  await page.click(`[data-view3d="${view}"]`);
  await page.locator('#sectionToggle').check();
  await page.waitForTimeout(100);
};
// A box with a closed hollow, and a blue block on it.
const hollow = { id: 'Box', width: 40, height: 40, colorId: 'red', ownThickness: 20, shell: { wall: 3, open: 'none' } };
const block = { id: 'Block', layer: 1, lift: 18, width: 10, height: 10, colorId: 'blue', ownThickness: 6 };

test('shows inside: solid walls in their colors, and the hollow', async ({ app }) => {
  await start(app, 'front', hollow, block);
  await expect(bar(app).getByLabel('Where to cut, in mm')).toHaveValue('0');
  expect(await colorAt(app, [-18.5, 0, 10])).toBe('red'); // wall
  expect(await colorAt(app, [10, 0, 1.5])).toBe('red'); // floor
  expect(await colorAt(app, [0, 0, 23])).toBe('blue');
  // The hollow is seen through to its back wall, which isn't a cut face.
  const what = (p) => app.evaluate(([x, y]) => {
    const { camera, dom, partsGroup, section } = window.layerforge.viewport.internals;
    const r = dom.getBoundingClientRect();
    const ray = window.testRay(((x - r.left) / r.width) * 2 - 1, 1 - ((y - r.top) / r.height) * 2, camera);
    const h = section.firstHit(ray, partsGroup.children);
    return h && [h.cut, Math.round(h.point.y)];
  }, p);
  await app.evaluate(async () => { const { Raycaster, Vector2 } = await import('/tests/app/page/three.js'); window.testRay = (x, y, cam) => { const r = new Raycaster(); r.setFromCamera(new Vector2(x, y), cam); return r; }; });
  expect(await what(await at(app, [-18.5, 0, 10]))).toEqual([true, 0]);
  expect(await what(await at(app, [8, 0, 10]))).toEqual([false, 17]);
});

test('Measure works on the cut: wall thickness', async ({ app }) => {
  await start(app, 'front', hollow);
  await app.keyboard.press('m');
  await click(app, [-20, 0, 12]);
  await click(app, [-17, 0, 9]);
  await expect(label(app)).toHaveText('3 mmbetween the edges');
  await bar(app).getByText('Flip').click();
  await expect(label(app)).toBeHidden();
});

test('moving, turning and flipping the cut; clicks go to what is left', async ({ app }) => {
  await start(app, 'top', { id: 'Low', width: 40, height: 40, colorId: 'red', ownThickness: 10 }, { id: 'High', layer: 1, lift: 8, width: 20, height: 20, colorId: 'blue', ownThickness: 10 });
  await bar(app).getByLabel('Which way to cut').selectOption('z');
  await expect(bar(app).getByLabel('Where to cut, in mm')).toHaveValue('10');
  const n = bar(app).getByLabel('Where to cut, in mm');
  await n.fill('5');
  await n.press('Enter');
  await n.blur();
  await app.waitForTimeout(100);
  expect(await colorAt(app, [3, 3, 5])).toBe('red'); // High is cut away
  await app.keyboard.press('q');
  await click(app, [3, 3, 5]);
  expect((await state(app)).selection).toEqual(['Low']);
  await app.locator('#sectionToggle').uncheck();
  await expect(bar(app)).toBeHidden();
  await app.waitForTimeout(100);
  expect(await colorAt(app, [3, 3, 20])).toBe('blue');
  await click(app, [3, 3, 20]);
  expect((await state(app)).selection).toEqual(['High']);
});

test('holes only go into real faces, and the export is whole', async ({ app }) => {
  await start(app, 'top', { id: 'Block', width: 40, height: 40, ownThickness: 10 });
  await bar(app).getByLabel('Which way to cut').selectOption('z');
  await app.keyboard.press('h');
  await click(app, [8, 8, 5]);
  await expect(app.locator('body')).toContainText('Click a flat top or underside');
  expect((await state(app)).shapes).toHaveLength(1);
  expect((await inPage(app, 'build', 'export')).colors.white.volume).toBeCloseTo(16000);
});

test('follows the model: rebuilt, smaller, pulled apart and empty', async ({ app }) => {
  await start(app, 'front', hollow, block);
  const n = bar(app).getByLabel('Where to cut, in mm');
  await n.fill('15');
  await n.press('Enter');
  await n.blur();
  await inPage(app, 'change', 'Box', { height: 20 });
  await builtIn3d(app);
  await expect(n).toHaveValue('10');
  await app.locator('#explodeToggle').check();
  await bar(app).getByLabel('Which way to cut').selectOption('z');
  await expect(bar(app).getByLabel('Where to cut', { exact: true })).toHaveAttribute('max', '36');
  await inPage(app, 'open', []);
  await builtIn3d(app);
  await expect(n).toBeDisabled();
});
