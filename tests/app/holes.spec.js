// The Hole tool: what it takes out of the finished model, and using it with a mouse.
import { builtIn3d, expect, inPage, show3d, state, test } from './helpers.js';

const at = (page, p) => page.evaluate(([x, y, z]) => {
  const { camera, dom, partsGroup } = window.layerforge.viewport.internals;
  const v = partsGroup.position.clone().set(x, y, z).project(camera), r = dom.getBoundingClientRect();
  return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
}, p);
const click = async (page, p) => page.mouse.click(...await at(page, p));
const panel = (page) => page.locator('#sel3d');
const start = async (page, ...shapes) => {
  await inPage(page, 'open', shapes);
  await show3d(page);
  await page.click('[data-view3d="top"]');
  await page.keyboard.press('h');
};
const block = { id: 'Block', width: 40, height: 40, ownThickness: 10 };
const removed = async (page) => { const { colors, problems } = await inPage(page, 'build', 'export'); expect(problems).toEqual([]); expect(colors.white.openEdges).toBe(0); return 16000 - colors.white.volume; };
const disc = (d, h) => (Math.PI / 4) * d * d * h;

// kind, what it should take away (mm³)
for (const [kind, volume] of [
  ['screw', disc(3.4, 10)],
  ['counterbore', disc(3.4, 6.8) + disc(5.7, 3.2)],
  ['countersink', disc(3.4, 8.25) + (Math.PI * 1.75 * (1.7 ** 2 + 1.7 * 3.45 + 3.45 ** 2)) / 3],
  ['nut', disc(3.4, 7.4) + (Math.sqrt(3) / 2) * 5.7 ** 2 * 2.6],
  ['insert', disc(4, 6.7)],
]) {
  test(`${kind}: takes the right amount out`, async ({ app }) => {
    await start(app, block);
    await panel(app).getByLabel('For').selectOption(kind);
    await click(app, [8, 5, 10]);
    await builtIn3d(app);
    const out = await removed(app);
    expect(Math.abs(out - volume) / volume).toBeLessThan(0.03);
  });
}

test('settings, catching the middle, and moving it afterwards', async ({ app }) => {
  await start(app, { ...block, x: 12.3 });
  await panel(app).getByLabel('For').selectOption('magnet');
  await panel(app).getByLabel('Size').selectOption('8 × 3');
  await expect(panel(app).getByLabel('Hole Ø')).toHaveValue('8.2');
  await expect(panel(app).getByLabel('Depth')).toHaveValue('3.2');
  await panel(app).getByLabel('Extra room').fill('0.1');
  await panel(app).getByLabel('Extra room').press('Enter');
  await expect(panel(app).getByLabel('Hole Ø')).toHaveValue('8.1');
  await click(app, [12.6, 0.3, 10]);
  const { shapes, selection } = await state(app);
  expect(shapes[1]).toMatchObject({ x: 12.3, y: 0 });
  expect(selection).toEqual([shapes[1].id]);
  await app.keyboard.press('Escape');
  await expect(panel(app)).toContainText('magnet pocket');
  await expect(panel(app).getByText('Repeat…')).toBeVisible();
});

test('face-down: the hole goes in the side you click', async ({ app }) => {
  await inPage(app, 'open', [block]);
  await inPage(app, 'faceDown', true);
  await show3d(app);
  await app.click('[data-view3d="top"]');
  await app.keyboard.press('h');
  await panel(app).getByLabel('For').selectOption('magnet');
  await click(app, [10, 5, 10]); // the underside of the design is on top now, left and right swapped
  const c = await app.evaluate(() => { const s = window.layerforge.appState.doc.shapes[1]; return [s.x, s.y, s.z]; });
  expect(c[0]).toBeCloseTo(-10, 0);
  expect(c.slice(1)).toEqual([expect.closeTo(5, 0), 0]);
});

test('sides, slopes, imported models and thin plates are refused with a reason', async ({ app }) => {
  await start(app, { id: 'Thin', width: 20 }, { id: 'Cone', x: 40, type: 'ellipse', ownThickness: 20, form: { kind: 'taper', top: 0 } }, { id: 'Tee', x: -50, model: 'tee' });
  const why = async (p, text) => { await click(app, p); await expect(app.locator('body')).toContainText(text); };
  await why([0, 5, 2], 'only 2 mm thick here');
  await why([44, 3, 10], 'Click a flat top or underside');
  await why([-55, 0, 22], 'Imported models can\'t be cut yet');
  expect((await state(app)).shapes).toHaveLength(3);
});
