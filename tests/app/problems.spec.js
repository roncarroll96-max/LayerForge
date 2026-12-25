// The Printing problems box over the 3D view.
import { builtIn3d, expect, inPage, show3d, state, test } from './helpers.js';

const FONT = { source: 'builtin', key: 'builtin:Roboto:Bold', family: 'Roboto', style: 'Bold' };
const text = { id: 'Label', type: 'text', x: 60, params: { text: '', font: FONT, size: 10, letterSpacing: 0, lineSpacing: 1.2, align: 'left', pieces: [], natural: { w: 10, h: 10 }, anchor: [0, 0] } };
const box = (page) => page.locator('.problems');
const items = (page) => page.locator('.problem-item');

test('shows only when there is something to check', async ({ app }) => {
  await inPage(app, 'open', [{ id: 'Plate', width: 60 }, { id: 'Badge', layer: 1 }]);
  await show3d(app);
  await expect(box(app)).toHaveCount(0);
  await inPage(app, 'change', 'Badge', { x: 100 });
  await expect(items(app)).toHaveText(['Badge is floating: nothing connects it to the plate']);
  await app.click('#tabLayers');
  await expect(box(app)).toBeVisible();
  await inPage(app, 'change', 'Badge', { x: 0 });
  await expect(box(app)).toHaveCount(0);
});

test('a click selects the shape; Edit in 2D goes to where it can be fixed', async ({ app }) => {
  await inPage(app, 'open', [{ id: 'Plate', width: 60 }, { id: 'Badge', layer: 1, x: 100 }, text]);
  await show3d(app);
  await items(app).filter({ hasText: 'Badge' }).click();
  expect(await state(app)).toMatchObject({ mode: 'view3d', selection: ['Badge'] });
  await expect(app.locator('#sel3d')).toContainText('Badge');
  await app.locator('.problem-row', { hasText: 'Label' }).getByText('Edit in 2D').click();
  expect(await state(app)).toMatchObject({ mode: 'design2d', selection: ['Label'] });
  await app.locator('#propsPanel textarea').fill('Hi');
  await expect.poll(() => app.evaluate(() => window.layerforge.appState.doc.shapes.find((s) => s.id === 'Label').params.pieces.length)).toBeGreaterThan(0);
  await show3d(app);
  await expect(items(app)).toHaveText([/^Badge/]);
});

test('stays folded while the model is rebuilt', async ({ app }) => {
  await inPage(app, 'open', [{ id: 'Plate', width: 60 }, { id: 'A', layer: 1, x: 100 }, { id: 'B', layer: 1, x: 150 }]);
  await show3d(app);
  await box(app).locator('summary').click();
  await inPage(app, 'change', 'A', { x: 0 });
  await expect(box(app).locator('summary')).toHaveText('Printing problems (1)');
  await expect(items(app).first()).toBeHidden();
});

test('a long list is summed up, and the last line selects the rest', async ({ app }) => {
  await inPage(app, 'open', [{ id: 'Plate', width: 60 }, ...Array.from({ length: 14 }, (_, i) => ({ id: `S${i}`, layer: 1, x: 60 + i * 30 }))]);
  await show3d(app);
  await expect(items(app)).toHaveCount(10);
  await expect(items(app).last()).toHaveText('5 more shapes are floating or have floating parts');
  await items(app).last().click();
  expect((await state(app)).selection).toHaveLength(5);
});

test('says why a shape on a locked layer isn\'t selected', async ({ app }) => {
  await inPage(app, 'open', [{ id: 'Plate', width: 60 }, { id: 'Badge', layer: 1, x: 100 }]);
  await app.evaluate(() => { window.layerforge.appState.doc.layers[1].locked = true; });
  await show3d(app);
  await items(app).click();
  await expect(app.locator('#statusText')).toHaveText(/locked layer/);
});

test('a layer shown alone gets no floating warnings', async ({ app }) => {
  await inPage(app, 'open', [{ id: 'Plate', width: 60 }, { id: 'Badge', layer: 1 }, { id: 'High', layer: 1, x: 40, lift: 3 }]);
  await show3d(app);
  await expect(items(app)).toHaveCount(1);
  const solo = (on) => app.evaluate((yes) => { const { appState, setState } = window.layerforge; setState({ soloLayerId: yes ? appState.doc.layers[1].id : null }); }, on);
  await solo(true);
  await expect(box(app)).toHaveCount(0);
  await solo(false);
  await expect(items(app)).toHaveCount(1);
  await builtIn3d(app);
});
