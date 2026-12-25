// Drawing and editing with the mouse and keyboard.
import { builtIn3d, drawTwoShapes, expect, show3d, state, test } from './helpers.js';

const count = async (page) => (await state(page)).shapes.length;

test('draw, group, copy, paste and undo', async ({ app }) => {
  await app.keyboard.press('Control+v');
  await expect(app.locator('#statusText')).toHaveText(/Nothing to paste/);
  await drawTwoShapes(app);
  await app.keyboard.press('Control+a');
  await app.keyboard.press('Control+g');
  await app.keyboard.press('Control+c');
  await app.keyboard.press('Control+v');
  const { shapes, selection } = await state(app);
  expect(shapes).toHaveLength(4);
  expect(selection).toEqual([shapes[2].id, shapes[3].id]);
  expect(shapes[2].x - shapes[0].x).toBeCloseTo(5);
  expect(shapes[2].groupId).toBe(shapes[3].groupId);
  expect(shapes[2].groupId).not.toBe(shapes[0].groupId);
  await app.click('#btnUndo');
  expect(await count(app)).toBe(2);
  await app.click('#btnRedo');
  expect(await count(app)).toBe(4);
});

test('editing shortcuts work in the 3D view', async ({ app }) => {
  await drawTwoShapes(app);
  await show3d(app);
  await app.keyboard.press('Control+a');
  await app.keyboard.press('Control+d');
  expect(await count(app)).toBe(4);
  await app.keyboard.press('Control+x');
  expect(await count(app)).toBe(2);
  await app.keyboard.press('Control+v');
  await builtIn3d(app);
  expect(await count(app)).toBe(4);
  expect(await app.evaluate(() => window.layerforge.appState.preview.shapes)).toBe(4);
});

test('the shortcuts window opens with ? and from the File menu', async ({ app }) => {
  const dialog = app.locator('.shortcuts-dialog');
  await app.keyboard.press('Shift+?');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Ctrl+V');
  await app.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await app.click('#btnFileMenu');
  await app.click('[data-cmd="shortcuts"]');
  await expect(dialog).toBeVisible();
});

test('the Layers list catches up after changes made while it was hidden', async ({ app }) => {
  await drawTwoShapes(app);
  await app.click('#tabLayers');
  const rows = app.locator('#objectsList .obj-row:not(.layer-row):not(.group-row)');
  await expect(rows).toHaveCount(2);
  await app.click('#tabProps');
  await app.keyboard.press('Control+a');
  await app.keyboard.press('Control+d');
  await app.click('#tabLayers');
  await expect(rows).toHaveCount(4);
  await rows.first().click();
  await expect(rows.first()).toHaveClass(/selected/);
  await rows.first().dblclick();
  await app.keyboard.type('Renamed');
  await app.keyboard.press('Enter');
  await expect(rows.first()).toContainText('Renamed');
});
